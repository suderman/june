import asyncio
import json
import os
import pty
import subprocess
import sys
import tempfile
import time
import unittest
from dataclasses import replace
from functools import partial
from pathlib import Path
from unittest.mock import AsyncMock, patch

import desk
import radio
import script
from desk import Card, Desk, board
from script import CLANKER, JUNE

NOW = 1798578000.0  # 2026-12-29 15:00 in Calgary
KEY = "12345678-1234-1234-1234-123456789abc"
ORG = f"""* WORK Animate the kettle :live:
:PROPERTIES:
:ID:       {KEY}
:AGENT:    biggs
:END:
:LOGBOOK:
- Jon [2026-12-29 Tue 14:00]: private words from Jon
- State "LOOK"       from "WORK"       [2026-12-29 Tue 13:00] \\\\
  The kettle boils in time with the music now.
- June [2026-12-29 Tue 12:00]: private words from June
- Agent [2026-12-29 Tue 12:00]: private words from an agent
:END:
:SESSIONS:
- [[herdr:here/claude:{KEY}@t1][claude@here/2026-12-29T1200]]
:END:
private words from the body

** Checklist
- [X] Fill it.
- [ ] Boil it.
"""


def task(**new):
    return replace(board(ORG, ["biggs"])[KEY], **new)


class DeskTest(unittest.TestCase):
    def desk(self, tasks, told=()):
        out = Desk(told, "here", lambda: NOW)
        out.scan(tasks)
        return out

    def test_reads_only_reports(self):
        t = task()
        self.assertEqual((t.state, t.title, t.who, t.ticked, len(t.boxes)), ("WORK", "Animate the kettle", "Biggs", 1, 2))
        self.assertEqual([words for _, _, words in t.reports], ["The kettle boils in time with the music now."])
        self.assertEqual(t.session, ("claude", "here", KEY))
        self.assertNotIn("private", str(t))
        # A stranger's name is not said, and a question shows as one.
        self.assertEqual(board(ORG.replace("biggs", "mallory"), ["biggs"])[KEY].who, "")
        self.assertEqual(board(ORG.replace("WORK A", "LOOK A").replace(":AGENT:", ":ASKED: yes\n:AGENT:"))[KEY].state, "ASK")
        self.assertEqual(board(ORG.replace("the kettle :live:", "it on 2026-12-29 at 12:41"))[KEY].title, "Animate it")

    def test_news(self):
        d = self.desk({KEY: task()})
        self.assertEqual(d.next_news().kind, "opening")
        d.scan({KEY: task(boxes=((True, "Fill it."), (True, "Boil it.")))})
        self.assertIn("Just ticked off: Boil it.", d.next_news().facts)
        other = task(key="other")
        d.scan({KEY: task(), "other": other})
        d.scan({KEY: task(state="LOOK"), "other": replace(other, state="ASK")})
        self.assertEqual([d.next_news().kind for _ in range(2)], ["question", "finish"])
        self.assertIsNone(d.next_news())
        # A question that is answered before it is told is not news any more.
        d.scan({KEY: task(state="ASK")})
        d.scan({KEY: task(state="HOLD")})
        self.assertIsNone(d.next_news())

    def test_each_story_once(self):
        done = task(state="LOOK", reports=((NOW - 3600, "LOOK", "It boils."),))
        d = self.desk({KEY: done, "twin": replace(done, key="twin"), "old": replace(done, key="old", reports=((NOW - 3 * 86400, "LOOK", "Old."),))})
        recaps = [c for c in d.deck() if c.kind == "recap"]
        self.assertEqual([c.report for c in recaps], ["It boils."])
        d.tell(recaps[0])
        again = self.desk(d.tasks, d.told)
        self.assertNotIn(recaps[0].key, [c.key for c in again.deck()])
        d.untell(recaps[0])
        self.assertIn(recaps[0].key, [c.key for c in d.deck()])

    def test_steps_are_only_kinds(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(desk.SESSIONS, {"claude": (Path(tmp), "{}.jsonl")}):
            stamp = "2026-12-29T21:58:00.000Z"
            calls = [
                ("Bash", {"command": "npm test -- private-token"}),
                ("Bash", {"command": "cat > x <<'E'\nnpm test\nE\nls"}),
                ("Edit", {"file_path": "private-token"}),
                ("Bash", {"command": "ls private-token"}),
            ]
            rows = [{"timestamp": stamp, "message": {"content": [{"type": "tool_use", "name": n, "input": i}]}} for n, i in calls]
            rows.insert(0, {"timestamp": "2026-12-29T12:00:00.000Z", "message": rows[0]["message"]})
            (Path(tmp) / f"{KEY}.jsonl").write_text("\n".join(map(json.dumps, rows)) + '\n{"cut "tool_use" off')
            kinds = [k for _, k in desk.steps(task().session, "here", NOW - 600)]
            self.assertEqual(kinds, ["running tests", "writing", "writing", "reading and checking"])
            self.assertEqual(desk.steps(task().session, "elsewhere", 0), [])
            self.assertNotIn("private", str(desk.visit(task(), "here", NOW)))

    def test_rests_grow(self):
        d = self.desk({KEY: task()})
        gaps = []
        for n in range(7):
            gaps.append(d.gap())
            d.tell(Card(str(n), "aside"))
        self.assertEqual(gaps, sorted(gaps))
        d.scan({KEY: task(state="ASK")})
        d.next_news()
        self.assertEqual(d.gap(), 1.5)


CARD = Card("k", "recap", "Animate the kettle", ("The clanker finished about 20 minutes ago.",), "Biggs", "Three of the tests passed on cog.", "LOOK", KEY)


class ScriptTest(unittest.IsolatedAsyncioTestCase):
    def test_guard(self):
        ok = lambda text: script.unsupported(text, CARD, ["biggs", "nit", "pax"])
        for text in ("Biggs has been at the kettle for twenty minutes or so.", "Three passed. No complaints, not one.", "Don't nit-pick."):
            self.assertEqual(ok(text), "", text)
        for text, why in {
            "Thirty-three of them, no less.": "number 33",
            "It took half an hour.": "number half",
            "Nit would be proud of that.": "name nit",
            "It's deployed everywhere, then.": "claim deploy",
            "Have a look in ~/src for more.": "markup",
            "word " * 80: "length",
        }.items():
            self.assertEqual(ok(text), why)
        self.assertEqual(script.unsupported("Half an hour ago, that was.", replace(CARD, facts=("About 30 minutes ago.",)), []), "")
        self.assertEqual(script.numbers("33 or thirty-three, twenty and 2"), {33, 20, 2})

    async def write(self, card, answers):
        writer = script.Writer(False, ["biggs", "nit"], AsyncMock(side_effect=answers))
        writer.models = {"chat": {}, "patter": {}}
        return writer, await writer.write(card)

    async def test_report_is_never_rewritten(self):
        writer, lines = await self.write(CARD, ["The kettle, then. Biggs?", "Cog'll be pleased."])
        self.assertEqual(lines, [(JUNE, "The kettle, then. Biggs?"), (CLANKER, CARD.report), (JUNE, "Cog'll be pleased.")])
        lead, remark = (call.args for call in writer.ask.call_args_list)
        self.assertNotIn("Three of the tests", str(lead))
        self.assertIn("Three of the tests", str(remark))

    async def test_falls_back(self):
        for answers in (["Biggs broke it. Over to them.", "-"], [TimeoutError(), TimeoutError()], ["", ""]):
            _, lines = await self.write(CARD, answers)
            self.assertEqual(lines[1], (CLANKER, CARD.report))
            self.assertIn("animate the kettle", lines[0][1])

    async def test_question_waits_for_no_model(self):
        writer, lines = await self.write(replace(CARD, kind="question", report="", facts=("It has a question for you.",)), [])
        writer.ask.assert_not_called()
        self.assertIn("Biggs has a question for you", lines[1][1])

    async def test_private_report(self):
        _, lines = await self.write(replace(CARD, report="The door code is 4417 and the password is hunter2."), ["The kettle. Biggs?"])
        self.assertNotIn("4417", str(lines))
        self.assertNotIn(CLANKER, [who for who, _ in lines])

    async def test_producer(self):
        writer = script.Writer(False, (), AsyncMock(return_value='["c2", "c0", "c99", "rm -rf"]'))
        writer.models = {"chat": {}}
        deck = [replace(CARD, key=str(n)) for n in range(4)]
        self.assertEqual([(await writer.choose(deck)).key for _ in range(2)], ["2", "0"])
        writer.ask.assert_called_once()

    async def test_real_call_has_no_tools(self):
        writer = script.Writer(False)
        writer.models = {"chat": {"provider": "test", "modelId": "a"}, "patter": {"modelId": "b"}}
        with patch("script.run", AsyncMock(return_value=b"Hello there.")) as call:
            await writer.model("patter", "s", {}, 1)
        self.assertTrue({"--no-tools", "--no-session", "--no-context-files", "test/b"} <= set(call.call_args.args[0]))


def tone(seconds):
    return b"\x00\x10" * int(radio.RATE * seconds)


class StationTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.station = radio.Station(Path(self.tmp.name), show=lambda *_: None)
        self.station.desk = Desk((), "here", lambda: NOW)
        self.station.desk.scan({KEY: task()})
        self.station.desk.next_news()
        self.station.pocket.speak = AsyncMock(return_value=tone(0.4))
        os.environ["PATH"] = f"{self.tmp.name}:{os.environ['PATH']}"
        (Path(self.tmp.name) / "pw-play").write_text("#!/bin/sh\ncat >/dev/null; sleep 0.4\n")
        (Path(self.tmp.name) / "pw-play").chmod(0o700)

    async def say(self, change, lines=((JUNE, "one two three four"), (CLANKER, "five six seven eight"))):
        async def later():
            await asyncio.sleep(0.2)
            change()
            self.station.stir.set()

        out = await asyncio.gather(self.station.say(CARD, list(lines)), later(), return_exceptions=True)
        return out[0], [row["text"] for row in self.station.history.lines]

    async def until(self, ready, seen):
        for _ in range(400):
            if ready():
                return
            await asyncio.sleep(0.02)
        self.fail(seen)

    async def test_uncut(self):
        self.assertEqual(await self.say(lambda: None), (None, ["one two three four", "five six seven eight"]))

    async def test_question_cuts_in(self):
        with patch("radio.ding", AsyncMock(return_value=b"")):
            out, heard = await self.say(lambda: self.station.desk.scan({KEY: task(state="ASK")}))
        self.assertIsInstance(out, radio.Cut)
        self.assertEqual(len(heard), 1)
        self.assertTrue(heard[0].endswith("…") and "four" not in heard[0], heard)
        self.assertEqual(out.left, [(JUNE, "one two three four"), (CLANKER, "five six seven eight")])

    async def test_comes_back_to_a_cut_story(self):
        """Through the real loop: the question is told, then the rest of the story, and nothing is said twice whole."""
        s = self.station
        said = []
        s.show = lambda line: said.append(line)
        s.room.watch = lambda _: asyncio.Event().wait()
        s.room.known = frozenset()
        s.keep_reading = asyncio.Event().wait
        s.writer.write = AsyncMock(side_effect=lambda c: [(JUNE, "A question.")] if c.kind == "question" else [(JUNE, "The lead."), (CLANKER, "The report."), (JUNE, "A remark.")])
        s.desk.deck = lambda: [replace(CARD, key=str(n), task="") for n in range(2) if str(n) not in s.desk.told]
        with patch("radio.ding", AsyncMock(return_value=b"")), patch.object(s.desk, "gap", lambda: 0.05):
            air = asyncio.create_task(s.broadcast())
            await self.until(lambda: said[-1:] == ["Biggs · The report."], said)
            s.desk.scan({KEY: task(state="ASK")})
            s.stir.set()
            await self.until(lambda: said.count("June · The lead.") == 2, said)
            air.cancel()
            await asyncio.gather(air, return_exceptions=True)
        first = said[: said.index("June · The lead.", 1)]
        self.assertEqual(first[:3], ["June · The lead.", "Biggs · The report.", "June · A question."])
        self.assertIn(first[3].removeprefix("June · "), radio.BACK)
        self.assertEqual(first[4:], ["Biggs · The report.", "June · A remark."])
        # The second story was cut by the pause, so it comes round again; the first does not.
        self.assertIn("0", s.desk.told)
        self.assertNotIn("1", s.desk.told)

    async def test_finish_waits_for_the_line(self):
        out, heard = await self.say(lambda: self.station.desk.scan({KEY: task(state="LOOK")}))
        self.assertIsInstance(out, radio.Cut)
        self.assertEqual(heard, ["one two three four"])

    async def test_microphone_and_june_cut_in(self):
        for name in ("listening", "june"):
            out, _ = await self.say(partial(setattr, self.station.room, name, True))
            self.assertIsInstance(out, radio.Cut, name)
            setattr(self.station.room, name, False)

    async def test_stale_story_is_dropped(self):
        self.assertFalse(self.station.stale(replace(CARD, state="WORK")))
        self.assertTrue(self.station.stale(CARD))

    async def test_reference(self):
        self.station.history.add(CLANKER, "The kettle boils.", CARD)
        with patch("radio.run", AsyncMock()) as run:
            await radio.chat(self.station.history, True)
        self.assertIn(f"[[id:{KEY}][Animate the kettle]]".encode(), run.call_args_list[0].args[1])
        self.assertEqual([call.args[0] for call in run.call_args_list[1:]], [["june-desktop", "tab", "june"], ["june-desktop", "open"]])

    async def test_damaged_history(self):
        (Path(self.tmp.name) / "heard.json").write_text('[{"at')
        self.assertEqual(radio.History(Path(self.tmp.name)).lines, [])


class TerminalTest(unittest.TestCase):
    def test_whole_programme(self):
        """The real loop in a terminal, with a stand-in voice, player, sound server and desktop."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            project = root / "org/projects/june/june.org"
            project.parent.mkdir(parents=True)
            project.write_text(ORG)
            for name, body in {
                "pw-play": 'echo $$ >> "$HOME/players"; exec sleep 20',
                "june-desktop": 'echo "$@" >> "$HOME/chat"',
                "pactl": 'case "$1" in subscribe) exec sleep 60;; esac; echo "[]"',
            }.items():
                (root / name).write_text(f"#!/bin/sh\n{body}\n")
                (root / name).chmod(0o700)
            master, slave = pty.openpty()
            code = """
import asyncio, radio
from pathlib import Path
from unittest.mock import AsyncMock
radio.Pocket.speak = AsyncMock(return_value=bytes(480000))
radio.ding = AsyncMock(return_value=bytes(4800))
asyncio.run(radio.listen(False, ["june"], Path.home()))
"""
            players = lambda: (root / "players").read_text().split() if (root / "players").exists() else []

            def wait_for(ready, what):
                for _ in range(300):
                    if ready():
                        return
                    time.sleep(0.02)
                os.set_blocking(master, False)
                self.fail(f"{what}: {os.read(master, 9999).decode()}")

            env = {**os.environ, "HOME": tmp, "PATH": f"{tmp}:{os.environ['PATH']}", "XDG_RUNTIME_DIR": tmp}
            with subprocess.Popen([sys.executable, "-B", "-c", code], cwd=Path(__file__).parent, stdin=slave, stdout=slave, env=env) as proc:
                try:
                    wait_for(lambda: len(players()) == 1, "nothing played")
                    project.write_text(ORG.replace("* WORK", "* LOOK").replace(":AGENT:", ":ASKED: yes\n:AGENT:"))
                    wait_for(lambda: len(players()) == 2, "the question did not break in")
                    os.write(master, b" ")
                    time.sleep(0.3)
                    self.assertFalse(any(Path("/proc", pid).exists() for pid in players()))
                    os.write(master, b" ")
                    wait_for(lambda: len(players()) == 3, "it did not come back")
                    subprocess.run([sys.executable, "-B", "radio.py", "--tell", "chat"], cwd=Path(__file__).parent, env=env, check=True)
                    self.assertEqual(proc.wait(timeout=5), 0)
                    self.assertEqual((root / "chat").read_text(), "tab june\nopen\n")
                    self.assertFalse(any(Path("/proc", pid).exists() for pid in players()))
                    self.assertNotIn("private", (root / "heard.json").read_text())
                finally:
                    proc.kill()
                    os.close(master)
                    os.close(slave)


if __name__ == "__main__":
    unittest.main()
