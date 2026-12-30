#!/usr/bin/env bash
# setup.sh DIR: a work folder for the clankers' art: DIR/work has these tools, DIR/env what they need. DIR must be outside Git and ~/org.
set -euo pipefail
S=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); mkdir -p "$1/work/svg"; cd "$1"
nix build --impure -o env --expr 'let p = (builtins.getFlake "nixpkgs").legacyPackages.${builtins.currentSystem}; in p.buildEnv { name = "clanker-art"; paths = [ (p.python3.withPackages (q: [ q.numpy q.scipy q.pillow q.opencv4 ])) p.librsvg p.ffmpeg p.nodejs p.sway p.grim ]; ignoreCollisions = true; }'
cp "$S"/*.py "$S"/*.mjs "$S"/lab.* work/; cp "$S"/svg/*.svg work/svg/
for f in work/svg/*.svg; do env/bin/rsvg-convert "$f" -o "${f%.svg}.png"; done
echo "ready: $PWD/work"
