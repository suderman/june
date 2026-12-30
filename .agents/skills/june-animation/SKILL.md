---
name: june-animation
description: Make June move from her finished drawings, with free local models on kit. Covers the drawings between two poses, things she does within a pose (sipping, typing, stretching), mouths that speak, blinks, swaying hair, the things in her rooms and at her window that answer a poke, and how to review them, put them in her library and film the result. Use when adding a pose that has to move like the others, drawing or redrawing any of these, when June blinks, speaks or changes pose badly, or when her rooms want another surprise. For drawing the poses themselves use june-art. For the clankers use clanker-art.
---

# June animation

This is the runbook. June is a set of finished stills. Everything that moves is an extra drawing made from a still, kept beside it and listed in one index. No still is ever altered, so any of it can be taken away again. First worked out on 2026-12-29.

Keep this file true. When a job teaches you something, put it in `lessons/animation.org` with its evidence. When a step changes, change it here in the same commit, and commit any script you had to fix.

## Before you start

1. Read `lessons/animation.org`, all of it. It is short and most of it was learned by spoiling drawings.
2. A new pose comes first through `june-art` (character, cut-out, face box, colours, ingest). This skill starts from what `manifest.json` lists.
3. Work on **kit**. Generation there is free and local. Never use a paid API or cloud node.
4. Permission. Jon asked for this kind of art and for it to go in as it is reviewed: "generate art on kit is free for me, so dont feel the need to ration generations", "The more animations and art, the better", "Put all the new art in and animate it". That covers new movements, acts, mouths and blinks for poses he has approved. It does not cover changing a still, a new pose, or training a model.
5. Keep her modest, herself, and a goof: "She's pretty and nice to look at, but she's also a goof and never taking herself too serious".

## What the app plays

All in the avatar library (`~/org/june/avatar`, synced to every host; the phone fetches from the daemon). The index is `cels/cels.json`.

| Part | Files | Index | Made by |
|---|---|---|---|
| Movement between two poses | `cels/moves/A--B-HASH.webp`, 10 drawings | `moves.A.B` | `all.py`, `act.py` |
| Something she does within a pose | `cels/acts/A-SEED-HASH.webp`, 16 drawings | `acts.A[]` | `all.py`, `act.py` |
| Mouth, 4 openings | `cels/A/mouth-{small,teeth,mid,wide}.png` | `A.mouth` | `talk.py`, `lips.py` |
| Blink, 2 lids | `cels/A/eyes-{half,shut}.png` | `A.eyes` | `talk.py`, `lids.py` |
| A thing in a room, or a visitor at the window | `cels/rooms/NAME-HASH.webp` | `rooms.things.ROOM.dark[]`, `.light[]`, `rooms.window[]` | `rooms/` |
| Head, hair and breath | `cels/A/motion.png` | none, found by name | `motion-map.py` |

- `desktop/moves.mjs` picks the way between poses: the drawn movement, the same one backward, or by way of `idle-attentive`. So draw `idle-attentive` to every pose first, then direct ways between poses that follow each other in a routine (`desktop/direct.mjs`).
- A pose's parts are used only while `size` in the index equals `size` in `manifest.json`. A wrong size fails silently: she just never blinks or speaks.
- Nothing new is needed in the apps for new drawings. The desktops notice the index by themselves.
- Taking `moves` or `acts` out of `cels.json` takes them all away.
- `voice` in `cels.json` lists June's wordless sounds (`{ "ugh": ["ugh-HASH.wav", ...] }`, files in `cels/voice/`). A new take gets a new name; which drawing utters what is `SAID` in `desktop/sounds.mjs`.

## Models

The `inbetween` pipeline (`art/pipelines/inbetween`): Wan 2.2 14B image to video, given a first and a last picture, four steps with the lightx2v LoRAs. About 38 GB under `/mnt/data/scratch/models/comfyui/`, from https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged (`split_files/`). That folder is not backed up; download again if it is gone.

| File | SHA256 |
|---|---|
| `unet/wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors` | 6122e79d55e0f235698d11d657f3b196c5273c830da00b2b013c5a048d5e6a42 |
| `unet/wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors` | 5471a457b6ac404202a5fbe6c11595a3d5641fc766b00f38763f72303fffc21e |
| `text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors` | c3355d30191f1f066b26d93fba017ae9809dce6c627dda5f6a66eaa651204f68 |
| `vae/wan_2.1_vae.safetensors` | 2fc39d31359a4b0a64f55876d8ff7fa8d780956ae2cb13463b0223e15148976b |
| `loras/wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors` | d176c808d6fc461999b68e321efcb7501b20b8c3797523ed0df14f7d1deff11e |
| `loras/wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors` | 024f21de095bc8fad9809ded3e9e49a2e170dcf27075da8145ba7d60d8aab7f9 |

The graph ends in ToonOut, which cuts her out of every picture. ComfyUI is the docker service on `http://127.0.0.1:8188` (`june-art`, `references/environment.org`). It holds about 36 GB of memory while the model is loaded; `all.py` waits when less than 5 GB is free. A movement takes about 30 s on the RTX 4070 Ti SUPER.

## Set up a work folder

Outside Git and `~/org`, one per job:

```sh
S=~/src/suderman/june/.agents/skills/june-animation/scripts
W=~/.local/state/org-work/june/YYYY-MM-DD-slug
bash $S/setup.sh $W && cd $W && export PATH=$PWD/env/bin:$PATH
```

It builds a Python with numpy, scipy, Pillow and OpenCV, adds ImageMagick, ffmpeg and node, and starts an art run in `run2/` (`BUDGET=300`, `GROUP_LIMIT=60` unless set). Every script below is run from this folder. A drawing's label is `FROM--TO-SEED`; a label is never drawn twice, so a second try is a new seed.

**One queue at a time.** The runner refuses a job while ComfyUI is busy, so put lists one after another, never side by side. To stop after the current drawing, `touch stop`; remove the file to go on.

## Movements and acts

1. **List them** as JSON rows. `[from, to, seed]` takes its words from `directions.py`, where every pose has one sentence for getting into it. `[from, to, seed, "She ..."]` brings its own. The same pose twice is an act: say one small action that ends where it began. `list-acts.py` writes the 86 made on the first day, as examples.
2. **Draw**: `bash $S/draw-lists.sh moves acts` in the background. One line per drawing in `moves.log`.
3. **Make sheets**: `bash $S/pack-all.sh`. It takes the model's frames only for where things are, bends the finished stills to fit, and picks 10 (or 16) drawings by how much changes. `out/` holds movements, `acts/` acts.
4. **Find cut arms**: `python3 $S/cut.py` lists drawings where she runs off the side. The frame is sized to the stills, so arms that lift or spread on the way leave it. Draw those again with `REACH=2.8` set, in a fresh work folder, with the same seeds: `promote.py` then replaces the old ones. `cut.py live` checks the whole library.
5. **Look at every one**: `python3 $S/sheet-moves.py look.jpg LABEL...` (ten or so to a picture), `sheet-acts.py`, and `zoom-act.py OUT LABEL 3 7` for a doubtful one. Write good labels in `ok.txt` and bad ones in `drop.txt`.
6. **Put them in**: `python3 $S/promote.py` says what it would do, `promote.py go` does it. Files first, named by content; the index last, whole, with the one before kept in `index/`. Files it replaces move to `orphans/`.

Refuse a drawing for: smeared or doubled eyes, a third hand or a cut one, a hand that comes back detached, a prop that changes shape, blotches on skin or blouse, smoke or steam the model invented, another woman's face, legs that do not belong. One bad drawing in ten spoils it. Of the first 115 movements six needed a second seed.

Always zoom on hands that moved (`TOP=0,.6 python3 $S/zoom-act.py z.jpg LABEL 3 5 7 9`): torn fingers do not show on the sheet. When both arms are in front of her blouse and have turned pink, put the label in `plain.txt` and pack it again.

One smeared blink in an otherwise good movement needs no new drawing. Find its number under `picked` in `out/LABEL.json`, write `{"LABEL": [14]}` in `omit.json`, and run `python3 $S/act.py LABEL` again: the sheet comes out one drawing shorter.

The model's frames stay in `run2/`, so when the packing gets better, old drawings need no new painting. Link the old folder's `run2`, `keys`, `omit.json` and `plain.txt` into an empty one, run `pack-all.sh` there, look at the worst of `python3 $S/compare.py look.jpg 0 24` (library left, new right), and promote.

## Mouths and blinks

Both come from a close-up of her face, 768 px square, drawn from the still back to itself.

1. **Draw**: `python3 $S/talk.py talk 1 POSE...` and `python3 $S/talk.py blink 50 POSE...`. `lids.py` reads seed 50, so keep it for blinks.
2. **Cut**: `python3 $S/lips.py POSE[:SEED]...` and `python3 $S/lids.py POSE...` (six at a time with `xargs -P6` and `OMP_NUM_THREADS=1`).
3. **Look**: `python3 $S/sheet-faces.py lips look.jpg POSE...`, and `lids`.
4. **Put in**: `python3 $S/faces-live.py mouth POSE...`, and `eyes`. What was there goes to `orphans/`, the index before to `index/`.

`python3 $S/mouths.py look.png` lays all the mouths in the library on their stills, and `mouths.py look.png near POSE...` enlarges them. Compare each opening with the still's own mouth in the first picture: the same height on her face, the same width, and nothing of the still's lips left showing. Run it after putting any in.

The four drawings `lips.py` picks can include one with a speck or stray corners. Look through `run2/talk-POSE-SEED/`, then give the four numbers yourself: `one(POSE, SEED, [small, teeth, mid, wide])` in `lips.py`.

Refuse a mouth with a grey patch or a warped jaw, one whose four openings look alike, and a blink that never closes, breaks a brow or leaves a stray mark. Without a mouth she takes up another pose of the same feeling to speak in, so none is better than a bad one. If the index has her mouth in the wrong place, put the right spot in `MOUTH` in `talk.py`.

A new pose also needs `python3 $S/motion-map.py POSE`, copied to `cels/POSE/motion.png`.

## The poke

The pen flicks where a poke lands are painted by `scripts/poke.py OUT.webp` (numpy, OpenCV and Pillow, a few seconds, no GPU) into `desktop/pow.webp`: three ways it lands, seven drawings each, twelve a second. Keep `POW` in `desktop/marks.mjs` in step with the sheet's size. Jon turned down a coloured star with an outline: it looked like clip art and like an explosion.

## Things to poke in her rooms

Jon, 2026-12-29: "make the whole workspace come alive with easter eggs to poke. like a "fidget" for me." They are found, never announced. `desktop/rooms.mjs` has the rules for both apps: what a poke finds, how each sounds and what June makes of it. A new id needs a line in `TRAITS` there, and nothing else in the apps.

The scripts are in `scripts/rooms/`. Run them from a work folder set up as above, with its art run in `run/` (`node art/june-art.mjs run init run --budget 400 --group-limit 12`), and `R=$S/rooms`.

A **thing** is painted moving out of the room's own picture and back into it, for the dark room and the light one. Only the pixels that change are kept.

1. **Say it** in `tricks.py`: `"ROOM/ID": (box, words, "loop" or "open")`, the box in fractions of the 3200x2000 room picture. `loop` ends as it began. `open` stays as it ended until it is poked again.
2. **Draw**: `python3 $R/draw.py SEED [ROOM/ID[:dark|:light]...]`, about 33 s each. `python3 $R/strip.py look.png LABEL...` shows ten frames of each.
3. **Pack**: `python3 $R/pack.py LABEL...`, then `pack.py check look.png LABEL...` lays the sheets over the room as the app will. `fix.json` says what to leave out: `{"LABEL": {"skip": [frames], "edge": 40}}`.
4. **Somebody in the dark of it**: `python3 $R/eyes.py LABEL X Y SIZE FROM TO [DARK [x0 y0 x1 y1]]` puts a clanker in what has opened, with its eye alight, before packing.
5. Pictures that swing on a nail, and whoever comes up behind the sofa, are made without a model by `made.py`. `off.py` puts a lamp out from its own picture: the model lit the wall as the lamp went dark. `fr.py` shows single frames whole.

A **visitor** is a sheet of drawings and a path over the glass, the same in every room. It comes to the middle of the part of the window that shows beside her (`clearOf`), so a tall view and a phone get it whole.

1. Clankers: `win.mjs` poses them with acts of its own and `win.py` paints the drawings into `frames/`. Both run in a `clanker-art` work folder called `clanker` inside this one, with that skill's scripts on `PYTHONPATH`. Animals and flying things: `objects.py SEED [ID...]` paints each alone on plain ground, `motion.py SEED ID=STILL_SEED...` has it move there and back, `mstrip.py` shows the frames, and `cutout.py ID=SEED` cuts out one that only travels. `lines.py` draws light and fog in code.
2. `visit.py ID...` packs them. Its `V` has the timing, the path, `sits` for one on the sill, `when` (night, seasons, weather, dates) and `lit`, how much of it keeps its light at night.
3. `node $R/glass.mjs CHECKOUT ID... | python3 $R/glass.py look.png [night]` plays them on a wide and a tall window with the app's own rule.

Then list what is good in `chosen.json` and run `promote.py stage`, which fills `art/` with links to the library and the new sheets, for a private stage to play. `promote.py go` puts them in the library: files first, the index last, the one before kept in `index/`.

Refuse one where the room beside it shifts, the light jumps, or somebody who does not belong walks in. Judge a visitor by poking the real stage: one called past `pokeRoom` stands behind her.

## See her move

Stills on a sheet do not show a jump. Before calling a batch done, play it in the real stage: a private compositor with the checkout's own `desktop/`, invented conversation and the library's art, never Jon's desktop, and film it (`june-art`, `references/preview.org`). Look through the film frame by frame where she sets off and where she lands. Then watch `journalctl --user -u june-desktop` for a minute after new art goes in: a missing file shows there. For the phone, use an emulator, one at a time, closed afterwards.

Show Jon a short H.264 MP4 and a picture of the best and the worst, by full path.

## Checks before you finish

- `size` in `cels.json` equals the manifest's for every pose with parts.
- Every file the index names exists.
- The run's `status` shows no still changed since the run began.
- The Org task says what went in, what was refused and what is still wanted.
