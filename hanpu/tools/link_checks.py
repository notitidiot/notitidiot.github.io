# PC 版と iPhone・iPad のつなぎの確かめ: PC 版の本物のアプリと、ブラウザの頒布レジ（iPhone の大きさ）を同じ機械で動かして、
#   QR を（カメラの代わりの映像で）読む → つながる → 渡す・受け取る → 両方で変えたとき → 切れたとき・作り直したとき を通しで試す
# 使い方: python3 tools/link_checks.py <PC 版の実行ファイル> [画面の写しを置くフォルダ]
#   Linux は WebKitWebDriver と画面（xvfb-run など）、Windows は WebView2 の遠隔操作（CDP）で PC 版を動かす
import asyncio, base64, copy, io, json, os, re, shutil, signal, subprocess, sys, tempfile, time, urllib.request, urllib.error
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from check_common import *
import guide_shots as gs
from PIL import Image

APP = os.path.abspath(sys.argv[1])
OUT = os.path.abspath(sys.argv[2]) if len(sys.argv) > 2 else tempfile.mkdtemp(prefix="hanpu-link-")
os.makedirs(OUT, exist_ok=True)
WIN = os.name == "nt"
READ = READ_STATE
no_proxy = {k: v for k, v in os.environ.items() if "proxy" not in k.lower()}   # 同じ機械の中の通信なので、代理は通さない

class Pc:
    """PC 版のアプリ。js: 画面の中で動かす / data: 保存されたデータ / shot: 画面の写し"""
    def __init__(self, home):
        self.home = home; os.makedirs(home, exist_ok=True)
        ips = os.popen("hostname -I").read().split() if not WIN else []
        private = [i for i in ips if re.match(r"(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)", i)]
        extra = {"HANPU_TEST_SAVE_DIR": home} | ({} if private or not ips else {"HANPU_LINK_TEST_IP": ips[0]})
        if WIN:
            self.dir = os.path.join(os.environ["APPDATA"], "jp.hanpu.desktop"); self.port = free_port()
            self.p = subprocess.Popen([APP], env={**os.environ, **extra, "HANPU_TEST_BROWSER_ARGS": f"--remote-debugging-port={self.port} --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection"})
        else:
            self.dir = os.path.join(home, "jp.hanpu.desktop"); self.port = free_port()
            env = dict(no_proxy, XDG_DATA_HOME=home, XDG_CONFIG_HOME=home + "/cfg", XDG_CACHE_HOME=home + "/cache", TAURI_AUTOMATION="true", TAURI_WEBVIEW_AUTOMATION="true",
                       WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS="1", NO_AT_BRIDGE="1", **extra)
            self.p = subprocess.Popen(["WebKitWebDriver", f"--port={self.port}"], env=env, stdout=open(home + "/driver.log", "a"), stderr=subprocess.STDOUT, start_new_session=True)
    async def open(self, pw):
        if WIN:
            why = None
            for i in range(100):
                try: self.b = await pw.chromium.connect_over_cdp(f"http://127.0.0.1:{self.port}"); self.pg = self.b.contexts[0].pages[0]; why = None; break
                except Exception as e: why = str(e)[:300]; await asyncio.sleep(0.3)
            if why:   # つながらないわけを調べる材料を残す
                ps = lambda c: subprocess.run(["powershell", "-NoProfile", "-Command", c], capture_output=True, text=True, errors="replace").stdout.strip()
                print("  アプリ:", self.p.poll(), "/", why); print(ps("Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'hanpu|webview2' } | ForEach-Object { $_.Name + ' ' + $_.CommandLine } | Select-Object -First 4")[:3000])
                self.screen("screen")
                raise RuntimeError("PC 版の画面につながらない")
        else:
            for _ in range(100):
                try: self.req("GET", "/status"); break
                except Exception: await asyncio.sleep(0.05)
            r = self.req("POST", "/session", {"capabilities": {"alwaysMatch": {"webkitgtk:browserOptions": {"binary": APP, "args": []}}}})
            self.sid = r["value"]["sessionId"]; self.req("POST", f"/session/{self.sid}/timeouts", {"script": 60000})
        await self.wait("document.querySelector('#root button')")
        await asyncio.sleep(0.8)
        return self
    def req(self, m, path, body=None):
        rq = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=None if body is None else json.dumps(body).encode(), method=m, headers={"Content-Type": "application/json"})
        try: return json.loads(urllib.request.build_opener(urllib.request.ProxyHandler({})).open(rq, timeout=90).read() or b"{}")
        except urllib.error.HTTPError as e: raise RuntimeError(e.read().decode()[:300])
    async def js(self, body):
        if WIN: return await self.pg.evaluate("async () => {" + body + "}")
        w = "const cb = arguments[arguments.length - 1]; (async () => {" + body + "})().then(v => cb({ v }), e => cb({ e:String(e && e.stack || e) }));"
        r = await asyncio.to_thread(self.req, "POST", f"/session/{self.sid}/execute/async", {"script": w, "args": []})
        if r["value"] and "e" in r["value"]: raise RuntimeError(r["value"]["e"])
        return (r["value"] or {}).get("v")
    async def wait(self, expr, t=40):
        end = time.time() + t
        while time.time() < end:
            try:
                if await self.js("return !!(" + expr + ")"): return True
            except Exception: pass
            await asyncio.sleep(0.15)
        raise TimeoutError("PC: " + expr)
    async def shot(self, name):
        p = os.path.join(OUT, name + ".png")
        if WIN: await self.pg.screenshot(path=p)
        else: open(p, "wb").write(base64.b64decode(self.req("GET", f"/session/{self.sid}/screenshot")["value"]))
        return p
    async def click(self, text, exact=True):
        ok = await self.js("""const t = %s, exact = %s, vis = %s;
          const b = [...document.querySelectorAll('button,[role=button]')].filter(vis).find(b => { const s = (b.getAttribute('aria-label') || b.innerText || '').replace(/\\s+/g, ' ').trim(); return exact ? s === t : s.includes(t); });
          if (!b) return false; b.click(); return true;""" % (json.dumps(text), json.dumps(exact), VIS))
        await asyncio.sleep(0.5); return ok
    async def text(self): return await self.js("return document.body.innerText")
    def screen(self, name):
        """Windows: 画面全体の写し（窓の枠・タスクバーも入る）"""
        subprocess.run(["powershell", "-NoProfile", "-Command", "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('" + os.path.join(OUT, name + ".png") + "')"], capture_output=True)
    def data(self):
        """保存されたデータ。画像は 1 回だけ書いてあり、中では「@番号」で指しているので、元に戻す"""
        d = json.load(open(os.path.join(self.dir, "data.json"), encoding="utf-8")); long = d["long"]
        def back(x):
            if isinstance(x, str): return "@" + x[2:] if x.startswith("@@") else long[int(x[1:])] if x.startswith("@") else x
            return [back(y) for y in x] if isinstance(x, list) else {k: back(v) for k, v in x.items()} if isinstance(x, dict) else x
        return back(d["body"])
    async def saved(self, ok, t=8):
        """保存されたデータが条件を満たすまで待つ"""
        end = time.time() + t; d = None
        while time.time() < end:
            try:
                d = self.data()
                if ok(d): return d
            except Exception: pass
            await asyncio.sleep(0.15)
        return d
    async def edit(self, fn):
        """PC のデータを直接書き換える（閉じて、書き換えて、開き直す）のではなく、画面の操作で変えられない所だけ使う"""
        raise NotImplementedError
    def kill(self):
        if WIN: subprocess.run(["taskkill", "/F", "/T", "/PID", str(self.p.pid)], capture_output=True)
        else:
            try: self.req("DELETE", f"/session/{self.sid}")
            except Exception: pass
            time.sleep(0.3)
            try: os.killpg(self.p.pid, signal.SIGTERM)
            except Exception: pass
        self.p.wait(timeout=15)

def camera(png, box, path):
    """QR の写った画面を、少し離して斜めの明るさで映したカメラの映像（Y4M）にする"""
    im = Image.open(png).convert("L")
    if box: im = im.crop(box)
    W, H = 640, 480; cam = Image.new("L", (W, H), 96); s = 300; cam.paste(im.resize((s, s), Image.BILINEAR), ((W - s) // 2, (H - s) // 2))
    with open(path, "wb") as f:
        f.write(f"YUV4MPEG2 W{W} H{H} F10:1 Ip A1:1 C420jpeg\n".encode())
        for _ in range(10): f.write(b"FRAME\n" + cam.tobytes() + bytes([128]) * (W * H // 2))

def picture():
    """表紙の代わりの絵（数十 KB の JPEG）"""
    im = Image.effect_noise((600, 800), 28).convert("L"); g = Image.linear_gradient("L").resize((600, 800))
    b = io.BytesIO(); Image.merge("RGB", (Image.blend(g, im, .25), Image.blend(g.rotate(180), im, .25), Image.new("L", (600, 800), 150))).save(b, "JPEG", quality=82)
    return "data:image/jpeg;base64," + base64.b64encode(b.getvalue()).decode()
def sales(st, name): e = next(e for e in st["events"] if e["name"] == name); return [h for h in st["history"] if h.get("eventId", 1) == e["id"]]
def stock(st, ev): e = next(e for e in st["events"] if e["name"] == ev); return {i["name"]: i["stock"] for i in e["items"] + e["bundles"]}

async def main():
    res, errs = [], []
    def ok(name, cond, extra=""):
        res.append(("PASS " if cond else "FAIL ") + name + (("  — " + json.dumps(extra, ensure_ascii=False)[:300]) if extra != "" and not cond else "")); print(res[-1], flush=True)
    home = tempfile.mkdtemp(prefix="hanpu-pc-")
    if WIN:
        for d in ("APPDATA", "LOCALAPPDATA"): shutil.rmtree(os.path.join(os.environ[d], "jp.hanpu.desktop"), ignore_errors=True)
    demo = copy.deepcopy(gs.DEMO)
    pic = picture()   # 画像の入った商品（取引にも同じ画像が入る）
    demo["events"][0]["items"][0]["image"] = pic
    for h in demo["history"]:
        for c in h["cart"]:
            if c["id"] == 1: c["image"] = pic
    for h in demo["history"]:   # 出た分だけ、今の在庫を減らしておく
        for c in h["cart"]:
            it = next(i for i in demo["events"][0]["items"] if i["id"] == c["id"]); it["stock"] -= c["qty"]
    with Server() as srv:
        async with async_playwright() as pw:
            pc = G["pc"] = Pc(home)
            try: await pc.open(pw); await run(pw, srv, pc, demo, ok, errs, home)
            except Exception as e:
                import traceback; traceback.print_exc(); ok("通しで最後まで動く", False, str(e)[:300])
            finally:
                try: G["pc"].kill()
                except Exception: pass
    bad = [r for r in res if r.startswith("FAIL")]
    print(f"== link: {len(res) - len(bad)}/{len(res)}  ({OUT})"); sys.exit(1 if bad else 0)

G = {}
async def run(pw, srv, pc, demo, ok, errs, home):
    G["pc"] = pc
    # ── PC: 開いた直後は空。メニューから QR を出す ──
    if WIN: pc.screen("screen")
    ok("PC: 開くと空の「新しいイベント」から始まる", "新しいイベント" in await pc.text())
    await pc.click("頒布レジ"); await asyncio.sleep(0.4); await pc.shot("pc-1-menu")
    ok("PC: メニューに「iPhone・iPad とつなぐ」がある", await pc.click("iPhone・iPad とつなぐ", exact=False))
    await pc.wait("document.querySelector('[aria-label=\"つなぐための QR\"] svg')"); await asyncio.sleep(1.5)
    png = await pc.shot("pc-2-qr")
    r = await pc.js("const r = document.querySelector('[aria-label=\"つなぐための QR\"]').getBoundingClientRect(); return [r.x, r.y, r.right, r.bottom, innerWidth]")
    k = Image.open(png).width / r[4]; camera(png, [round(v * k) for v in r[:4]], os.path.join(home, "cam.y4m"))
    code = (await pc.js("return await window.__TAURI__.core.invoke('link_start')"))["code"]
    ok("QR の中身は公開先のアドレス＋合言葉", re.fullmatch(re.escape(SITE["url"]) + r"#pc=[\w-]{84,}", code) is not None, code[:60])

    # ── iPhone: カメラで QR を読んでつなぐ ──
    b = await pw.chromium.launch(args=["--no-sandbox", "--no-proxy-server", "--lang=ja-JP", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--use-file-for-fake-video-capture=" + os.path.join(home, "cam.y4m")],
                                 env={**gs.JA_ENV, **{k: "" for k in os.environ if "proxy" in k.lower()}} if not WIN else None, **({"executable_path": CHROME} if CHROME else {}))
    G["b"] = b
    ctx, ph = await open_app(b, 390, 844, srv.url, errs, seed=demo, ua=gs.IPHONE_UA, locale="ja-JP")
    E = ph.evaluate
    async def pshot(n): await ph.screenshot(path=os.path.join(OUT, n + ".png"))
    async def menu(): await click_text(ph, "頒布レジ"); await ph.wait_for_timeout(350)
    async def pwait(t, ms=15000):
        await ph.wait_for_function("t => document.body.innerText.includes(t)", arg=t, timeout=ms); await ph.wait_for_timeout(250)
    async def state(): await ph.wait_for_timeout(700); return await E(READ)
    async def rows():
        return await E("""() => [...document.querySelectorAll('[role=dialog] button[role=checkbox]')].map(b => b.innerText.replace(/\\s+/g, ' ').trim() + (b.getAttribute('aria-checked') === 'true' ? ' [x]' : ''))""")
    async def go(label):   # 渡す / 受け取る を押して、終わるまで待つ
        await click_text(ph, label)
        await ph.wait_for_function("() => { const b=[...document.querySelectorAll('[role=dialog] button')].find(b => /^(渡す|受け取る)$/.test(b.innerText.trim())); return !!b || !!document.querySelector('[role=alertdialog]'); }", timeout=20000); await ph.wait_for_timeout(300)

    await menu()
    ok("iPhone: まだ公開していないので、メニューに「PC とつなぐ」は出ない", "PC とつなぐ" not in await text(ph))
    xy = await where(ph, "メニュー"); await ph.mouse.move(*xy); await ph.mouse.down(); await ph.wait_for_timeout(1100); await ph.mouse.up(); await ph.wait_for_timeout(300)
    ok("iPhone: 見出しの長押しで「PC とつなぐ」が出る", "PC とつなぐ" in await text(ph)); await pshot("phone-1-menu")
    await click_text(ph, "PC とつなぐ", exact=False); await ph.wait_for_timeout(500); await pshot("phone-2-scan")
    t0 = time.time(); await pwait("PC へ渡す", 25000)
    ok("iPhone: カメラに映った PC の画面の QR を読んで、つながる", True); print("   読み取りからつながるまで", round(time.time() - t0, 1), "秒")
    await pshot("phone-3-give"); l = await rows()
    ok("iPhone: 渡す物の一覧（新しいイベントに印が付いている）", len(l) == 2 and l[0].startswith("冬の即売会") and "売上 6件" in l[0] and "新規" in l[0] and l[0].endswith("[x]") and l[1].startswith("サークル帳"), l)
    await pc.wait("document.body.innerText.includes('iPhone とつながっています')"); await pc.shot("pc-3-connected")
    ok("PC: つながった相手が出る", True)

    # ── iPhone → PC ──
    await go("渡す"); await pshot("phone-4-given"); l = await rows()
    ok("渡し終わると、売上の件数と印が出る", any("売上 +6件" in x for x in l), l)
    d = await pc.saved(lambda d: len(d["history"]) == 6)
    ok("PC: 売上・在庫・挨拶リスト・サークル帳がそのまま入る（空のイベントは片付く）", [e["name"] for e in d["events"]] == ["冬の即売会"] and len(sales(d, "冬の即売会")) == 6
       and stock(d, "冬の即売会") == {i["name"]: i["stock"] for i in demo["events"][0]["items"] + demo["events"][0]["bundles"]} and len(d["greetings"]) == 3 and len(d["circles"]) == 3,
       [[e["name"] for e in d["events"]], len(d["history"]), stock(d, "冬の即売会")])
    ok("PC: 画像も同じ物が入る", next(i for i in d["events"][0]["items"] if i["name"] == "新刊")["image"] == demo["events"][0]["items"][0]["image"])
    ok("PC: セットの中身は PC の側の単品を指す", all(c["itemId"] in {i["id"] for i in d["events"][0]["items"]} for bd in d["events"][0]["bundles"] for c in bd["components"]))
    await asyncio.sleep(0.4); await pc.shot("pc-4-received"); t = await pc.text()
    ok("PC: 受け取った物が一覧に出て、「売上を見る」で売上タブが開く", "売上 +6件" in t and await pc.click("売上を見る"), t[-200:])
    await asyncio.sleep(0.8); await pc.shot("pc-5-sales"); t = await pc.text()
    ok("PC: 売上タブに 6 件・合計が出る", "¥10,000" in t or "¥9,900" in t or "6件" in t, t[-300:])

    # ── もう一度渡しても 2 重にならない。会場で売った分だけ足される ──
    await click_text(ph, "PC から受け取る"); await ph.wait_for_timeout(400); l = await rows()
    ok("同じ中身なら「同じ」と出て、印は付かない", all("同じ" in x and not x.endswith("[x]") for x in l), l); await pshot("phone-5-same")
    await click_text(ph, "閉じる"); await ph.wait_for_timeout(600)
    await tab(ph, "レジ"); await gs.tap_name(ph, "新刊セット"); await tap_at_text(ph, "合計金額", wait=700); await click_text(ph, "¥1,000"); await ph.wait_for_timeout(200)
    await E("() => { const b=[...document.querySelectorAll('button')].filter(b => /会計|完了|確定/.test(b.innerText) && b.getBoundingClientRect().width > 0); b[b.length-1].click(); }"); await ph.wait_for_timeout(1500)
    st = await state(); ok("（iPhone で新刊セットを 1 つ売る）", len(st["history"]) == 7, len(st["history"]))
    await menu(); await click_text(ph, "PC とつなぐ", exact=False); t0 = time.time(); await pwait("PC へ渡す")
    ok("iPhone: 2 回目からは QR なしでつながる", True); print("   QR なしでつながるまで", round(time.time() - t0, 1), "秒"); l = await rows()
    ok("増えた売上だけが「売上 +1件」と出る", "売上 +1件" in l[0] and "内容の変更" not in l[0], l); await go("渡す")
    d = await pc.saved(lambda d: len(d["history"]) == 7)
    ok("PC: 売上は 7 件（2 重にならない）。在庫もセットの中身の分まで減る", len(d["history"]) == 7 and stock(d, "冬の即売会") == stock(st, "冬の即売会"), [len(d["history"]), stock(d, "冬の即売会"), stock(st, "冬の即売会")])

    # ── PC で直した内容を iPhone が受け取る ──
    await click_text(ph, "閉じる"); await ph.wait_for_timeout(500)
    if await pc.js("return !!document.querySelector('[role=dialog]')"): await pc.click("閉じる")
    async def pc_rename(old, new):
        await pc.click("商品"); await asyncio.sleep(0.4)
        await pc.js("""const vis = %s, l = [...document.querySelectorAll('body *')].filter(e => vis(e) && e.children.length === 0 && e.textContent.trim() === %s); l[0].dispatchEvent(new MouseEvent('click', { bubbles:true }));""" % (VIS, json.dumps(old)))
        await asyncio.sleep(0.9)
        await pc.js("""const i = [...document.querySelectorAll('input')].find(i => i.value === %s && i.getBoundingClientRect().width > 0); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, %s); i.dispatchEvent(new Event('input', { bubbles:true }));""" % (json.dumps(old), json.dumps(new)))
        await asyncio.sleep(0.5); await pc.click("閉じる") or await pc.js("return 1"); await asyncio.sleep(0.5)
    await pc_rename("既刊2", "既刊2（増刷）"); d = await pc.saved(lambda d: "既刊2（増刷）" in stock(d, "冬の即売会"))
    ok("（PC で商品の名前を直す）", "既刊2（増刷）" in stock(d, "冬の即売会"), list(stock(d, "冬の即売会")))
    await menu(); await click_text(ph, "PC とつなぐ", exact=False); await pwait("PC へ渡す"); l = await rows()
    ok("渡す物が無く、受け取る物があれば「受け取る」から始まり、「内容の変更」と出る", "内容の変更" in l[0] and l[0].endswith("[x]"), l)
    await click_text(ph, "PC へ渡す"); await ph.wait_for_timeout(300); l = await rows(); ok("iPhone から渡す物は無い", "同じ" in l[0], l)
    await click_text(ph, "PC から受け取る"); await ph.wait_for_timeout(300); await go("受け取る"); st = await state()
    ok("iPhone: PC で直した名前になり、売上と在庫はそのまま", "既刊2（増刷）" in stock(st, "冬の即売会") and len(st["history"]) == 7 and stock(st, "冬の即売会") == stock(d, "冬の即売会"), stock(st, "冬の即売会"))

    # ── 両方で内容を変えた: どちらにするか聞く。売上は両方の分が残る ──
    await click_text(ph, "閉じる"); await ph.wait_for_timeout(500); await pc.click("閉じる")
    await pc_rename("缶バッジ", "缶バッジ PC"); await pc.saved(lambda d: "缶バッジ PC" in stock(d, "冬の即売会"))
    async def ph_rename(old, new):
        await tab(ph, "商品"); await tap_at_text(ph, old, wait=900)
        await ph.locator(f'input[value="{old}"]').first.fill(new); await ph.wait_for_timeout(500); await click_text(ph, "閉じる"); await ph.wait_for_timeout(600)
    await ph_rename("缶バッジ", "缶バッジ iPhone")
    await tab(ph, "レジ"); await gs.tap_name(ph, "既刊1"); await tap_at_text(ph, "合計金額", wait=700); await click_text(ph, "500"); await ph.wait_for_timeout(200)
    await E("() => { const b=[...document.querySelectorAll('button')].filter(b => /会計|完了|確定/.test(b.innerText) && b.getBoundingClientRect().width > 0); b[b.length-1].click(); }"); await ph.wait_for_timeout(1500)
    await menu(); await click_text(ph, "PC とつなぐ", exact=False); await pwait("PC へ渡す"); await go("渡す"); await pshot("phone-6-ask"); t = await text(ph)
    ok("両方で変えていたら、どちらの内容にするか聞く", "両方で内容を変えています" in t, t[-200:])
    ok("（聞いているあいだ、PC のデータは変わらない）", len(pc.data()["history"]) == 7 and "缶バッジ PC" in stock(pc.data(), "冬の即売会"))
    await click_text(ph, "PC"); await ph.wait_for_timeout(1500); d = await pc.saved(lambda d: len(d["history"]) == 8)
    ok("「PC」を選ぶと、内容は PC のまま、iPhone の売上は足される", len(d["history"]) == 8 and "缶バッジ PC" in stock(d, "冬の即売会"), [len(d["history"]), list(stock(d, "冬の即売会"))])
    await click_text(ph, "PC から受け取る"); await ph.wait_for_timeout(300); await go("受け取る"); st = await state()
    ok("そのあと受け取ると、両方の端末が同じになる", stock(st, "冬の即売会") == stock(d, "冬の即売会") and len(st["history"]) == 8, [stock(st, "冬の即売会"), stock(d, "冬の即売会")]); await pshot("phone-7-after")
    ok("PC: 受け取る前の控えが残っている", any(f.startswith("before-receive-") for f in os.listdir(os.path.join(pc.dir, "backup"))), os.listdir(os.path.join(pc.dir, "backup")))

    # ── PC を閉じた → iPhone は切れたことに気づく → PC を開き直すと QR なしで戻る ──
    pc.kill(); await pwait("PC につながりません", 30000); await pshot("phone-8-lost")
    ok("PC を閉じると、iPhone に「つながりません」と出る", True)
    pc = G["pc"] = await Pc(home).open(pw); d = pc.data()
    ok("PC: 開き直してもデータが残っている", len(d["history"]) == 8 and "¥" in await pc.text())
    if WIN: pc.screen("screen2")
    await asyncio.sleep(1.0); await click_text(ph, "つなぎ直す"); await pwait("PC へ渡す")
    ok("PC を開き直したあと、「つなぎ直す」で QR なしでつながる（PC の側は何も押さなくてよい）", True)

    # ── QR を作り直すと、前に読んだ端末はつながらない ──
    await pc.click("頒布レジ"); await pc.click("iPhone・iPad とつなぐ", exact=False); await asyncio.sleep(0.8); await pc.click("QR を作り直す"); await asyncio.sleep(1.0)
    new = (await pc.js("return await window.__TAURI__.core.invoke('link_start')"))["code"]
    await pwait("PC につながりません", 30000); await click_text(ph, "つなぎ直す"); await ph.wait_for_timeout(1000); await pwait("PC につながりません", 20000)
    parts = lambda c: (lambda b: (b[1:57], b[57] << 8 | b[58]))(base64.urlsafe_b64decode(c.split("#pc=")[1] + "=="))
    ok("QR を作り直すと、前の QR ではつながらない（番号は同じまま）", parts(new)[0] != parts(code)[0] and parts(new)[1] == parts(code)[1], [parts(new)[1], parts(code)[1]])
    await ph.goto(srv.url + new[new.index("#"):]); await ph.reload(); await ph.wait_for_timeout(1500); t = await text(ph); await pshot("phone-9-link")
    ok("カメラのアプリから開いたときは、ホーム画面のアプリで読むように知らせる", "この画面でつなぐ" in t, t[-200:])
    ok("アドレスに合言葉が残らない", "#pc=" not in await E("() => location.href"))
    await click_text(ph, "この画面でつなぐ"); await pwait("PC へ渡す"); ok("その画面のままでもつながる", True)
    pc.kill(); await pwait("PC につながりません", 30000); pc = G["pc"] = await Pc(home).open(pw); await asyncio.sleep(1.0); await click_text(ph, "つなぎ直す"); await pwait("PC へ渡す")
    ok("作り直したあとも、PC を開き直せば QR なしでつながる", True)

    # ── PC の側だけが始め直したとき: iPhone が、返事の来ない相手を待ち続けない ──
    t0 = time.time(); await pc.js("setTimeout(() => location.reload(), 50); return 1"); await pwait("PC につながりません", 30000); t1 = time.time() - t0
    await pc.wait("document.querySelector('#root button')"); await asyncio.sleep(0.8); await click_text(ph, "つなぎ直す"); await pwait("PC へ渡す")
    ok("PC の画面を読み込み直すと（F5 など）、iPhone にすぐ「つながりません」と出て、つなぎ直せる", t1 < 4 and len(pc.data()["history"]) == 8, round(t1, 1))
    pc.kill(); pc = G["pc"] = await Pc(home).open(pw); await pwait("PC につながりません", 40000); await click_text(ph, "つなぎ直す"); await pwait("PC へ渡す")
    ok("PC が急に落ちて、すぐ開き直しても、iPhone が切れたことに気付いて、つなぎ直せる", True)

    # ── 名前は同じだが、別の回のイベントを、別の端末から渡す: だまって混ぜずに聞く ──
    old = {"events": [{"id": 71, "name": "冬の即売会", "color": "#b83030", "date": "", "appDeadline": "", "submitDeadlines": [], "items": [{"id": 72, "name": "去年の新刊", "price": 600, "image": None, "stock": 8, "isNew": False, "isR18": False}], "bundles": [], "registerOrder": []}],
           "history": [{"id": 80 + i, "date": "2025/12/31", "time": f"1{i}:00", "eventId": 71, "total": 600, "cart": [{"id": 72, "name": "去年の新刊", "price": 600, "kind": "item", "qty": 1, "image": None}]} for i in range(2)], "greetings": [], "circles": [], "activeEventId": 71, "_v": 1}
    _c, pad = await open_app(b, 1180, 820, srv.url, errs, seed=old, locale="ja-JP"); await pad.evaluate("h => { location.hash = h; location.reload(); }", new[new.index("#"):]); await pad.wait_for_timeout(1500)
    say = lambda t, ms=20000: pad.wait_for_function("t => document.body.innerText.includes(t)", arg=t, timeout=ms)
    await say("この画面でつなぐ"); await click_text(pad, "この画面でつなぐ"); await say("PC へ渡す"); await pad.wait_for_timeout(400); await click_text(pad, "渡す"); await say("同じイベントとして合わせますか"); await pad.screenshot(path=os.path.join(OUT, "pad-twin.png"))
    ok("名前だけ同じイベントを渡すと、合わせるかを聞く（聞いているあいだ、PC のデータは変わらない）", len(pc.data()["history"]) == 8 and len(pc.data()["events"]) == 1)
    await click_text(pad, "分ける"); d = await pc.saved(lambda d: len(d["events"]) == 2); n = sorted(sum(h["eventId"] == e["id"] for h in d["history"]) for e in d["events"])
    ok("「分ける」と答えると、別のイベントとして入り、売上が混ざらない", n == [2, 8], n)
    await pad.wait_for_timeout(500); await click_text(pad, "PC から受け取る"); await pad.wait_for_timeout(400)
    l = await pad.evaluate("() => [...document.querySelectorAll('[role=dialog] button[role=checkbox]')].map(b => b.innerText.replace(/\\s+/g, ' ').trim())"); ok("そのあとは、分けた方が「同じ」・元からある方が「新規」と出る", sorted(x.split()[-1] for x in l if x.startswith("冬の即売会")) == ["同じ", "新規"], l); await _c.close()

    # ── 書き出し・外のページ ──
    await pc.click("閉じる"); await pc.click("頒布レジ"); await pc.click("バックアップ データ", exact=False); await asyncio.sleep(1.2)
    f = [x for x in os.listdir(home) if x.startswith("doujin-register-backup-")]
    raw = open(os.path.join(home, f[0]), "rb").read() if f else b""
    ok("PC: バックアップがファイルに保存される（文字化けしない印つき）", raw[:3] == b"\xef\xbb\xbf" and len(json.loads(raw.decode("utf-8-sig"))["history"]) == 10, f)
    await pc.click("売上"); await asyncio.sleep(0.5); await pc.click("CSV出力"); await asyncio.sleep(0.8); f = [x for x in os.listdir(home) if x.endswith(".csv")]
    ok("PC: CSV がファイルに保存される", len(f) == 1 and "取引履歴".encode() in open(os.path.join(home, f[0]), "rb").read(), os.listdir(home))
    if WIN:   # 窓の動き（2 つ目は開かない・閉じる直前の変更も残る）
        t0 = time.time(); r = subprocess.run([APP], timeout=20); await asyncio.sleep(0.5)
        ok("PC: もう一度開いても 2 つ目の窓は出ず、前の窓がそのまま使える", r.returncode == 0 and pc.p.poll() is None and await pc.js("return 1") == 1, [r.returncode, round(time.time() - t0, 1)])
    await pc.click("イベント"); await asyncio.sleep(0.4); await pc.click("リスト"); await asyncio.sleep(0.4); was = bool(pc.data()["events"][0].get("hiddenInCalendar"))
    # Windows は窓の × と同じ合図を送る。Linux は窓を管理する物がいないので、× を押したときに画面へ届く知らせから先を試す
    await pc.js("const vis = %s; [...document.querySelectorAll('.reg-toggle')].filter(vis).find(b => /カレンダー/.test(b.innerText)).click(); return 1" % VIS)
    if WIN: subprocess.run(["powershell", "-NoProfile", "-Command", f"(Get-Process -Id {pc.p.pid}).CloseMainWindow()"], capture_output=True)
    else:
        try: await pc.js("window.__TAURI__.event.emit('closing'); return 1")
        except Exception: pass
    end = time.time() + 10
    if WIN:
        while time.time() < end and pc.p.poll() is None: await asyncio.sleep(0.1)
        gone = pc.p.poll() is not None
    else:
        alive = lambda: any(l.split()[1:2] == [APP] for l in os.popen("ps -eo pid,args").read().splitlines())
        while time.time() < end and alive(): await asyncio.sleep(0.1)
        gone = not alive()
    now = bool(pc.data()["events"][0].get("hiddenInCalendar")); ok("PC: × で閉じる直前の変更も保存されてから閉じる", gone and now != was, [gone, was, now])
    try: await pwait("PC につながりません", 3000); said = True
    except Exception: said = False
    ok("PC を × で閉じると、つないでいた iPhone にすぐ「つながりません」と出る", said, (await text(ph))[-160:])
    ok("ブラウザの側でエラーが出ていない", not [x for x in errs if "Warning" not in x], errs[:3])
    await b.close()

asyncio.run(main())
