"""Image to SVG converter with watermark removal.

  python3 app.py                       open the window
  python3 app.py in.png -o out.svg     headless (see --help)
"""

from __future__ import annotations

import argparse
import sys

import core


def parse_args(argv):
    p = argparse.ArgumentParser(description="Convert an image to SVG, leaving watermarks out.")
    p.add_argument("image", nargs="?", help="image to open (png, jpg, webp, bmp, tif, gif)")
    p.add_argument("output", nargs="?", help="SVG to write (same as -o); no window")
    p.add_argument("-o", "--out", help="write this SVG and exit without opening the window")
    p.add_argument("--mode", choices=["line", "color"], default="color")
    p.add_argument("--threshold", type=int, help="line mode: ink below this gray level (default: automatic)")
    p.add_argument("--invert", action="store_true", help="light lines on a dark background")
    p.add_argument("--colors", type=int, default=8, help="color mode: palette size")
    p.add_argument("--distance", type=int, default=30, help="color mode: min colour distance from the background for a line pixel")
    p.add_argument("--edge", type=float, default=0.4, help="color mode: lower = thicker lines (0.15 to 0.85)")
    p.add_argument("--transparent", action="store_true", help="color mode: no background rect")
    p.add_argument("--ink", default="#000000", help="line mode: line colour")
    p.add_argument("--min-area", type=int, default=None, help="drop specks smaller than this many pixels (default: automatic)")
    p.add_argument("--simplify", type=float, default=0.5, help="path tolerance in pixels, 0 = exact")
    p.add_argument("--bridge", type=int, default=None, help="color mode: join line ends across gaps up to this many pixels (0 = off, default: automatic)")
    p.add_argument("--no-smooth", action="store_true", help="straight segments only, no curves")
    p.add_argument("--keep-grey", action="store_true", help="color mode: do not auto-drop pale grey marks")
    p.add_argument("--key", action="append", default=[], metavar="#RRGGBB", help="watermark colour to drop (repeatable)")
    p.add_argument("--tolerance", type=int, default=40, help="RGB distance for --key")
    p.add_argument("--erase", action="append", default=[], metavar="X0,Y0,X1,Y1", help="region to treat as background (repeatable)")
    return p.parse_args(argv)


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


def main(argv=None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    if args.output and not args.out:
        args.out = args.output
    if args.out:
        if not args.image:
            print("error: --out needs an image", file=sys.stderr)
            return 2
        svg, stats = core.convert(args.image, options_from_args(args))
        with open(args.out, "w", encoding="utf-8") as fh:
            fh.write(svg)
        print(f"wrote {args.out}: {stats['layers']} layer(s), {stats['nodes']} points, {stats['bytes']} bytes")
        return 0
    import gui

    gui.run(args.image)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
