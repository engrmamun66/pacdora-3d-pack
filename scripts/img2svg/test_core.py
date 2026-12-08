"""Run: python3 -m pytest scripts/img2svg  (or python3 scripts/img2svg/test_core.py)"""

import os
import re
import sys
import tempfile

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(__file__))
import core  # noqa: E402


def sample(path: str, with_mark: bool = True) -> None:
    im = Image.new("RGB", (400, 300), "white")
    d = ImageDraw.Draw(im)
    d.rectangle((60, 60, 340, 240), outline="black", width=3)
    d.line((60, 150, 340, 150), fill="black", width=2)
    if with_mark:
        for x in range(0, 400, 90):
            d.text((x + 10, 120), "WATERMARK", fill=(200, 200, 215))
    im.save(path)


def svg_ink_pixels(svg: str, size=(400, 300)) -> int:
    """Rasterise the evenodd paths with skimage to count ink area."""
    from skimage.draw import polygon

    canvas = np.zeros(size[::-1], dtype=bool)
    for sub in re.findall(r"M[^Z]+Z", svg):
        nums = [float(v) for v in re.findall(r"-?\d+(?:\.\d+)?", sub)]
        xs, ys = nums[0::2], nums[1::2]
        rr, cc = polygon(ys, xs, canvas.shape)
        canvas[rr, cc] ^= True
    return int(canvas.sum())


def test_line_trace_gives_paths():
    with tempfile.TemporaryDirectory() as tmp:
        p = os.path.join(tmp, "a.png")
        sample(p, with_mark=False)
        svg, stats = core.convert(p, core.Options(mode="line"))
    assert svg.startswith("<svg") and 'fill-rule="evenodd"' in svg
    assert stats["layers"] == 1 and stats["nodes"] > 8
    assert "<image" not in svg


def test_watermark_colour_is_dropped():
    with tempfile.TemporaryDirectory() as tmp:
        p = os.path.join(tmp, "a.png")
        sample(p)
        # faint grey text sits above the automatic threshold in the plain case, so force a high one
        loud = core.convert(p, core.Options(mode="line", threshold=230, min_area=0))[0]
        quiet = core.convert(p, core.Options(mode="line", threshold=230, min_area=0, key_colors=[(200, 200, 215)], key_tolerance=25))[0]
    assert svg_ink_pixels(loud) > svg_ink_pixels(quiet) + 200
    assert len(re.findall(r"M", quiet)) < len(re.findall(r"M", loud))


def test_erase_box_removes_region():
    with tempfile.TemporaryDirectory() as tmp:
        p = os.path.join(tmp, "a.png")
        sample(p, with_mark=False)
        full = core.convert(p, core.Options(mode="line"))[0]
        cut = core.convert(p, core.Options(mode="line", erase_boxes=[(0, 140, 400, 160)]))[0]
    assert svg_ink_pixels(cut) < svg_ink_pixels(full) - 400


def test_colour_mode_has_background_and_layers():
    with tempfile.TemporaryDirectory() as tmp:
        p = os.path.join(tmp, "a.png")
        im = Image.new("RGB", (120, 80), "white")
        ImageDraw.Draw(im).rectangle((10, 10, 60, 60), fill=(220, 30, 30))
        ImageDraw.Draw(im).ellipse((70, 20, 110, 60), fill=(30, 30, 220))
        im.save(p)
        svg, stats = core.convert(p, core.Options(mode="color", colors=4))
    assert 'id="background"' in svg and stats["layers"] >= 2


def test_colour_lines_keep_thin_coloured_lines():
    with tempfile.TemporaryDirectory() as tmp:
        p = os.path.join(tmp, "a.png")
        im = Image.new("RGB", (800, 600), "white")
        d = ImageDraw.Draw(im)
        d.rectangle((100, 100, 700, 500), outline=(230, 30, 40), width=4)  # cut
        d.line((100, 300, 700, 300), fill=(30, 90, 230), width=3)  # crease
        d.line((400, 100, 400, 500), fill=(20, 150, 70), width=3)  # fold
        im = im.resize((400, 300), Image.LANCZOS)  # soft edges, thin lines
        im.save(p)
        svg, stats = core.convert(p, core.Options(mode="color", colors=3, min_area=4, transparent=True))
    fills = set(re.findall(r'fill="(#[0-9a-f]{6})"', svg))
    assert stats["layers"] == 3 and len(fills) == 3, fills
    assert 'id="background"' not in svg


def test_colour_thickness_and_size_follow_original():
    with tempfile.TemporaryDirectory() as tmp:
        p = os.path.join(tmp, "a.png")
        big = Image.new("RGB", (1200, 800), "white")
        d = ImageDraw.Draw(big)
        d.rectangle((200, 200, 1000, 600), outline=(230, 30, 40), width=12)  # 4 px after 1/3 scale
        big.resize((400, 267), Image.BOX).save(p)
        svg, _ = core.convert(p, core.Options(mode="color", colors=2, transparent=True))
        fill = re.search(r'fill="#([0-9a-f]{6})"', svg).group(1)
        r, g, b = (int(fill[i:i + 2], 16) for i in (0, 2, 4))
        assert abs(r - 230) < 12 and abs(g - 30) < 12 and abs(b - 40) < 12, fill  # true colour, not a pale blend
        # outline is a 4 px band: area ~ 4 * perimeter(2*(267+133)=800 around 267x133 box) -> ~3200
        area = svg_ink_pixels(svg, (400, 267))
        assert 2700 < area < 3700, area
        # size attrs keep the original size even when the image is scaled down on load
        wide = os.path.join(tmp, "w.png")
        im = Image.new("RGB", (5000, 100), "white")
        ImageDraw.Draw(im).line((0, 50, 5000, 50), fill=(0, 0, 255), width=6)
        im.save(wide)
        svg, _ = core.convert(wide, core.Options(mode="color", colors=1))
    assert 'width="5000" height="100"' in svg and 'viewBox="0 0 4096' in svg


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
