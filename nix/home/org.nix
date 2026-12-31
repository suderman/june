# The Org agent system: org-edit, herdr-link and herdr-notify wherever June is enabled, with programs.june.dispatch.enable
# the dispatcher every minute, and with programs.june.notify.watch the one hc event watcher. With programs.june.host.enable
# the host runner starts the dispatcher's passes instead of its timer. Each command, the prompts
# included, runs from the source every June wrapper selects (../source.nix); ~/.config/june/skills is the packaged copy.
self: {
  config,
  lib,
  pkgs,
  ...
}: let
  cfg = config.programs.june;
  org = "${self}/org";
  tzdir = "${pkgs.tzdata}/share/zoneinfo";
  hc = lib.optional (cfg.hcPackage != null) cfg.hcPackage;

  # Each command runs its script from the checkout every June command selects (../source.nix), else the packaged
  # script, which writeShellApplication has checked. `files` names the Emacs Lisp, prompts and scripts it reads, under org/.
  command = {
    name,
    script,
    runtimeInputs,
    runtimeEnv ? {},
    files ? {},
  }: let
    packaged = pkgs.writeShellApplication {
      inherit name runtimeInputs;
      runtimeEnv = runtimeEnv // lib.mapAttrs (_: path: "${org}/${path}") files;
      text = builtins.readFile "${org}/${script}";
    };
  in
    pkgs.writeShellApplication {
      inherit name runtimeInputs runtimeEnv;
      text = ''
        ${import ../source.nix lib cfg.source}
        if [[ -n $source ]]; then
          ${lib.concatStrings (lib.mapAttrsToList (var: path: "export ${var}=\"$source/org/${path}\"\n") files)}
          exec ${pkgs.runtimeShell} "$source/org/${script}" "$@"
        fi
        exec ${lib.getExe packaged} "$@"
      '';
    };

  # Agent notices through ntfy; without a URL it is left out, and the dispatcher sends none.
  herdrNotify = command {
    name = "herdr-notify";
    script = "bin/herdr-notify";
    runtimeInputs = with pkgs; [coreutils curl jq] ++ hc;
    runtimeEnv =
      {HERDR_NOTIFY_URL = cfg.notify.url;}
      // lib.optionalAttrs (cfg.notify.tokenFile != null) {HERDR_NOTIFY_TOKEN_FILE = cfg.notify.tokenFile;};
  };
  notify = lib.optional (cfg.notify.url != null) herdrNotify;

  orgDispatch = command {
    name = "org-dispatch";
    script = "dispatch/org-dispatch";
    runtimeInputs = [pkgs.coreutils cfg.emacsPackage pkgs.git pkgs.gnugrep pkgs.gnused pkgs.util-linux] ++ hc ++ notify;
    runtimeEnv =
      {
        TZDIR = tzdir;
        # June picks the roster agent for each task (june agents pick) and routes remote Org writes (june org).
        ORG_DISPATCH_JUNE = lib.getExe cfg.package;
      }
      // lib.optionalAttrs (cfg.daemonHost != null) {JUNE_DAEMON_HOST = cfg.daemonHost;};
    files = {
      ORG_DISPATCH_EL = "dispatch/org-dispatch.el";
      ORG_DISPATCH_PROMPTS = "prompts";
    };
  };

  # Agents set TODO states and dates through Org rather than editing text.
  orgEdit = command {
    name = "org-edit";
    script = "edit/org-edit";
    runtimeInputs = [pkgs.coreutils cfg.emacsPackage pkgs.git pkgs.util-linux] ++ hc;
    runtimeEnv =
      {
        TZDIR = tzdir;
        ORG_EDIT_JUNE = lib.getExe cfg.package;
      }
      // lib.optionalAttrs (cfg.daemonHost != null) {JUNE_DAEMON_HOST = cfg.daemonHost;};
    files = {
      ORG_EDIT_EL = "edit/org-edit.el";
      ORG_DISPATCH_EL = "dispatch/org-dispatch.el";
    };
  };

  # Org links to agent sessions; jump shows them in the Herdr app on a desktop, and attaches elsewhere.
  herdrLink = command {
    name = "herdr-link";
    script = "bin/herdr-link";
    runtimeInputs = with pkgs; [coreutils jq openssh procps gawk gnugrep gnused util-linux] ++ hc;
    files.HERDR_LINK_SESSION_FILE = "bin/session-file.sh";
  };
in {
  config = lib.mkIf cfg.enable {
    # Agents call org-edit, herdr-link, and org-dispatch finish, so they must be on PATH in hc terminals.
    home.packages = [orgEdit herdrLink] ++ notify ++ lib.optional cfg.dispatch.enable orgDispatch;

    # The packaged repository skills, which june harness apply links when the selected source is the package.
    xdg.configFile."june/skills".source = "${self}/skills";

    systemd.user.services.org-dispatch = lib.mkIf cfg.dispatch.enable {
      Unit.Description = "Dispatch autonomous Org tasks to agents in herdr-core";
      Service = {
        Type = "oneshot";
        ExecStart = "${lib.getExe orgDispatch} run";
      };
    };

    # One consumer of hc events tells of blocked agents and ended turns, so clients need no notice logic of their own.
    systemd.user.services.herdr-notify = lib.mkIf cfg.notify.watch {
      Unit = {
        Description = "Tell of herdr-core agents that need a person or end a turn";
        StartLimitIntervalSec = 0;
      };
      Service = {
        ExecStart = "${lib.getExe herdrNotify} watch";
        Restart = "always";
        RestartSec = 10;
      };
      Install.WantedBy = ["default.target"];
    };

    # Each host where agents work tidies its own org-work folders weekly, as it runs its own dispatcher (src/org-work.ts).
    systemd.user.services.org-work-tidy = lib.mkIf cfg.orgWork.enable {
      Unit.Description = "Remove org-work runtime folders whose Org threads finished";
      Service = {
        Type = "oneshot";
        Nice = 10;
        IOSchedulingClass = "idle";
        # The same source as every other June command (../source.nix), so ~/.config/june/source rolls it back too.
        Environment = ["PATH=${lib.makeBinPath (with pkgs; [coreutils git ripgrep])}"];
        ExecStart = lib.concatStringsSep " " ([(lib.getExe cfg.package) "org-work" "--clean" "--after-days" (toString cfg.orgWork.afterDays)]
          ++ map (path: "--keep ${lib.escapeShellArg path}") cfg.orgWork.keep
          ++ lib.optional (cfg.orgWork.record != null) "--record ${lib.escapeShellArg cfg.orgWork.record}");
      };
    };

    systemd.user.timers.org-work-tidy = lib.mkIf cfg.orgWork.enable {
      Unit.Description = "Tidy org-work runtime folders weekly";
      Timer = {
        OnCalendar = cfg.orgWork.calendar;
        Persistent = true;
        RandomizedDelaySec = "15m";
      };
      Install.WantedBy = ["timers.target"];
    };

    # One host keeps Org's archives in months and empties the trash nightly (org-edit rotate and purge), under the
    # dispatcher's lock, waiting for it rather than skipping a night.
    systemd.user.services.org-archives = lib.mkIf cfg.archives.enable {
      Unit.Description = "Rotate Org archives by month and purge old trash";
      Service = {
        Type = "oneshot";
        Nice = 10;
        Environment = ["ORG_EDIT_WAIT=900"];
        ExecStart = [
          "${lib.getExe orgEdit} rotate ${cfg.archives.root}"
          "${lib.getExe orgEdit} purge ${toString cfg.archives.trashDays} ${cfg.archives.root}"
        ];
      };
    };

    systemd.user.timers.org-archives = lib.mkIf cfg.archives.enable {
      Unit.Description = "Rotate Org archives and purge old trash nightly";
      Timer = {
        OnCalendar = cfg.archives.calendar;
        Persistent = true;
      };
      Install.WantedBy = ["timers.target"];
    };

    # The host runner owns the host's dispatcher passes in place of the timer. While it holds its lock, a pass started
    # any other way skips, so a timer left from the generation before never makes a second dispatcher.
    systemd.user.services.june-host = lib.mkIf cfg.host.enable {
      Unit = {
        Description = "June's host runner: the resident Org engine and the dispatcher's passes";
        StartLimitIntervalSec = 300;
        StartLimitBurst = 5;
      };
      Service = {
        Type = "simple";
        ExecStart = "${lib.getExe cfg.package} host";
        # No PATH of its own: the pass, the org-dispatch wrapper, gets the user manager's environment as the timer's
        # service gave it. The june wrapper adds this host's Emacs and flock after that PATH, for the engine and the locks.
        Environment = lib.optional cfg.dispatch.enable "JUNE_HOST_DISPATCH=${lib.getExe orgDispatch}";
        # Private files and socket, as the daemon's own engine made them under june.service: a project the engine creates
        # under ~/org keeps the folder's default ACL rather than being chmod'ed world-readable.
        UMask = "0077";
        Restart = "on-failure";
        RestartSec = 10;
        # 75: another runner holds the host, which a restart cannot change.
        RestartPreventExitStatus = 75;
        # SIGTERM reaches the runner alone, which lets a pass that may be launching a worker finish first.
        KillMode = "mixed";
        TimeoutStopSec = 150;
      };
      Install.WantedBy = ["default.target"];
    };

    systemd.user.timers.org-dispatch = lib.mkIf (cfg.dispatch.enable && !cfg.host.enable) {
      Unit.Description = "Check Org for autonomous tasks every minute";
      Timer = {
        OnCalendar = "minutely";
        Persistent = true;
      };
      Install.WantedBy = ["timers.target"];
    };
  };
}
