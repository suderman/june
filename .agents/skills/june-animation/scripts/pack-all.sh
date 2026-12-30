#!/usr/bin/env bash
# pack-all.sh [all]: from the work folder, makes a sheet of every movement and act that is drawn and has none yet, or of every one again.
S=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); export OMP_NUM_THREADS=2
for d in run2/*--*; do l=${d#run2/}; a=${l%%--*}; r=${l#*--}; if [ "$a" = "${r%-*}" ]; then o=acts/$l.json n=32; else o=out/$l.json n=16; fi; [ -e "$d/node-17-$n.png" ] && { [ "${1:-}" = all ] || [ ! -e "$o" ]; } && echo "$l"; done | xargs -r -P2 -n6 python3 "$S/act.py"
