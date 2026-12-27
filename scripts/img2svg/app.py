"""Image to SVG converter with watermark removal.

  python3 app.py                          open the window
  python3 app.py in.png                   open the window with an image
  python3 app.py in.png out.svg           no window (see --help for the settings)
  python3 app.py 'shots/*.png' svg/       every image of a pattern, one .svg each
"""

from __future__ import annotations

from cli import main

if __name__ == "__main__":
    raise SystemExit(main())
