#!/usr/bin/env bash
# A recording for June's voice (JuneVoice.qml), which QML cannot read or play itself.
#
#   voice.sh read PATH  the sound in any audio or video file as base64: 24 kHz mono s16, at most 16 seconds of it, so one
#                       that is too long is told from one that just fits; exits 1 when there is no sound in it
#   voice.sh level PATH the same, brought to about the loudness June speaks at: Pocket copies how loud a recording is, and
#                       a quiet one would hardly be heard beside hers
#   voice.sh play       plays such base64 from standard input on the current output
set -uo pipefail
sound=(-nostdin -v quiet -t 16)
level=()
case ${1:-} in
read | level)
	[[ $1 == level ]] && level=(-af loudnorm=I=-17:TP=-1.5)
	# "file:" keeps a name from being taken for an address or an option.
	data=$(ffmpeg "${sound[@]}" -protocol_whitelist file -i "file:$2" "${level[@]}" -map 0:a:0 -ac 1 -ar 24000 -f s16le - | base64 -w0) && [[ -n $data ]] || exit 1
	printf '%s\n' "$data"
	;;
# In place of this script, so stopping it stops the sound.
play) exec pw-play --raw --rate 24000 --channels 1 --format s16 --media-role Communication - < <(base64 -d) ;;
*) echo "usage: voice.sh read PATH | voice.sh level PATH | voice.sh play" >&2; exit 2 ;;
esac
