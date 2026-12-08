"""Image to SVG pipeline. No GUI code here, so it can be tested and scripted.

Steps: load -> clean (erase boxes + watermark colours) -> ink mask / colour layers
-> despeckle -> trace contours -> SVG paths.
"""

from __future__ import annotations

import warnings
from dataclasses import dataclass, field, replace

import numpy as np
from PIL import Image, ImageOps
from scipy import ndimage as ndi
from skimage import filters, measure

Box = tuple[int, int, int, int]  # x0, y0, x1, y1 in image pixels
RGB = tuple[int, int, int]


@dataclass
class Options:
    mode: str = "color"  # "color" (true line colours) or "line" (one colour)
    threshold: int | None = None  # line mode: ink if gray < threshold; None = Otsu
    invert: bool = False  # line mode: light lines on a dark background
    colors: int = 6  # color mode: palette size
    ink_distance: int = 30  # color mode: a pixel is a line candidate if its colour is this far from the background
    edge: float = 0.4  # color mode: keep a pixel if it is at least this much "line" (lower = thicker lines)
    transparent: bool = False  # color mode: no background rect in the SVG
    ink_color: str = "#000000"  # line mode: fill colour of the traced lines
    min_area: int | None = None  # drop specks and holes smaller than this many pixels; None = automatic
    simplify: float = 0.5  # polygon tolerance in pixels (0 = keep every point)
    smooth: bool = True  # curve the soft bends, keep sharp corners and straight runs
    bridge: int | None = None  # color mode: join line ends across gaps up to this many pixels (0 = off, None = automatic)
    auto_watermark: bool = True  # color mode: drop pale neutral-grey marks (typical watermark)
    erase_boxes: list[Box] = field(default_factory=list)  # regions treated as background
    key_colors: list[RGB] = field(default_factory=list)  # watermark colours to drop
    key_tolerance: int = 40  # RGB distance that still counts as a watermark colour
    key_grow: int = 1  # also drop this many pixels around matched colours (soft edges)


@dataclass
class Layer:
    color: str  # fill hex
    mask: np.ndarray  # bool, pixels that belong to the layer
    field: np.ndarray  # float32 coverage 0..1 inside the bbox, traced at `level` for sub-pixel edges
    ox: int  # bbox origin of `field` in the image
    oy: int
    level: float  # contour level


@dataclass
class Result:
    size: tuple[int, int]  # width, height
    bg: str  # background colour as hex
    layers: list[Layer]  # back to front
    removed: np.ndarray  # bool mask of pixels dropped as watermark
    draw_bg: bool  # emit a background rect in the SVG
    seam: float  # stroke width added to colour layers to hide seams
    out_size: tuple[int, int] | None = None  # width/height written to the SVG (original image size)


def hex_to_rgb(value: str) -> RGB:
    value = value.lstrip("#")
    if len(value) == 3:
        value = "".join(ch * 2 for ch in value)
    return (int(value[0:2], 16), int(value[2:4], 16), int(value[4:6], 16))


def rgb_to_hex(color) -> str:
    return "#%02x%02x%02x" % tuple(int(round(v)) for v in color)


def load_image(path: str, max_side: int = 4096) -> np.ndarray:
    return load_image_ex(path, max_side)[0]


def load_image_ex(path: str, max_side: int = 4096) -> tuple[np.ndarray, tuple[int, int]]:
    """Load any image as (RGB uint8 array, original size). Transparency becomes white, EXIF rotation is applied."""
    im = ImageOps.exif_transpose(Image.open(path))
    if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
        im = im.convert("RGBA")
        im = Image.alpha_composite(Image.new("RGBA", im.size, (255, 255, 255, 255)), im)
    im = im.convert("RGB")
    orig = im.size
    if max(im.size) > max_side:
        k = max_side / max(im.size)
        im = im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS)
    return np.asarray(im, dtype=np.uint8), orig


def estimate_background(rgb: np.ndarray) -> RGB:
    """Most common colour, so it works for white, cream and dark backgrounds."""
    flat = rgb.reshape(-1, 3)
    q = flat >> 4
    keys = (q[:, 0].astype(np.int32) << 8) | (q[:, 1].astype(np.int32) << 4) | q[:, 2]
    top = np.bincount(keys).argmax()
    return tuple(int(v) for v in flat[keys == top].mean(axis=0))  # type: ignore[return-value]


def clean(rgb: np.ndarray, opts: Options, bg: RGB) -> tuple[np.ndarray, np.ndarray]:
    """Paint watermark pixels with the background colour. Returns (image, removed mask)."""
    h, w = rgb.shape[:2]
    removed = np.zeros((h, w), dtype=bool)
    for x0, y0, x1, y1 in opts.erase_boxes:
        x0, x1 = sorted((x0, x1))
        y0, y1 = sorted((y0, y1))
        removed[max(y0, 0):min(y1, h), max(x0, 0):min(x1, w)] = True
    if opts.key_colors:
        key = np.zeros((h, w), dtype=bool)
        f = rgb.astype(np.int32)
        for c in opts.key_colors:
            dist2 = ((f - np.array(c, dtype=np.int32)) ** 2).sum(axis=2)
            key |= dist2 <= opts.key_tolerance**2
        if opts.key_grow > 0:
            key = ndi.binary_dilation(key, iterations=opts.key_grow)
        removed |= key
    out = rgb.copy()
    out[removed] = bg
    return out, removed


def despeckle(mask: np.ndarray, min_area: int) -> np.ndarray:
    """Remove ink blobs and fill holes smaller than min_area pixels."""
    if min_area <= 0 or not mask.any():
        return mask
    lab, _ = ndi.label(mask, structure=np.ones((3, 3), dtype=int))
    keep = np.bincount(lab.ravel()) >= min_area
    keep[0] = False
    mask = keep[lab]
    holes, _ = ndi.label(~mask)
    small = np.bincount(holes.ravel()) < min_area
    small[0] = False
    return mask | small[holes]


def _make_layer(color: str, mask: np.ndarray, coverage: np.ndarray | None, level: float, keep_iter: int = 2) -> Layer | None:
    """Crop to the bbox and build the smooth coverage field used for sub-pixel contours."""
    if not mask.any():
        return None
    ys, xs = np.where(mask)
    pad = 3
    y0, y1 = max(ys.min() - pad, 0), min(ys.max() + pad + 1, mask.shape[0])
    x0, x1 = max(xs.min() - pad, 0), min(xs.max() + pad + 1, mask.shape[1])
    m = mask[y0:y1, x0:x1]
    keep = ndi.binary_dilation(m, iterations=keep_iter)  # blobs that survived despeckle, plus their soft edge
    cov = m.astype(np.float32) if coverage is None else coverage[y0:y1, x0:x1].astype(np.float32)
    field = ndi.gaussian_filter(cov, 0.8 if coverage is not None else 0.7) * keep
    return Layer(color, mask, field.astype(np.float32), int(x0), int(y0), level)


def _line_layers(rgb: np.ndarray, opts: Options, removed: np.ndarray) -> list[Layer]:
    gray = (rgb[..., 0] * 0.299 + rgb[..., 1] * 0.587 + rgb[..., 2] * 0.114).astype(np.uint8)
    thr = opts.threshold
    if thr is None:  # Otsu returns the lower class edge, so ink is "<= thr" here
        sample = gray[~removed]
        thr = int(filters.threshold_otsu(sample)) if sample.size and sample.min() != sample.max() else 128
        thr += 1
    ink = (gray > thr - 1) if opts.invert else (gray < thr)
    ink &= ~removed
    layer = _make_layer(opts.ink_color, despeckle(ink, opts.min_area), None, 0.5)
    return [layer] if layer else []


def _is_pale_grey(color: tuple[float, float, float]) -> bool:
    r, g, b = color
    return max(color) - min(color) < 26 and 0.299 * r + 0.587 * g + 0.114 * b > 185


def _merge_close(centers: np.ndarray, limit: float) -> np.ndarray:
    """Group cluster centres closer than `limit`; returns a group id per centre."""
    parent = list(range(len(centers)))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i in range(len(centers)):
        for j in range(i + 1, len(centers)):
            if np.linalg.norm(centers[i] - centers[j]) < limit:
                parent[find(j)] = find(i)
    roots = {r: n for n, r in enumerate(sorted({find(i) for i in range(len(centers))}))}
    return np.array([roots[find(i)] for i in range(len(centers))])


def _bridge_gaps(mask: np.ndarray, gap: int) -> np.ndarray:
    """Pixels that join two long lines whose ends face each other across a small gap.

    Both ends must belong to long runs (>= 4 x gap), so dashed lines stay dashed. Returns a bool mask.
    """
    from scipy.spatial import cKDTree
    from skimage.draw import line as draw_line
    from skimage.morphology import skeletonize

    out = np.zeros_like(mask)
    skel = skeletonize(mask)
    lab, n = ndi.label(skel, structure=np.ones((3, 3), dtype=int))
    if n < 2:
        return out
    size = np.bincount(lab.ravel())
    nbrs = ndi.convolve(skel.astype(np.uint8), np.ones((3, 3), dtype=np.uint8), mode="constant") - 1
    ends = np.argwhere(skel & (nbrs == 1))
    ends = ends[size[lab[ends[:, 0], ends[:, 1]]] >= 4 * gap]
    if len(ends) < 2:
        return out
    pts = np.argwhere(skel)
    tree = cKDTree(pts)
    etree = cKDTree(ends)
    radius = ndi.distance_transform_edt(mask)
    thick = max(1, int(round(float(np.median(radius[skel])))))

    def outward(e):
        near = pts[tree.query_ball_point(e, 7)]
        near = near[lab[near[:, 0], near[:, 1]] == lab[e[0], e[1]]]
        v = e - near.mean(axis=0)
        n_ = np.linalg.norm(v)
        return v / n_ if n_ > 1e-6 else v

    for i, e in enumerate(ends):
        te = outward(e)
        best, best_d = None, gap + 1.0
        for j in etree.query_ball_point(e, gap):
            f = ends[j]
            d = float(np.linalg.norm(f - e))
            if d < 1.5 or d >= best_d:
                continue
            v = (f - e) / d
            a1, a2 = float(v @ te), float((-v) @ outward(f))
            if a1 > 0.6 and a2 > 0.6 and a1 + a2 > 1.55:  # both ends face each other, not a corner
                best, best_d = f, d
        if best is not None:
            rr, cc = draw_line(int(e[0]), int(e[1]), int(best[0]), int(best[1]))
            out[rr, cc] = True
    if out.any():
        out = ndi.binary_dilation(out, structure=np.ones((3, 3), dtype=bool), iterations=thick)
    return out


def _color_layers(rgb: np.ndarray, opts: Options, bg: RGB, removed: np.ndarray) -> list[Layer]:
    """Coloured lines that keep the original hue, position and thickness.

    1. dist = colour distance from the background. Pale neutral-grey pixels (watermark) are dropped first.
       A pixel is ink if dist > ink_distance, or if it is fainter but touches such a pixel (hysteresis),
       so a faint stretch of a line does not leave a gap.
    2. Core pixels (local maximum of dist) carry the line colour, edge pixels are blends with the background.
    3. Core pixels are grouped by hue (direction away from the background), so one line stays one colour
       even where the source is blurry; groups with a similar hue are merged. A group's colour is the median
       of its strongest pixels.
    4. Every ink pixel takes the group of its nearest core pixel. Its coverage is dist / dist of that core
       pixel. The outline is traced where coverage crosses `edge`, in the middle of the soft edge.
    """
    from scipy.cluster.vq import kmeans2

    bgv = np.array(bg, dtype=np.int32)
    dist = np.sqrt(((rgb.astype(np.int32) - bgv) ** 2).sum(axis=2))
    sat = rgb.max(axis=2).astype(np.int32) - rgb.min(axis=2)
    lum = rgb[..., 0] * 0.299 + rgb[..., 1] * 0.587 + rgb[..., 2] * 0.114
    skip = removed | ((sat < 26) & (lum > 185) if opts.auto_watermark else False)
    usable = np.where(skip, 0.0, dist)
    cand = filters.apply_hysteresis_threshold(usable, max(8.0, opts.ink_distance * 0.35), float(opts.ink_distance))
    if not cand.any():
        return []
    core_px = cand & (dist >= 0.85 * ndi.maximum_filter(np.where(cand, dist, 0), size=5))
    vec = rgb[core_px].astype(np.float64) - bgv
    mag = np.linalg.norm(vec, axis=1)
    unit = vec / np.maximum(mag, 1e-6)[:, None] * 100  # direction of the colour away from the background
    k = max(1, min(opts.colors, len(unit)))
    rng = np.random.default_rng(1)
    sample = unit[rng.choice(len(unit), size=min(len(unit), 20000), replace=False)]
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")  # empty clusters are fine, they just yield no layer
        centers, _ = kmeans2(sample, k, minit="++", seed=1, missing="warn")
    label = np.empty(len(unit), dtype=np.int32)
    for s0 in range(0, len(unit), 200000):
        chunk = unit[s0:s0 + 200000]
        label[s0:s0 + 200000] = ((chunk[:, None, :] - centers[None, :, :]) ** 2).sum(axis=2).argmin(axis=1)
    label = _merge_close(centers, 22.0)[label]
    core_label = np.full(dist.shape, -1, dtype=np.int32)
    core_label[core_px] = label
    near = ndi.distance_transform_edt(~core_px, return_distances=False, return_indices=True)
    full = core_label[near[0], near[1]]
    # coverage relative to the nearest core pixel, so a faint stretch of a line is not lost next to a strong one
    cov_all = np.where(cand, np.clip(dist / np.maximum(dist[near[0], near[1]], 1.0), 0, 1), 0)
    ink = despeckle(cand & (cov_all >= opts.edge), opts.min_area)  # noise is judged on the whole line, not per colour
    px = rgb[core_px].astype(np.float64)
    gap = opts.bridge if opts.bridge is not None else max(6, round(max(rgb.shape[:2]) / 80))
    layers: list[Layer] = []
    for i in range(int(label.max()) + 1):
        sel = label == i
        if not sel.any():
            continue
        strong = sel & (mag >= np.percentile(mag[sel], 60))
        colour = np.median(px[strong], axis=0)
        if opts.auto_watermark and _is_pale_grey(tuple(colour)):  # type: ignore[arg-type]
            continue
        own = ink & (full == i)
        if gap > 0:
            bridge = _bridge_gaps(own, gap)
            if bridge.any():
                cov_all[bridge] = 1.0
                own = own | bridge
                ink = ink | bridge
        mask = ndi.binary_dilation(own) & ink  # 1 px overlap with neighbouring colours: no seam
        layer = _make_layer(rgb_to_hex(colour), mask, cov_all, opts.edge, keep_iter=1)
        if layer:
            layers.append(layer)
    layers.sort(key=lambda layer: -int(layer.mask.sum()))
    return layers


def auto_min_area(rgb: np.ndarray) -> int:
    """Speck size that scales with the image: keeps dashes and dots, drops noise."""
    h, w = rgb.shape[:2]
    return max(3, round(h * w / 150000))


def process(rgb: np.ndarray, opts: Options, bg: RGB | None = None, out_size: tuple[int, int] | None = None) -> Result:
    bg = bg or estimate_background(rgb)
    if opts.min_area is None:
        opts = replace(opts, min_area=auto_min_area(rgb))
    cleaned, removed = clean(rgb, opts, bg)
    h, w = rgb.shape[:2]
    if opts.mode == "color":
        layers = _color_layers(cleaned, opts, bg, removed)
        return Result((w, h), rgb_to_hex(bg), layers, removed, draw_bg=not opts.transparent, seam=0.0, out_size=out_size)
    layers = _line_layers(cleaned, opts, removed)
    return Result((w, h), rgb_to_hex(bg), layers, removed, draw_bg=False, seam=0.0, out_size=out_size)


def preview_image(result: Result) -> Image.Image:
    """Raster preview of what the SVG will contain (soft edges from the same coverage field)."""
    w, h = result.size
    if result.draw_bg:
        base: RGB = hex_to_rgb(result.bg)
    else:
        ink = hex_to_rgb(result.layers[0].color) if result.layers else (0, 0, 0)
        base = (34, 34, 34) if sum(ink) > 384 else (255, 255, 255)
    canvas = np.empty((h, w, 3), dtype=np.float32)
    canvas[:] = base
    for layer in result.layers:
        fh, fw = layer.field.shape
        alpha = np.clip((layer.field - layer.level) * 4 + 0.5, 0, 1)[..., None]
        view = canvas[layer.oy:layer.oy + fh, layer.ox:layer.ox + fw]
        view[:] = view * (1 - alpha) + np.array(hex_to_rgb(layer.color), dtype=np.float32) * alpha
    return Image.fromarray(canvas.round().astype(np.uint8))


def _num(v: float) -> str:
    s = f"{v:.2f}".rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s


CORNER_DEG = 50.0  # a turn sharper than this stays a corner
HANDLE = 6.0  # max pixels a bend is rounded over, so long straight runs stay straight


def _closed_path(pts: np.ndarray, smooth: bool) -> str:
    n = len(pts)
    if not smooth:
        return f"M{_num(pts[0][0])} {_num(pts[0][1])}L" + " ".join(f"{_num(x)} {_num(y)}" for x, y in pts[1:]) + "Z"
    prev, nxt = np.roll(pts, 1, axis=0), np.roll(pts, -1, axis=0)
    v1, v2 = pts - prev, nxt - pts
    l1, l2 = np.linalg.norm(v1, axis=1), np.linalg.norm(v2, axis=1)
    cos = (v1 * v2).sum(axis=1) / np.maximum(l1 * l2, 1e-9)
    turn = np.degrees(np.arccos(np.clip(cos, -1, 1)))
    corner = turn > CORNER_DEG
    a = pts + (prev - pts) * np.minimum(0.5, HANDLE / np.maximum(l1, 1e-9))[:, None]
    b = pts + (nxt - pts) * np.minimum(0.5, HANDLE / np.maximum(l2, 1e-9))[:, None]
    a[corner] = pts[corner]
    b[corner] = pts[corner]

    def pt(p):
        return f"{_num(p[0])} {_num(p[1])}"

    d = f"M{pt(a[0])}"
    cur = a[0]
    for i in range(n):
        if i > 0 and not np.allclose(cur, a[i], atol=0.005):
            d += f"L{pt(a[i])}"  # straight run up to where this bend starts
        if corner[i]:
            cur = pts[i]  # a == b == the corner itself
        else:
            d += f"Q{pt(pts[i])} {pt(b[i])}"
            cur = b[i]
    return d + "Z"


def _relax(contour: np.ndarray, window: int = 5) -> np.ndarray:
    """Moving average along a closed contour: removes 1 px wobble from blurry sources."""
    pts = contour[:-1]
    k = window // 2
    acc = sum(np.roll(pts, i, axis=0) for i in range(-k, k + 1)) / (2 * k + 1)
    return np.vstack([acc, acc[:1]])


def trace(field: np.ndarray, level: float = 0.5, simplify: float = 0.5, smooth: bool = True, ox: int = 0, oy: int = 0) -> tuple[str, int]:
    """Trace a coverage field (or bool mask) into one SVG path (fill-rule evenodd). Returns (d, node count)."""
    parts: list[str] = []
    nodes = 0
    padded = np.pad(field.astype(np.float32), 1)
    for contour in measure.find_contours(padded, level):
        if smooth and len(contour) > 12 and np.allclose(contour[0], contour[-1]):
            contour = _relax(contour)
        if simplify > 0:
            contour = measure.approximate_polygon(contour, simplify)
        if len(contour) > 1 and np.allclose(contour[0], contour[-1]):
            contour = contour[:-1]
        if len(contour) < 3:
            continue
        # find_contours gives (row, col) of pixel centres in the padded array; SVG pixel centre is +0.5.
        pts = contour[:, ::-1] - 1 + 0.5 + np.array([ox, oy])
        nodes += len(pts)
        parts.append(_closed_path(pts, smooth))
    return "".join(parts), nodes


def build_svg(result: Result, opts: Options) -> tuple[str, dict]:
    w, h = result.size
    ow, oh = result.out_size or result.size
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{ow}" height="{oh}" viewBox="0 0 {w} {h}">']
    if result.draw_bg:
        out.append(f'<rect id="background" width="{w}" height="{h}" fill="{result.bg}"/>')
    total_nodes = 0
    for i, layer in enumerate(result.layers, 1):
        d, nodes = trace(layer.field, layer.level, opts.simplify, opts.smooth, layer.ox, layer.oy)
        if not d:
            continue
        total_nodes += nodes
        out.append(f'<path id="layer-{i}" fill="{layer.color}" fill-rule="evenodd" d="{d}"/>')
    out.append("</svg>")
    svg = "\n".join(out) + "\n"
    return svg, {"layers": len(result.layers), "nodes": total_nodes, "bytes": len(svg.encode())}


def convert(path: str, opts: Options) -> tuple[str, dict]:
    rgb, orig = load_image_ex(path)
    return build_svg(process(rgb, opts, out_size=orig), opts)
