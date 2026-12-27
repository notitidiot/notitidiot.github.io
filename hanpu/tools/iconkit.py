# -*- coding: utf-8 -*-
"""即売会レジのアイコンを描く道具一式。
   各案は 大きさ S(px) を受け取り、その大きさ専用の SVG を返す（座標は S ごとに画素へ合わせる）。
   色はアプリの青と紙色の2色だけ。グラデーション・影なし。
"""
import math, os, base64

BG = "#2a47a0"   # アプリの青（ライトテーマの accent）
FG = "#f0ede6"   # アプリの紙色（ライトテーマの bg）
SIZES = [180, 120, 80, 60, 40, 32, 16]


def tier(S):
    return "L" if S >= 100 else "M" if S >= 48 else "S" if S >= 24 else "XS"


def snap_h(y, w):
    """横線の中心 y を、太さ w の線の上下が画素の境目に来る位置へ"""
    return round(y - w / 2) + w / 2


class Canvas:
    def __init__(s, S):
        s.S = S
        s.parts = []

    def u(s, v):            # S に対する % → px（小数のまま）
        return v * s.S / 100.0

    def n(s, v):            # % → px（整数に丸める）
        return round(v * s.S / 100.0)

    def w(s, v, lo=1):      # 線の太さ（整数 px、最低 lo）
        return max(lo, round(v * s.S / 100.0))

    def ew(s, v, lo=2):     # 中心線が S/2 に乗る縦線の太さ（S が偶数なら偶数にしてにじませない）
        x = max(lo, round(v * s.S / 100.0))
        if s.S % 2 == 0 and x % 2:
            x = x + 1 if (v * s.S / 100.0) > x else max(lo, x - 1)
            if x % 2:
                x += 1
        return x

    def add(s, x):
        s.parts.append(x)

    def rect(s, x0, y0, x1, y1, r=0, fill=FG):
        s.add(f'<rect x="{x0:.3f}" y="{y0:.3f}" width="{x1 - x0:.3f}" height="{y1 - y0:.3f}" rx="{r:.3f}" fill="{fill}"/>')

    def circle(s, cx, cy, r, fill=FG):
        s.add(f'<circle cx="{cx:.3f}" cy="{cy:.3f}" r="{r:.3f}" fill="{fill}"/>')

    def path(s, d, fill=FG):
        s.add(f'<path d="{d}" fill="{fill}"/>')

    def stroke(s, d, w, color=BG, cap="round"):
        s.add(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{w:.3f}" stroke-linecap="{cap}" stroke-linejoin="round"/>')

    def line(s, x0, y0, x1, y1, w, color=BG, cap="round"):
        s.stroke(f"M{x0:.3f},{y0:.3f} L{x1:.3f},{y1:.3f}", w, color, cap)

    def svg(s):
        S = s.S
        return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{S}" height="{S}" viewBox="0 0 {S} {S}">'
                f'<rect width="{S}" height="{S}" fill="{BG}"/>' + "".join(s.parts) + "</svg>")


def yen(g, cx, top, h, w, sw, color=BG, bars=2, bw=None, cap="round"):
    """¥ を線で描く。top〜top+h が字の高さ（丸い端の分は外へ sw/2 はみ出す）。
       sw: 縦線と腕の太さ / bw: 横棒の太さ（省略で sw）。横棒は画素の境目に合わせる"""
    bw = sw if bw is None else bw
    jy = top + 0.45 * h
    b1 = snap_h(top + 0.55 * h, bw)
    gap = max(0.20 * h, bw + 0.9 * max(sw, bw))
    b2 = snap_h(b1 + gap, bw)
    if b2 - b1 < bw + 1:
        b2 = b1 + bw + 1
    bot = max(top + h, b2 + 0.6 * bw + 0.5 * sw)
    hw = w / 2
    bl = 0.40 * w
    aw = (sw + bw) / 2
    g.stroke(f"M{cx - hw:.3f},{top:.3f} L{cx:.3f},{jy:.3f} L{cx + hw:.3f},{top:.3f}", aw, color, cap)
    g.stroke(f"M{cx:.3f},{jy:.3f} L{cx:.3f},{bot:.3f}", sw, color, cap)
    d = f"M{cx - bl:.3f},{b1:.3f} L{cx + bl:.3f},{b1:.3f}"
    if bars == 2:
        d += f" M{cx - bl:.3f},{b2:.3f} L{cx + bl:.3f},{b2:.3f}"
    g.stroke(d, bw, color, cap)


def open_book(g, cx, x_out_l, x_out_r, yt_out, yt_in, yb_out, yb_in, gap, fill=FG):
    """開いた本（2枚のページ）。座標は px"""
    for sign, xo in ((1, x_out_l), (-1, x_out_r)):
        xi = cx - sign * gap / 2
        w = abs(xi - xo)
        g.path(f"M{xi:.3f},{yt_in:.3f} C{xi - sign * w * 0.38:.3f},{yt_in - (yt_in - yt_out) * 1.2:.3f} "
               f"{xi - sign * w * 0.72:.3f},{yt_out - (yt_in - yt_out) * 0.25:.3f} {xo:.3f},{yt_out:.3f} "
               f"L{xo:.3f},{yb_out:.3f} C{xi - sign * w * 0.72:.3f},{yb_out - (yb_in - yb_out) * 0.25:.3f} "
               f"{xi - sign * w * 0.38:.3f},{yb_in - (yb_in - yb_out) * 1.2:.3f} {xi:.3f},{yb_in:.3f} Z", fill)


def even_gap(g, pct):
    return max(2, round(g.u(pct) / 2) * 2)


def receipt_shape(g, xl, xr, top, tip, base, n, r):
    """レシート（下の縁がギザギザ）。座標は px"""
    tw = (xr - xl) / n
    d = (f"M{xl},{tip} L{xl},{top + r} Q{xl},{top} {xl + r},{top} L{xr - r},{top} Q{xr},{top} {xr},{top + r} L{xr},{tip}")
    for k in range(n):
        d += f" L{xr - (k + 0.5) * tw:.3f},{base} L{xr - (k + 1) * tw:.3f},{tip}"
    g.path(d + " Z", FG)


# ───────────────────────── 手で描くローマ字・数字 ─────────────────────────
# 字の高さ 1 の座標で中心線を決め、太さ sw の線で描く。p(x, y) は字の左上を原点にした座標を実際の座標に直す
def _D(p, s):
    return f"M{p(0, 0)} L{p(0.18, 0)} A{s(0.46)},{s(0.5)} 0 0 1 {p(0.18, 1)} L{p(0, 1)} Z"

def _O(p, s):
    return f"M{p(0.45, 0)} A{s(0.45)},{s(0.5)} 0 0 1 {p(0.45, 1)} A{s(0.45)},{s(0.5)} 0 0 1 {p(0.45, 0)} Z"

def _U(p, s):
    return f"M{p(0, 0)} L{p(0, 0.66)} A{s(0.31)},{s(0.34)} 0 0 0 {p(0.62, 0.66)} L{p(0.62, 0)}"

def _J(p, s):
    return (f"M{p(0.44, 0)} L{p(0.44, 0.70)} C{p(0.44, 0.89)} {p(0.34, 1)} {p(0.21, 1)} "
            f"C{p(0.10, 1)} {p(0.02, 0.93)} {p(0, 0.84)}")

def _I(p, s):
    return f"M{p(0, 0)} L{p(0, 1)}"

def _N(p, s):
    return f"M{p(0, 1)} L{p(0, 0)} L{p(0.62, 1)} L{p(0.62, 0)}"

def _5(p, s):
    return (f"M{p(0.50, 0)} L{p(0.07, 0)} L{p(0.03, 0.45)} C{p(0.12, 0.39)} {p(0.20, 0.37)} {p(0.28, 0.37)} "
            f"C{p(0.44, 0.37)} {p(0.54, 0.50)} {p(0.54, 0.68)} C{p(0.54, 0.88)} {p(0.42, 1)} {p(0.26, 1)} "
            f"C{p(0.15, 1)} {p(0.05, 0.95)} {p(0, 0.86)}")

def _0(p, s):
    return f"M{p(0.31, 0)} A{s(0.31)},{s(0.5)} 0 0 1 {p(0.31, 1)} A{s(0.31)},{s(0.5)} 0 0 1 {p(0.31, 0)} Z"

def _1(p, s):
    return f"M{p(0, 0.18)} L{p(0.24, 0)} L{p(0.24, 1)}"

GLYPHS = {
    "D": (0.64, _D), "O": (0.90, _O), "U": (0.62, _U), "J": (0.44, _J), "I": (0.0, _I), "N": (0.62, _N),
    "5": (0.54, _5), "0": (0.62, _0), "1": (0.24, _1),
}
ROUND_L = set("O0")
ROUND_R = set("OD05")


def layout(text, H, sw, track=0.22):
    xs = []; x = 0.0; prev = None
    for ch in text:
        w, _ = GLYPHS[ch]
        if prev is not None:
            gap = track * H + sw
            if prev in ROUND_R: gap -= 0.04 * H
            if ch in ROUND_L: gap -= 0.04 * H
            x += gap
        xs.append(x)
        x += w * H
        prev = ch
    return xs, x


def word(g, text, cx, top, H, sw, color, track=0.22, snap=True):
    """text を中心 cx・上端 top・字の高さ H・線の太さ sw で描く（中心線の上端が top）。全体の幅を返す"""
    xs, total = layout(text, H, sw, track)
    x0 = cx - total / 2
    if snap:
        top = round(top - sw / 2) + sw / 2
    parts = []
    for ch, xx in zip(text, xs):
        w, fn = GLYPHS[ch]
        ox = x0 + xx
        if snap:
            ox = round(ox - sw / 2) + sw / 2
        p = (lambda ox_: (lambda ux, uy: f"{ox_ + ux * H:.3f},{top + uy * H:.3f}"))(ox)
        sc = lambda v: f"{v * H:.3f}"
        parts.append(fn(p, sc))
    g.stroke(" ".join(parts), sw, color)
    return total


# ───────────────────────── 描画（Chrome） ─────────────────────────
def render_all(items, tmp_png):
    """items: [(name, S, svg)] → {name: PIL.Image}。1枚のページに並べて撮り、切り出す"""
    from PIL import Image
    from playwright.sync_api import sync_playwright
    pad = 8; x = pad; y = pad; rowh = 0; W = 2400
    pos = []
    for name, S, svg in items:
        if x + S + pad > W:
            x = pad; y += rowh + pad; rowh = 0
        pos.append((name, S, x, y, svg))
        x += S + pad; rowh = max(rowh, S)
    H = y + rowh + pad
    html = ['<html><body style="margin:0;background:#ff00ff">']
    for name, S, px, py, svg in pos:
        html.append(f'<div style="position:absolute;left:{px}px;top:{py}px;width:{S}px;height:{S}px;line-height:0">{svg}</div>')
    html.append("</body></html>")
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page(viewport={"width": W, "height": H}, device_scale_factor=1)
        pg.set_content("".join(html))
        pg.wait_for_timeout(150)
        pg.screenshot(path=tmp_png, full_page=True)
        b.close()
    im = Image.open(tmp_png).convert("RGB")
    res = {name: im.crop((px, py, px + S, py + S)) for name, S, px, py, svg in pos}
    os.remove(tmp_png)
    return res


def mirror_left(im):
    """左右対称の案: 左半分をそのまま右へ鏡写しにして、画素単位で完全に対称にする
       （形は対称に置いてあるが、描画の丸め方で左右が数段階ずれることがあるため）"""
    import numpy as np
    from PIL import Image
    a = np.asarray(im.convert("RGB")).copy()
    S = a.shape[1]; h = S // 2
    a[:, S - h:] = a[:, :h][:, ::-1]
    return Image.fromarray(a)


def render_set(designs, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    items = [(f"{key}_{S}", S, fn(S)) for key, label, fn, sym in designs for S in SIZES]
    res = render_all(items, os.path.join(out_dir, "_all.png"))
    sym = {key for key, label, fn, s in designs if s}
    for name, im in res.items():
        if name.rsplit("_", 1)[0] in sym:
            im = mirror_left(im)
        im.save(os.path.join(out_dir, name + ".png"))
    return len(res)


def symmetry_report(designs, out_dir):
    import numpy as np
    from PIL import Image
    lines = []
    for key, label, fn, sym in designs:
        if not sym:
            continue
        row = []
        for S in SIZES:
            a = np.asarray(Image.open(os.path.join(out_dir, f"{key}_{S}.png")).convert("RGB")).astype(int)
            d = np.abs(a - a[:, ::-1]).max(axis=2)
            n = int((d > 0).sum())
            row.append(f"{S}:{'OK' if n == 0 else f'{n}px'}")
        lines.append(f"{key} " + " ".join(row))
    return "\n".join(lines)


# ───────────────────────── 見せる画像（サイズ比較・ホーム画面） ─────────────────────────
FONT = "'Noto Sans CJK JP','Hiragino Sans',sans-serif"


def _src(out_dir, name):
    return "data:image/png;base64," + base64.b64encode(open(os.path.join(out_dir, name + ".png"), "rb").read()).decode()


def build_sheets(designs, out_dir, dst_sizes, dst_home):
    from PIL import Image
    from playwright.sync_api import sync_playwright
    rows = []
    for k, lbl, fn, sym in designs:
        cells = "".join(
            f'<div class="c" style="width:{S}px"><img src="{_src(out_dir, f"{k}_{S}")}" width="{S}" height="{S}" style="border-radius:{S * 0.2237:.2f}px"></div>'
            for S in SIZES)
        rows.append(f'<div class="r"><div class="l"><b>{k}</b><span>{lbl}</span></div>{cells}</div>')
    head = "".join(f'<div class="c h" style="width:{S}px">{S}</div>' for S in SIZES)
    sheet = f'''<html><head><style>
body{{margin:0;background:#ececf0;font-family:{FONT};color:#3c3f4a}}
.w{{padding:22px 26px 26px;display:inline-block}}
.r{{display:flex;align-items:center;gap:22px;height:196px}}
.hr{{display:flex;align-items:flex-end;gap:22px;height:22px;margin-bottom:2px}}
.l{{width:118px;display:flex;flex-direction:column;align-items:flex-start;gap:2px}}
.l b{{font-size:34px;line-height:1;font-weight:700;color:#2a2d38}}
.l span{{font-size:15px;color:#6b6e7a;white-space:nowrap}}
.c{{display:flex;justify-content:center}}
.h{{font-size:13px;color:#9a9ca6}}
img{{display:block;image-rendering:pixelated}}
</style></head><body><div class="w"><div class="hr"><div class="l"></div>{head}</div>{"".join(rows)}</div></body></html>'''

    def home(theme):
        bg = ("linear-gradient(170deg,#9db1d4 0%,#c9c3d8 55%,#e2d4bf 100%)" if theme == "light"
              else "linear-gradient(170deg,#232a40 0%,#171a26 60%,#0d0f15 100%)")
        cells = "".join(f'<div class="a"><img src="{_src(out_dir, f"{k}_180")}" width="180" height="180"><div class="t">{k} 即売会レジ</div></div>'
                        for k, lbl, fn, sym in designs)
        return f'''<html><head><style>
body{{margin:0;font-family:{FONT}}}
.s{{width:1170px;padding:84px 81px 60px;background:{bg};display:grid;grid-template-columns:repeat(4,180px);column-gap:96px;row-gap:66px;box-sizing:border-box}}
.a{{display:flex;flex-direction:column;align-items:center;gap:16px}}
img{{display:block;border-radius:40.27px;image-rendering:pixelated}}
.t{{color:#fff;font-size:30px;white-space:nowrap;text-shadow:0 1px 4px rgba(0,0,0,.35);letter-spacing:.01em}}
</style></head><body><div class="s">{cells}</div></body></html>'''

    shots = []
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page(viewport={"width": 1300, "height": 800}, device_scale_factor=1)
        pg.set_content(sheet); pg.wait_for_timeout(200)
        pg.locator(".w").screenshot(path=dst_sizes)
        for th in ("light", "dark"):
            pg.set_content(home(th)); pg.wait_for_timeout(200)
            f = os.path.join(out_dir, f"_home_{th}.png"); pg.locator(".s").screenshot(path=f); shots.append(f)
        b.close()
    ims = [Image.open(f) for f in shots]
    out = Image.new("RGB", (ims[0].width, sum(i.height for i in ims)))
    y = 0
    for i in ims:
        out.paste(i, (0, y)); y += i.height
    out.save(dst_home)
    for f in shots:
        os.remove(f)


def zoom_sheet(out_dir, keys, sizes, Z, dst):
    from PIL import Image
    cw = max(sizes) * Z
    W = len(keys) * (cw + 10) + 10
    H = sum(s * Z for s in sizes) + 10 * (len(sizes) + 1)
    sheet = Image.new("RGB", (W, H), (232, 232, 237))
    y = 10
    for S in sizes:
        for i, k in enumerate(keys):
            im = Image.open(os.path.join(out_dir, f"{k}_{S}.png")).resize((S * Z, S * Z), Image.NEAREST)
            sheet.paste(im, (10 + i * (cw + 10), y))
        y += S * Z + 10
    sheet.save(dst)
