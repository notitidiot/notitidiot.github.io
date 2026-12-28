# iPhone・iPad の Safari（Mac のシミュレータ）と PC 版の本物をつないで、WebRTC のつなぎと受け渡しを確かめる（Mac の上で動かす）
# 使い方: python3 tools/ios_checks.py <PC 版の実行ファイル> <結果を置くフォルダ> ["iPhone 16" "iPad Pro" …]
#   公開するページに操作の台本（DRIVE）を足して Safari で開き、台本からの知らせを受け取りながら、画面の写しを撮る
import copy, http.server, json, os, pathlib, re, shutil, subprocess, sys, threading, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
HERE = pathlib.Path(__file__).resolve().parent
APP, OUT, WANT = sys.argv[1], pathlib.Path(sys.argv[2]).resolve(), sys.argv[3:] or ["iPad Pro", "iPhone"]
OUT.mkdir(parents=True, exist_ok=True)
DATA = pathlib.Path.home() / "Library/Application Support/jp.hanpu.desktop"

src = (HERE / "guide_shots.py").read_text(encoding="utf-8")   # 説明用のデータだけ借りる（playwright は要らない）
ns = {}; exec(src[src.index("def item("):src.index("def save(")], ns); DEMO = ns["DEMO"]

DRIVE = r"""
(async () => {
  const say = (t, x) => fetch('/say', { method:'POST', body:JSON.stringify({ t, x }) }).then(r => r.text()).catch(() => {});
  const nap = ms => new Promise(r => setTimeout(r, ms));
  addEventListener('error', e => say('error', String(e.message))); addEventListener('unhandledrejection', e => say('error', String(e.reason)));
  const text = () => document.body.innerText;
  const until = async (f, what, ms = 20000) => { const t = performance.now(); while (performance.now() - t < ms) { const v = f(); if (v) return Math.round(performance.now() - t); await nap(30); } throw new Error('待っても出ない: ' + what + ' / ' + text().slice(-300)); };
  // つなぎの途中を記録する（つながらないときに、どこで止まったかが分かるように）
  const Rtc = window.RTCPeerConnection; let last = null, lines = [];
  window.RTCPeerConnection = function (c) {
    const pc = new Rtc(c), t0 = performance.now(), log = m => lines.push(Math.round(performance.now() - t0) + 'ms ' + m); last = pc; lines = [];
    for (const k of ['iceGatheringState', 'iceConnectionState', 'connectionState', 'signalingState']) pc.addEventListener(k.toLowerCase() + 'change', () => log(k + '=' + pc[k]));
    pc.addEventListener('icecandidate', e => log('候補 ' + (e.candidate ? e.candidate.candidate : 'おわり'))); return pc;
  };
  const trace = async () => { const o = [...lines]; try { (await last.getStats()).forEach(s => { if (/candidate-pair|transport|remote-candidate|local-candidate/.test(s.type)) o.push(JSON.stringify(Object.fromEntries(Object.entries(s).filter(([k]) => /type|state|address|port|protocol|requests|responses|bytes|dtls|tls|nominated|roundTrip/i.test(k))))); }); } catch (e) { o.push(String(e)); } return say('rtc', o.join('\n      ')); };
  const btn = t => [...document.querySelectorAll('button')].find(b => { const s = (b.getAttribute('aria-label') || b.innerText || '').replace(/\s+/g, ' ').trim(); return (s === t || s.startsWith(t + ' ')) && b.getBoundingClientRect().width > 0 && getComputedStyle(b).visibility === 'visible'; });
  const press = async t => { await until(() => btn(t), t); btn(t).click(); await nap(450); };
  try {
    if (!sessionStorage.code) {   // はじめ: データを入れて、もう一度開く
      const code = location.hash; await nap(1500);
      const st = await (await fetch('/demo.json')).json();
      await new Promise((ok, ng) => { const r = indexedDB.open('doujin-register', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onerror = () => ng(r.error); r.onsuccess = () => { const t = r.result.transaction('kv', 'readwrite'); t.objectStore('kv').put(st, 'state'); t.oncomplete = () => { r.result.close(); ok(); }; }; });
      sessionStorage.code = code; location.replace('/hanpu/' + code); location.reload(); return;
    }
    await say('info', navigator.userAgent + ' / ' + innerWidth + 'x' + innerHeight + ' / RTC ' + typeof RTCPeerConnection);
    await until(() => btn('この画面でつなぐ'), 'この画面でつなぐ'); await nap(700); await say('shot', '1-link');
    btn('この画面でつなぐ').click(); const ms = await until(() => text().includes('PC へ渡す'), 'つながる', 40000); await trace(); await say('ok', 'Safari から PC につながる（' + ms + ' ms）');
    await nap(700); await say('shot', '2-give'); const t0 = performance.now(); btn('渡す').click();
    // 1 台目は「売上 +6件」。2 台目は同じデータなので、増える物が無く「渡しました」だけになる
    await until(() => /売上 \+6件|渡しました/.test(text()) && btn('渡す') && btn('渡す').disabled, '渡し終わる'); await say('ok', (/売上 \+6件/.test(text()) ? '売上・画像・サークル帳を' : '同じ売上を') + '渡し終わる（' + Math.round(performance.now() - t0) + ' ms）'); await nap(500); await say('shot', '3-given');
    await press('PC から受け取る'); await nap(300); await say(text().includes('同じ') ? 'ok' : 'ng', '渡したあとは、どちらも「同じ」と出る');
    await press('閉じる'); await nap(300); btn('頒布レジ').click(); await nap(600); await say('shot', '4-menu');
    await press('PC とつなぐ'); const ms2 = await until(() => text().includes('PC へ渡す'), 'もう一度つながる'); await trace(); await say('ok', 'QR なしで、もう一度つながる（' + ms2 + ' ms）');
    await say('done', '');
  } catch (e) { if (last) await trace(); await say('shot', 'x-failed'); await say('ng', String(e && e.message || e)); await say('done', ''); }
})();
"""
# つなぎとは別に、保存まわりなどの直した所が iPhone・iPad の Safari でも効いているか（説明用のデータに画像を付けた物で試す）
FIX = r"""
(async () => {
  const say = (t, x) => fetch('/say', { method:'POST', body:JSON.stringify({ t, x }) }).then(r => r.text()).catch(() => {});
  const nap = ms => new Promise(r => setTimeout(r, ms)), ok = (n, c, x) => say(c ? 'ok' : 'ng', n + (c ? '' : '  — ' + JSON.stringify(x)));
  addEventListener('error', e => say('error', String(e.message))); addEventListener('unhandledrejection', e => say('error', String(e.reason)));
  const dbs = [], open = IDBFactory.prototype.open; IDBFactory.prototype.open = function (...x) { const r = open.apply(this, x); r.addEventListener('success', () => dbs.push(r.result)); return r; };
  const on = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.closest('[aria-hidden="true"]') && getComputedStyle(e).visibility !== 'hidden'; };
  const lab = b => (b.getAttribute('aria-label') || b.innerText || '').replace(/\s+/g, ' ').trim(), btns = () => [...document.querySelectorAll('button')].filter(on);
  const until = async (f, what, ms = 25000) => { const t = performance.now(); while (performance.now() - t < ms) { const v = f(); if (v) return v; await nap(40); } throw new Error('待っても出ない: ' + what); };
  const press = async t => { (await until(() => btns().find(b => lab(b) === t || lab(b).replace(/ /g, '') === t), t)).click(); await nap(500); };
  const leaf = t => [...document.querySelectorAll('div,span')].filter(on).find(e => !e.children.length && e.textContent === t);
  const type = (sel, v, n = 0) => { const e = [...document.querySelectorAll(sel)].filter(on)[n]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, v); e.dispatchEvent(new Event('input', { bubbles:true })); };
  const io = (mode, f) => new Promise((res, rej) => { const r = open.call(indexedDB, 'doujin-register', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onerror = () => rej(r.error); r.onsuccess = () => { const t = r.result.transaction('kv', mode), q = f(t.objectStore('kv')); t.oncomplete = () => { r.result.close(); res(q.result); }; t.onerror = () => rej(t.error); }; });
  const saved = () => io('readonly', s => s.get('state'));
  const sell = async (D, then, hold) => {   // 新刊を 1 つ売り、売上が入ったその時に then をする（D: 画面）。hold: 会計完了を押す手前で止める
    const W = D.defaultView, see = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.closest('[aria-hidden="true"]') && W.getComputedStyle(e).visibility !== 'hidden'; }, bs = () => [...D.querySelectorAll('button')].filter(see);
    (await until(() => [...D.querySelectorAll('div,span')].filter(see).find(e => !e.children.length && e.textContent === '新刊'), '新刊')).closest('[style*="aspect-ratio"]').querySelector('button').click(); await nap(500);
    if (!bs().some(b => lab(b) === '¥1,000')) { [...D.querySelectorAll('div')].filter(see).find(e => /^合計金額/.test(e.innerText) && W.getComputedStyle(e).cursor === 'pointer').click(); await nap(800); }
    (await until(() => bs().find(b => lab(b) === '¥1,000'), '¥1,000')).click(); await nap(400); const pay = await until(() => bs().find(b => lab(b) === '会計完了'), '会計完了'); if (hold) return pay; pay.click();
    await new Promise(r => { const t = setInterval(() => { if (/合計金額\s*¥0(?!\d)/.test(D.body.innerText)) { clearInterval(t); then(); r(); } }, 5); });
  };
  const left = D => (/新刊\s*¥800\s*残(\d+)/.exec(D.body.innerText) || [])[1];
  // ここから先は、ページを離れたり Safari が閉じられたりするので、どこまで進んだかを localStorage に置く
  const at = () => JSON.parse(localStorage.hanpuCheck || 'null'), go = (step, n) => { localStorage.hanpuCheck = JSON.stringify({ step, n }); };
  try {
    if (at()) {
      const { step, n } = at(); await until(() => leaf('新刊'), '新刊'); await nap(1500); let s = await saved();
      if (step === 'killed') {
        await ok('会計完了を押してすぐにホームへ戻り、そのまま Safari が終わらせられても、その会計が残る', s.history.length === n + 1, [n, s.history.length]);
        delete localStorage.hanpuCheck; await say('done', ''); return;
      }
      await ok('会計のすぐあと（0.15 秒）にページを離れても、その会計が残る', s.history.length === n + 1, [n, s.history.length]);
      const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;border:0;z-index:99999;background:#fff'; f.src = '/hanpu/plain/';
      await new Promise(r => { f.onload = r; document.body.append(f); }); await nap(2000); await sell(f.contentDocument, () => {}); await nap(1500);
      await ok('もう 1 つの画面（ほかのタブ）の会計が、こちらにも入る', left(document) === left(f.contentDocument) && left(document), [left(document), left(f.contentDocument)]);
      f.remove(); const m = (await saved()).history.length; await sell(document, () => {}); await nap(1500); s = await saved();
      await ok('前から開いていたほうで会計しても、もう 1 つの画面の会計が消えない', m === s.history.length - 1 && m > n, [n, m, s.history.length]);
      // 会計完了を押した、その瞬間に裏に回る（この聞き手は、アプリの聞き手より先に動く）
      const pay = await sell(document, null, true); go('killed', s.history.length); let out = 0;
      window.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && !out++) pay.click(); }, true);
      await say('home', ''); await nap(40000); await say('ng', 'Safari が閉じられない'); await say('done', ''); return;
    }
    if (!sessionStorage.fixed) {
      await nap(1500); const c = document.createElement('canvas'); c.width = 240; c.height = 320; const g = c.getContext('2d'); for (let i = 0; i < 4000; i++) { g.fillStyle = 'hsl(' + (i * 7 % 360) + ' 60% 50%)'; g.fillRect(i * 37 % 240, i * 53 % 320, 9, 9); }
      const im = c.toDataURL('image/jpeg', .85), st = await (await fetch('/demo.json')).json(); st.events[0].items[0].image = im;
      st.history = Array.from({ length:200 }, (_, i) => ({ id:900 + i, date:'2026/12/30', time:'10:00', eventId:1, total:800, cart:[{ id:1, name:'新刊', price:800, kind:'item', qty:1, image:im }] }));   // 前の版の形（画像が取引ごとに入っている）
      await io('readwrite', s => s.put(st, 'state')); sessionStorage.fixed = im.length; location.reload(); return;
    }
    const one = Number(sessionStorage.fixed); await until(() => leaf('新刊'), '新刊'); await nap(1500);
    dbs.forEach(d => d.close()); leaf('新刊').closest('[style*="aspect-ratio"]').querySelector('button').click(); await nap(400);   // 保存先との接続を切ってから、1 つ売る
    if (!btns().some(b => lab(b) === '¥1,000')) { leaf('¥800') && 0; const d = [...document.querySelectorAll('div')].filter(on).find(e => /^合計金額/.test(e.innerText) && getComputedStyle(e).cursor === 'pointer'); d.click(); await nap(600); }
    await press('¥1,000'); await press('会計完了'); await nap(2500); let s = await saved(), size = JSON.stringify(s).length;
    await ok('保存先との接続が切れたあとの会計も保存される', s.history.length === 201, s.history.length);
    await ok('画像のある商品を 200 件売っていても、同じ画像は 1 回しか書かない（' + Math.round(200 * one / 1024) + ' → ' + Math.round(size / 1024) + ' KB）', s.long && s.long.length === 1 && size < one * 3, [size, one]);
    await press('挨拶'); await press('サークル帳'); (await until(() => btns().filter(b => b.style.width === '46px' && b.style.height === '38px').pop(), '＋')).click(); await nap(900); type('input[placeholder="例: ●●●堂"]', 'テスト堂'); await nap(200); await press('登録'); await nap(1500); s = await saved();
    await ok('サークルを新しく登録できる', s.circles.some(c => c.name === 'テスト堂'), s.circles.map(c => c.name));
    await press('商品'); await press('セット'); leaf('新刊セット').click(); await nap(1200); const row = [...document.querySelectorAll('div')].filter(e => on(e) && [...e.querySelectorAll('div')].some(d => !d.children.length && d.textContent === '既刊1') && e.querySelectorAll('button').length === 2).pop(); row.querySelectorAll('button')[1].click(); await nap(300); await press('戻る'); await nap(1500); s = await saved();
    await ok('セットの中身を変えて戻っても残る', s.events[0].bundles[0].components.length === 3, s.events[0].bundles[0].components); await say('shot', '5-fix');
    await press('レジ'); go('left', s.history.length); const put = IDBObjectStore.prototype.put; let t0 = 0, took = 0;
    IDBObjectStore.prototype.put = function (...x) { const r = put.apply(this, x); this.transaction.addEventListener('complete', () => { took = took || performance.now() - t0; }); return r; };
    await sell(document, () => { t0 = performance.now(); setTimeout(() => { navigator.sendBeacon('/say', JSON.stringify({ t:'info', x:'会計の保存にかかった時間 ' + (took ? Math.round(took) + ' ms' : 'まだ終わっていない') })); location.reload(); }, 150); });
  } catch (e) { await say('shot', 'x-fix-failed'); await say('ng', String(e && e.message || e)); await say('done', ''); }
})();
"""
got, done, dev = [], threading.Event(), {"id": None, "name": ""}

class Web(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=str(HERE.parent), **k)
    def log_message(self, *a): pass
    def reply(self, body, kind):
        body = body.encode() if isinstance(body, str) else body
        self.send_response(200); self.send_header("Content-Type", kind); self.send_header("Content-Length", str(len(body))); self.send_header("Cache-Control", "no-store"); self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        p = self.path.split("?")[0]
        if p in ("/drive.js", "/fix.js"): return self.reply(DRIVE if p == "/drive.js" else FIX, "text/javascript; charset=utf-8")
        if p == "/hanpu/fix/": return self.reply((HERE.parent / "index.html").read_text(encoding="utf-8").replace("<head>", '<head><base href="/hanpu/">', 1).replace("</body>", '<script src="/fix.js"></script></body>'), "text/html; charset=utf-8")
        if p == "/hanpu/plain/": return self.reply((HERE.parent / "index.html").read_text(encoding="utf-8").replace("<head>", '<head><base href="/hanpu/">', 1), "text/html; charset=utf-8")
        if p == "/demo.json": return self.reply(json.dumps(demo()), "application/json")
        if p in ("/hanpu/", "/hanpu/index.html"):
            return self.reply((HERE.parent / "index.html").read_text(encoding="utf-8").replace("</body>", '<script src="/drive.js"></script></body>'), "text/html; charset=utf-8")
        if p == "/hanpu/sw.js": self.send_error(404); return   # 台本を足したページを、しまわせない
        self.path = self.path.replace("/hanpu/", "/", 1)
        try: super().do_GET()
        except (ConnectionError, BrokenPipeError): pass
    def do_POST(self):
        m = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if m["t"] == "shot": subprocess.run(["xcrun", "simctl", "io", dev["id"], "screenshot", str(OUT / f"{dev['name']}-{m['x']}.png")], capture_output=True)
        elif m["t"] == "home": threading.Thread(target=away, args=(self.headers["Host"],), daemon=True).start()
        elif m["t"] == "done": done.set()
        else: got.append((m["t"], m["x"])); print(time.strftime("%H:%M:%S"), {"ok": "PASS", "ng": "FAIL", "error": "FAIL error"}.get(m["t"], " "), dev["name"], m["x"], flush=True)
        self.reply("ok", "text/plain")

def away(host):
    """ホームに戻る（ほかのアプリを前に出す）→ Safari を終わらせる → もう一度開く"""
    sim = lambda *a: subprocess.run(["xcrun", "simctl", *a], capture_output=True)
    sim("launch", dev["id"], "com.apple.Preferences"); time.sleep(4); sim("terminate", dev["id"], "com.apple.mobilesafari"); time.sleep(1.5); sim("openurl", dev["id"], f"http://{host}/hanpu/fix/")

def demo():
    d = copy.deepcopy(DEMO); pic = "data:image/jpeg;base64," + "A" * 90000; d["events"][0]["items"][1]["image"] = None
    for h in d["history"]:
        for c in h["cart"]:
            if c["id"] == 5: c["image"] = pic   # 大きい画像も流す（見た目には出ない所）
    return d

def main():
    subprocess.run(["pkill", "-x", "hanpu"]); shutil.rmtree(DATA, ignore_errors=True)
    code = OUT / "code.txt"; code.unlink(missing_ok=True)
    pc = subprocess.Popen([os.path.abspath(APP)], env={**os.environ, "HANPU_TEST_CODE_FILE": str(code), "HANPU_LINK_LOG": str(OUT / "link.log")}, stdout=open(OUT / "pc.log", "w"), stderr=subprocess.STDOUT)
    for _ in range(200):
        if code.exists() and code.read_text(): break
        time.sleep(0.1)
    if not code.exists(): print("FAIL PC 版が受け口を開かない"); print((OUT / "pc.log").read_text()[-800:]); pc.kill(); return 1
    hash_ = code.read_text()[code.read_text().index("#"):]; print("  PC のアドレスの数", (len(hash_) - 4) * 6 // 8 // 4 - 14)
    web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Web); threading.Thread(target=web.serve_forever, daemon=True).start()
    devs = [d for l in json.loads(subprocess.check_output(["xcrun", "simctl", "list", "devices", "available", "-j"]))["devices"].values() for d in l]; bad = 0
    for want in WANT:
        d = next((d for d in reversed(devs) if d["name"].startswith(want)), None)
        if not d: print("FAIL シミュレータが無い:", want, [x["name"] for x in devs]); bad += 1; continue
        dev.update(id=d["udid"], name=want.replace(" ", "")); done.clear(); got.clear(); print(time.strftime("%H:%M:%S"), "==", d["name"], flush=True)
        subprocess.run(["xcrun", "simctl", "boot", d["udid"]], capture_output=True); subprocess.run(["xcrun", "simctl", "bootstatus", d["udid"], "-b"], capture_output=True, timeout=600)
        # 起動した直後は、開くのに時間がかかって失敗することがある。先に軽いページで Safari を起こしておく
        for url in ("/hanpu/tools/site.json", "/hanpu/" + hash_):
            for i in range(8):
                r = subprocess.run(["xcrun", "simctl", "openurl", d["udid"], f"http://127.0.0.1:{web.server_port}{url}"], capture_output=True, text=True)
                if not r.returncode: break
                print(time.strftime("%H:%M:%S"), "  もう一度開く:", r.stderr.strip().split("\n")[-1], flush=True); time.sleep(10)
            time.sleep(8)
        if not done.wait(480): print("FAIL", want, "最後まで動かない", got[-3:]); subprocess.run(["xcrun", "simctl", "io", d["udid"], "screenshot", str(OUT / f"{dev['name']}-timeout.png")]); bad += 1
        bad += sum(t in ("ng", "error") for t, _ in got) + (0 if sum(t == "ok" for t, _ in got) >= 4 else 1)
        time.sleep(1.0)
        try:
            o = json.loads((DATA / "data.json").read_text(encoding="utf-8")); b = o["body"]; ok = len(b["events"]) == 1 and len(b["history"]) == 6 and len(b["circles"]) == 3 and any(len(x) > 90000 for x in o["long"])
            print("PASS" if ok else "FAIL", want, "PC に売上 6 件・サークル 3 件・画像が 1 組だけ入っている", "" if ok else [len(b["events"]), len(b["history"]), len(b["circles"])]); bad += not ok
        except Exception as e: print("FAIL", want, "PC のデータ", e); bad += 1
        # 直した所（別のページで開く。データは入れ直す）
        done.clear(); got.clear(); subprocess.run(["xcrun", "simctl", "openurl", d["udid"], f"http://127.0.0.1:{web.server_port}/hanpu/fix/"], capture_output=True)
        if not done.wait(300): print("FAIL", want, "直した所の確かめが最後まで動かない", got[-3:]); subprocess.run(["xcrun", "simctl", "io", d["udid"], "screenshot", str(OUT / f"{dev['name']}-timeout-fix.png")]); bad += 1
        bad += sum(t in ("ng", "error") for t, _ in got) + (0 if sum(t == "ok" for t, _ in got) >= 4 else 1)
        subprocess.run(["xcrun", "simctl", "shutdown", d["udid"]], capture_output=True)
    pc.kill(); print(f"== ios: {'すべて通った' if not bad else str(bad) + ' 件だめ'}"); return 1 if bad else 0

sys.exit(main())
