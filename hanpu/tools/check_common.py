# 動作チェック用の共通部分: 公開するファイル（hanpu/）を公開先と同じ場所（tools/site.json の URL のパス。/ や /hanpu/）に置いて開く（GitHub Pages と同じ形）
import asyncio, subprocess, sys, time, socket, os, tempfile, json
from urllib.parse import urlparse
from playwright.async_api import async_playwright
DIST = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
SITE = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "site.json"), encoding="utf-8"))
PREFIX = urlparse(SITE["url"]).path or "/"   # 公開先でのパス（例: / や /hanpu/）
CHROME = "/opt/google/chrome/chrome" if os.path.exists("/opt/google/chrome/chrome") else None

def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p

class Server:
    def __enter__(self):
        if PREFIX == "/":
            self.root = DIST
        else:
            self.root = tempfile.mkdtemp(); os.symlink(DIST, os.path.join(self.root, PREFIX.strip("/")))
        self.port = free_port()
        self.p = subprocess.Popen([sys.executable, "-m", "http.server", str(self.port), "--bind", "127.0.0.1", "--directory", self.root], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(0.8)
        self.url = f"http://127.0.0.1:{self.port}{PREFIX}"
        return self
    def __exit__(self, *a):
        self.p.terminate()

VIS = """el => { const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false;
  if (el.closest('[aria-hidden="true"]')) return false; const cs = getComputedStyle(el);
  return cs.visibility !== 'hidden' && cs.display !== 'none' && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; }"""

SEED_JS = """s => new Promise((res, rej) => { const r = indexedDB.open('doujin-register', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => { const db = r.result, tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(s, 'state');
    tx.oncomplete = () => { db.close(); res(true); }; tx.onerror = () => rej(tx.error); };
  r.onerror = () => rej(r.error); })"""

# 端末に保存されたデータを読む。同じ画像は 1 回だけ書いてあり（long）、中では「@番号」で指しているので、元に戻す
READ_STATE = """() => new Promise(res => { const r = indexedDB.open('doujin-register', 1); r.onsuccess = () => {
  const q = r.result.transaction('kv').objectStore('kv').get('state'); q.onsuccess = () => { r.result.close(); const s = q.result; if (!s || !Array.isArray(s.long)) { res(s); return; }
    const { long, ...body } = s, back = x => typeof x === 'string' ? (x.startsWith('@@') ? x.slice(1) : x.startsWith('@') ? long[Number(x.slice(1))] : x) : Array.isArray(x) ? x.map(back)
      : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, back(v)])) : x; res(back(body)); }; }; })"""

async def open_app(b, W, H, url, errs, seed=None, ua=None, locale=None):
    """seed: 開く前に端末に入れておくデータ（アプリの自動保存と同じ形）。公開版は空で始まるので、確かめ用のデータを入れてから開く
    ua: 端末の名乗り（iPhone として開くときなど）
    locale: 端末の言語（日付の欄の出方が変わる。例: ja-JP）"""
    ctx = await b.new_context(viewport={"width": W, "height": H}, device_scale_factor=2, is_mobile=W < 700, has_touch=True, accept_downloads=True, **({"user_agent": ua} if ua else {}), **({"locale": locale} if locale else {}))
    pg = await ctx.new_page()
    pg.on("pageerror", lambda e: errs.append("pageerror: " + str(e)))
    pg.on("console", lambda m: errs.append("console: " + m.text) if m.type == "error" else None)
    if seed is not None:
        await pg.goto(url + "guide/")   # 同じ場所のページで、アプリより先にデータを入れる
        await pg.evaluate(SEED_JS, seed)
    await pg.goto(url)
    for _ in range(80):
        if await pg.evaluate("() => document.body.innerText.includes('頒布レジ') && !!document.querySelector('button')"): break
        await pg.wait_for_timeout(100)
    await pg.evaluate("() => { const b=document.querySelector('button[aria-label=\"ガイドを閉じる\"]'); if (b && getComputedStyle(b).visibility==='visible') b.click(); }")
    await pg.wait_for_timeout(400)
    return ctx, pg

async def buttons(pg):
    return await pg.evaluate("""() => { const vis = """ + VIS + """;
      return [...document.querySelectorAll('button,[role=button],input,select,textarea')].filter(vis).map(e => {
        const r = e.getBoundingClientRect();
        return [e.tagName.toLowerCase(), (e.getAttribute('aria-label') || e.placeholder || e.innerText || '').replace(/\\s+/g,' ').trim().slice(0,40), Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
      }); }""")

async def tab(pg, name):
    await pg.evaluate("""t => { const vis = """ + VIS + """;
      let b=[...document.querySelectorAll('button')].filter(vis).find(b => b.textContent.replace(/\\s+/g,'')===t);
      if (!b) throw new Error('tab not found: ' + t); b.click(); }""", name)
    await pg.wait_for_timeout(500)

async def click_text(pg, text, exact=True, nth=0):
    ok = await pg.evaluate("""([t, exact, nth]) => { const vis = """ + VIS + """;
      const bs=[...document.querySelectorAll('button,[role=button]')].filter(vis).filter(b => { const s=(b.getAttribute('aria-label')||b.innerText||'').replace(/\\s+/g,' ').trim(); return exact ? s===t : s.includes(t); });
      if (!bs[nth]) return false; bs[nth].click(); return true; }""", [text, exact, nth])
    await pg.wait_for_timeout(350)
    return ok

async def text(pg):
    return await pg.evaluate("() => document.body.innerText")

async def where(pg, t, nth=0):
    """t を含むいちばん内側の見えている要素の中心"""
    return await pg.evaluate("""([t, nth]) => { const vis = """ + VIS + """;
      const all=[...document.querySelectorAll('body *')].filter(e => vis(e) && (e.innerText||'').includes(t));
      const inner=all.filter(e => ![...e.children].some(c => all.includes(c)));
      const e=inner[nth]; if (!e) return null; const r=e.getBoundingClientRect(); return [r.x + r.width/2, r.y + r.height/2]; }""", [t, nth])

async def tap_at_text(pg, t, nth=0, wait=350):
    xy = await where(pg, t, nth)
    if not xy: raise RuntimeError("not found: " + t)
    await pg.mouse.click(xy[0], xy[1])
    await pg.wait_for_timeout(wait)
