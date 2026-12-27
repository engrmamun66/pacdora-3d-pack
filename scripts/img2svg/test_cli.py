"""Run: python3 -m pytest scripts/img2svg  (or python3 scripts/img2svg/test_cli.py)"""

import contextlib
import io
import os
import shlex
import sys
import tempfile
import types

from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(__file__))
import cli  # noqa: E402
import core  # noqa: E402


def make_image(path: str, size=(90, 60)) -> str:
    im = Image.new("RGB", size, "white")
    ImageDraw.Draw(im).line((8, size[1] // 2, size[0] - 8, size[1] // 2), fill=(30, 60, 160), width=3)
    im.save(path)
    return path


def run(argv):
    """cli.main with its output caught: (exit code, stdout, stderr)."""
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = cli.main(argv)
    return code, out.getvalue(), err.getvalue()


def names(folder: str) -> list[str]:
    return sorted(os.listdir(folder))


# the settings each mode uses (the rest is left out of the command, like in the window)
COMMON = ("mode", "simplify", "smooth", "min_area", "key_colors", "key_tolerance", "erase_boxes")
BY_MODE = {
    "color": COMMON + ("colors", "edge", "ink_distance", "transparent", "auto_watermark", "bridge"),
    "line": COMMON + ("threshold", "invert", "ink_color"),
}
SETTINGS = [
    core.Options(colors=8),
    core.Options(
        colors=9, edge=0.26, ink_distance=45, simplify=3.0, smooth=False, transparent=True, auto_watermark=False, bridge=0, min_area=12,
        key_colors=[(200, 200, 215), (10, 20, 30)], key_tolerance=33, erase_boxes=[(1, 2, 30, 40), (5, 6, 7, 8)],
    ),
    core.Options(mode="line", threshold=100, invert=True, ink_color="#336699", simplify=0.0),
    core.Options(mode="line", key_colors=[(255, 0, 128)], erase_boxes=[(0, 0, 9, 9)]),
]


def test_command_repeats_the_settings():
    src, dst = "/tmp/my shots/it's here.png", "/tmp/out dir/it's here.svg"
    for opts in SETTINGS:
        tokens = shlex.split(cli.command_line(opts, src, dst))
        assert tokens[0] == cli.RUN_SH and tokens[-2:] == [src, dst], tokens
        args = cli.parse_args(tokens[1:])
        assert args.paths == [src, dst]
        back = cli.options_from_args(args)
        for name in BY_MODE[opts.mode]:
            assert getattr(back, name) == getattr(opts, name), (name, getattr(back, name), getattr(opts, name))
        assert ("--colors" in tokens) == (opts.mode == "color")  # line art has no colour count


def test_command_gives_the_same_svg_as_the_settings():
    with tempfile.TemporaryDirectory() as tmp:
        im = Image.new("RGB", (160, 100), "white")
        d = ImageDraw.Draw(im)
        d.line((10, 40, 150, 40), fill=(200, 40, 40), width=4)
        d.line((10, 70, 150, 70), fill=(40, 60, 200), width=3)
        d.text((50, 20), "MARK", fill=(205, 205, 210))
        src = os.path.join(tmp, "a.png")
        im.save(src)
        opts = core.Options(colors=4, edge=0.3, simplify=1.5, key_colors=[(205, 205, 210)], key_tolerance=20, erase_boxes=[(0, 0, 20, 20)])
        args = cli.parse_args(shlex.split(cli.command_line(opts, src))[1:])
        assert core.convert(src, opts)[0] == core.convert(src, cli.options_from_args(args))[0]


def test_command_ends_with_image_and_svg():
    o = core.Options()
    assert shlex.split(cli.command_line(o, "/x/y/shot.2.png"))[-2:] == ["/x/y/shot.2.png", "/x/y/shot.2.svg"]  # no output: next to the image
    assert shlex.split(cli.command_line(o, "/x/y/shot.png", "/z/mine.svg"))[-2:] == ["/x/y/shot.png", "/z/mine.svg"]
    assert shlex.split(cli.command_line(o))[-2:] == ["in.png", "out.svg"]  # no image yet
    assert cli.default_output("/a/noext") == "/a/noext.svg"


def test_images_go_next_to_themselves_without_an_output():
    with tempfile.TemporaryDirectory() as tmp:
        make_image(os.path.join(tmp, "a.png"))
        make_image(os.path.join(tmp, "b.JPG"))
        os.mkdir(os.path.join(tmp, "sub"))
        make_image(os.path.join(tmp, "sub", "c.png"))
        with open(os.path.join(tmp, "notes.txt"), "w") as fh:
            fh.write("not an image")
        code, out, err = run([os.path.join(tmp, "*")])
        assert code == 0, err
        assert names(tmp) == ["a.png", "a.svg", "b.JPG", "b.svg", "notes.txt", "sub"], names(tmp)
        assert "2 written, 0 failed" in out
        code, _, err = run([os.path.join(tmp, "**", "*.png")])  # sub-folders too
        assert code == 0 and names(os.path.join(tmp, "sub")) == ["c.png", "c.svg"], err


def test_output_can_be_a_file_a_folder_or_a_pattern():
    with tempfile.TemporaryDirectory() as tmp:
        src = os.path.join(tmp, "in")
        os.mkdir(src)
        make_image(os.path.join(src, "a.png"))
        make_image(os.path.join(src, "b.png"))
        pattern = os.path.join(src, "*.png")
        assert run([pattern, os.path.join(tmp, "star", "*.svg")])[0] == 0  # the folder is made
        assert names(os.path.join(tmp, "star")) == ["a.svg", "b.svg"]
        assert run([pattern, os.path.join(tmp, "slash") + "/"])[0] == 0
        assert names(os.path.join(tmp, "slash")) == ["a.svg", "b.svg"]
        os.mkdir(os.path.join(tmp, "there"))
        assert run(["-o", os.path.join(tmp, "there"), pattern])[0] == 0  # existing folder, no slash needed
        assert names(os.path.join(tmp, "there")) == ["a.svg", "b.svg"]
        assert run([os.path.join(src, "a.png"), os.path.join(tmp, "one.svg")])[0] == 0
        assert os.path.exists(os.path.join(tmp, "one.svg"))
        svg = open(os.path.join(tmp, "one.svg")).read()
        assert svg == open(os.path.join(tmp, "star", "a.svg")).read()  # the same settings give the same file


def test_one_output_file_for_several_images_is_refused():
    with tempfile.TemporaryDirectory() as tmp:
        make_image(os.path.join(tmp, "a.png"))
        make_image(os.path.join(tmp, "b.png"))
        code, _, err = run([os.path.join(tmp, "*.png"), os.path.join(tmp, "all.svg")])
        assert code == 2 and "one output file" in err, err
        assert names(tmp) == ["a.png", "b.png"]  # nothing written


def test_two_images_with_one_name_would_clash():
    with tempfile.TemporaryDirectory() as tmp:
        make_image(os.path.join(tmp, "a.png"))
        make_image(os.path.join(tmp, "a.jpg"))
        code, _, err = run([os.path.join(tmp, "*")])
        assert code == 2 and "would both write" in err, err
        assert names(tmp) == ["a.jpg", "a.png"]


def test_output_never_replaces_the_image():
    with tempfile.TemporaryDirectory() as tmp:
        src = make_image(os.path.join(tmp, "a.png"))
        code, _, err = run(["-o", src, src])
        assert code == 2 and "replace the image" in err, err
        Image.open(src).verify()  # still a picture


def test_bad_image_is_reported_and_the_rest_is_converted():
    with tempfile.TemporaryDirectory() as tmp:
        make_image(os.path.join(tmp, "good.png"))
        with open(os.path.join(tmp, "bad.png"), "w") as fh:
            fh.write("no picture")
        code, out, err = run([os.path.join(tmp, "*.png")])
        assert code == 1 and "bad.png" in err and "1 written, 1 failed" in out, (out, err)
        assert names(tmp) == ["bad.png", "good.png", "good.svg"]


def test_missing_image_and_empty_pattern_are_errors():
    with tempfile.TemporaryDirectory() as tmp:
        code, _, err = run([os.path.join(tmp, "*.png")])
        assert code == 2 and "no image matches" in err, err
        code, _, err = run([os.path.join(tmp, "nope.png"), os.path.join(tmp, "nope.svg")])
        assert code == 2 and "no such file" in err, err
        code, _, err = run([tmp, os.path.join(tmp, "x.svg")])
        assert code == 2 and "is a folder" in err, err
        assert run(["-o", os.path.join(tmp, "x.svg")])[0] == 2  # an output but no image


def test_a_name_with_brackets_is_a_file_not_a_pattern():
    with tempfile.TemporaryDirectory() as tmp:
        src = make_image(os.path.join(tmp, "shot [1].png"))
        code, _, err = run([src, os.path.join(tmp, "out.svg")])
        assert code == 0 and os.path.exists(os.path.join(tmp, "out.svg")), err


def test_the_window_opens_only_for_no_image_or_one_plain_image():
    opened = []
    saved = sys.modules.get("gui")
    sys.modules["gui"] = types.SimpleNamespace(run=opened.append)
    try:
        with tempfile.TemporaryDirectory() as tmp:
            a = make_image(os.path.join(tmp, "a.png"))
            assert run([])[0] == 0 and opened == [None]
            assert run([a])[0] == 0 and opened == [None, a]
            assert run(["--mode", "line", a])[0] == 0 and opened[-1] == a  # settings do not stop the window
            before = len(opened)
            assert run([a, "-n"])[0] == 0  # -n: no window, SVG next to the image
            assert run([os.path.join(tmp, "*.png")])[0] == 0  # a pattern is a batch, even with one match
            assert run([a, os.path.join(tmp, "o.svg")])[0] == 0
            assert len(opened) == before, opened
            assert names(tmp) == ["a.png", "a.svg", "o.svg"]
    finally:
        if saved is None:
            del sys.modules["gui"]
        else:
            sys.modules["gui"] = saved


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
