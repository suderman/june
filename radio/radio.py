"""Run with python3 radio.py --help. All children belong to this listener."""

import argparse
import asyncio as aio
import fcntl
import json
import os
import random
import signal
import struct
import sys
import termios
import time
import tty
import wave
from dataclasses import replace
from pathlib import Path

from desk import PROJECT, Desk, Story, Task, board

HOME = Path.home()
POCKET = HOME / ".local/state/june/pocket.json"
HISTORY = Path(__file__).resolve().parents[2] / "heard.json"
GUEST = POCKET.parent / "voice/held/9c4903f32be8014d28c5571cf84ad4b43b965ba9f35dda4d8d9337cecf8096e5.wav"


async def child(*args, **kwargs):
    return await aio.create_subprocess_exec(
        *args, start_new_session=True, stderr=aio.subprocess.DEVNULL, **kwargs
    )


async def close(p):
    if p and p.returncode is None:
        try:
            os.killpg(p.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        await p.communicate()


async def run(args, data=b"", timeout=12):
    p = await child(*args, stdin=aio.subprocess.PIPE, stdout=aio.subprocess.PIPE)
    try:
        out, _ = await aio.wait_for(p.communicate(data), timeout)
        if p.returncode:
            raise OSError("child failed")
        return out
    finally:
        await close(p)


class Pocket:
    worker = None
    serial = 0

    async def frame(self):
        return struct.unpack("<Ii", await self.worker.stdout.readexactly(8))

    async def speak(self, text, guest):
        if not self.worker:
            self.worker = await child(
                "nice",
                "-n",
                "10",
                json.loads(POCKET.read_text())["worker"],
                POCKET,
                stdin=aio.subprocess.PIPE,
                stdout=aio.subprocess.PIPE,
            )
            if await self.frame() != (0xFFFFFFFF, 0):
                raise OSError("Pocket handshake")
        self.serial += 1
        body = {"text": text}
        if guest:
            body = {"as": {**body, "voice": str(GUEST)}}
        self.worker.stdin.write(json.dumps({"id": self.serial, **body}).encode() + b"\n")
        pcm = bytearray()
        while True:
            tag, size = await self.frame()
            if tag != self.serial or size < 0 or len(pcm) + size > 48000 * 30:
                raise OSError("Pocket frame")
            if not size:
                if not pcm:
                    raise OSError("No speech")
                return pcm
            pcm.extend(await self.worker.stdout.readexactly(size))

    async def stop(self):
        await close(self.worker)
        self.worker = None


class Producer:
    def __init__(self, enabled):
        self.models = json.loads((HOME / ".config/june/config.json").read_text())["model"] if enabled else {}
        self.next = {}

    async def pick(self, role, options):
        fallback = random.choice(list(options)) if role == "patter" else next(iter(options))
        now = time.monotonic()
        if not self.models or len(options) < 2 or now < self.next.get(role, 0):
            return fallback
        self.next[role] = now + (90 if role == "chat" else 45)
        model = self.models[role]
        provider = model.get("provider", self.models["chat"]["provider"])
        prompt = (
            "Choose the next workshop radio topic or request a capacity lookup. Prefer a concrete update."
            if role == "chat"
            else "Choose the most natural spoken wording for this one fact. No other work."
        )
        try:
            reply = await run(
                [
                    "pi",
                    "-p",
                    "--no-session",
                    "--no-tools",
                    "--no-extensions",
                    "--no-skills",
                    "--no-context-files",
                    "--no-prompt-templates",
                    "--no-approve",
                    "--model",
                    provider + "/" + model["modelId"],
                    "--thinking",
                    "low",
                    "--system-prompt",
                    prompt + " Return just one exact key.",
                    json.dumps(options),
                ],
                timeout=9,
            )
            key = reply.decode().strip()
            if key in options:
                print(f"  {role} chose {key}")
                return key
        except (OSError, TimeoutError, UnicodeError):
            pass
        print(f"  {role} unavailable, using local copy")
        return fallback

    async def next_story(self, desk):
        if desk.pending:
            return desk.pop()
        choices = desk.options(time.monotonic())
        if not choices:
            return None
        menu = {key: lines[0] for key, lines in choices.items()}
        if time.monotonic() - desk.recent.get("capacity", -999) > 180:
            menu["capacity"] = "Read available memory on Kit"
        topic = await self.pick("chat", menu)
        if desk.pending:
            return desk.pop()
        now = time.monotonic()
        if topic == "capacity":
            info = Path("/proc/meminfo").read_text().splitlines()
            free = next(int(row.split()[1]) for row in info if row.startswith("MemAvailable:"))
            desk.recent[topic] = now
            return desk.fill(
                (
                    f"A little room to stretch. Kit has about {round(free / 1048576)} gigs of memory available.",
                ),
                now,
            )
        desk.recent[topic] = now
        if topic == "checklist" or topic == "floor" and "checklist" not in choices:
            desk.turn += 1
        return desk.fill(choices[topic], now)

    async def line(self, story):
        options = {str(i): text for i, text in enumerate(story.lines)}
        return story.lines[0] if story.priority >= 2 else options[await self.pick("patter", options)]


def fixture():
    desk = Desk()
    art = Task("WORK", "Wedge", "the art table", 2, 6)
    sound = Task("WORK", "Biggs", "the sound desk", 0, 3)
    desk.scan({"a": art, "b": sound})
    yield desk.pop()
    yield Story(desk.options(0)["floor"])
    art = replace(art, checked=3)
    desk.scan({"a": art, "b": sound})
    yield desk.pop()
    yield Story(("Halfway down the list. If only the last three were always as quick as the first three.",))
    desk.scan({"a": art, "b": replace(sound, state="ASK")})
    yield desk.pop()
    desk.scan({"a": replace(art, state="LOOK"), "b": replace(sound, state="ASK")})
    yield desk.pop()


async def render(path):
    pocket = Pocket()
    try:
        with path.open("xb") as output, wave.open(output, "wb") as wav:
            wav.setparams((1, 2, 24000, 0, "NONE", ""))
            for story in fixture():
                print(story.lines[0], flush=True)
                wav.writeframes(await pocket.speak(story.lines[0], story.guest))
                wav.writeframes(bytes(24000))
    finally:
        await pocket.stop()


def record(history, text, guest, status):
    entry = {
        "at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "speaker": "Clanker" if guest else "June",
        "text": text,
        "status": status,
    }
    history.append(entry)
    del history[:-30]
    save(history)


def save(history):
    temp = HISTORY.with_suffix(f".{os.getpid()}.tmp")
    temp.write_text(json.dumps(history, ensure_ascii=False, indent=2))
    temp.replace(HISTORY)


def recent(history):
    return "\n".join(f"{row['at']} {row['speaker']} ({row['status']}): {row['text']}" for row in history[-3:])


async def chat(history, copy):
    if history:
        print(recent(history))
    if copy and history:
        try:
            await run(["wl-copy"], ("From Workshop Radio, for context only:\n" + recent(history)).encode())
        except (OSError, TimeoutError):
            print("Clipboard unavailable. Recent lines are above.")
    await run(["june-desktop", "tab", "chat"])
    await run(["june-desktop", "open"])


class Station:
    def __init__(self, models=False):
        self.desk = Desk()
        self.pocket = Pocket()
        self.producer = Producer(models)
        self.history = json.loads(HISTORY.read_text()) if HISTORY.exists() else []
        self.current = None
        self.playing = False
        self.due = 0

    async def segment(self):
        self.snapshot = self.desk.tasks
        story = await self.producer.next_story(self.desk)
        if not story:
            self.due = time.monotonic() + 10
            return
        self.current = story
        line = await self.producer.line(story)
        guest = story.guest and GUEST.is_file()
        async with aio.timeout(25):
            pcm = await self.pocket.speak(line, guest)
        self.playing = True
        print("Clanker" if guest else "June", "·", line, flush=True)
        record(self.history, line, guest, "partial")
        await run(
            ["pw-play", "--raw", "--rate=24000", "--channels=1", "--format=s16", "-"],
            pcm,
            timeout=10 + len(pcm) / 48000,
        )
        self.history[-1]["status"] = "complete"
        save(self.history)
        self.due = time.monotonic() + self.desk.gap()

    def superseded(self):
        current = self.current
        if current and current.key and self.snapshot.get(current.key) != self.desk.tasks.get(current.key):
            return True
        return any(
            (s.key and current and s.key == current.key)
            or (s.priority > (current.priority if current else 0) and (s.priority >= 2 or not self.playing))
            for s in self.desk.pending.values()
        )

    async def broadcast(self):
        segment = None
        changed = None
        try:
            while True:
                stamp = PROJECT.stat().st_mtime_ns
                if stamp != changed:
                    tasks = board(PROJECT.read_text())
                    if tasks:
                        self.desk.scan(tasks)
                        changed = stamp
                if segment and segment.done():
                    segment.result()
                    segment = None
                if segment and self.superseded():
                    segment.cancel()
                    await aio.gather(segment, return_exceptions=True)
                    if not self.playing:
                        await self.pocket.stop()
                    segment = None
                    self.due = 0
                urgent = any(s.priority >= 2 for s in self.desk.pending.values())
                if self.desk.pending:
                    self.due = min(self.due, time.monotonic() + 2)
                if not segment and changed and (urgent or time.monotonic() >= self.due):
                    self.current = None
                    self.playing = False
                    segment = aio.create_task(self.segment())
                await aio.sleep(1)
        finally:
            if segment:
                segment.cancel()
                await aio.gather(segment, return_exceptions=True)
            await self.pocket.stop()


async def listen(models):
    if not sys.stdin.isatty():
        sys.exit("Start in a terminal so the stop key works.")
    lock = HISTORY.with_suffix(".lock").open("a")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        sys.exit("Workshop radio is already running.")
    station = Station(models)
    loop = aio.get_running_loop()
    keys = aio.Queue()
    fd = sys.stdin.fileno()
    saved = termios.tcgetattr(fd)
    tty.setcbreak(fd)
    loop.add_reader(fd, lambda: keys.put_nowait(os.read(fd, 1)))
    for sig in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT, signal.SIGTSTP):
        loop.add_signal_handler(sig, keys.put_nowait, b"q")
    print(
        "Workshop radio  ·  space pause/resume  ·  h recent  ·  c chat  ·  r copy recent + chat  ·  q stop",
        flush=True,
    )
    stream = aio.create_task(station.broadcast())
    key = aio.create_task(keys.get())
    try:
        while True:
            ready, _ = await aio.wait([key, stream] if stream else [key], return_when=aio.FIRST_COMPLETED)
            if stream in ready:
                stream.result()
            pressed = key.result()
            if pressed in (b"q", b"c", b"r", b"", b"\x1b"):
                break
            if pressed == b"h":
                print(recent(station.history) or "No commentary yet.")
            if pressed == b" ":
                if stream:
                    stream.cancel()
                    await aio.gather(stream, return_exceptions=True)
                    stream = None
                    print("Paused")
                else:
                    station.desk = Desk()
                    station.due = 0
                    stream = aio.create_task(station.broadcast())
                    print("On air")
            key = aio.create_task(keys.get())
    finally:
        loop.remove_reader(fd)
        termios.tcsetattr(fd, termios.TCSADRAIN, saved)
        key.cancel()
        if stream:
            stream.cancel()
            await aio.gather(stream, return_exceptions=True)
    if pressed in (b"c", b"r"):
        await chat(station.history, pressed == b"r")


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description="Workshop Radio for kit")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--listen", action="store_true", help="listen to June project changes")
    mode.add_argument("--render", type=Path, help="render an invented bulletin to a new WAV")
    mode.add_argument("--recent", action="store_true", help="last three lines, offline")
    parser.add_argument(
        "--models", action="store_true", help="allow ephemeral Pi editorial and wording choices"
    )
    args = parser.parse_args()
    if args.recent:
        print(recent(json.loads(HISTORY.read_text())) if HISTORY.exists() else "No commentary yet.")
    elif args.render:
        aio.run(render(args.render))
    else:
        aio.run(listen(args.models))
