# How every June wrapper picks its source, so all of a host's June commands and services run one revision: JUNE_SOURCE,
# then ~/.config/june/source (a checkout path, or none), then programs.june.source (`default`), then the packaged copy.
# The shell sets `source` to the chosen checkout, or to empty for the packaged copy. A checkout without src/cli.ts,
# node_modules, desktop/shell.qml and the four Org scripts is not usable, and every wrapper then runs its packaged copy.
lib: default: ''
  source=''${JUNE_SOURCE:-}
  switch=''${XDG_CONFIG_HOME:-''${HOME:-}/.config}/june/source
  if [[ -z $source && -f $switch && -r $switch ]]; then read -r source <"$switch" || true; fi
  source=''${source:-${lib.escapeShellArg (lib.optionalString (default != null) default)}}
  if [[ $source == \~/* ]]; then source=''${HOME:-}/''${source#\~/}; fi
  usable() {
    [[ -f $1/src/cli.ts && -d $1/node_modules && -f $1/desktop/shell.qml && -f $1/org/edit/org-edit &&
       -f $1/org/dispatch/org-dispatch && -f $1/org/bin/herdr-link && -f $1/org/bin/herdr-notify ]] &&
      # Step 1 checkouts kept the harness table under desktop.
      [[ -f $1/desktop/harnesses.mjs ||
         ( -f $1/shared/harnesses.json && -f $1/shared/harnesses.mjs && -f $1/shared/sources.ts &&
           -f $1/shared/task-states.json && -f $1/desktop/shared/harnesses.mjs && -f $1/desktop/shared/task-states.mjs ) ]]
  }
  if [[ $source == none ]] || ! usable "$source"; then source=; fi
''
