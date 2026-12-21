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
    fileset = lib.fileset.unions [../package.json ../package-lock.json ../tsconfig.json ../bin ../src ../templates ../test ../skills ../desktop/strip.mjs ../desktop/strip.d.mts ../desktop/clankers.mjs ../desktop/shared ../shared ../org/agenda ../org/bin/session-file.sh ../org/dispatch/org-dispatch.el ../org/edit ../org/links ../org/server];
  };
  # The tests also cover org-dispatch and org-edit, whose Emacs Lisp lives beside the daemon.
  testSrc = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [../package.json ../package-lock.json ../tsconfig.json ../bin ../src ../templates ../test ../org ../desktop ../shared ../android/js ../android/src/main/kotlin/net/suderman/june/Strip.kt ../android/src/test/resources/outbox-contract.json ../art ../skills];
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
        export QML2_IMPORT_PATH=${qt6.qtdeclarative}/lib/qt-6/qml:${qt6.qtwebsockets}/lib/qt-6/qml
        # SVG art, such as the clankers', as Quickshell loads it.
        export QT_PLUGIN_PATH=${qt6.qtsvg}/lib/qt-6/plugins
        # As june-desktop runs it (desktop.nix): defense in depth against Qt 6.12's templateObjectAt incremental GC bug.
        export QV4_GC_TIMELIMIT=0
        patchShebangs org skills
        org/tests/test-org-dispatch
        org/tests/test-org-edit
        # Test files in parallel, one a core up to eight (Jon, 2026-12-10: serial, they took six of the check's seven
        # minutes); each makes its own temporary directories, sockets and processes.
        jobs=''${NIX_BUILD_CORES:-0}
        if [ "$jobs" -le 0 ]; then jobs=$(nproc); fi
        if [ "$jobs" -gt 8 ]; then jobs=8; fi
        node --test --test-concurrency=$jobs test/board.test.ts test/live.test.ts test/board-edit.test.ts test/archived.test.ts test/answer.test.ts test/org-worker.test.ts test/host.test.ts test/push.test.ts test/org-work.test.ts test/claude-state.test.ts test/harness.test.ts test/board-view.test.mjs test/heading.test.mjs test/coding.test.ts test/config.test.ts test/daemon.test.ts test/dispatch.test.ts test/conflicts.test.ts test/show.test.ts test/ntfy.test.ts test/usage.test.ts test/highlight.test.ts test/follow.test.ts test/heartbeat.test.ts test/history.test.ts test/mail.test.ts test/memory.test.ts test/patter.test.ts test/suggest.test.ts test/people.test.ts test/situation.test.ts test/watch.test.ts test/subscriptions.test.ts test/runners.test.ts test/write.test.ts test/tools.test.ts test/tui.test.ts test/work.test.ts test/view.test.ts test/detail.test.ts test/telegram.test.ts test/pdf.test.ts test/timezone.test.ts test/remote.test.ts test/offline.test.ts test/outbox.test.ts test/expression.test.ts test/avatar.test.ts test/desktop.test.mjs test/nav-history.test.mjs test/links.test.mjs test/attach.test.mjs test/draft.test.mjs test/offline-desktop.test.mjs test/connection.test.mjs test/art.test.mjs test/accounts.test.ts test/art-runner.test.mjs test/bitcoin.test.ts test/cli.test.ts test/days.test.ts test/start.test.ts test/greeting.test.ts test/immich.test.ts test/inbox.test.ts test/kept-images.test.ts test/loose.test.ts test/open.test.ts test/mood.test.ts test/notify.test.ts test/phone.test.ts test/browser.test.ts test/clankers.test.ts test/self.test.ts test/team.test.ts test/terminal.test.ts test/timeline.test.ts test/editor.test.ts test/june-page.test.ts test/june-page-view.test.mjs test/recall.test.ts test/evidence.test.ts test/evidence-view.test.mjs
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
