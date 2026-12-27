# june-pocket-voice: the worker behind June's local Pocket TTS voice (src/pocket.py, src/pocket.ts). The model and the
# voice reference are private files named by its config, never part of this package.
{
  writeShellApplication,
  python3,
}:
writeShellApplication {
  name = "june-pocket-voice";
  text = ''exec ${python3.withPackages (p: [p.numpy p.onnxruntime p.sentencepiece])}/bin/python3 -I ${../src/pocket.py} "$@"'';
}
