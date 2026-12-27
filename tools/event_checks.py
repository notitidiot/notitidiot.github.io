# イベントまわりの確かめ: 日付の×・カレンダーに追加（端末のカレンダー・Google）・イベントの書き出しと読み込み
#   ・バックアップの文字化け対策（BOM）・カートの最後の区切り線・一番上の地の色・カレンダーの予定の見た目
# 使い方: python3 tools/event_checks.py [WxH]
import asyncio, sys, os, json, re
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from check_common import *
import guide_shots as gs

W, H = map(int, (sys.argv[1] if len(sys.argv) > 1 else "390x844").split("x"))
IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
OUT = tempfile.mkdtemp(prefix="hanpu-ev-")
# 共有の画面（navigator.share）の代わり: 渡されたファイルを覚えておく
SHARE_STUB = """window.__shared = []; navigator.canShare = () => true;
navigator.share = async d => { const f = d.files[0]; window.__shared.push({ name: f.name, type: f.type, text: await f.text() }); };"""
STATE = """() => new Promise(res => { const r = indexedDB.open('doujin-register', 1); r.onsuccess = () => {
  const q = r.result.transaction('kv').objectStore('kv').get('state'); q.onsuccess = () => res(q.result); }; })"""

async def main():
    res, errs = [], []
    def ok(name, cond, extra=""): res.append(("PASS " if cond else "FAIL ") + name + (("  — " + json.dumps(extra, ensure_ascii=False)[:300]) if extra != "" else ""))
    async def step(name, fn):
        try: await fn()
        except Exception as e: res.append(f"FAIL {name}  — exception: {str(e)[:300]}")
    with Server() as srv:
        async with async_playwright() as p:
            b = await p.chromium.launch(args=["--no-sandbox"], **({"executable_path": CHROME} if CHROME else {}))
            ctx = await b.new_context(viewport={"width": W, "height": H}, is_mobile=W < 700, has_touch=True, accept_downloads=True,
                                      user_agent=IPHONE_UA if W < 700 else None)
            await ctx.add_init_script(SHARE_STUB)
            pg = await ctx.new_page()
            pg.on("pageerror", lambda e: errs.append("pageerror: " + str(e)))
            pg.on("console", lambda m: errs.append("console: " + m.text) if m.type == "error" else None)
            await pg.goto(srv.url + "guide/"); await pg.evaluate(SEED_JS, gs.DEMO)
            await pg.goto(srv.url)
            for _ in range(80):
                if await pg.evaluate("() => window.__DR_PWA === true && !!document.querySelector('#root button')"): break
                await pg.wait_for_timeout(100)
            await pg.evaluate("() => { const b=document.querySelector('button[aria-label=\"ガイドを閉じる\"]'); if (b && getComputedStyle(b).visibility==='visible') b.click(); }")
            await pg.wait_for_timeout(500)
            E = pg.evaluate

            async def open_event_editor(name):
                await tab(pg, "イベント"); await click_text(pg, "リスト")
                xy = await E("""n => { const el=[...document.querySelectorAll('[data-card-id^="event-"] *')].filter(e => e.children.length===0 && e.textContent.trim()===n)[0];
                    const r=el.getBoundingClientRect(); return [r.x+r.width/2, r.y+r.height/2]; }""", name)
                await pg.mouse.click(xy[0], xy[1]); await pg.wait_for_timeout(800)

            # ── 一番上の地の色（ヘッダーと同じ） ──
            # 画面の上端に貼り付いた、幅いっぱいの不透明な部品（その背景色）
            TOP_STRIP = """() => [...document.querySelectorAll('body *')].filter(e => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
                return cs.position === 'fixed' && r.top <= 0 && r.height > 0 && r.width >= innerWidth * 0.9 && cs.visibility !== 'hidden'
                  && /^rgb\\(/.test(cs.backgroundColor) && cs.opacity === '1'; }).map(e => getComputedStyle(e).backgroundColor)"""
            async def s_top():
                bg = await E("() => [getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.body).backgroundColor]")
                ok("top of the screen (page background: body and html) matches the white header", bg == ["rgb(255, 255, 255)"] * 2, bg)
                strip = await E(TOP_STRIP)
                ok("a solid strip in the header color is pinned to the top edge (iOS colors the top from it)", strip and all(c == "rgb(255, 255, 255)" for c in strip), strip)
                # 帯があってもヘッダーのボタンはふつうに押せる（指で押す位置に置かない）
                xy = await where(pg, "頒布レジ"); await pg.mouse.click(xy[0], xy[1]); await pg.wait_for_timeout(400)
                ok("the header button still opens the menu when tapped", "メニュー" in await text(pg) and await E("() => !!document.querySelector('button[aria-label=\"閉じる\"]')"))
                await click_text(pg, "閉じる"); await pg.wait_for_timeout(400)
            await step("top color", s_top)

            # ── カートの最後の行に区切り線がない ──
            async def s_cart():
                await tab(pg, "レジ")
                await gs.tap_name(pg, "新刊"); await gs.tap_name(pg, "既刊1")
                if W < 700: await tap_at_text(pg, "合計金額", wait=700)
                rows = await E("""() => [...document.querySelectorAll('button[aria-label="1つ減らす"]')].filter(b => b.getBoundingClientRect().width > 0)
                    .map(b => { let r = b; for (let i = 0; i < 4 && r; i++) { r = r.parentElement; if (getComputedStyle(r).paddingTop === '6px') break; } return getComputedStyle(r).borderBottomStyle; })""")
                if W < 700: ok("cart: no separator under the last item (it sits in a frame)", rows[:1] == ["solid"] and rows[-1:] == ["none"], rows)
                await click_text(pg, "選択クリア")
            await step("cart", s_cart)

            # ── 日付の×・カレンダーに追加 ──
            async def s_calendar():
                await pg.reload(); await pg.wait_for_timeout(1200)
                await open_event_editor("冬の即売会")
                labels = await E("() => [...document.querySelectorAll('button')].map(b => b.innerText.trim()).filter(t => /カレンダー|ファイル|書き出す/.test(t))")
                want = "iPhone のカレンダー" if W < 700 else "カレンダーのファイル"
                ok("event editor shows 'add to calendar' (device calendar + Google) and 'export'", want in labels and "Google カレンダー" in labels and "このイベントを書き出す" in labels, labels)
                if W < 700:
                    await click_text(pg, "iPhone のカレンダー"); await pg.wait_for_timeout(600)
                    sh = await E("() => window.__shared")
                    t = sh[0]["text"] if sh else ""
                    ok("iPhone: the calendar file goes to the share sheet as text/calendar", sh and sh[0]["type"] == "text/calendar" and sh[0]["name"].endswith(".ics"), [x["name"] for x in sh])
                else:
                    async with pg.expect_download(timeout=8000) as dl:
                        await click_text(pg, "カレンダーのファイル")
                    d = await dl.value; path = f"{OUT}/cal.ics"; await d.save_as(path); t = open(path, encoding="utf-8", newline="").read()   # 改行（CRLF）をそのまま読む
                    ok("PC: the calendar file is saved as .ics", d.suggested_filename.endswith(".ics"), d.suggested_filename)
                ok("calendar file: one all-day event on the event date", t.startswith("BEGIN:VCALENDAR\r\n") and t.count("BEGIN:VEVENT") == 1
                   and "DTSTART;VALUE=DATE:20261230" in t and "DTEND;VALUE=DATE:20261231" in t and "SUMMARY:冬の即売会" in t, t[:300])
                ok("calendar file: lines are folded to 75 bytes", all(len(l.encode()) <= 75 for l in t.split("\r\n")), max(len(l.encode()) for l in t.split("\r\n")))
                # 申込締切を入れる → 2件。Google は選んで開く
                await pg.locator('input[type="date"]').nth(1).fill("2026-11-01"); await pg.wait_for_timeout(300)
                await click_text(pg, "Google カレンダー"); await pg.wait_for_timeout(300)
                await ctx.route("https://calendar.google.com/**", lambda r: r.fulfill(status=200, body="ok", content_type="text/plain"))   # ここからは外に出られないので、開いた先を確かめるだけ
                async with ctx.expect_page(timeout=8000) as np:
                    await click_text(pg, "申込締切", exact=False, nth=0)
                newp = await np.value; url = newp.url
                await newp.close()
                ok("Google: choosing a date opens Google Calendar with that date filled in",
                   "calendar.google.com/calendar/render" in url and "dates=20261101/20261102" in url and "%E7%94%B3%E8%BE%BC%E7%B7%A0%E5%88%87" in url, url[:200])
                # 日付の×: 押せる範囲が広く、押すと消える
                box = await E("""() => [...document.querySelectorAll('button[aria-label="日付を消す"]')].map(b => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; })""")
                ok("date clear buttons have a large tap area (44 wide, full height)", box and all(w >= 44 and h >= 40 for w, h in box), box)
                await pg.locator('button[aria-label="日付を消す"]').nth(1).click(); await pg.wait_for_timeout(300)
                v = await E("() => [...document.querySelectorAll('input[type=date]')].map(i => i.value)")
                ok("tapping × clears that date only", v[:2] == ["2026-12-30", ""], v)
            await step("calendar", s_calendar)

            # ── このイベントを書き出す → ファイルから読み込む ──
            exported = {}
            async def s_export():
                async with pg.expect_download(timeout=8000) as dl:
                    await click_text(pg, "このイベントを書き出す")
                d = await dl.value; path = f"{OUT}/event.json"; await d.save_as(path)
                raw = open(path, "rb").read()
                data = json.loads(raw.decode("utf-8-sig"))
                exported.update(path=path, data=data)
                ok("event file: starts with BOM and keeps Japanese", raw[:3] == b"\xef\xbb\xbf" and "冬の即売会".encode() in raw, d.suggested_filename)
                ok("event file: the event, its sales, greetings and their circles",
                   data.get("kind") == "hanpu-event" and data["event"]["name"] == "冬の即売会" and len(data["history"]) == 6
                   and len(data["greetings"]) == 3 and len(data["circles"]) == 3, [len(data.get(k, [])) for k in ("history", "greetings", "circles")])
                await click_text(pg, "閉じる"); await pg.wait_for_timeout(500)
            await step("export", s_export)

            async def s_import():
                await tab(pg, "イベント"); await click_text(pg, "リスト")
                await E("() => { const b=[...document.querySelectorAll('button')].filter(b => !b.closest('[aria-hidden=\"true\"]') && b.style.width==='46px' && b.style.height==='38px' && b.querySelector('svg line')); b[b.length-1].click(); }")
                await pg.wait_for_timeout(700)
                async with pg.expect_file_chooser(timeout=8000) as fc:
                    await click_text(pg, "ファイルから読み込む")
                f = await fc.value; await f.set_files(exported["path"]); await pg.wait_for_timeout(1200)
                t = await text(pg)
                ok("import: the event is added as a new event (name made unique), the form closes", "冬の即売会（2）" in t and "イベントを作成" not in t)
                st = await E(STATE)
                evs = {e["name"]: e for e in st["events"]}
                a, n = evs.get("冬の即売会"), evs.get("冬の即売会（2）")
                ids_a = {i["id"] for i in a["items"]}; ids_n = {i["id"] for i in n["items"]}
                comp_ok = all(c["itemId"] in ids_n for bnd in n["bundles"] for c in bnd["components"])
                order_ok = {o["id"] for o in n["registerOrder"]} == ids_n | {bb["id"] for bb in n["bundles"]}
                hist_n = [h for h in st["history"] if h["eventId"] == n["id"]]
                ok("import: new numbers for items/sets, sets and order point at the new items", not (ids_a & ids_n) and comp_ok and order_ok)
                ok("import: sales come along, attached to the new event, with the new item numbers",
                   len(hist_n) == 6 and all(ci["id"] in ids_n for h in hist_n for ci in h["cart"]), len(hist_n))
                ok("import: greetings come along; the same circles are not added twice",
                   len([g for g in st["greetings"] if g["eventId"] == n["id"]]) == 3 and len(st["circles"]) == 3, len(st["circles"]))
                # 全体の復元にイベントのファイルを選んでも、そのイベントが足されるだけ
            await step("import", s_import)

            # ── 全体のバックアップ: BOM 付きで日本語が化けない ──
            async def s_backup():
                await click_text(pg, "頒布レジ"); await pg.wait_for_timeout(450)
                async with pg.expect_download(timeout=8000) as dl:
                    await click_text(pg, "バックアップ データ", exact=False)
                d = await dl.value; path = f"{OUT}/backup.json"; await d.save_as(path)
                raw = open(path, "rb").read()
                data = json.loads(raw.decode("utf-8-sig"))
                ok("backup: starts with BOM, Japanese intact, all events inside", raw[:3] == b"\xef\xbb\xbf" and "冬の即売会".encode() in raw and len(data["events"]) == 2)
                await pg.keyboard.press("Escape"); await click_text(pg, "閉じる"); await pg.wait_for_timeout(300)
            await step("backup", s_backup)

            # ── カレンダーの予定: 角丸の枠の左に色の線を付けない。丸い点も使わず、見出し（開催日など）をカレンダーの印と同じ形にする ──
            TAGS = """() => [...document.querySelectorAll('body *')].filter(e => { const r = e.getBoundingClientRect();
                return r.width > 0 && e.children.length === 0 && /^(開催日|申込締切|入稿締切)/.test(e.textContent.trim()) && getComputedStyle(e).borderLeftWidth === '2px'; })
                .map(e => { const cs = getComputedStyle(e); return [e.textContent.trim(), cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.backgroundColor]; })"""
            ROUND = """() => [...document.querySelectorAll('body *')].filter(e => { const r = e.getBoundingClientRect();
                return (r.width === 9 || r.width === 10) && r.width === r.height && getComputedStyle(e).borderRadius === '50%'; }).length"""
            def tag_ok(t): return t[1] == "0px" and t[2] == "3px" and t[3] not in ("rgba(0, 0, 0, 0)", "transparent")
            async def s_cal_view():
                # 過去の日付も1つ入れておく（31日前の申込締切）
                import datetime
                past = (datetime.date.today() - datetime.timedelta(days=31)).isoformat()
                await pg.goto(srv.url + "guide/"); st = await E(STATE)
                st["events"][0]["appDeadline"] = past; await E(SEED_JS, st)
                await pg.goto(srv.url); await pg.wait_for_timeout(1500)
                await tab(pg, "イベント"); await click_text(pg, "カレンダー"); await pg.wait_for_timeout(600)
                xy = await E("""() => { const c=[...document.querySelectorAll('body *')].filter(e => { const r=e.getBoundingClientRect();
                    return e.children.length===0 && e.textContent.trim()==='30' && r.width > 0 && r.left >= 0 && r.right <= innerWidth; });
                    const el = c[0]; if (!el) return null; const r=el.getBoundingClientRect(); return [r.x+r.width/2, r.y+r.height/2]; }""")
                await pg.mouse.click(xy[0], xy[1]); await pg.wait_for_timeout(700)
                bars = await E("""() => [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().width > 0 && parseFloat(getComputedStyle(e).borderLeftWidth) >= 3
                    && getComputedStyle(e).borderTopWidth === '0px').map(e => e.innerText.slice(0, 20))""")
                tags = await E(TAGS); dots = await E(ROUND)
                ok("calendar day: no line on the left of rounded cards, no round dots", not bars and dots == 0, [bars, dots])
                ok("calendar day: '開催日' is a tag like the calendar marks (thin left line, square left corners)", any(t[0] == "開催日" and tag_ok(t) for t in tags), tags)
                await pg.screenshot(path=f"{OUT}/calendar_day.png")
                # 予定リスト
                await pg.keyboard.press("Escape"); await pg.mouse.click(8, H // 2); await pg.wait_for_timeout(400)
                await E("""() => { const b=[...document.querySelectorAll('button')].find(b => { const s=b.querySelector('svg');
                    return s && s.querySelectorAll('line').length===3 && !s.querySelector('rect,polyline,path') && b.style.width==='46px'; }); b.click(); }""")
                await pg.wait_for_timeout(600)
                tags = await E(TAGS); dots = await E(ROUND); body = await text(pg)
                kinds = sorted(t[0] for t in tags)
                ok("schedule list: every entry's heading is a calendar-style tag, no round dots", "開催日" in kinds and "申込締切" in kinds and all(tag_ok(t) for t in tags) and dots == 0, [tags, dots])
                ok("schedule list: past entries say '31日前' (no minus sign)", "31日前" in body and not re.search(r"-\d+日前", body), re.findall(r"-?\d+日前", body))
                await pg.screenshot(path=f"{OUT}/schedule_list.png")
                await E("""() => { const b=[...document.querySelectorAll('button')].find(b => b.style.width==='46px' && b.style.height==='38px' && b.querySelector('svg rect')); b && b.click(); }""")
                await pg.wait_for_timeout(300)
            await step("calendar view", s_cal_view)

            # ── ダークモード: 一番上も暗い色 ──
            async def s_dark():
                await click_text(pg, "頒布レジ"); await pg.wait_for_timeout(400)
                await click_text(pg, "ダークモード", exact=False); await click_text(pg, "閉じる"); await pg.wait_for_timeout(400)
                bg = await E("() => [getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.body).backgroundColor]")
                ok("dark mode: top of the screen (body and html) matches the dark header", bg == ["rgb(30, 30, 30)"] * 2, bg)
                strip = await E(TOP_STRIP)
                ok("dark mode: the strip pinned to the top edge is the dark header color", strip and all(c == "rgb(30, 30, 30)" for c in strip), strip)
                await click_text(pg, "頒布レジ"); await pg.wait_for_timeout(400)
                await click_text(pg, "ダークモード", exact=False); await click_text(pg, "閉じる")
            await step("dark", s_dark)

            ok("no runtime errors", not [x for x in errs if "Warning" not in x], errs[:3])
            await b.close()
    print(f"== events {W}x{H}  ({OUT})")
    for r in res: print(r)

asyncio.run(main())
