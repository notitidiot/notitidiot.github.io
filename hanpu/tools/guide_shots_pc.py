# 使い方ページの「PC で集計」の画像を撮る: PC 版の本物とブラウザの頒布レジをつなぎ、会場の iPhone の売上を PC に渡すまでを写す
# 使い方: xvfb-run -a -s "-screen 0 1400x900x24" python3 tools/guide_shots_pc.py <PC 版の実行ファイル>   → src/guide/img/pc-*.webp
import asyncio, copy, os, random, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
APPBIN = os.path.abspath(sys.argv[1]); TMP = tempfile.mkdtemp(prefix="hanpu-shots-pc-")
sys.argv = [os.path.join(HERE, "link_checks.py"), APPBIN, TMP]
src = open(os.path.join(HERE, "link_checks.py"), encoding="utf-8").read().replace("asyncio.run(main())", "").replace("os.path.abspath(__file__)", repr(os.path.join(HERE, "link_checks.py")))
exec(compile(src, "link_checks.py", "exec"))   # PC 版を動かす道具（Pc）を借りる
from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H = 860, 640   # PC の窓の大きさ
random.seed(4)

def day():
    """1 日売ったあとのデータ（画像に写るだけ）"""
    d = copy.deepcopy(gs.DEMO); ev = d["events"][0]; ev["genres"] = []; it = {i["id"]: i for i in ev["items"]}; b = ev["bundles"][0]; b["stock"] = 40
    for k, n in {1: 150, 2: 60, 3: 40, 4: 80, 5: 30, 6: 60}.items(): it[k]["stock"] = n
    hist, t = [], 10 * 60 + 32
    for n in range(64):
        t += random.choice([1, 2, 2, 3, 4, 5, 6, 9]); cart = []
        for k in random.sample([1, 1, 1, 2, 3, 4, 5, 6, "B"], random.choice([1, 1, 1, 2, 2, 3])):
            if any(c["id"] == (101 if k == "B" else k) for c in cart): continue
            q = 1 if k in (1, 5, "B") or random.random() < .7 else 2; x = b if k == "B" else it[k]
            if x["stock"] < q: continue
            x["stock"] -= q
            if k == "B":
                for c in b["components"]: it[c["itemId"]]["stock"] -= c["qty"] * q
                cart.append({"kind": "bundle", "id": 101, "name": b["name"], "price": b["priceOverride"], "qty": q, "image": None, "components": b["components"]})
            else: cart.append({"kind": "item", "id": k, "name": x["name"], "price": x["price"], "qty": q, "image": None})
        if cart: hist.append({"id": 900 + n, "date": "2026/12/30", "time": f"{t // 60:02}:{t % 60:02}", "cart": cart, "total": sum(c["price"] * c["qty"] for c in cart), "eventId": 1})
    d["history"] = hist; return d

def sample_mark(im, box):
    """画像の QR を読もうとしないように、真ん中に「見本」と入れる。box: QR の位置"""
    d = ImageDraw.Draw(im); cx, cy, w = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2, box[2] - box[0]; f = ImageFont.truetype("/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc", round(w * .15)); a, h = w * .22, w * .115
    d.rounded_rectangle((cx - a, cy - h, cx + a, cy + h), w * .05, fill="#fff", outline="#1c1a14", width=max(2, round(w * .013))); d.text((cx, cy), "見本", font=f, fill="#1c1a14", anchor="mm")

async def go():
    home = tempfile.mkdtemp(); d = day()
    with Server() as srv:
        async with async_playwright() as pw:
            no_proxy["COMPUTERNAME"] = "MY-PC"; pc = await Pc(home).open(pw); pc.req("POST", f"/session/{pc.sid}/window/rect", {"width": W, "height": H}); await asyncio.sleep(1)
            await pc.js("Date.prototype.getHours = () => 19; Date.prototype.getMinutes = () => 42; return 1")
            await pc.click("頒布レジ"); await asyncio.sleep(.6); await pc.click("iPhone・iPad とつなぐ", exact=False); await pc.wait("document.querySelector('[aria-label=\"つなぐための QR\"] svg')"); await asyncio.sleep(.8)
            r = await pc.js("const r = document.querySelector('[aria-label=\"つなぐための QR\"]').getBoundingClientRect(); return [r.x, r.y, r.right, r.bottom]"); full = Image.open(await pc.shot("pc-qr")).convert("RGB"); print("PC の窓", full.size)
            # iPhone のカメラに映る景色: PC の画面の QR のあたりを大きめに
            k, cw, ch = 2.2, 1280, 720; big = full.resize((round(full.width * k), round(full.height * k)), Image.LANCZOS); cx, cy = round((r[0] + r[2]) / 2 * k), round((r[1] + r[3]) / 2 * k)
            view = big.crop((cx - cw // 2, cy - ch // 2, cx + cw // 2, cy + ch // 2)).filter(ImageFilter.GaussianBlur(.8)); y, u, v = view.convert("YCbCr").split()
            with open(home + "/cam.y4m", "wb") as f:
                f.write(f"YUV4MPEG2 W{cw} H{ch} F10:1 Ip A1:1 C420jpeg\n".encode())
                for _ in range(8): f.write(b"FRAME\n" + y.tobytes() + u.resize((cw // 2, ch // 2)).tobytes() + v.resize((cw // 2, ch // 2)).tobytes())
            qr = full.copy(); sample_mark(qr, r); qr.save(TMP + "/pc-qr.png"); gs.save(TMP + "/pc-qr.png", "pc-qr", W)
            b = await pw.chromium.launch(args=["--no-sandbox", "--no-proxy-server", "--lang=ja-JP", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--use-file-for-fake-video-capture=" + home + "/cam.y4m"], env={**gs.JA_ENV, **{n: "" for n in os.environ if "proxy" in n.lower()}}, **({"executable_path": CHROME} if CHROME else {}))
            errs = []; ctx, ph = await open_app(b, 390, 844, srv.url, errs, seed=d, ua=gs.IPHONE_UA, locale="ja-JP")
            # 読み取る前の画面を撮るため、少しのあいだ読めないことにする
            await ph.evaluate("() => { let q; const until = performance.now() + 5000; Object.defineProperty(window, 'jsQR', { set(v) { q = v; }, get() { return (...a) => performance.now() < until ? null : q(...a); } }); }")
            await click_text(ph, "頒布レジ"); await ph.wait_for_timeout(500); await click_text(ph, "PC とつなぐ", exact=False); await ph.wait_for_timeout(2300)
            box = await ph.evaluate("() => { const r = document.querySelector('[role=dialog] video').getBoundingClientRect(); return [r.x, r.y, r.right, r.bottom].map(v => v * devicePixelRatio); }"); p = TMP + "/pc-scan.png"; await ph.screenshot(path=p)
            im = Image.open(p).convert("RGB"); q = (r[2] - r[0]) * k / ch * (box[2] - box[0]) / 2; mx, my = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2; sample_mark(im, (mx - q, my - q, mx + q, my + q)); im.save(p); gs.save(p, "pc-scan", 780)
            await ph.wait_for_function("() => document.body.innerText.includes('PC へ渡す')", timeout=20000); await gs.shot(ph, "pc-give")
            await click_text(ph, "渡す"); await ph.wait_for_timeout(1800); await pc.click("売上を見る"); await asyncio.sleep(1.2); await pc.click("商品別集計"); await asyncio.sleep(.8); await pc.shot("pc-sales"); gs.save(TMP + "/pc-sales.png", "pc-sales", W)
            print("エラー", errs[:3]); await b.close(); pc.kill()
    for n in ("pc-qr", "pc-scan", "pc-give", "pc-sales"): f = os.path.join(gs.OUT, n + ".webp"); print(n, os.path.getsize(f) // 1024, "KB", Image.open(f).size)

asyncio.run(go())
