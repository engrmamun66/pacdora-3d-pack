# img2svg

Desktop app (Python + Tk) that traces an image into a real vector SVG and leaves watermarks out.

## Run

```bash
./run.sh                    # window (first run makes .venv and installs the deps)
./run.sh in.png             # window with an image loaded
./run.sh in.png out.svg      # no window, watermark removed automatically (same as -o out.svg)

./run.sh -n in.png                                      # no window, no output given: writes in.svg next to the image
./run.sh '/path/shots/*.png'                            # every png of the folder, one .svg next to each
./run.sh '/path/shots/*.png' /path/svg-files/           # same, all .svg into that folder
./run.sh '/path/shots/*.png' '/path/svg-files/*.svg'    # same, * stands for the name of each image
./run.sh --colors 9 --edge 0.26 --simplify 3 in.png out.svg   # with settings (the window prints this for you, see Command line)
```

`run.sh` needs a Python with tkinter. Homebrew Python has none: `brew install python-tk`, or `PYTHON=/path/to/python3 ./run.sh`. Relative paths are read from the folder you run it in.

## Use

1. **Open image…** then pick a mode: **Colour** (default: every line keeps its original colour and thickness) or **Line art** (everything one colour).
2. Remove the watermark, any mix of:
   - **Pick colour**: click the watermark; every pixel near that colour is dropped (raise *Colour tolerance* for soft edges).
   - **Erase box**: drag over a region to treat it as background.
   - **Auto-remove pale grey watermark** (Colour mode, on by default): drops light neutral-grey marks like a faint repeated logo or text. Coloured and dark lines are kept.
     A line that runs under such a mark is rebuilt: when the mark hides a stretch of a line, the two clean ends on either side are joined with the same width and colour, so the line has no gap where the text was.
     This holds also when the letters are thin and solid, so nothing of the line is left under them: the ends that stop at a letter and face each other are joined, two lines close together stay two lines, and the gaps of a dashed line stay.
   - Specks are dropped automatically (size scales with the image). Line art has **Threshold** (or automatic).
3. Switch **Result / Original** to check. Original shows removed pixels in red.
4. **Save SVG…**. Output is filled evenodd paths, no embedded bitmap. `width`/`height` equal the original image size and the shapes sit at the same positions, so it overlays the source 1:1.

One line keeps one colour (colours are grouped by hue, so a blurry line does not turn patchy). A small gap between two long line ends that face each other is joined automatically; dashed lines stay dashed (`--bridge 0` turns it off).

Curves are smoothed from sub-pixel edges; sharp corners and straight runs stay sharp (untick *Smooth curves* for plain segments).

Thin lines (about 1 px wide, solid or dashed, at any angle) are kept whole in the saved file, as the preview shows them. *Path simplify* is the largest error allowed for a big shape; a thin line only gets a fraction of its own width, so a high value rounds shapes but cannot break or delete a line. Saving looks at the image on a 3x finer grid (2x for images over about 1300 px, none over about 2000 px per colour), so a save takes a second or two.

Colour mode tuning: *Max colours* (more = closer colours), *Line thickness* (lower % = thicker), *Faint line pickup* (lower = catches paler lines).

Mouse wheel zooms in and out around the centre of the view; drag with the Move tool to pan, double-click to fit. Images over 4096 px are scaled down on load.

## Command line

The **Command** box under the preview shows the current settings as a shell command and follows every change you make on the left. The image and the SVG come last: until you use **Save SVG…** the SVG is the image's own path with `.svg`, after it the file you saved. **Copy** (or Cmd/Ctrl+C in the box) puts it on the clipboard, so you can repeat the run in a terminal, or put a pattern in place of the image to do many at once.

```bash
/path/to/img2svg/run.sh --mode color --colors 9 --edge 0.26 --distance 30 --simplify 3 --tolerance 40 '/Users/me/Downloads/shot 1.png' '/Users/me/Downloads/shot 1.svg'
```

**Images** are every path except the output. A path can be a pattern with `*`, `?`, `[abc]` and `**` (sub-folders); only image files match (png, jpg, webp, bmp, tif, gif). Quote patterns so the shell leaves them to the program (zsh refuses an output pattern that matches nothing yet). Several images, a pattern or `-n` run without the window; one plain image with no output opens it.

**Output** is the last path when at least one image comes before it and it ends in `.svg`, ends in `/` or is an existing folder (or give it with `-o`):

| Output | What is written |
| --- | --- |
| `out.svg` | that file (one image only) |
| `svg-files/` or an existing folder | `svg-files/<image name>.svg` for each image; the folder is made if missing |
| `svg-files/*.svg` | the same, `*` stands for the image name |
| none | `<image>.svg` next to each image |

An existing SVG is overwritten. Two images that would write one file, or an output that would replace the image itself, stop the run before anything is written. An image that cannot be read is reported and the others go on (exit code 1).

| Window | Flag |
| --- | --- |
| Line art / Colour | `--mode line` / `--mode color` |
| Max colours | `--colors N` |
| Line thickness (%) | `--edge 0.NN` (the percent divided by 100) |
| Faint line pickup | `--distance N` |
| Transparent background | `--transparent` |
| Auto-remove pale grey watermark, off | `--keep-grey` |
| Path simplify (px) | `--simplify PX` |
| Smooth curves, off | `--no-smooth` |
| Threshold, Light lines on dark, Line colour (Line art) | `--threshold N`, `--invert`, `--ink '#rrggbb'` |
| Picked colours, Colour tolerance | `--key '#rrggbb'` (once per colour), `--tolerance N` |
| Erase boxes | `--erase x0,y0,x1,y1` (once per box, in image pixels as loaded) |

Settings the current mode does not use are left out of the command. `--help` lists everything, including `--bridge` and `--min-area`, which have no slider.

## Test

```bash
python3 test_core.py && python3 test_cli.py        # or: python3 -m pytest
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
