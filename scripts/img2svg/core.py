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


def key_mask(rgb: np.ndarray, opts: Options) -> np.ndarray:
    """Pixels that match a picked watermark colour (plus a soft edge)."""
    key = np.zeros(rgb.shape[:2], dtype=bool)
    if opts.key_colors:
        f = rgb.astype(np.int32)
        for c in opts.key_colors:
            dist2 = ((f - np.array(c, dtype=np.int32)) ** 2).sum(axis=2)
            key |= dist2 <= opts.key_tolerance**2
        if opts.key_grow > 0:
            key = ndi.binary_dilation(key, iterations=opts.key_grow)
    return key


def clean(rgb: np.ndarray, opts: Options, bg: RGB) -> tuple[np.ndarray, np.ndarray]:
    """Paint watermark pixels with the background colour. Returns (image, removed mask)."""
    h, w = rgb.shape[:2]
    removed = key_mask(rgb, opts)
    for x0, y0, x1, y1 in opts.erase_boxes:
        x0, x1 = sorted((x0, x1))
        y0, y1 = sorted((y0, y1))
        removed[max(y0, 0):min(y1, h), max(x0, 0):min(x1, w)] = True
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


WM_CHROMA = 8  # pale and within this of neutral grey = watermark. A line seen through the watermark keeps more tint.
WM_LUM = 185
WM_LOOSE = 26  # away from a watermark: pale pixels this close to grey are dropped
WM_DARK = 24  # a watermark stroke is at least this far from the background colour (a faint fringe of a line is not)
WM_SPECK = 10  # px2: a smaller mark is where two faint lines cross, not a letter


def _stroke_marks(mask: np.ndarray, width: int = 3, grey_ink: np.ndarray | None = None) -> np.ndarray:
    """Keep the strokes of a watermark that are `width` px wide or more (the soft fringe of a line is 1 px).

    With `grey_ink` the pixels that touch dark grey ink are left out too, and so are specks where faint lines cross:
    this is for the thin strokes of lettering, which the fringe of a dark line could pass for."""
    if not mask.any():
        return mask
    if grey_ink is not None and grey_ink.any():
        mask = mask & ~ndi.binary_dilation(grey_ink, structure=np.ones((3, 3), dtype=bool))
    mask = ndi.binary_opening(mask, structure=np.ones((width, width), dtype=bool))
    if grey_ink is None or not mask.any():
        return mask
    lab, n = ndi.label(mask, structure=np.ones((3, 3), dtype=int))
    return (np.bincount(lab.ravel(), minlength=n + 1) >= WM_SPECK)[lab] & (lab > 0)


def _thin_marks(mask: np.ndarray) -> np.ndarray:
    """Keep the strokes of a watermark; drop big flat areas (a grey margin or panel does not veil a line)."""
    if not mask.any():
        return mask
    lab, n = ndi.label(mask, structure=np.ones((3, 3), dtype=int))
    edt = ndi.distance_transform_edt(mask)
    widest = np.zeros(n + 1)
    widest[1:] = ndi.maximum(edt, lab, index=np.arange(1, n + 1))
    keep = widest <= max(8.0, 0.02 * max(mask.shape))
    keep[0] = False
    return keep[lab]


ONES3 = np.ones((3, 3), dtype=int)


def _heading(pts: np.ndarray, tree, lab: np.ndarray, e: np.ndarray, radius: float) -> np.ndarray:
    """Unit vector pointing out of the end `e` of a skeleton line."""
    near = pts[tree.query_ball_point(e, radius)]
    near = near[lab[near[:, 0], near[:, 1]] == lab[e[0], e[1]]]
    v = e - near.mean(axis=0)
    m = np.linalg.norm(v)
    return v / m if m > 1e-6 else v


def _bridge_pairs(skel: np.ndarray, gap: int, lw: float) -> list[tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]]:
    """Pairs of line ends (end, end, heading, heading) that face each other across a small break (<= `gap` px).

    Both ends must belong to long runs, so dashed lines stay dashed."""
    from scipy.spatial import cKDTree

    if gap <= 0:
        return []
    lab, n = ndi.label(skel, structure=ONES3)
    if n < 1:
        return []
    size = np.bincount(lab.ravel())
    nbrs = ndi.convolve(skel.astype(np.uint8), np.ones((3, 3), dtype=np.uint8), mode="constant") - 1
    ends = np.argwhere(skel & (nbrs == 1))
    ends = ends[size[lab[ends[:, 0], ends[:, 1]]] >= 4 * gap]
    if len(ends) < 2:
        return []
    radius = max(7.0, 2 * lw)
    pts = np.argwhere(skel)
    tree = cKDTree(pts)
    etree = cKDTree(ends)
    heads: dict[int, np.ndarray] = {}

    def heading(k: int) -> np.ndarray:
        if k not in heads:
            heads[k] = _heading(pts, tree, lab, ends[k], radius)
        return heads[k]

    found: dict[tuple[int, int], tuple] = {}
    for i, e in enumerate(ends):
        best, best_d = None, gap + 1.0
        for j in etree.query_ball_point(e, gap):
            f = ends[j]
            d = float(np.linalg.norm(f - e))
            if d < 1.5 or d >= best_d:
                continue
            v = (f - e) / d
            a1, a2 = float(v @ heading(i)), float((-v) @ heading(j))
            if a1 > 0.6 and a2 > 0.6 and a1 + a2 > 1.55:  # the ends face each other, it is not a corner
                best, best_d = j, d
        if best is not None:
            found[tuple(sorted((i, best)))] = (e, ends[best], heading(i), heading(best))
    return list(found.values())


def _face_pairs(line: np.ndarray, reach: np.ndarray, cover: np.ndarray, gap: int, lw: float) -> list[tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]]:
    """Pairs of clean line pieces that end where the watermark begins and face each other across it.

    Returns (centre, centre, heading, heading) of the two cut ends. The two have to be in line, and the stretch
    between them has to lie under the watermark (`cover`). Short pieces (dashes) are never joined."""
    from skimage.draw import line as draw_line

    if not reach.any():
        return []
    lab, n = ndi.label(line, structure=ONES3)
    if n < 1:
        return []
    area = np.bincount(lab.ravel())
    cut, _ = ndi.label(line & ndi.binary_dilation(reach, structure=ONES3), structure=ONES3)
    faces = []
    radius = max(10.0, 4 * lw)
    for k, sl in enumerate(ndi.find_objects(cut), 1):
        if sl is None:
            continue
        px = np.argwhere(cut[sl] == k) + np.array([sl[0].start, sl[1].start])
        c = px.mean(axis=0)
        comp = lab[px[0, 0], px[0, 1]]
        if len(px) > 3 * lw * lw + 6:
            continue  # a line that only runs along the watermark
        y0, x0 = max(int(c[0] - radius), 0), max(int(c[1] - radius), 0)
        win = lab[y0:int(c[0] + radius) + 1, x0:int(c[1] + radius) + 1] == comp
        body = np.argwhere(win) + np.array([y0, x0])
        if len(body) < 8:
            continue
        m = body.mean(axis=0)
        w, v = np.linalg.eigh(np.cov((body - m).T))
        u = v[:, 1]
        if float((c - m) @ u) < 0:
            u = -u
        faces.append([c, u if w[1] >= 4 * max(w[0], 1e-6) else None, comp])  # None: a blob or a corner, no direction
    by_comp: dict[int, list[int]] = {}
    for i, f in enumerate(faces):
        by_comp.setdefault(f[2], []).append(i)
    keep = []
    for comp, ids in by_comp.items():
        cut_both = False
        if len(ids) == 2:
            # a short bar between two cuts: its two ends say where it points, better than its blurry shape does
            a, b = faces[ids[0]], faces[ids[1]]
            chord = a[0] - b[0]
            length = float(np.linalg.norm(chord))
            if length >= 1.2 * lw and area[comp] <= 1.35 * (length + 2) * lw:
                a[1], b[1] = chord / length, -chord / length
                cut_both = True
        # a short piece is a dash unless the watermark cuts it at both ends
        if area[comp] >= 4 * max(gap, 6) * lw or cut_both:
            keep += [i for i in ids if faces[i][1] is not None]
    faces = [faces[i] for i in sorted(keep)]
    found: dict[tuple[int, int], tuple] = {}
    for i in range(len(faces)):
        best, best_d = None, 16 * lw + 1.0
        for j in range(len(faces)):
            if i == j:
                continue
            (ci, ui, comp_i), (cj, uj, comp_j) = faces[i], faces[j]
            if comp_i == comp_j:
                continue  # the same piece of line already joins them
            d = float(np.linalg.norm(cj - ci))
            if d < 1.5 or d >= best_d:
                continue
            v = (cj - ci) / d
            a1, a2 = float(v @ ui), float((-v) @ uj)
            lat = d * max(np.sqrt(max(0.0, 1 - a1 * a1)), np.sqrt(max(0.0, 1 - a2 * a2)))
            if a1 > 0.9 and a2 > 0.9 and lat <= 0.5 + 0.3 * lw + 0.04 * d:
                rr, cc = draw_line(int(round(ci[0])), int(round(ci[1])), int(round(cj[0])), int(round(cj[1])))
                if float(cover[rr, cc].mean()) >= 0.8:
                    best, best_d = j, d
        if best is not None:
            found[tuple(sorted((i, best)))] = (faces[i][0], faces[best][0], faces[i][1], faces[best][1])
    return list(found.values())


def _extrude(cov: np.ndarray, a: np.ndarray, b: np.ndarray, half: float, out: np.ndarray, region: np.ndarray, o: tuple[int, int], clear: np.ndarray, clear_half: float) -> None:
    """Copy the cross-section of the line at `a` and at `b` along the straight line between them.

    `out`, `region` and `clear` are crops of the layer with their top-left corner at `o`. The copy has the width
    and the soft edge of the clean line, and the same sub-pixel position. `region` marks what the copy covers,
    `clear` the wider strip around it where the watermark's blur may have left stray pixels."""
    length = float(np.linalg.norm(b - a))
    if length < 1.0:
        return
    u = (b - a) / length
    n = np.array([-u[1], u[0]])
    s = np.arange(-half, half + 1e-9, 0.5)

    def section(p):
        return ndi.map_coordinates(cov, [p[0] + s * n[0], p[1] + s * n[1]], order=1, mode="constant", cval=0.0)

    pa, pb = section(a), section(b)
    pad = clear_half + 2.0  # work in the box around the segment only, not in the whole crop
    y0, y1 = max(int(np.floor(min(a[0], b[0]) - pad)) - o[0], 0), min(int(np.ceil(max(a[0], b[0]) + pad)) - o[0] + 1, out.shape[0])
    x0, x1 = max(int(np.floor(min(a[1], b[1]) - pad)) - o[1], 0), min(int(np.ceil(max(a[1], b[1]) + pad)) - o[1] + 1, out.shape[1])
    if y1 <= y0 or x1 <= x0:
        return
    yy, xx = np.mgrid[y0:y1, x0:x1]
    rr, cc = yy + o[0] - a[0], xx + o[1] - a[1]
    t = (rr * u[0] + cc * u[1]) / length
    sn = rr * n[0] + cc * n[1]
    along = (t >= 0) & (t <= 1)
    inside = along & (np.abs(sn) <= half)
    val = (1 - t) * np.interp(sn, s, pa) + t * np.interp(sn, s, pb)
    view = out[y0:y1, x0:x1]
    np.maximum(view, np.where(inside, val, 0.0), out=view)
    region[y0:y1, x0:x1] |= inside
    clear[y0:y1, x0:x1] |= along & (np.abs(sn) <= clear_half)


def _fill_veil_holes(own: np.ndarray, zone: np.ndarray) -> np.ndarray:
    """Close holes inside a line where the watermark has eaten its middle, so the centre line stays one path."""
    bgl, n = ndi.label(~own)  # pieces of background; the ones that do not touch the border are holes
    if n < 2:
        return own
    outer = np.unique(np.concatenate((bgl[0], bgl[-1], bgl[:, 0], bgl[:, -1])))
    hole = np.ones(n + 1, dtype=bool)
    hole[outer] = False
    hole[0] = False
    if not hole.any():
        return own
    area = np.bincount(bgl.ravel(), minlength=n + 1)
    inside = np.bincount(bgl.ravel(), weights=zone.ravel().astype(float), minlength=n + 1)
    rim = int((own & ~ndi.binary_erosion(own)).sum())
    r0 = max(1.0, int(own.sum()) / max(rim, 1))  # half the width of a strip: area / perimeter
    fill = hole & (area <= 30 * r0 * r0) & (inside > 0)
    return own | fill[bgl] if fill.any() else own


def _half_width(own: np.ndarray, centre: np.ndarray) -> float:
    """Median distance from centre-line pixels to the nearest background pixel, from a sample of them.

    The same number as the distance transform gives there, without a transform of the whole picture."""
    from scipy.spatial import cKDTree

    pts = np.argwhere(centre)
    if len(pts) > 1500:
        pts = pts[:: len(pts) // 1500]
    rim = np.argwhere(~own & ndi.binary_dilation(own))  # the nearest background pixel always touches the line
    if not len(rim) or not len(pts):
        return 1.0
    return float(np.median(cKDTree(rim).query(pts)[0]))


def _thick_parts(own: np.ndarray, r: float) -> np.ndarray:
    """Pixels deeper than 2r+1 inside the layer: fills and big shapes. Judged on a coarser grid, which is enough."""
    f = max(2, int(r))
    small = own[::f, ::f]
    deep = ndi.distance_transform_edt(small) * f > 2 * r + 1
    if not deep.any():
        return np.zeros_like(own)
    wide = np.repeat(np.repeat(deep, f, axis=0), f, axis=1)[: own.shape[0], : own.shape[1]]
    return own & wide


def _mend(own: np.ndarray, mine: np.ndarray, ink: np.ndarray, cov_all: np.ndarray, zone: np.ndarray, veil: np.ndarray, gap: int, edge: float) -> np.ndarray:
    """Repair one colour layer where a watermark lies on its lines.

    The watermark veils a line: its pixels get paler and wider than the clean stretches, or vanish.
    - Two clean line ends that face each other across the watermark are joined by a straight line that copies
      the clean cross-section of the line (`_face_pairs`). `_bridge_pairs` joins a small break anywhere else.
    - A veiled stretch that has no clean end on both sides is redrawn at the clean width along its visible centre line.
    `mine` marks every pixel that belongs to the layer, also the faint ones that are not in `own`.
    Edits `ink` and `cov_all` in place and returns the new pixels of the layer.
    """
    from scipy.spatial import cKDTree
    from skimage.draw import line as draw_line
    from skimage.morphology import skeletonize

    if not own.any():
        return own
    cov_all[mine & zone & (cov_all < edge)] = 0.0  # the faint fringe of a line is dropped away from a watermark, so it is here too
    own = _fill_veil_holes(own, zone)
    skel = skeletonize(own)
    if not skel.any():
        return own
    bad = ndi.binary_dilation(own) & zone  # the footprint of the layer that the watermark has touched
    far = skel & ~ndi.binary_dilation(bad, iterations=3)
    r = _half_width(own, far if far.any() else skel)
    h = max(0.8, r - 0.25)  # half width of the line in px
    half = h + 3.0
    thick = _thick_parts(own, r)  # fills and big shapes are left as they are
    if thick.any():
        bad &= ~ndi.binary_dilation(thick, iterations=int(2 * r + 3))
    reach = ndi.binary_dilation(bad, iterations=int(np.ceil(half)) + 1)  # centre pixels whose cross-section is not clean
    clean = skel & ~reach
    pairs = _bridge_pairs(clean, gap, 2 * h)
    across = _face_pairs(own & ~reach, reach, reach | veil, gap, 2 * h) if bad.any() or veil.any() else []
    if not pairs and not across and not bad.any():
        return own

    lab, _ = ndi.label(clean, structure=ONES3)
    spts = np.argwhere(clean)
    stree = cKDTree(spts) if len(spts) else None

    def anchor(p: np.ndarray, inward: np.ndarray) -> np.ndarray | None:
        """A clean centre pixel a little behind the end `p`, on the same line, where the cross-section is steady."""
        if stree is None:
            return None
        pi = p.astype(int)
        best, best_d = None, 1e9
        for q in spts[stree.query_ball_point(p, 14 + 2 * half)]:
            v = q - p
            d = float(np.linalg.norm(v))
            if d < 2.5 or d >= best_d or lab[q[0], q[1]] != lab[pi[0], pi[1]]:
                continue
            if float(v @ inward) / d < 0.5:
                continue
            best, best_d = q.astype(float), d
        return best

    segments: list[tuple[np.ndarray, np.ndarray]] = []
    centre = skel & reach  # fallback for stretches that are not rebuilt
    for e, f, te, tf in pairs:
        pa, pb = anchor(e, -te), anchor(f, -tf)
        if pa is not None and pb is not None:
            segments.append((pa, pb))
        else:
            rr, cc = draw_line(int(e[0]), int(e[1]), int(f[0]), int(f[1]))
            centre[rr, cc] = True
    for e, f, te, tf in across:
        segments.append((e - 1.5 * te, f - 1.5 * tf))
    if not segments and not centre.any():
        return own

    pts = [np.argwhere(centre)] + [np.array([p, q]) for p, q in segments]
    pts = np.vstack([p for p in pts if len(p)])
    clear_half = h + max(3.0, h)  # the blur of a thick line reaches further into the watermark
    pad = int(clear_half) + 3
    y0, y1 = max(int(pts[:, 0].min()) - pad, 0), min(int(pts[:, 0].max()) + pad + 1, own.shape[0])
    x0, x1 = max(int(pts[:, 1].min()) - pad, 0), min(int(pts[:, 1].max()) + pad + 1, own.shape[1])
    prof = np.zeros((y1 - y0, x1 - x0))
    region = np.zeros(prof.shape, dtype=bool)
    clear = np.zeros(prof.shape, dtype=bool)
    cov_layer = np.where(ndi.binary_dilation(own, iterations=2), cov_all, 0.0)
    for a, b in segments:
        _extrude(cov_layer, a, b, half, prof, region, (y0, x0), clear, clear_half)
    rest = centre[y0:y1, x0:x1] & ~region & ~clear  # what a rebuilt stretch does not explain
    if rest.any():
        d = ndi.distance_transform_edt(~rest)
        ramp = np.clip(edge + (h - d) * 0.6, 0.0, 1.0)  # crosses `edge` at distance h, like the clean lines do
        ramp[d > h + 1.5] = 0.0
        np.maximum(prof, ramp, out=prof)
    old = own[y0:y1, x0:x1]
    cov_s, ink_s = cov_all[y0:y1, x0:x1], ink[y0:y1, x0:x1]
    gone = mine[y0:y1, x0:x1] & zone[y0:y1, x0:x1] & (region | clear)  # veiled pixels under a rebuilt stretch
    cov_s[gone] = 0.0
    ink_s[gone] = False
    np.maximum(cov_s, prof, out=cov_s)
    new = prof >= edge
    ink_s |= new
    out = own.copy()
    out[y0:y1, x0:x1] = (old & ~gone) | new
    return out


def _walk(skel: np.ndarray, start: tuple[int, int], limit: float, stop=None) -> dict[tuple[int, int], float]:
    """Centre-line pixels within `limit` px of `start`, following the line, with their distance along it."""
    from collections import deque

    h, w = skel.shape
    dist = {start: 0.0}
    queue = deque([start])
    while queue:
        p = queue.popleft()
        if (stop is not None and stop(p)) or dist[p] >= limit:
            continue
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                q = (p[0] + dy, p[1] + dx)
                if (dy or dx) and q not in dist and 0 <= q[0] < h and 0 <= q[1] < w and skel[q]:
                    dist[q] = dist[p] + (1.414 if dy and dx else 1.0)
                    queue.append(q)
    return dist


def _tip_direction(skel: np.ndarray, tip: np.ndarray, reach: float = 12.0) -> tuple[np.ndarray, float] | None:
    """Direction out of the tip of a centre line, and how many pixels of straight line it was read from.

    Only the straight stretch behind the tip counts: a corner a few pixels back says nothing about where the
    line goes at the tip."""
    dist = _walk(skel, (int(tip[0]), int(tip[1])), reach)
    order = sorted(dist, key=dist.get)
    pts = np.array(order, dtype=float)
    d = np.array([dist[p] for p in order])
    best = None
    for length in np.arange(3.0, reach + 0.01, 1.0):
        part = pts[d <= length]
        if len(part) < 3:
            continue
        m = part.mean(axis=0)
        axis = np.linalg.eigh(np.cov((part - m).T))[1][:, 1]
        if np.abs((part - m) @ np.array([-axis[1], axis[0]])).max() > 0.6 + 0.04 * length:  # a thin line's centre jumps half a pixel
            break
        if float((pts[0] - m) @ axis) < 0:
            axis = -axis
        best = (axis, float(np.ptp((part - m) @ axis)))
    return best


def _bridge_hidden(own: np.ndarray, ink: np.ndarray, cov_all: np.ndarray, lettering: np.ndarray, gap: int, edge: float) -> np.ndarray:
    """Join the two ends of a line that a watermark letter has covered.

    The letter is as opaque as paint, so under it nothing of the line is left. The line stops at one side of the
    letter and starts again on the other. Two ends that stop at the lettering, point at each other and lie in line
    are joined by a copy of the clean line between them. Edits `ink` and `cov_all` in place, returns the new layer."""
    from scipy.spatial import cKDTree
    from skimage.draw import line as draw_line
    from skimage.morphology import skeletonize

    skel = skeletonize(own)
    h = max(0.8, _half_width(own, skel) - 0.25)  # half width of the line in px
    near = ndi.binary_dilation(lettering, iterations=int(np.ceil(3 + h)))  # the centre line stops short of the end of a thick line
    nbrs = ndi.convolve(skel.astype(np.uint8), np.ones((3, 3), dtype=np.uint8), mode="constant")  # counts the pixel itself
    ends = np.argwhere(skel & (nbrs == 2) & near)
    if len(ends) < 2:
        return own
    half, lw = h + 3.0, 2 * h
    under = ndi.binary_dilation(lettering, iterations=2)  # the letter and its blur
    lab, _ = ndi.label(skel, structure=ONES3)
    size = np.bincount(lab.ravel())
    free = np.bincount(lab[skel & (nbrs == 2) & ~near], minlength=size.size) > 0  # a piece with a loose end of its own
    clean = ndi.binary_dilation(lettering, iterations=int(np.ceil(half)))  # the cross-section is clean outside of this
    faces = []  # [end, heading, straight length behind the end, clean centre pixel, piece]
    for e in ends:
        read = _tip_direction(skel, e)
        if read is None or read[1] < 4.0:
            continue
        behind = _walk(skel, (int(e[0]), int(e[1])), 40.0, stop=lambda p: not clean[p])
        anchor = min((p for p in behind if not clean[p]), key=behind.get, default=None)
        if anchor is not None:
            faces.append([e.astype(float), read[0], read[1], np.array(anchor, dtype=float), int(lab[e[0], e[1]])])
    far = max(16 * lw, 4 * gap) + 1.0
    long_piece = 4 * max(gap, 6)
    cost: dict[tuple[int, int], float] = {}
    if len(faces) < 2:
        return own
    for i, j in sorted(cKDTree([f[0] for f in faces]).query_pairs(far)):
        (ci, ui, li, ai, pi), (cj, uj, lj, aj, pj) = faces[i], faces[j]
        d = float(np.linalg.norm(cj - ci))
        if d < 1.5:
            continue
        if size[pi] < long_piece and size[pj] < long_piece and free[pi] and free[pj]:
            continue  # two short pieces that end in the open are dashes, the gap between them is real
        v = (cj - ci) / d
        a1, a2 = float(v @ ui), float((-v) @ uj)
        if a1 < 0.9 or a2 < 0.9:
            continue
        off = d * max(np.sqrt(max(0.0, 1 - a1 * a1)), np.sqrt(max(0.0, 1 - a2 * a2)))  # how far the two lines are apart
        if off > 1.5 + 0.3 * lw + 0.02 * d + 0.25 * d / max(li, lj, 4.0):
            continue
        rr, cc = draw_line(int(round(ci[0])), int(round(ci[1])), int(round(cj[0])), int(round(cj[1])))
        if float(near[rr, cc].mean()) < 0.8:
            continue
        limit = 2.5 * float(np.linalg.norm(aj - ai)) + 8.0
        if (int(aj[0]), int(aj[1])) in _walk(skel, (int(ai[0]), int(ai[1])), limit):
            continue  # the line already runs from one to the other
        cost[(i, j)] = off + 0.01 * d
    best: dict[int, tuple[float, int]] = {}
    for (i, j), c in cost.items():
        for a, b in ((i, j), (j, i)):
            if a not in best or c < best[a][0]:
                best[a] = (c, b)
    segments = [(faces[i][3], faces[j][3]) for (i, j) in cost if best[i][1] == j and best[j][1] == i]
    if not segments:
        return own
    pts = np.array([p for s in segments for p in s])
    clear_half = h + max(3.0, h)
    pad = int(clear_half) + 3
    y0, y1 = max(int(pts[:, 0].min()) - pad, 0), min(int(pts[:, 0].max()) + pad + 1, own.shape[0])
    x0, x1 = max(int(pts[:, 1].min()) - pad, 0), min(int(pts[:, 1].max()) + pad + 1, own.shape[1])
    prof = np.zeros((y1 - y0, x1 - x0))
    region = np.zeros(prof.shape, dtype=bool)
    strip = np.zeros(prof.shape, dtype=bool)
    cov_layer = np.where(ndi.binary_dilation(own, iterations=2), cov_all, 0.0)
    for a, b in segments:
        _extrude(cov_layer, a, b, half, prof, region, (y0, x0), strip, clear_half)
    old = own[y0:y1, x0:x1]
    cov_s, ink_s = cov_all[y0:y1, x0:x1], ink[y0:y1, x0:x1]
    gone = old & under[y0:y1, x0:x1] & (region | strip)  # what the letter left of the line, under the copy
    cov_s[gone] = 0.0
    ink_s[gone] = False
    np.maximum(cov_s, prof, out=cov_s)
    new = prof >= edge
    ink_s |= new
    out = own.copy()
    out[y0:y1, x0:x1] = (old & ~gone) | new
    return out


def _relabel_by_tint(rgb: np.ndarray, bgv: np.ndarray, area: np.ndarray, full: np.ndarray, colours: dict[int, np.ndarray]) -> None:
    """Fix the group of veiled pixels whose nearest clean line is another colour (edits `full` in place).

    A watermark adds grey, and grey only moves a colour along the grey axis, so the direction of the tint
    (colour minus its mean) stays that of the line. A pixel changes group only when its tint points clearly
    closer to another group than to the one it has."""
    if int(bgv.max() - bgv.min()) > 12 or not area.any():
        return  # a tinted paper adds a tint of its own
    ids = [i for i, c in colours.items() if float(c.max() - c.min()) >= 30]
    if len(ids) < 2:
        return
    tint = np.array([colours[i] - colours[i].mean() for i in ids])
    tint /= np.linalg.norm(tint, axis=1)[:, None]
    yy, xx = np.nonzero(area)
    p = rgb[yy, xx].astype(np.float64)
    t = p - p.mean(axis=1, keepdims=True)
    n = np.linalg.norm(t, axis=1)
    ok = n >= 5.0
    sim = (t / np.maximum(n, 1e-6)[:, None]) @ tint.T
    lut = np.full(int(full.max()) + 2, -1, dtype=np.int32)
    lut[ids] = np.arange(len(ids))
    cur = lut[full[yy, xx]]
    best = sim.argmax(axis=1)
    rows = np.arange(len(yy))
    best_s = sim[rows, best]
    cur_s = np.where(cur >= 0, sim[rows, np.maximum(cur, 0)], 1.0)
    change = ok & (cur >= 0) & (best != cur) & (best_s > 0.8) & (best_s - cur_s > 0.15)
    full[yy[change], xx[change]] = np.array(ids)[best[change]]


def _color_layers(rgb: np.ndarray, opts: Options, bg: RGB, removed: np.ndarray, key: np.ndarray | None = None) -> list[Layer]:
    """Coloured lines that keep the original hue, position and thickness.

    1. dist = colour distance from the background. Pale neutral-grey pixels (watermark) are dropped first.
       A pixel is ink if dist > ink_distance, or if it is fainter but touches such a pixel (hysteresis),
       so a faint stretch of a line does not leave a gap.
    2. Core pixels (local maximum of dist) carry the line colour, edge pixels are blends with the background.
    3. Core pixels are grouped by hue (direction away from the background), so one line stays one colour
       even where the source is blurry; groups with a similar hue are merged. A group's colour is the median
       of its strongest pixels. Pixels next to the watermark are left out of this: seen through it a line
       looks paler and greyer.
    4. Every ink pixel takes the group of its nearest core pixel. Its coverage is dist / dist of that core
       pixel. The outline is traced where coverage crosses `edge`, in the middle of the soft edge.
    5. Where the watermark lies on a line, `_mend` joins the two clean ends on either side of it with a copy of
       the clean line (same width, colour and soft edge), and joins any other small break. Pixels under the
       watermark that look like another colour take the colour of their tint (`_relabel_by_tint`).
    """
    from scipy.cluster.vq import kmeans2

    bgv = np.array(bg, dtype=np.int32)
    dist = np.sqrt(((rgb.astype(np.int32) - bgv) ** 2).sum(axis=2))
    sat = rgb.max(axis=2).astype(np.int32) - rgb.min(axis=2)
    lum = rgb[..., 0] * 0.299 + rgb[..., 1] * 0.587 + rgb[..., 2] * 0.114
    pale = (lum > WM_LUM) if opts.auto_watermark else np.zeros(dist.shape, dtype=bool)
    neutral = pale & (sat < WM_CHROMA)
    seed = neutral & (dist > WM_DARK)
    picked = key if key is not None else False
    wm = _thin_marks(_stroke_marks(seed) | picked)  # they veil what lies under them
    # The lettering is only 2 to 3 px wide, too thin for `wm`. It hides a line under it all the same.
    lettering = _thin_marks(_stroke_marks(seed, 2, ~pale & (sat < WM_LOOSE) & (dist > WM_DARK)) | picked) | wm
    near_wm = ndi.binary_dilation(wm, iterations=3) if wm.any() else wm
    # Away from a watermark every pale pixel that is nearly grey is dropped, which includes the faint fringe of a
    # line. Under a watermark only exact greys are: a line seen through it is pale but keeps a tint.
    skip = removed | (pale & (sat < WM_LOOSE) & ~near_wm) | neutral
    usable = np.where(skip, 0.0, dist)
    cand = filters.apply_hysteresis_threshold(usable, max(8.0, opts.ink_distance * 0.35), float(opts.ink_distance))
    if not cand.any():
        return []
    core_px = cand & (dist >= 0.85 * ndi.maximum_filter(np.where(cand, dist, 0), size=5))
    core_use = core_px & ~near_wm  # clean core pixels give the colours
    if core_use.sum() < 30:
        core_use = core_px
    vec = rgb[core_use].astype(np.float64) - bgv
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
    core_label[core_use] = label
    near = ndi.distance_transform_edt(~core_px, return_distances=False, return_indices=True)
    if core_use is core_px or (core_use == core_px).all():
        near_use = near
    else:
        near_use = ndi.distance_transform_edt(~core_use, return_distances=False, return_indices=True)
    full = core_label[near_use[0], near_use[1]]
    if core_use is not core_px and (core_use != core_px).any():
        # Along a veiled stretch the nearest clean core can belong to another line. Follow the ink instead.
        from skimage.segmentation import watershed

        markers = np.where(core_use, core_label + 1, 0).astype(np.int32)
        flow = watershed(np.zeros(dist.shape, dtype=np.float32), markers, mask=cand, connectivity=2)
        full[flow > 0] = flow[flow > 0] - 1
    px = rgb[core_use].astype(np.float64)
    colours: dict[int, np.ndarray] = {}
    for i in range(int(label.max()) + 1):
        sel = label == i
        if sel.any():
            strong = sel & (mag >= np.percentile(mag[sel], 60))
            colours[i] = np.median(px[strong], axis=0)
    zone = near_wm  # pixels the watermark may have veiled
    veil = ndi.binary_dilation(wm, iterations=4) if wm.any() else wm
    if wm.any():
        _relabel_by_tint(rgb, bgv, cand & veil, full, colours)
    # coverage relative to the nearest core pixel, so a faint stretch of a line is not lost next to a strong one
    cov_all = np.where(cand, np.clip(dist / np.maximum(dist[near[0], near[1]], 1.0), 0, 1), 0)
    ink = despeckle(cand & (cov_all >= opts.edge), opts.min_area)  # noise is judged on the whole line, not per colour
    gap = opts.bridge if opts.bridge is not None else max(6, round(max(rgb.shape[:2]) / 80))
    layers: list[Layer] = []
    for i in range(int(label.max()) + 1):
        if i not in colours:
            continue
        colour = colours[i]
        if opts.auto_watermark and _is_pale_grey(tuple(colour)):  # type: ignore[arg-type]
            continue
        mine = full == i
        own = ink & mine
        rows, cols = np.nonzero(own.any(axis=1))[0], np.nonzero(own.any(axis=0))[0]
        if len(rows):
            m = 4 * gap + 32  # room for everything `_mend` looks at around the lines of this colour
            box = (slice(max(rows[0] - m, 0), rows[-1] + m + 1), slice(max(cols[0] - m, 0), cols[-1] + m + 1))
            fixed = np.zeros_like(own)
            fixed[box] = _mend(own[box], mine[box], ink[box], cov_all[box], zone[box], veil[box], gap, opts.edge)
            if lettering.any():
                fixed[box] = _bridge_hidden(fixed[box], ink[box], cov_all[box], lettering[box], gap, opts.edge)
            own = fixed
            full[own] = i  # what the repair added is this colour's, whatever group the pixels were in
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
        layers = _color_layers(cleaned, opts, bg, removed, key_mask(rgb, opts))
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


UPSAMPLE = (3, 2)  # sub-pixel grids `trace` tries, finest first
UPSAMPLE_BUDGET = 16_000_000  # most points of the sub-pixel grid (memory); a bigger layer is traced on the pixel grid
THIN = 3.0  # px: a contour this narrow is a thin line, not a shape, so it is not smoothed
TOL_PER_WIDTH = (0.3, 0.4)  # simplify tolerance is at most this part of the contour's own width (at simplify 0.5 and 3), so a thin line cannot collapse
MIN_CONTOUR_AREA = 0.15  # px2: smaller blobs are noise of the sub-pixel grid
PEAK_FRACTION = 0.8  # a line whose own peak is below level / this is traced at this part of its peak
PEAK_WINDOW = 3  # px: how far around a pixel its line's peak is looked for
PEAK_SMOOTH = 0.7  # px: blur of that peak map, so the boost changes smoothly
MAX_BOOST = 1.6  # ... but only when it reaches 1 / this of the level, so noise stays out


def _upsample_factor(shape: tuple[int, int]) -> int:
    for up in UPSAMPLE:
        if shape[0] * shape[1] * up * up <= UPSAMPLE_BUDGET:
            return up
    return 1


def _poly_area(contour: np.ndarray) -> float:
    y, x = contour[:, 0], contour[:, 1]
    return 0.5 * abs(float(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1))))


def trace(field: np.ndarray, level: float = 0.5, simplify: float = 0.5, smooth: bool = True, ox: int = 0, oy: int = 0) -> tuple[str, int]:
    """Trace a coverage field (or bool mask) into one SVG path (fill-rule evenodd). Returns (d, node count).

    A line about 1 px wide barely rises above `level` on the pixel grid, so contouring the samples breaks it into
    pieces and cuts its width (the preview, which colours every pixel by its own value, still shows it whole). The
    field is interpolated (cubic) to a finer grid first, so the contour follows the line the preview shows.
    Smoothing and simplifying stay inside the width of each contour: `simplify` is the largest error allowed for a
    big shape, a thin line only gets a fraction of its width, so it keeps its thickness and never vanishes.
    """
    parts: list[str] = []
    nodes = 0
    padded = np.pad(field.astype(np.float32), 1)
    # A line about 1 px wide blurs to a peak near `level`: it would be cut wherever the samples dip below it. Where
    # the local peak is low, raise the field so the line is cut at PEAK_FRACTION of its own peak. Big shapes (peak 1) stay.
    peak = ndi.gaussian_filter(ndi.maximum_filter(padded, size=PEAK_WINDOW), PEAK_SMOOTH)
    padded *= np.clip(level / (PEAK_FRACTION * np.maximum(peak, 1e-3)), 1.0, MAX_BOOST)
    up = _upsample_factor(padded.shape)
    if up > 1:
        padded = ndi.zoom(padded, up, order=3, grid_mode=True, mode="nearest")
    lo, hi = TOL_PER_WIDTH
    per_width = lo + (hi - lo) * min(1.0, max(0.0, (simplify - 0.5) / 2.5))
    for contour in measure.find_contours(padded, level):
        if up > 1:
            contour = (contour + 0.5) / up - 0.5  # back to pixel units of the padded field
        area = _poly_area(contour)
        if area < MIN_CONTOUR_AREA:
            continue
        width = 2 * area / max(float(np.linalg.norm(np.diff(contour, axis=0), axis=1).sum()), 1e-9)
        if smooth and len(contour) > 12 and width >= THIN and np.allclose(contour[0], contour[-1]):
            contour = _relax(contour, 4 * up + 1)
        poly = contour
        if simplify > 0:
            poly = measure.approximate_polygon(contour, min(simplify, max(0.05, per_width * width)))
            if len(poly) < 4:  # closed: the first point is repeated, so this is fewer than three corners
                poly = contour
        if len(poly) > 1 and np.allclose(poly[0], poly[-1]):
            poly = poly[:-1]
        if len(poly) < 3:
            continue
        # find_contours gives (row, col) of pixel centres in the padded array; SVG pixel centre is +0.5.
        pts = poly[:, ::-1] - 1 + 0.5 + np.array([ox, oy])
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
