# shellcheck shell=bash
# Let June on the phone recognise speech (HearingService.kt): Parakeet's files, over adb straight into her private
# storage. default.nix wraps it as `nix run .#android-hearing`; test/android-hearing.test.ts runs it against a fake adb.
usage="Usage: android-hearing MODEL_FOLDER [-s SERIAL], or android-hearing --remove [-s SERIAL]"
uri=content://net.suderman.june.voice
model="${1:?$usage}"
shift
device=("$@")
call() {
  adb "${device[@]}" shell -n content call --uri "$uri" --method "$@" | tr -d '\r'
}
if [ "$model" = --remove ]; then
  call hearing-remove | grep -q done=true
  echo "Removed."
  exit
fi
# The order of Parakeet.FILES (Parakeet.kt), and what Parakeet.lacks refuses there.
files=(tokens.txt decoder.int8.onnx joiner.int8.onnx encoder.int8.onnx encoder.int8.weights)
for name in "${files[@]:0:4}"; do [ -r "$model/$name" ] || { echo "Missing $model/$name" >&2; exit 1; }; done
if [ ! -r "$model/encoder.int8.weights" ] && grep -aq encoder.int8.weights "$model/encoder.int8.onnx"; then
  echo "Missing $model/encoder.int8.weights, which its encoder needs" >&2
  exit 1
fi
if [ "$(stat -Lc %s "$model/encoder.int8.onnx")" -gt 200000000 ]; then
  echo "This encoder holds its weights itself, and the phone would read them all into memory. Use a model with encoder.int8.weights beside it." >&2
  exit 1
fi
call hearing-begin | grep -q done=true || { echo "June on the phone did not answer. Is this version installed?" >&2; exit 1; }
# Whatever ends this early takes back what was copied; beginning again does that. June's settings can too.
trap 'call hearing-begin > /dev/null || echo "Some files may be left on the phone. June'\''s settings can remove them." >&2' EXIT
digests=
for name in "${files[@]}"; do
  digest=
  if [ -r "$model/$name" ]; then
    echo "Sending $name"
    adb "${device[@]}" shell content write --uri "$uri/hearing/$name" < "$model/$name"
    digest=$(sha256sum < "$model/$name" | cut -d ' ' -f 1)
  fi
  digests="$digests,$digest"
done
if call hearing-commit --arg "${digests#,}" | grep -q done=true; then
  trap - EXIT
  echo "June on the phone can hear. Her microphone button shows while the field is empty."
else
  echo "The phone refused the files: a copy went wrong, or this model does not suit it." >&2
  exit 1
fi
