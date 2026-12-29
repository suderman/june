"""Workshop Radio, a listening prototype for kit. python3 radio.py --help. Everything it starts, it stops."""

import argparse
import array
import asyncio as aio
import fcntl
import json
import math
import os
import signal
import struct
import sys
import termios
import time
import tty
from dataclasses import dataclass
from pathlib import Path

from desk import CLANKERS, HOME, PROJECTS, Card, Desk, board
from proc import child, close, run
from script import CLANKER, JUNE, Writer

POCKET = HOME / ".local/state/june/pocket.json"
STATE = Path(__file__).resolve().parents[2]
# The default clanker's recording, the only clanker voice there is so far (June's own cast, src/cast.ts).
GUEST = POCKET.parent / "voice/held/9c4903f32be8014d28c5571cf84ad4b43b965ba9f35dda4d8d9337cecf8096e5.wav"
DING = Path(__file__).resolve().parents[1] / "desktop/sounds/ding.wav"
RATE = 24000


# Sound.

def level(pcm):
    """The loudness of the parts of PCM that are speech."""
    blocks = [pcm[n : n + 480] for n in range(0, len(pcm), 480)]
    loud = sorted(sum(s * s for s in block) / len(block) for block in blocks)[len(blocks) // 2 :]
    return math.sqrt(sum(loud) / len(loud)) if loud else 0


def trim(raw, gain=1.0, target=0):
    """RAW without the silence round it, which the gaps here replace, and at an even loudness from voice to voice."""
    pcm = array.array("h", bytes(raw))
    heard = [n for n in range(0, len(pcm), 240) if max(map(abs, pcm[n : n + 240])) > 260]
    if heard:
        pcm = pcm[max(0, heard[0] - 720) : heard[-1] + 1200]
    if target and pcm:
        gain = min(2.5, target / (level(pcm) or target), 30000 / (max(map(abs, pcm)) or 1))
    return array.array("h", (int(s * gain) for s in pcm)).tobytes() if gain != 1 else pcm.tobytes()


def silence(seconds):
    return bytes(int(RATE * seconds) * 2)


async def ding():
    raw = await run(["ffmpeg", "-v", "error", "-nostdin", "-i", DING, "-f", "s16le", "-ar", str(RATE), "-ac", "1", "-"])
    return trim(raw, 0.35)


class Pocket:
    """June's own local voice worker (src/pocket.py), one of our own at low priority."""

    worker = None
    serial = 0

    async def frame(self):
        return struct.unpack("<Ii", await self.worker.stdout.readexactly(8))

    async def speak(self, text, who):
        if not self.worker:
            self.worker = await child(
                "nice", "-n", "10", json.loads(POCKET.read_text())["worker"], POCKET,
                stdin=aio.subprocess.PIPE, stdout=aio.subprocess.PIPE,
            )  # fmt: skip
            if await self.frame() != (0xFFFFFFFF, 0):
                raise OSError("Pocket handshake")
        self.serial += 1
        body = {"text": text}
        if who == CLANKER and GUEST.is_file():
            body = {"as": {**body, "voice": str(GUEST)}}
        self.worker.stdin.write(json.dumps({"id": self.serial, **body}).encode() + b"\n")
        pcm = bytearray()
        while True:
            tag, size = await self.frame()
            if size < 0 or len(pcm) + size > RATE * 2 * 31:
                raise OSError("Pocket frame")
            piece = await self.worker.stdout.readexactly(size) if size else b""
            if tag != self.serial:
                continue  # What was left of a line that was dropped.
            if not size:
                return trim(pcm, target=4200)
            pcm.extend(piece)

    async def stop(self):
        await close(self.worker)
        self.worker = None


# What was heard.

class History:
    """The last lines that were heard, apart from June's conversation, and which stories have been told."""

    def __init__(self, folder):
        self.lines_file, self.told_file = folder / "heard.json", folder / "told.json"
        self.lines, self.told = (self.read(file, empty) for file, empty in ((self.lines_file, []), (self.told_file, {})))

    @staticmethod
    def read(file, empty):
        try:
            value = json.loads(file.read_text())
            return value if isinstance(value, type(empty)) else empty
        except (OSError, ValueError):
            return empty

    @staticmethod
    def write(file, value):
        temp = file.with_suffix(f".{os.getpid()}.tmp")
        temp.write_text(json.dumps(value, ensure_ascii=False, indent=1))
        temp.replace(file)

    def add(self, who, text, card, part=1.0):
        """A line that has been heard, or as much of it as was. Its last words are a guess from the time it had."""
        if part < 0.97:
            words = text.split()
            text = " ".join(words[: int(len(words) * part)]) + " …"
            if part < 0.08:
                return
        speaker = "June" if who == JUNE else card.who or "A clanker"
        self.lines.append({"at": time.strftime("%Y-%m-%d %H:%M:%S"), "speaker": speaker, "text": text, "task": card.task, "about": card.title})
        del self.lines[:-60]
        self.write(self.lines_file, self.lines)

    def remember(self, told):
        now = time.time()
        self.write(self.told_file, {key: at for key, at in told.items() if now - at < 4 * 86400})

    def recent(self, n=6):
        return [row for row in self.lines[-n:] if isinstance(row, dict)]

    def screen(self):
        return "\n".join(f"  {row['at'][11:16]} {row['speaker']}: {row['text']}" for row in self.recent()) or "  Nothing yet."

    def quote(self):
        """The last story and the one before it, with links June can look up."""
        rows, tasks = self.recent(8), {}
        for row in rows:
            if row.get("task"):
                tasks[row["task"]] = row["about"]
        said = "\n".join(f"{row['speaker']}: {row['text']}" for row in rows)
        links = "\n".join(f"- [[id:{key}][{about}]]" for key, about in list(tasks.items())[-2:])
        return f"From Workshop Radio just now, for reference:\n{said}\n" + (f"\nThe tasks it was about:\n{links}\n" if links else "") + "\n"


# Whoever else is using the sound.

@dataclass
class Room:
    """Knows when a microphone opens and when June herself is speaking, from the sound server's own list."""

    known: frozenset = None
    listening: bool = False
    june: bool = False

    async def look(self):
        inputs, outputs = [
            json.loads(await run(["pactl", "-f", "json", "list", kind], timeout=4)) for kind in ("source-outputs", "sink-inputs")
        ]
        open_mics = frozenset(row["index"] for row in inputs if not row.get("corked"))
        # One that was already open when the radio started is something else, such as a recording left running.
        if self.known is None:
            self.known = open_mics
        self.known &= open_mics
        self.listening = bool(open_mics - self.known)
        self.june = any(
            str(row["properties"].get("media.role", "")).lower() in ("communication", "phone") and not row.get("corked") for row in outputs
        )

    async def watch(self, notify):
        p = await child("pactl", "subscribe", stdout=aio.subprocess.PIPE)
        try:
            await self.look()
            notify()
            while line := await p.stdout.readline():
                if b"source-output" in line or b"sink-input" in line:
                    before = self.listening, self.june
                    await self.look()
                    if before != (self.listening, self.june):
                        notify()
        finally:
            await close(p)


class Cut(Exception):
    """The story stopped before its end. What is left is the lines still worth hearing, from the one that was cut."""

    def __init__(self, left=()):
        super().__init__()
        self.left = list(left)


BACK = ("Right, where were we.", "Anyway. As you were.", "Now, back to that one.")


class Station:
    def __init__(self, folder=STATE, models=False, projects=("june",), show=print):
        self.names = sorted(p.name for p in CLANKERS.glob("*") if (p / "CARD.org").is_file())
        self.files = [PROJECTS / name / f"{name}.org" for name in projects]
        self.stamps = None
        self.history = History(folder)
        self.desk = Desk(self.history.told)
        self.writer = Writer(models, self.names)
        self.pocket = Pocket()
        self.room = Room()
        self.stir = aio.Event()  # Something may have changed: look again.
        self.skipped = False
        self.on_air = None  # The card being spoken.
        self.show = show
        self.ahead = None  # The next story, being written while this one is heard.
        self.left = None  # The rest of a story that was cut off.

    def read_board(self):
        """Take in the project files if one has changed. A file caught half written keeps the board as it was."""
        stamps = [file.stat().st_mtime_ns for file in self.files]
        if stamps == self.stamps:
            return
        tasks = {}
        for file in self.files:
            tasks |= board(file.read_text(), self.names)
        if tasks:
            self.stamps = stamps
            self.desk.scan(tasks)

    async def keep_reading(self):
        while True:
            try:
                before = set(self.desk.news)
                self.read_board()
                if set(self.desk.news) - before:
                    self.stir.set()
            except OSError:
                pass
            await aio.sleep(1)

    def pressing(self):
        return max((card.urgency for card in self.desk.news.values()), default=0)

    async def wait(self, seconds, over=1):
        """Rest, unless news of at least OVER, a skip, June speaking or the microphone comes first. True when undisturbed."""
        until = time.monotonic() + seconds
        while (left := until - time.monotonic()) > 0:
            if self.skipped or self.room.june or self.room.listening or self.pressing() >= over:
                return False
            self.stir.clear()
            try:
                await aio.wait_for(self.stir.wait(), left)
            except TimeoutError:
                pass
        return True

    async def play(self, pcm, over=3):
        """How much of PCM was heard, from 0 to 1. A question stops it at once, and so do a skip, June and the microphone."""
        long = len(pcm) / RATE / 2
        p = await child(
            "pw-play", "--raw", f"--rate={RATE}", "--channels=1", "--format=s16", "--latency=40ms", "--media-role=Music",
            "-P", '{ media.name = "Workshop Radio" node.name = "workshop-radio" }', "-", stdin=aio.subprocess.PIPE,
        )  # fmt: skip
        begun = time.monotonic()
        playing = aio.create_task(p.communicate(pcm))
        resting = aio.create_task(self.wait(long + 10, over))
        try:
            await aio.wait((playing, resting), return_when=aio.FIRST_COMPLETED)
            if playing.done():
                if p.returncode:
                    raise OSError("pw-play failed")
                return 1.0
            return min(0.96, (time.monotonic() - begun) / long)
        finally:
            for job in (playing, resting):
                job.cancel()
            await aio.gather(playing, resting, return_exceptions=True)
            await close(p)

    async def prepare(self):
        """A lull's next story with its words written, or None when there is nothing left worth saying."""
        while deck := self.desk.deck():
            card = self.desk.look(await self.writer.choose(deck))
            self.desk.tell(card)
            try:
                if lines := await self.writer.write(card):
                    return card, lines
            except BaseException:
                self.desk.untell(card)
                raise
        return None

    async def drop_ahead(self):
        """Forget the prepared story, which then comes round again."""
        ahead, self.ahead = self.ahead, None
        if ahead:
            ahead.cancel()
            (ready,) = await aio.gather(ahead, return_exceptions=True)
            if isinstance(ready, tuple):
                self.desk.untell(ready[0])

    def stale(self, card):
        """Whether a story's job has moved on since its words were written."""
        return bool(card.task) and getattr(self.desk.tasks.get(card.task), "state", None) != card.state

    async def say(self, card, lines):
        """Speak a story, each line made while the one before is heard. Raises Cut if it is stopped."""
        made = aio.create_task(self.pocket.speak(lines[0][1], lines[0][0]))
        # Good news waits for the line to end; a question does not.
        over = max(card.urgency + 1, 3)
        try:
            if card.kind == "question":
                await self.play(await ding(), 4)
            for n, (who, text) in enumerate(lines):
                pcm = await made
                made = aio.create_task(self.pocket.speak(lines[n + 1][1], lines[n + 1][0])) if n + 1 < len(lines) else None
                self.show(f"{'June' if who == JUNE else card.who or 'Clanker'} · {text}")
                part = await self.play(pcm, over)
                self.history.add(who, text, card, part)
                if part < 1 or (n + 1 < len(lines) and self.pressing() > max(card.urgency, 1)):
                    # A line that was mostly heard is not said again, and June's last remark is not worth coming back for.
                    left = lines[n + (part > 0.7) :]
                    raise Cut(left if any(speaker == CLANKER for speaker, _ in left) or (left and not card.report) else ())
                await self.wait(0.18 if made and lines[n + 1][0] != who else 0.3, over)
        finally:
            if made:
                made.cancel()
                await aio.gather(made, return_exceptions=True)

    async def rest(self):
        await self.wait(self.desk.gap())

    async def broadcast(self):
        """The programme, until it is cancelled or the microphone opens."""
        reader = aio.create_task(self.keep_reading())
        room = aio.create_task(self.room.watch(self.stir.set))
        said_quiet = False
        try:
            while self.desk.tasks is None or self.room.known is None:
                for job in (reader, room):
                    if job.done():
                        job.result()
                        raise OSError("the sound server is not answering")
                await aio.sleep(0.05)
            while True:
                if self.room.listening:
                    return "the microphone opened"
                if room.done():
                    raise OSError("the sound server went away")
                if self.room.june:
                    self.show("  (June is speaking)")
                    while self.room.june and not self.room.listening:
                        self.stir.clear()
                        await self.stir.wait()
                    await aio.sleep(1.5)
                    continue
                self.skipped = False
                card = self.desk.next_news()
                if card:
                    said_quiet = False
                    self.desk.tell(card)
                    lines = await self.writer.write(card)
                else:
                    self.ahead = self.ahead or aio.create_task(self.prepare())
                    # News, June or a skip while the words are being written.
                    while not (self.left or self.ahead.done()):
                        if not await self.wait(0.2):
                            break
                    if not (self.left or self.ahead.done()):
                        await aio.sleep(0.05 if self.desk.news or self.room.june or self.room.listening else 0.2)
                        continue
                    if self.left:
                        ready, self.left = self.left, None
                    else:
                        ready, self.ahead = self.ahead.result(), None
                    if ready is None:
                        if not said_quiet:
                            said_quiet = True
                            ready = quiet_card()
                        else:
                            await self.wait(20)
                            continue
                    card, lines = ready
                    if self.stale(card):
                        self.desk.untell(card)
                        continue
                self.note()
                if not lines:
                    continue
                self.on_air = card
                # The next one is written while this one is heard.
                if not self.desk.news and card.key != "quiet":
                    self.ahead = self.ahead or aio.create_task(self.prepare())
                try:
                    await self.say(card, lines)
                except Cut as cut:
                    if self.skipped:
                        self.show("  (skipped)")
                    elif cut.left:
                        back = [] if lines[0][1] in BACK else [(JUNE, BACK[len(self.history.lines) % len(BACK)])]
                        self.left = card, [*back, *cut.left]
                except aio.CancelledError:
                    self.desk.untell(card)  # Paused: it comes round again.
                    raise
                finally:
                    self.on_air = None
                    self.history.remember(self.desk.told)
                await self.rest()
        finally:
            for job in (reader, room):
                job.cancel()
            await aio.gather(reader, room, return_exceptions=True)
            await self.drop_ahead()
            if self.left:
                self.desk.untell(self.left[0])
                self.left = None
            await self.pocket.stop()

    def note(self):
        for note in self.writer.notes:
            self.show(f"  ({note})")
        self.writer.notes.clear()


def quiet_card():
    return Card("quiet", "aside"), [(JUNE, "And that's everything on the board. I'll keep an eye on it, and pipe up when something moves.")]


async def chat(history, copy):
    """Over to June's ordinary chat. Nothing is sent and no microphone is opened."""
    if copy:
        try:
            await run(["wl-copy"], history.quote().encode())
            print("What you just heard is on the clipboard; paste it to ask about it.")
        except (OSError, TimeoutError):
            print(history.quote())
    await run(["june-desktop", "tab", "june"])
    await run(["june-desktop", "open"])


KEYS = {b" ": "pause", b"n": "skip", b"h": "recent", b"c": "chat", b"r": "refer", b"q": "stop", b"\x1b": "stop", b"": "stop"}
HELP = "space pause · n next · h what was said · c chat with June · r the same, with what you heard on the clipboard · q stop"


def socket_path():
    return Path(os.environ["XDG_RUNTIME_DIR"]) / "workshop-radio.sock"


async def tell(what):
    """Press a key of the radio that is on, from anywhere, such as a key binding."""
    try:
        reader, writer = await aio.open_unix_connection(socket_path())
    except OSError:
        sys.exit("The radio is not on.")
    writer.write(what.encode() + b"\n")
    print((await reader.read()).decode(), end="")
    writer.close()


async def listen(models, projects, folder=STATE):
    lock = (folder / "heard.lock").open("a")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        sys.exit("The radio is already on.")
    station = Station(folder, models, projects)
    orders = aio.Queue()
    loop = aio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT, signal.SIGTSTP):
        loop.add_signal_handler(sig, orders.put_nowait, "stop")

    async def told(reader, writer):
        what = (await reader.readline()).decode().strip()
        if what in KEYS.values():
            orders.put_nowait(what)
        writer.write((station.history.screen() + "\n" if what == "recent" else "").encode())
        writer.close()

    socket_path().unlink(missing_ok=True)
    server = await aio.start_unix_server(told, socket_path())
    keyboard = sys.stdin.isatty()
    if keyboard:
        fd = sys.stdin.fileno()
        saved = termios.tcgetattr(fd)
        tty.setcbreak(fd)
        loop.add_reader(fd, lambda: orders.put_nowait(KEYS.get(os.read(fd, 1), "")))
    print(f"Workshop Radio, with {'the models writing' if models else 'set phrases'}\n{HELP}\n", flush=True)
    stream = aio.create_task(station.broadcast())
    order = aio.create_task(orders.get())
    what = "stop"
    try:
        while True:
            await aio.wait([order, stream] if stream else [order], return_when=aio.FIRST_COMPLETED)
            if stream and stream.done():
                why = stream.exception() or stream.result()
                print(f"Off the air: {why or type(why).__name__}. Space brings it back.", flush=True)
                stream = None
            if not order.done():
                continue
            what, order = order.result(), aio.create_task(orders.get())
            if what in ("stop", "chat", "refer"):
                break
            if what == "recent":
                print(station.history.screen(), flush=True)
            elif what == "skip":
                station.skipped = True
                station.stir.set()
            elif what == "pause" and stream:
                stream.cancel()
                await aio.gather(stream, return_exceptions=True)
                stream = None
                print("Paused", flush=True)
            elif what == "pause":
                station.room = Room()
                stream = aio.create_task(station.broadcast())
                print("On the air", flush=True)
    finally:
        if keyboard:
            loop.remove_reader(fd)
            termios.tcsetattr(fd, termios.TCSADRAIN, saved)
        order.cancel()
        server.close()
        socket_path().unlink(missing_ok=True)
        if stream:
            stream.cancel()
            await aio.gather(stream, return_exceptions=True)
    if what in ("chat", "refer"):
        await chat(station.history, what == "refer")


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description="Workshop Radio for kit")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--listen", action="store_true", help="go on the air")
    mode.add_argument("--recent", action="store_true", help="the last few lines")
    mode.add_argument("--tell", choices=sorted(set(KEYS.values())), help="control the radio that is on, from anywhere")
    parser.add_argument("--models", action="store_true", help="let June's chat model order the stories and her patter model write her lines")
    parser.add_argument("--project", action="append", help="a project under ~/org/projects to report on (june)")
    args = parser.parse_args()
    if args.recent:
        print(History(STATE).screen())
    elif args.tell:
        aio.run(tell(args.tell))
    else:
        aio.run(listen(args.models, args.project or ["june"]))
