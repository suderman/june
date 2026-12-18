#!/usr/bin/env bash
# The desktop client's unsent draft on disk (draft.mjs), which QML cannot write itself: the words and attachments in the
# compose bar survive a restart and are never sent by themselves. Private to the user: the directory is 0700 and each
# file 0600, and every write goes to a temporary file renamed into place, so a crash leaves the old draft or the new one.
#
#   draft.sh put KEY       an attachment's base64 on stdin, kept as its bytes in files/KEY
#   draft.sh save KEY...   the draft's index (draft.mjs) on stdin, then attachments it no longer names are removed; an
#                          empty index removes the draft and every attachment
#   draft.sh load          `draft\tINDEX`, then `file\tKEY\tBASE64` for each kept attachment
#   draft.sh replies-save  the task sheets' unsent replies (draft.mjs repliesIndex) on stdin; empty removes them
#   draft.sh replies-load  those replies as saved, or nothing
#
# The draft lives in ${XDG_STATE_HOME:-~/.local/state}/june-desktop/draft/, or JUNE_DESKTOP_DRAFT when set (tests).
set -euo pipefail
umask 077

base=${XDG_STATE_HOME:-$HOME/.local/state}/june-desktop
dir=${JUNE_DESKTOP_DRAFT:-$base/draft}
files=$dir/files
index=$dir/draft.json
replies=$dir/replies.json

valid() { [[ $1 =~ ^[A-Za-z0-9_-]{1,64}$ ]]; }

prepare() {
	mkdir -p -- "$files"
	if [[ -z ${JUNE_DESKTOP_DRAFT:-} ]]; then chmod 700 -- "$base"; fi
	chmod 700 -- "$dir" "$files"
}

# Move a finished temporary file into place, on disk first so a crash cannot leave it empty.
commit() {
	chmod 600 -- "$1"
	sync -- "$1"
	mv -f -- "$1" "$2"
}

put() {
	local key=${1:-} tmp
	valid "$key" || { echo "draft.sh: bad key" >&2; exit 2; }
	prepare
	tmp=$(mktemp -p "$files" ".put.XXXXXX")
	if ! base64 -d >"$tmp"; then rm -f -- "$tmp"; echo "draft.sh: not base64" >&2; exit 1; fi
	commit "$tmp" "$files/$key"
}

save() {
	local key tmp f name
	local -A keep=()
	for key; do
		valid "$key" || { echo "draft.sh: bad key" >&2; exit 2; }
		keep[$key]=1
	done
	prepare
	tmp=$(mktemp -p "$dir" ".save.XXXXXX")
	cat >"$tmp"
	if [[ -s $tmp ]]; then commit "$tmp" "$index"; else rm -f -- "$tmp" "$index"; fi
	for f in "$files"/* "$files"/.put.* "$dir"/.save.*; do
		[[ -e $f ]] || continue
		name=$(basename -- "$f")
		# The client runs one put or save at a time, so any other temporary file was left by a crash.
		[[ $f == "$files/$name" && -n ${keep[$name]:-} ]] && continue
		rm -f -- "$f"
	done
}

load() {
	local f name
	[[ -f $index ]] || exit 0
	printf 'draft\t'
	tr -d '\n' <"$index"
	printf '\n'
	for f in "$files"/*; do
		[[ -f $f ]] || continue
		name=$(basename -- "$f")
		valid "$name" || continue
		printf 'file\t%s\t' "$name"
		base64 -w0 -- "$f"
		printf '\n'
	done
}

replies_save() {
	local tmp
	prepare
	tmp=$(mktemp -p "$dir" ".replies.XXXXXX")
	cat >"$tmp"
	if [[ -s $tmp ]]; then commit "$tmp" "$replies"; else rm -f -- "$tmp" "$replies"; fi
}

replies_load() {
	[[ -f $replies ]] || exit 0
	cat -- "$replies"
}

case ${1:-} in
put) shift; put "$@" ;;
save) shift; save "$@" ;;
load) load ;;
replies-save) replies_save ;;
replies-load) replies_load ;;
*) echo "usage: draft.sh put KEY | draft.sh save KEY... | draft.sh load | draft.sh replies-save | draft.sh replies-load" >&2; exit 2 ;;
esac
