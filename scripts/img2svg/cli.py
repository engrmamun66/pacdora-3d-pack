"""Command line of img2svg: arguments, many images at once, and the command the window shows.

  python3 app.py                          open the window
  python3 app.py in.png                   open the window with an image
  python3 app.py in.png out.svg           no window
  python3 app.py 'shots/*.png' svg/       every image of a pattern, one .svg each
"""

from __future__ import annotations

import argparse
import glob
import os
import re
import shlex
import sys

import core

IMAGE_EXTS = (".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff", ".gif")
RUN_SH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "run.sh")
WILDCARD = re.compile(r"[*?\[]")

EPILOG = """\
the last path is the output (all optional):
  out.svg           write that file (one image)
  folder/           write folder/<image name>.svg for every image
  folder/*.svg      same, * stands for the image name
  nothing           write <image>.svg next to each image

images can be patterns: * ? [abc] and ** for sub-folders. Quote them so the shell leaves them to this program.
only image files are taken from a pattern (png, jpg, webp, bmp, tif, gif).
"""


class UsageError(Exception):
    """The paths on the command line do not make sense (message is shown to the user)."""


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        description="Convert images to SVG, leaving watermarks out. One image and no output opens the window.",
        epilog=EPILOG,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    p.add_argument("paths", nargs="*", metavar="PATH", help="image(s) or pattern(s) like 'shots/*.png', then optionally the output")
    p.add_argument("-o", "--out", help="output: a file, a folder/ or a pattern like 'svg/*.svg' (same as the last path)")
    p.add_argument("-n", "--no-window", action="store_true", help="never open the window; with no output write <image>.svg next to the image")
    p.add_argument("--mode", choices=["line", "color"], default="color")
    p.add_argument("--threshold", type=int, help="line mode: ink below this gray level (default: automatic)")
    p.add_argument("--invert", action="store_true", help="light lines on a dark background")
    p.add_argument("--colors", type=int, default=8, help="color mode: palette size")
    p.add_argument("--distance", type=int, default=30, help="color mode: min colour distance from the background for a line pixel")
    p.add_argument("--edge", type=float, default=0.4, help="color mode: lower = thicker lines (0.15 to 0.85)")
    p.add_argument("--transparent", action="store_true", help="color mode: no background rect")
    p.add_argument("--ink", default="#000000", help="line mode: line colour")
    p.add_argument("--min-area", type=int, default=None, help="drop specks smaller than this many pixels (default: automatic)")
    p.add_argument("--simplify", type=float, default=0.5, help="path tolerance in pixels for big shapes (a thin line gets a fraction of its width), 0 = exact")
    p.add_argument("--bridge", type=int, default=None, help="color mode: join line ends across gaps up to this many pixels (0 = off, default: automatic)")
    p.add_argument("--no-smooth", action="store_true", help="straight segments only, no curves")
    p.add_argument("--keep-grey", action="store_true", help="color mode: do not auto-drop pale grey marks")
    p.add_argument("--key", action="append", default=[], metavar="#RRGGBB", help="watermark colour to drop (repeatable)")
    p.add_argument("--tolerance", type=int, default=40, help="RGB distance for --key")
    p.add_argument("--erase", action="append", default=[], metavar="X0,Y0,X1,Y1", help="region to treat as background (repeatable)")
    return p


def parse_args(argv):
    return build_parser().parse_intermixed_args(argv)


def options_from_args(a) -> core.Options:
    return core.Options(
        mode=a.mode,
        threshold=a.threshold,
        invert=a.invert,
        colors=a.colors,
        ink_distance=a.distance,
        edge=a.edge,
        bridge=a.bridge,
        transparent=a.transparent,
        ink_color=a.ink,
        min_area=a.min_area,
        simplify=a.simplify,
        smooth=not a.no_smooth,
        auto_watermark=not a.keep_grey,
        erase_boxes=[tuple(int(v) for v in b.split(",")) for b in a.erase],  # type: ignore[misc]
        key_colors=[core.hex_to_rgb(k) for k in a.key],
        key_tolerance=a.tolerance,
    )


# ---------- the command the window shows ----------
def option_flags(o: core.Options) -> list[str]:
    """Flags that repeat the settings in `o`. Settings the current mode ignores are left out, like in the window."""
    f = ["--mode", o.mode]
    if o.mode == "line":
        if o.threshold is not None:
            f += ["--threshold", str(o.threshold)]
        if o.invert:
            f.append("--invert")
        f += ["--ink", o.ink_color]
    else:
        f += ["--colors", str(o.colors), "--edge", f"{o.edge:g}", "--distance", str(o.ink_distance)]
        if o.transparent:
            f.append("--transparent")
        if not o.auto_watermark:
            f.append("--keep-grey")
        if o.bridge is not None:
            f += ["--bridge", str(o.bridge)]
    f += ["--simplify", f"{o.simplify:g}"]
    if not o.smooth:
        f.append("--no-smooth")
    if o.min_area is not None:
        f += ["--min-area", str(o.min_area)]
    for color in o.key_colors:
        f += ["--key", core.rgb_to_hex(color)]
    f += ["--tolerance", str(o.key_tolerance)]
    for box in o.erase_boxes:
        f += ["--erase", ",".join(str(int(v)) for v in box)]
    return f


def default_output(src: str) -> str:
    """Where the SVG goes when no output is given: next to the image, with .svg instead of its extension."""
    return os.path.splitext(src)[0] + ".svg"


def command_line(opts: core.Options, src: str | None = None, dst: str | None = None) -> str:
    """Shell command that repeats a conversion: run.sh, the settings, then the image and the SVG to write.
    Without `dst` the SVG goes next to `src`; without `src` the paths are the placeholders in.png and out.svg."""
    if src:
        dst = dst or default_output(src)
    else:
        src, dst = "in.png", "out.svg"
    return shlex.join([RUN_SH, *option_flags(opts), src, dst])


# ---------- which images, written where ----------
def is_pattern(path: str) -> bool:
    return bool(WILDCARD.search(path)) and not os.path.exists(os.path.expanduser(path))


def is_folder(path: str) -> bool:
    return path.endswith(("/", os.sep)) or os.path.isdir(path)


def looks_like_output(path: str) -> bool:
    return path.lower().endswith(".svg") or is_folder(os.path.expanduser(path))


def expand_images(paths: list[str]) -> list[str]:
    """Plain paths stay as they are, patterns become the image files they match (sorted, no repeats)."""
    found: list[str] = []
    for path in paths:
        path = os.path.expanduser(path)
        if os.path.isdir(path):
            raise UsageError(f"{path} is a folder; give images or a pattern such as '{path.rstrip(os.sep)}/*.png'")
        if os.path.exists(path):
            found.append(path)  # a real file wins, even when its name has [ ] or *
        elif is_pattern(path):
            hits = sorted(h for h in glob.glob(path, recursive=True) if os.path.isfile(h) and h.lower().endswith(IMAGE_EXTS))
            if not hits:
                raise UsageError(f"no image matches {path}")
            found += hits
        else:
            raise UsageError(f"no such file: {path}")
    return list(dict.fromkeys(found))


def output_for(src: str, spec: str | None) -> str:
    """SVG path for one image. `spec` is None (next to the image), a file, a folder, or a pattern where * is the image name."""
    if spec is None:
        return default_output(src)
    stem = os.path.splitext(os.path.basename(src))[0]
    if "*" in spec:
        return re.sub(r"\*+", lambda _m: stem, spec)
    if is_folder(spec):
        return os.path.join(spec, stem + ".svg")
    return spec


def plan(args) -> tuple[str | None, list[tuple[str, str]]]:
    """What to do with the arguments: (image to open in the window or None, [(image, svg to write), ...]).
    The window opens for no image or one plain image with no output; anything else converts without it."""
    paths = list(args.paths)
    spec = args.out
    if spec is None and len(paths) > 1 and looks_like_output(paths[-1]):
        spec = paths.pop()
    if spec is not None:
        spec = os.path.expanduser(spec)
    if not paths:
        if spec is not None or args.no_window:
            raise UsageError("no image given")
        return None, []
    if not (args.no_window or spec is not None or len(paths) > 1 or any(is_pattern(p) for p in paths)):
        if os.path.isdir(paths[0]):
            raise UsageError(f"{paths[0]} is a folder; give an image or a pattern such as '{paths[0].rstrip(os.sep)}/*.png'")
        return paths[0], []
    images = expand_images(paths)
    if len(images) > 1 and spec is not None and "*" not in spec and not is_folder(spec):
        raise UsageError(f"{len(images)} images but one output file; end the output with / for a folder, or use * in it, like svg/*.svg")
    jobs = [(src, output_for(src, spec)) for src in images]
    taken: dict[str, str] = {}
    for src, out in jobs:
        key = os.path.abspath(out)
        if key == os.path.abspath(src):
            raise UsageError(f"{src}: the output would replace the image itself")
        if key in taken:
            raise UsageError(f"{taken[key]} and {src} would both write {out}")
        taken[key] = src
    return None, jobs


def convert_all(jobs: list[tuple[str, str]], opts: core.Options) -> int:
    done = failed = 0
    for src, out in jobs:
        try:
            svg, stats = core.convert(src, opts)
            os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
            with open(out, "w", encoding="utf-8") as fh:
                fh.write(svg)
        except Exception as exc:  # unreadable image or folder: report it and go on with the rest
            print(f"error: {src}: {exc}", file=sys.stderr)
            failed += 1
            continue
        done += 1
        print(f"wrote {out}: {stats['layers']} layer(s), {stats['nodes']} points, {stats['bytes']} bytes")
    if len(jobs) > 1:
        print(f"{done} written, {failed} failed")
    return 1 if failed else 0


def main(argv=None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    try:
        window, jobs = plan(args)
    except UsageError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    if jobs:
        return convert_all(jobs, options_from_args(args))
    import gui

    gui.run(window)
    return 0
