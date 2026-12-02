#!/usr/bin/env bash
# The desktop client's outbox on disk (outbox.mjs, OutboxKeeper.qml): what Jon sent and June has not yet shown, kept so it
# survives a restart. Private to the user: the directory is 0700 and each file 0600. Every write goes to a temporary file
# renamed into place, so a crash leaves the old list or the new one; each step holds a lock beside the list only for that
# step, never across a network call.
#
#   outbox.sh put ID KEY    an attachment's base64 on stdin, kept as its bytes in ID/KEY
#   outbox.sh save ID...    the list (outbox.mjs index) on stdin, then folders of entries it no longer names are removed;
#                           an empty list removes the list and every folder
#   outbox.sh load          `zone\tNAME`, `outbox\tLIST`, then `file\tID\tKEY\tBASE64` for each kept attachment
#
# The outbox lives in ${XDG_STATE_HOME:-~/.local/state}/june-desktop/outbox/, or JUNE_DESKTOP_OUTBOX when set (tests).
set -euo pipefail
umask 077

base=${XDG_STATE_HOME:-$HOME/.local/state}/june-desktop
dir=${JUNE_DESKTOP_OUTBOX:-$base/outbox}
index=$dir/queue.json

valid_id() { [[ $1 =~ ^out-[A-Za-z0-9-]{1,64}$ ]]; }
valid_key() { [[ $1 =~ ^[A-Za-z0-9_-]{1,64}$ ]]; }

prepare() {
	mkdir -p -- "$dir"
	if [[ -z ${JUNE_DESKTOP_OUTBOX:-} ]]; then chmod 700 -- "$base"; fi
	chmod 700 -- "$dir"
}

# The lock beside the list, held until this step exits. Without flock (not on PATH) the client's own one-at-a-time
# writer is the only guard, as for the draft.
lock() {
	exec 9>"$dir/.lock"
	if command -v flock >/dev/null; then flock 9; fi
}

# Move a finished temporary file into place, on disk first so a crash cannot leave it empty.
commit() {
	chmod 600 -- "$1"
	sync -- "$1"
	mv -f -- "$1" "$2"
}

put() {
	local id=${1:-} key=${2:-} tmp
	if ! valid_id "$id" || ! valid_key "$key"; then echo "outbox.sh: bad id or key" >&2; exit 2; fi
	prepare
	lock
	mkdir -p -- "$dir/$id"
	chmod 700 -- "$dir/$id"
	tmp=$(mktemp -p "$dir/$id" ".put.XXXXXX")
	if ! base64 -d >"$tmp"; then rm -f -- "$tmp"; echo "outbox.sh: not base64" >&2; exit 1; fi
	commit "$tmp" "$dir/$id/$key"
}

save() {
	local id tmp f name
	local -A keep=()
	for id; do
		valid_id "$id" || { echo "outbox.sh: bad id" >&2; exit 2; }
		keep[$id]=1
	done
	prepare
	lock
	tmp=$(mktemp -p "$dir" ".save.XXXXXX")
	cat >"$tmp"
	if [[ -s $tmp ]]; then commit "$tmp" "$index"; else rm -f -- "$tmp" "$index"; fi
	for f in "$dir"/* "$dir"/.save.*; do
		[[ -e $f ]] || continue
		name=$(basename -- "$f")
		[[ $f == "$index" ]] && continue
		if [[ -d $f ]]; then
			# A kept entry's folder loses only what a crash left half-written; the rest of a folder no entry names goes.
			if [[ -n ${keep[$name]:-} ]]; then rm -f -- "$f"/.put.*; continue; fi
			rm -rf -- "$f"
		else
			# The client runs one put or save at a time, so any other temporary file was left by a crash.
			rm -f -- "$f"
		fi
	done
}

load() {
	local f id key zone=${TZ:-}
	zone=${zone#:}
	if [[ -z $zone && -L /etc/localtime ]]; then zone=$(readlink /etc/localtime); zone=${zone#*zoneinfo/}; fi
	printf 'zone\t%s\n' "$zone"
	[[ -f $index ]] || exit 0
	printf 'outbox\t'
	tr -d '\n' <"$index"
	printf '\n'
	for f in "$dir"/out-*/*; do
		[[ -f $f ]] || continue
		key=$(basename -- "$f")
		id=$(basename -- "$(dirname -- "$f")")
		if ! valid_id "$id" || ! valid_key "$key"; then continue; fi
		printf 'file\t%s\t%s\t' "$id" "$key"
		base64 -w0 -- "$f"
		printf '\n'
	done
}

case ${1:-} in
put) shift; put "$@" ;;
save) shift; save "$@" ;;
load) load ;;
*) echo "usage: outbox.sh put ID KEY | outbox.sh save ID... | outbox.sh load" >&2; exit 2 ;;
esac
