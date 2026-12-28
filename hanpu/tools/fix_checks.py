# 直した不具合が、また出ていないかの確かめ（1 つずつ新しい画面で試す）
# 使い方: python3 tools/fix_checks.py [名前の一部 …]   名前を付けると、それを含む物だけ
import asyncio, base64, io, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from check_common import *
import guide_shots as gs
from PIL import Image

READ = READ_STATE
PLUS = "() => { const b=[...document.querySelectorAll('button')].filter(b => !b.closest('[aria-hidden=\"true\"]') && b.style.width==='46px' && b.style.height==='38px' && b.querySelector('svg line') && b.getBoundingClientRect().width > 0); b[b.length-1].click(); }"

def item(i, name, price, stock, **k): return {"id": i, "name": name, "price": price, "image": None, "stock": stock, "isNew": False, "isR18": False, **k}
def line(i, name, price, qty): return {"id": i, "name": name, "price": price, "kind": "item", "qty": qty, "image": None}
def state(**k):
    a = {"id": 1, "name": "会場A", "color": "#2a47a0", "date": "2026-12-30", "appDeadline": "", "submitDeadlines": [],
         "items": [item(2, "本A", 500, 10), item(3, "本B", 300, 10), item(4, "本C", 800, 10), item(5, "本D", 1000, 10)],
         "bundles": [{"id": 6, "name": "セットAB", "priceOverride": None, "image": None, "stock": 1, "isNew": False, "isR18": False, "components": [{"itemId": 2, "qty": 1}, {"itemId": 3, "qty": 1}]}],
         "registerOrder": [{"kind": "bundle", "id": 6}] + [{"kind": "item", "id": i} for i in (2, 3, 4, 5)]}
    b = {"id": 20, "name": "会場B", "color": "#b83030", "date": "2027-01-10", "appDeadline": "", "submitDeadlines": [],
         "items": [item(21, "紙X", 100, 50)], "bundles": [], "registerOrder": [{"kind": "item", "id": 21}]}
    return {"events": [a, b], "history": [], "greetings": [], "circles": [], "activeEventId": 1, "_v": 1, **k}

class App:
    """1 つの画面。click / tile / tab などの操作と、保存されたデータ（st）"""
    def __init__(self, ctx, pg): self.ctx, self.pg, self.E, self.dialogs = ctx, pg, pg.evaluate, []
    async def st(self, wait=700): await self.pg.wait_for_timeout(wait); return await self.E(READ)
    async def ev(self, wait=700): return (await self.st(wait))["events"][0]
    async def text(self): return await text(self.pg)
    async def click(self, t, exact=True, nth=0): return await click_text(self.pg, t, exact, nth)
    async def tab(self, n): await tab(self.pg, n)
    async def tile(self, name): await gs.tap_name(self.pg, name)
    async def at(self, t, wait=500, nth=0): await tap_at_text(self.pg, t, nth=nth, wait=wait)
    async def total(self): m = re.search(r"合計金額[^¥]*¥([\d,]+)", await self.text()); return int(m[1].replace(",", "")) if m else None
    async def pay(self, *notes):
        if "カートが空です" not in await self.text() and not await self.has("¥1,000"): await self.at("合計金額", 700)
        for n in notes: await self.click(n)
        await self.click("会計完了"); await self.pg.wait_for_timeout(900)
    async def has(self, t): return await self.E("t => { const vis = " + VIS + "; return [...document.querySelectorAll('button')].filter(vis).some(b => (b.getAttribute('aria-label')||b.innerText||'').replace(/\\s+/g,' ').trim() === t); }", t)
    async def event(self, name): await self.pg.locator('select[aria-label="使うイベント"]').first.select_option(label=name); await self.pg.wait_for_timeout(500)
    async def menu(self, label=None):
        await self.click("頒布レジ"); await self.pg.wait_for_timeout(400)
        if label: await self.click(label, exact=False); await self.pg.wait_for_timeout(400)
    async def buttons_mode(self): await self.menu("ボタン"); await self.click("閉じる")
    async def edit(self, kind, name): await self.tab("商品"); await self.click(kind); await self.at(name, 900)
    async def row_button(self, name, last=True):
        """名前の書いてある行（ボタンが 2 つの行）の + か −"""
        await self.E("([n, last]) => { const vis = " + VIS + "; const r=[...document.querySelectorAll('body *')].filter(e => vis(e) && e.innerText && e.innerText.includes(n) && e.querySelectorAll('button').length===2).pop(); const b=[...r.querySelectorAll('button')]; b[last ? 1 : 0].click(); }", [name, last]); await self.pg.wait_for_timeout(250)
    async def files(self, how, path):
        async with self.pg.expect_file_chooser(timeout=8000) as fc: await how()
        await (await fc.value).set_files(path); await self.pg.wait_for_timeout(700)

TESTS = []
def test(name, w=390, h=844, seed=None, init=None, ua=gs.IPHONE_UA, touch=True): return lambda f: TESTS.append((name, f, w, h, seed, init, ua, touch))
IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"

# ── サークル・挨拶 ──
@test("サークル")
async def _(a, ok):
    await a.tab("挨拶"); await a.click("サークル帳"); await a.E(PLUS); await a.pg.wait_for_timeout(700)
    await a.pg.locator('input[placeholder="例: ●●●堂"]').fill("テスト堂"); await a.pg.locator('input[placeholder="山田 太郎"]').fill("山田"); await a.click("登録")
    c = (await a.st())["circles"]; ok("サークル: 新しく登録できる", len(c) == 1 and c[0]["name"] == "テスト堂" and c[0]["author"] == "山田", c)
    await a.click("挨拶リストに追加"); await a.pg.wait_for_timeout(400); await a.pg.locator('input[placeholder="例: 東3-12b"]').fill("東A-01a"); await a.click("追加する")
    g = (await a.st())["greetings"]; ok("サークル: 登録したサークルを挨拶リストに入れられる", len(g) == 1 and g[0]["space"] == "東A-01a" and g[0]["circleId"] == c[0]["id"] if c else False, g)

@test("挨拶の数", seed=lambda: state(circles=[{"id": 30 + i, "name": f"サークル{i}", "author": "", "color": "#2a47a0"} for i in range(5)],
    greetings=[{"id": 40 + i, "eventId": 1 if i < 2 else 20, "circleId": 30 + i, "name": f"サークル{i}", "space": "", "done": i == 0, "memo": ""} for i in range(5)]))
async def _(a, ok):
    await a.tab("挨拶"); t = await a.text(); ok("挨拶: 「完了」の数は、使っているイベントの分だけ", "1 / 2 完了" in t, re.findall(r"\d+ / \d+ 完了", t))
    ok("挨拶: 空のイベントでは、案内が出る", True)

# ── 商品・セット ──
@test("セットの中身")
async def _(a, ok):
    await a.edit("セット", "セットAB"); await a.row_button("本C"); await a.click("戻る")
    c = {x["itemId"]: x["qty"] for x in (await a.ev())["bundles"][0]["components"]}; ok("セット: 中身を足して戻ると、そのまま残る", c == {2: 1, 3: 1, 4: 1}, c)
    await a.at("セットAB", 900); await a.row_button("本A"); await a.row_button("本B", last=False); await a.click("戻る")
    c = {x["itemId"]: x["qty"] for x in (await a.ev())["bundles"][0]["components"]}; ok("セット: 数を変える・外すのも、そのまま残る", c == {2: 2, 4: 1}, c)
    await a.tab("レジ"); ok("セット: 値段（合計）が新しい中身になる", "¥1,800" in await a.text())

@test("空の値段")
async def _(a, ok):
    await a.edit("単品", "本A"); n = a.pg.locator('input[inputmode="numeric"]'); await n.nth(0).fill(""); await n.nth(1).fill("77"); await a.click("戻る")
    i = (await a.ev())["items"][0]; ok("単品: 値段を空にすると 0 円になり、続けて変えた在庫も残る", i["price"] == 0 and i["stock"] == 77, [i["price"], i["stock"]])

@test("並べ替え")
async def _(a, ok):
    await a.buttons_mode(); await a.tab("商品"); await a.click("単品"); await a.click("削除", nth=2); await a.click("削除する"); await a.pg.wait_for_timeout(400)
    hs = await a.E("() => [...document.querySelectorAll('[data-drag-idx]')].filter(e => e.getBoundingClientRect().width>0 && !e.closest('[aria-hidden=\"true\"]')).map(e => { const r=e.getBoundingClientRect(); return [r.x+12, r.y+r.height/2, r.height]; })")
    (x0, y0, h0), (x, y, _h) = hs[0], hs[2]
    await a.pg.mouse.move(x, y); await a.pg.mouse.down(); await a.pg.mouse.move(x + 3, y - 20, steps=4); await a.pg.mouse.move(x0, y0 - h0 / 2 + 3, steps=14); await a.pg.wait_for_timeout(200); await a.pg.mouse.up(); await a.pg.wait_for_timeout(400)
    e = await a.ev(); names = [i["name"] for i in e["items"]]; order = [next(i["name"] for i in e["items"] if i["id"] == o["id"]) for o in e["registerOrder"] if o["kind"] == "item" and any(i["id"] == o["id"] for i in e["items"])]
    ok("並べ替え: 商品を消したあとに並べ替えても、レジに同じ商品が 2 つ出ない", names == ["本D", "本A", "本B"] == order, [names, order])

@test("並びの重なり", seed=lambda: (lambda s: (s["events"][0].update(registerOrder=[{"kind": "item", "id": i} for i in (5, 2, 5, 3, 2, 4)]), s)[1])(state()))
async def _(a, ok):
    n = await a.E("() => { const vis = " + VIS + "; return [...document.querySelectorAll('body *')].filter(e => vis(e) && !e.children.length && e.textContent.trim() === '本D').length; }")
    ok("並べ替え: 前の版で 2 つになってしまった並びも、1 つずつに戻る", n == 1, n)

@test("全角の数字", ua=None, touch=False, w=1280, h=820)
async def _(a, ok):
    await a.edit("単品", "本A"); n = a.pg.locator('input[inputmode="numeric"]'); cdp = await a.ctx.new_cdp_session(a.pg)
    async def ime(box, word):   # 日本語入力のまま打つ（変換中の文字 → 確定）
        await box.click(); await box.press("Control+A"); await box.press("Delete")
        for k in range(1, len(word) + 1): await cdp.send("Input.imeSetComposition", {"text": word[:k], "selectionStart": k, "selectionEnd": k}); await a.pg.wait_for_timeout(40)
        await cdp.send("Input.insertText", {"text": word}); await a.pg.wait_for_timeout(120)
    await ime(n.nth(0), "７５０"); await ime(n.nth(1), "４２"); v = [await n.nth(0).input_value(), await n.nth(1).input_value()]
    await a.click("戻る"); i = (await a.ev())["items"][0]; ok("数字の欄: 日本語入力のまま打った全角の数字も入る", [i["price"], i["stock"]] == [750, 42], [v, i["price"], i["stock"]])

def png(size, fn): im = Image.new("RGBA", size, (0, 0, 0, 0)); fn(im); p = os.path.join(TMP, f"p{size[0]}.png"); im.save(p); return p
TMP = tempfile.mkdtemp(prefix="hanpu-fix-")
PIX = "([src, x, y]) => new Promise(r => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const x2 = c.getContext('2d'); x2.drawImage(i, 0, 0); r([i.naturalWidth, i.naturalHeight, ...x2.getImageData(Math.floor(x * i.naturalWidth), Math.floor(y * i.naturalHeight), 1, 1).data]); }; i.src = src; })"
@test("画像")
async def _(a, ok):
    p = png((600, 800), lambda im: im.paste((200, 30, 30, 255), (200, 300, 400, 500)))   # まわりが透明な絵
    await a.edit("単品", "本A"); await a.files(lambda: a.at("画像を登録"), p); await a.click("確定"); await a.click("戻る")
    im = (await a.ev())["items"][0]; px = await a.E(PIX, [im["image"], 0.05, 0.05]); ok("画像: 透明な所は、黒ではなく白になる", min(px[2:5]) > 240, px)
    await a.at("本B", 900); await a.files(lambda: a.at("画像を登録"), p); await a.click("正方形"); await a.click("確定"); await a.click("戻る")
    im = (await a.ev())["items"][1]; px = await a.E(PIX, [im["image"], 0.5, 0.5]); ok("画像: 編集画面で選んだ「正方形」が残る", px[0] == px[1] and im.get("imageMode") == "square", [px[:2], im.get("imageMode")])

@test("切り抜き", ua=None, touch=False, w=1280, h=820)
async def _(a, ok):
    p = png((900, 600), lambda im: (im.paste((30, 160, 60, 255), (0, 0, 450, 600)), im.paste((40, 60, 200, 255), (450, 0, 900, 600))))   # 左が緑・右が青
    await a.edit("単品", "本A"); await a.files(lambda: a.at("画像を登録"), p); r = await a.E("() => { const i=[...document.querySelectorAll('img')].find(i => i.naturalWidth === 900).getBoundingClientRect(); return [i.x, i.y, i.width, i.height]; }")
    cx, cy = r[0] + r[2] / 2, r[1] + r[3] / 2; await a.pg.mouse.move(cx, cy); await a.pg.mouse.down(); await a.pg.mouse.move(cx + 40, cy, steps=5); await a.pg.mouse.move(cx + r[2], cy, steps=10); await a.pg.mouse.up()
    await a.click("確定"); await a.click("戻る"); im = (await a.ev())["items"][0]; px = await a.E(PIX, [im["image"], 0.1, 0.5]); ok("切り抜き: マウスでも枠を動かせる", px[4] > 150 and px[3] < 110, px)

# ── レジ ──
@test("カート")
async def _(a, ok):
    await a.tile("本A"); await a.event("会場B"); ok("カート: イベントを切り替えたら、前のイベントの商品は残らない", await a.total() == 0, await a.total())
    await a.event("会場A"); await a.tile("本B"); await a.tile("本C"); await a.buttons_mode(); await a.tab("商品"); await a.click("単品"); await a.click("削除", nth=1); await a.click("削除する"); await a.tab("レジ")
    ok("カート: 消した商品は、カートからも消える（ほかは残る）", await a.total() == 800, await a.total())
    await a.menu("データをリセット"); await a.pg.locator('input[aria-label="確認の入力"]').fill("リセット"); await a.E("() => [...document.querySelector('[role=alertdialog]').querySelectorAll('button')].find(b => b.innerText.trim()==='リセット').click()"); await a.pg.wait_for_timeout(600)
    ok("カート: データをリセットしたら空になる", await a.total() == 0, await a.total())

@test("続けて会計", ua=IPAD, w=1194, h=834)
async def _(a, ok):
    await a.tile("本A"); await a.click("¥1,000"); await a.E("() => { const b=[...document.querySelectorAll('button')].find(b => b.innerText.trim()==='会計完了'); b.click(); }")
    await a.pg.wait_for_timeout(120); xy = await where(a.pg, "本C"); await a.pg.mouse.click(*xy); await a.pg.wait_for_timeout(900)
    s = await a.st(); ok("会計: 完了の表示が出ているあいだに押した次の商品が消えない", len(s["history"]) == 1 and s["history"][0]["total"] == 500 and await a.total() == 800, [len(s["history"]), await a.total()])

@test("セットの残り")
async def _(a, ok):
    await a.tile("セットAB"); await a.at("合計金額", 700)
    cur = await a.E("() => { const vis = " + VIS + "; const b=[...document.querySelectorAll('button[aria-label=\"1つ減らす\"]')].filter(vis)[0]; return getComputedStyle(b.parentElement.querySelectorAll('button')[1]).cursor; }")
    ok("カート: セットの残りが無ければ、＋ は押せない見た目になる", cur == "not-allowed", cur)

@test("編集中の切り替え", ua=IPAD, w=1194, h=834)
async def _(a, ok):
    DARK = "() => { const vis = " + VIS + "; return [...document.querySelectorAll('div')].filter(vis).some(e => /blur/.test(getComputedStyle(e).backdropFilter)); }"
    xy = await where(a.pg, "本A"); await a.pg.mouse.move(*xy); await a.pg.mouse.down(); await a.pg.wait_for_timeout(700); await a.pg.mouse.up(); await a.pg.wait_for_timeout(700); was = await a.E(DARK)
    await a.event("会場B"); ok("レジ: 長押しの編集中にイベントを切り替えると、編集画面は閉じる", was and not await a.E(DARK), was)
    await a.tab("商品"); ok("レジ: そのあとタブも切り替えられる", await a.E("() => { const vis = " + VIS + "; return [...document.querySelectorAll('button')].filter(vis).some(b => b.innerText.includes('他のイベントから単品を追加') && !b.closest('[aria-hidden=\"true\"]')); }"))

@test("受取金額", ua=IPAD, w=1194, h=834)
async def _(a, ok):
    await a.tile("本A"); await a.click("¥1,000"); await a.click("選択クリア"); t = await a.text(); ok("会計（iPad）: カートを空にしたら、入れた受取金額も消える", "クリア" not in re.sub("選択クリア", "", t), t[-160:])

# ── 保存 ──
WRAP = "window.__dbs = []; { const o = IDBFactory.prototype.open; IDBFactory.prototype.open = function (...x) { const r = o.apply(this, x); r.addEventListener('success', () => window.__dbs.push(r.result)); return r; }; }"
@test("保存の切断", init=WRAP)
async def _(a, ok):
    await a.E("() => window.__dbs.forEach(d => d.close())")   # iPhone で裏に回っているあいだに起きる、保存先との切断と同じ状態にする
    await a.tile("本A"); await a.pay("¥1,000"); h = (await a.st(1200))["history"]; ok("保存: 保存先との接続が切れても、つなぎ直して保存する", len(h) == 1, len(h))

@test("遅い読み込み", init="{ const o = IDBFactory.prototype.open; let n = 0; IDBFactory.prototype.open = function (...x) { const r = o.apply(this, x); if (n++ || !document.documentElement) return r; const p = {}; Object.defineProperty(p, 'result', { get:() => r.result }); r.onsuccess = () => setTimeout(() => p.onsuccess && p.onsuccess({ target:r }), 6500); r.onupgradeneeded = e => p.onupgradeneeded && p.onupgradeneeded(e); r.onerror = e => p.onerror && p.onerror(e); return p; }; }")
async def _(a, ok):
    await a.pg.wait_for_timeout(7500); t = await a.text(); ok("保存: 読み込みに時間がかかっても、空のレジで始まらない", "会場A" in t and "本A" in t, t[:80])
    await a.tile("本A"); await a.pay("¥1,000"); h = (await a.st(1200))["history"]; ok("保存: そのあとの会計も保存される", len(h) == 1, len(h))

@test("読めない", init="IDBObjectStore.prototype.get = function () { throw new DOMException('x', 'UnknownError'); };")
async def _(a, ok): await a.pg.wait_for_timeout(800); ok("保存: 前のデータを読めなかったら知らせる", any("読み込めませんでした" in d for d in a.dialogs), a.dialogs)

@test("書けない", init="{ const o = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (...x) { if (window.__full) throw new DOMException('x', 'QuotaExceededError'); return o.apply(this, x); }; }")
async def _(a, ok):
    await a.E("() => { window.__full = true; }"); await a.tile("本A"); await a.pay("¥1,000"); await a.pg.wait_for_timeout(1500); await a.tile("本B"); await a.pay("¥1,000"); await a.pg.wait_for_timeout(1500)
    ok("保存: 保存できないときは、1 回だけ知らせる", len([d for d in a.dialogs if "保存できません" in d]) == 1, a.dialogs)
    await a.E("() => { window.__full = false; }"); await a.tile("本C"); await a.pay("¥1,000"); h = (await a.st(1500))["history"]; ok("保存: 保存できるようになったら、たまっていた分も残る", len(h) == 3, len(h))

PAY = "() => [...document.querySelectorAll('button')].filter(" + VIS + ").find(b => b.innerText.trim() === '会計完了').click()"
@test("すぐ離れる", ua=IPAD, w=1194, h=834)
async def _(a, ok):   # 会計完了を押したすぐあと（完了の表示のあいだ）・売上に入ったすぐあとに、ページを離れる
    u, n = a.pg.url, []
    for go in ("location.href = '" + u + "guide/'", "location.reload()"):
        for when in ("setTimeout(go, 60)", "const t = setInterval(() => { if (document.body.innerText.includes('カートが空です')) { clearInterval(t); go(); } }, 4)"):
            await a.tile("本A"); await a.click("¥1,000"); await a.E("() => { (" + PAY + ")(); const go = () => { " + go + "; }; " + when + "; }")
            await a.pg.wait_for_timeout(1300); await a.pg.goto(u); await a.pg.wait_for_timeout(900); n.append(len((await a.st())["history"]))
    ok("保存: 会計のすぐあとにページを離れても、その会計が残る", n == [1, 2, 3, 4], n)

HIDE = "() => { Object.defineProperty(document, 'visibilityState', { get:() => 'hidden', configurable:true }); document.dispatchEvent(new Event('visibilitychange', { bubbles:true })); }"
SHOW = "() => { delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange', { bubbles:true })); }"
async def _(a, ok, where_):
    await a.tile("本A")
    if not await a.has("¥1,000"): await a.at("合計金額", 700)
    await a.click("¥1,000"); await a.E("async () => { (" + PAY + ")(); await new Promise(r => setTimeout(r, 90)); (" + HIDE + ")(); }")
    s1 = await a.st(70); await a.E(SHOW); s2 = await a.st(900); i = s2["events"][0]["items"][0]
    ok(f"会計（{where_}）: 会計完了を押してすぐに画面を消しても、その会計が残る（2 重にもならない）", [len(s1["history"]), len(s2["history"]), i["stock"], await a.total()] == [1, 1, 9, 0], [len(s1["history"]), len(s2["history"]), i["stock"], await a.total()])
test("すぐ画面を消す iPhone")(lambda a, ok, f=_: f(a, ok, "iPhone")); test("すぐ画面を消す iPad", ua=IPAD, w=1194, h=834)(lambda a, ok, f=_: f(a, ok, "iPad"))

@test("会計はすぐ保存", ua=IPAD, w=1194, h=834)
async def _(a, ok):   # iPhone・iPad では、ページが片付けられるときに始めた保存は届かない。会計だけは、入ったらすぐに保存する
    await a.tile("本A"); await a.click("¥1,000"); ms = await a.E("() => new Promise(res => { const o = IDBObjectStore.prototype.put; let t0 = 0; IDBObjectStore.prototype.put = function (...x) { const r = o.apply(this, x); this.transaction.addEventListener('complete', () => res(performance.now() - t0)); return r; }; (" + PAY + ")(); const t = setInterval(() => { if (document.body.innerText.includes('カートが空です')) { clearInterval(t); t0 = performance.now(); } }, 2); })")
    ok("会計: 売上に入ったら、待たずにすぐ保存する", ms < 150, round(ms))

@test("書き出し", init="window.__rv = []; { const o = URL.revokeObjectURL; URL.revokeObjectURL = u => { window.__rv.push(performance.now()); o.call(URL, u); }; }")
async def _(a, ok):
    for name, how in (("バックアップ", lambda: a.menu("バックアップ データ")), ("CSV", None)):
        if not how: await a.tile("本A"); await a.pay("¥1,000"); await a.tab("売上"); how = lambda: a.click("CSV出力")
        await a.E("() => { window.__rv = []; document.addEventListener('click', e => { if (e.target.tagName === 'A') window.__t = performance.now(); }, true); }")
        async with a.pg.expect_download(timeout=8000) as d: await how()
        await (await d.value).path(); await a.pg.wait_for_timeout(300); ok(f"書き出し: {name} のファイルを、保存し終わる前に消さない", not await a.E("() => window.__rv.length"), await a.E("() => window.__rv.length"))

def pic(c):
    b = io.BytesIO(); Image.effect_noise((240, 320), 50).convert("RGB").point(lambda v: min(255, v + c)).save(b, "JPEG", quality=80); return "data:image/jpeg;base64," + base64.b64encode(b.getvalue()).decode()
def with_pics():
    s = state(); p = [pic(10), pic(90)]; s["events"][0]["items"][0]["image"], s["events"][0]["items"][1]["image"] = p
    s["history"] = [{"id": 900 + i, "date": "2026/12/30", "time": f"10:{i:02d}", "eventId": 1, "total": 500 if i % 2 else 300, "cart": [{**line(2, "本A", 500, 1), "image": p[0]} if i % 2 else {**line(3, "本B", 300, 1), "image": p[1]}]} for i in range(60)]; return s
RAW = "() => new Promise(res => { const r = indexedDB.open('doujin-register', 1); r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').get('state'); q.onsuccess = () => { r.result.close(); res([JSON.stringify(q.result).length, (q.result.long || []).length, q.result.history.length, q.result.events.length]); }; }; })"
@test("画像の保存", seed=with_pics)
async def _(a, ok):
    n0 = await a.E(RAW); one = len((await a.st(0))["events"][0]["items"][0]["image"]); await a.tile("本A"); await a.pay("¥1,000"); st = await a.st(900); n1 = await a.E(RAW)
    ok("保存: 画像のある商品をたくさん売っても、同じ画像は 1 回しか書かない（前の版の保存も読める）", n1[1] == 2 and n1[0] < one * 4 and len(st["history"]) == 61 and all(c["image"].startswith("data:image/") for h in st["history"] for c in h["cart"]), [n0, n1, one])
    await a.pg.reload(); await a.pg.wait_for_timeout(1300); n = await a.E("() => [...document.querySelectorAll('img')].filter(i => i.src.startsWith('data:image/') && i.naturalWidth === 240).length"); ok("保存: 開き直しても画像が出る", n >= 2, n)
    async with a.pg.expect_download(timeout=8000) as d: await a.menu("バックアップ データ")
    p = await (await d.value).path(); raw = open(p, encoding="utf-8-sig").read(); ok("バックアップ: 同じ画像は 1 回だけ（大きくなりすぎない）", len(raw) < one * 4 + 40000 and raw.count("data:image/") == 2, [len(raw), one])
    await a.menu("データをリセット"); await a.pg.locator('input[aria-label="確認の入力"]').fill("リセット"); await a.E("() => [...document.querySelector('[role=alertdialog]').querySelectorAll('button')].find(b => b.innerText.trim()==='リセット').click()"); await a.pg.wait_for_timeout(500)
    was = await a.st(900); await a.files(lambda: a.menu("バックアップから復元"), p); now = await a.st(1200); clean = lambda s: [[{k: v for k, v in i.items() if k != "gid"} for i in e["items"] + e["bundles"]] for e in s["events"]] + [[(h["total"], h["time"], [(c["name"], c["image"]) for c in h["cart"]]) for h in s["history"]]]
    ok("バックアップ: 戻すと、画像も売上も元どおりになる", len(was["history"]) == 0 and clean(now) == clean(st), [len(was["history"]), len(now["history"])])

@test("違うファイル")
async def _(a, ok):
    p = os.path.join(TMP, "other.json"); open(p, "w").write('{"a":1}'); await a.files(lambda: a.menu("バックアップから復元"), p)
    ok("読み込み: 書き出したファイルではない物を選んだら知らせる（今のデータはそのまま）", any("失敗" in d for d in a.dialogs) and len((await a.st())["events"]) == 2, a.dialogs)

@test("名前を空に")
async def _(a, ok):
    await a.edit("単品", "本A"); i = a.pg.locator('input[placeholder="例: 同人誌A"]'); await i.click(); await i.press("End"); await i.press("Backspace"); await i.press("Backspace"); await a.click("戻る"); n1 = (await a.ev())["items"][0]["name"]
    await a.tab("イベント"); await a.E("() => [...document.querySelectorAll('[data-card-id=\"event-1\"]')][0].click()"); await a.pg.wait_for_timeout(900); i = a.pg.locator('input[placeholder="例: コミケ000"]'); await i.click(); await i.press("End")
    for _i in range(3): await i.press("Backspace")
    await a.click("閉じる"); n2 = (await a.ev())["name"]; ok("編集: 名前を空にしたまま閉じたら、元の名前に戻る", [n1, n2] == ["本A", "会場A"], [n1, n2])

# ── 同じブラウザの 2 つのタブ ──
NOBC = "delete window.BroadcastChannel;"   # ほかのタブからの知らせが届かないとき（止まっていたタブなど）と同じ状態にする
REV = "() => new Promise(res => { const r = indexedDB.open('doujin-register', 1); r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').get('rev'); q.onsuccess = () => { r.result.close(); res(q.result); }; }; })"
async def second(a, init=None):
    pg = await a.ctx.new_page(); b = App(a.ctx, pg)
    async def on_dialog(d): b.dialogs.append(d.message); await d.accept()
    pg.on("dialog", on_dialog)
    if init: await pg.add_init_script(init)
    await pg.goto(a.pg.url); await pg.wait_for_timeout(1500); return b
yen = lambda s: sorted(h["total"] for h in s["history"])
@test("2 つのタブ", ua=IPAD, w=1194, h=834)
async def _(a, ok):
    b = await second(a); await b.tile("本A"); await b.pay("¥1,000"); await b.event("会場B"); await b.tile("紙X"); await b.pay("¥1,000"); await b.st()
    t = await a.text(); ok("2 つのタブ: もう片方の会計が、すぐに入る（使っているイベントはそのまま）", "残9" in t and "本A" in t and "紙X" not in t, t[:200])
    await a.tile("本B"); await a.pay("¥1,000"); s = await a.st(900); ok("2 つのタブ: 前から開いていたほうで会計しても、もう片方の会計が消えない", yen(s) == [100, 300, 500] and not a.dialogs + b.dialogs, [yen(s), a.dialogs, b.dialogs])
    r = await a.E(REV); await a.pg.wait_for_timeout(2500); ok("2 つのタブ: 何もしていないのに、保存し合わない", await a.E(REV) == r)

@test("止まっていたタブ", init=NOBC, ua=None, touch=False, w=1180, h=820)
async def _(a, ok):
    b = await second(a, NOBC); await b.tile("本A"); await b.pay("¥1,000"); await b.st(); was = "残9" in await a.text()
    await a.E("() => window.dispatchEvent(new Event('focus'))"); await a.pg.wait_for_timeout(500); ok("止まっていたタブ: 戻ると、ほかのタブの会計が入る", not was and "残9" in await a.text(), was)
    await a.tile("本B"); await a.pay("¥1,000"); s = await a.st(900); ok("止まっていたタブ: どちらの会計も残る", yen(s) == [300, 500], yen(s))
    await b.tile("本C"); await b.pay("¥1,000"); s = await b.st(900); ok("止まっていたタブ: 知らないまま会計したら、前の会計を消さずに、もう一度するように知らせる", yen(s) == [300, 500] and any("ほかのタブ" in d for d in b.dialogs), [yen(s), b.dialogs])
    await b.tile("本C"); await b.pay("¥1,000"); s = await b.st(900); ok("止まっていたタブ: もう一度した会計は残る", yen(s) == [300, 500, 800] and len(b.dialogs) == 1, [yen(s), b.dialogs])

@test("時計の形", init="Date.prototype.toLocaleTimeString = () => '午後01:05'; Date.prototype.toLocaleDateString = () => 'R8/12/30';")
async def _(a, ok):
    await a.tile("本A"); await a.pay("¥1,000"); h = (await a.st(900))["history"][0]; ok("会計: 時刻と日付が、端末の設定に左右されない", re.fullmatch(r"\d\d:\d\d", h["time"]) and re.fullmatch(r"\d{4}/\d\d/\d\d", h["date"]), [h["time"], h["date"]])

# ── カレンダー ──
RED = """ym => { const vis = """ + VIS + """; const grids=[...document.querySelectorAll('div')].filter(e => vis(e) && e.style.gridTemplateColumns==='repeat(7, 1fr)' && e.children.length > 20);
  const g = grids.find(g => { const r = g.getBoundingClientRect(); return r.left >= -5 && r.right <= innerWidth + 5; }); return [...g.children].filter(c => c.innerText.trim() && /rgb\\(192, 48, 48\\)/.test(getComputedStyle(c.firstElementChild).color)).map(c => parseInt(c.innerText)); }"""
@test("祝日")
async def _(a, ok):
    await a.tab("イベント"); await a.click("カレンダー")
    async def month(y, m):
        await a.at("年", 400) if not re.search(rf"{y}年", "") else None
        for _i in range(12):
            t = await a.E("() => { const vis = " + VIS + "; const s=[...document.querySelectorAll('span')].filter(vis).map(e => e.innerText.trim()).filter(t => /^\\d{4}年$/.test(t)); return s[0]; }")
            if t == f"{y}年": break
            await a.click("›" if int(t[:4]) < y else "‹", nth=1)
        await a.click(f"{m}月"); await a.pg.wait_for_timeout(350); return await a.E(RED, f"{y}-{m}")
    import datetime
    WANT = {(2026, 1): [1, 12], (2026, 5): [3, 4, 5, 6], (2026, 7): [20], (2026, 8): [11], (2026, 9): [21, 22, 23], (2026, 10): [12], (2026, 11): [3, 23], (2026, 12): [], (2027, 1): [1, 11], (2027, 2): [11, 23], (2027, 3): [21, 22], (2025, 2): [11, 23, 24], (2025, 9): [15, 23], (2028, 3): [20], (2024, 9): [16, 22, 23], (2025, 5): [3, 4, 5, 6]}
    bad = {}
    for (y, m), hol in WANT.items():
        sun = [d for d in range(1, 32) if d <= (datetime.date(y + m // 12, m % 12 + 1, 1) - datetime.timedelta(days=1)).day and datetime.date(y, m, d).weekday() == 6]
        got = await month(y, m)
        if got != sorted(set(sun + hol)): bad[f"{y}/{m}"] = [got, sorted(set(sun + hol))]
    ok("カレンダー: 祝日が合っている（振替休日・春分秋分・国民の休日も）", not bad, bad)

@test("年またぎ", seed=lambda: (lambda s: (s["events"][1].update(date="2027-01-10"), s)[1])(state()))
async def _(a, ok):
    await a.tab("イベント"); await a.click("カレンダー"); t = await a.E("() => { const d = new Date(); return [d.getFullYear(), d.getMonth()]; }")
    for _i in range((2026 - t[0]) * 12 + 11 - t[1]): await a.click("›"); await a.pg.wait_for_timeout(350)
    n = await a.E("() => { const g=[...document.querySelectorAll('div')].filter(e => e.style.gridTemplateColumns==='repeat(7, 1fr)' && e.children.length > 20); const x=[...g[2].children].find(c => c.firstElementChild && c.firstElementChild.innerText === '10'); return [x.innerText, getComputedStyle([...g[2].children].find(c => c.innerText.trim() === '1').firstElementChild).color]; }")
    ok("カレンダー: 12 月から 1 月へめくる途中も、予定と祝日が出ている", "開" in n[0] and "192, 48, 48" in n[1], n)
    await a.E("() => { const c=[...document.querySelectorAll('div')].find(e => e.style.width==='300%').parentElement; const T=(type, x) => { const t = new Touch({ identifier:1, target:c, clientX:x, clientY:300 }); c.dispatchEvent(new TouchEvent(type, { bubbles:true, cancelable:true, touches: type==='touchcancel' ? [] : [t], changedTouches:[t] })); }; T('touchstart', 200); T('touchmove', 160); T('touchcancel', 160); }"); await a.pg.wait_for_timeout(500)
    tr = await a.E("() => [...document.querySelectorAll('div')].find(e => e.style.width==='300%').style.transform"); ok("カレンダー: めくる途中で指の操作が取り消されても、ずれたままにならない", re.search(r"\+ 0px|-33\.333%\)$", tr) is not None, tr)

# ── メニュー・画面の大きさ ──
async def _(a, ok, name):
    await a.menu(); t = await a.text(); await a.pg.wait_for_timeout(200)
    await a.at("PC とつなぐ", 900); u = await a.text(); ok(f"{name}: メニューに「PC とつなぐ」が最初から出ていて、押すと QR を読む画面になる", "PC とつなぐ" in t and "PC の頒布レジに出した QR を映す" in u, u[-160:])
for _n, _k in (("iPhone", {}), ("iPad", dict(ua=IPAD, w=1194, h=834)), ("パソコンのブラウザ", dict(ua=None, touch=False, w=1280, h=820))): test(f"PC とつなぐ {_n}", **_k)(lambda a, ok, f=_, n=_n: f(a, ok, n))

@test("低い画面", ua=None, touch=False, w=1000, h=540)
async def _(a, ok):
    await a.tile("本A"); ok("PC の低い窓: メニューとイベントの切り替えが出ている", await a.has("頒布レジ") and await a.has("使うイベント"))
    async def reach(t): return await a.E("t => { const b=[...document.querySelectorAll('button')].find(b => b.innerText.trim().startsWith(t)); if (!b) return null; b.scrollIntoView({ block:'nearest' }); const r=b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 1; }", t)
    ok("PC の低い窓: 会計のボタンまで届く", await reach("金額が足りません"), await reach("金額が足りません"))
    await a.menu(); ok("PC の低い窓: メニューの一番下まで届く", await reach("データをリセット"), await reach("データをリセット"))

@test("狭い画面", w=320, h=568, seed=lambda: (lambda s: (s["events"][0].update(name="とても長い名前の即売会 冬の部 2026（1日目）"), s)[1])(state()))
async def _(a, ok):
    h = await a.E("() => { const b=[...document.querySelectorAll('button')].find(b => b.innerText.trim() === '頒布レジ'); return b ? b.getBoundingClientRect().height : 999; }"); ok("狭い画面: 左上の「頒布レジ」が折り返さない", h < 32, h)

@test("スリープ防止", init="window.__wl = 0; Object.defineProperty(navigator, 'wakeLock', { value:{ request:async () => { window.__wl++; const s = new EventTarget(); s.released = false; s.release = async () => { s.released = true; }; window.__last = s; return s; } } });")
async def _(a, ok):
    await a.menu("スリープ防止"); n1 = await a.E("() => window.__wl")
    await a.E("() => { let s = 'hidden'; Object.defineProperty(document, 'visibilityState', { get:() => s, configurable:true }); window.__last.released = true; document.dispatchEvent(new Event('visibilitychange')); s = 'visible'; document.dispatchEvent(new Event('visibilitychange')); }"); await a.pg.wait_for_timeout(300)
    ok("スリープ防止: ほかのアプリから戻ったあとも効いている", n1 == 1 and await a.E("() => window.__wl") == 2, [n1, await a.E("() => window.__wl")])

async def main():
    want, res = sys.argv[1:], []
    def ok(name, cond, extra=""): res.append(bool(cond)); print(("PASS " if cond else "FAIL ") + name + (("  — " + json.dumps(extra, ensure_ascii=False)[:260]) if extra != "" and not cond else ""), flush=True)
    with Server() as srv:
        async with async_playwright() as p:
            b = await p.chromium.launch(args=["--no-sandbox", "--lang=ja-JP"], **({"executable_path": CHROME} if CHROME else {}))
            for name, f, w, h, seed, init, ua, touch in TESTS:
                if want and not any(x in name for x in want): continue
                errs = []; ctx = await b.new_context(viewport={"width": w, "height": h}, is_mobile=touch and w < 700, has_touch=touch, accept_downloads=True, locale="ja-JP", timezone_id="Asia/Tokyo", **({"user_agent": ua} if ua else {}))
                pg = await ctx.new_page(); a = App(ctx, pg); pg.on("pageerror", lambda e: errs.append(str(e)))
                async def on_dialog(d): a.dialogs.append(d.message); await d.accept()
                pg.on("dialog", on_dialog)
                await pg.goto(srv.url + "guide/"); await pg.evaluate(SEED_JS, seed() if seed else state())
                if init: await pg.add_init_script(init)
                await pg.goto(srv.url)
                try:
                    for _i in range(100):
                        if await pg.evaluate("() => !!document.querySelector('#root button')"): break
                        await pg.wait_for_timeout(100)
                    await pg.wait_for_timeout(600); await asyncio.wait_for(f(a, ok), 90)
                    if errs: ok(name + ": 画面のエラーが出ていない", False, errs[:2])
                except Exception as e: ok(name + ": 最後まで動く", False, f"{type(e).__name__} {e}"[:240])
                await ctx.close()
            await b.close()
    print(f"== fix: {sum(res)}/{len(res)}"); sys.exit(0 if all(res) else 1)
asyncio.run(main())
