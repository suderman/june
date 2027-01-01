{
  lib,
  buildNpmPackage,
  callPackage,
  nodejs_22,
  makeWrapper,
  ripgrep,
  openssh,
  wl-clipboard,
  emacs-nox,
  git,
  jq,
  tzdata,
  qt6,
  quickshell,
  imagemagick,
  poppler-utils,
  util-linux,
  yq-go,
}: let
  # Node 22: Node 24 aborts when GC collects node:sqlite objects (nodejs/node#65446), and Pi Durable uses node:sqlite.
  nodejs = nodejs_22;
  timezoneData = callPackage ./icu-timezone-data.nix {};
  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [../package.json ../package-lock.json ../tsconfig.json ../bin ../src ../templates ../test ../skills ../desktop/strip.mjs ../desktop/strip.d.mts ../desktop/clankers.mjs ../desktop/clankers.d.mts ../desktop/flags.mjs ../desktop/flags.d.mts ../desktop/shared ../shared ../org/agenda ../org/bin/session-file.sh ../org/dispatch/org-dispatch.el ../org/edit ../org/links ../org/server];
  };
  # The tests also cover org-dispatch and org-edit, whose Emacs Lisp lives beside the daemon.
  testSrc = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [../package.json ../package-lock.json ../tsconfig.json ../bin ../src ../templates ../test ../org ../desktop ../shared ../android/js ../android/hearing.sh ../android/src/main/kotlin/net/suderman/june/Strip.kt ../android/src/main/kotlin/net/suderman/june/Tape.kt ../android/src/main/kotlin/net/suderman/june/WebPage.kt ../android/src/test/resources/outbox-contract.json ../art ../skills];
  };
in
  buildNpmPackage (finalAttrs: {
    pname = "june";
    version = (lib.importJSON ../package.json).version;
    inherit src nodejs;
    npmDepsHash = "sha256-Tmq5nXoo3MouNxwLpRyUsW7IhQWjHdupo1QYC/oV6tY=";
    nativeBuildInputs = [makeWrapper];

    # Node runs the TypeScript sources directly; typecheck instead of building.
    buildPhase = ''
      runHook preBuild
      node shared/sync-adapters.mjs --check
      node_modules/.bin/tsc --noEmit -p .
      runHook postBuild
    '';

    installPhase = ''
      runHook preInstall
      npm prune --omit=dev --no-save
      mkdir -p $out/lib/june $out/bin
      cp -r package.json src templates skills desktop shared org node_modules $out/lib/june/
      # The daemon's Org worker, board edits and terminal Emacs run these from its own root (src/org-worker.ts,
      # src/board-edit.ts, src/editor.ts), and this copy is what every June command falls back to, so a missing one must
      # fail the build.
      for file in org/server/june-org-server.el org/edit/org-edit org/edit/org-edit.el org/edit/org-author.el org/edit/org-review.el org/agenda/june-agenda.el org/dispatch/org-dispatch.el org/links/june-links.el org/bin/session-file.sh shared/harnesses.json shared/harnesses.mjs shared/task-states.json shared/task-states.mjs shared/sources.ts; do
        [[ -f $out/lib/june/$file ]] || { echo "missing $file in the package" >&2; exit 1; }
      done
      makeWrapper ${nodejs}/bin/node $out/bin/june \
        --set ICU_TIMEZONE_FILES_DIR ${timezoneData} \
        --add-flags "--disable-warning=ExperimentalWarning $out/lib/june/src/cli.ts" \
        --suffix PATH : ${lib.makeBinPath [ripgrep openssh wl-clipboard poppler-utils git yq-go]}
      runHook postInstall
    '';

    passthru.timezoneData = timezoneData;
    passthru.tests = buildNpmPackage {
      pname = "june-tests";
      inherit (finalAttrs) version npmDepsHash nodejs;
      src = testSrc;
      nativeBuildInputs = [ripgrep emacs-nox git jq imagemagick poppler-utils util-linux yq-go];
      dontNpmInstall = true;
      buildPhase = ''
        runHook preBuild
        export HOME=$TMPDIR TZDIR=${tzdata}/share/zoneinfo
        export ICU_TIMEZONE_FILES_DIR=${timezoneData}
        export JUNE_TEST_QML=${qt6.qtdeclarative}/bin/qml
        export JUNE_TEST_QS=${quickshell}/bin/qs
        export JUNE_TEST_SPEECH_CLEANUP=${callPackage ./speech-cleanup.nix {}}/bin/june-speech-cleanup
        export QML2_IMPORT_PATH=${qt6.qtdeclarative}/lib/qt-6/qml:${qt6.qtwebsockets}/lib/qt-6/qml
        # SVG art, such as the clankers', as Quickshell loads it.
        export QT_PLUGIN_PATH=${qt6.qtsvg}/lib/qt-6/plugins
        # As june-desktop runs it (desktop.nix): defense in depth against Qt 6.12's templateObjectAt incremental GC bug.
        export QV4_GC_TIMELIMIT=0
        patchShebangs org skills
        org/tests/test-org-dispatch
        org/tests/test-org-edit
        # Share npm's test discovery. Run one file per build core, up to eight.
        jobs=''${NIX_BUILD_CORES:-0}
        if [ "$jobs" -le 0 ]; then jobs=$(nproc); fi
        if [ "$jobs" -gt 8 ]; then jobs=8; fi
        JUNE_TEST_CONCURRENCY=$jobs npm test
        runHook postBuild
      '';
      installPhase = "touch $out";
    };

    meta = {
      description = "June, a personal assistant on Pi Durable";
      mainProgram = "june";
      platforms = lib.platforms.linux;
    };
  })
