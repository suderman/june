# june-hearing: the desktop's microphone and speech recognition (src/hearing.py). The model is a folder named by its config,
# never part of this package.
{
  writeShellApplication,
  python3,
  pipewire,
}:
writeShellApplication {
  name = "june-hearing";
  runtimeInputs = [pipewire];
  text = ''exec ${python3.withPackages (p: [p.numpy p.sherpa-onnx])}/bin/python3 -I ${../src/hearing.py} "$@"'';
}
