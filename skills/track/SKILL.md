---
name: track
description: >
  Turns the current agent session into an Org task when it was started by hand
  and has none: works out the project, writes the task from what was asked and
  done so far, sets its state, and links the session, so it shows on June's
  boards and can be reopened. Use when Jon runs /track, or says "track this",
  "make a task from this session", or "put this on the board". Not for
  pasted messages or notes (org-triage), and not in a dispatched session,
  which already has its task.
---

# Track this session

Jon started this session by hand, and it has grown into something worth
keeping. Put it on record in one go, from what you already know. He should not
have to explain it again, so do not interview him.

Anything he types after the command is a hint: a project, a state, a title, or
what to stress. It outranks your own reading.

`track` below is the script beside this file. Use its full path.

## 1. Look for a task first

Run `track where`. It lists the headings that already link this session.

Read each one it lists, then compare it with what this session has done since.

- **Everything is already on record:** Jon has probably run this by mistake or
  forgotten. Write nothing and change no state. Tell him which task it is and
  the state it is in, and stop.
- **An open one covers this work:** bring that task up to date, as
  `project-org-tasks` describes, and say so. Do not add another.
- **A finished one, and the new work is a follow-up to it:** reopen that task
  as `project-org-tasks` describes, rather than adding another.
- **The new work is separate from all of them, or there are none:** carry on.
  Write only the new work, not what those tasks already hold.

If you cannot tell which, write nothing and ask him in one line. A message
that only talks about `/track` is not a request to run it.

Then pick the file and read it. `project-org-tasks` says which: the project
whose repository this session worked in, else the project it was about, else an
area file or `todo.org` for a small one-off. If an open heading there already
describes this work, update it and link this session with
`org-edit session FILE HEADING`.

Ask only when two projects fit equally well, and then in one line. Never
create a project for this unless Jon asks.

## 2. Write the task

- **Title:** the outcome, starting with a verb, as Jon would look for it. Not
  "Session about X".
- **State:** `WORK` if there is more to do here now, `LOOK` if it is finished
  or waiting for Jon to check or answer something, `DONE` if he has already
  accepted it or it needed no review, `HOLD` if it waits on something outside,
  `TODO` if he is putting it aside. Never `AUTO`.
- **Body:** the sections that have something to say, in this order.
  - `** Scope`: what Jon asked for and the limits he set, in his words where
    they are short.
  - `** Checklist`: what was done, ticked, and what is left, unticked. Tick
    only what you did or checked in this session.
  - `** Decisions`: choices made and why, when they will matter later.
  - `** Outcome` and `** Verification`: for finished work, the result, the
    commits, and what was really tested.

Write what someone picking this up next month needs, not what happened in
order. Follow the Org rules in the global instructions. Leave out secrets, and
anything Jon said in passing that is not part of the work. If the session
covered unrelated things, track the main one and name the others in your
reply.

## 3. Create it

```sh
/path/to/skills/track/track new projects/portal/portal.org WORK 'Fix duplicate webhook delivery' <<'EOF'
** Scope
Prevent retries from applying the same delivery twice.

** Checklist
- [X] Reproduce the duplicate write.
- [ ] Add idempotency where deliveries are saved.
EOF
```

`LOOK`, `DONE` and `HOLD` also take a one-line report in your own voice as a
last argument. The script adds the ID, state and session link, and writes on
the host where June writes Org. If it fails, it says whether anything was
written. Running the same command again never makes a second task. It
refuses when an open task already links this session. Pass `--separate` after
`new` only when step 1 showed that this is different work. Do not edit
the file by hand to get around a failure. If the SSH key is locked, ask Jon to
unlock it.

## 4. Reply, then keep it current

Reply in one or two lines: the title, the file, the state, and what is left.
From here this is a normal task. Keep it current as `project-org-tasks`
describes, without being asked.
