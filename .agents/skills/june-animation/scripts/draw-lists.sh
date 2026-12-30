#!/usr/bin/env bash
# draw-lists.sh LIST...: from the work folder, draws LIST.json after LIST.json; a list may grow while an earlier one is drawn. Stop it with a file named stop.
S=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); export OMP_NUM_THREADS=2
for l in "$@"; do [ -e "$l.json" ] && [ ! -e stop ] && python3 "$S/all.py" "$l.json" >> "$l.log" 2>&1; done
