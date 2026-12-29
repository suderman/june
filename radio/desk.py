"""What the workshop radio may know. Read only: Org task records, the shape of an agent's recent steps, and this host.

A Card is one thing to talk about. Its facts are short plain sentences made here; a report is the line a clanker wrote
for June to quote when it finished. Notes from Jon and June, task bodies, and anything a session printed never get in.
"""

import json
import os
import re
import subprocess
import time
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

HOME = Path.home()
PROJECTS = HOME / "org/projects"
CLANKERS = HOME / ".local/share/june/clankers"
SESSIONS = {
    "claude": (HOME / ".local/state/june/accounts", "claude*/projects/*/{}.jsonl"),
    "codex": (HOME / ".codex/sessions", "*/*/*/rollout-*{}.jsonl"),
}
DAY = 86400


@dataclass(frozen=True)
class Task:
    key: str
    state: str
    title: str
    who: str = ""
    boxes: tuple = ()  # (ticked, words) for each line of the checklist
    reports: tuple = ()  # (when, state, words), newest first
    session: tuple = ()  # (agent, host, id)

    @property
    def ticked(self):
        return sum(done for done, _ in self.boxes)


def section(pattern, text):
    found = re.search(pattern, text, re.MULTILINE | re.DOTALL)
    return found[1] if found else ""


def board(org, names=()):
    """The first-level tasks of an Org file by ID."""
    tasks = {}
    for block in re.split(r"(?m)^\* ", org)[1:]:
        head, _, body = block.partition("\n")
        match = re.match(r"(WORK|AUTO|LOOK|DONE) (.+?)(?:\s+:[\w@:]+:)?\s*$", head)
        drawer = section(r"\A(?:CLOSED:[^\n]*\n)?:PROPERTIES:\n(.*?)^:END:$", body)
        fields = dict(re.findall(r"^:(ID|AGENTS?|ASKED):[ \t]+(\S+)", drawer, re.MULTILINE))
        if not match or "ID" not in fields:
            continue
        state, title = match.groups()
        # A date or a time in a title is for the eye.
        title = re.sub(r"( (on|in|from|of|at|the morning))* (\d{4}-\d\d-\d\d|\d\d?:\d\d)\b", "", title)
        who = fields.get("AGENT") or fields.get("AGENTS", "")
        log = section(r"^:LOGBOOK:\n(.*?)^:END:$", body)
        # Only the note of a change of state is a report. Entries signed by Jon, June or an agent are left alone.
        reports = [
            (datetime.strptime(at, "%Y-%m-%d %H:%M").timestamp(), to, words)
            for to, at, clock, words in (
                (m[1], f"{m[2]} {m[3]}", m[3], m[4])
                for m in re.finditer(
                    r'^- State "(\w+)"[^\[\n]*\[(\d{4}-\d\d-\d\d) \w+ (\d\d:\d\d)\] \\\\\n  (\S[^\n]*)$', log, re.MULTILINE
                )
            )
        ]
        links = re.findall(r"\[\[herdr:(\w+)/(\w+):([0-9a-f-]{36})@", section(r"^:SESSIONS:\n(.*?)^:END:$", body))
        tasks[fields["ID"]] = Task(
            fields["ID"],
            "ASK" if state == "LOOK" and "ASKED" in fields else state,
            title,
            who.title() if who in names else "",
            tuple(
                (mark in "Xx", words)
                for mark, words in re.findall(
                    r"^- \[([ Xx-])\] (.+)$", section(r"^\*\* Checklist[ \t]*\n(.*?)(?=^\*+ |\Z)", body), re.MULTILINE
                )
            ),
            tuple(reports),
            (links[-1][1], links[-1][0], links[-1][2]) if links else (),
        )
    return tasks


# What a step was for, by what it ran. Only the name on the left ever leaves this file.
KINDS = [
    ("running tests", r"npm (run )?test|node[^|;]* --test|pytest|unittest|gradlew?[^|;]*[tT]est|flake check|cargo test"),
    ("building", r"nix build|gradlew?\b|cargo build|npm run build|\bmake\b"),
    ("saving work to Git", r"git (-C \S+ )?(commit|push)"),
    ("working on pictures or sound", r"ffmpeg|magick|comfy|screenshot|\.wav|\.mp4|\.png"),
    ("writing", r"apply_patch|cat > |sed -i|\btee\b"),
]
TOOLS = {"Edit": "writing", "Write": "writing", "WebSearch": "searching the web", "Agent": "briefing a helper"}


def steps(session, host, since):
    """[(when, kind)] for an agent on this host, from the end of its own session file."""
    agent, at, name = session
    if at != host or agent not in SESSIONS:
        return []
    root, pattern = SESSIONS[agent]
    files = sorted(root.glob(pattern.format(name)), key=lambda path: path.stat().st_mtime)
    if not files:
        return []
    found = []
    with files[-1].open("rb") as file:
        file.seek(max(0, file.seek(0, os.SEEK_END) - 3_000_000))
        for raw in file:
            if b'"tool_use"' not in raw and b'_call"' not in raw:
                continue
            try:
                row = json.loads(raw)
                when = datetime.fromisoformat(row["timestamp"]).timestamp()
                if when < since:
                    continue
                if agent == "claude":
                    calls = [
                        (part["name"], part["input"].get("command", ""))
                        for part in row["message"]["content"]
                        if part["type"] == "tool_use"
                    ]
                else:
                    call = row["payload"]
                    calls = [(call["name"], str(call.get("arguments") or call.get("input")))]
            except (ValueError, KeyError, TypeError, AttributeError):
                continue
            for tool, ran in calls:
                ran = re.sub(r"<<-?\s*['\"]?(\w+).*?\n\s*\1\b", "<<", ran, flags=re.DOTALL)  # not the text of a file it writes
                kind = TOOLS.get(tool) or next((k for k, p in KINDS if re.search(p, ran)), "reading and checking")
                found.append((when, kind))
    return found


@dataclass(frozen=True)
class Card:
    key: str
    kind: str  # question, finish, start, tick, visit, recap, aside or opening
    title: str = ""
    facts: tuple = ()
    who: str = ""
    report: str = ""
    state: str = ""
    task: str = ""
    at: float = 0

    @property
    def urgency(self):
        return {"question": 3, "finish": 2, "start": 1, "tick": 1, "opening": 1}.get(self.kind, 0)


WORDS = "no one two three four five six seven eight nine ten eleven twelve".split()


def cap(text):
    return text[:1].upper() + text[1:]


def count(n, thing="", many=""):
    number = WORDS[n] if n < len(WORDS) else str(n)
    return f"{number} {thing if n == 1 else many or thing + 's'}" if thing else number


def ago(when, now):
    minutes = (now - when) / 60
    if minutes < 4:
        return "just now"
    if minutes < 50:
        return f"about {count(round(minutes / 5) * 5, 'minute')} ago"
    if minutes < 80:
        return "about an hour ago"
    then, today = datetime.fromtimestamp(when), datetime.fromtimestamp(now)
    days = (today.date() - then.date()).days
    part = "morning" if then.hour < 12 else "afternoon" if then.hour < 18 else "evening"
    if days == 0:
        return "in the small hours" if then.hour < 5 else f"earlier this {part}" if minutes < 180 else f"this {part}"
    return f"yesterday {part}" if days == 1 else f"{count(days)} days ago"


def oclock(now):
    then = datetime.fromtimestamp(now)
    names = [*WORDS[1:], "one"]
    hour = names[(then.hour - 1) % 12]
    after = names[then.hour % 12]
    near = round(then.minute / 5) * 5
    if near in (0, 60):
        return f"about {hour if near == 0 else after} o'clock"
    if near in (15, 30, 45):
        return f"about {'half past' if near == 30 else 'quarter past' if near == 15 else 'quarter to'} {after if near == 45 else hour}"
    return f"about {near} past {hour}" if near < 30 else f"about {60 - near} to {after}"


def running(tasks):
    return [t for t in tasks.values() if t.state == "WORK"]


def finish(task, kind, now):
    when, _, words = task.reports[0] if task.reports else (now, "", "")
    return Card(
        f"report:{task.key}:{when:.0f}",
        kind,
        task.title,
        (f"The clanker finished {ago(when, now)}.",),
        task.who,
        words,
        task.state,
        task.key,
        when,
    )


def changed(old, task, now):
    """The card for a task that has just moved, if that is news."""
    if old is None or old.state != task.state:
        if task.state == "ASK":
            return Card(f"ask:{task.key}:{now:.0f}", "question", task.title, ("It has a question for you.",), task.who, "", "ASK", task.key, now)
        if task.state == "LOOK" or (task.state == "DONE" and old):
            return finish(task, "finish", now)
        if task.state == "WORK":
            return Card(f"start:{task.key}:{now:.0f}", "start", task.title, ("Work on this has just started.",), task.who, "", "WORK", task.key, now)
    elif task.state == "WORK" and task.ticked > old.ticked:
        before = {words for done, words in old.boxes if done}
        fresh = [words for done, words in task.boxes if done and words not in before]
        facts = [f"Just ticked off: {words}" for words in fresh[-1:]]
        facts.append(f"That makes {count(task.ticked)} of {count(len(task.boxes))} steps done.")
        return Card(f"tick:{task.key}:{task.ticked}", "tick", task.title, tuple(facts), task.who, "", "WORK", task.key, now)
    return None


def visit(task, host, now):
    """What a clanker at work is up to: its checklist, and the shape of its last ten minutes if it works on this host."""
    facts = []
    if task.boxes:
        facts.append(f"{cap(count(task.ticked))} of {count(len(task.boxes))} steps are done.")
        doing = next((words for done, words in task.boxes if not done), "")
        if doing:
            facts.append(f"The step after that: {doing}")
    done = steps(task.session, host, now - 600) if task.session else []
    if done:
        kinds = [kind for _, kind in done]
        most = max(set(kinds), key=kinds.count)
        facts.append(f"{cap(count(len(done), 'thing'))} tried in the last ten minutes, mostly {most}.")
        if kinds[-1] != most:
            facts.append(f"The latest was {kinds[-1]}.")
    elif task.session and task.session[1] == host:
        facts.append("Nothing has moved there in the last ten minutes.")
    return Card(f"visit:{task.key}", "visit", task.title, tuple(facts), task.who, "", "WORK", task.key, now)


# Closer looks the producer may ask for by name. Each is one fixed, read-only thing.
def capacity(tasks, now):
    rows = dict(re.findall(r"^(\w+):\s+(\d+)", Path("/proc/meminfo").read_text(), re.MULTILINE))
    free, total = (round(int(rows[name]) / 1048576) for name in ("MemAvailable", "MemTotal"))
    busy = os.getloadavg()[1] / (os.cpu_count() or 1)
    mood = "flat out" if busy > 0.9 else "working up a sweat" if busy > 0.4 else "barely breathing hard"
    return (f"This machine is {mood}.", f"It has {count(free)} gigs of memory free, out of {count(total)}.")


def commits(tasks, now):
    log = subprocess.run(
        ["git", "--no-optional-locks", "-C", HOME / "src/suderman/june", "log", "--since=midnight", "--format=%s"],
        capture_output=True, text=True, timeout=5,
    ).stdout.splitlines()  # fmt: skip
    if not log:
        return ()
    return (cap(f"{count(len(log), 'change has', 'changes have')} gone into June since midnight."),)


def queue(tasks, now):
    waiting = [t for t in tasks.values() if t.state == "AUTO"]
    if not waiting:
        return ("Nothing is queued up behind the jobs that are running.",)
    return (cap(f"{count(len(waiting), 'job is', 'jobs are')} queued."), f"First in line: {waiting[0].title}.")


def tally(tasks, now):
    midnight = datetime.fromtimestamp(now).replace(hour=0, minute=0, second=0).timestamp()
    today = sum(any(at >= midnight for at, _, _ in t.reports) for t in tasks.values())
    return (cap(f"{count(today, 'job has', 'jobs have')} reported in since midnight."), f"It is {oclock(now)}.")


LOOKS = {
    "capacity": (capacity, "how busy this machine is"),
    "commits": (commits, "what has gone into June's code today"),
    "queue": (queue, "what is waiting to start"),
    "tally": (tally, "the time, and how many jobs reported in today"),
}


class Desk:
    """What is on the board, what is news, and what has been said already."""

    def __init__(self, told=(), host=None, clock=time.time):
        self.tasks = None
        self.news = {}
        self.told = dict(told)
        self.host = host or os.uname().nodename
        self.clock = clock
        self.quiet = 0

    def scan(self, tasks):
        now = self.clock()
        if self.tasks is None:
            busy = running(tasks)
            facts = [f"It is {oclock(now)}.", cap(f"{count(len(busy), 'job')} on the go.")]
            facts += [f"{t.who or 'One of the crew'} is on a job to {t.title[:1].lower()}{t.title[1:]}" for t in busy[:2]]
            self.news["opening"] = Card("opening", "opening", "", tuple(facts), at=now)
        else:
            for key in self.tasks.keys() - tasks.keys():
                self.news.pop(key, None)
            for key, task in tasks.items():
                old = self.tasks.get(key)
                if old == task:
                    continue
                if old is None or old.state != task.state:
                    self.news.pop(key, None)
                card = changed(old, task, now)
                if card:
                    self.news[key] = card
        self.tasks = tasks

    def next_news(self):
        """The most pressing news, taken off the pile."""
        if not self.news:
            return None
        key = max(self.news, key=lambda k: self.news[k].urgency)
        self.quiet = 0
        return self.news.pop(key)

    def fresh(self, key, seconds):
        return self.clock() - self.told.get(key, 0) > seconds

    def deck(self):
        """Things to talk about while nothing is happening, best first."""
        now = self.clock()
        visits = [visit(t, self.host, now) for t in running(self.tasks) if self.fresh(f"visit:{t.key}", 480)]
        recaps, seen = [], set()
        for task in self.tasks.values():
            if task.state in ("LOOK", "ASK", "DONE") and task.reports and now - task.reports[0][0] < 2 * DAY:
                card = finish(task, "recap", now)
                if card.report not in seen and self.fresh(card.key, 3 * DAY):
                    seen.add(card.report)
                    recaps.append(card)
        recaps.sort(key=lambda card: -card.at)
        asides = []
        for name, (_, about) in LOOKS.items():
            if self.fresh(name, 2700):
                asides.append(Card(name, "aside", about))
        # A visit, then two stories, then a look around, and again.
        out = []
        while visits or recaps or asides:
            out += visits[:1] + recaps[:2] + asides[:1]
            visits, recaps, asides = visits[1:], recaps[2:], asides[1:]
        return out

    def look(self, card):
        """An aside is looked up only when its turn comes."""
        if card.kind != "aside" or card.facts:
            return card
        try:
            facts = LOOKS[card.key][0](self.tasks, self.clock())
        except (OSError, subprocess.SubprocessError, StopIteration, KeyError):
            facts = ()
        return Card(card.key, "aside", "", facts, at=self.clock())

    def tell(self, card):
        self.told[card.key] = self.clock()
        if card.kind == "opening":
            for task in running(self.tasks)[:2]:
                self.told.setdefault(f"visit:{task.key}", self.clock() - 300)  # It has just named them.
        if card.kind in ("start", "tick"):
            self.told[f"visit:{card.task}"] = self.clock()
        if not card.urgency:
            self.quiet += 1

    def untell(self, card):
        self.told.pop(card.key, None)

    def gap(self):
        """Seconds of rest after a story: brisk after news, longer as a lull goes on."""
        return (1.5, 3, 5, 8, 12, 16)[min(self.quiet, 5)]
