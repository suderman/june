---
name: clanker-art
description: Paint, extend and animate June's clankers, the one-eyed hovering robots that stand for coding agents (Claude, Codex, Pi, agy and a generic one). Covers their still states, the painted pieces they are jointed from, their acts (waving, dropping a wrench on their own head, coming apart), giving a new harness its own clanker, and how to check, show and put any of it in the art library. Use when adding or changing a clanker's state, pose, act, prop, damage or colours, or when one moves or looks wrong. For June herself use june-art and june-animation.
---

# Clanker art

This is the runbook. A clanker is a puppet. Its approved painting is cut once into pieces, and every still, act and errand is those pieces turned on their joints. So a new state or act is a few numbers, it is right for all five at once, and it can never drift from the painted character. First worked out on 2026-12-29.

Keep this file true. When a job teaches you something, put it in `lessons/clankers.org` with its evidence. When a step changes, change it here in the same commit, and commit any script you had to fix.

## Who they are

- Smart but physically clumsy, beside June who is tidy. Jon wants "waving arms, damage, comical over the top reactions". They drop things, come apart, patch themselves up and carry on.
- They are never hurt in earnest: dents, plasters, springs and a lump, no fire on them and nothing sad.
- One eye, which is a round light behind glass. No mouth, so they speak with their hands, their eye and lettered noises (`BEEP`, `whrrr`, `...koff`), never words.
- All five have the same body and pose. Only the band, badge, antenna, shoulder light and eye colour differ.

## Before you start

1. Read `lessons/clankers.org`, all of it.
2. Jon approves new pictures before they go in the live library. Show him one clanker first when the pose is new. Code and acts in the repository follow June's usual rules.
3. Set up a work folder on **kit**, outside Git and `~/org`:

```sh
S=~/src/suderman/june/.agents/skills/clanker-art/scripts
bash $S/setup.sh ~/.local/state/org-work/june/YYYY-MM-DD-slug
cd ~/.local/state/org-work/june/YYYY-MM-DD-slug/work && export PATH=$PWD/../env/bin:$PATH JUNE=/path/to/your/checkout
```

`JUNE` is the checkout whose acts are drawn, `~/src/suderman/june` unless set. Nothing here uses the GPU.

## What the app plays

| Part | Where | Made by |
|---|---|---|
| Idle, reporting, proud, sheepish, dizzy stills | `clankers/KIND/STATE.png` in the library | painted, 2026-11 |
| Working, asking, alarmed, resting stills | the same | `stills.py`, from the stances |
| Pieces | `clankers/KIND/{body,top,lens}.webp`, `clankers/parts/*.webp` | `parts.py` |
| Each piece's box | `clankers.puppet.boxes` in `manifest.json` | `promote.py` |
| Stances, acts, joints | `desktop/clanker-acts.mjs` | by hand |
| Eye and hover light | `desktop/clanker-life.mjs`, drawn live | by hand |
| Errands behind June, and what a poke does to one | `desktop/floor.mjs` | by hand |

`ClankerPuppet.qml` (desktop) and `ClankerPuppet.kt` (phone) only play what `clanker-acts.mjs` says. Change an act there and both have it. The phone gets its joints from `RIG` in the same file; a new kind of piece or place needs a line in both `assembled` functions.

## Add or change an act

An act is one line in `ACTS`: which states do it (`for`), how long it is, and `keys`, where each joint is at which second. Joints and hands are listed at the top of the file. Leave a joint out and it keeps to the state's stance, so an act ends where the next begins.

- `shakes` add a tremble or a swing, `mills` whirl the arms, `bits` are what flies off (`stars`, `burst`, `puff`, `thrown`), `eyes` change its look, `says` and `heard` are its noises. A noise must be in `desktop/sounds.mjs`.
- Say it in poses first: what it wants, what goes wrong, how it recovers. Hold the surprise for half a second. Quick into a blow (`in`), a little too far out of it (`over`).
- `for: []` keeps an act out of the round. Those are asked for by name: `poked1` to `poked3`, and the errands' `dash`, `soar`, `stream`, `carry`, `tossed`, `wrecked`, `limp`.

Look at it as a strip: `node show.mjs a.json 12 idle:wave toss && python3 sheet.py a.json a.png claude 200`.

Then in the real player: `PAGE=wave,working:toss bash lab.sh out 0 5 0.0417` (after `promote.py stage`). It takes up to ten and writes a picture for each time, which `ffmpeg` makes a film of.

Every state needs at least three. `node --test test/clanker-acts.test.mjs` checks that each act starts and ends in its stance and only uses sounds, shapes and pieces that exist.

## Add or change a state's still

1. Give it a stance in `STANCES`. Lit eye, ring and disc stay in full view with no arm over them.
2. `python3 stills.py STATE` paints all five at full size and measures them. Everything should lie between about 53 and 990 across, with `loose []`: a number there is a piece that no longer touches the body and was dropped.
3. `python3 check.py STATE` writes `../check-STATE.png`: idle above, the state on light and dark, at 100 px, with the measures drawn on. The dot belongs on the eye and the green boxes on the glass and disc.

A new state also needs a line in `CLANKER_STATES` and `clankerState` (`desktop/clankers.mjs`) and habits in `clanker-life.mjs`.

## Add a piece

Draw it as an SVG in `scripts/svg/` with the paintings' outline (about 7 units on the 1024 drawing, `#17151a`) and their flat shading, or cut it from a painting with a polygon. Add it to `parts.py`, to `PLACES` in order from the back, and to `assembled` or `IN_HAND`. Run `parts.py` (about a minute; it also keeps lossless copies in `raw/` for the stills).

## Give a harness its own clanker

Until there is art, a harness without its own gets the gray generic one by itself. For its own: paint `idle.png` to the generic one's exact outline and measures (`june-art` has the image tools; the masks are in the 2026-11-05 clanker folder on kit), add its name to `KINDS` in `rig.py` and `promote.py`, then run `parts.py`, `stills.py` and `check.py`. The arms and props are shared, so only its body, antenna and lens are new. Its small board figure is separate (`art/clankers.mjs`).

## Put it in

1. `python3 promote.py stage` makes `../stage`, a copy of the library with the new work in it. Try it there, on the desktop and the phone.
2. Show Jon the check sheets and a film.
3. With his yes, `python3 promote.py go`. The desktops notice by themselves. What it replaced is in `../before`.
4. Update "Clankers in the comic" in `docs/interfaces.org` if what they do has changed, and the Org task.
