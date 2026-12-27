#!/usr/bin/env bash
# Start img2svg. Creates ./.venv on first run with a Python that has tkinter.
# Override the interpreter with: PYTHON=/path/to/python3 ./run.sh
# Relative image paths and patterns are read from the folder you run it in.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"

if [ ! -x "$here/.venv/bin/python" ]; then
  py=""
  for c in "${PYTHON:-}" /opt/anaconda3/bin/python3 /usr/local/bin/python3 /usr/bin/python3 python3; do
    [ -n "$c" ] || continue
    if "$c" -c "import tkinter" >/dev/null 2>&1; then py="$c"; break; fi
  done
  if [ -z "$py" ]; then
    echo "No Python with tkinter found. Run: brew install python-tk   (or set PYTHON=/path/to/python3)" >&2
    exit 1
  fi
  echo "Creating .venv with $py ..."
  "$py" -m venv "$here/.venv"
  "$here/.venv/bin/python" -m pip install --quiet --upgrade pip
  "$here/.venv/bin/python" -m pip install --quiet -r "$here/requirements.txt"
fi

exec "$here/.venv/bin/python" "$here/app.py" "$@"
