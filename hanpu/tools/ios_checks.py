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
got, done, dev = [], threading.Event(), {"id": None, "name": ""}

class Web(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=str(HERE.parent), **k)
    def log_message(self, *a): pass
    def reply(self, body, kind):
        body = body.encode() if isinstance(body, str) else body
        self.send_response(200); self.send_header("Content-Type", kind); self.send_header("Content-Length", str(len(body))); self.send_header("Cache-Control", "no-store"); self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        p = self.path.split("?")[0]
        if p == "/drive.js": return self.reply(DRIVE, "text/javascript; charset=utf-8")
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
        elif m["t"] == "done": done.set()
        else: got.append((m["t"], m["x"])); print(time.strftime("%H:%M:%S"), {"ok": "PASS", "ng": "FAIL", "error": "FAIL error"}.get(m["t"], " "), dev["name"], m["x"], flush=True)
        self.reply("ok", "text/plain")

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
        subprocess.run(["xcrun", "simctl", "shutdown", d["udid"]], capture_output=True)
    pc.kill(); print(f"== ios: {'すべて通った' if not bad else str(bad) + ' 件だめ'}"); return 1 if bad else 0

sys.exit(main())
