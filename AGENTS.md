# June development

Check `~/org/work/suderman/june/june.org` before substantive work, or `art.org` beside it for art work. Keep its checklist and verification current. It records active scope and work that still needs approval.

## Keep the README current

When a change alters a screen, name, command or agent the README shows, update the README in the same commit. Take its pictures offscreen with invented data, and get the user's approval before publishing a new one.

## Ship the testable result

Jon wants verified increments committed, pushed and deployed, not left waiting for a separate publication request. This permission applies to `suderman/june`, not other repositories. Run relevant checks, publish, deploy affected components, then report live verification and what Jon still needs to test.

- Bot runs the daemon (`june.service`, with `june-telegram.service`) from its checkout, the clone in Jon's account reached as `ssh bot`, and `june-host.service` runs the dispatcher's passes and June's resident Org Emacs from the same checkout. Pull with `git pull --ff-only`, check `june status --json` for busy, background and queued work and `june host status` for a running pass, then restart `june.service` and `june-host.service` there only when idle. Run `nix develop -c npm ci` after a dependency change (without `node_modules` the wrapper falls back to the older pinned package). Confirm both services are running and status reports the checkout.
- Kit and cog run `june-host.service` (the dispatcher's passes and the runner channel to bot) from their checkouts. Pull there with `git pull --ff-only`, run `nix develop -c npm ci` after a dependency change, and restart `june-host.service` when `june host status` shows no pass running.
- Kit and cog run the desktop client from the same checkout through `programs.june.source`. Pull on each affected host, restart `june-desktop.service`, then verify its process uses the checkout and reconnects. The managed launcher and `june-desktop` IPC/keybinds must target that same instance. Do not add a local desktop-entry shadow or a transient service override. Over SSH, set `WAYLAND_DISPLAY` to the desktop service's value before IPC checks; Quickshell otherwise searches the wrong display.
- Android has a bundled copy of shared JavaScript. When its code or shared behavior changes, build and install with `nix run .#android-install` if the phone is attached. Check focus first; do not launch or navigate away from the user's app just to verify installation. Leave charging wake enabled. Report when no phone is available.

June's own config is declared in `~/.agents/june/config.json`, with her `AGENTS.md` beside it. Change it there, commit it in `~/.agents`, run `june harness apply` on bot and `june harness sync` on kit and cog, and restart `june.service` when idle. `~/.config/june/config.json` is a read-only deployed copy; never edit it, since the next apply replaces it.

Ordinary daemon and QML/JavaScript changes need only a pull and service restart, not a NixOS rebuild. Changes to Nix wrappers, Qt/runtime dependencies or host configuration need a June input update and activation. Get explicit approval before editing or activating `/etc/nixos`, or committing/pushing that repository. `JUNE_SOURCE=none` selects the packaged fallback.

## Safety

This repository is public. Keep personal data, credentials and generated runtime evidence outside it. Do not open or capture the user's desktop for tests; use offscreen Qt or a private compositor. Art generation, production promotion and larger batches require their own approval.
