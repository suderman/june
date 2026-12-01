---
name: nixos-deploy
description: >
  Deploy to Jon's NixOS hosts (bot, cog, dot, eve, hub, kit, lux, pow, wit)
  and June's phone app the way Jon does it: update the one flake input, run an
  ordinary nixos-rebuild switch, read any errors, fix them and switch again.
  Use when
  Jon asks to deploy, switch, roll out or activate something on his hosts,
  including a new June release, or when a task grants deployment. This is
  not a release process.
---

# NixOS deploy

Jon deploys by running `nixos d` in `/etc/nixos`. On the host it runs on,
that is `sudo nixos-rebuild --flake .#HOST switch`. For another host, it
builds there, copies the system over and activates it. If the switch fails,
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

## Where to run it

Deploy from the machine you are on. Any host can deploy itself or another
host, and Jon still runs `nixos d` on cog or lux himself. Unattended workers
run from kit, which is always on and builds fastest, so it deploys the other
hosts. wit is a family laptop that is often asleep; if it does not answer, say
so and move on.

- **kit is built only on kit.** Its NVIDIA stack is large and no other host needs it. From cog or anywhere else, never build, cache or deploy kit; run kit's deploy on kit over `ssh kit`. You may evaluate kit elsewhere.
- **dot is built elsewhere,** normally on kit, since it is a 1 GB Linode VPS.

`nixos d` and `nixos cache` enforce both.

Every host gets the configuration in the deploying machine's `/etc/nixos`.
Before deploying another host, run `git fetch` and make sure that checkout is
not behind `origin/main`. Otherwise the target rolls back to older inputs.
`flake.lock` is often modified locally. If a pull would overwrite it, run
`git checkout flake.lock`, pull, then update the input again.

```sh
cd /etc/nixos
nix flake update june    # only the input being deployed; skip this for a change to /etc/nixos itself

# The machine you are on:
sudo -n nixos-rebuild switch --flake ".#$(hostname -s)"

# Another host (what `nixos d` does for one):
out=$(nix build --no-link --print-out-paths ".#nixosConfigurations.$host.config.system.build.toplevel")
nix copy --no-check-sigs --to "ssh-ng://$host" "$out"
ssh "$host" sudo -n nixos-rebuild switch --no-reexec --store-path "$out"
```

Only `nixos-rebuild` is passwordless under sudo, so do not use
`--target-host`, which runs other commands with sudo on the target. Run
`nix store diff-closures` on the target, between its current system and
`$out`, to see what will change.

- **June:** run `git -C ~/src/suderman/june pull --ff-only` on kit and cog first, because the daemon and the desktop run from that checkout. Kit's switch restarts June, so first check that `june status --json` reports nothing busy.
- **Order:** kit first, then the hosts the change affects. A June change affects kit and cog, plus any other host that has the June package; diff its closure to check.
- **Phone (gem):** if the change touches Android or shared JavaScript and `adb devices` lists the phone, check focus with `adb shell dumpsys window | grep mCurrentFocus`. If June's app is not in the foreground, run `nix run .#android-install` from the June checkout.

## Check

- On the target, `systemctl is-failed home-manager-jon.service` reports `active`, and `systemctl --user --failed` lists nothing new.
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
