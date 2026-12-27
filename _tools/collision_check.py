# アプリどうしがぶつからないかを確かめる。1つのブラウザで全部のアプリを開き、置き場所と、ブラウザの中に作る名前が重ならないことを見る
# 使い方: collision_check.py [フォルダ:/場所/ ...]
#   このリポジトリのアプリ（いちばん上のフォルダのうち index.html があるもの）は、書かなくても入る。
#   別のリポジトリから公開しているアプリは、公開しているファイルのフォルダと場所を足す（例: ../myapp/dist:/myapp/）
# 必要なもの: Python 3（playwright と Chromium）
import asyncio, http.server, itertools, json, os, re, sys, threading
from playwright.async_api import async_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
CHROME = "/opt/google/chrome/chrome" if os.path.exists("/opt/google/chrome/chrome") else None
HERE = [("/" + d + "/", os.path.join(ROOT, d)) for d in sorted(os.listdir(ROOT)) if os.path.isfile(os.path.join(ROOT, d, "index.html"))]
EXTRA = [("/" + a.rsplit(":", 1)[1].strip("/") + "/", os.path.abspath(a.rsplit(":", 1)[0])) for a in sys.argv[1:]]
APPS = HERE + EXTRA
KINDS = {"caches": "Cache", "dbs": "IndexedDB", "local": "localStorage", "session": "sessionStorage", "cookies": "Cookie"}

class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".webmanifest": "application/manifest+json", ".wasm": "application/wasm", ".js": "text/javascript"}
    def translate_path(self, path):
        p = path.split("?", 1)[0].split("#", 1)[0]
        for pre, folder in EXTRA:
            if p.startswith(pre):
                self.directory = folder
                return super().translate_path("/" + p[len(pre):])
        self.directory = ROOT
        return super().translate_path(path)
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache"); super().end_headers()
    def log_message(self, *a): pass

NAMES = """async () => ({
  caches: await caches.keys(), dbs: (await indexedDB.databases()).map(d => d.name), local: Object.keys(localStorage), session: Object.keys(sessionStorage),
  cookies: document.cookie.split(';').map(c => c.split('=')[0].trim()).filter(Boolean),
  sw: (await navigator.serviceWorker.getRegistrations()).map(r => new URL(r.scope).pathname),
  ctl: navigator.serviceWorker.controller && new URL(navigator.serviceWorker.controller.scriptURL).pathname })"""
MANIFEST = """async () => { const l = document.querySelector('link[rel=manifest]'); if (!l) return null; const m = await (await fetch(l.href)).json();
  const start = new URL(m.start_url || location.href, l.href), scope = new URL(m.scope || '.', start), id = new URL(m.id || start, start);
  return { start: start.pathname, scope: scope.pathname, id: id.pathname + id.search }; }"""
# ほかのアプリの物の代わり。どのアプリを開いても残っていなければならない
DUMMY = """async () => { localStorage.setItem('collision-check:x', '1'); await (await caches.open('collision-check-1')).put('/collision-check', new Response('1'));
  await new Promise((ok, ng) => { const r = indexedDB.open('collision-check', 1); r.onsuccess = () => { r.result.close(); ok(); }; r.onerror = ng; }); }"""
prefix = lambda name: re.split(r"[-_:.@/]", name)[0]   # Cache は、名前の頭が同じだと片づけのときに相手の物を消しやすい

async def main():
    res = []
    def ok(name, cond, extra=""): res.append(("PASS " if cond else "FAIL ") + name + (("  — " + json.dumps(extra, ensure_ascii=False)[:500]) if extra != "" else ""))
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_port}"
    paths = [a for a, _ in APPS]
    ok("every app has its own place", len(set(paths)) == len(paths) and not any(a != b and a.startswith(b) for a in paths for b in paths), paths)
    for path, folder in APPS:   # 画面を開くだけでは分からないもの: まるごと消す書き方
        bad = []
        for d, ds, fs in os.walk(folder):
            ds[:] = [x for x in ds if x not in ("node_modules", "src", "tools", ".git")]
            for f in fs:
                if f.endswith((".js", ".mjs", ".html")) and re.search(r"(local|session)Storage\s*\.\s*clear\s*\(", open(os.path.join(d, f), encoding="utf-8", errors="replace").read()): bad.append(f)
        ok(f"{path}: does not wipe everything (no localStorage.clear)", not bad, bad)
    async with async_playwright() as p:
        b = await p.chromium.launch(args=["--no-sandbox"], **({"executable_path": CHROME} if CHROME else {}))
        async def visit(pg, path):
            await pg.goto(base + path, wait_until="load"); await pg.wait_for_timeout(1800)
        own = {}
        for path, _ in APPS:   # 1つずつ、まっさらなブラウザで開いて、そのアプリが作る名前を集める
            ctx = await b.new_context(); pg = await ctx.new_page()
            await visit(pg, path); await visit(pg, path)
            own[path] = n = await pg.evaluate(NAMES); man = await pg.evaluate(MANIFEST)
            ok(f"{path}: Service Worker and manifest stay inside its own folder", all(s.startswith(path) for s in n["sw"]) and (not man or all(v.startswith(path) for v in man.values())), {"sw": n["sw"], "manifest": man})
            await ctx.close()
        for a, c in itertools.combinations(paths, 2):
            same = {KINDS[k]: sorted(set(own[a][k]) & set(own[c][k])) for k in KINDS}
            same["Cache の名前の頭"] = sorted({prefix(x) for x in own[a]["caches"]} & {prefix(x) for x in own[c]["caches"]})
            same = {k: v for k, v in same.items() if v}
            ok(f"{a} and {c} use different names", not same, same or {k: [own[a][k][:4], own[c][k][:4]] for k in ("caches", "dbs", "local")})
        # いっしょに使う: 順に2回ずつ開き、1つ開くたびに、ほかのアプリの物が消えていないかを見る
        ctx = await b.new_context(); pg = await ctx.new_page()
        await pg.goto(base + paths[0]); await pg.evaluate(DUMMY)
        ctl, lost, before = {}, {}, await pg.evaluate(NAMES)
        for path in ["/"] + paths + paths:
            await visit(pg, path); now = await pg.evaluate(NAMES); ctl[path] = now["ctl"]
            gone = {KINDS[k]: x for k in ("caches", "dbs", "local") if (x := [v for v in before[k] if v not in now[k] and v not in own.get(path, {k: []})[k]])}
            if gone: lost[path] = {**lost.get(path, {}), **gone}
            before = now
        ok("opening every app in turn: none of them removes another app's things", not lost, lost or now["caches"])
        ok("each app is run by its own Service Worker, and none sits at the top", "/" not in now["sw"] and all(ctl[x] is None or ctl[x].startswith(x) for x in paths), {"sw": now["sw"], "ctl": ctl})
        await ctx.set_offline(True)
        for path in paths:
            if not own[path]["sw"]: continue
            try:
                await visit(pg, path); shown = await pg.evaluate("() => document.title + ' / ' + document.body.innerText.replace(/\\s+/g, ' ').slice(0, 40)")
            except Exception as e: shown = ""; err = str(e)[:120]
            ok(f"{path}: still opens with no connection after the others were used", bool(shown.strip(" /")), shown or err)
        await b.close()
    srv.shutdown()
    print("== collision check:", " ".join(paths))
    for r in res: print(r)
    return any(r.startswith("FAIL") for r in res)

sys.exit(1 if asyncio.run(main()) else 0)
