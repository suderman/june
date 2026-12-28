# Queueing and steering autonomous tasks

Part of `project-org-tasks`, for whoever queues or steers `AUTO` tasks: June, Jon, or a coding agent Jon asked for a plan. The skill's "Autonomous tasks" section has how a run ends and the rules every agent keeps; they apply here too.

## How a task is configured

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
`REVIEW` is `yes` (the default: Jon reviews at LOOK), `no`, or `agent`, and may
come from the project file's `#+PROPERTY:`. With `agent`, when the agent
finishes at LOOK the dispatcher starts an independent exact-commit review (see
`development-review`), returns in-scope fixes to the same agent, closes the task
on a pass, and leaves it to Jon only for named human checks or a decision.
`REVIEWER` picks the reviewer agent (pi, the default; Claude cannot review
unattended, as it stops at its trust prompt in each new snapshot),
`REVIEW_CHECKS` the agent checks, and `REVIEW_HUMAN` the human checks,
separated by semicolons. Only Jon sets these, or June at his request. A task may sit at
any level, such as under a heading in a `~/org/areas` file; its `:SESSIONS:`
drawer is its own, under its other drawers.

## Dependencies

Task dependencies use `:DEPENDS: id:UUID id:UUID`. The dispatcher waits without launching an agent until every prerequisite is DONE. LOOK never satisfies a dependency. IDs resolve across agenda files and their archives. `org-dispatch scan` reports waiting tasks and root blockers such as HOLD, missing or duplicate IDs, or a cycle; waiting consumes no slot or retry. The agent's brief includes immediate prerequisites' finish notes and Outcome sections. Repeating tasks return to AUTO and do not remain satisfied after an iteration.

## Plans

When Jon explicitly asks for a new plan, June queues it with her `org_queue_plan` tool, which follows every task, and a coding agent may run `org-dispatch plan SPEC.json` to create its new AUTO tasks and an ID-linked plan table. This does not authorize resuming existing tasks or autonomous follow-ups. The spec has `key` (a unique plain plan name), `title`, `file` (the writable agenda file for the table), and a `tasks` array. Each task has a plain `key`, `file`, `title`, Org `body` without a top-level heading or drawer, and optional `depends` (task keys or existing `id:UUID` references), `host`, `agent`, `dir`, and `review` (true by default; `"agent"` when Jon asks for a standing agent review; false only if Jon waives review). Keep the spec under local `org-work` runtime storage. IDs are stable: replay the same key and unchanged spec after an interruption without resetting existing tasks. The graph is validated before writing; each file publishes atomically, not the whole plan. The command starts no agent.

## Retries

A one-off task that waits on something outside the agent's control, such as an upstream fix, can check again later when Jon sets `:RETRY: N` on it. The
agent runs `org-dispatch retry ID WHEN NOTE`. The dispatcher then lowers
`RETRY` by one, sets `SCHEDULED`, logs the run in `:LOGBOOK:` and returns the
task to `AUTO`, and a fresh session picks it up when it is due. Once `RETRY`
reaches 0 the agent must use `ASK` or `HOLD`.

## June's tools

- Under her `AGENTS.md` (from `~/.agents/june`), June may queue new `AUTO` tasks, starting each one's body with a line saying she queued it and why. When Jon explicitly asks, she may also resume an existing TODO, LOOK, or HOLD task through `org_resume_task`, which uses the shared `org-edit` command and records his instruction in the `LOGBOOK`. For explicitly approved deployment, June passes `deployment` (named targets, actions and limits) to `org_queue_task` for new work, or to `org_resume_task` with the freshly read task revision for existing work. The grant covers only the next dispatch, leaves the general deployment flag off, authorizes only those named targets and operations (including NixOS switches or installs when explicitly approved there), and keeps anything outside them forbidden. It can add `:DEPENDS:` prerequisites in the same save on resume, after checking for missing or duplicate IDs, self-dependency, and cycles. When Jon asks to remove selected prerequisites, June uses `org_remove_dependencies` with the freshly read task revision; AUTO becomes HOLD in the same locked save as removal and a `LOGBOOK` correction. What was recorded before and the scope stay intact. She re-reads and resolves remaining prose gates before a separate authorized resume.
- June uses `org_reassign_task` when Jon asks for a different agent on a queued AUTO task that has not started. It writes `:AGENTS:` and a `LOGBOOK` entry in one locked save and keeps AUTO, ID, schedule, prerequisites, permissions, history and follows; it refuses claimed, active, remote and stale cases and starts no agent.
- June uses `org_pause_task` when Jon changes the Scope or permissions of a queued AUTO task that has not started. It parks the task at HOLD with a `LOGBOOK` entry, keeping its ID, schedule, agents and history; she then updates it and requeues it with `org_resume_task` herself, never asking Jon to park it.
- June uses `org_stop_task` when Jon asks to stop or switch a running local dispatcher task. Read the whole task first. The command records the stop and parks WORK at HOLD with nudges off before it touches the agent. It then checks that the agent's hc terminal still carries the run's task, run, agent and session labels, presses its stop key, waits for it to settle, and kills that one terminal only if the agent does not stop. It sends no prompt and never touches another terminal; the `LOGBOOK` records whether the agent had exited, was left running because it was not working, stopped at the interrupt, or was killed. An error leaves the task parked and blocks resume, finish and retry. Inspect the task and agent before retrying the same call; never use raw keys, manual AUTO, process kills or a duplicate task as a workaround. A confirmed stop preserves identity, scope, findings, schedule, prerequisites and history; the session stays resumable. Only a separate authorized `org_resume_task` selects Jon's requested agent and grants AUTO. All stopped sessions are excluded from reuse, including across repeated agent switches. While a run is active, only its own terminal (`HC_TERMINAL_ID`) may finish, retry or change the task; human shells and June's daemon retain state control. Remote tasks need that host's June or Jon. A WORK task no dispatcher run owns, as an interactive session leaves it, has nothing to stop: the same tool parks it at HOLD with a receipt and touches no terminal, so June can hand it to a clanker.
