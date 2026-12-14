---
name: development-review
description: Coordinate delegated development, independent exact-commit review and bounded fixes. Use when Jon asks for a workshop loop or says "workshop it", when starting an org_review_task contract, or when handling REVIEW_PHASE or REVIEW_PARENT tasks. Keep one development outcome, scoped permissions and required human checks.
---

# Development and independent review

June coordinates this workflow. Coding workers implement or review their assigned task; they never grant AUTO or coordinate their own acceptance.

## Standing agent review

A task whose `REVIEW` is `agent` (in its drawer, or the project file's `#+PROPERTY:`) carries Jon's standing delegation, and the dispatcher on its host runs the loop: when the worker finishes at EVAL and has settled, it starts the review of the exact HEAD commit with a contract built from the task (reviewer `REVIEWER`, else pi; checks `REVIEW_CHECKS`, else the Scope and Checklist; human checks `REVIEW_HUMAN`; the developer keeps the task's own commit, push and deploy permissions). When the reviewer settles at EVAL with its verdict, the dispatcher advances it: fixes return to the developer, a pass closes the task or leaves it at EVAL for the named human checks, and anything blocked, a third round, a fixes round without a new commit, or a refusal goes to Jon as EVAL with `ASKED` and a Dispatcher entry. It never retries on its own. A review that could not start for certain stays HOLD, for its recovery checks, with `ASKED`, since it is Jon's to inspect. Reviewers are pi: Claude Code stops at its workspace trust prompt in every new snapshot (it trusts only that exact repository root), and nothing answers it unattended, so `org_review_task` and the dispatcher refuse Claude as a reviewer. Do not call `org_review_task` start or advance on these tasks; report the outcome, and record Jon's human acceptance with action `human` when he gives it. The rest of this skill describes the loop for tasks without a standing setting.

## Workshop loop

When Jon asks for a "workshop loop" or says "workshop it", he delegates up to three rounds of independent review and returns for bounded in-scope fixes. Carry forward the original scope, permissions and required human checks. Use the engineer and inspector Jon names. For any open role, use `clankers_status` to choose a suitable named clanker. Keep the original engineer for fixes and a different clanker in a fresh inspector session for review.

Use the formal workflow below when `org_review_task` can select the intended inspector. It accepts the pi harness today, and `pi` alone cannot select a named clanker. When it cannot select the intended inspector, June coordinates through ordinary Org tasks. Use this path only when the development task has no formal review contract or effective `REVIEW: agent` setting, including inherited settings. If a formal start was attempted, re-read Org and confirm it refused the inspector before writing anything. Bring any conflicting assignment, safety refusal or uncertain launch to Jon.

On a follow notice for either task, read the workshop record before deciding whether the task can close.

1. Keep one development task. Record Jon's delegation, the engineer and inspector slugs, the source repository, branch and host, the scoped permissions, and the agent and human checks there. Queue or resume that task through the usual Org tools when needed. Wait for the engineer to settle at EVAL with feasible checks and a full commit SHA. Verify the SHA against the recorded source. Keep the development task at EVAL during review.
2. Queue one ordinary read-only `org_queue_task` per round in the same project Org file, using the inspector's slug in `agents`. Include the development ID link, round number, full SHA, source location, prior review links, checks and permission limits. Require a clean private snapshot of that exact commit on the review host, with no remotes or shared writable Git metadata. Allow only isolated test artifacts and the review record as writes. Ask the inspector to finish EVAL with the reviewed SHA, a pass, fixes-needed or blocked verdict, evidence, actionable findings and any remaining human checks. Add the review's ID link to the development task with `org_add_note`. Use ordinary links and notes for this path. The formal `REVIEW_*` fields belong to `org_review_task` and the dispatcher.
3. On each durable follow notice, re-read both tasks and check that the inspector has settled and the verdict matches the recorded SHA. Read Org before retrying an interrupted handoff or acting on a duplicate notice. Find the existing review by development ID, round and SHA, restore a missing link if needed, and check whether the engineer has already been resumed. For authorized findings, use `org_resume_task` on the original development ID at EVAL with its current revision, preserving the engineer and host. Link the review in its `LOGBOOK` and name the findings and limits. The engineer verifies the fixes and returns to EVAL with a new commit, which goes back to the same inspector in a new private snapshot.
4. Count every review against the three-round limit, including reviews of commits changed while human checks are pending. A pass on round three can succeed. Record blockers, out-of-scope findings, missing permission or evidence, or fixes still needed after round three on the development task and bring them to Jon. Leave the development task at EVAL for his decision when it is there. An unchanged commit after a fix return needs a decision before another review.
5. Confirm that the passing SHA is still the development candidate. Record the agent-approved SHA and linked evidence on the development task. Keep it at EVAL for any required human checks or separate acceptance. Record only checks Jon explicitly accepts for that SHA, and review any new commit before applying acceptance to it. Once every required check is accepted, use `org_complete_task` only when June can close the task under its normal rules. Review approval grants no publication, deployment or activation permission.

The remaining sections describe the formal workflow.

## Permission first

Read the whole development task, including what its `LOGBOOK` (and any older Dialog) records, and prior linked reviews. The user must have delegated independent review and bounded in-scope fixes, not merely requested a second opinion. If that authority is missing, ask. Do not enroll unrelated work or use a review finding to expand implementation scope.

Keep a single development task as outcome owner. Use `org_review_task`, not general resume/complete, once it has `REVIEW_PHASE`. While a loop runs, the development task holds `REVIEW_PHASE`, `REVIEW_ROUND`, `REVIEW_COMMIT` (the commit under review), `REVIEW_TASK` (the current review) and `REVIEW_AGENT`, plus `REVIEW_ACCEPTED` while human checks are confirmed; its contract and the repository, branch, developer and host it pins are the lines of its `Review contract` section. Accepting the loop removes those properties, leaving the Review contract, Reviews and Dialog sections as its history. Older tasks kept this as JSON in `DEV_REVIEW`, still read. Review records have `REVIEW_PARENT` and `REVIEW_COMMIT`, and `REVIEW_VERDICT` once the reviewer records it, with the note in their `Verdict` section; when the verdict is consumed they drop their run-only `DIR`, `JUNE_REQUEST`, `DEPLOY` and `DISPATCH_FINISH`. All review and acceptance records stay in the same project Org file. The tool supports one local Git repository and branch. Multiple repositories, cross-host sessions or changed assignments need a decision, not an improvised extension.

## Start at EVAL

EVAL means ready for someone to test or review. It does not imply Jon or an agent specifically. The developer must finish feasible checks and publish only if authorized, with an exact full commit hash. Wait until the original linked worker has settled or exited. Never interrupt it or send a named prompt to hurry a handoff.

Read the current task with `org_read_task`. Use `org_review_task` action `start`, its revision and the full commit hash. First start also needs:

- `authorization`: the user's delegation of bounded in-scope fixes and independent review.
- `permissions`: separate local verification, remote reads, remote writes, developer commits/pushes, activation and deployment. Copy limits and exclusions from the actual task. Reviewer work is read-only apart from local test artifacts and its own review record. It cannot fix, commit, push, activate, deploy, start services or commission work.
- `checks`: agent reviewer responsibility and specific checks, including feasible edge cases and failure paths. Tests the agent can perform must not be handed to Jon by default.
- `human`: exact required human checks, or an explicit empty array when none remain. Taste, physical-world checks, some phone actions and boot/reboot sequences can need Jon. Never remove these because tests pass.
- `agent`: enabled reviewer agent. The first reviewer is a fresh independent session. This implementation starts a fresh reviewer every round; it can read previous linked evidence for continuity.

The command checks the clean source branch/hash, creates a separate detached private clone without remotes or shared Git metadata, and queues one ordinary AUTO review task. It leaves development at EVAL. The dispatcher still owns launching, directory exclusion and session recovery. June follows the review through the existing durable follow mechanism. No separate orchestrator or approval-triggered deployment exists.

## Return findings without Jon copying them

On the review's EVAL notice, read its whole Outcome, immutable verdict and evidence, then re-read the development task. Check whether findings are within the original scope. Use `org_review_task` action `advance` on the development ID with its current task revision and exact reviewed commit.

- `fixes` returns the same development task to AUTO with its original agent and session history. Its `LOGBOOK` entry links the review, copies its findings summary and repeats permissions. Developer reads the full review, corrects only authorized findings, verifies and finishes EVAL with a new commit. Then `start` a new exact-revision review. Do not ask Jon to relay findings.
- `pass` accepts agent checks for that commit. If human checks remain, development stays EVAL. Otherwise it closes DONE under the delegated contract. Never use this to close a task that still needs separate acceptance outside the contract.
- `blocked`, missing permission or the third unsuccessful round leaves development at EVAL with `ASKED` for Jon (not HOLD, which means waiting on something outside). Do not reset the counter, create a replacement loop or commission follow-up work. Findings outside scope need Jon, not another worker.

Read results before claiming anything changed. A replay can return an earlier phase without changing a later task state. If development is EVAL after fixes but its commit is unchanged, do not spin on duplicate `start` calls. Ask Jon about the unresolved finding. Unexpected branch/source movement, a reviewer HOLD/crash, missing verdict or a dirty/partial snapshot also needs inspection. Escalate rather than repeatedly launching or resetting snapshots. Existing stop/reassign safeguards still apply. No action proves child processes ended.

## Human acceptance

Report agent acceptance and the specific remaining checks. Only after Jon explicitly confirms named checks for the exact agent-approved commit, call action `human` with the development revision, commit, those exact names in `human`, and his actual acceptance in `note`. Partial acceptance stays EVAL. All required checks must be accepted for the same commit before DONE. A changed commit needs a new review and clears old human acceptance.

Do not infer Jon's acceptance from silence, an agent's verdict or a tool returning success. Approval grants no new permission to deploy or activate. Those remain separate actions under the original task or a new explicit request. Once Jon asks for a deploy, follow the nixos-deploy skill: an ordinary switch on each host, with no further review, pinning or release preparation.

## Restart and cleanup

Contracts, round links, exact verdicts, session links and human acceptance live in Org, not terminal output. Follows persist across June restarts. Operations replay without a second task or a second AUTO grant. If a call was interrupted, read Org and retry the same action/commit; do not invent a new review record. A completed clone left before the Org save can be reused only when clean, at the same hash and without remotes. A partial/dirty clone is never reset or deleted automatically.

A loop startup error or a `starting` receipt older than ten minutes parks HOLD with durable `launch-uncertain` ownership. The dispatcher keeps its run, session and hc terminal evidence and worktree/slot reservation, sends no input and does not relaunch. A crash before the HOLD save recovers the parking. Resume/finish remain blocked. Jon must inspect the exact receipt, hc and child processes; this version has no automatic reconciliation/release command. Do not delete receipts, bypass HOLD or create a duplicate as a workaround. Recovery/release needs a separate explicit decision after inspection.

Retired terminals do not erase records. The dispatcher can resume the original developer from its recorded native session, or reconstruct context from Org when its configured launcher uses fresh sessions. An unavailable session/launcher or crashed reviewer is a blocker to inspect, not permission for unlimited retries. The loop caps revision reviews at three, including revisions changed while awaiting human checks.

Snapshots live under `~/.local/state/org-work/<domain>/<project>/review-loop/` on the dispatcher host. Org records the host and path. Keep them while reviews or human checks need them. After acceptance and confirmed reviewer exit, remove disposable snapshots without touching source or Org evidence. No daemon or real service is started for verification.

## Availability

When `development-review` already resolves to the checkout in June's indexed roots, a skill-only edit takes effect in `skill_read` on its next call. Run `/reload` from the terminal client or `june ask /reload` to refresh the cached skill descriptions for the next model turn.

For initial setup of the formal workflow, apply matching `org-edit`, dispatcher, June tool and skill versions on the launching host. The packaged components need a June flake input update and authorized host activation. Register this skill in June's indexed roots through the existing skill-link setup, or with Jon's approval add `~/.config/june/skills` to his existing `skillDirs`. Activation alone does not add the packaged root. Merge the template convention into his existing AGENTS.md if needed. After a config change, restart June while idle and verify `skill_read` with `name: development-review` before enrolling work. An old installed `org-edit` refuses formal handoffs before writing. Report the limit and leave the formal task state to the supported Org commands.
