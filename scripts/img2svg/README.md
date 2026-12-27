# img2svg

Desktop app (Python + Tk) that traces an image into a real vector SVG and leaves watermarks out.

## Run

```bash
./run.sh                    # window (first run makes .venv and installs the deps)
./run.sh in.png             # window with an image loaded
./run.sh in.png out.svg      # no window, watermark removed automatically (same as -o out.svg)
```

`run.sh` needs a Python with tkinter. Homebrew Python has none: `brew install python-tk`, or `PYTHON=/path/to/python3 ./run.sh`.

## Use

1. **Open image…** then pick a mode: **Colour** (default: every line keeps its original colour and thickness) or **Line art** (everything one colour).
2. Remove the watermark, any mix of:
   - **Pick colour**: click the watermark; every pixel near that colour is dropped (raise *Colour tolerance* for soft edges).
   - **Erase box**: drag over a region to treat it as background.
   - **Auto-remove pale grey watermark** (Colour mode, on by default): drops light neutral-grey marks like a faint repeated logo or text. Coloured and dark lines are kept.
     A line that runs under such a mark is rebuilt: when the mark hides a stretch of a line, the two clean ends on either side are joined with the same width and colour, so the line has no gap where the text was.
   - Specks are dropped automatically (size scales with the image). Line art has **Threshold** (or automatic).
3. Switch **Result / Original** to check. Original shows removed pixels in red.
4. **Save SVG…**. Output is filled evenodd paths, no embedded bitmap. `width`/`height` equal the original image size and the shapes sit at the same positions, so it overlays the source 1:1.

One line keeps one colour (colours are grouped by hue, so a blurry line does not turn patchy). A small gap between two long line ends that face each other is joined automatically; dashed lines stay dashed (`--bridge 0` turns it off).

Curves are smoothed from sub-pixel edges; sharp corners and straight runs stay sharp (untick *Smooth curves* for plain segments).

Colour mode tuning: *Max colours* (more = closer colours), *Line thickness* (lower % = thicker), *Faint line pickup* (lower = catches paler lines).

Mouse wheel zooms in and out around the centre of the view; drag with the Move tool to pan, double-click to fit. Images over 4096 px are scaled down on load.

## Test

```bash
python3 test_core.py        # or: python3 -m pytest
```

Only use it on images you own or have the right to use.

## Shortcuts

| Key | Action |
| --- | --- |
| Ctrl/Cmd+O | Open image |
| Ctrl/Cmd+S | Save SVG |
| Ctrl/Cmd+0 | Fit |
| Ctrl/Cmd+1 | 100% |
| Ctrl/Cmd +/− | Zoom in/out |
| Ctrl/Cmd+Z | Undo last erase box or picked colour |
| V | Switch Result / Original |

The status bar shows the pixel position and colour under the pointer. **Reset** puts all sliders back to defaults.
