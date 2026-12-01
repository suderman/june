---
name: nixos-deploy
description: >
  Deploy to Jon's NixOS hosts (kit, cog, bot) and June's phone app the way
  Jon does it: update the one flake input, run an ordinary nixos-rebuild
  switch on each host, read any errors, fix them and switch again. Use when
  Jon asks to deploy, switch, roll out or activate something on his hosts,
  including a new June release, or when a task grants deployment. This is
  not a release process.
---

# NixOS deploy

Jon deploys by running `nixos d` in `/etc/nixos`. That command is an
interactive `sudo nixos-rebuild --flake .#HOST switch`. If the switch fails,
he reads the error, fixes it and runs it again. Deploy the same way. A switch
is cheap and easy to undo, because every generation stays in the boot menu
and `sudo nixos-rebuild switch --rollback` returns to the previous one.

## Permission

Deploy only when Jon asks you to, in chat or through a task's deploy grant.
His request is all the permission you need. After that:

- do not ask him again;
- do not wait for another review;
- do not hand him the commands to run himself.

Passwordless sudo lets `sudo -n nixos-rebuild` run unattended.

## On each host

Run these on the host itself, over `ssh HOST` when you are elsewhere:

```sh
cd /etc/nixos
nix flake update june    # only the input being deployed; skip this for a change to /etc/nixos itself
sudo -n nixos-rebuild switch --flake ".#$(hostname -s)"
```

- **June:** run `git -C ~/src/suderman/june pull --ff-only` first, because the daemon and the desktop run from that checkout. Kit's switch restarts June, so first check that `june status --json` reports nothing busy.
- **Order:** kit, then cog. bot only when asked. cog is often asleep; if `ssh cog` fails, say so and carry on.
- **Phone (gem):** if the change touches Android or shared JavaScript and `adb devices` lists the phone, check focus with `adb shell dumpsys window | grep mCurrentFocus`. If June's app is not in the foreground, run `nix run .#android-install` from the June checkout.

## Check

- `systemctl is-failed home-manager-jon.service` reports `active`, and `systemctl --user --failed` lists nothing new.
- June:
  - `june status --json` answers.
  - `systemctl --user is-active june june-desktop` reports `active` for both.
  - `journalctl --user -u june --since -5min` shows no errors.
- The June commit the host is running: `jq -r '.flakes[] | select(.from.id=="june") | .to.rev' /run/current-system/etc/nix/registry.json`

## When it fails

1. Read the error.
2. Fix the cause in the repository that owns it. You need Jon's approval to change `/etc/nixos` itself, unless that change is what he asked you to deploy.
3. Switch again.
4. Report the error and the fix in a sentence or two.

If the fix is not quick, roll that host back and tell Jon what broke.

## These are normal

- **`/etc/nixos/flake.lock` has changed since you last looked.** A GitHub job updates every input daily. Every night, `nixos-upgrade` switches each host to `github:suderman/nixos` main. The local lock drifts, and running `nix flake update june` on top of whatever is there is correct. Never refuse to deploy because the lock moved.
- **The nightly upgrade replaces your generation.** Once the June commit is on GitHub main, the daily lock update picks it up. Do not pause upgrades or pin a revision to protect a deploy. Leave the local `flake.lock` change uncommitted unless Jon asks.
- **An update brings in unrelated input changes.** Switch anyway.

## Don't

- Pin exact revisions, checksum lock files, make recovery directories or write rollback plans. The previous generation is the rollback.
- Review the deploy itself, or require agents to agree before switching. Code review happens before the deploy, not during it.
- Turn the deploy into another task.

Deploy in the same session and report what is running.
