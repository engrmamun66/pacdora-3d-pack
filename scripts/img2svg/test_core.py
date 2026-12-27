"""Run: python3 -m pytest scripts/img2svg  (or python3 scripts/img2svg/test_core.py)"""

import os
import re
import sys
import tempfile

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage as ndi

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


def painted(result: "core.Result") -> np.ndarray:
    """Coverage the SVG paints, 0..1 per pixel (same soft edge as the preview)."""
    w, h = result.size
    out = np.zeros((h, w), np.float32)
    for layer in result.layers:
        fh, fw = layer.field.shape
        view = out[layer.oy:layer.oy + fh, layer.ox:layer.ox + fw]
        np.maximum(view, np.clip((layer.field - layer.level) * 4 + 0.5, 0, 1), out=view)
    return out


def veiled_scene(zoom: float = 1.0, alpha: float = 0.72, grey: int = 205) -> tuple[np.ndarray, np.ndarray]:
    """A green and a blue line, soft like a screenshot, and the same picture with a pale grey mark over both.

    The mark is a bar across both lines and a ring (like the bowl of a "P") that the blue line runs through."""
    k = 4
    w, h = round(300 * zoom), round(240 * zoom)
    z = zoom * k
    big = Image.new("RGB", (w * k, h * k), "white")
    d = ImageDraw.Draw(big)
    d.line((70 * z, 20 * z, 70 * z, 220 * z), fill=(150, 205, 140), width=round(3.2 * z))
    d.line((110 * z, 20 * z, 110 * z, 220 * z), fill=(110, 120, 190), width=round(3.2 * z))
    clean = big.resize((w, h), Image.BOX).filter(ImageFilter.GaussianBlur(0.8 * zoom))
    mark = Image.new("L", (w * k, h * k), 0)
    m = ImageDraw.Draw(mark)
    m.rectangle((50 * z, 100 * z, 130 * z, 106 * z), fill=255)
    m.ellipse((96 * z, 128 * z, 124 * z, 168 * z), outline=255, width=round(6 * z))
    a = np.asarray(mark.resize((w, h), Image.BOX).filter(ImageFilter.GaussianBlur(0.8 * zoom)), dtype=np.float32)[..., None] / 255.0 * alpha
    veiled = np.asarray(clean, dtype=np.float32) * (1 - a) + grey * a
    return np.asarray(clean), np.clip(veiled.round(), 0, 255).astype(np.uint8)


def test_watermark_over_lines_leaves_no_gap_at_any_scale():
    for zoom in (1.0, 2.0):
        clean, veiled = veiled_scene(zoom)
        opts = core.Options(mode="color", colors=3, transparent=True)
        rc, rv = core.process(clean, opts), core.process(veiled, opts)
        assert len(rc.layers) == len(rv.layers) == 2, (zoom, [l.color for l in rv.layers])
        for a, b in zip(sorted(l.color for l in rc.layers), sorted(l.color for l in rv.layers)):
            assert all(abs(int(a[i:i + 2], 16) - int(b[i:i + 2], 16)) <= 12 for i in (1, 3, 5)), (zoom, a, b)
        for layer in rv.layers:  # every line is still one piece
            on = (layer.field - layer.level) * 4 + 0.5 > 0.5
            assert ndi.label(on, structure=np.ones((3, 3)))[1] == 1, (zoom, layer.color)
        ac, av = painted(rc), painted(rv)
        assert int((np.abs(ac - av) > 0.5).sum()) < 0.03 * int((ac > 0.5).sum()), zoom
        # under the mark the line is as thick as it is elsewhere
        cols = slice(round(100 * zoom), round(122 * zoom))
        width = av[:, cols].sum(axis=1)
        under, free = width[round(130 * zoom):round(166 * zoom)], width[round(180 * zoom):round(215 * zoom)]
        assert abs(float(np.median(under)) - float(np.median(free))) < 0.5 * zoom, (zoom, np.median(under), np.median(free))


def test_veiled_pixels_take_the_line_with_the_same_tint():
    red, blue = np.array([205.0, 79.0, 79.0]), np.array([125.0, 134.0, 196.0])
    rgb = np.full((1, 3, 3), 255, np.uint8)
    rgb[0, 0] = (red * 0.28 + 205 * 0.72).round()  # red seen through a grey mark
    rgb[0, 1] = (blue * 0.28 + 205 * 0.72).round()
    rgb[0, 2] = (red * 0.28 + 205 * 0.72).round()
    full = np.array([[1, 1, 0]], np.int32)  # the flood from the neighbouring lines got two of them wrong
    core._relabel_by_tint(rgb, np.array([255, 255, 255]), np.ones((1, 3), bool), full, {0: blue, 1: red})
    assert full.tolist() == [[1, 0, 1]], full


def test_small_break_in_a_line_is_joined_with_the_same_width():
    k, w, h = 4, 200, 120
    big = Image.new("RGB", (w * k, h * k), "white")
    d = ImageDraw.Draw(big)
    d.line((10 * k, 60 * k, 96 * k, 60 * k), fill=(110, 120, 190), width=4 * k)
    d.line((104 * k, 60 * k, 190 * k, 60 * k), fill=(110, 120, 190), width=4 * k)  # an 8 px break
    img = np.asarray(big.resize((w, h), Image.BOX).filter(ImageFilter.GaussianBlur(0.8)))
    res = core.process(img, core.Options(mode="color", colors=1, transparent=True, bridge=14))
    a = painted(res)
    free = float(a[:, 40:80].sum(axis=0).mean())
    width = a[:, 92:109].sum(axis=0)
    assert width.min() > free - 0.4 and width.max() < free + 0.4, (free, width)  # closed, and not fatter than the line


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
