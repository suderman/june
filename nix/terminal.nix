# The desktop's embedded terminal (see "Embedded terminal" in docs/interfaces.org): libghostty-vt, Ghostty's terminal
# emulation library (MIT), built for this machine from the phone's pinned release (ghostty.nix), and June's QML module
# around it (desktop/native), JuneTerminal. Built against the Qt Quickshell runs on; the june-desktop wrapper puts
# lib/qt-6/qml on the import path.
{
  lib,
  stdenv,
  callPackage,
  cmake,
  qt6,
}: let
  pinned = callPackage ./ghostty.nix {};
  vt = stdenv.mkDerivation {
    pname = "ghostty-vt";
    inherit (pinned) version src;
    nativeBuildInputs = [pinned.zig];
    dontConfigure = true;
    # Baseline x86_64, not this machine's CPU; SIMD off, as on the phone, so it needs no C++ runtime of its own.
    buildPhase = ''
      runHook preBuild
      export HOME=$TMPDIR ZIG_GLOBAL_CACHE_DIR=$TMPDIR/zig-global ZIG_LOCAL_CACHE_DIR=$TMPDIR/zig-local
      zig build --system ${pinned.deps} -Demit-lib-vt -Dlib-version-string=${pinned.version} -Dtarget=x86_64-linux-gnu \
        -Doptimize=ReleaseFast -Dsimd=false -p $out
      install -Dm644 LICENSE $out/share/licenses/ghostty-vt/LICENSE
      runHook postBuild
    '';
    dontInstall = true;
    meta.license = lib.licenses.mit;
  };
in
  stdenv.mkDerivation {
    pname = "june-terminal";
    inherit (pinned) version;
    src = lib.fileset.toSource {
      root = ../desktop/native;
      fileset = lib.fileset.unions [../desktop/native/CMakeLists.txt ../desktop/native/terminal.h ../desktop/native/terminal.cpp];
    };
    nativeBuildInputs = [cmake];
    buildInputs = [qt6.qtbase qt6.qtdeclarative vt];
    dontWrapQtApps = true;
    passthru = {inherit vt;};
    meta.platforms = ["x86_64-linux"];
  }
