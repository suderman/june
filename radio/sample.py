"""python3 sample.py OUT.wav [SECONDS]: the real programme, written to a file instead of played.

The board, reports, steps, models and voices are the real ones. Rests are shortened, and two events are invented so that
a break-in can be heard: a job ticks something off, and later a clanker asks a question."""

import argparse
import array
import asyncio as aio
import os
import tempfile
import wave
from dataclasses import replace
from pathlib import Path

from radio import RATE, Room, Station, silence


class Tape(Station):
    def __init__(self, folder, seconds, **options):
        super().__init__(folder, **options)
        self.tape = bytearray()
        self.seconds = seconds
        self.events = [(seconds * 0.35, self.tick), (seconds * 0.62, self.question)]
        self.room = Still()

    @property
    def at(self):
        return len(self.tape) / RATE / 2

    async def keep_reading(self):
        self.read_board()
        await aio.Event().wait()

    def change(self, now, **new):
        for key, task in self.desk.tasks.items():
            if task.state == now and (any(not done for done, _ in task.boxes) if now == "WORK" else task.who):
                self.desk.scan(self.desk.tasks | {key: replace(task, **{k: v(task) for k, v in new.items()})})
                return self.show(f"  (invented at {self.at:.0f} s: {task.title})")
        self.show("  (no task for the invented event)")

    def tick(self):
        def ticked(task):
            n = next(n for n, (done, _) in enumerate(task.boxes) if not done)
            return tuple((done or i == n, words) for i, (done, words) in enumerate(task.boxes))

        self.change("WORK", boxes=ticked)

    def question(self):
        self.change("LOOK", state=lambda task: "ASK")

    async def play(self, pcm, over=3):
        long = len(pcm) / RATE / 2
        if self.events and self.at + long > self.events[0][0]:
            when, event = self.events.pop(0)
            event()
            if self.pressing() >= over:
                heard = array.array("h", pcm[: max(0, int((when - self.at) * RATE)) * 2 or RATE])
                for n in range(1, min(480, len(heard)) + 1):
                    heard[-n] = heard[-n] * n // 480
                self.tape += heard.tobytes() + silence(0.12)
                return min(0.96, len(heard) / RATE / long)
        self.tape += pcm
        return 1.0

    async def wait(self, seconds, over=1):
        if seconds == 0.2:  # Waiting for words, not a rest that is heard.
            await aio.sleep(0.05)
            return self.pressing() < over
        self.tape += silence(min(seconds, 2.2))
        return True

    async def rest(self):
        await super().rest()
        if self.at >= self.seconds:
            raise EOFError


class Still(Room):
    async def watch(self, notify):
        self.known = frozenset()
        await aio.Event().wait()


async def main(out, seconds, models):
    with tempfile.TemporaryDirectory(prefix="june-radio-") as folder:
        tape = Tape(Path(folder), seconds, models=models)
        try:
            await tape.broadcast()
        except EOFError:
            pass
        with wave.open(str(out), "wb") as wav:
            wav.setparams((1, 2, RATE, 0, "NONE", ""))
            wav.writeframes(tape.tape)
        print(f"{tape.at:.0f} s, {len(tape.history.lines)} lines")


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    parser.add_argument("seconds", type=float, nargs="?", default=150)
    parser.add_argument("--no-models", action="store_true")
    args = parser.parse_args()
    aio.run(main(args.out, args.seconds, not args.no_models))
