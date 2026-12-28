//! iPhone・iPad と同じ Wi-Fi で直接つなぐ受け口。
//!
//! ホーム画面のアプリ（https のページ）から、家の中の PC へ http ではつなげない（ブラウザが止める）。
//! そこでブラウザどうしの直接の通信（WebRTC のデータチャネル）を使う。PC が画面に出す QR に
//! 「PC のアドレス・合言葉・この PC の証明書の指紋」を入れておくので、仲介するサーバーも、iPhone に入れる証明書もいらない。
//!
//! - iPhone は QR の指紋で「本当にこの PC か」を確かめる（違えば DTLS がつながらない）
//! - PC は合言葉で「QR を読んだ端末か」を確かめる（合言葉を知らない要求には返事をしない。合言葉そのものは流れない）
//! - 流れる物は全部 DTLS で暗号化される。家の外のサーバーには何も送らない
//!
//! 一つの知らせは [長さ 4 バイト][中身]。中身が大きいので 16KB ずつに分けて流し、受けた側でつなぎ直す。

use std::collections::{HashMap, VecDeque};
use std::io::{self, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine;
use sha2::{Digest, Sha256};
use str0m::channel::{ChannelConfig, ChannelId};
use str0m::config::{CryptoProvider, DtlsCert, DtlsVersion, Fingerprint};
use str0m::net::{Protocol, Receive};
use str0m::{Candidate, Event, IceCreds, Input, Output, Rtc};

const PORT_FIRST: u16 = 48790;
const PORT_TRIES: u16 = 10;
/// データチャネルの番号（iPhone 側と決めておく）
const STREAM: u16 = 0;
/// 一度に流す大きさ
const CHUNK: usize = 16 * 1024;
/// 送り待ちをどこまで積むか
const BUFFER: usize = 1024 * 1024;
/// 一つの知らせの大きさの上限
const MSG_MAX: usize = 512 * 1024 * 1024;
/// QR に入れるアドレスの数の上限
const IPS_MAX: usize = 6;
/// アドレスが変わっていないかを調べる間隔
const SCAN: Duration = Duration::from_secs(4);
/// つながりきらない相手を待つ時間と、同時に相手にする数
const HANDSHAKE_MAX: Duration = Duration::from_secs(15);
const CLIENTS_MAX: usize = 12;
/// PC の側から切るときの知らせ
const BYE: &[u8] = br#"{"bye":1}"#;

/// 起動し直しても同じ物を使う（一度 QR を読んだ iPhone が、次から QR なしでつながるように）
#[derive(Clone)]
pub struct Identity {
    /// 前の 6 バイトが名前（ufrag）、残りの 18 バイトが合言葉（pwd）
    secret: [u8; 24],
    cert: DtlsCert,
    /// 前に使った番号（ポート）。QR を読んだ iPhone が覚えているので、次も同じ番号にする
    port: Option<u16>,
    /// 一度でもつながったか（つながっていれば、次からは開いたときから待つ）
    pub paired: bool,
}

impl Identity {
    pub fn load_or_create(path: &Path) -> Result<Identity, String> {
        match Identity::load(path) {
            Some(id) => Ok(id),
            None => Identity::create(path, None),
        }
    }

    pub fn load(path: &Path) -> Option<Identity> {
        let v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()?;
        let get = |k: &str| STANDARD.decode(v[k].as_str()?).ok();
        Some(Identity {
            secret: get("secret")?.try_into().ok()?,
            cert: DtlsCert { certificate: get("cert")?, private_key: get("key")? },
            port: v["port"].as_u64().and_then(|p| p.try_into().ok()),
            paired: v["paired"] == true,
        })
    }

    /// 合言葉と証明書を新しく作る（前に QR を読んだ端末は、つながらなくなる）
    pub fn renew(path: &Path) -> Result<Identity, String> {
        Identity::create(path, Identity::load(path).and_then(|id| id.port))
    }

    fn create(path: &Path, port: Option<u16>) -> Result<Identity, String> {
        let mut secret = [0u8; 24];
        getrandom::getrandom(&mut secret).map_err(|e| e.to_string())?;
        let cert = provider().dtls_provider.generate_certificate().ok_or("証明書を作れない")?;
        let id = Identity { secret, cert, port, paired: false };
        id.save(path).map_err(|e| e.to_string())?;
        Ok(id)
    }

    fn save(&self, path: &Path) -> io::Result<()> {
        if let Some(d) = path.parent() {
            std::fs::create_dir_all(d)?;
        }
        let v = serde_json::json!({
            "v": 1,
            "secret": STANDARD.encode(self.secret),
            "cert": STANDARD.encode(&self.cert.certificate),
            "key": STANDARD.encode(&self.cert.private_key),
            "port": self.port,
            "paired": self.paired,
        });
        let tmp = path.with_extension("tmp");
        std::fs::write(&tmp, v.to_string())?;
        std::fs::rename(&tmp, path)
    }

    /// つながった印を残す
    pub fn set_paired(path: &Path) {
        if let Some(mut id) = Identity::load(path).filter(|id| !id.paired) {
            id.paired = true;
            let _ = id.save(path);
        }
    }

    fn creds(&self) -> IceCreds {
        IceCreds { ufrag: STANDARD.encode(&self.secret[..6]), pass: STANDARD.encode(&self.secret[6..]) }
    }

    fn fingerprint(&self) -> [u8; 32] {
        Sha256::digest(&self.cert.certificate).into()
    }

    /// QR に入れる物: [版 1][合言葉 24][指紋 32][番号 2][アドレス 4 × 数]
    pub fn code(&self, port: u16, ips: &[Ipv4Addr]) -> String {
        let mut b = vec![1u8];
        b.extend_from_slice(&self.secret);
        b.extend_from_slice(&self.fingerprint());
        b.extend_from_slice(&port.to_be_bytes());
        for ip in ips.iter().take(IPS_MAX) {
            b.extend_from_slice(&ip.octets());
        }
        URL_SAFE_NO_PAD.encode(b)
    }
}

fn provider() -> CryptoProvider {
    str0m_rust_crypto::default_provider()
}

/// 家の中で使われるアドレス。仮想の LAN（WSL・VirtualBox・VPN など）も混ざるが、iPhone は返事が来た物を使う
pub fn home_ips() -> Vec<Ipv4Addr> {
    let mut v: Vec<Ipv4Addr> = match test_ips() {
        Some(v) => v,
        None => if_addrs::get_if_addrs()
            .unwrap_or_default()
            .into_iter()
            .filter_map(|i| match i.ip() {
                IpAddr::V4(ip) if !ip.is_loopback() && ip.is_private() => Some(ip),
                _ => None,
            })
            .collect(),
    };
    // 線の抜けた口など、今は使えないアドレスは除く
    v.retain(|ip| UdpSocket::bind((*ip, 0)).is_ok());
    // 外へ出るときに使うアドレス。経路を調べるだけで、何も送らない
    let main = UdpSocket::bind("0.0.0.0:0").and_then(|s| s.connect("192.168.0.1:9").and_then(|_| s.local_addr())).ok().map(|a| a.ip());
    v.sort_by_key(|ip| (Some(IpAddr::V4(*ip)) != main, unlikely(*ip), *ip));
    v.dedup();
    v
}

/// iPhone のいる LAN ではなさそうな度合い。QR に入る数には限りがあるので、つながる見込みの高い物から入れる。
/// 仮想の LAN は、PC の側が「.1」になる。家の LAN は 192.168 か 10 で始まることが多い
fn unlikely(ip: Ipv4Addr) -> u8 {
    let o = ip.octets();
    u8::from(o[3] == 1) * 4 + u8::from(o[0] == 172) * 2 + u8::from(o[0] == 10)
}

/// 自動テスト用: 使うアドレスを環境変数で決める（「@」で始まるときは、そのファイルに書いてある物を、そのつど読む）
fn test_ips() -> Option<Vec<Ipv4Addr>> {
    let v = std::env::var("HANPU_LINK_TEST_IP").ok()?;
    let v = match v.strip_prefix('@') {
        Some(f) => std::fs::read_to_string(f).unwrap_or_default(),
        None => v,
    };
    Some(v.split_whitespace().filter_map(|x| x.parse().ok()).collect())
}

/// つながらないときに調べるための記録。環境変数 HANPU_LINK_LOG に書き出す先があるときだけ残す
fn note(msg: impl FnOnce() -> String) {
    static OUT: OnceLock<Option<(Mutex<std::fs::File>, Instant)>> = OnceLock::new();
    let out = OUT.get_or_init(|| std::env::var_os("HANPU_LINK_LOG").and_then(|p| std::fs::File::create(p).ok()).map(|f| (Mutex::new(f), Instant::now())));
    if let Some((f, t)) = out {
        if let Ok(mut f) = f.lock() {
            let _ = writeln!(f, "{:>9.3} {}", t.elapsed().as_secs_f64(), msg());
        }
    }
}

pub enum Ev {
    /// つながった
    Open(u64),
    /// 知らせが一つ届いた
    Msg(u64, Vec<u8>),
    Close(u64),
}

enum Cmd {
    Packet { local: SocketAddr, from: SocketAddr, data: Vec<u8> },
    Send(u64, Vec<u8>),
    /// 受け口が使えなくなった
    Broken(IpAddr),
    Rescan,
    Stop,
}

pub struct Link {
    tx: Sender<Cmd>,
    port: u16,
    id: Identity,
}

impl Link {
    /// path: 合言葉などを書いてあるファイル（使った番号を書き足す）。
    /// まだどこにもつながっていなくても始められる（Wi-Fi につながったら、受け口を置く）
    pub fn start(mut id: Identity, path: &Path, on: impl FnMut(Ev) + Send + 'static) -> Result<Link, String> {
        let ips = home_ips();
        let open = |port: u16| ips.iter().map(|ip| UdpSocket::bind((*ip, port))).collect::<io::Result<Vec<_>>>().ok().map(|s| (port, s));
        // 前と同じ番号を先に試す。閉じたばかりの自分がまだ持っていることがあるので、少し待って繰り返す
        let mut found = None;
        if let Some(port) = id.port {
            for _ in 0..15 {
                found = open(port);
                if found.is_some() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(100));
            }
        }
        let (port, socks) = found.or_else(|| (PORT_FIRST..PORT_FIRST + PORT_TRIES).find_map(open)).ok_or("port")?;
        note(|| format!("listening on {ips:?} port {port}"));
        if id.port != Some(port) {
            id.port = Some(port);
            let _ = id.save(path);
        }
        let (tx, rx) = channel();
        let mut hub = Hub { id: id.clone(), port, socks: HashMap::new(), tx: tx.clone(), clients: Vec::new(), refused: VecDeque::new(), next: 0, on: Box::new(on) };
        for s in socks {
            hub.listen(s).map_err(|e| e.to_string())?;
        }
        std::thread::Builder::new().name("link".into()).spawn(move || hub.run(rx)).map_err(|e| e.to_string())?;
        Ok(Link { tx, port, id })
    }

    /// QR に入れる物（アドレスが変わっていたら、今のアドレスで）。どこにもつながっていなければ None
    pub fn code(&self) -> Option<String> {
        let _ = self.tx.send(Cmd::Rescan);
        let ips = home_ips();
        (!ips.is_empty()).then(|| self.id.code(self.port, &ips))
    }
    pub fn send(&self, client: u64, data: Vec<u8>) {
        let _ = self.tx.send(Cmd::Send(client, data));
    }
}

impl Drop for Link {
    fn drop(&mut self) {
        let _ = self.tx.send(Cmd::Stop);
    }
}

struct Sock {
    s: UdpSocket,
    stop: Arc<AtomicBool>,
}

struct Client {
    id: u64,
    rtc: Rtc,
    cid: ChannelId,
    /// iPhone 側の名前（ufrag）。同じ相手の二つ目の要求を見分ける
    peer: String,
    born: Instant,
    /// 新しいつながりを始める知らせ（DTLS の ClientHello）が来たか
    hello: bool,
    open: bool,
    out: VecDeque<Vec<u8>>,
    /// 先頭の知らせの、どこまで流したか
    sent: usize,
    inbox: Vec<u8>,
}

struct Hub {
    id: Identity,
    port: u16,
    socks: HashMap<IpAddr, Sock>,
    tx: Sender<Cmd>,
    clients: Vec<Client>,
    /// もう返事をしない相手（ufrag）。PC の側だけ始め直したとき、iPhone はまだつながっているつもりで話しかけてくる。
    /// 返事をしてしまうと iPhone がいつまでも気付かないので、黙って、切れたことに気付いてもらう
    refused: VecDeque<String>,
    next: u64,
    on: Box<dyn FnMut(Ev) + Send>,
}

impl Hub {
    /// アドレスごとに受け口を置く（どのアドレスに届いたかが分かるように）
    fn listen(&mut self, s: UdpSocket) -> io::Result<()> {
        note(|| format!("listen {:?}", s.local_addr()));
        let local = s.local_addr()?;
        s.set_read_timeout(Some(Duration::from_millis(400)))?;
        let (r, tx, stop) = (s.try_clone()?, self.tx.clone(), Arc::new(AtomicBool::new(false)));
        let st = stop.clone();
        std::thread::Builder::new().name("link-in".into()).spawn(move || {
            let mut buf = vec![0u8; 2048];
            let mut bad = 0;
            while !st.load(Ordering::Relaxed) {
                match r.recv_from(&mut buf) {
                    Ok((n, from)) => {
                        bad = 0;
                        if tx.send(Cmd::Packet { local, from, data: buf[..n].to_vec() }).is_err() {
                            return;
                        }
                    }
                    Err(e) if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut) => bad = 0,
                    // Windows は、届かなかった相手への送信の知らせをここで返す（ConnectionReset）。気にせず続ける。
                    // ずっと続くときは、Wi-Fi が切れるなどして使えなくなっている。置き直してもらう
                    Err(_) => {
                        bad += 1;
                        if bad > 100 {
                            let _ = tx.send(Cmd::Broken(local.ip()));
                            return;
                        }
                        std::thread::sleep(Duration::from_millis(20));
                    }
                }
            }
        })?;
        self.socks.insert(local.ip(), Sock { s, stop });
        Ok(())
    }

    /// Wi-Fi をつなぎ直すなどしてアドレスが変わったら、受け口を置き直す
    fn rescan(&mut self) {
        let now = home_ips();
        for ip in &now {
            if !self.socks.contains_key(&IpAddr::V4(*ip)) {
                if let Ok(s) = UdpSocket::bind((*ip, self.port)) {
                    let _ = self.listen(s);
                }
            }
        }
        self.socks.retain(|ip, s| {
            let keep = matches!(ip, IpAddr::V4(v) if now.contains(v));
            if !keep {
                s.stop.store(true, Ordering::Relaxed);
            }
            keep
        });
    }

    fn run(mut self, rx: Receiver<Cmd>) {
        let (mut scan, mut last) = (Instant::now() + SCAN, Instant::now());
        loop {
            // PC が眠って起きたあとは、受け口が前のつながりのまま残っていることがあるので、全部置き直す
            // （閉じた受け口が片付くまで少しかかるので、次の回で置く）
            let t = Instant::now();
            if t - last > Duration::from_secs(20) {
                note(|| "woke up".into());
                self.socks.values().for_each(|s| s.stop.store(true, Ordering::Relaxed));
                self.socks.clear();
                scan = t + Duration::from_millis(700);
            }
            last = t;
            if t >= scan {
                self.rescan();
                scan = t + SCAN;
            }
            let mut wait = Instant::now() + Duration::from_millis(500);
            for i in 0..self.clients.len() {
                wait = wait.min(self.pump(i));
            }
            self.sweep();
            let first = match rx.recv_timeout(wait.saturating_duration_since(Instant::now()).max(Duration::from_millis(1))) {
                Ok(c) => Some(c),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => break,
            };
            // たまっている分はまとめて受けてから、送り返す
            let mut n = 0;
            let mut cur = first;
            while let Some(c) = cur {
                if !self.take(c) {
                    self.close_all();
                    return;
                }
                n += 1;
                cur = if n < 64 { rx.try_recv().ok() } else { None };
            }
            let now = Instant::now();
            for c in &mut self.clients {
                let _ = c.rtc.handle_input(Input::Timeout(now));
            }
        }
        self.close_all();
    }

    fn close_all(&mut self) {
        for s in self.socks.values() {
            s.stop.store(true, Ordering::Relaxed);
        }
        for i in 0..self.clients.len() {
            // つながっている相手には、閉じることを知らせてから切る（知らせの途中なら、続きに混ざるので送らない）
            let c = &mut self.clients[i];
            if c.open && c.sent == 0 {
                c.out.clear();
                c.push(BYE);
                self.pump(i);
            }
            self.clients[i].rtc.disconnect();
            self.pump(i);
        }
        self.sweep();
    }

    fn refuse(&mut self, peer: String) {
        note(|| format!("refuse {peer}"));
        self.refused.push_back(peer);
        if self.refused.len() > 64 {
            self.refused.pop_front();
        }
    }

    fn take(&mut self, c: Cmd) -> bool {
        match c {
            Cmd::Stop => return false,
            Cmd::Rescan => self.rescan(),
            Cmd::Broken(ip) => {
                note(|| format!("broken {ip}"));
                self.socks.remove(&ip);
            }
            Cmd::Send(id, data) => {
                if let Some(c) = self.clients.iter_mut().find(|c| c.id == id) {
                    c.push(&data);
                }
            }
            Cmd::Packet { local, from, data } => {
                note(|| format!("in {from} -> {local} {} bytes, first {}, clients {}", data.len(), data.first().copied().unwrap_or(0), self.clients.len()));
                let Ok(contents) = data.as_slice().try_into() else { return true };
                let input = Input::Receive(Instant::now(), Receive { proto: Protocol::Udp, source: from, destination: local, contents });
                if let Some(i) = self.clients.iter().position(|c| c.rtc.accepts(&input)) {
                    // DTLS（先頭が 20〜63）。始める知らせ（22）より先に中身が届くのは、前のつながりの続きのつもりの相手
                    let kind = data.first().copied().unwrap_or(0);
                    if !self.clients[i].hello && (20..64).contains(&kind) {
                        if kind != 22 {
                            let c = self.clients.swap_remove(i);
                            self.refuse(c.peer);
                            return true;
                        }
                        self.clients[i].hello = true;
                    }
                    if self.clients[i].rtc.handle_input(input).is_err() {
                        self.clients[i].rtc.disconnect();
                    }
                    self.pump(i); // 一つ受けるたびに処理し終える（ためて渡すと、中の受け箱があふれる）
                } else if let Some(peer) = self.greeting(&data) {
                    note(|| format!("new peer {peer}"));
                    if let Some(mut c) = self.welcome(peer, local) {
                        if c.rtc.accepts(&input) && c.rtc.handle_input(input).is_ok() {
                            self.clients.push(c);
                            self.pump(self.clients.len() - 1);
                        }
                    }
                }
            }
        }
        true
    }

    /// 新しい相手からの最初の要求（STUN）か。宛名が自分なら、相手の名前を返す。合言葉が合っているかは str0m が確かめる
    fn greeting(&self, d: &[u8]) -> Option<String> {
        if d.len() < 20 || d[0] != 0 || d[1] != 1 || d[4..8] != [0x21, 0x12, 0xa4, 0x42] {
            return None;
        }
        let mut i = 20;
        while i + 4 <= d.len() {
            let (t, n) = (u16::from_be_bytes([d[i], d[i + 1]]), u16::from_be_bytes([d[i + 2], d[i + 3]]) as usize);
            let v = d.get(i + 4..i + 4 + n)?;
            if t == 0x0006 {
                let (me, peer) = std::str::from_utf8(v).ok()?.split_once(':')?;
                let ok = me == self.id.creds().ufrag && (4..=256).contains(&peer.len());
                return (ok && !self.clients.iter().any(|c| c.peer == peer) && !self.refused.iter().any(|p| p == peer)).then(|| peer.to_string());
            }
            i += 4 + n.div_ceil(4) * 4;
        }
        None
    }

    fn welcome(&mut self, peer: String, local: SocketAddr) -> Option<Client> {
        if self.clients.len() >= CLIENTS_MAX {
            return None;
        }
        let now = Instant::now();
        let mut rtc = Rtc::builder()
            .set_crypto_provider(Arc::new(provider()))
            .set_dtls_cert(self.id.cert.clone())
            .set_local_ice_credentials(self.id.creds())
            // PC は呼ばれるのを待つだけ（相手のアドレスを知らなくてよい）
            .set_ice_lite(true)
            .set_sctp_max_buffered_amount(BUFFER)
            // 相手の証明書は前もって分からない。QR を読んだ端末かどうかは合言葉で確かめている
            .set_fingerprint_verification(false)
            .set_dtls_version(DtlsVersion::Auto)
            .build(now);
        for ip in self.socks.keys() {
            rtc.add_local_candidate(Candidate::host(SocketAddr::new(*ip, local.port()), "udp").ok()?);
        }
        let mut api = rtc.direct_api();
        api.set_ice_controlling(false);
        api.set_remote_ice_credentials(IceCreds { ufrag: peer.clone(), pass: String::new() });
        // 確かめない設定でも欄は要る（中身は使われない）
        api.set_remote_fingerprint(Fingerprint { hash_func: "sha-256".into(), bytes: vec![0; 32] });
        api.start_dtls(false).ok()?;
        api.start_sctp(false);
        let cid = api.create_data_channel(ChannelConfig { label: "hanpu".into(), negotiated: Some(STREAM), ..Default::default() });
        self.next += 1;
        Some(Client { id: self.next, rtc, cid, peer, born: now, hello: false, open: false, out: VecDeque::new(), sent: 0, inbox: Vec::new() })
    }

    /// 出す物を全部出す。次に起こしてほしい時刻を返す
    fn pump(&mut self, i: usize) -> Instant {
        let c = &mut self.clients[i];
        let mut events = Vec::new();
        let wait = loop {
            if !c.rtc.is_alive() {
                break Instant::now();
            }
            match c.rtc.poll_output() {
                Ok(Output::Transmit(t)) => {
                    if let Some(s) = self.socks.get(&t.source.ip()) {
                        let _ = s.s.send_to(&t.contents, t.destination);
                    }
                }
                Ok(Output::Event(e)) => match {
                    if !matches!(e, Event::ChannelData(_)) {
                        note(|| format!("client {} {e:?}", c.id));
                    }
                    e
                } {
                    Event::ChannelOpen(id, _) if id == c.cid => {
                        c.open = true;
                        if let Some(mut ch) = c.rtc.channel(id) {
                            ch.set_buffered_amount_low_threshold(BUFFER / 4);
                        }
                        events.push(Ev::Open(c.id));
                    }
                    Event::ChannelData(d) if d.id == c.cid => {
                        c.inbox.extend_from_slice(&d.data);
                        while c.inbox.len() >= 4 {
                            let n = u32::from_be_bytes([c.inbox[0], c.inbox[1], c.inbox[2], c.inbox[3]]) as usize;
                            if n > MSG_MAX {
                                c.rtc.disconnect();
                                break;
                            }
                            if c.inbox.len() < n + 4 {
                                if c.inbox.capacity() < n + 4 {
                                    c.inbox.reserve(n + 4 - c.inbox.len());
                                }
                                break;
                            }
                            let rest = c.inbox.split_off(n + 4);
                            let mut m = std::mem::replace(&mut c.inbox, rest);
                            m.drain(..4);
                            events.push(Ev::Msg(c.id, m));
                        }
                    }
                    Event::ChannelClose(id) if id == c.cid => c.rtc.disconnect(),
                    Event::IceConnectionStateChange(str0m::IceConnectionState::Disconnected) => c.rtc.disconnect(),
                    _ => {}
                },
                Ok(Output::Timeout(t)) => {
                    if c.open && c.feed() {
                        continue; // 流した分を送り出す
                    }
                    break t;
                }
                Err(e) => {
                    note(|| format!("client {} error {e:?}", c.id));
                    c.rtc.disconnect();
                    break Instant::now();
                }
            }
        };
        for e in events {
            (self.on)(e);
        }
        wait
    }

    fn sweep(&mut self) {
        let now = Instant::now();
        let (mut gone, mut late) = (Vec::new(), Vec::new());
        self.clients.retain(|c| {
            let keep = c.rtc.is_alive() && (c.open || now - c.born < HANDSHAKE_MAX);
            if !keep && c.open {
                gone.push(c.id);
            }
            if !keep {
                late.push(c.peer.clone());
            }
            keep
        });
        late.into_iter().for_each(|p| self.refuse(p));
        for id in gone {
            (self.on)(Ev::Close(id));
        }
    }
}

impl Client {
    /// 知らせを、[長さ 4 バイト][中身] の形で送り待ちに入れる
    fn push(&mut self, data: &[u8]) {
        let mut m = Vec::with_capacity(data.len() + 4);
        m.extend_from_slice(&(data.len() as u32).to_be_bytes());
        m.extend_from_slice(data);
        self.out.push_back(m);
    }

    /// 待っている知らせを、詰まらない範囲で流す。何か流したら true
    fn feed(&mut self) -> bool {
        let mut any = false;
        while let Some(m) = self.out.front() {
            let Some(mut ch) = self.rtc.channel(self.cid) else { return any };
            let end = (self.sent + CHUNK).min(m.len());
            match ch.write(true, &m[self.sent..end]) {
                Ok(true) => {
                    any = true;
                    self.sent = end;
                    if end == m.len() {
                        self.out.pop_front();
                        self.sent = 0;
                    }
                }
                _ => return any,
            }
        }
        any
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identity_survives_a_restart_and_the_code_holds_everything() {
        let f = std::env::temp_dir().join(format!("hanpu-link-{}.json", std::process::id()));
        let _ = std::fs::remove_file(&f);
        let a = Identity::load_or_create(&f).unwrap();
        let b = Identity::load_or_create(&f).unwrap();
        let ips = [Ipv4Addr::new(192, 168, 1, 23), Ipv4Addr::new(10, 0, 0, 5)];
        let code = a.code(48790, &ips);
        assert_eq!(code, b.code(48790, &ips));
        let v = URL_SAFE_NO_PAD.decode(&code).unwrap();
        assert_eq!(v.len(), 1 + 24 + 32 + 2 + 8);
        assert_eq!((v[0], &v[25..57], &v[57..]), (1, &a.fingerprint()[..], &[190, 150, 192, 168, 1, 23, 10, 0, 0, 5][..]));
        // 使った番号と、つながった印が残る
        let mut c = b.clone();
        c.port = Some(48795);
        c.save(&f).unwrap();
        Identity::set_paired(&f);
        let d = Identity::load(&f).unwrap();
        assert!(d.paired && d.port == Some(48795) && d.secret == a.secret);
        // 作り直すと、別の合言葉・別の証明書になり、印は消える。番号は同じ
        let e = Identity::renew(&f).unwrap();
        assert!(e.secret != a.secret && e.fingerprint() != a.fingerprint() && !e.paired && e.port == Some(48795));
        assert!(Identity::load(&f).unwrap().secret == e.secret);
        // 壊れたファイルなら作り直す
        std::fs::write(&f, "{").unwrap();
        assert!(Identity::load(&f).is_none() && Identity::load_or_create(&f).unwrap().secret != e.secret);
        std::fs::remove_file(&f).unwrap();
    }

    #[test]
    fn addresses_most_likely_to_reach_the_phone_come_first() {
        let ip = |s: &str| s.parse::<Ipv4Addr>().unwrap();
        let mut v = [ip("172.17.0.1"), ip("192.168.56.1"), ip("10.5.0.2"), ip("172.28.160.1"), ip("192.168.1.23"), ip("172.20.10.3")];
        v.sort_by_key(|i| (unlikely(*i), *i));
        assert_eq!(v, [ip("192.168.1.23"), ip("10.5.0.2"), ip("172.20.10.3"), ip("192.168.56.1"), ip("172.17.0.1"), ip("172.28.160.1")]);
    }

    /// 始めたときはどこにもつながっていない → つながる → 別のアドレスに変わる。どの時も、番号はそのままで受け口が付いてくる
    #[test]
    fn follows_the_network_after_the_start() {
        let d = std::env::temp_dir().join(format!("hanpu-net-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let (ips, file) = (d.join("ips"), d.join("link.json"));
        std::fs::write(&ips, "").unwrap();
        std::env::set_var("HANPU_LINK_TEST_IP", format!("@{}", ips.display()));
        let l = Link::start(Identity::load_or_create(&file).unwrap(), &file, |_| {}).unwrap();
        assert!(l.code().is_none());
        let heard = |ip: &str| (0..80).any(|_| { std::thread::sleep(Duration::from_millis(100)); UdpSocket::bind((ip, l.port)).is_err() });
        let free = |ip: &str| (0..80).any(|_| { std::thread::sleep(Duration::from_millis(100)); UdpSocket::bind((ip, l.port)).is_ok() });
        std::fs::write(&ips, "127.0.0.31").unwrap();
        assert!(heard("127.0.0.31"), "つながったのに受け口が無い");
        assert!(l.code().is_some());
        std::fs::write(&ips, "127.0.0.32").unwrap();
        assert!(heard("127.0.0.32") && free("127.0.0.31"), "アドレスが変わったのに、付いてこない");
        std::env::remove_var("HANPU_LINK_TEST_IP");
        drop(l);
        let _ = std::fs::remove_dir_all(d);
    }
}
