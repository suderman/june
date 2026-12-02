#!/usr/bin/env bash
# The desktop client's read cache on disk (readcache.mjs, ReadCache.qml): the last simple chat, the days list and days
# opened online, the agenda and the agents board, so they read offline. One file per pairing, named by a digest of the
# daemon's address and this device's token, never the token. Private to the user: the directory is 0700 and each file
# 0600, written to a temporary file renamed into place, so a crash leaves the old cache or the new one.
#
#   cache.sh save KEY    the cache (readcache.mjs) on stdin; an empty one removes it
#   cache.sh load KEY    the cache for KEY, after removing every other pairing's
#   cache.sh drop [KEY]  removes KEY's cache, or every cache
#
# The cache lives in ${XDG_STATE_HOME:-~/.local/state}/june-desktop/cache/, or JUNE_DESKTOP_CACHE when set (tests).
set -euo pipefail
umask 077

base=${XDG_STATE_HOME:-$HOME/.local/state}/june-desktop
dir=${JUNE_DESKTOP_CACHE:-$base/cache}
# The cache's own bound (readcache.mjs MAX_BYTES) with room to spare: anything larger is not this client's.
max=2200000

valid() { [[ $1 =~ ^[a-f0-9]{16,64}$ ]]; }

prepare() {
	mkdir -p -- "$dir"
	if [[ -z ${JUNE_DESKTOP_CACHE:-} ]]; then chmod 700 -- "$base"; fi
	chmod 700 -- "$dir"
}

save() {
	local key=${1:-} tmp
	valid "$key" || { echo "cache.sh: bad key" >&2; exit 2; }
	prepare
	tmp=$(mktemp -p "$dir" ".save.XXXXXX")
	cat >"$tmp"
	if [[ ! -s $tmp ]]; then rm -f -- "$tmp" "$dir/$key.json"; exit 0; fi
	if (($(stat -c %s -- "$tmp") > max)); then rm -f -- "$tmp"; echo "cache.sh: too large" >&2; exit 1; fi
	chmod 600 -- "$tmp"
	sync -- "$tmp"
	mv -f -- "$tmp" "$dir/$key.json"
}

load() {
	local key=${1:-} f
	valid "$key" || { echo "cache.sh: bad key" >&2; exit 2; }
	[[ -d $dir ]] || exit 0
	# Another pairing's cache, and what a crash left half-written, are of no use to this one.
	for f in "$dir"/* "$dir"/.save.*; do
		[[ -e $f ]] || continue
		[[ $f == "$dir/$key.json" ]] && continue
		rm -rf -- "$f"
	done
	f=$dir/$key.json
	[[ -f $f ]] || exit 0
	(($(stat -c %s -- "$f") <= max)) || { rm -f -- "$f"; exit 0; }
	tr -d '\n' <"$f"
	printf '\n'
}

drop() {
	local key=${1:-}
	if [[ -z $key ]]; then rm -rf -- "$dir"; exit 0; fi
	valid "$key" || { echo "cache.sh: bad key" >&2; exit 2; }
	rm -f -- "$dir/$key.json"
}

case ${1:-} in
save) shift; save "$@" ;;
load) shift; load "$@" ;;
drop) shift; drop "$@" ;;
*) echo "usage: cache.sh save KEY | cache.sh load KEY | cache.sh drop [KEY]" >&2; exit 2 ;;
esac
