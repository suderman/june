#!/usr/bin/env bash
# setup.sh DIR: a work folder for drawing her in motion: its Python (env/bin/python3, with ImageMagick and ffmpeg beside it) and an empty art run.
# DIR must be outside Git and ~/org. Then, from DIR: export PATH=$PWD/env/bin:$PATH
set -euo pipefail
S=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); R=$(cd "$S/../../../.." && pwd); mkdir -p "$1"; cd "$1"
nix build --impure -o env --expr 'let p = (builtins.getFlake "nixpkgs").legacyPackages.${builtins.currentSystem}; in p.buildEnv { name = "june-animation"; paths = [ (p.python3.withPackages (q: [ q.numpy q.scipy q.pillow q.opencv4 ])) p.imagemagick p.ffmpeg p.nodejs ]; }'
[ -e "$R/node_modules" ] || echo "no node_modules in $R: run npm ci there, or use a checkout that has them"
[ -e run2/run.json ] || env/bin/node "$R/art/june-art.mjs" run init run2 --budget "${BUDGET:-300}" --group-limit "${GROUP_LIMIT:-60}" --watch ~/org/june/avatar
echo "ready: $PWD"
