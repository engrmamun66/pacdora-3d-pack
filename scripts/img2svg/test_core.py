"""Run: python3 -m pytest scripts/img2svg  (or python3 scripts/img2svg/test_core.py)"""

import math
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


def svg_polygons(svg: str) -> list[np.ndarray]:
    """Corner points of every sub-path. Convert with smooth=False, so a path is a plain polygon."""
    out = []
    for d in re.findall(r' d="([^"]+)"', svg):
        for sub in re.findall(r"M[^Z]+Z", d):
            out.append(np.array([float(v) for v in re.findall(r"-?\d+(?:\.\d+)?", sub)]).reshape(-1, 2))
    return out


def polygon_area(p: np.ndarray) -> float:
    x, y = p[:, 0], p[:, 1]
    return 0.5 * abs(float(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1))))


def thin_line_image(x0: float, y0: float, x1: float, y1: float, width: float = 1.0, dash: tuple[float, float] | None = None, size=(180, 100)) -> tuple[np.ndarray, int]:
    """A soft (anti-aliased) green line, solid or dashed (on, off). Returns the image and how many pieces were drawn."""
    k = 8
    big = Image.new("RGB", (size[0] * k, size[1] * k), "white")
    d = ImageDraw.Draw(big)

    def seg(ax, ay, bx, by):
        d.line((ax * k, ay * k, bx * k, by * k), fill=(40, 170, 70), width=round(width * k))

    if dash is None:
        seg(x0, y0, x1, y1)
        return np.asarray(big.resize(size, Image.BOX)), 1
    length = math.hypot(x1 - x0, y1 - y0)
    ux, uy = (x1 - x0) / length, (y1 - y0) / length
    t, pieces = 0.0, 0
    while t + dash[0] <= length:
        seg(x0 + ux * t, y0 + uy * t, x0 + ux * (t + dash[0]), y0 + uy * (t + dash[0]))
        t += dash[0] + dash[1]
        pieces += 1
    return np.asarray(big.resize(size, Image.BOX)), pieces


def convert_polygons(img: np.ndarray, simplify: float = 0.5) -> list[np.ndarray]:
    opts = core.Options(mode="color", colors=2, simplify=simplify, smooth=False)
    return svg_polygons(core.build_svg(core.process(img, opts), opts)[0])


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


def test_one_pixel_line_stays_one_piece_at_any_angle_and_simplify():
    # A line 1 px wide is about as wide as the blur of its own edge: on the pixel grid it breaks into pieces, and a
    # coarse simplify folds it flat. The saved file must keep it whole, as the preview shows it.
    half = 38
    for angle in (0, 20, 45, 70, 90):
        for shift in (0.0, 0.25, 0.5):
            a = math.radians(angle)
            cx, cy = 90 + shift, 50 + shift
            img, _ = thin_line_image(cx - half * math.cos(a), cy - half * math.sin(a), cx + half * math.cos(a), cy + half * math.sin(a))
            for simplify in (0.5, 3.0):
                polys = convert_polygons(img, simplify)
                width = sum(polygon_area(p) for p in polys) / (2 * half)
                assert len(polys) == 1, (angle, shift, simplify, len(polys))
                assert 0.7 < width < 2.0, (angle, shift, simplify, width)


def test_dashes_of_a_one_pixel_line_all_stay():
    for angle in (0, 20, 45, 70, 90):
        a, half = math.radians(angle), 38
        img, drawn = thin_line_image(90.3 - half * math.cos(a), 50.3 - half * math.sin(a), 90.3 + half * math.cos(a), 50.3 + half * math.sin(a), dash=(8, 5))
        polys = convert_polygons(img)
        assert len(polys) == drawn, (angle, drawn, len(polys))
        assert min(polygon_area(p) for p in polys) > 3.5, (angle, [round(polygon_area(p), 1) for p in polys])  # drawn 8 px long, 1 px wide


def test_a_faint_thin_line_is_not_cut_where_its_peak_dips():
    # The blurred peak of a 1 px line wavers around the contour level with the pixel phase (here 0.3 .. 0.55 against 0.4).
    # The preview shows such a line as a pale trail; the saved file must not break it into dots.
    img, _ = thin_line_image(20, 80, 150, 20)
    cov = (255 - img[..., 0].astype(np.float32)) / (255 - 40)  # 0..1, the line colour is (40, 170, 70)
    cov /= cov.max()
    wave = 0.95 + 0.2 * np.sin(np.arange(cov.shape[1])[None, :] / 5.0)
    field = ndi.gaussian_filter(cov * wave, 0.8)
    assert field.max() > 0.5 and field[cov > 0.3].min() < 0.36  # the test line really dips under the level
    d, _ = core.trace(field, 0.4, 0.5, smooth=False)
    assert len(svg_polygons(f'<path d="{d}"/>')) == 1


def test_big_shapes_keep_their_size():
    k, w, h = 8, 140, 100
    big = Image.new("RGB", (w * k, h * k), "white")
    d = ImageDraw.Draw(big)
    d.rectangle((round(20.3 * k), round(15.6 * k), round(80.3 * k) - 1, round(45.6 * k) - 1), fill=(40, 170, 70))  # 60 x 30
    d.ellipse((round(95.2 * k), round(55.4 * k), round(125.2 * k) - 1, round(85.4 * k) - 1), fill=(40, 170, 70))  # d = 30
    polys = sorted((polygon_area(p) for p in convert_polygons(np.asarray(big.resize((w, h), Image.BOX)))), reverse=True)
    assert len(polys) == 2, polys
    assert abs(polys[0] / 1800 - 1) < 0.05 and abs(polys[1] / (math.pi * 15**2) - 1) < 0.07, polys


def test_sub_pixel_grid_is_only_used_where_it_fits_in_memory():
    assert core._upsample_factor((500, 500)) == 3
    assert core._upsample_factor((1500, 1500)) == 2
    assert core._upsample_factor((5000, 5000)) == 1


def covered_scene(zoom: float = 1.0) -> tuple[np.ndarray, np.ndarray, dict]:
    """Blue lines, soft like a screenshot, and the same picture with grey lettering laid over them.

    A rounded corner with a line going down, and a slot of two lines 5 px apart hanging from the top line.
    The lettering is as opaque as paint and 2.6 px wide, like a watermark: a stem along the corner line that
    hides it for 14 px, a stem along the left line of the slot, and a ring that crosses both lines of the slot."""
    k = 4
    w, h = round(220 * zoom), round(150 * zoom)
    z = zoom * k
    colour, lw = (30, 50, 170), round(1.8 * z)
    big = Image.new("RGB", (w * k, h * k), "white")
    d = ImageDraw.Draw(big)
    d.arc((30 * z, 20 * z, 42 * z, 32 * z), 180, 270, fill=colour, width=lw)
    d.line((36 * z, 20 * z, 200 * z, 20 * z), fill=colour, width=lw)
    d.line((30 * z, 26 * z, 30 * z, 140 * z), fill=colour, width=lw)
    for x in (110, 115):
        d.line((x * z, 20 * z, x * z, 88 * z), fill=colour, width=lw)
    d.arc((110 * z, 86 * z, 115 * z, 94 * z), 0, 180, fill=colour, width=lw)
    clean = big.resize((w, h), Image.BOX).filter(ImageFilter.GaussianBlur(0.8 * zoom))
    mark = Image.new("L", (w * k, h * k), 0)
    m = ImageDraw.Draw(mark)
    m.rectangle((28.7 * z, 52 * z, 31.3 * z, 66 * z), fill=255)
    m.rectangle((108.7 * z, 54 * z, 111.3 * z, 66 * z), fill=255)
    m.ellipse((103.5 * z, 54 * z, 121.5 * z, 72 * z), outline=255, width=round(2.6 * z))
    a = np.asarray(mark.resize((w, h), Image.BOX).filter(ImageFilter.GaussianBlur(0.5 * zoom)), dtype=np.float32)[..., None] / 255.0
    covered = np.asarray(clean, dtype=np.float32) * (1 - a) + 216 * a
    return np.asarray(clean), np.clip(covered.round(), 0, 255).astype(np.uint8), {"lines": (30, 110, 115), "hidden": (53, 71)}


def test_lines_hidden_by_lettering_are_joined_again():
    # Where a letter lies right on a line nothing of the line is left under it. The line is cut, and the saved file must
    # not keep the cut: the two ends are joined, also next to a corner and between two lines 5 px apart.
    pieces = lambda m: ndi.label(m, structure=np.ones((3, 3)))[1]  # noqa: E731
    for zoom in (1.0, 2.0):
        clean, covered, info = covered_scene(zoom)
        opts = core.Options(mode="color", colors=3, transparent=True)
        rc, rv = core.process(clean, opts), core.process(covered, opts)
        assert len(rc.layers) == len(rv.layers) == 1, (zoom, [layer.color for layer in rv.layers])
        ac, av = painted(rc) > 0.5, painted(rv) > 0.5
        assert pieces(av) == pieces(ac), (zoom, pieces(av), pieces(ac))  # the same pieces as without the lettering
        rows = slice(round(info["hidden"][0] * zoom) - 2, round(info["hidden"][1] * zoom) + 2)
        for x in info["lines"]:  # in every row of the stretch the lettering covers, the line is about as thick as it is elsewhere
            cols = slice(round((x - 2.2) * zoom), round((x + 2.2) * zoom) + 1)
            free, width = ac[rows, cols].sum(axis=1), av[rows, cols].sum(axis=1)
            assert (width >= 0.6 * free).all() and (width <= free + 2 * zoom).all(), (zoom, x, free, width)
        mid = round(112.5 * zoom)  # the two lines of the slot are not joined to each other
        assert not av[rows, mid].any(), zoom


def test_end_of_a_thin_line_has_a_direction_although_its_centre_zigzags():
    # In a stretch two pixels wide the centre line takes one column or the other. The end still points along the line.
    skel = np.zeros((50, 9), dtype=bool)
    skel[20:38, 4] = True
    skel[39, 3] = skel[38, 4] = True  # the second pixel from the end steps aside
    skel[40, 4] = True  # the end
    read = core._tip_direction(skel, np.array([40, 4]))
    assert read is not None and read[1] >= 4.0, read
    assert abs(read[0][0]) > 0.95 and abs(read[0][1]) < 0.3, read[0]  # along the line, not across it


def test_dashes_under_lettering_are_not_joined():
    # A dash cut off by a letter is not a line with a break: the gaps of a dashed line are real.
    k, w, h = 4, 200, 60
    big = Image.new("RGB", (w * k, h * k), "white")
    d = ImageDraw.Draw(big)
    for x0 in range(10, 190, 13):
        d.line((x0 * k, 30 * k, (x0 + 8) * k, 30 * k), fill=(30, 50, 170), width=round(1.8 * k))
    img = np.asarray(big.resize((w, h), Image.BOX).filter(ImageFilter.GaussianBlur(0.8)))
    covered = img.copy()
    covered[24:37, 96:99] = 216  # a stem across the line, over two of the gaps
    opts = core.Options(mode="color", colors=1, transparent=True)
    before, after = core.process(img, opts), core.process(covered, opts)
    pieces = lambda r: ndi.label(painted(r) > 0.5, structure=np.ones((3, 3)))[1]  # noqa: E731
    assert pieces(after) == pieces(before), (pieces(before), pieces(after))


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
