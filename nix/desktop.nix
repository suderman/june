# june-desktop: June's desktop client (desktop/), run from the checkout every June command selects (source.nix), else the store. `june-desktop` runs it;
# `june-desktop cycle` brings live June over the desktop and puts her away, for a single compositor bind;
# `toggle` and `open` bring June's window forward, `mini` trades live June for it, `talk` has her listen, `elsewhere` gives up the keyboard, `close` puts live June away; `window` opens it;
# `live off` keeps live June away until `live on`; `look console` drops the comic for a terminal style, `look comic`
# brings it back; `quiet on` is do not disturb (mako's mode); `scheme dark` or `light` holds the colour scheme, and
# `scheme system` follows the desktop again. `light 21.5` previews every panel at that hour, and `light now` puts
# each back at its own. `radio on` plays Radio June, `radio watch` shows it, and `radio pause`, `skip`, `back` and
# `off` are its keys; `radio` alone is `pause`, which starts it too, for a single compositor bind. It ships the base avatar set from templates/avatar; a personal set goes in front of it: one
# named in JUNE_DESKTOP_ART, June's data directory's avatar/ when this machine has one, or else the daemon's.
{
  lib,
  stdenv,
  callPackage,
  runCommand,
  writeShellApplication,
  writeText,
  quickshell,
  qt6,
  systemd,
  nodejs_22,
  pulseaudio,
  pipewire,
  ffmpeg-headless,
  google-fonts,
  source ? null,
}: let
  # Quickshell hands Qt an empty argument list, for which QtWebEngine (WebView.qml) ends the whole process.
  shell = quickshell.overrideAttrs (old: {
    postPatch =
      (old.postPatch or "")
      + ''
        substituteInPlace src/launch/launch.cpp --replace-fail "auto qArgC = 0;" "auto qArgC = 1;"
      '';
  });
  # The embedded terminal's QML module (terminal.nix): libghostty-vt, built for x86_64 with Zig's own binary.
  terminal = lib.optional stdenv.hostPlatform.isx86_64 (callPackage ./terminal.nix {});
  fonts = google-fonts.override {fonts = ["ShantellSans" "DelaGothicOne" "ZenKakuGothicNew"];};
  src = lib.fileset.toSource {
    root = ../.;
    # The helper scripts too: attach.sh reads attachments and draft.sh keeps the unsent draft.
    fileset = lib.fileset.unions [
      (lib.fileset.fileFilter (file: file.hasExt "qml" || file.hasExt "mjs" || file.hasExt "sh" || file.hasExt "qsb" || file.hasExt "wav" || file.hasExt "webp") ../desktop)
      # Quickshell loads imports inside desktop/ through this relative symlink.
      ../src/listen.ts
      ../src/pocket.ts
      ../src/voice.ts
      ../desktop/shared
      ../shared/daemon-address.ts
      ../shared/harnesses.mjs
      ../shared/task-states.mjs
    ];
  };
  config = runCommand "june-desktop-config" {} "cp -r ${src} $out";
  # The system's fonts and the clankers' face, through fontconfig rather than one more FontLoader. Only VT323:
  # fontconfig would otherwise pick its own instance of the variable Shantell Sans over the one FontLoader gives June.
  robot = google-fonts.override {fonts = ["VT323"];};
  fontsConf = writeText "june-desktop-fonts.conf" ''
    <?xml version="1.0"?>
    <!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
    <fontconfig>
      <include ignore_missing="yes">/etc/fonts/fonts.conf</include>
      <dir>${robot}/share/fonts/truetype</dir>
    </fontconfig>
  '';
  # The base avatar set: labelled placeholder poses, until June's art exists.
  art = lib.fileset.toSource {
    root = ../templates/avatar;
    fileset = ../templates/avatar;
  };
in
  writeShellApplication {
    name = "june-desktop";
    # busctl reads the desktop's do-not-disturb and colour scheme.
    # ffmpeg reads a recording for June's voice (voice.sh).
    runtimeInputs = [shell systemd nodejs_22 pulseaudio pipewire ffmpeg-headless];
    text = ''
      # Only this Qt's modules and plugins: the desktop's Qt settings may name plugins built against another Qt.
      export QML2_IMPORT_PATH=${lib.concatMapStringsSep ":" (p: "${p}/lib/qt-6/qml") ([qt6.qtwebsockets qt6.qtmultimedia qt6.qtwebengine] ++ terminal)}
      # WebP (avatar art) and QtMultimedia FFmpeg/GStreamer plugins (inline video and audio playback).
      export QT_PLUGIN_PATH="${qt6.qtimageformats}/lib/qt-6/plugins:${qt6.qtmultimedia}/lib/qt-6/plugins''${QT_PLUGIN_PATH:+:$QT_PLUGIN_PATH}"
      # HTML files drawn as pages in the previews (WebPage.qml), on the CPU: a document needs no more, and the engine does
      # not share Quickshell's graphics context. What plays in one is not announced to the desktop as a media player.
      export JUNE_DESKTOP_PAGES=1 QTWEBENGINE_CHROMIUM_FLAGS="--disable-gpu --disable-features=HardwareMediaKeyHandling"
      export QT_QUICK_CONTROLS_STYLE=Basic
      # Qt 6.12's QV4::ExecutableCompilationUnit::templateObjectAt caches tagged template objects without a GC write
      # barrier (unfixed on qtdeclarative dev as of 2026-12-11; sibling of QTBUG-134749), so incremental GC can sweep
      # them and crash in QV4::MarkStack::drain. desktop/strip.mjs avoids tagged templates; keep non-incremental GC as
      # defense in depth until Qt ships a fix.
      export QV4_GC_TIMELIMIT=0
      unset QT_STYLE_OVERRIDE QT_QPA_PLATFORMTHEME
      export JUNE_DESKTOP_FONTS=${fonts}/share/fonts/truetype
      export FONTCONFIG_FILE=${fontsConf}
      # A personal avatar set comes first: one named in JUNE_DESKTOP_ART, else June's data directory's when this machine
      # has it (synced, or the daemon's own host). Without either, the desktop client loads the daemon's set over HTTP. The base
      # set fills the rest.
      personal="''${XDG_DATA_HOME:-$HOME/.local/share}/june/avatar"
      if [ -z "''${JUNE_DESKTOP_ART:-}" ] && [ -f "$personal/manifest.json" ]; then JUNE_DESKTOP_ART=$personal; fi
      export JUNE_DESKTOP_ART="''${JUNE_DESKTOP_ART:+$JUNE_DESKTOP_ART:}${art}"
      # Service, launcher and IPC must select the same config, and the same source as every other June command.
      ${import ./source.nix lib source}
      config=${config}/desktop
      if [[ -n $source ]]; then config="$source/desktop"; fi
      # An explicit desktop address wins. The runtime config can also name a daemon without a Nix URL.
      if [[ -z ''${JUNE_DESKTOP_URL:-} && -z ''${1:-} ]]; then
        settings="''${JUNE_CONFIG_DIR:-''${XDG_CONFIG_HOME:-$HOME/.config}/june}/config.json"
        address=""
        if [[ -f $settings ]]; then
          addressScript=${config}/shared/daemon-address.ts
          if [[ -n $source && -f $source/shared/daemon-address.ts ]]; then
            addressScript="$source/shared/daemon-address.ts"
          fi
          address=$(${nodejs_22}/bin/node --disable-warning=ExperimentalWarning "$addressScript" "$settings")
        elif [[ -n ''${JUNE_DAEMON_HOST:-} ]]; then
          address="wss://june.$JUNE_DAEMON_HOST/"
        fi
        export JUNE_DESKTOP_URL=$address
      fi
      case "''${1:-}" in
        "") exec qs -p "$config" ;;
        cycle | toggle | open | close | mini | talk | elsewhere | window | refresh) exec qs -p "$config" ipc call june "$1" ;;
        radio) exec qs -p "$config" ipc call june radio "''${2:-pause}" ;;
        light) exec qs -p "$config" ipc call june light "''${2:-now}" ;;
        live) exec qs -p "$config" ipc call june live "''${2:-flip}" ;;
        look) exec qs -p "$config" ipc call june look "''${2:-flip}" ;;
        quiet) exec qs -p "$config" ipc call june quiet "''${2:-flip}" ;;
        scheme) exec qs -p "$config" ipc call june scheme "''${2:-system}" ;;
        tab) exec qs -p "$config" ipc call june tab "''${2:-chat}" ;;
        *)
          echo "usage: june-desktop [cycle|toggle|open|close|mini|talk|elsewhere|window|refresh|radio on/watch/float/chat/pause/skip/back/off|light HOUR|live on/off|look comic/console|quiet on/off|scheme system/dark/light|tab terminal/floor/june/desk/editor]" >&2
          exit 2
          ;;
      esac
    '';
    meta.description = "June's desktop client";
  }
