# セットの中身が切れないかの確かめ: イベントの複製・別のイベントからのセットの追加・前の版で切れたセットの直し
#   （中身が切れると、値段を単品の合計にしているセットが ¥0 になり、売っても単品の在庫が減らない）
# 使い方: python3 tools/set_checks.py [WxH]
import asyncio, sys, os, json, copy
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from check_common import *

W, H = map(int, (sys.argv[1] if len(sys.argv) > 1 else "1180x820").split("x"))
def item(i, n, p, s): return {"id": i, "name": n, "price": p, "stock": s, "image": None}
SETS = [{"id": 21, "name": "新刊セット", "stock": None, "image": None, "components": [{"itemId": 11, "qty": 1}, {"itemId": 12, "qty": 2}]}]
EV = {"id": 1, "name": "冬の即売会", "color": "#2a47a0", "date": "2026-12-30", "appDeadline": "", "submitDeadlines": [], "genres": [],
      "items": [item(11, "新刊", 1000, 30), item(12, "既刊", 500, 10)], "bundles": SETS,
      "registerOrder": [{"kind": "bundle", "id": 21}, {"kind": "item", "id": 12}, {"kind": "item", "id": 11}]}
def state(*events, active=1): return {"events": list(events), "history": [], "greetings": [], "circles": [], "activeEventId": active, "_v": 1}
READ = """() => new Promise(res => { const r = indexedDB.open('doujin-register', 1); r.onsuccess = () => {
  const q = r.result.transaction('kv').objectStore('kv').get('state'); q.onsuccess = () => { r.result.close(); res(q.result); }; }; })"""
def linked(e):
    ids = {i["id"] for i in e["items"]}
    return all(c["itemId"] in ids for b in e["bundles"] for c in b["components"])

async def main():
    res, errs = [], []
    def ok(name, cond, extra=""): res.append(("PASS " if cond else "FAIL ") + name + (("  — " + json.dumps(extra, ensure_ascii=False)[:300]) if extra != "" else ""))
    with Server() as srv:
        async with async_playwright() as p:
            b = await p.chromium.launch(args=["--no-sandbox"], **({"executable_path": CHROME} if CHROME else {}))
            async def use(pg, name):   # 右上のイベントの切り替えで選ぶ
                st = await pg.evaluate(READ); st["activeEventId"] = next(e["id"] for e in st["events"] if e["name"] == name)
                await pg.goto(srv.url + "guide/"); await pg.evaluate(SEED_JS, st); await pg.goto(srv.url); await pg.wait_for_timeout(1300)
            async def price(pg, name):
                await tab(pg, "レジ")
                return await pg.evaluate("""n => { const e = [...document.querySelectorAll('body *')].filter(e => e.children.length === 0 && e.textContent.trim() === n && e.getBoundingClientRect().width > 0)[0];
                    let c = e; while (c && !/¥/.test(c.innerText)) c = c.parentElement; return c.innerText.match(/¥[\\d,]+/)[0]; }""", name)
            async def sell(pg, name):
                await tab(pg, "レジ"); await tap_at_text(pg, name)
                if W < 700: await tap_at_text(pg, "合計金額", wait=700)
                await click_text(pg, "¥10,000"); await pg.wait_for_timeout(300)
                await pg.evaluate("() => { const b=[...document.querySelectorAll('button')].filter(b => /会計|完了|確定/.test(b.innerText) && b.getBoundingClientRect().width > 0); b[b.length-1].click(); }")
                await pg.wait_for_timeout(1500)

            # ── 複製 ──
            ctx, pg = await open_app(b, W, H, srv.url, errs, seed=state(EV))
            try:
                await tab(pg, "イベント"); await click_text(pg, "リスト"); await pg.wait_for_timeout(500)
                x, y = await pg.evaluate("() => { const r = document.querySelector('[data-card-id^=\"event-\"]').getBoundingClientRect(); return [r.x + 60, r.y + r.height / 2]; }")
                cdp = await ctx.new_cdp_session(pg)
                async def touch(t, px=0): await cdp.send("Input.dispatchTouchEvent", {"type": t, "touchPoints": [] if t == "touchEnd" else [{"x": x + px, "y": y}]})
                await touch("touchStart")
                for i in range(1, 26): await touch("touchMove", i * min(16, (W - 100) / 26)); await pg.wait_for_timeout(12)
                await touch("touchEnd"); await pg.wait_for_timeout(700)
                await click_text(pg, "複製する"); await pg.wait_for_timeout(1300)
                st = await pg.evaluate(READ); a, c = st["events"][0], next(e for e in st["events"] if e["id"] != 1)
                ok("duplicate: the copied set points at the copied items", linked(c) and not ({i["id"] for i in a["items"]} & {i["id"] for i in c["items"]}), c["bundles"][0]["components"])
                names = {("item", i["id"]): i["name"] for i in c["items"]} | {("bundle", i["id"]): i["name"] for i in c["bundles"]}
                ok("duplicate: the display order is kept", [names.get((o["kind"], o["id"])) for o in c["registerOrder"]] == ["新刊セット", "既刊", "新刊"], c["registerOrder"])
                ok("duplicate: the original event is untouched", a["items"] == EV["items"] and a["bundles"] == EV["bundles"] and a["registerOrder"] == EV["registerOrder"])
                await use(pg, c["name"])
                ok("duplicate: the set costs the sum of its items (¥2,000)", await price(pg, "新刊セット") == "¥2,000", await price(pg, "新刊セット"))
                await sell(pg, "新刊セット")
                st = await pg.evaluate(READ); c = next(e for e in st["events"] if e["id"] == c["id"]); a = st["events"][0]
                ok("duplicate: selling the set takes its items from the copied event's stock", [i["stock"] for i in c["items"]] == [29, 8] and [i["stock"] for i in a["items"]] == [30, 10] and st["history"][0]["total"] == 2000,
                   [[i["stock"] for i in c["items"]], [i["stock"] for i in a["items"]], len(st["history"])])
            except Exception as e: ok("duplicate", False, str(e)[:300])
            await ctx.close()

            # ── 別のイベントからセットを足す（片方の単品はもうある / もう片方は無い） ──
            ev2 = {"id": 2, "name": "春の即売会", "color": "#b83030", "date": "", "appDeadline": "", "submitDeadlines": [], "genres": [],
                   "items": [item(31, "新刊", 1200, 5)], "bundles": [], "registerOrder": [{"kind": "item", "id": 31}]}
            ctx, pg = await open_app(b, W, H, srv.url, errs, seed=state(EV, ev2, active=2))
            try:
                await tab(pg, "商品"); await click_text(pg, "セット"); await pg.wait_for_timeout(400)
                await click_text(pg, "他のイベントからセットを追加", exact=False); await pg.wait_for_timeout(500)
                xy = await pg.evaluate("""() => { const e = [...document.querySelectorAll('body *')].filter(e => e.children.length === 0 && e.textContent.trim() === '新刊セット' && e.getBoundingClientRect().width > 0).pop().getBoundingClientRect(); return [e.x + 5, e.y + e.height / 2]; }""")
                await pg.mouse.click(*xy); await pg.wait_for_timeout(300)
                await pg.evaluate("() => { const b=[...document.querySelectorAll('button')].filter(b => /追加/.test(b.innerText) && /1/.test(b.innerText) && b.getBoundingClientRect().width > 0); b[b.length-1].click(); }")
                await pg.wait_for_timeout(1200)
                st = await pg.evaluate(READ); e2 = next(e for e in st["events"] if e["id"] == 2)
                ok("set from another event: uses the item of the same name; a missing item comes along", linked(e2) and [i["name"] for i in e2["items"]] == ["既刊", "新刊"] and e2["bundles"][0]["components"][0]["itemId"] == 31,
                   [[i["id"], i["name"]] for i in e2["items"]])
                ok("set from another event: priced from this event's items (¥1,200 + ¥500×2)", await price(pg, "新刊セット") == "¥2,200", await price(pg, "新刊セット"))
                ok("set from another event: the other event is untouched", st["events"][0]["items"] == EV["items"] and st["events"][0]["bundles"] == EV["bundles"])
            except Exception as e: ok("set from another event", False, str(e)[:300])
            await ctx.close()

            # ── 前の版で複製して切れたセットは、開いたときに直る ──
            old = copy.deepcopy(EV); old.update(id=401, name="冬の即売会（コピー）"); old["items"][0]["id"], old["items"][1]["id"], old["bundles"][0]["id"] = 402, 403, 404
            ctx, pg = await open_app(b, W, H, srv.url, errs, seed=state(EV, old, active=401))
            try:
                ok("a set broken by the old version is repaired when the app opens", await price(pg, "新刊セット") == "¥2,000", await price(pg, "新刊セット"))
                await pg.wait_for_timeout(900); st = await pg.evaluate(READ); c = st["events"][1]
                ok("…its contents and the display order point at its own items", linked(c) and [o["id"] for o in c["registerOrder"]] == [404, 403, 402], c["registerOrder"])
                ok("…the rest is unchanged", st["events"][0] == EV and c["items"] == old["items"] and c["name"] == old["name"])
            except Exception as e: ok("repair", False, str(e)[:300])
            await ctx.close()
            ok("no runtime errors", not [x for x in errs if "Warning" not in x], errs[:3])
            await b.close()
    print(f"== sets {W}x{H}")
    for r in res: print(r)

asyncio.run(main())
