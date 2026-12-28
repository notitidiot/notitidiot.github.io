//! 頒布レジ（PC 版）。画面は iPhone・iPad と同じもの（../src/doujin-register.jsx）で、ここでは窓・ファイル・通信だけを受け持つ。
//!
//! データは PC の中のファイル（store.rs）に保存し、外のサーバーには何も送らない。
//! iPhone・iPad とは同じ Wi-Fi の中で直接つなぐ（link.rs）。中身を合わせるのは画面の側（shareList など）。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod link;
mod store;

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use link::{Ev, Identity, Link};
use store::Store;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

/// 公開先（QR に入れるアドレス）。カメラのアプリで読んだときに、このページが開く
const SITE: &str = include_str!("../../tools/site.json");

#[derive(Default)]
struct Share {
    link: Mutex<Option<Link>>,
    /// 届いて、まだ画面の側が取りに来ていない知らせ
    inbox: Mutex<HashMap<u64, Vec<u8>>>,
    next: AtomicU64,
}
#[derive(Default)]
struct Closing(AtomicBool);

fn text<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}
fn body<'a>(req: &'a Request<'_>) -> Result<&'a [u8], String> {
    match req.body() {
        InvokeBody::Raw(b) => Ok(b),
        _ => Err("body".into()),
    }
}
fn header<'a>(req: &'a Request<'_>, k: &str) -> Result<&'a str, String> {
    req.headers().get(k).and_then(|v| v.to_str().ok()).ok_or_else(|| k.to_string())
}
fn now() -> time::OffsetDateTime {
    time::OffsetDateTime::now_local().unwrap_or_else(|_| time::OffsetDateTime::now_utc())
}

// ── データ ──

#[tauri::command(async)]
fn data_read(store: State<'_, Store>) -> Result<Response, String> {
    store.read().map(Response::new).map_err(text)
}

#[tauri::command(async)]
fn data_write(request: Request<'_>, store: State<'_, Store>) -> Result<(), String> {
    let t = now();
    store.write(body(&request)?, &format!("{}{:02}{:02}", t.year(), u8::from(t.month()), t.day())).map_err(text)
}

/// 受け取る直前の控え
#[tauri::command(async)]
fn data_keep(store: State<'_, Store>) -> Result<(), String> {
    let t = now();
    store.keep(&format!("{}{:02}{:02}-{:02}{:02}{:02}", t.year(), u8::from(t.month()), t.day(), t.hour(), t.minute(), t.second())).map_err(text)
}

/// ファイルに書き出す（保存する場所を選んでもらう）。やめたら false
#[tauri::command(async)]
fn save_file(app: AppHandle, request: Request<'_>) -> Result<bool, String> {
    let name = percent_encoding::percent_decode_str(header(&request, "name")?).decode_utf8().map_err(text)?.into_owned();
    let data = body(&request)?;
    // 自動テストでは、選ぶ画面を出さずに決めた場所へ書く
    let to = match std::env::var_os("HANPU_TEST_SAVE_DIR") {
        Some(d) => Some(std::path::Path::new(&d).join(&name)),
        None => {
            let ext = name.rsplit_once('.').map(|(_, e)| e.to_string()).unwrap_or_default();
            let mut d = app.dialog().file().set_file_name(&name);
            if !ext.is_empty() {
                d = d.add_filter(ext.to_uppercase(), &[ext.as_str()]);
            }
            if let Some(w) = app.get_webview_window("main") {
                d = d.set_parent(&w);
            }
            d.blocking_save_file().and_then(|p| p.into_path().ok())
        }
    };
    let Some(to) = to else { return Ok(false) };
    std::fs::write(to, data).map_err(text)?;
    Ok(true)
}

#[tauri::command]
fn open_url(app: AppHandle, url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("url".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(text)
}

// ── iPhone・iPad とのつなぎ ──

#[derive(serde::Serialize)]
struct LinkInfo {
    name: String,
    svg: String,
    /// QR の中身（自動テスト用）
    code: String,
}

#[derive(Clone, serde::Serialize)]
struct LinkEvent {
    kind: &'static str,
    client: u64,
    msg: u64,
}

fn pc_name() -> String {
    std::env::var("COMPUTERNAME")
        .ok()
        .or_else(|| std::fs::read_to_string("/etc/hostname").ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "PC".into())
}

fn link_info(link: &Link) -> Result<LinkInfo, String> {
    let code = link.code().ok_or("network")?;
    let site: serde_json::Value = serde_json::from_str(SITE).map_err(text)?;
    let code = format!("{}#pc={code}", site["url"].as_str().unwrap_or_default());
    let qr = qrcode::QrCode::with_error_correction_level(&code, qrcode::EcLevel::M).map_err(text)?;
    let n = qr.width();
    // 1 マスを 1 として描き、枠の大きさに合わせて伸ばす
    let mut d = String::new();
    for (i, c) in qr.to_colors().iter().enumerate() {
        if *c == qrcode::Color::Dark {
            d.push_str(&format!("M{} {}h1v1h-1z", i % n, i / n));
        }
    }
    let svg = format!(r##"<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 {n} {n}" shape-rendering="crispEdges"><path d="{d}" fill="#000"/></svg>"##);
    Ok(LinkInfo { name: pc_name(), svg, code })
}

fn link_file(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(text)?.join("link.json"))
}

fn link_open(app: &AppHandle) -> Result<Link, String> {
    let file = link_file(app)?;
    let id = Identity::load_or_create(&file)?;
    let (a, path) = (app.clone(), file.clone());
    Link::start(id, &path, move |e| {
        let ev = match e {
            Ev::Open(client) => {
                Identity::set_paired(&file);
                LinkEvent { kind: "open", client, msg: 0 }
            }
            Ev::Close(client) => LinkEvent { kind: "close", client, msg: 0 },
            Ev::Msg(client, data) => {
                let s = a.state::<Share>();
                let msg = s.next.fetch_add(1, Ordering::Relaxed) + 1;
                if let Ok(mut b) = s.inbox.lock() {
                    b.insert(msg, data);
                }
                LinkEvent { kind: "msg", client, msg }
            }
        };
        let _ = a.emit("link", ev);
    })
}

/// 受け口を開く（もう開いていれば、そのまま）。返すのは今の QR
#[tauri::command(async)]
fn link_start(app: AppHandle, share: State<'_, Share>) -> Result<LinkInfo, String> {
    let mut l = share.link.lock().map_err(text)?;
    if l.is_none() {
        *l = Some(link_open(&app)?);
    }
    link_info(l.as_ref().ok_or("link")?)
}

/// 前に一度でもつないだことがあれば、受け口を開く（iPhone から QR なしでつながるように、アプリを開いたときに呼ぶ）
#[tauri::command(async)]
fn link_resume(app: AppHandle, share: State<'_, Share>) -> Result<Option<LinkInfo>, String> {
    // 画面だけを読み込み直したとき（F5 など）は、つないでいた相手を画面の側が忘れている。返事をする者がいなくなるので、切って、つなぎ直してもらう
    let was = share.link.lock().map_err(text)?.take().is_some();
    share.inbox.lock().map_err(text)?.clear();
    if was || Identity::load(&link_file(&app)?).is_some_and(|id| id.paired) {
        link_start(app, share).map(Some)
    } else {
        Ok(None)
    }
}

/// 合言葉と証明書を作り直す（今までに QR を読んだ端末は、つながらなくなる）
#[tauri::command(async)]
fn link_reset(app: AppHandle, share: State<'_, Share>) -> Result<LinkInfo, String> {
    let mut l = share.link.lock().map_err(text)?;
    *l = None;
    Identity::renew(&link_file(&app)?)?;
    *l = Some(link_open(&app)?);
    link_info(l.as_ref().ok_or("link")?)
}

#[tauri::command(async)]
fn link_take(id: u64, share: State<'_, Share>) -> Result<Response, String> {
    let m = share.inbox.lock().map_err(text)?.remove(&id).ok_or("gone")?;
    Ok(Response::new(m))
}

#[tauri::command(async)]
fn link_send(request: Request<'_>, share: State<'_, Share>) -> Result<(), String> {
    let client = header(&request, "client")?.parse().map_err(text)?;
    if let Some(l) = share.link.lock().map_err(text)?.as_ref() {
        l.send(client, body(&request)?.to_vec());
    }
    Ok(())
}

// ── 窓 ──

/// 画面の側が保存し終わったので、窓を閉じる
#[tauri::command]
fn close_now(app: AppHandle) {
    // つないでいる端末に、切れたことを先に知らせる
    if let Some(l) = app.state::<Share>().link.lock().ok().and_then(|mut l| l.take()) {
        drop(l);
        std::thread::sleep(Duration::from_millis(60));
    }
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.destroy();
    }
}

/// 画面を映す部品（WebView2）が無いパソコンでは、黙って終わらずに知らせる。Windows 10・11 にはふつう入っている
#[cfg(windows)]
fn webview_missing() -> bool {
    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(owner: isize, text: *const u16, title: *const u16, kind: u32) -> i32;
    }
    if tauri::webview_version().is_ok() {
        return false;
    }
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let (text, title) = (wide("この PC には、画面を出すための部品「WebView2」（Microsoft）が入っていません。\n入れてから、もう一度開いてください。\n\nOK を押すと、Microsoft のダウンロードページを開きます。"), wide("頒布レジ"));
    // 0x41: OK とキャンセル・お知らせの印。1 は OK
    if unsafe { MessageBoxW(0, text.as_ptr(), title.as_ptr(), 0x41) } == 1 {
        let _ = tauri_plugin_opener::open_url("https://developer.microsoft.com/microsoft-edge/webview2/#download-section", None::<&str>);
    }
    true
}

fn main() {
    #[cfg(windows)]
    if webview_missing() {
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            // もう開いていれば、その窓を前に出す（同じデータを 2 つの窓で書き合わないように）
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Share::default())
        .manage(Closing::default())
        .invoke_handler(tauri::generate_handler![data_read, data_write, data_keep, save_file, open_url, link_start, link_resume, link_reset, link_take, link_send, close_now])
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            app.manage(Store::new(dir));
            let conf = app.config().app.windows.first().ok_or("window")?.clone();
            // 画面はこの exe の中の物だけ。ほかのページには移らない
            #[allow(unused_mut)]
            let mut w = WebviewWindowBuilder::from_config(app.handle(), &conf)?.on_navigation(|u| u.scheme() == "tauri" || u.host_str() == Some("tauri.localhost"));
            // 自動テスト用: 画面を外から動かせるようにする（WebView2 の起動の指定）
            #[cfg(windows)]
            if let Ok(a) = std::env::var("HANPU_TEST_BROWSER_ARGS") {
                w = w.additional_browser_args(&a);
            }
            let w = w.build()?;
            // 画面が小さいパソコンでは、はみ出さないように最大化する
            if let (Ok(Some(m)), Ok(size)) = (w.current_monitor(), w.outer_size()) {
                if size.width > m.size().width || size.height + 40 > m.size().height {
                    let _ = w.maximize();
                }
            }
            // 自動テスト用: 受け口を開いて、QR の中身をファイルに書く
            if let Some(f) = std::env::var_os("HANPU_TEST_CODE_FILE") {
                let app = app.handle().clone();
                std::thread::spawn(move || {
                    if let Ok(i) = link_start(app.clone(), app.state()) {
                        let _ = std::fs::write(f, i.code);
                    }
                });
            }
            Ok(())
        })
        .on_window_event(|w, e| {
            if let WindowEvent::CloseRequested { api, .. } = e {
                let app = w.app_handle().clone();
                if app.state::<Closing>().0.swap(true, Ordering::SeqCst) {
                    return;
                }
                // 画面の側に、保存してから閉じてもらう（close_now）。返事が無ければ 4 秒で閉じる
                api.prevent_close();
                let _ = app.emit("closing", ());
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(4));
                    close_now(app);
                });
            }
        })
        .run(tauri::generate_context!())
        .expect("頒布レジを開けませんでした");
}
