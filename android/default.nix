# June's Android assistant, built with Gradle and the Android Gradle Plugin. Maven dependencies come from deps.json,
# recorded by `gradle.fetchDeps`: regenerate it after changing a dependency with
#   $(nix build .#android.mitmCache.updateScript --print-out-paths)
# The APK is unsigned; the install app signs it with the local debug key and installs it over adb.
{
  lib,
  stdenv,
  androidenv,
  gradle_9,
  jdk17_headless,
  esbuild,
  runCommand,
  imagemagick,
  google-fonts,
  nerd-fonts,
  writeShellApplication,
  android-tools,
  callPackage,
}: let
  platform = "37.0";
  buildTools = "37.0.0";
  sdk = androidenv.composeAndroidPackages {
    platformVersions = [platform];
    buildToolsVersions = [buildTools];
    includeEmulator = false;
    includeSystemImages = false;
  };
  home = "${sdk.androidsdk}/libexec/android-sdk";
  # The embedded terminal's native library: libghostty-vt inside June's JNI bridge (terminal.nix).
  juneterm = callPackage ./terminal.nix {};
  tools = "${home}/build-tools/${buildTools}";
  jdk = "${jdk17_headless}/lib/openjdk";

  # The desktop client's decision modules as one script for QuickJS (js/june.mjs), so the phone decides as the desktop does.
  decisions = let
    src = lib.fileset.toSource {
      root = ../.;
      fileset = lib.fileset.unions [./js ../desktop/shared ../shared/harnesses.mjs ../shared/task-states.mjs (lib.fileset.fileFilter (file: file.hasExt "mjs") ../desktop)];
    };
  in
    runCommand "june-decisions.js" {nativeBuildInputs = [esbuild];} ''
      esbuild ${src}/android/js/june.mjs --bundle --format=iife --global-name=June --target=es2020 --log-level=warning --outfile=$out
    '';

  # The base avatar set the app ships, so June has a face before the daemon's set loads. Android cannot draw the
  # SVG placeholders, so they become lossless WebP and the manifest names those.
  avatar = runCommand "june-avatar-base" {nativeBuildInputs = [imagemagick];} ''
    cp -r ${../templates/avatar} $out
    chmod -R u+w $out
    find $out -name '*.svg' | while read -r f; do
      magick -background none "$f" -define webp:lossless=true "''${f%.svg}.webp"
      rm "$f"
    done
    sed -i 's/\.svg"/.webp"/g' $out/manifest.json
  '';

  # The strip's lettering, display, and caption faces, as the desktop client uses them.
  fonts = "${google-fonts.override {fonts = ["ShantellSans" "DelaGothicOne" "ZenKakuGothicNew" "VT323"];}}/share/fonts/truetype";
  # The embedded terminal's face, as the desktop's terminal has it, with Nerd Font icons (OFL).
  terminalFont = "${nerd-fonts.commit-mono}/share/fonts/opentype/NerdFonts/CommitMono";

  apk = stdenv.mkDerivation (finalAttrs: {
    pname = "june-android";
    version = "0.1";
    src = lib.fileset.toSource {
      root = ./.;
      fileset = lib.fileset.unions [./settings.gradle.kts ./build.gradle.kts ./gradle.properties ./onnxruntime.pro ./src];
    };
    nativeBuildInputs = [gradle_9 jdk17_headless];

    mitmCache = gradle_9.fetchDeps {
      pkg = finalAttrs.finalPackage;
      data = ./deps.json;
    };

    env = {
      ANDROID_HOME = home;
      JAVA_HOME = jdk;
    };
    # The aapt2 that AGP downloads is a generic Linux binary that does not run on NixOS; the SDK's is patched.
    gradleFlags = [
      "-Pandroid.aapt2FromMavenOverride=${tools}/aapt2"
      "-Dorg.gradle.java.home=${jdk}"
    ];
    gradleBuildTask = "assembleRelease";
    # The JVM tests (src/test): the outbox against its shared contract.
    doCheck = true;
    gradleCheckTask = "testReleaseUnitTest";
    # Record dependencies by building and testing: the default task resolves every configuration, which AGP's do not allow.
    gradleUpdateTask = "${finalAttrs.gradleBuildTask} ${finalAttrs.gradleCheckTask}";
    # AGP keeps its own state in ~/.android, which the sandbox lacks.
    preBuild = ''
      export ANDROID_USER_HOME="$TMPDIR/android-user"
      install -Dm644 ${decisions} src/main/assets/june.js
      mkdir -p src/main/assets && cp -r ${avatar} src/main/assets/avatar && chmod -R u+w src/main/assets/avatar
      install -Dm644 "${fonts}/ShantellSans[BNCE,INFM,SPAC,wght].ttf" src/main/res/font/shantell_sans.ttf
      install -Dm644 ${fonts}/DelaGothicOne-Regular.ttf src/main/res/font/dela_gothic_one.ttf
      install -Dm644 ${fonts}/VT323-Regular.ttf src/main/res/font/vt323.ttf
      install -Dm644 ${fonts}/ZenKakuGothicNew-Medium.ttf src/main/res/font/zen_kaku_gothic_new_medium.ttf
      install -Dm644 ${fonts}/ZenKakuGothicNew-Bold.ttf src/main/res/font/zen_kaku_gothic_new_bold.ttf
      install -Dm644 ${juneterm}/arm64-v8a/libjuneterm.so src/main/jniLibs/arm64-v8a/libjuneterm.so
      for face in Regular Bold; do install -Dm644 "${terminalFont}/CommitMonoNerdFontMono-$face.otf" "src/main/assets/terminal/$face.otf"; done
    '';

    installPhase = ''
      runHook preInstall
      install -Dm644 build/outputs/apk/release/june-release-unsigned.apk $out/june.apk
      runHook postInstall
    '';
  });

  install = writeShellApplication {
    name = "june-android-install";
    runtimeInputs = [jdk17_headless android-tools];
    text = ''
      # The standard Android debug key, so reinstalls keep one signature. Every host that installs the app must hold
      # the same one (Jon's NixOS config persists ~/.android): an app signed with another key cannot be updated, only
      # uninstalled, which clears its device token and assistant role. So a missing key is an error, not a new key.
      key="$HOME/.android/debug.keystore"
      if [ ! -f "$key" ]; then
        if [ "''${JUNE_ANDROID_NEW_KEY:-}" != 1 ]; then
          echo "No signing key at $key. Copy it from the host that installed June last (scp HOST:.android/debug.keystore ~/.android/)." >&2
          echo "Only for a first install, or after uninstalling the app, rerun with JUNE_ANDROID_NEW_KEY=1 to create one." >&2
          exit 1
        fi
        mkdir -p "$HOME/.android"
        keytool -genkeypair -keystore "$key" -storepass android -keypass android -alias androiddebugkey \
          -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US"
      fi
      out="$(mktemp -d)"
      trap 'rm -rf "$out"' EXIT
      ${tools}/apksigner sign --ks "$key" --ks-pass pass:android --key-pass pass:android \
        --out "$out/june.apk" ${apk}/june.apk
      adb install -r "$@" "$out/june.apk"
      # Updating the app can leave Android with no active assistant although June keeps the role: it re-checks the
      # assistant, finds no system speech recognizer, and clears its settings, so the gesture and power-button hold do
      # nothing and the screen offer gets no screenshot. Put them back while June holds the role.
      if adb shell cmd role get-role-holders android.app.role.ASSISTANT | tr -d '\r' | grep -qx net.suderman.june; then
        sleep 2
        adb shell settings put secure voice_recognition_service net.suderman.june/.JuneRecognitionService
        adb shell settings put secure voice_interaction_service net.suderman.june/.JuneInteractionService
        adb shell settings put secure assist_structure_enabled 1
        adb shell settings put secure assist_screenshot_enabled 1
      fi
      # GrapheneOS makes network access a permission an ADB install leaves off; elsewhere it cannot be changed.
      adb shell pm grant net.suderman.june android.permission.INTERNET 2>/dev/null || true
      # So June can put back her assistant settings and hands herself when Android clears them (Keep.kt). Survives updates.
      adb shell pm grant net.suderman.june android.permission.WRITE_SECURE_SETTINGS
      # So a herdr: link in June's words can open Termux attached to the agent's pane (Links.kt); without Termux, nothing.
      adb shell pm grant net.suderman.june com.termux.permission.RUN_COMMAND 2>/dev/null || true
      # One-tap recent screenshot/gallery image attaching in ComposeBar.kt.
      adb shell pm grant net.suderman.june android.permission.READ_MEDIA_IMAGES 2>/dev/null || true
      # June's hands (Hands.kt), on by Jon's choice: added to the enabled accessibility services if missing. Settings
      # would refuse it for an app from outside a store (restricted settings); the shell may set it.
      hands="net.suderman.june/net.suderman.june.Hands"
      enabled=$(adb shell settings get secure enabled_accessibility_services | tr -d '\r')
      case ":$enabled:" in
        *":$hands:"* | *":net.suderman.june/.Hands:"*) ;;
        *)
          if [ -z "$enabled" ] || [ "$enabled" = null ]; then enabled="$hands"; else enabled="$enabled:$hands"; fi
          adb shell settings put secure enabled_accessibility_services "$enabled"
          adb shell settings put secure accessibility_enabled 1
          ;;
      esac
      # The under-display fingerprint sensor, as SystemUI reports it (udfpsBounds=Rect(441, 1666 - 639, 1864)), so June's
      # lock-screen prompt can show where to touch; an app cannot ask Android for it.
      bounds=$(adb shell dumpsys activity service SystemUI 2>/dev/null | sed -n 's/.*udfpsBounds=Rect(\([0-9]*\), \([0-9]*\) - \([0-9]*\), \([0-9]*\)).*/\1 \2 \3 \4/p' | head -n 1) || true
      if [ -n "$bounds" ]; then
        read -r left top right bottom <<< "$bounds"
        adb shell am start -n net.suderman.june/.PairActivity --es fingerprint "$(( (left + right) / 2 )),$(( (top + bottom) / 2 )),$(( (right - left) / 2 ))" > /dev/null || true
      fi
    '';
  };

  # Give June on the phone a voice of its own (PocketService.kt): its files go over adb straight into her private storage.
  voice = writeShellApplication {
    name = "june-android-voice";
    runtimeInputs = [android-tools];
    text = ''
      usage="Usage: android-voice MODEL_FOLDER REFERENCE.wav [-s SERIAL], or android-voice --remove [-s SERIAL]"
      uri=content://net.suderman.june.voice
      model="''${1:?$usage}"
      shift
      call() {
        adb "''${device[@]}" shell -n content call --uri "$uri" --method "$@" | tr -d '\r'
      }
      if [ "$model" = --remove ]; then
        device=("$@")
        call remove | grep -q done=true
        echo "Removed."
        exit
      fi
      reference="''${1:?$usage}"
      shift
      device=("$@")
      # The order of PocketVoice.FILES (Pocket.kt).
      files=()
      for name in bundle.json tokenizer.model bos_before_voice.npy text_conditioner.onnx mimi_encoder.onnx \
        flow_lm_main_int8.onnx flow_lm_flow_int8.onnx mimi_decoder_int8.onnx; do files+=("$model/$name"); done
      files+=("$reference")
      for file in "''${files[@]}"; do [ -r "$file" ] || { echo "Missing $file" >&2; exit 1; }; done
      call begin | grep -q done=true || { echo "June on the phone did not answer. Is this version installed?" >&2; exit 1; }
      digests=
      for file in "''${files[@]}"; do
        name=$(basename "$file")
        [ "$file" != "$reference" ] || name=reference.wav
        adb "''${device[@]}" shell content write --uri "$uri/$name" < "$file"
        digests="$digests,$(sha256sum < "$file" | cut -d ' ' -f 1)"
      done
      if call commit --arg "''${digests#,}" | grep -q done=true; then
        echo "The voice is on the phone. Choose Voice · this phone in June's speech menu."
      else
        echo "The phone refused the files: a copy went wrong, or the reference is not mono 16-bit 24 kHz of up to 30 seconds." >&2
        exit 1
      fi
    '';
  };

  # Let June on the phone recognise speech (HearingService.kt): Parakeet's files, the same way.
  hearing = writeShellApplication {
    name = "june-android-hearing";
    runtimeInputs = [android-tools];
    text = ''
      usage="Usage: android-hearing MODEL_FOLDER [-s SERIAL], or android-hearing --remove [-s SERIAL]"
      uri=content://net.suderman.june.voice
      model="''${1:?$usage}"
      shift
      device=("$@")
      call() {
        adb "''${device[@]}" shell -n content call --uri "$uri" --method "$@" | tr -d '\r'
      }
      if [ "$model" = --remove ]; then
        call hearing-remove | grep -q done=true
        echo "Removed."
        exit
      fi
      # The order of Parakeet.FILES (Parakeet.kt). A small model keeps its weights in its encoder.
      files=(tokens.txt decoder.int8.onnx joiner.int8.onnx encoder.int8.onnx encoder.int8.weights)
      for name in "''${files[@]:0:4}"; do [ -r "$model/$name" ] || { echo "Missing $model/$name" >&2; exit 1; }; done
      call hearing-begin | grep -q done=true || { echo "June on the phone did not answer. Is this version installed?" >&2; exit 1; }
      digests=
      for name in "''${files[@]}"; do
        digest=
        if [ -r "$model/$name" ]; then
          echo "Sending $name"
          adb "''${device[@]}" shell content write --uri "$uri/hearing/$name" < "$model/$name"
          digest=$(sha256sum < "$model/$name" | cut -d ' ' -f 1)
        fi
        digests="$digests,$digest"
      done
      if call hearing-commit --arg "''${digests#,}" | grep -q done=true; then
        echo "June on the phone can hear. Her microphone button shows while the field is empty."
      else
        echo "The phone refused the files: a copy went wrong." >&2
        exit 1
      fi
    '';
  };
in
  apk // {inherit install voice hearing sdk decisions avatar juneterm;}
