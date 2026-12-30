#!/usr/bin/env bash
# PAGE=ACT,STATE:ACT,... lab.sh OUT FROM TO STEP: up to ten acts in June's own desktop player (the checkout in JUNE), alone on a private
# compositor, with the art in ../stage (promote.py stage): a picture at each time. Never on Jon's desktop.
set -u; O=$(cd "$(dirname "$0")" && pwd); JUNE=${JUNE:-$HOME/src/suderman/june}; out=$1; shift; mkdir -p "$out"
D=$(mktemp -d); chmod 700 $D; mkdir $D/{tree,home,rt}; chmod 700 $D/rt; cp -r $JUNE/desktop $JUNE/shared $D/tree/; cp $O/lab.qml $D/tree/desktop/lab.qml
printf 'output HEADLESS-1 resolution 1600x900\ndefault_border none\n' > $D/sway.conf
env -i HOME=$D/home PATH="$PATH" XDG_RUNTIME_DIR=$D/rt WLR_BACKENDS=headless WLR_RENDERER=gles2 WLR_LIBINPUT_NO_DEVICES=1 $O/../env/bin/sway -c $D/sway.conf > $D/sway.log 2>&1 & s=$!
for _ in {1..80}; do W=$(ls $D/rt | grep -m1 '^wayland-[0-9]*$'); [[ -n $W ]] && break; sleep .1; done
J=$(readlink -f "$(command -v june-desktop)"); QS=$(sed -n 's|^export PATH="\([^:]*\):.*|\1|p' "$J")/qs
eval "$(grep -E '^export (QML2_IMPORT_PATH|QT_PLUGIN_PATH)' "$J")"; export HOME=$D/home XDG_RUNTIME_DIR=$D/rt WAYLAND_DISPLAY=$W QT_QPA_PLATFORM=wayland LAB_MANIFEST=$O/../stage/manifest.json LAB_ART=$O/../stage LAB_PAGE=$PAGE DBUS_SESSION_BUS_ADDRESS=unix:path=/nonexistent
$QS -p $D/tree/desktop/lab.qml > $D/qs.log 2>&1 & q=$!
for _ in {1..60}; do [[ $($QS -p $D/tree/desktop/lab.qml ipc call lab ready 2>/dev/null) == true ]] && break; sleep .2; done; sleep 1.5
sleep 1; for t in $(seq -f %.4f $1 $3 $2); do $QS -p $D/tree/desktop/lab.qml ipc call lab at $t >/dev/null; sleep .02; $O/../env/bin/grim -t jpeg -q 92 "$out/$(printf %07.3f $t).jpg"; done
grep -iE 'error|warn' $D/qs.log | sed 's/\x1b\[[0-9;]*m//g' | sort | uniq -c | head -8 | cut -c1-220; kill $q $s 2>/dev/null; wait 2>/dev/null
