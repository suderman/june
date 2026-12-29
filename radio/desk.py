"""Workshop radio. No task prose, terminal output or model prose crosses the desk."""

import os
import re
import time
from dataclasses import dataclass
from pathlib import Path

PROJECT = Path.home() / "org/projects/june/june.org"
CAST = {
    "biggs",
    "cid",
    "craft",
    "fuss",
    "gist",
    "grep",
    "gus",
    "neon",
    "nit",
    "null",
    "pax",
    "spur",
    "tally",
    "wedge",
}
TOPICS = [
    ("voice|speech|pocket|microphone", "the sound desk"),
    ("animat|paint|draw|comic|poses", "the art table"),
    ("phone|android|earbud", "the phone bench"),
    ("desktop|window", "the desktop"),
    ("chatter|broadcast", "the radio booth"),
]


@dataclass(frozen=True)
class Task:
    state: str
    who: str
    topic: str
    checked: int
    total: int


def board(org):
    result = {}
    for block in re.split(r"(?m)^\* ", org)[1:]:
        head, _, body = block.partition("\n")
        match = re.match(r"(WORK|AUTO|LOOK|DONE) (.+)", head)
        props = re.match(r"(?:CLOSED: [^\n]*\n)?:PROPERTIES:\n(.*?)^:END:$", body, re.MULTILINE | re.DOTALL)
        if not match or not props:
            continue
        fields = dict(re.findall(r"^:(ID|AGENT|ASKED):[ \t]+([^\n]+)", props[1], re.MULTILINE))
        key = fields.get("ID", "")
        if not re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", key):
            continue
        state, title = match.groups()
        if state == "LOOK" and "ASKED" in fields:
            state = "ASK"
        who = fields.get("AGENT")
        topic = next((name for pattern, name in TOPICS if re.search(pattern, title.lower())), "the workshop")
        checklist = re.search(r"(?ms)^\*\* Checklist[ \t]*\n(.*?)(?=^\*\* |\Z)", body)
        boxes = re.findall(r"^- \[([ Xx-])\]", checklist[1], re.MULTILINE) if checklist else []
        result[key] = Task(
            state,
            who.title() if who in CAST else "The team",
            topic,
            sum(b in "Xx" for b in boxes),
            len(boxes),
        )
    return result


@dataclass(frozen=True)
class Story:
    lines: tuple
    priority: int = 0
    guest: bool = False
    key: str = ""


def update(key, old, task):
    place, who = task.topic, task.who
    if not old or old.state != task.state:
        if task.state == "ASK":
            return Story(
                (
                    f"Hold that thought. A question for you just came in from {place}.",
                    f"Over to {place}. There’s a new question waiting for you.",
                ),
                3,
                key=key,
            )
        if task.state == "LOOK":
            return Story(
                (
                    f"A job at {place} just went up for review.",
                    f"From {place}, the next call goes to the reviewer.",
                ),
                2,
                key=key,
            )
        if task.state == "WORK":
            return Story(
                (
                    f"Back in motion at {place}. {who} just took a spot on the board.",
                    f"And we’re off at {place}. {who} has a job in play.",
                ),
                1,
                key=key,
            )
        if old and task.state == "DONE":
            return Story((f"That’s one across the line at {place}. The job is marked done.",), 2, key=key)
    elif task.state == "WORK" and task.checked > old.checked:
        return Story(
            (f"A quick count from {place}. We’ve checked off {task.checked} of the {task.total} boxes.",),
            1,
            who != "The team",
            key,
        )


def features(tasks, index):
    work = [t for t in tasks.values() if t.state == "WORK"]
    queued = sum(t.state == "AUTO" for t in tasks.values())
    asking = sum(t.state == "ASK" for t in tasks.values())
    lines = {
        "queue": (
            f"Coming up on the June board, the queue stands at {queued}.",
            f"A peek at the starting gate. The queue count is {queued}.",
        ),
        "clock": (
            time.strftime("Here on Kit, the clock reads %I:%M %p."),
            time.strftime("Time check from the booth. It’s %I:%M %p."),
        ),
        "host": (
            f"Under the hood, Kit has {os.cpu_count()} logical processors.",
            f"Count the lanes on Kit and you get {os.cpu_count()} logical processors.",
        ),
        "review": (f"The question count on the June board is {asking}.",),
    }
    load = round(os.getloadavg()[0], 1)
    lines["load"] = (f"Here’s the pulse of Kit. The one minute load average is {load}.",)
    if work:
        t = work[index % len(work)]
        lines["floor"] = (
            f"Let’s drop by {t.topic}. {t.who} has a job on the board.",
            f"Over at {t.topic}, {t.who} is on the roster.",
        )
        if t.total:
            lines["checklist"] = (
                f"The tally at {t.topic} is {t.checked} out of {t.total} boxes checked.",
                f"At {t.topic}, {t.total} boxes on the list, and {t.checked} ticked off.",
            )
        if t.checked and t.checked * 2 == t.total:
            lines["half"] = (
                f"Halfway down the list at {t.topic}. Half the work? Well, that depends on the boxes.",
            )
        elif t.total > 1 and t.total - t.checked == 1:
            lines["last"] = (f"Just one open box at {t.topic}. The one that always looks so small on paper.",)
        # Start with the floor, then drift out to Kit. Each return visits a different job.
        return {key: lines[key] for key in ("floor", "half", "last", "checklist", *lines) if key in lines}
    return lines


class Desk:
    def __init__(self):
        self.tasks = None
        self.pending = {}
        self.recent = {}
        self.turn = 0
        self.lull = 0

    def scan(self, tasks):
        if self.tasks is None or "open" in self.pending:
            count = sum(t.state == "WORK" for t in tasks.values())
            self.pending["open"] = Story(
                (
                    f"This is June, coming to you from the workshop. We’ve got {count} in play.",
                    f"Welcome to the workshop. June here, with {count} on the active board.",
                )
            )
        if self.tasks is not None:
            for key in list(self.pending):
                if key != "open" and key not in tasks:
                    del self.pending[key]
            for key, task in tasks.items():
                old = self.tasks.get(key)
                if old == task:
                    continue
                if not old or old.state != task.state:
                    self.pending.pop(key, None)
                item = update(key, old, task)
                if item:
                    self.pending[key] = item
                elif key in self.pending and old and (task.checked, task.total) != (old.checked, old.total):
                    del self.pending[key]
        self.tasks = tasks

    def pop(self):
        key = max(self.pending, key=lambda k: self.pending[k].priority)
        self.lull = 0
        return self.pending.pop(key)

    def options(self, now):
        options = features(self.tasks, self.turn)
        return {
            k: v
            for k, v in options.items()
            if now - self.recent.get(v[0], -999) >= 180 and now - self.recent.get(k, -999) >= 120
        }

    def fill(self, lines, now):
        self.recent = {k: v for k, v in self.recent.items() if now - v < 180}
        self.recent[lines[0]] = now
        self.lull = min(4, self.lull + 1)
        return Story(lines)

    def gap(self):
        return (2, 5, 10, 18, 30)[self.lull]
