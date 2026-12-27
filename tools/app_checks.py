# 頒布レジの動作チェック: 会計・売上・CSV・取り消し・商品/セットの登録・イベント・挨拶・ダークモード・バックアップ/復元・リセット
# 使い方: python3 tools/app_checks.py 390x844（iPhone） / 820x1180・1180x820（iPad 縦・横）
import asyncio, sys, json, re, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from check_common import *

import tempfile
OUT = os.environ.get("CHECK_OUT") or tempfile.mkdtemp(prefix="hanpu-check-")

# 確かめ用のデータ（公開版は空で始まるので、開く前に端末に入れておく）
def _item(i, name, price, stock, new=False, r18=False):
    return {"id": i, "name": name, "price": price, "image": None, "stock": stock, "isNew": new, "isR18": r18}
TEST_EVENT = "チェック用イベント"
FIXTURE = {
    "events": [{"id": 1, "name": TEST_EVENT, "color": "#2a47a0", "date": "", "appDeadline": "", "submitDeadlines": [],
                "items": [_item(1, "本A", 800, 150, new=True), _item(2, "本B", 600, 120), _item(3, "本C", 700, 100, r18=True),
                          _item(4, "グッズA", 500, None, new=True), _item(5, "完売本", 600, 0)],
                "bundles": [{"id": 101, "name": "セットA", "priceOverride": 1500, "image": None, "stock": 120, "isNew": True, "isR18": False,
                             "components": [{"itemId": 1, "qty": 1}, {"itemId": 4, "qty": 1}]}],
                "registerOrder": [{"kind": "bundle", "id": 101}] + [{"kind": "item", "id": i} for i in (1, 2, 3, 4, 5)]}],
    "history": [],
    "greetings": [{"id": 1, "eventId": 1, "circleId": 1, "name": "サークルA", "space": "東1-01a", "done": False, "memo": "", "color": "#2a47a0"},
                  {"id": 2, "eventId": 1, "circleId": 2, "name": "サークルB", "space": "東1-02a", "done": False, "memo": "", "color": "#b83030"},
                  {"id": 3, "eventId": 1, "circleId": 3, "name": "サークルC", "space": "西1-03b", "done": True, "memo": "", "color": "#26733f"}],
    "circles": [{"id": i, "name": n, "author": "", "twitter": "", "other": "", "pixiv": "", "image": None, "imageMode": "square", "color": c}
                for i, n, c in ((1, "サークルA", "#2a47a0"), (2, "サークルB", "#b83030"), (3, "サークルC", "#26733f"))],
    "activeEventId": 1, "_v": 1,
}

async def main():
    W, H = map(int, sys.argv[1].split("x"))
    res = []; errs = []
    def ok(name, cond, extra=""):
        res.append(("PASS " if cond else "FAIL ") + name + (("  — " + json.dumps(extra, ensure_ascii=False)[:300]) if extra != "" else ""))
    async def step(name, fn):
        try:
            await fn()
        except Exception as e:
            res.append(f"FAIL {name}  — exception: {str(e)[:300]}")
    with Server() as srv:
        async with async_playwright() as p:
            b = await p.chromium.launch(args=["--no-sandbox"], **({"executable_path": CHROME} if CHROME else {}))
            ctx, pg = await open_app(b, W, H, srv.url, errs, seed=FIXTURE)
            E = pg.evaluate
            async def visible_btn(t):
                return await E("""t => { const vis = """ + VIS + """; return [...document.querySelectorAll('button')].filter(vis).some(b => (b.getAttribute('aria-label')||b.innerText||'').replace(/\\s+/g,' ').includes(t)); }""", t)
            async def stock_of(name):
                # レジのタイルの「残N」
                return await E("""n => { const vis = """ + VIS + """;
                  const el=[...document.querySelectorAll('body *')].filter(e => vis(e) && e.children.length===0 && (e.textContent||'').trim()===n)[0];
                  if (!el) return null; let c=el; for (let i=0;i<6 && c;i++) { c=c.parentElement; const m=(c.innerText||'').match(/残(\\d+)/); if (m) return +m[1]; } return null; }""", name)
            async def open_menu():
                await click_text(pg, "頒布レジ"); await pg.wait_for_timeout(450)
            async def menu_item(label):
                await open_menu()
                if not await click_text(pg, label, exact=False): raise RuntimeError("menu item not found: " + label)
                await pg.wait_for_timeout(450)

            # ── 1. レジで会計 ──
            async def s_checkout():
                await tab(pg, "レジ")
                a0, b0 = await stock_of("本A"), await stock_of("本B")
                await tap_at_text(pg, "本A")
                await tap_at_text(pg, "本B")
                tot = await E("() => document.body.innerText.includes('¥1,400')")
                ok("register: tapping two items makes the total ¥1,400", tot)
                if not await visible_btn("金額が足りません"):
                    await tap_at_text(pg, "合計金額", wait=700)
                ok("register: checkout is blocked until enough money is entered", await visible_btn("金額が足りません"))
                await click_text(pg, "¥1,000", exact=False); await click_text(pg, "¥1,000", exact=False)
                change = await E("() => /お釣り\\s*¥600/.test(document.body.innerText)")
                ok("register: ¥2,000 received shows change ¥600", change)
                await pg.screenshot(path=f"{OUT}/chk_{W}_pay.png")
                ok("register: checkout button is enabled", await click_text(pg, "会計完了", exact=False))
                await pg.wait_for_timeout(900)
                a1, b1 = await stock_of("本A"), await stock_of("本B")
                ok("register: stock goes down by one each", (a0 - a1, b0 - b1) == (1, 1), [a0, a1, b0, b1])
                ok("register: cart is empty after checkout", not await visible_btn("会計完了"))
            await step("checkout", s_checkout)

            # ── 2. 売上・CSV ──
            async def s_sales():
                await tab(pg, "売上")
                t = await text(pg)
                ok("sales: the transaction is listed (¥1,400)", "¥1,400" in t and "取引履歴" in t)
                async with pg.expect_download(timeout=8000) as dl:
                    await click_text(pg, "CSV出力")
                d = await dl.value
                path = f"{OUT}/chk_{W}.csv"; await d.save_as(path)
                csv = open(path, encoding="utf-8-sig").read()
                ok("sales: CSV is downloaded as 売上_*.csv", d.suggested_filename.startswith("売上_") and d.suggested_filename.endswith(".csv"), d.suggested_filename)
                ok("sales: CSV has the summary, per item and history sections",
                   all(s in csv for s in ("■ 売上サマリー", "■ 商品別集計", "■ 時間帯別集計", "■ 取引履歴")) and "1400" in csv and "本A" in csv)
                await click_text(pg, "商品別集計")
                t = await text(pg)
                ok("sales: per item view shows total and count", "総売上" in t and "取引回数" in t)
                await click_text(pg, "取引履歴")
            await step("sales", s_sales)

            # ── 3. 取引の削除（在庫が戻る）。メニューでボタン式にしてから ──
            async def s_delete_tx():
                await open_menu(); await click_text(pg, "ボタン"); await click_text(pg, "閉じる")
                await tab(pg, "売上")
                if not await click_text(pg, "削除"): raise RuntimeError("delete button not found")
                await pg.wait_for_timeout(400)
                await click_text(pg, "削除する")
                await pg.wait_for_timeout(600)
                ok("sales: deleting the transaction empties the history", "履歴なし" in await text(pg))
                await tab(pg, "レジ")
                ok("sales: deleting gives the stock back", (await stock_of("本A"), await stock_of("本B")) == (150, 120))
            await step("delete transaction", s_delete_tx)

            # ── 4. 単品を追加 ──
            async def s_add_item():
                await tab(pg, "商品"); await click_text(pg, "単品")
                await click_text(pg, "単品を追加"); await pg.wait_for_timeout(600)
                await pg.locator('input[placeholder="例: 同人誌A"]').fill("テスト本")
                nums = pg.locator('input[inputmode="numeric"], input[type="number"], input[inputmode="decimal"]')
                n = await nums.count()
                if n >= 2:
                    await nums.nth(0).fill("500"); await nums.nth(1).fill("10")
                else:
                    await pg.locator('input[placeholder="0"]').first.fill("500")
                await click_text(pg, "追加する"); await pg.wait_for_timeout(700)
                ok("items: a new item appears in the list", "テスト本" in await text(pg))
                await tab(pg, "レジ")
                ok("items: the new item appears on the register with its stock", await stock_of("テスト本") == 10, await stock_of("テスト本"))
            await step("add item", s_add_item)

            # ── 5. セットを追加 ──
            async def s_add_bundle():
                await tab(pg, "商品"); await click_text(pg, "セット")
                await click_text(pg, "セットを追加"); await pg.wait_for_timeout(600)
                await pg.locator('input[placeholder="例: 新刊＋ポストカードセット"]').fill("テストセット")
                for nm in ("本A", "本B"):
                    await E("""n => { const vis = """ + VIS + """;
                      const rows=[...document.querySelectorAll('body *')].filter(e => vis(e) && e.innerText && e.innerText.includes(n) && e.querySelectorAll('button').length===2);
                      const r=rows[rows.length-1]; const bs=[...r.querySelectorAll('button')]; bs[bs.length-1].click(); }""", nm)
                    await pg.wait_for_timeout(200)
                await click_text(pg, "登録する"); await pg.wait_for_timeout(700)
                ok("items: a new set appears in the list", "テストセット" in await text(pg))
            await step("add set", s_add_bundle)

            # ── 6. イベントを作って切り替える ──
            async def s_events():
                await tab(pg, "イベント")
                await click_text(pg, "リスト")
                await E("() => { const b=[...document.querySelectorAll('button')].filter(b => !b.closest('[aria-hidden=\"true\"]') && b.style.width==='46px' && b.style.height==='38px' && b.querySelector('svg line')); b[b.length-1].click(); }")
                await pg.wait_for_timeout(700)
                await pg.locator('input[placeholder="例: コミケ000"]').fill("テスト即売会")
                await click_text(pg, "作成"); await pg.wait_for_timeout(700)
                ok("events: a new event is listed", "テスト即売会" in await text(pg))
                await pg.locator('select[aria-label="使うイベント"]').first.select_option(label="テスト即売会")
                await pg.wait_for_timeout(700)
                await tab(pg, "レジ")
                t = await text(pg)
                ok("events: switching the event switches the register (new event has no items)", await stock_of("本A") is None)
                await pg.locator('select[aria-label="使うイベント"]').first.select_option(label=TEST_EVENT)
                await pg.wait_for_timeout(700)
                ok("events: switching back shows the items again", await stock_of("本A") == 150)
            await step("events", s_events)

            # ── 7. 挨拶 ──
            async def s_greet():
                await tab(pg, "挨拶"); await click_text(pg, "挨拶リスト")
                ok("greeting: starts at 1 / 3", "1 / 3 完了" in await text(pg))
                await click_text(pg, "挨拶済みにする")
                await pg.wait_for_timeout(400)
                ok("greeting: checking a circle makes it 2 / 3", "2 / 3 完了" in await text(pg))
            await step("greeting", s_greet)

            # ── 8. ダークモード ──
            async def s_dark():
                bg0 = await E("() => getComputedStyle(document.body).backgroundColor")
                await open_menu(); await click_text(pg, "ダークモード", exact=False); await click_text(pg, "閉じる")
                await pg.wait_for_timeout(400)
                bg1 = await E("() => getComputedStyle(document.body).backgroundColor")
                dark = await E("() => document.documentElement.style.colorScheme")
                await pg.screenshot(path=f"{OUT}/chk_{W}_dark.png")
                ok("menu: dark mode turns the screen dark", dark == "dark", [bg0, bg1, dark])
                await open_menu(); await click_text(pg, "ダークモード", exact=False); await click_text(pg, "閉じる")
                await pg.wait_for_timeout(300)
                ok("menu: dark mode turns off again", await E("() => document.documentElement.style.colorScheme") == "light")
            await step("dark mode", s_dark)

            # ── 9. バックアップと復元 ──
            async def s_backup():
                async with pg.expect_download(timeout=8000) as dl:
                    await menu_item("バックアップ データ")
                d = await dl.value
                path = f"{OUT}/chk_{W}_backup.json"; await d.save_as(path)
                data = json.load(open(path, encoding="utf-8-sig"))   # 先頭に BOM が付いている
                names = [e.get("name") for e in data.get("events", [])]
                ok("backup: a JSON file with the events is downloaded", "テスト即売会" in names and d.suggested_filename.endswith(".json"), [d.suggested_filename, names])
                # 変更してから復元すると、変更が消える
                await tab(pg, "イベント")
                await E("() => { const b=[...document.querySelectorAll('button')].filter(b => !b.closest('[aria-hidden=\"true\"]') && b.style.width==='46px' && b.style.height==='38px' && b.querySelector('svg line')); b[b.length-1].click(); }")
                await pg.wait_for_timeout(700)
                await pg.locator('input[placeholder="例: コミケ000"]').fill("復元で消える")
                await click_text(pg, "作成"); await pg.wait_for_timeout(700)
                ok("restore: (a change made after the backup is there before restoring)", "復元で消える" in await text(pg))
                async with pg.expect_file_chooser(timeout=8000) as fc:
                    await menu_item("バックアップから復元")
                f = await fc.value
                await f.set_files(path)
                await pg.wait_for_timeout(900)
                for lbl in ("復元する", "読み込む", "OK"):
                    if await visible_btn(lbl):
                        await click_text(pg, lbl, exact=False); await pg.wait_for_timeout(700); break
                await tab(pg, "イベント")
                t = await text(pg)
                ok("restore: the backup comes back (later change is gone)", "テスト即売会" in t and "復元で消える" not in t)
            await step("backup/restore", s_backup)

            # ── 10. リセット ──
            async def s_reset():
                await menu_item("データをリセット")
                await pg.locator('input[aria-label="確認の入力"]').fill("リセット")
                await E("() => { const d=document.querySelector('[role=alertdialog]'); const b=[...d.querySelectorAll('button')].find(b => b.innerText.trim()==='リセット'); b.click(); }")
                await pg.wait_for_timeout(900)
                await tab(pg, "イベント")
                t = await text(pg)
                ok("reset: back to the start (one empty 新しいイベント)", "テスト即売会" not in t and TEST_EVENT not in t and "新しいイベント" in t)
                await tab(pg, "商品"); await click_text(pg, "単品")
                t = await text(pg)
                ok("reset: items are gone", "テスト本" not in t and "本A" not in t)
            await step("reset", s_reset)

            await pg.screenshot(path=f"{OUT}/chk_{W}_end.png")
            ok("no runtime errors", not [x for x in errs if "Warning" not in x], errs[:3])
            await b.close()
    print(f"== app {W}x{H}")
    for r in res: print(r)

asyncio.run(main())
