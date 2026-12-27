# 使い方ページの画像を撮る: docs/（公開版）を開き、説明用のデータを入れて、iPhone と iPad Pro の画面を撮る
# 使い方: python3 tools/guide_shots.py   → src/guide/img/*.webp
import asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from check_common import *
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "guide", "img")
TMP = tempfile.mkdtemp(prefix="hanpu-shots-")

IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
# 説明用のデータ（画像に写るだけ。アプリには入っていない）
def item(i, name, price, stock, new=False):
    return {"id": i, "name": name, "price": price, "image": None, "stock": stock, "isNew": new, "isR18": False}
ITEMS = [item(1, "新刊", 800, 100, new=True), item(2, "既刊1", 500, 40), item(3, "既刊2", 500, 30),
         item(4, "ポストカード", 200, 50), item(5, "アクリルキーホルダー", 1000, 20, new=True), item(6, "缶バッジ", 300, 0)]
BUNDLES = [{"id": 101, "name": "新刊セット", "priceOverride": 900, "image": None, "stock": 30, "isNew": True, "isR18": False,
            "components": [{"itemId": 1, "qty": 1}, {"itemId": 4, "qty": 1}]}]
def line(i, qty):
    it = next(x for x in ITEMS if x["id"] == i)
    return {"id": i, "name": it["name"], "price": it["price"], "kind": "item", "qty": qty, "image": None}
SALES = [("10:04", [line(1, 2)]), ("10:11", [line(2, 1), line(4, 2)]), ("10:26", [line(1, 1), line(5, 1)]),
         ("10:42", [line(3, 1)]), ("11:05", [line(1, 1), line(2, 1), line(3, 1)]), ("11:38", [line(5, 1), line(4, 1)])]
HISTORY = [{"id": 900 + n, "date": "2026/12/30", "time": t, "cart": c, "total": sum(x["price"] * x["qty"] for x in c), "eventId": 1}
           for n, (t, c) in enumerate(SALES)]
CIRCLES = [{"id": i, "name": n, "author": a, "twitter": "", "other": "", "pixiv": "", "image": None, "imageMode": "square", "color": c}
           for i, n, a, c in ((1, "サークルA", "作者A", "#2a47a0"), (2, "サークルB", "作者B", "#b83030"), (3, "サークルC", "作者C", "#26733f"))]
GREETINGS = [{"id": 1, "eventId": 1, "circleId": 1, "name": "サークルA", "space": "東A-01a", "done": True, "memo": "新刊を渡す", "color": "#2a47a0"},
             {"id": 2, "eventId": 1, "circleId": 2, "name": "サークルB", "space": "東B-12b", "done": False, "memo": "", "color": "#b83030"},
             {"id": 3, "eventId": 1, "circleId": 3, "name": "サークルC", "space": "西C-34a", "done": False, "memo": "", "color": "#26733f"}]
DEMO = {"events": [{"id": 1, "name": "冬の即売会", "color": "#2a47a0", "date": "2026-12-30", "appDeadline": "", "submitDeadlines": [],
                    "items": ITEMS, "bundles": BUNDLES,
                    "registerOrder": [{"kind": "bundle", "id": 101}] + [{"kind": "item", "id": x["id"]} for x in ITEMS]}],
        "history": HISTORY, "greetings": GREETINGS, "circles": CIRCLES, "activeEventId": 1, "_v": 1}

def save(png, name, width):
    im = Image.open(png).convert("RGB")
    if im.size[0] > width: im = im.resize((width, round(im.size[1] * width / im.size[0])), Image.LANCZOS)
    os.makedirs(OUT, exist_ok=True)
    im.save(os.path.join(OUT, name + ".webp"), "WEBP", quality=82, method=6)

async def tap_name(pg, name):
    """レジのタイルを商品名（ぴったり同じ文字）で押す"""
    xy = await pg.evaluate("""n => { const vis = """ + VIS + """;
      const el = [...document.querySelectorAll('body *')].filter(e => vis(e) && e.children.length === 0 && (e.textContent || '').trim() === n)[0];
      if (!el) return null; const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }""", name)
    if not xy: raise RuntimeError("not found: " + name)
    await pg.mouse.click(xy[0], xy[1]); await pg.wait_for_timeout(350)

# 日付の欄を日本の形（2026/12/30）で出すため、ブラウザを日本語で起動する。
# そのままだと英数字だけ別の書体になるので、アプリの書体（ヒラギノ角ゴ）をこの環境の日本語の書体に置き換え、iPhone と同じく1つの書体で描く
FONTS_CONF = os.path.join(TMP, "fonts.conf")
with open(FONTS_CONF, "w", encoding="utf-8") as f:
    f.write('<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><include ignore_missing="yes">/etc/fonts/fonts.conf</include>'
            '<alias binding="same"><family>Hiragino Sans</family><prefer><family>Noto Sans CJK JP</family></prefer></alias></fontconfig>')
JA_ENV = {**os.environ, "LANG": "ja_JP.UTF-8", "LANGUAGE": "ja", "FONTCONFIG_FILE": FONTS_CONF}

# iPhone・iPad の Safari には日付の欄の右のアイコン（Chrome だけのもの）が無いので、撮るときは隠す
IOS_LOOK = "input[type=date]::-webkit-calendar-picker-indicator{display:none}"

async def shot(pg, name, width=780):
    await pg.evaluate("() => document.activeElement && document.activeElement.blur()")   # 入力中の選択の色を残さない
    await pg.wait_for_timeout(500)
    p = os.path.join(TMP, name + ".png"); await pg.screenshot(path=p); save(p, name, width)

async def main():
    with Server() as s:
        async with async_playwright() as p:
            b = await p.chromium.launch(args=["--no-sandbox", "--lang=ja-JP"], env=JA_ENV, **({"executable_path": CHROME} if CHROME else {}))
            errs = []
            ctx, pg = await open_app(b, 390, 844, s.url, errs, seed=DEMO, ua=IPHONE_UA, locale="ja-JP")
            await ctx.add_init_script("document.addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = " + repr(IOS_LOOK) + "; document.head.appendChild(st); })")
            E = pg.evaluate
            async def fresh():
                await pg.reload()
                for _ in range(60):
                    if await E("() => window.__DR_PWA === true && !!document.querySelector('#root button')"): break
                    await pg.wait_for_timeout(100)
                await pg.wait_for_timeout(600)
            # レジ
            await shot(pg, "register")
            await tap_name(pg, "新刊"); await tap_name(pg, "既刊1")
            await shot(pg, "cart")
            await tap_at_text(pg, "合計金額", wait=700)
            await click_text(pg, "¥1,000", exact=False); await click_text(pg, "¥1,000", exact=False)
            await shot(pg, "pay")
            # イベント
            await fresh(); await tab(pg, "イベント")
            await shot(pg, "events")
            await E("() => { const b=[...document.querySelectorAll('button')].filter(b => !b.closest('[aria-hidden=\"true\"]') && b.style.width==='46px' && b.style.height==='38px' && b.querySelector('svg line')); b[b.length-1].click(); }")
            await pg.wait_for_timeout(700)
            await pg.locator('input[placeholder="例: コミケ000"]').fill("春の即売会")
            await shot(pg, "event-new")
            # イベントの編集: 日付とカレンダーに追加
            await fresh(); await tab(pg, "イベント"); await click_text(pg, "リスト")
            xy = await E("""() => { const el=[...document.querySelectorAll('[data-card-id^="event-"] *')].filter(e => e.children.length===0 && e.textContent.trim()==='冬の即売会')[0];
                const r=el.getBoundingClientRect(); return [r.x+r.width/2, r.y+r.height/2]; }""")
            await pg.mouse.click(xy[0], xy[1]); await pg.wait_for_timeout(800)
            await pg.locator('input[type="date"]').nth(1).fill("2026-11-01"); await pg.wait_for_timeout(300)
            await shot(pg, "event-cal")
            # 商品
            await fresh(); await tab(pg, "商品"); await click_text(pg, "単品")
            await shot(pg, "items")
            await click_text(pg, "単品を追加"); await pg.wait_for_timeout(700)
            await pg.locator('input[placeholder="例: 同人誌A"]').fill("ステッカー")
            nums = pg.locator('input[inputmode="numeric"], input[type="number"], input[inputmode="decimal"]')
            await nums.nth(0).fill("300"); await nums.nth(1).fill("50")
            await shot(pg, "item-new")
            # 売上
            await fresh(); await tab(pg, "売上")
            await shot(pg, "sales")
            await click_text(pg, "商品別集計")
            await shot(pg, "sales-items")
            # 挨拶
            await fresh(); await tab(pg, "挨拶"); await click_text(pg, "挨拶リスト")
            await shot(pg, "greet")
            # メニュー
            await fresh(); await click_text(pg, "頒布レジ"); await pg.wait_for_timeout(500)
            await shot(pg, "menu")
            await ctx.close()
            # iPad Pro（横）
            ctx, pg = await open_app(b, 1366, 1024, s.url, errs, seed=DEMO, locale="ja-JP")
            await tap_name(pg, "新刊"); await tap_name(pg, "既刊1"); await tap_name(pg, "ポストカード")
            await click_text(pg, "¥1,000", exact=False); await click_text(pg, "¥1,000", exact=False)
            await pg.wait_for_timeout(500)
            p2 = os.path.join(TMP, "ipad.png"); await pg.screenshot(path=p2); save(p2, "ipad", 1366)
            await ctx.close(); await b.close()
            print("errors:", errs[:3])
    for n in sorted(os.listdir(OUT)):
        print(n, os.path.getsize(os.path.join(OUT, n)) // 1024, "KB", Image.open(os.path.join(OUT, n)).size)

if __name__ == "__main__": asyncio.run(main())
