# The embedded terminal's native library (see "Embedded terminal" in docs/interfaces.org): libghostty-vt, Ghostty's
# terminal emulation library (MIT), built for the phone from a pinned release, linked into June's JNI bridge
# (native/june_terminal_jni.cpp) as one libjuneterm.so. One file, because libghostty-vt's own shared library is named
# libghostty-vt.so.1, which an APK cannot carry, and leaves getauxval to a libc it does not link.
# Its sources and Zig are shared with the desktop's terminal (nix/ghostty.nix).
{
  lib,
  stdenv,
  callPackage,
  androidenv,
  zstd,
}: let
  pinned = callPackage ../nix/ghostty.nix {};
  inherit (pinned) version zig deps;
  ghostty = pinned.src;
  ndkVersion = "29.0.14206865";
  ndk = "${(androidenv.composeAndroidPackages {
    includeNDK = true;
    ndkVersions = [ndkVersion];
    includeEmulator = false;
    includeSystemImages = false;
  }).ndk-bundle}/libexec/android-sdk/ndk/${ndkVersion}";
in
  stdenv.mkDerivation {
    pname = "june-terminal-native";
    inherit version;
    src = ghostty;
    nativeBuildInputs = [zig zstd];
    dontConfigure = true;
    buildPhase = ''
      runHook preBuild
      export HOME=$TMPDIR ZIG_GLOBAL_CACHE_DIR=$TMPDIR/zig-global ZIG_LOCAL_CACHE_DIR=$TMPDIR/zig-local
      export ANDROID_NDK_HOME=${ndk}
      zig build --system ${deps} -Demit-lib-vt -Dlib-version-string=${version} -Dtarget=aarch64-linux-android \
        -Doptimize=ReleaseFast -Dsimd=false -Dstrip=true -p $TMPDIR/vt
      # Its wuffs stands in for a missing libc with a free that does nothing (pkg/wuffs/src/main.zig), which would win over
      # Android's here and leak every buffer the bridge frees.
      ${ndk}/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-objcopy --redefine-sym free=wuffs_free --redefine-sym calloc=wuffs_calloc \
        $TMPDIR/vt/lib/libghostty-vt.a
      ${ndk}/toolchains/llvm/prebuilt/linux-x86_64/bin/aarch64-linux-android33-clang++ -std=c++17 -O2 -fPIC -shared -Wall \
        -I$TMPDIR/vt/include ${./native/june_terminal_jni.cpp} $TMPDIR/vt/lib/libghostty-vt.a \
        -static-libstdc++ -llog -ljnigraphics -Wl,--no-undefined -Wl,--gc-sections -s \
        -Wl,-z,max-page-size=16384 -Wl,-z,common-page-size=16384 -o libjuneterm.so
      runHook postBuild
    '';
    installPhase = ''
      install -Dm755 libjuneterm.so $out/arm64-v8a/libjuneterm.so
      install -Dm644 LICENSE $out/LICENSE.ghostty
    '';
    meta.license = lib.licenses.mit;
  }
