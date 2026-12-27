# -*- coding: utf-8 -*-
"""即売会レジのアイコン（決定版: レシート＋本の印＋電卓 3×3）を全サイズ作る。
   python3 make_icons.py <出力フォルダ>
   出力:
     icon-180.png            iPhone のホーム画面（apple-touch-icon）
     icon-152.png / 167.png  iPad のホーム画面
     icon-192.png / 512.png  マニフェスト（Android など）
     icon-maskable-512.png   Android の丸・角丸の切り抜き用（中身を安全な範囲へ縮めたもの）
     icon-32.png / 16.png    ブラウザのタブ（角を丸めて外側は透明）
   色はアプリの青と紙色の2色。左右対称に描き、描画のわずかな丸めの差は左半分の鏡写しでそろえる。
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from iconkit import Canvas, BG, FG, tier, open_book, receipt_shape, render_all, mirror_left


def gap_for(g, pct):
    """真ん中で分かれる隙間の幅。S と偶奇をそろえて、縁が画素の境目に来るように"""
    v = g.u(pct)
    if g.S % 2 == 0:
        return max(2, round(v / 2) * 2)
    return max(1, round((v - 1) / 2) * 2 + 1)


def grid_cols(S, n, width_pct, gap_pct):
    """左右対称で縁が整数になる n 列。([(左, 右)...], 全体の左, 全体の右)"""
    Wt = width_pct * S / 100.0; gt = gap_pct * S / 100.0
    best = None
    for gg in range(1, max(2, round(gt)) + 3):
        for kw in range(1, int(Wt) + 2):
            W = n * kw + (n - 1) * gg
            if (S - W) % 2:
                continue
            err = abs(W - Wt) + 1.5 * abs(gg - gt)
            if best is None or err < best[0]:
                best = (err, kw, gg, W)
    _, kw, gg, W = best
    x0 = (S - W) // 2
    return [(x0 + i * (kw + gg), x0 + i * (kw + gg) + kw) for i in range(n)], x0, x0 + W


def grid_rows(S, m, top_pct, height_pct, gap_pct):
    Ht = height_pct * S / 100.0; gt = gap_pct * S / 100.0
    gg = max(1, round(gt)); kh = max(1, round((Ht - (m - 1) * gg) / m))
    y0 = round(top_pct * S / 100.0)
    return [(y0 + j * (kh + gg), y0 + j * (kh + gg) + kh) for j in range(m)]


def icon_svg(S):
    g = Canvas(S); t = tier(S); c = S / 2
    # レシート（下の縁がギザギザ）
    xl = g.n(24); xr = S - xl
    top = g.n(11); tip = g.n(89)
    base = tip - (max(2, g.n(5)) if t != "XS" else 2)
    receipt_shape(g, xl, xr, top, tip, base, {"L": 6, "M": 5, "S": 4, "XS": 2}[t], max(1, g.n(3)))
    def key(x0, y0, x1, y1):
        g.rect(x0, y0, x1, y1, min(x1 - x0, y1 - y0) * 0.2 if S >= 48 else 0, BG)
    if t == "XS":
        # 16px: 表示と 2×2 のキー（画素で描く）
        k = S / 16.0
        R = lambda a, b, cc, d: g.rect(round(a * k), round(b * k), round(cc * k), round(d * k), 0, BG)
        R(5, 3, 11, 4)
        for y in (6, 9):
            R(5, y, 7, y + 2); R(9, y, 11, y + 2)
        return g.svg()
    if t == "S":
        # 40px 以下は本の印を外し、電卓を大きく（本の印が2つのにじんだ点になり、表示と合わせて顔に見えるため）
        cx, gx0, gx1 = grid_cols(S, 3, 40, 5)
        g.rect(gx0, g.n(19), gx1, g.n(29), 0, BG)
        for y0, y1 in grid_rows(S, 3, 36, 42, 5):
            for x0, x1 in cx:
                key(x0, y0, x1, y1)
        return g.svg()
    # 本の印
    open_book(g, c, g.n(37), S - g.n(37), g.u(16), g.u(19), g.u(26), g.u(29), gap_for(g, 1.4), BG)
    # 電卓: 表示とキー 3×3
    cx, gx0, gx1 = grid_cols(S, 3, 38, 3.5)
    d0, d1 = g.n(34), g.n(44)
    g.rect(gx0, d0, gx1, d1, (d1 - d0) * 0.22, BG)
    for y0, y1 in grid_rows(S, 3, 48, 31, 3):
        for x0, x1 in cx:
            key(x0, y0, x1, y1)
    return g.svg()


def round_corners(im, ss=4):
    """タブ用: 角を丸めて外側を透明に（iOS のアイコンと同じ 22.37%）"""
    from PIL import Image, ImageDraw
    S = im.width
    m = Image.new("L", (S * ss, S * ss), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, S * ss - 1, S * ss - 1], radius=S * ss * 0.2237, fill=255)
    import numpy as np
    a = np.asarray(m.resize((S, S), Image.LANCZOS)).copy()
    h = S // 2
    a[:, S - h:] = a[:, :h][:, ::-1]     # 角の丸めも左右・上下で完全にそろえる
    a[S - h:, :] = a[:h, :][::-1, :]
    out = im.convert("RGBA")
    out.putalpha(Image.fromarray(a))
    return out


def build(out_dir):
    from PIL import Image
    os.makedirs(out_dir, exist_ok=True)
    MASK_IN = 410                       # 512 の中で中身を描く大きさ（安全な円 = 半径 40% に収める）
    sizes = [16, 32, 152, 167, 180, 192, 512, MASK_IN]
    res = render_all([(str(S), S, icon_svg(S)) for S in sizes], os.path.join(out_dir, "_all.png"))
    ims = {int(k): mirror_left(v) for k, v in res.items()}
    for S in (152, 167, 180, 192, 512):
        ims[S].save(os.path.join(out_dir, f"icon-{S}.png"))
    for S in (16, 32):
        round_corners(ims[S]).save(os.path.join(out_dir, f"icon-{S}.png"))
    m = Image.new("RGB", (512, 512), BG)
    off = (512 - MASK_IN) // 2
    m.paste(ims[MASK_IN], (off, off))
    m.save(os.path.join(out_dir, "icon-maskable-512.png"))
    return sorted(f for f in os.listdir(out_dir) if f.startswith("icon-"))


if __name__ == "__main__":
    print(build(sys.argv[1]))
