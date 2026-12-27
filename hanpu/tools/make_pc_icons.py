# -*- coding: utf-8 -*-
"""PC 版（../pc）のアイコン。iPhone・iPad と同じ絵を、Windows で使う大きさごとに描く（角を丸めて外側は透明）。
   python3 make_pc_icons.py ../pc/icons
"""
import io, os, struct, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from iconkit import render_all, mirror_left
from make_icons import icon_svg, round_corners

SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256]   # 20・40 は画面の拡大 125% のときのタイトルバーなど


def layer(im):
    """.ico の中の 1 枚。256 だけ PNG、ほかは BMP の形（PNG にすると、タスクバーで絵が出ず、よくある窓の絵になってしまう）"""
    if im.width == 256:
        b = io.BytesIO(); im.save(b, "PNG"); return b.getvalue()
    S = im.width; r, g, b, a = im.split(); from PIL import Image
    px = Image.merge("RGBA", (b, g, r, a)).transpose(Image.FLIP_TOP_BOTTOM).tobytes()
    row = (S + 31) // 32 * 4; bits = a.transpose(Image.FLIP_TOP_BOTTOM).load()   # 透ける所の印（1 画素 1 ビット）
    mask = b"".join(int("".join("1" if x >= S or bits[x, y] == 0 else "0" for x in range(row * 8)), 2).to_bytes(row, "big") for y in range(S))
    return struct.pack("<IiiHHIIiiII", 40, S, S * 2, 1, 32, 0, len(px) + len(mask), 0, 0, 0, 0) + px + mask


def ico(ims):
    """大きさごとに描いた絵を、そのまま 1 つの .ico にまとめる"""
    data = [layer(im) for im in ims]
    at, head = 6 + 16 * len(ims), struct.pack("<HHH", 0, 1, len(ims))
    for im, b in zip(ims, data):
        head += struct.pack("<BBBBHHII", im.width % 256, im.height % 256, 0, 0, 1, 32, len(b), at); at += len(b)
    return head + b"".join(data)


if __name__ == "__main__":
    out = sys.argv[1]; os.makedirs(out, exist_ok=True)
    res = render_all([(str(S), S, icon_svg(S)) for S in SIZES], os.path.join(out, "_all.png"))
    ims = {int(k): round_corners(mirror_left(v)) for k, v in res.items()}
    ims[32].save(os.path.join(out, "32x32.png")); ims[128].save(os.path.join(out, "128x128.png")); ims[256].save(os.path.join(out, "128x128@2x.png"))
    with open(os.path.join(out, "icon.ico"), "wb") as f: f.write(ico([ims[S] for S in SIZES]))
    print(sorted(os.listdir(out)))
