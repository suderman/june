#!/usr/bin/env bash
# pack-all.sh [all]: from the work folder, makes a sheet of every movement and act that is drawn and has none yet, or of every one again. WORKERS at a time (6), about 1.5 GB each.
S=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); export OMP_NUM_THREADS=1 NUMPY_MADVISE_HUGEPAGE=0 MALLOC_MMAP_THRESHOLD_=2000000000 MALLOC_TRIM_THRESHOLD_=4000000000
for d in run2/*--*; do l=${d#run2/}; a=${l%%--*}; r=${l#*--}; if [ "$a" = "${r%-*}" ]; then o=acts/$l.json n=32; else o=out/$l.json n=16; fi; [ -e "$d/node-17-$n.png" ] && { [ "${1:-}" = all ] || [ ! -e "$o" ]; } && echo "$l"; done | xargs -r -P"${WORKERS:-6}" -n1 python3 "$S/act.py"
