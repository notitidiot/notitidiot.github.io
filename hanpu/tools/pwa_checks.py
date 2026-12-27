# ホーム画面に追加して使う版（PWA）: マニフェスト・アイコン・オフラインで開ける・自動保存・番号が重ならない・使い方ページ
# 使い方: pwa_checks.py <公開するファイルのフォルダ（hanpu/）> [WxH] [置き場所のパス 例: / や /hanpu/]
import asyncio, sys, json, subprocess, time, socket, os, re
from playwright.async_api import async_playwright
DIST = sys.argv[1]
W, H = map(int, (sys.argv[2] if len(sys.argv) > 2 else "390x844").split("x"))
PREFIX = sys.argv[3] if len(sys.argv) > 3 else "/"   # 公開先でのパス（tools/site.json の URL のパス）
CHROME = "/opt/google/chrome/chrome"
ICONS = ['icon-16.png', 'icon-32.png', 'icon-152.png', 'icon-167.png', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png']

def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p

async def run():
    res = []
    def ok(name, cond, extra=""): res.append(("PASS " if cond else "FAIL ") + name + (("  — " + json.dumps(extra, ensure_ascii=False)[:400]) if extra != "" else ""))
    port = free_port()
    root = DIST
    if PREFIX != "/":
        import tempfile
        root = tempfile.mkdtemp()
        os.symlink(os.path.abspath(DIST), os.path.join(root, PREFIX.strip("/")))
    srv = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "--directory", root], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(0.8)
    URL = f"http://127.0.0.1:{port}{PREFIX}"
    try:
        async with async_playwright() as p:
            kw = {"executable_path": CHROME} if os.path.exists(CHROME) else {}
            b = await p.chromium.launch(args=["--no-sandbox"], **kw)
            ctx = await b.new_context(viewport={"width": W, "height": H}, device_scale_factor=2, is_mobile=W < 700, has_touch=True)
            pg = await ctx.new_page()
            errs = []
            pg.on("pageerror", lambda e: errs.append(str(e)))
            pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
            E = pg.evaluate
            async def ready():
                for _ in range(60):
                    if await E("() => !!document.querySelector('button') && document.body.innerText.includes('頒布レジ')"): return True
                    await pg.wait_for_timeout(100)
                return False
            await pg.goto(URL); ok("app opens", await ready())
            await E("() => { const b=document.querySelector('button[aria-label=\"ガイドを閉じる\"]'); if (b && getComputedStyle(b).visibility==='visible') b.click(); }")
            # マニフェスト・アイコン
            man = await E("() => fetch('manifest.webmanifest').then(r => r.json())")
            ok("manifest: name, standalone, start_url, icons", man.get("display") == "standalone" and man.get("name") == "頒布レジ" and len(man.get("icons", [])) >= 3, man)
            icons = await E("fs => Promise.all(fs.map(f => fetch(f).then(r => r.ok && r.headers.get('content-type'))))", ICONS)
            ok("icons are served as PNG", all(x and "png" in x for x in icons), icons)
            sizes = await E("""fs => Promise.all(fs.map(f => new Promise(res => { const i = new Image(); i.onload = () => res([f, i.naturalWidth, i.naturalHeight]); i.onerror = () => res([f, 0, 0]); i.src = f; })))""", ICONS)
            want = {f: int(f.split('-')[-1].split('.')[0]) for f in ICONS}
            ok("icon sizes match their names", all(w == h == want[f] for f, w, h in sizes), sizes)
            links = await E("""() => [...document.querySelectorAll('link[rel=apple-touch-icon], link[rel=icon]')].map(l => [l.rel, l.getAttribute('sizes'), l.getAttribute('href')])""")
            ok("home screen icons for iPhone (180) and iPad (152, 167), tab icons (32, 16)",
               {"icon-180.png", "icon-152.png", "icon-167.png", "icon-32.png", "icon-16.png"} <= {h for r, s, h in links}, links)
            meta = await E("""() => ({ vp: document.querySelector('meta[name=viewport]').content, cap: !!document.querySelector('meta[name=apple-mobile-web-app-capable]'),
              touch: document.querySelector('link[rel=apple-touch-icon]').getAttribute('href'), flag: window.__DR_PWA === true })""")
            ok("iOS meta tags (home screen app, icon, viewport-fit=cover)", meta["cap"] and meta["touch"] == "icon-180.png" and "viewport-fit=cover" in meta["vp"] and meta["flag"], meta)
            # サービスワーカー
            sw = await E("() => navigator.serviceWorker.ready.then(r => !!r.active)")
            ok("service worker is active", sw)
            await pg.reload(); await ready()
            ctl = await E("() => !!navigator.serviceWorker.controller")
            ok("page is controlled by the service worker after reload", ctl)
            cached = await E("() => caches.keys().then(ks => caches.open(ks[0]).then(c => c.keys())).then(rs => rs.map(r => new URL(r.url).pathname))")
            ok("all icons are stored for offline use", all((PREFIX + f) in cached for f in ICONS), cached)
            # 使い方ページ（guide/）: サービスワーカーがいても、アプリにすり替わらずに使い方ページが出る
            ok("the usage page is stored for offline use", (PREFIX + "guide/index.html") in cached, cached)
            is_guide = "() => document.title === '頒布レジの使い方' && !!document.querySelector('.panel') && window.__DR_PWA !== true"
            is_app = "() => window.__DR_PWA === true && !!document.querySelector('#root button')"
            await pg.goto(URL + "guide/"); await pg.wait_for_timeout(300)
            ok("usage page shows the usage page, not the app", await E(is_guide), await E("() => document.title"))
            await pg.goto(URL); ok("app opens again after the usage page", await ready() and await E(is_app))
            # 同じアドレスの下にある別のページには手を出さない（読み込みも、しまってある物も）
            imgs = await E("() => caches.keys().then(ks => caches.open(ks[0]).then(c => c.keys())).then(rs => rs.map(r => new URL(r.url).pathname).filter(p => p.includes('/guide/img/')).length)")
            ok("images on the usage page are stored once they have been shown", imgs > 0, imgs)
            ctx2 = await b.new_context(); pg2 = await ctx2.new_page(); E2 = pg2.evaluate
            await pg2.goto(URL + "guide/")
            await E2("() => Promise.all(['other-app-test', 'hanpu-000000000000'].map(k => caches.open(k).then(c => c.put('/x/' + k, new Response('1')))))")
            await pg2.goto(URL); await E2("() => navigator.serviceWorker.ready"); await pg2.wait_for_timeout(1200)
            ks = await E2("() => caches.keys()")
            ok("starting up removes only this app's old files, not another app's", "other-app-test" in ks and "hanpu-000000000000" not in ks and any(k.startswith("hanpu-") for k in ks), ks)
            await pg2.reload(); await pg2.wait_for_timeout(500)
            other = await E2("() => fetch('README.md').then(r => [r.status, !!navigator.serviceWorker.controller])")
            await pg2.goto(URL + "src/guide/index.html"); await pg2.wait_for_timeout(300)
            shown = await E2("() => [location.pathname, document.title]")
            await pg2.goto(URL); await pg2.wait_for_timeout(300)
            kept = await E2("() => caches.keys().then(ks => Promise.all(ks.map(k => caches.open(k).then(c => c.keys())))).then(a => a.flat().map(r => new URL(r.url).pathname))")
            kept = [x for x in kept if x.endswith("README.md") or "/src/" in x]
            ok("other pages under the same address load normally and are not stored", other == [200, True] and shown[0] == PREFIX + "src/guide/index.html" and not kept, [other, shown, kept])
            await ctx2.close()
            # 自動保存: イベントを作る → 開き直しても残る
            async def tab(t):
                await E("""t => { let b=[...document.querySelectorAll('button')].filter(b => !b.closest('[aria-hidden="true"]')).find(b => b.textContent.replace(/\\s+/g,'')===t);
                  if (!b) { const bar=[...document.querySelectorAll('div')].find(d => d.style.width==='52px'); const order=['レジ','商品','イベント','売上','挨拶']; b=[...bar.children].filter(c => c.tagName==='BUTTON')[order.indexOf(t)]; }
                  b.click(); }""", t)
                await pg.wait_for_timeout(450)
            async def add_event(name):
                await tab("イベント")
                await E("() => { const b=[...document.querySelectorAll('button')].filter(b => !b.closest('[aria-hidden=\"true\"]')).find(b => b.textContent.trim()==='リスト'); b && b.click(); }")
                await pg.wait_for_timeout(300)
                await E("() => { const b=[...document.querySelectorAll('button')].filter(b => !b.closest('[aria-hidden=\"true\"]') && b.style.width==='46px' && b.style.height==='38px' && b.querySelector('svg line')); b[b.length-1].click(); }")
                await pg.wait_for_timeout(700)
                await pg.locator('input[placeholder="例: コミケ000"]').fill(name)
                await E("() => [...document.querySelectorAll('button')].find(b => b.textContent.trim()==='作成').click()")
                await pg.wait_for_timeout(600)
            names = lambda: E("() => [...document.querySelectorAll('[data-card-id^=\"event-\"]')].filter(e => !e.closest('[aria-hidden=\"true\"]')).map(e => e.innerText.split('\\n')[0].trim())")
            await add_event("保存テスト1")
            n1 = await names()
            ok("a new event shows up", "保存テスト1" in n1, n1)
            await pg.wait_for_timeout(900)
            await pg.reload(); ok("app opens again", await ready())
            await tab("イベント")
            n2 = await names()
            ok("auto-save: the new event is still there after reopening", "保存テスト1" in n2, n2)
            # オフライン
            await ctx.set_offline(True)
            await pg.reload(); off = await ready()
            ok("opens with no connection (offline)", off)
            await tab("イベント")
            n3 = await names()
            ok("offline: saved data is there too", "保存テスト1" in n3, n3)
            await pg.goto(URL + "guide/"); await pg.wait_for_timeout(300)
            ok("offline: the usage page opens too", await E(is_guide), await E("() => document.title"))
            await pg.goto(URL); ok("offline: back to the app from the usage page", await ready() and await E(is_app))
            await add_event("保存テスト2")
            await pg.wait_for_timeout(900)
            await ctx.set_offline(False)
            await pg.reload(); await ready()
            await tab("イベント")
            n4 = await names()
            ok("second event saved too", "保存テスト1" in n4 and "保存テスト2" in n4, n4)
            ids = await E("""() => new Promise(res => { const r = indexedDB.open('doujin-register', 1); r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').get('state');
              q.onsuccess = () => { const d = q.result;
                res({ n: d.events.length, evIds: d.events.map(e => e.id), dup: d.events.map(e => e.id).length !== new Set(d.events.map(e => e.id)).size, hist: d.history.length, first: d.events[0].name, firstItems: d.events[0].items.length + d.events[0].bundles.length,
                  greetings: d.greetings.length, circles: d.circles.length }); }; }; })""")
            ok("event ids do not collide after reopening", not ids["dup"], ids)
            ok("a fresh install starts empty: one 新しいイベント, no items, sets, sales, circles or greetings",
               ids["first"] == "新しいイベント" and ids["firstItems"] == 0 and ids["hist"] == 0 and ids["greetings"] == 0 and ids["circles"] == 0, ids)
            page = await E("() => fetch('./').then(r => r.text())")
            page = re.sub(r"\\u([0-9a-fA-F]{4})", lambda m: chr(int(m.group(1), 16)), page)   # 日本語は \uXXXX の形で入っている
            NG = "\u30b5\u30f3\u30d7\u30eb"   # 公開版に入っていてはいけない言葉（ここには文字の番号で書く）
            ok("the public page has no sample data in it", "新しいイベント" in page and NG not in page, page.count(NG))
            ok("no runtime errors", not [x for x in errs if "Warning" not in x], errs[:3])
            await b.close()
    finally:
        srv.terminate()
    print(f"== pwa {W}x{H} {PREFIX}")
    for r in res: print(r)

asyncio.run(run())
