# june-speech-cleanup: the noise filter kit's voice worker runs on each reply (src/speech-cleanup.c, src/synthesis.ts).
{
  runCommandCC,
  rnnoise,
}:
runCommandCC "june-speech-cleanup" {
  buildInputs = [rnnoise];
  meta.mainProgram = "june-speech-cleanup";
} ''
  mkdir -p $out/bin
  $CC -O2 -Wall -Wextra -Werror ${../src/speech-cleanup.c} -o $out/bin/june-speech-cleanup -lrnnoise -lm
''
