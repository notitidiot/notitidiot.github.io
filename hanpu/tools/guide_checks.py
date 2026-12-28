# 使い方ページ（guide/）の確かめ: 項目の切り替え・前へ／次へ・戻る・直接のリンク・画像・はみ出し・ダークモード・アプリを開く
# 使い方: guide_checks.py [WxH]   例: 390x844（iPhone）・1024x1366 と 1366x1024（iPad Pro）・1440x900（パソコン）
import asyncio, sys, json, re
from playwright.async_api import async_playwright
from check_common import Server, CHROME, SITE, PREFIX

W, H = map(int, (sys.argv[1] if len(sys.argv) > 1 else "390x844").split("x"))
IDS = ["about", "start", "prepare", "checkout", "sales", "greet", "pc", "data", "help"]
NAV = ["はじめに", "使い始める", "準備", "会計", "売上", "挨拶回り", "PC で集計", "データ", "困ったとき"]
TITLES = ["はじめに", "使い始める", "イベントの前に", "当日の会計", "売上を見る", "挨拶回り", "家の PC で集計", "データを守る", "困ったとき"]
LIGHT, DARK = "rgb(240, 237, 230)", "rgb(20, 20, 20)"
WIDE = W >= 1000   # 広い画面は左の一覧、狭い画面は上の切り替え

async def run():
    res = []
    def ok(name, cond, extra=""): res.append(("PASS " if cond else "FAIL ") + name + (("  — " + json.dumps(extra, ensure_ascii=False)[:400]) if extra != "" else ""))
    with Server() as s:
        GUIDE = s.url + "guide/"
        async with async_playwright() as p:
            kw = {"executable_path": CHROME} if CHROME else {}
            b = await p.chromium.launch(args=["--no-sandbox"], **kw)
            async def page(scheme, hash_=""):
                ctx = await b.new_context(viewport={"width": W, "height": H}, is_mobile=W < 700, has_touch=True, color_scheme=scheme, reduced_motion="reduce")
                pg = await ctx.new_page()
                errs, bad = [], []
                pg.on("pageerror", lambda e: errs.append(str(e)))
                pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
                pg.on("response", lambda r: bad.append(f"{r.status} {r.url}") if r.status >= 400 else None)
                pg.on("requestfailed", lambda r: bad.append("failed " + r.url))
                await pg.goto(GUIDE + hash_); await pg.wait_for_load_state("load"); await pg.wait_for_timeout(200)
                return ctx, pg, errs, bad

            ctx, pg, errs, bad = await page("light")
            E = pg.evaluate
            NAVSEL = ".side a[href^='#']" if WIDE else ".chips a"
            STATE = """s => ({ shown: [...document.querySelectorAll('.panel')].filter(p => getComputedStyle(p).display !== 'none').map(p => p.id),
                hash: location.hash, y: Math.round(scrollY),
                current: [...document.querySelectorAll(s)].filter(a => a.getAttribute('aria-current') === 'page').map(a => a.getAttribute('href')) })"""
            async def state(): return await E(STATE, NAVSEL)
            ok("page opens: title", await E("() => document.title") == "頒布レジの使い方", await E("() => document.title"))
            panels = await E("() => [...document.querySelectorAll('.panel')].map(p => [p.id, p.querySelector('h2').textContent.trim()])")
            ok("all 9 sections are there, in order", panels == [list(x) for x in zip(IDS, TITLES)], panels)
            for sel, name in ((".chips a", "top switcher"), (".side a[href^='#']", "side list")):
                t = await E("s => [...document.querySelectorAll(s)].map(a => a.textContent.replace(/^\\s*\\d+/, '').trim())", sel)
                ok(f"{name} lists every section", t == NAV, t)
            vis = await E("() => [getComputedStyle(document.querySelector('.chips-wrap')).display, getComputedStyle(document.querySelector('.side')).display]")
            ok("wide screen: list on the left" if WIDE else "narrow screen: switcher at the top", (vis[0] == "none" and vis[1] != "none") if WIDE else (vis[0] != "none" and vis[1] == "none"), vis)
            st = await state()
            ok("starts at はじめに, only one section shown", st["shown"] == ["about"] and st["current"] == ["#about"], st)

            # 項目を順に押す
            seen = []
            for i, (id_, label) in enumerate(zip(IDS, NAV)):
                if i == 0: continue
                await E("() => scrollTo(0, 400)")
                await pg.locator(NAVSEL, has_text=re.compile(label + "$")).first.click(); await pg.wait_for_timeout(250)
                seen.append(await state())
            good = all(st["shown"] == [i] and st["hash"] == "#" + i and st["current"] == ["#" + i] and st["y"] == 0 for st, i in zip(seen, IDS[1:]))
            ok("each item shows only its section, marks it and goes to the top", good, [s_["shown"] + [s_["hash"], s_["y"]] for s_ in seen])

            # 前へ／次へ
            await pg.goto(GUIDE); await pg.wait_for_timeout(200)
            order = []
            for _ in range(len(IDS)):
                await pg.locator(".panel.active .pager .next").click(); await pg.wait_for_timeout(200)
                order.append((await state())["shown"][0])
            ok("'次へ' goes through every section and back to the first", order == IDS[1:] + ["about"], order)
            await pg.locator(".panel.active .pager .next").click(); await pg.wait_for_timeout(200)   # → 使い始める
            await pg.locator(".panel.active .pager .prev").click(); await pg.wait_for_timeout(200)
            ok("'前へ' goes back one", (await state())["shown"] == ["about"])
            # 戻るボタン
            await pg.locator(NAVSEL, has_text=re.compile("会計$")).first.click(); await pg.wait_for_timeout(200)
            await pg.locator(NAVSEL, has_text=re.compile("売上$")).first.click(); await pg.wait_for_timeout(200)
            await pg.go_back(); await pg.wait_for_timeout(300)
            ok("browser back returns to the previous section", (await state())["shown"] == ["checkout"], await state())

            # どの項目でも: 画像が出る・横にはみ出さない
            imgs, wide = {}, {}
            for id_ in IDS:
                await E("id => { location.hash = id; }", id_); await pg.wait_for_timeout(250)
                await E("""() => Promise.race([new Promise(r => setTimeout(r, 5000)), Promise.all([...document.querySelectorAll('.panel.active img')].map(i => {
                    i.loading = 'eager'; return i.complete && i.naturalWidth ? 0 : new Promise(r => { i.onload = i.onerror = r; }); }))])""")
                imgs[id_] = await E("() => [...document.querySelectorAll('.panel.active img')].map(i => [i.getAttribute('src'), i.naturalWidth])")
                wide[id_] = await E("() => document.documentElement.scrollWidth - innerWidth")
            ok("images in every section load", all(w > 0 for v in imgs.values() for _, w in v) and sum(len(v) for v in imgs.values()) >= 12, {k: len(v) for k, v in imgs.items()})
            ok("no sideways scrolling in any section", all(v <= 0 for v in wide.values()), wide)

            dead = await E("ids => [...document.querySelectorAll('a[href^=\"#\"]')].map(a => a.getAttribute('href').slice(1)).filter(h => !ids.includes(h))", IDS)
            ok("every link inside the page goes to a section", not dead, dead)
            app = await E("() => [...document.querySelectorAll('a.open, a.side-open, #start a.url')].map(a => a.href)")
            ok("'アプリを開く' and the address point to the app", len(app) == 3 and all(h == s.url for h in app), app)
            ext = await E("() => [...document.querySelectorAll('a[href^=\"http\"]:not(.dl)')].map(a => [a.href, a.target, a.rel])")
            ok("the contact link points to this repository's Issues", any(h == "https://github.com/" + SITE["repo"] + "/issues" for h, _, _ in ext), ext)
            ok("outside links open in a new tab safely", ext and all(t == "_blank" and "noopener" in r for _, t, r in ext), ext)
            dl = await E("() => [...document.querySelectorAll('a.dl')].map(a => [a.href, a.target])"); rel = f"https://github.com/{SITE['repo']}/releases/download/hanpu-pc/"
            ok("the PC version's download button points to this repository's release, and its licenses are linked", dl == [[rel + "Hanpu.exe", ""]] and any(h == rel + "LICENSES.txt" for h, _, _ in ext), dl)
            ok("no unfilled {{...}} is left in the page", "{{" not in await E("() => document.documentElement.outerHTML"))
            icons = await E("""() => Promise.all([...document.querySelectorAll('link[rel=apple-touch-icon], link[rel=icon]')].map(l =>
                new Promise(res => { const i = new Image(); i.onload = () => res([l.rel, l.getAttribute('href'), i.naturalWidth]); i.onerror = () => res([l.rel, l.getAttribute('href'), 0]); i.src = l.href; })))""")
            ok("page icon for the share sheet / home screen / tabs is the app icon", ["apple-touch-icon", "../icon-180.png", 180] in icons and all(w > 0 for _, _, w in icons), icons)
            ok("no manifest (adding this page does not pretend to be the app)", await E("() => document.querySelectorAll('link[rel=manifest]').length") == 0)
            og = await E("() => Object.fromEntries([...document.querySelectorAll('meta[property^=\"og:\"], meta[name^=\"twitter:\"]')].map(m => [m.getAttribute('property') || m.name, m.content]))")
            ok("link previews have the title and the app icon", og.get("og:title") == "頒布レジの使い方" and og.get("og:image") == SITE["url"] + "icon-512.png" and og.get("og:url") == SITE["url"] + "guide/" and og.get("twitter:card") == "summary", og)
            emoji = await E("() => (document.body.innerText.match(/(?![\\u00a9\\u00ae])\\p{Extended_Pictographic}/gu) || [])")
            ok("no emoji", not emoji, emoji)
            ok("light colors by default", await E("() => getComputedStyle(document.body).backgroundColor") == LIGHT)
            small = await E("""s => { const r = []; document.querySelectorAll(s + ', a.open, .panel.active .pager a').forEach(e => {
                const b = e.getBoundingClientRect(); if (b.width && b.height && b.height < 36) r.push([e.textContent.trim(), Math.round(b.height)]); }); return r; }""", NAVSEL)
            ok("buttons and links are big enough to tap", not small, small)

            # 直接のリンクで開く
            await pg.goto(GUIDE + "#checkout"); await pg.wait_for_timeout(300)
            st = await state()
            ok("a link to a section (#checkout) opens that section at the top", st["shown"] == ["checkout"] and st["y"] == 0, st)
            # アプリを開く
            await pg.locator("a.open").click(); await pg.wait_for_timeout(300)
            for _ in range(60):
                if await E("() => window.__DR_PWA === true && !!document.querySelector('#root button')"): break
                await pg.wait_for_timeout(100)
            ok("'アプリを開く' opens the app", await E("() => [location.pathname, window.__DR_PWA === true]") == [PREFIX, True])
            ok("nothing fails to load", not bad, bad)
            ok("no runtime errors", not errs, errs[:3])
            await ctx.close()

            # 端末が暗い配色のとき
            ctx, pg, errs, bad = await page("dark", "#data")
            d = await pg.evaluate("() => getComputedStyle(document.body).backgroundColor")
            ok("follows the device's dark setting", d == DARK, d)
            ok("dark: no runtime errors", not errs and not bad, errs[:3] + bad[:3])
            await ctx.close()
            await b.close()
    print(f"== guide {W}x{H}")
    for r in res: print(r)

asyncio.run(run())
