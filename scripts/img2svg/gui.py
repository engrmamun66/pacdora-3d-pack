"""Tk window for the image to SVG converter."""

from __future__ import annotations

import os
import tkinter as tk
from tkinter import colorchooser, filedialog, messagebox, ttk

import numpy as np
from PIL import Image, ImageTk

import cli
import core

FILETYPES = [("Images", "*.png *.jpg *.jpeg *.webp *.bmp *.tif *.tiff *.gif"), ("All files", "*.*")]


class App:
    def __init__(self, root: tk.Tk):
        self.root = root
        root.title("Image to SVG")
        root.geometry("1180x760")
        root.minsize(900, 620)

        self.rgb: np.ndarray | None = None
        self.bg: core.RGB = (255, 255, 255)
        self.path = ""
        self.dest = ""  # where Save SVG last wrote; empty = next to the image
        self.command = ""
        self.cmd_width = 0
        self.orig_size = (0, 0)
        self.result: core.Result | None = None
        self.opts = core.Options()
        self.zoom = 1.0
        self.cx = 0.0  # image point shown at the centre of the viewport
        self.cy = 0.0
        self.pan: tuple[int, int, float, float] | None = None
        self.redraw_job: str | None = None
        self.photo: ImageTk.PhotoImage | None = None
        self.job: str | None = None
        self.drag: tuple[int, int] | None = None

        v = self
        v.mode = tk.StringVar(value="color")
        v.auto = tk.BooleanVar(value=True)
        v.thr = tk.DoubleVar(value=128)
        v.invert = tk.BooleanVar(value=False)
        v.ncolors = tk.DoubleVar(value=8)
        v.edge = tk.DoubleVar(value=40)
        v.dist = tk.DoubleVar(value=30)
        v.transparent = tk.BooleanVar(value=False)
        v.simplify = tk.DoubleVar(value=0.5)
        v.smooth = tk.BooleanVar(value=True)
        v.auto_wm = tk.BooleanVar(value=True)
        v.ink = "#000000"
        v.tol = tk.DoubleVar(value=40)
        v.tool = tk.StringVar(value="pan")
        v.view = tk.StringVar(value="result")

        self.slider_sync: list = []
        self.build_ui()
        self.status.set("Open an image to start.")

    # ---------- UI ----------
    def build_ui(self):
        side = ttk.Frame(self.root, padding=8, width=300)
        side.pack(side="left", fill="y")
        side.pack_propagate(False)
        main = ttk.Frame(self.root)
        main.pack(side="left", fill="both", expand=True)

        top = ttk.Frame(side)
        top.pack(fill="x")
        ttk.Button(top, text="Open image…", command=self.open_image).pack(side="left", expand=True, fill="x")
        ttk.Button(top, text="Save SVG…", command=self.save_svg).pack(side="left", expand=True, fill="x", padx=(6, 0))

        box = ttk.LabelFrame(side, text="Trace", padding=6)
        box.pack(fill="x", pady=(10, 0))
        row = ttk.Frame(box)
        row.pack(fill="x")
        # three buttons do not fit the top row (a macOS button is at least 94 px wide), so Reset sits here: it was squeezed to a blank stub
        ttk.Button(row, text="Reset", command=self.reset_settings).pack(side="right")
        ttk.Radiobutton(row, text="Line art", value="line", variable=self.mode, command=self.on_mode).pack(side="left")
        ttk.Radiobutton(row, text="Colour", value="color", variable=self.mode, command=self.on_mode).pack(side="left", padx=10)
        self.line_box = ttk.Frame(box)
        self.line_box.pack(fill="x")
        ttk.Checkbutton(self.line_box, text="Automatic threshold", variable=self.auto, command=self.on_auto).pack(anchor="w")
        self.thr_scale = self.slider(self.line_box, "Threshold (darker = line)", self.thr, 1, 254)
        row = ttk.Frame(self.line_box)
        row.pack(fill="x", pady=2)
        ttk.Checkbutton(row, text="Light lines on dark", variable=self.invert, command=self.schedule).pack(side="left")
        self.ink_btn = tk.Label(row, bg=self.ink, width=3, relief="solid", borderwidth=1, cursor="hand2")
        self.ink_btn.pack(side="right")
        self.ink_btn.bind("<Button-1>", lambda _e: self.pick_ink())
        ttk.Label(row, text="Line colour").pack(side="right", padx=6)
        self.color_box = ttk.Frame(box)
        self.slider(self.color_box, "Max colours", self.ncolors, 1, 24)
        self.slider(self.color_box, "Line thickness (lower = thicker, %)", self.edge, 15, 85)
        self.slider(self.color_box, "Faint line pickup (lower = more)", self.dist, 8, 150)
        ttk.Checkbutton(self.color_box, text="Transparent background", variable=self.transparent, command=self.schedule).pack(anchor="w")
        self.slider(box, "Path simplify (px)", self.simplify, 0, 3, "{:.1f}")
        ttk.Checkbutton(box, text="Smooth curves", variable=self.smooth, command=self.schedule).pack(anchor="w")
        ttk.Checkbutton(self.color_box, text="Auto-remove pale grey watermark", variable=self.auto_wm, command=self.schedule).pack(anchor="w")

        wm = ttk.LabelFrame(side, text="Watermark", padding=6)
        wm.pack(fill="x", pady=(10, 0))
        for text, val in (("Move: drag, double-click fits", "pan"), ("Erase box: drag over it", "erase"), ("Pick colour: click on it", "pick")):
            ttk.Radiobutton(wm, text=text, value=val, variable=self.tool, command=self.on_tool).pack(anchor="w")
        self.slider(wm, "Colour tolerance", self.tol, 0, 120)
        ttk.Label(wm, text="Picked colours (click to drop):").pack(anchor="w", pady=(4, 0))
        self.swatches = ttk.Frame(wm)
        self.swatches.pack(fill="x")
        row = ttk.Frame(wm)
        row.pack(fill="x", pady=(6, 0))
        ttk.Button(row, text="Undo", command=self.undo_mark).pack(side="left", expand=True, fill="x")
        ttk.Button(row, text="Clear all", command=self.clear_marks).pack(side="left", expand=True, fill="x", padx=(6, 0))
        ttk.Label(wm, text="Removed pixels show red on Original.", foreground="#666").pack(anchor="w", pady=(4, 0))

        bar = ttk.Frame(main)
        bar.pack(fill="x", padx=6, pady=6)
        ttk.Radiobutton(bar, text="Result", value="result", variable=self.view, command=self.render).pack(side="left")
        ttk.Radiobutton(bar, text="Original", value="original", variable=self.view, command=self.render).pack(side="left", padx=8)
        self.zoom_label = ttk.Label(bar, width=6, anchor="e")
        self.zoom_label.pack(side="right", padx=(0, 6))
        ttk.Button(bar, text="+", width=3, command=lambda: self.set_zoom(self.zoom * 1.25)).pack(side="right")
        ttk.Button(bar, text="−", width=3, command=lambda: self.set_zoom(self.zoom / 1.25)).pack(side="right", padx=4)
        ttk.Button(bar, text="100%", width=5, command=self.actual_size).pack(side="right")
        ttk.Button(bar, text="Fit", width=4, command=self.fit).pack(side="right", padx=4)

        wrap = ttk.Frame(main)
        wrap.pack(fill="both", expand=True, padx=6)
        self.canvas = tk.Canvas(wrap, bg="#3a3a3a", highlightthickness=0, cursor="fleur")
        self.canvas.pack(fill="both", expand=True)

        # the run that repeats the current settings, ready to paste in a terminal
        cmd = ttk.Frame(main)
        cmd.pack(fill="x", padx=6, pady=(6, 0))
        ttk.Label(cmd, text="Command").pack(side="left", anchor="n", padx=(0, 8), pady=(4, 0))
        self.copy_btn = ttk.Button(cmd, text="Copy", width=7, command=self.copy_command)
        self.copy_btn.pack(side="right", anchor="n", padx=(8, 0))
        self.cmd_box = tk.Text(
            cmd, height=3, wrap="word", font="TkFixedFont", state="disabled", cursor="xterm", relief="solid", borderwidth=1,
            highlightthickness=0, padx=6, pady=4, background="#f6f6f6", foreground="#222222",
        )
        self.cmd_box.pack(side="left", fill="x", expand=True)
        self.cmd_box.bind("<Button-1>", lambda _e: self.cmd_box.focus_set())  # a disabled box takes the focus only on request, and needs it for Cmd/Ctrl+C
        self.cmd_box.bind("<<Copy>>", self.copy_selection)
        self.cmd_box.bind("<Configure>", self.on_cmd_resize)

        self.status = tk.StringVar()
        self.pointer = tk.StringVar()
        foot = ttk.Frame(main)
        foot.pack(fill="x", padx=8, pady=6)
        ttk.Label(foot, textvariable=self.pointer, anchor="e", width=26).pack(side="right")
        ttk.Label(foot, textvariable=self.status, anchor="w").pack(side="left", fill="x", expand=True)

        c = self.canvas
        c.bind("<ButtonPress-1>", self.on_press)
        c.bind("<B1-Motion>", self.on_motion)
        c.bind("<ButtonRelease-1>", self.on_release)
        c.bind("<MouseWheel>", self.wheel_zoom)  # Windows / macOS
        c.bind("<Button-4>", lambda e: self.zoom_by(1.1))  # Linux
        c.bind("<Button-5>", lambda e: self.zoom_by(1 / 1.1))
        c.bind("<Double-Button-1>", lambda e: self.fit() if self.tool.get() == "pan" else None)
        c.bind("<Configure>", lambda e: self.schedule_render())
        c.bind("<Motion>", self.on_hover)
        c.bind("<Leave>", lambda e: self.pointer.set(""))
        r = self.root
        mod = "Command" if r.tk.call("tk", "windowingsystem") == "aqua" else "Control"
        r.bind(f"<{mod}-o>", lambda e: self.open_image())
        r.bind(f"<{mod}-s>", lambda e: self.save_svg())
        r.bind(f"<{mod}-0>", lambda e: self.fit())
        r.bind(f"<{mod}-1>", lambda e: self.actual_size())
        r.bind(f"<{mod}-equal>", lambda e: self.zoom_by(1.25))
        r.bind(f"<{mod}-plus>", lambda e: self.zoom_by(1.25))
        r.bind(f"<{mod}-minus>", lambda e: self.zoom_by(1 / 1.25))
        r.bind(f"<{mod}-z>", lambda e: self.undo_mark())
        r.bind("<Key-v>", lambda e: self.toggle_view() if e.widget.winfo_class() not in ("Entry", "Text") else None)
        r.bind("<Key-V>", lambda e: self.toggle_view() if e.widget.winfo_class() not in ("Entry", "Text") else None)
        self.draw_hint()
        self.on_mode()
        self.on_auto()

    def slider(self, parent, text, var, lo, hi, fmt="{:.0f}"):
        frame = ttk.Frame(parent)
        frame.pack(fill="x", pady=2)
        ttk.Label(frame, text=text).pack(anchor="w")
        inner = ttk.Frame(frame)
        inner.pack(fill="x")
        val = ttk.Label(inner, width=5, anchor="e")
        val.pack(side="right")

        def changed(_=None):
            val.config(text=fmt.format(var.get()))
            self.schedule()

        self.slider_sync.append(lambda: val.config(text=fmt.format(var.get())))

        scale = ttk.Scale(inner, from_=lo, to=hi, variable=var, command=changed)
        scale.pack(side="left", fill="x", expand=True)
        val.config(text=fmt.format(var.get()))
        return scale

    # ---------- state ----------
    def collect(self) -> core.Options:
        o = self.opts
        o.mode = self.mode.get()
        o.threshold = None if self.auto.get() else int(round(self.thr.get()))
        o.invert = self.invert.get()
        o.colors = int(round(self.ncolors.get()))
        o.ink_distance = int(round(self.dist.get()))
        o.edge = round(self.edge.get()) / 100  # whole percents, as the label shows, so the command repeats the preview exactly
        o.transparent = self.transparent.get()
        o.ink_color = self.ink
        o.simplify = round(self.simplify.get(), 1)
        o.smooth = self.smooth.get()
        o.auto_watermark = self.auto_wm.get()
        o.key_tolerance = int(round(self.tol.get()))
        return o

    def schedule(self, *_):
        self.show_command()
        if self.rgb is None:
            return
        if self.job:
            self.root.after_cancel(self.job)
        self.job = self.root.after(180, self.refresh)

    def show_command(self):
        """Put the run that repeats the current settings in the Command box: image and SVG paths come last."""
        cmd = cli.command_line(self.collect(), self.path or None, self.dest or None)
        if cmd == self.command:
            return
        self.command = cmd
        box = self.cmd_box
        box.config(state="normal")
        box.delete("1.0", "end")
        box.insert("1.0", cmd)
        box.config(state="disabled")
        self.fit_command_box()

    def on_cmd_resize(self, event):
        if event.width != self.cmd_width:  # not on our own height change
            self.cmd_width = event.width
            self.fit_command_box()

    def fit_command_box(self):
        """Show every wrapped line of the command (2 to 8 lines, it scrolls beyond that): the paths at the end must not be cut off."""
        box = self.cmd_box
        if box.winfo_width() < 50:  # not laid out yet; the first resize calls this again
            return
        try:
            lines = int((box.count("1.0", "end-1c", "displaylines") or (0,))[0]) + 1  # it counts the steps between two lines
        except tk.TclError:
            return
        height = max(2, min(lines, 8))
        if height != int(box.cget("height")):
            box.config(height=height)

    def to_clipboard(self, text: str):
        self.root.clipboard_clear()
        self.root.clipboard_append(text)

    def copy_command(self):
        self.to_clipboard(self.command)
        self.copy_btn.config(text="Copied")
        self.root.after(1500, lambda: self.copy_btn.config(text="Copy"))
        self.status.set("Command copied. Paste it in a terminal.")

    def copy_selection(self, _event=None):
        """Cmd/Ctrl+C in the box: the selected part, or all of it. Never the box's last newline: pasted in a terminal it would run the command."""
        try:
            text = self.cmd_box.get("sel.first", "sel.last")
        except tk.TclError:  # nothing selected
            text = self.command
        self.to_clipboard(text.rstrip("\n"))
        return "break"

    def refresh(self):
        self.job = None
        self.show_command()
        if self.rgb is None:
            return
        self.canvas.config(cursor="watch")
        self.root.update_idletasks()
        try:
            self.result = core.process(self.rgb, self.collect(), self.bg, self.orig_size)
        finally:
            self.on_tool()
        self.render()
        o = self.opts
        ink = int(sum(layer.mask.sum() for layer in self.result.layers))
        self.status.set(
            f"{os.path.basename(self.path)}  {self.result.size[0]}×{self.result.size[1]}px   "
            f"{len(self.result.layers)} layer(s), {ink} px   erased {len(o.erase_boxes)} box(es), {len(o.key_colors)} colour(s)"
        )

    def reset_settings(self):
        d = core.Options()
        self.mode.set("color")
        self.auto.set(True)
        self.thr.set(128)
        self.invert.set(False)
        self.ncolors.set(8)
        self.edge.set(40)
        self.dist.set(30)
        self.transparent.set(False)
        self.simplify.set(d.simplify)
        self.smooth.set(True)
        self.auto_wm.set(True)
        self.tol.set(40)
        self.ink = "#000000"
        self.ink_btn.config(bg=self.ink)
        for fn in self.slider_sync:
            fn()
        self.on_mode()
        self.on_auto()

    def toggle_view(self):
        self.view.set("original" if self.view.get() == "result" else "result")
        self.render()

    def on_hover(self, e):
        if self.rgb is None:
            return
        x, y = self.to_image(e)
        if self.inside(x, y):
            r, g, b = (int(v) for v in self.rgb[y, x])
            self.pointer.set(f"{x}, {y}   #{r:02x}{g:02x}{b:02x}")
        else:
            self.pointer.set("")

    def draw_hint(self):
        if self.rgb is not None:
            return
        cw, ch = self.view_size()
        self.canvas.delete("hint")
        self.canvas.create_text(
            cw / 2, ch / 2, fill="#bbbbbb", font=("TkDefaultFont", 14), justify="center", tags="hint",
            text="Open an image to start\n(Open image…  or  Ctrl/Cmd+O)",
        )

    def on_mode(self):
        if self.mode.get() == "line":
            self.color_box.pack_forget()
            self.line_box.pack(fill="x", after=self.line_box.master.winfo_children()[0])
        else:
            self.line_box.pack_forget()
            self.color_box.pack(fill="x", after=self.line_box.master.winfo_children()[0])
        self.schedule()

    def on_auto(self):
        self.thr_scale.state(["disabled"] if self.auto.get() else ["!disabled"])
        self.schedule()

    def on_tool(self):
        self.canvas.config(cursor={"pan": "fleur", "erase": "crosshair", "pick": "tcross"}[self.tool.get()])

    def pick_ink(self):
        _, hexv = colorchooser.askcolor(color=self.ink, title="Line colour")
        if hexv:
            self.ink = hexv
            self.ink_btn.config(bg=hexv)
            self.schedule()

    # ---------- file ----------
    def open_image(self):
        path = filedialog.askopenfilename(title="Open image", filetypes=FILETYPES)
        if path:
            self.load(path)

    def load(self, path: str):
        try:
            rgb, orig = core.load_image_ex(path)
        except Exception as exc:  # unreadable file
            messagebox.showerror("Cannot open image", str(exc))
            return
        self.rgb, self.path, self.orig_size = rgb, os.path.abspath(path), orig
        self.dest = ""
        self.bg = core.estimate_background(rgb)
        self.opts.erase_boxes.clear()
        self.opts.key_colors.clear()
        self.rebuild_swatches()
        self.root.title(f"Image to SVG - {os.path.basename(path)}")
        self.refresh()
        self.root.update_idletasks()
        self.fit()

    def save_svg(self):
        if self.rgb is None:
            messagebox.showinfo("Save SVG", "Open an image first.")
            return
        suggested = self.dest or cli.default_output(self.path)
        out = filedialog.asksaveasfilename(
            title="Save SVG", defaultextension=".svg", initialfile=os.path.basename(suggested), initialdir=os.path.dirname(suggested),
            filetypes=[("SVG", "*.svg")],
        )
        if not out:
            return
        self.dest = out
        self.show_command()
        self.status.set("Tracing…")
        self.root.update_idletasks()
        opts = self.collect()
        svg, stats = core.build_svg(core.process(self.rgb, opts, self.bg, self.orig_size), opts)
        with open(out, "w", encoding="utf-8") as fh:
            fh.write(svg)
        self.status.set(f"Saved {os.path.basename(out)}: {stats['layers']} layer(s), {stats['nodes']} points, {stats['bytes'] // 1024 + 1} KB")

    # ---------- watermark marks ----------
    def rebuild_swatches(self):
        for child in self.swatches.winfo_children():
            child.destroy()
        for color in self.opts.key_colors:
            hexv = core.rgb_to_hex(color)
            sw = tk.Label(self.swatches, bg=hexv, width=3, relief="solid", borderwidth=1, cursor="hand2")
            sw.pack(side="left", padx=2, pady=2)
            sw.bind("<Button-1>", lambda _e, c=color: self.drop_color(c))

    def drop_color(self, color):
        self.opts.key_colors.remove(color)
        self.rebuild_swatches()
        self.refresh()

    def undo_mark(self):
        if self.opts.erase_boxes:
            self.opts.erase_boxes.pop()
        elif self.opts.key_colors:
            self.opts.key_colors.pop()
            self.rebuild_swatches()
        self.refresh()

    def clear_marks(self):
        self.opts.erase_boxes.clear()
        self.opts.key_colors.clear()
        self.rebuild_swatches()
        self.refresh()

    # ---------- canvas ----------
    def view_size(self) -> tuple[int, int]:
        return max(self.canvas.winfo_width(), 50), max(self.canvas.winfo_height(), 50)

    def to_image(self, event) -> tuple[int, int]:
        cw, ch = self.view_size()
        return int((event.x - cw / 2) / self.zoom + self.cx), int((event.y - ch / 2) / self.zoom + self.cy)

    def to_screen(self, x: float, y: float) -> tuple[float, float]:
        cw, ch = self.view_size()
        return (x - self.cx) * self.zoom + cw / 2, (y - self.cy) * self.zoom + ch / 2

    def inside(self, x, y) -> bool:
        return self.rgb is not None and 0 <= x < self.rgb.shape[1] and 0 <= y < self.rgb.shape[0]

    def on_press(self, e):
        if self.rgb is None:
            return
        tool = self.tool.get()
        if tool == "pan":
            self.pan = (e.x, e.y, self.cx, self.cy)
        elif tool == "erase":
            self.drag = self.to_image(e)
        elif tool == "pick":
            x, y = self.to_image(e)
            if self.inside(x, y):
                patch = self.rgb[max(y - 1, 0):y + 2, max(x - 1, 0):x + 2].reshape(-1, 3)
                color = tuple(int(v) for v in patch.mean(axis=0))
                if color not in self.opts.key_colors:
                    self.opts.key_colors.append(color)  # type: ignore[arg-type]
                    self.rebuild_swatches()
                    self.refresh()

    def on_motion(self, e):
        tool = self.tool.get()
        if tool == "pan" and self.pan and self.rgb is not None:
            x0, y0, cx0, cy0 = self.pan
            h, w = self.rgb.shape[:2]
            self.cx = min(max(cx0 - (e.x - x0) / self.zoom, 0), w)
            self.cy = min(max(cy0 - (e.y - y0) / self.zoom, 0), h)
            self.render()
        elif tool == "erase" and self.drag:
            x0, y0 = self.drag
            x1, y1 = self.to_image(e)
            self.canvas.delete("drag")
            sx0, sy0 = self.to_screen(x0, y0)
            sx1, sy1 = self.to_screen(x1, y1)
            self.canvas.create_rectangle(sx0, sy0, sx1, sy1, outline="#ff3b30", width=2, dash=(4, 3), tags="drag")

    def on_release(self, e):
        if self.tool.get() == "erase" and self.drag and self.rgb is not None:
            x0, y0 = self.drag
            x1, y1 = self.to_image(e)
            self.drag = None
            self.canvas.delete("drag")
            h, w = self.rgb.shape[:2]
            box = (max(min(x0, x1), 0), max(min(y0, y1), 0), min(max(x0, x1), w), min(max(y0, y1), h))
            if box[2] - box[0] >= 2 and box[3] - box[1] >= 2:
                self.opts.erase_boxes.append(box)
                self.refresh()

    def wheel_zoom(self, e):
        # macOS reports small deltas (1..10), Windows reports multiples of 120
        steps = e.delta / 120 if abs(e.delta) >= 120 else e.delta / 3
        self.zoom_by(1.1 ** max(-3.0, min(3.0, steps)))

    def zoom_by(self, factor: float):
        """Zoom around the viewport centre."""
        self.set_zoom(self.zoom * factor)

    def fit(self):
        if self.rgb is None:
            return
        h, w = self.rgb.shape[:2]
        cw, ch = self.view_size()
        self.cx, self.cy = w / 2, h / 2
        self.set_zoom(min(cw / w, ch / h, 1.0) * 0.98)

    def actual_size(self):
        """100%: one image pixel per screen pixel, image centred."""
        if self.rgb is None:
            return
        h, w = self.rgb.shape[:2]
        self.cx, self.cy = w / 2, h / 2
        self.set_zoom(1.0)

    def set_zoom(self, z: float):
        self.zoom = max(0.05, min(z, 16.0))
        self.zoom_label.config(text=f"{self.zoom * 100:.0f}%")
        self.render()

    def schedule_render(self):
        if self.rgb is None:
            self.draw_hint()
            return
        if self.redraw_job:
            self.root.after_cancel(self.redraw_job)
        self.redraw_job = self.root.after(60, self.render)

    def render(self):
        """Draw only the visible part of the image, centred on (cx, cy)."""
        self.redraw_job = None
        if self.rgb is None:
            self.draw_hint()
            return
        if self.view.get() == "original":
            arr = self.rgb.copy()
            if self.result is not None:
                red = self.result.removed
                arr[red] = (arr[red] * 0.4 + np.array([255, 59, 48]) * 0.6).astype(np.uint8)
            img = Image.fromarray(arr)
        elif self.result is not None:
            img = core.preview_image(self.result)
        else:
            return
        z = self.zoom
        w, h = img.size
        cw, ch = self.view_size()
        c = self.canvas
        c.delete("all")
        # visible image rectangle, clipped to the image
        ix0 = max(int(np.floor(self.cx - cw / (2 * z))), 0)
        iy0 = max(int(np.floor(self.cy - ch / (2 * z))), 0)
        ix1 = min(int(np.ceil(self.cx + cw / (2 * z))), w)
        iy1 = min(int(np.ceil(self.cy + ch / (2 * z))), h)
        if ix1 > ix0 and iy1 > iy0:
            crop = img.crop((ix0, iy0, ix1, iy1))
            size = (max(1, round((ix1 - ix0) * z)), max(1, round((iy1 - iy0) * z)))
            crop = crop.resize(size, Image.NEAREST if z >= 2 else Image.BILINEAR)
            self.photo = ImageTk.PhotoImage(crop)
            sx, sy = self.to_screen(ix0, iy0)
            c.create_image(round(sx), round(sy), image=self.photo, anchor="nw")
        for x0, y0, x1, y1 in self.opts.erase_boxes:
            a0, b0 = self.to_screen(x0, y0)
            a1, b1 = self.to_screen(x1, y1)
            c.create_rectangle(a0, b0, a1, b1, outline="#ff3b30", width=2)


def run(path: str | None = None):
    root = tk.Tk()
    app = App(root)
    if path:
        root.after(100, lambda: app.load(path))
    root.mainloop()
