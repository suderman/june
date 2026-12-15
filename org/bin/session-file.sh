# Where an agent session's own file is: the one lookup behind the boards and task sheets (src/said.ts, src/thread.ts),
# herdr-link and the dispatcher, so they cannot disagree (Jon, 2026-12-15: a Codex session June could not find).
#
# Read into a shell that has set a (claude, codex, pi, agy or opencode), s (a session ID, or - for none) and p (the
# PID of the program running it, or 0). It sets s to the session that program is at now, when that can be told, so
# /clear, a resume, a session started by hand or a wrong label still finds its file; and f to the real path of the
# file holding s, or to nothing. It looks in the harness home and in June account folders, which can keep their own.
# It uses the names A, R, c, f, i, j, l and n. POSIX sh without a single quote, since said.ts passes it to SSH in
# single quotes; whole-line comments are taken out first.
A="$HOME/.local/state/june/accounts"
R="[0-9a-f]\{8\}-[0-9a-f]\{4\}-[0-9a-f]\{4\}-[0-9a-f]\{4\}-[0-9a-f]\{12\}"
f=
[ -n "$s" ] || s=-
if [ "${p:-0}" != 0 ]; then
case $a in
claude)
# Claude names its session in sessions/PID.json.
for j in "$HOME/.claude/sessions/$p.json" "$A"/claude*/sessions/"$p.json"; do
[ -f "$j" ] || continue
c=$(sed -n "s/.*\"sessionId\":\"\([0-9a-f-]*\)\".*/\1/p" "$j")
[ -n "$c" ] && s=$c && break
done
;;
codex)
# Codex holds its rollout open, but usually hides its open files from everyone, its own user included. It also locks
# thread-writer-locks/SESSION.lock, and /proc/locks tells anyone which program holds which file, by inode.
c=$(ls -l "/proc/$p/fd" 2>/dev/null | sed -n "s/.*rollout-.*-\($R\)\.jsonl$/\1/p")
for i in $(sed -n "s/^[0-9]*: FLOCK .* $p [0-9a-f]*:[0-9a-f]*:\([0-9]*\) .*/\1/p" /proc/locks 2>/dev/null); do
c="$c $(ls -i "$HOME"/.codex/thread-writer-locks/*.lock "$A"/codex*/thread-writer-locks/*.lock 2>/dev/null | sed -n "s/^ *$i .*\/\($R\)\.lock$/\1/p" | head -n 1)"
done
# It can hold several: those of its subagents, and one it was at before. The newest written that is no subagent is its own.
n=
for i in $c; do
[ -n "$n" ] || s=$i
n="$n $(ls "$HOME"/.codex/sessions/*/*/*/rollout-*-"$i".jsonl "$A"/codex*/sessions/*/*/*/rollout-*-"$i".jsonl 2>/dev/null) /dev/null"
done
for j in $([ -z "$n" ] || ls -t $n 2>/dev/null | grep "rollout-"); do
head -n 1 "$j" | grep -q "\"parent_thread_id\":\"" && continue
s=$(echo "$j" | sed "s/.*-\($R\)\.jsonl$/\1/")
break
done
;;
agy)
# agy opens its conversation only to write, but holds open its log, which names each one the user writes to.
l=$(ls -l "/proc/$p/fd" 2>/dev/null | sed -n "s/.* -> \(.*\/cli-[0-9_]*\.log\)$/\1/p" | head -n 1)
c=
[ -z "$l" ] || c=$(grep -o "Sending user message to conversation $R" "$l" | tail -n 1 | sed "s/.* //")
[ -z "$c" ] || s=$c
;;
esac
fi
if [ "$s" != - ]; then
case $a in
claude) f=$(ls -t "$HOME"/.claude/projects/*/"$s".jsonl "$A"/claude*/projects/*/"$s".jsonl 2>/dev/null | head -n 1);;
codex) f=$(ls -t "$HOME"/.codex/sessions/*/*/*/rollout-*-"$s".jsonl "$A"/codex*/sessions/*/*/*/rollout-*-"$s".jsonl 2>/dev/null | head -n 1);;
pi) f=$(ls -t "$HOME"/.pi/agent/sessions/*/*_"$s".jsonl "$HOME"/.local/state/pi/sessions/*/*_"$s".jsonl "$A"/pi*/sessions/*/*_"$s".jsonl 2>/dev/null | head -n 1);;
agy) f=$(ls -t "$HOME"/.gemini/antigravity-cli/conversations/"$s".db "$A"/agy*/conversations/"$s".db 2>/dev/null | head -n 1);;
# OpenCode keeps every session in one database, which all its accounts share.
opencode) [ ! -s "$HOME/.local/share/opencode/opencode.db" ] || f=$HOME/.local/share/opencode/opencode.db;;
esac
fi
# One file seen through the links of several account folders is named once, where it really is.
[ -z "$f" ] || f=$(readlink -f "$f")
