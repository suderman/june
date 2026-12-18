---
name: project-org-tasks
description: >
  Maintains Jon's Org work record for substantive project work. Maps active
  work to a logical project at ~/org/work/<domain>/<project>/<project>.org,
  where a project may reference zero, one, or many repositories. Creates or
  resumes task threads, tracks scope, checklists, follow-ups, verification, and
  TODO state, links agent sessions (herdr: links), and follows the rules for autonomous
  AUTO tasks. Uses dated task directories for supplied material. Use during
  implementation, debugging, refactoring, actionable reviews, explicit project
  ideas, and other substantive work that should persist across sessions. Skip
  quick informational questions, read-only lookups, isolated commands, and
  trivial edits unless Jon asks to track them.
---

# Project Org Tasks

Keep Jon's Org project record in step with substantive work. The project file
is the canonical planning record for a logical project or workstream. It is not
a transcript, agent scratchpad, repository README, or substitute for source
control. ~/org syncs between kit, cog, bot, and Jon's phone through Syncthing.

## Activation

Use this skill automatically for substantive work on a tracked project,
including repository work when the repository belongs to one, unless Jon opts
out. Keep it active through follow-up requests in the same thread, and
synchronize the project file before the final report.

## Layout

```text
~/org/work/<domain>/
├── northwind.org                       client file
└── portal/
    ├── portal.org                      project file
    ├── checkout.org                    feature file, linked from it
    ├── notes.org                       project notes, linked from it
    └── 2026-09-20-update-selector/     task directory
```

- A domain groups related work. Its direct child Org files are client files;
  its direct child directories are projects, each with a same-named project
  file.
- A project is a logical workstream, not a repository. It may reference zero,
  one, or many repositories, and a repository may serve more than one project.
  A project's client does not change its path; projects are never nested under
  a client directory.
- A project's `notes.org` holds what anyone working on it should know and
  does not change task to task: systems, environments, quirks, gotchas,
  people's preferences. Agents read it before working on the project and
  add to it, one list item per fact under a fitting heading; link it from
  the project file's preamble when creating it. It holds no tasks or states.
  A repository's `AGENTS.md` and `.agents/skills` may be shared with other
  contributors or public, so they hold only what suits everyone there, and
  change only when Jon approves.
- Repositories keep their real hosting namespace, for GitHub
  `~/src/<owner>/<repository>`. Never reshape `~/src` to mirror `~/org/work`,
  or the reverse. Matching names are a convention, not an invariant.
- Repository-local `work/` directories are not part of this system. Never look
  for, create, or use them.

## Find the project file

1. Honor a project file or directory Jon names.
2. Inside `~/org/work/<domain>/<project>/`, use that project's file.
3. In a Git repository, find the project whose repository link resolves to the
   nearest Git root. If several match, pick the one that fits the request; ask
   only when it is genuinely ambiguous.
4. For `~/src/<namespace>/<repository>`, an existing
   `~/org/work/<namespace>/<repository>/<repository>.org` is a strong default.
5. With no reliable mapping, ask for the project rather than inventing one from
   repository ownership. A repository basename is only a candidate name.

Read the project file before every edit, and merge any changes made since you
last read it. Stop and ask only when concurrent edits conflict with the same
thread. If a `<project>.sync-conflict-*.org` sits beside the project file,
resolve it with the `org-conflicts` skill before editing; another host's edits
may be in it.

## Project files

Create a project file only when substantive work begins, Jon asks to capture an
idea, or the project is otherwise clearly established.

```org
#+TITLE: Portal
#+CATEGORY: portal

Client: [[file:../northwind.org][Northwind]]

Repositories:
- portal: [[file:~/src/studio/portal/][local]] | [[https://github.com/studio/portal][GitHub]]
- portalfr: [[file:~/src/studio/portalfr/][local]] | [[https://github.com/studio/portalfr][GitHub]]
```

- Link repositories with `file:~/src/...` paths to their real location. Use
  ordinary relative links within the Org tree, such as `../northwind.org`.
- Normalize the `origin` remote to `https://github.com/owner/repository`
  without `.git`. Omit the GitHub link when there is no GitHub remote; never
  invent one. Omit `Repositories` for a project without any.
- List every repository that is part of the project in one file. Never create a
  second project file for a secondary repository.
- Link a matching client file when one exists. Never create a client file as a
  side effect. Edit a client file only for work that belongs to the client
  generally, or when Jon asks.
- Always set `#+CATEGORY`: the project slug when it is clear and at most 10
  characters, otherwise a recognizable name of at most 10 characters.
- Preserve existing metadata unless it is missing or demonstrably stale.
- Every first-level heading is one task, idea, bug, feature, or continuing
  thread. Never create a catch-all heading such as "Maintain this project".
- Never nest a heading with a TODO keyword under another one. When work
  splits into several tasks, give the parent no keyword and put the states
  on the children. A thread with a state keeps its sections, such as
  `Scope` and `Checklist`, as plain child headings.
- Add new first-level headings directly after the preamble, newest first.
- Give every new heading with a TODO keyword an ID as you write it, so
  `id:` links, `:DEPENDS:`, and dispatch can name it: a property drawer
  directly under the heading with `:ID:       ` and a fresh `uuidgen` value,
  as Emacs `org-id` writes it. To add one to an existing heading, run
  `org-edit id FILE HEADING`, which keeps an ID already there and prints it;
  an older install answers with usage, so write the drawer instead.

## Task directories and runtime files

A task may have a directory beside the project file for material that belongs
to that ask: emails, client documents, spreadsheets, screenshots, PDFs,
exports, task notes, and readable deliverables.

- Name it `YYYY-MM-DD-<slug>` with the date the task was first captured and a
  short kebab-case slug. Reuse it for the same thread.
- Create one only when there is material for it or Jon wants one.
- Never copy repository source or files that belong in Git into it, and never
  move supplied files into a repository.
- Keep project-wide material out of dated task directories.
- Do not delete or move task directories or supplied files when a task closes,
  unless Jon asks. Rename files only when it clearly helps. Preserve an
  existing property or link convention that ties a task to its directory.

Generated runtime files never go in ~/org, which syncs between hosts, or in a
repository. That covers capture payloads, replay trees, fixtures, databases,
audit scripts, logs, machine state, and manifests. Put them in:

```text
~/.local/state/org-work/<domain>/<project>/<YYYY-MM-DD-slug>/
```

This directory survives reboots and is neither synced nor in Git. Keep private
material owner-only. Link to it from the thread when useful instead of copying
it into Org. When moving existing runtime trees, verify hashes and update links;
scripts and manifests may keep their recorded paths, so review them before
another run.

### Hosts

Org syncs between hosts; `org-work` does not. bot is the always-on mini PC
that runs June and most unattended work; kit is Jon's desktop, usually on;
cog is the laptop, often asleep or offline. `ssh kit`, `ssh cog` and `ssh bot`
work between them for an hour after Jon unlocks his SSH key.

- Name the host in every runtime reference, since a bare path opens an empty
  folder on another machine: `[[file:~/.local/state/org-work/...][kit: <slug>]]`,
  or `kit:~/.local/state/org-work/...` in verbatim text.
- Before using a thread's runtime files, check `hostname`. If they are on
  another host, reach them over SSH. If the key is refused, ask Jon to unlock it
  rather than working around it. Do not rebuild or copy a tree to continue elsewhere without saying in
  the thread which copy is current.
- Put scheduled or long-running work on bot unless Jon says otherwise.

### Jobs that outlive the session

Anything left running or scheduled after the session ends, such as
`systemd-run` units and timers, runtime drop-ins under `/run`, or a local Git
remote another checkout uses, goes in the thread's `** Runtime` section. List
the host, unit or path, what depends on it, and when it ends or how to remove
it. Transient units suit bounded work with an end date; Jon will not see them
in `/etc/nixos`, and `/run` changes vanish on reboot. Anything meant to recur
past the task belongs in the NixOS configuration, through Jon. Before moving
or deleting an `org-work` tree, check its threads' `Runtime` sections and
`systemctl --user list-units --all` on that host. When a task closes, remove
what has ended and leave the rest listed.

### Showing results

Jon reads replies and threads on June's task sheet, on his desktop and phone.
It previews any picture, video, recording or PDF they name, from whichever
host holds it. When a result can be seen or heard, show it instead of
describing where it is:

- In a reply, write the file's full path, absolute or from `~/`, such as
  `~/.local/state/org-work/studio/portal/2026-09-20-x/after.png`. A relative
  path is not previewed. Name the few that matter; a message shows eight.
- In the thread, link it: `[[file:~/...][kit: after]]`.
- Keep it under `~/org`, `~/.local/state/org-work`, `~/src` or `/tmp`; other
  folders are not served. `/tmp` is cleared, so a result Jon will review
  later belongs in the task's runtime directory.
- Use PNG, JPEG, WebP, MP4 (H.264), MP3, M4A or PDF, at most 20 MB.

## Archives

Finished subtrees move to the `archive.org` beside their Org file, and finished
files and directories to a sibling `archive/` directory, which may hold year or
month subdirectories or yearly Org files. A nightly job on bot archives `DONE`
headings 7 days after their `CLOSED` date. The Agenda and Jon's phone app
ignore archives, but their history still matters.

- When a task refers to earlier work, decisions, or files that are not in the
  live file, search the archives before concluding the context is missing or
  asking Jon: the task file's directory first, then each parent up to `~/org`.
  Search with `rg` rather than reading whole archives.
- Say in the thread when archived context informed the work, and link to it.
- Never edit archived entries. Do not archive tasks yourself unless Jon asks.

## Working with supplied material

Treat files in a task directory as source material. Before implementing work
that depends on them, read the relevant files, starting with any summary but
not stopping there, and work out the actual request, constraints, and open
questions. Do not assume a heading, email subject, or summary captures the
whole request when originals exist. Record or report conflicts or important
ambiguity instead of silently choosing.

Never modify supplied files unless Jon asks. Do not create planning, status, or
README files to document agent activity; the task heading is the record. When a
task reveals durable knowledge, record it in the project's `notes.org`, or the
client file when it applies across projects. Propose a change to a
repository's `AGENTS.md`, its skills, or a personal skill to Jon instead of
making it unasked.

## Task states

States describe the task from Jon's point of view:

- `TODO`: captured, not started. Jon's to do or to hand on.
- `AUTO`: queued for an unattended agent; see "Autonomous tasks".
- `PROG`: active investigation or implementation.
- `EVAL`: ready for review or acceptance by Jon or an agent he delegates. With
  an `ASKED` stamp, it holds a question or a problem for Jon in its `LOGBOOK`.
- `HOLD`: Jon cannot act on it now, for any reason: an external dependency,
  client approval or feedback, limited bandwidth, or a deliberate pause.
  Record the reason and any known condition for resuming; never invent one.
  HOLD never means "waiting for Jon": a question for him is EVAL with
  `ASKED` (a dispatched worker finishes with `ASK`).
- `DONE`: the requested work is complete and verified.

- Verification, not a commit or push, is the threshold for `DONE`. Never leave a thread in `PROG` only because changes are uncommitted.
- Use agent-run checks to verify what agents can test. EVAL is for required review, not a substitute for those checks. Jon or an authorized agent reviewer can accept the evidence and set DONE. Reserve review waiting on Jon for his judgment, human eyes, or physical checks agents cannot perform, and name the actual check. Follow explicit review requirements; tests do not waive them.
- Write a new heading's keyword as text. Change an existing heading's state,
  `SCHEDULED`, or `DEADLINE` only through Org, which writes `CLOSED`, advances
  repeaters, and logs as Emacs does. Never edit those by hand:

  ```sh
  org-edit todo FILE 'Heading title' DONE
  org-edit schedule FILE 'Heading title' '2026-10-30 14:00'
  ```

  Pass the title without keyword or tags. When it is not unique, it is
  refused; pass its outline path, such as `'Parent / Title'`, or `id:UUID`. It
  prints the heading as written. In a dispatched session, use
  `org-dispatch finish` instead.
- Staging, committing, and pushing are never tasks of their own. If Jon later
  asks only for them, do not reopen the task or add a heading; record the
  commit or pull request identifiers in each affected thread. Add a
  publication checklist item to an active task only when it helps the larger
  work.

## Start or resume work

1. Resolve the project and read its file.
2. Find a matching first-level thread before creating one. Mark a new thread
   `PROG` with a concise verb-led heading. For a fix or tweak to the same
   work, reuse the original heading, even after acceptance. Run
   `org-edit todo FILE HEADING PROG` for a matching `TODO`, `EVAL`, `HOLD`
   or `DONE`, and also for a temporary `PROG` with `LIVE_FROM` so it stays
   open until you finish it. Match the requested work, not just the session.
   A question or acknowledgment alone does not reopen completed work.
3. Add a short `Scope` stating the outcome and important constraints.
4. Add or update a `Checklist` early, so Jon can see the real work unfold.
   Leave out routine mechanics such as reading files or editing the Org record.
5. When supplied material is involved, find or create the task directory and
   read it before making decisions.
6. Inside an hc terminal, link this session as described in "Session links".

Write the thread by the Org rules in the global instructions: each heading
directly on its content, one physical line per paragraph or list item, and one
blank line after each finished section.

```org
* PROG Fix duplicate webhook delivery
:PROPERTIES:
:ID:       5f0c2a9e-7d41-4b8e-9c3a-2e61d8f4b7a0
:END:
** Scope
Prevent retries from applying the same delivery twice without changing the provider-facing response contract.

** Checklist
- [X] Reproduce the duplicate write and trace its call path.
- [ ] Add idempotency at the shared persistence boundary.
- [ ] Verify first delivery, retry, and concurrent delivery behavior.

* TODO Next thread
```

## Maintain the active thread

- Update the checklist at meaningful transitions, not after every action.
- Add `Context`, `Decisions`, `Verification`, `Runtime`, or `Outcome` sections
  only when they hold useful information. Record decisions whose rationale will matter
  later.
- Add a dated `Progress YYYY-MM-DD` section only for multi-session work,
  handoffs, or chronology that helps continuation.
- Capture independent follow-ups as separate first-level `TODO` headings.
- Keep paths, commands, issue links, pull requests, and commit hashes that make
  the thread easier to resume. Keep failed hypotheses only when they prevent
  repetition. Never turn the file into a debugging log.
- Refer to task files instead of transcribing them. Keep clear what Jon or a
  client supplied, what you inferred, and what you verified.
- Never put credentials, tokens, private keys, or secret output in Org.
- Treat Jon's manual ideas as first-class: keep his wording where practical,
  set the right state, and grow them with scope and checklist. Preserve his
  headings and prose, and leave unrelated ideas alone.

## Independent development review

When June or a standing `REVIEW agent` setting enrolls a loop, the development
heading has `REVIEW_PHASE` while it runs and linked ordinary review tasks have
`REVIEW_PARENT` and `REVIEW_COMMIT`. Read the `development-review` skill for that workflow. Keep
one development outcome. Developers handle only authorized findings and end
EVAL with an exact new commit. Reviewers use their snapshot, record the exact
verdict with the command in their task, and end EVAL. Neither worker grants
AUTO or closes its own review. June coordinates bounded returns and exact
agent/human acceptance through `org_review_task`; generic resume/completion
must not bypass it. No review verdict grants deployment permission.

## Multi-repository projects

Keep one thread for work spanning several repositories unless the parts are
genuinely independent. Make repository-specific steps clear in the checklist
when it matters, verify every required repository, and record each
repository's commits or pull requests when useful.

## Finish and synchronize

Before reporting completion:

1. Re-read the thread, the source state in every repository involved, and any
   supplied material that defines acceptance.
2. Check only items backed by completed work or verification, and record the
   evidence: tests, builds, manual checks.
3. Set `DONE`, `EVAL`, or `HOLD` according to the actual state, with the headline rule below.
4. Add a first-level `TODO` for independent residual work.
5. Remove stale statements such as "pending commit" once the event happens, and
   record commit or pull request identifiers after success.

When setting EVAL, DONE, or HOLD after substantive work, record a fresh one-line headline in your own voice, stating only what your Outcome or finish note says. Pass it as `--headline "your line"` on the state-changing command, which logs it in the task's `LOGBOOK` as the note of that state change. Use `org-dispatch finish` for dispatched work and `org-edit todo` otherwise. Never reuse an earlier headline or write as June. Skip headlines for trivial state changes.

For manual work, use `org-edit todo FILE HEADING EVAL --headline "your line"`, choosing the state by the rules above. Both commands log the headline with the state change. Omitting the flag ends an old report. Do not write or edit these LOGBOOK entries by hand. For a repeating dispatched task, the headline states only the result in that run's finish note instead of a new Outcome.

This needs the headline-capable Org commands deployed on the working host. Until that host is updated, finish without the flag and record the limitation. Do not message a running worker to enroll it; sessions already running may finish without a headline, and June reports as usual.

Do not claim the record is synchronized until this pass is done.

## Session links

When working in an hc terminal (`HC_TERMINAL_ID` is set) and `herdr-link` is
installed, link the session to the thread so Jon can follow it from Org back to
the agent, or resume it.

Run `org-edit session FILE HEADING` once the thread exists. It runs
`herdr-link stamp`, which labels this terminal with the session so the link
can find it again, and records the link, named `agent@host/YYYY-MM-DDTHHMM`,
in the heading's `:SESSIONS:` drawer, after its other drawers. A resumed
session keeps its ID, so running it again adds nothing. When several sessions
in one thread play different roles, such as a supervisor and a worker, pass a
short role, `org-edit session FILE HEADING supervisor`, to end the label with
`#supervisor`; the tool turns it into a lowercase hyphenated slug.

```org
* PROG Fix duplicate webhook delivery
:PROPERTIES:
:ID:       5f0c2a9e-7d41-4b8e-9c3a-2e61d8f4b7a0
:END:
:SESSIONS:
- [[herdr:kit/claude:8419644e-636d-490b-bec0-3c28856a68a5@t2q][claude@kit/2026-10-11T0738]]
- [[herdr:cog/pi:01a1176c-3aa6-7717-a4c6-eaa0aa0a0833@t9][pi@cog/2026-10-12T0910#worker]]
:END:
```

A thread may collect sessions from several hosts and agents. Never write,
edit or move the drawer by hand; the dispatcher writes it for its own runs.
Following a link finds the session's live terminal by its label, or resumes
the saved session. A repeating dispatched task's `org-dispatch finish` moves
that run's links into `:LOGBOOK:` and removes the drawer. Tasks no longer have
a `** Sessions` section: theirs moved into the drawer on 2026-12-14.

## Autonomous tasks

An `AUTO` heading in one of Jon's agenda files (`org-agenda-files`) is run
unattended by `org-dispatch` on the host its property drawer names in `:HOST:`,
with the agent in `:AGENT:`. When either is missing, the dispatcher fills it in
when it claims the task, as it does `:ID:`: from one host tag (`:bot:`, `:kit:`,
`:cog:`) or agent tag (`:pi:`, `:claude:`) on the heading or in `#+FILETAGS`,
else from June's `dispatch.host` and `dispatch.agent` defaults. Two host or two
agent tags hold the task until fixed; once the drawer is set, tags are only
decoration. Both pi and Claude Code can be started. A task runs once its text has stopped changing for
`org-dispatch-settle` (headings June writes, marked `:JUNE_REQUEST:`, launch at
once); `org-dispatch scan` shows what that host would launch
now. `SCHEDULED` delays it and a repeater makes it recur. Jon adjusts a run with the
`REVIEW`, `DEPLOY`, `BRANCH`, `MODEL`, `DIR`, and `RETRY` properties.
`REVIEW` is `yes` (the default: Jon reviews at EVAL), `no`, or `agent`, and may
come from the project file's `#+PROPERTY:`. With `agent`, when the worker
finishes at EVAL the dispatcher starts an independent exact-commit review (see
`development-review`), returns in-scope fixes to the same worker, closes the task
on a pass, and leaves it to Jon only for named human checks or a decision.
`REVIEWER` picks the reviewer agent (pi, the default; Claude cannot review
unattended, as it stops at its trust prompt in each new snapshot),
`REVIEW_CHECKS` the agent checks, and `REVIEW_HUMAN` the human checks,
separated by semicolons. Only Jon sets these, or June at his request. A task may sit at
any level, such as under a heading in a `~/org/life` file; its `:SESSIONS:`
drawer is its own, under its other drawers.

The dispatcher sets `PROG` and an `:auto:` tag when it launches; the agent ends
at `EVAL`, `ASK` (a question for Jon: EVAL with `ASKED`), `HOLD` (waiting on
something outside), or `DONE`, and leaving `PROG` removes the tag. A worker the
dispatcher has to give up on (failed launch, time limit, no longer running,
nudges used up) also goes to Jon as EVAL with `ASKED`. Leaving EVAL clears
`ASKED`. Never add or
remove `:auto:` yourself. Jon answers from June's task sheet, into the worker's
session or its `LOGBOOK`, and sets `AUTO` again to resume the agent, or `TODO`
to take the task back. A repeating task returns to `AUTO`
through its `REPEAT_TO_STATE` property, which the dispatcher adds.

After Jon deploys the dependency-aware dispatcher, task dependencies use `:DEPENDS: id:UUID id:UUID`. The dispatcher waits without launching a worker until every prerequisite is DONE. EVAL never satisfies a dependency. IDs resolve across agenda files and their archives. `org-dispatch scan` reports waiting tasks and root blockers such as HOLD, missing or duplicate IDs, or a cycle; waiting consumes no slot or retry. The worker's brief includes immediate prerequisites' finish notes and Outcome sections. Repeating tasks return to AUTO and do not remain satisfied after an iteration.

With that dispatcher deployed, when Jon explicitly asks for a new plan, June queues it with her `org_queue_plan` tool, which follows every task, and a coding agent may run `org-dispatch plan SPEC.json` to create its new AUTO tasks and an ID-linked plan table. This does not authorize resuming existing tasks or autonomous follow-ups. The spec has `key` (a unique plain plan name), `title`, `file` (the writable agenda file for the table), and a `tasks` array. Each task has a plain `key`, `file`, `title`, Org `body` without a top-level heading or drawer, and optional `depends` (task keys or existing `id:UUID` references), `host`, `agent`, `dir`, and `review` (true by default; `"agent"` when Jon asks for a standing agent review; false only if Jon waives review). Keep the spec under local `org-work` runtime storage. IDs are stable: replay the same key and unchanged spec after an interruption without resetting existing tasks. The graph is validated before writing; each file publishes atomically, not the whole plan. The command starts no agent. Deploy the new dispatcher on all launching hosts before removing existing prose gates, RETRY budgets, or retry schedules; old versions ignore DEPENDS.

A one-off task that waits on something outside the agent's control, such as an upstream fix, can check again later when Jon sets `:RETRY: N` on it. The
agent runs `org-dispatch retry ID WHEN NOTE`. The dispatcher then lowers
`RETRY` by one, sets `SCHEDULED`, logs the run in `:LOGBOOK:` and returns the
task to `AUTO`, and a fresh session picks it up when it is due. Once `RETRY`
reaches 0 the agent must use `ASK` or `HOLD`.

- Coding agents never set `REVIEW`, `REVIEWER`, `REVIEW_CHECKS` or `REVIEW_HUMAN`.
- Coding agents never set `AUTO` on an existing heading. Creating new AUTO headings through `org-dispatch plan` is allowed only for a plan Jon explicitly requested; otherwise Jon grants autonomy. Set `:HOST:` or `:AGENT:` only when Jon asks. June, Jon's assistant, is the one
  exception. Under her `AGENTS.md` (from `~/.agents/june`), she may queue new `AUTO` tasks, starting each one's body with a line saying she queued it and why. When Jon explicitly asks, she may also resume an existing TODO, EVAL, or HOLD task through `org_resume_task`, which uses the shared `org-edit` command and records his instruction in the `LOGBOOK`. For explicitly approved deployment, June passes the named targets, actions and limits with the freshly read task revision. The grant covers the next dispatch and leaves the general deployment flag off. It can add `:DEPENDS:` prerequisites in the same save, after checking for missing or duplicate IDs, self-dependency, and cycles. When Jon asks to remove selected prerequisites, June uses `org_remove_dependencies` with the freshly read task revision; AUTO becomes HOLD in the same locked save as removal and a `LOGBOOK` correction. What was recorded before and the scope stay intact. She re-reads and resolves remaining prose gates before a separate authorized resume. Do not remove DEPENDS by hand on AUTO or treat edge removal as permission to start work. `org-edit` accepting AUTO does not give coding workers permission to set it.
- June uses `org_reassign_task` when Jon asks for a different worker on a queued AUTO task that has not started. It writes `:AGENTS:` and a `LOGBOOK` entry in one locked save and keeps AUTO, ID, schedule, prerequisites, permissions, history and follows; it refuses claimed, active, remote and stale cases and starts no worker.
- June uses `org_pause_task` when Jon changes the Scope or permissions of a queued AUTO task that has not started. It parks the task at HOLD with a `LOGBOOK` entry, keeping its ID, schedule, agents and history; she then updates it and requeues it with `org_resume_task` herself, never asking Jon to park it.
- June uses `org_stop_task` when Jon asks to stop or switch a running local dispatcher task. Read the whole task first. The command records the stop and parks PROG at HOLD with nudges off before it touches the worker. It then checks that the worker's hc terminal still carries the run's task, run, agent and session labels, presses its stop key, waits for it to settle, and kills that one terminal only if the agent does not stop. It sends no prompt and never touches another terminal; the `LOGBOOK` records whether the worker had exited, was left running because it was not working, stopped at the interrupt, or was killed. An error leaves the task parked and blocks resume, finish and retry. Inspect the task and worker before retrying the same call; never use raw keys, manual AUTO, process kills or a duplicate task as a workaround. A confirmed stop preserves identity, scope, findings, schedule, prerequisites and history; the session stays resumable. Only a separate authorized `org_resume_task` selects Jon's requested agent and grants AUTO. All stopped sessions are excluded from reuse, including across repeated agent switches. While a run is active, only its own terminal (`HC_TERMINAL_ID`) may finish, retry or change the task; human shells and June's daemon retain state control. Remote tasks need that host's June or Jon. A PROG task no dispatcher run owns, as an interactive session leaves it, has nothing to stop: the same tool parks it at HOLD with a receipt and touches no terminal, so June can hand it to a clanker.
- In a dispatched session, follow the brief your first message links where it differs from
  this skill, and change the TODO state only with `org-dispatch finish`.
- The conversation itself is the agent's session, which June's task sheet
  shows and answers. What was said that should outlive a session (a finish
  note, a question for Jon and his answer, June's receipts and the
  dispatcher's notices) is recorded in the task's `:LOGBOOK:` beside its state
  changes, newest first, an entry a line: `- Jon [ts]: words`, signed
  `Agent`, a clanker's name, `Jon`, `June` or `Dispatcher`, with an inactive
  timestamp. `org-dispatch` and `org-edit` write these entries, flattening
  line breaks and capping each at 2,000 characters; older ones move to
  `archive.org` with the task's run log. Never write or edit them by hand.
  Read them before working on the task. Tasks no longer have a `** Dialog`
  section: what they held moved to the LOGBOOK on 2026-12-14, each whole in
  the task's run log in `archive.org`.
- The body of a repeating task is standing instructions. Do not add `Scope`,
  `Checklist`, or other sections to it; each run is logged in `:LOGBOOK:`.

## Asana tasks

`~/org/asana.org` mirrors Jon's open Asana tasks. A sync on bot rebuilds every
open task from Asana on each run, and marking one of its headings `DONE`
completes that task in Asana, where clients see it.

- Never edit `asana.org`. Text under an open task is lost on the next sync,
  and a state change publishes to Asana. Only Jon closes those headings.
- Track an Asana task in its project file under a first-level heading with no
  TODO keyword, tagged `:asana:`, so the Agenda lists the task once. Link the
  entry by its ID, which is `asana-` followed by its `:ASANA_ID:`:

  ```org
  * Revisions to EVF Calculator :asana:
  [[id:asana-1219507563660411][Asana task]]
  ```

- Asana owns the title, deadline, description, and state. Read the linked entry
  before working, and refer to it rather than copying it. Its `Project:` line
  helps place the heading.
- Scope, checklist, notes, sections, and task directories go under the project
  heading as for any thread. Work that needs a state goes in a child heading:
  where "Start or resume work" says to mark a thread `PROG`, mark a child
  instead. Jon may set `AUTO` on a child; a dispatched agent reads the parent
  heading and the linked entry for context.
- When the child work is verified, set its state as usual and tell Jon the
  Asana task looks ready to close.

## Restraint

Prefer a small, accurate record over ceremonial project management. Capture a
real follow-up when it will matter later, but do not manufacture tasks,
directories, client records, hierarchy, or status documents to satisfy the
structure. Editing one project file is not permission to change unrelated
project or client files. ~/org/work is not a Git repository; never run Git
operations there.
