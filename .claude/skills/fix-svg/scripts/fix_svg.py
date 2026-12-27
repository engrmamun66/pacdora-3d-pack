#!/usr/bin/env python3
"""Fix SVG files copied from a browser DOM. Usage: fix_svg.py <file-name|path|glob|regex>"""
import glob
import os
import re
import sys
from xml.dom import minidom

ATTRS = r"""(?:"[^"]*"|'[^']*'|[^'">])*?"""
IMAGE = re.compile(
    rf"<image(?=[\s/>]){ATTRS}(?:/>|>(?:(?:(?!<image[\s/>]).)*?</image\s*>)?)", re.S
)
VOID = re.compile(rf"<(input|br|hr|img)(?=[\s/>])({ATTRS})\s*/?>", re.S)
VOID_END = re.compile(r"</(?:input|br|hr|img)\s*>")
CSS_VAR = re.compile(r"var\(\s*(--[\w-]+)\s*(?:,\s*([^()]+?)\s*)?\)")
COLORS = {"--primary-color": "#731eff", "--secondary-background-active": "#f1e8ff"}
SKIP_DIRS = {"node_modules", ".git", ".next", "out", "dist"}


def resolve(arg):
    """One argument: existing file or folder, bare name, glob, then regex."""
    if os.path.isfile(arg):
        return [arg]
    if os.path.isdir(arg):
        return sorted(glob.glob(os.path.join(glob.escape(arg), "*.svg")))
    if os.sep not in arg:
        name = arg if arg.lower().endswith(".svg") else arg + ".svg"
        path = os.path.join("assets", "svg", name)
        if os.path.isfile(path):
            return [path]
    found = sorted(p for p in glob.glob(arg, recursive=True) if p.lower().endswith(".svg"))
    if found:
        return found
    try:
        pattern = re.compile(arg)
    except re.error:
        return []
    for root, dirs, files in os.walk("."):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for f in files:
            path = os.path.relpath(os.path.join(root, f))
            if f.lower().endswith(".svg") and pattern.search(path):
                found.append(path)
    return sorted(found)


def fix(text):
    counts = {}
    text, counts["image removed"] = IMAGE.subn("", text)

    closed = 0

    def close(m):
        nonlocal closed
        attrs = m.group(2).rstrip()
        if m.group(0).endswith("/>"):
            return m.group(0)
        closed += 1
        return f"<{m.group(1)}{attrs} />"

    text = VOID.sub(close, text)
    text = VOID_END.sub("", text)
    counts["tags closed"] = closed

    replaced = 0

    def color(m):
        nonlocal replaced
        value = COLORS.get(m.group(1)) or m.group(2)
        if not value:
            return m.group(0)
        replaced += 1
        return value

    text = CSS_VAR.sub(color, text)
    counts["css vars replaced"] = replaced

    text, counts["&nbsp; replaced"] = re.subn("&nbsp;", "&#160;", text)
    return text, counts


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    files = resolve(sys.argv[1])
    if not files:
        sys.exit(f"No SVG file matches: {sys.argv[1]}")

    failed = 0
    for path in files:
        with open(path, encoding="utf-8", newline="") as f:
            original = f.read()
        text, counts = fix(original)
        try:
            minidom.parseString(text.encode("utf-8"))
        except Exception as e:
            failed += 1
            print(f"FAIL {path}: still invalid XML, file not changed: {e}")
            continue
        summary = ", ".join(f"{k}: {v}" for k, v in counts.items() if v)
        if text == original:
            print(f"OK   {path}: nothing to fix")
        else:
            with open(path, "w", encoding="utf-8", newline="") as f:
                f.write(text)
            print(f"FIX  {path}: {summary}")
        left = sorted({m.group(1) for m in CSS_VAR.finditer(text)})
        if left:
            print(f"     unknown CSS vars left: {', '.join(left)}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
