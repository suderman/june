import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createDispatchExtension, Dispatch, taskBody } from "../src/tools/dispatch.ts";
import { Org } from "../src/tools/org.ts";
import { OrgWrites } from "../src/tools/write.ts";
import { CreatedTasks } from "../src/created.ts";
import { OrgWorker } from "../src/org-worker.ts";
import { TaskCommands } from "../src/task-commands.ts";
import { createLogger } from "../src/runtime.ts";
import { request, body, idleHerdr, hasEmacs, removalFixture, reassignFixture, liveContent, deployment } from "./dispatch-fixture.ts";

test("queue cutoff and lookup use the Emacs schedule instant in a spring gap", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	const zone = "America/New_York";
	await mkdir(f.options.env.JUNE_CONFIG_DIR, { recursive: true });
	await writeFile(join(f.options.env.JUNE_CONFIG_DIR, "config.json"), JSON.stringify({ topology: { zone }, org: f.config.org }));
	const org = new Org(f.root, undefined, zone);
	const config = { ...f.config, topology: { zone } };
	const gap = { ...request, body, scheduled: "2027-03-14 02:30" };
	const at = Date.parse("2027-03-14T07:30:00Z");
	let now = at - 30 * 60 * 1000;

	assert.equal(f.run(["org-edit", "date", gap.scheduled]).trim(), "<2027-03-14 Sun 02:30>");
	const dispatch = new Dispatch(org, config, async (argv) => execFileSync("flock", ["--close", "-n",
		join(f.runtime, "org-dispatch.lock"), "emacs", "-Q", "--batch", "-L", join(import.meta.dirname, "../org/edit"),
		"-L", join(import.meta.dirname, "../org/dispatch"), "-l", "org-edit", "--eval",
		`(let ((command-line-args-left (list ${argv.slice(2).map((value) => JSON.stringify(value)).join(" ")})))
		   (cl-letf (((symbol-function 'float-time) (lambda (&optional _) ${now / 1000})))
		     (org-edit-queue-task)))`,
	], f.options));
	const result = await dispatch.queue(gap);
	assert.equal(result.written, true);
	assert.equal((await org.byHeading(request.file, `id:${result.id}`))?.scheduledAt, at);

	const el = fileURLToPath(new URL("../org/dispatch/org-dispatch.el", import.meta.url));
	const read = `(with-current-buffer (find-file-noselect ${JSON.stringify(f.project)})
		(goto-char (point-min))
		(search-forward "* AUTO ")
		(beginning-of-line)
		(princ (time-convert (plist-get (org-dispatch--task) :scheduled) 'integer)))`;
	const instant = execFileSync("emacs", ["-Q", "--batch", "-l", el, "--eval", read], f.options);
	assert.equal(Number(instant) * 1000, at);

	now = at;
	assert.equal((await dispatch.queue(gap)).written, false, "a replay still finds its original heading");
	await assert.rejects(dispatch.queue({ ...gap, key: "inst:gap-cutoff" }), /has already passed in the Org zone/);
});

test("a queued task is paused, then resumed with live-content approval and its schedule kept", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	const original = "* AUTO Watch for the release\nSCHEDULED: <2099-01-02 Fri 05:00>\n:PROPERTIES:\n:ID: resume123\n:HOST: kit\n:AGENTS: pi\n:END:\n** Scope\nWatch only.\n";
	await writeFile(f.project, original);
	const pause = { file: request.file, heading: "id:resume123", note: "Alex approved publishing once both signals arrive.", key: "inst:pause1" };
	await assert.rejects(f.dispatch.pause({ ...pause, revision: "x" }), /revision must be the SHA256/);
	const paused = await f.dispatch.pause({ ...pause, revision: await f.revision() });
	assert.deepEqual([paused.state, paused.written, paused.file], ["HOLD", true, request.file]);
	assert.equal((await f.dispatch.pause({ ...pause, revision: await f.revision() })).written, false, "a replay writes nothing");
	await f.dispatch.resume({ file: request.file, heading: "id:resume123", expected: "HOLD", host: "kit", note: "Alex approved publishing once both signals arrive.", key: "inst:pause2", liveContent, revision: await f.revision() }, idleHerdr);
	const auto = await readFile(f.project, "utf8");
	assert.match(auto, /^\* AUTO Watch for the release\nSCHEDULED: <2099-01-02 Fri 05:00>/);
	assert.deepEqual(JSON.parse(/^:LIVE_CONTENT: +(.+)$/m.exec(auto)![1]!), liveContent);
	assert.match(auto, /- June .*Paused the queued task at HOLD before it started/);
	await assert.rejects(f.dispatch.pause({ ...pause, key: "inst:pause3", revision: "0".repeat(64) }), /revision changed/);
});

test("a legacy task's Scope update lets a dated TODO be armed with live-content approval", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	// The shape org_add_task writes: prose under the heading, no Scope section.
	await writeFile(f.project, "* TODO Take down the campaign\nSCHEDULED: <2099-01-03 Sat 23:59>\n:PROPERTIES:\n:ID: resume123\n:END:\nConfirm the live actions before unattended changes.\n");
	const resume = { file: request.file, heading: "id:resume123", expected: "TODO" as const, host: "kit", note: "Alex approved the scheduled takedown.", key: "inst:legacy2", liveContent };
	await assert.rejects(f.dispatch.resume({ ...resume, revision: await f.revision() }, idleHerdr), /one non-empty Scope section/);
	f.run(["org-edit", "update-task", f.project, "id:resume123", JSON.stringify({ revision: await f.revision(), request: "inst:legacy1", note: "Alex approved the takedown.", scope: "Take down the campaign at the scheduled time." })]);
	const scoped = await readFile(f.project, "utf8");
	assert.match(scoped, /^:LOGBOOK:\n- June .*Previous content \(JSON\): .*Confirm the live actions.*\n:END:\n\*\* Scope\nTake down the campaign at the scheduled time\.\n/m);
	await f.dispatch.resume({ ...resume, revision: await f.revision() }, idleHerdr);
	const auto = await readFile(f.project, "utf8");
	assert.match(auto, /^\* AUTO Take down the campaign\nSCHEDULED: <2099-01-03 Sat 23:59>/);
	assert.deepEqual(JSON.parse(/^:LIVE_CONTENT: +(.+)$/m.exec(auto)![1]!), liveContent);
	assert.match(auto, /^:LIVE_CONTENT_SCOPE: +[0-9a-f]{64}$/m);
});

test("scoped live-content approval crosses real resume and prompt rendering without granting deploy", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	const original = `* HOLD Live records\nSCHEDULED: <2026-11-10 Tue>\n:PROPERTIES:\n:ID: resume123\n:HOST: kit\n:AGENT: pi\n:DIR: ${f.dir}\n:END:\nHistorical manual-only publication gate.\n\n** Scope\nSplit the three live tables into language tabs.\n\n** Checklist\n- [ ] Back up and verify.\n\n** Dialog\n- Agent [2026-11-10 Tue 14:25]: Production access conflicts with the run policy.\n`;
	await writeFile(f.project, original);
	const resume = { file: request.file, heading: "id:resume123", expected: "HOLD" as const, host: "kit", note: "Alex approved this targeted live content edit, superseding the old manual-only gate, not a code deployment.", key: "inst:live1", liveContent };
	await f.dispatch.resume({ ...resume, revision: await f.revision() }, idleHerdr);
	const auto = await readFile(f.project, "utf8");
	assert.doesNotMatch(auto, /^:(DEPLOY|REVIEW):/m, "review on and deploy off are the defaults");
	assert.match(auto, /^SCHEDULED: <2026-11-10 Tue>$/m);
	assert.deepEqual(JSON.parse(/^:LIVE_CONTENT: +(.+)$/m.exec(auto)![1]!), liveContent);
	assert.match(auto, /Historical manual-only publication gate/);
	assert.match(auto, /- Agent .*Production access conflicts/);
	assert.match(auto, /- June .*Scoped live-content approval.*example.invalid.*English\/Français/);
	const render = () => execFileSync("emacs", ["-Q", "--batch", "-l", f.options.env.ORG_DISPATCH_EL, "--eval",
		`(progn (find-file ${JSON.stringify(f.project)}) (org-mode) (goto-char (point-min)) (let ((task (org-dispatch--task))) (princ (org-dispatch--render "task" task (list (cons "DIALOG" (org-dispatch--dialog-block task t)))))))`,
	], { ...f.options, env: { ...f.options.env, ORG_DISPATCH_PROMPTS: fileURLToPath(new URL("../org/prompts", import.meta.url)) } });
	const prompt = render();
	assert.match(prompt, /Scoped live-content authorization/);
	for (const text of Object.values(liveContent)) assert.ok(prompt.includes(text));
	assert.match(prompt, /Do not deploy code, push a database, activate, or install anything system-wide/);
	assert.match(prompt, /already approved.*do not ask again/);
	assert.match(prompt, /unless a scoped authorization above explicitly covers that action/);
	assert.doesNotMatch(prompt, /Deploying is allowed/);
	assert.doesNotMatch(prompt, /\{\{[A-Z]+\}\}/);
	for (const altered of [
		auto.replace("Live records", "Other records"),
		auto.replace("resume123", "different-task"),
		auto.replace(`:DIR: ${f.dir}`, ":DIR: /tmp"),
		auto.replace(/^:LIVE_CONTENT_SCOPE:.*\n/m, ""),
		auto.replace(/^:LIVE_CONTENT:.*$/m, ":LIVE_CONTENT: broken"),
	]) {
		await writeFile(f.project, altered);
		assert.throws(render, /live-content/i);
	}
	await writeFile(f.project, auto);
	// A replay after work finishes cannot regrant AUTO or overwrite newer scope/history.
	f.run(["org-edit", "todo", f.project, resume.heading, "LOOK"]);
	const evaluated = await readFile(f.project, "utf8");
	await f.dispatch.resume({ ...resume, revision: "0".repeat(64) }, idleHerdr);
	assert.equal(await readFile(f.project, "utf8"), evaluated);
	// A fresh object/process preserves the grant for the same scope, with a fresh read.
	await new Dispatch(new Org(f.root), f.config, async (argv) => f.run(argv)).resume({ ...resume, expected: "LOOK", liveContent: undefined, key: "inst:live2", revision: await f.revision() }, idleHerdr);
	assert.ok(render().includes(liveContent.target));
	f.run(["org-edit", "todo", f.project, resume.heading, "HOLD"]);
	await writeFile(f.project, (await readFile(f.project, "utf8")).replace("Split the three live tables", "Replace all live tables"));
	const changed = await readFile(f.project, "utf8");
	await assert.rejects(f.dispatch.resume({ ...resume, liveContent: undefined, key: "inst:live3", revision: await f.revision() }, idleHerdr), /live-content.*scope changed/i);
	assert.equal(await readFile(f.project, "utf8"), changed);
	assert.throws(render, /live-content.*scope changed/i);
	await f.dispatch.resume({ ...resume, key: "inst:live4", revision: await f.revision() }, idleHerdr);
	assert.ok(render().includes(liveContent.target), "explicit reconfirmation binds approval to the new scope");
	f.run(["org-edit", "todo", f.project, resume.heading, "HOLD"]);
	await assert.rejects(f.dispatch.resume({ ...resume, liveContent: undefined, key: "inst:live5" }, idleHerdr), /revision/);
	await f.dispatch.resume({ ...resume, liveContent: "none", key: "inst:live5", revision: await f.revision() }, idleHerdr);
	const revoked = await readFile(f.project, "utf8");
	assert.doesNotMatch(revoked, /^:LIVE_CONTENT/m);
	assert.match(revoked, /Scoped live-content approval revoked/);
	assert.match(render(), /Do not deploy, activate, or install anything system-wide/);
	assert.doesNotMatch(render(), /Scoped live-content authorization/);
});

test("live-content resume fails closed for stale reads, bad grants and older installed commands", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	const original = `* HOLD Live records\n:PROPERTIES:\n:ID: resume123\n:END:\n\n** Scope\nSplit tables.\n`;
	await writeFile(f.project, original);
	const resume = { file: request.file, heading: "id:resume123", expected: "HOLD" as const, host: "kit", note: "Alex approved only this targeted content edit.", key: "inst:live", liveContent };
	for (const revision of [undefined, "bad", "0".repeat(64)]) {
		await assert.rejects(f.dispatch.resume({ ...resume, revision }, idleHerdr), /revision|org_read_task/);
		assert.equal(await readFile(f.project, "utf8"), original);
	}
	const revision = await f.revision();
	for (const field of ["target", "actions", "limits"] as const) {
		for (const bad of ["", "two\nlines", " ", "x\ry", "x\ty", "x".repeat(4001)]) {
			await assert.rejects(f.dispatch.resume({ ...resume, revision, liveContent: { ...liveContent, [field]: bad } }, idleHerdr), /liveContent/);
			assert.equal(await readFile(f.project, "utf8"), original);
		}
	}
	// Exercise the protected CLI boundary directly, not just TypeScript validation.
	const args = ["org-edit", "todo", f.project, resume.heading, "AUTO", "--expect", "HOLD", "--request", "cli:live", "--host", "kit", "--note", resume.note];
	for (const value of ['{}', 'null', '[1,2,3]', '{"target":"x","actions":"y","limits":"z","deploy":true}', '{"target":"x","actions":"y","limits":"two\\nlines"}']) {
		assert.throws(() => f.run([...args, "--revision", revision, "--live-content", value]), /live-content/);
		assert.equal(await readFile(f.project, "utf8"), original);
	}
	assert.throws(() => f.run([...args, "--live-content", JSON.stringify(liveContent)]), /revision/);
	assert.equal(await readFile(f.project, "utf8"), original);
	assert.throws(() => f.run([...args, "--revision", "0".repeat(64), "--live-content", JSON.stringify(liveContent)]), /revision changed/);
	assert.equal(await readFile(f.project, "utf8"), original);
	const concurrent = `${original}\n** Dialog\n- Alex [2026-11-10 Tue 15:00]: Keep the newest record.\n`;
	const racing = new Dispatch(new Org(f.root), f.config, async (argv) => {
		await writeFile(f.project, concurrent);
		return f.run(argv);
	});
	await assert.rejects(racing.resume({ ...resume, revision }, idleHerdr), /revision changed/);
	assert.equal(await readFile(f.project, "utf8"), concurrent);
	await writeFile(f.project, original);
	const old = new Dispatch(new Org(f.root), f.config, async () => { throw new Error("unknown option --live-content"); });
	await assert.rejects(old.resume({ ...resume, revision }, idleHerdr), /installed org-edit.*live-content.*wrote nothing/i);
	assert.equal(await readFile(f.project, "utf8"), original);
});

test("explicit deployment approval crosses the real resume and dispatcher prompt for one run", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	const original = `* HOLD Paired rollout\n:PROPERTIES:\n:ID: resume123\n:HOST: kit\n:AGENT: pi\n:DIR: ${f.dir}\n:DEPLOY: yes\n:END:\n\n** Scope\nUpdate the matched release.\n\n** Dialog\n- Alex: Start when the second target is available.\n`;
	await writeFile(f.project, original);
	const resume = { file: request.file, heading: "id:resume123", expected: "HOLD" as const, host: "kit", note: "Alex approved the named paired rollout.", key: "inst:deploy", deployment };
	await f.dispatch.resume({ ...resume, revision: await f.revision() }, idleHerdr);
	const queued = await readFile(f.project, "utf8");
	assert.match(queued, /^\* AUTO Paired rollout$/m);
	assert.doesNotMatch(queued, /^:(DEPLOY|REVIEW):/m, "the resume drops DEPLOY yes, leaving review on and deploy off");
	assert.match(queued, /Scoped deployment approval/);
	assert.match(queued, /Alex: Start when the second target is available/);
	const emacs = (form: string) => execFileSync("emacs", ["-Q", "--batch", "-l", f.options.env.ORG_DISPATCH_EL, "--eval",
		`(progn (find-file ${JSON.stringify(f.project)}) (org-mode) (goto-char (point-min)) ${form})`,
	], { ...f.options, env: { ...f.options.env, ORG_DISPATCH_PROMPTS: fileURLToPath(new URL("../org/prompts", import.meta.url)) } }).toString();
	const render = () => emacs('(princ (org-dispatch--render "task" (org-dispatch--task) (list (cons "DIALOG" ""))))');
	const prompt = render();
	assert.match(prompt, /Scoped deployment authorization/);
	for (const text of Object.values(deployment)) assert.ok(prompt.includes(text));
	assert.match(prompt, /unless a scoped authorization above explicitly covers that action/);
	assert.match(prompt, /general =DEPLOY= flag is off/);
	assert.match(prompt, /replaces older manual-only, no-deploy, or system-activation gates only for those named operations/i);
	assert.match(prompt, /Any deployment, activation, or system-wide installation outside the named targets, operations, and limits remains forbidden/i);
	assert.doesNotMatch(prompt, /System-wide activation and installation are forbidden/i);
	assert.doesNotMatch(prompt, /Deploying is allowed/);
	assert.match(prompt, /Finish with LOOK/);
	assert.doesNotMatch(prompt, /\{\{[A-Z]+\}\}/);
	for (const altered of [
		queued.replace("Update the matched release.", "Update a different release."),
		queued.replace(/^:HOST: +kit$/m, ":HOST: cog"),
		queued.replace(/^:DIR: .*$/m, ":DIR: /tmp"),
		queued.replace(/^:JUNE_REQUEST: .*$/m, ":JUNE_REQUEST: other-run"),
		queued.replace(":END:", ":REVIEW_PARENT: review-fixture\n:END:"),
		queued.replace(/^:SCOPED_DEPLOY_SCOPE:.*\n/m, ""),
		queued.replace("signed APK in place", "different APK in place"),
	]) {
		await writeFile(f.project, altered);
		assert.throws(render, /scoped deployment/i);
	}
	await writeFile(f.project, queued);
	// Change Dialog after eligibility but before launch. The candidate must be
	// discarded before any worker checks or starts, even if the grant still parses.
	const edit = JSON.stringify(queued.replace("Start when the second target is available.", "Wait for a new build."));
	assert.equal(emacs(`(let ((task (org-dispatch--task)))
	  (with-temp-file ${JSON.stringify(f.project)} (insert ${edit}))
	  (kill-buffer (current-buffer))
	  (cl-letf (((symbol-function 'org-dispatch--dependencies)
	             (lambda (&rest _) (error "stale candidate was not discarded"))))
	    (princ (org-dispatch--launch task))))`), "nil");
	await writeFile(f.project, queued);
	emacs('(org-dispatch--claim (org-dispatch--task) nil nil)');
	const claimed = await readFile(f.project, "utf8");
	assert.doesNotMatch(claimed, /^:SCOPED_DEPLOY/m);
	f.run(["org-edit", "todo", f.project, resume.heading, "LOOK"]);
	const evaluated = await readFile(f.project, "utf8");
	await f.dispatch.resume({ ...resume, revision: "0".repeat(64) }, idleHerdr);
	assert.equal(await readFile(f.project, "utf8"), evaluated, "replay cannot regrant permission");
	await f.dispatch.resume({ ...resume, expected: "LOOK", deployment: undefined, key: "inst:plain-resume" }, idleHerdr);
	assert.match(render(), /Do not deploy, activate, or install anything system-wide/);
	assert.doesNotMatch(render(), /Scoped deployment authorization/);
});

test("deployment approval refuses stale reads and invalid grants before saving", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	const original = `* HOLD Paired rollout\n:PROPERTIES:\n:ID: resume123\n:END:\n\n** Scope\nUpdate the matched release.\n`;
	await writeFile(f.project, original);
	const resume = { file: request.file, heading: "id:resume123", expected: "HOLD" as const, host: "kit", note: "Alex approved this paired rollout.", key: "inst:deploy", deployment };
	for (const revision of [undefined, "0".repeat(64)]) {
		await assert.rejects(f.dispatch.resume({ ...resume, revision }, idleHerdr), /revision/);
		assert.equal(await readFile(f.project, "utf8"), original);
	}
	const revision = await f.revision();
	await assert.rejects(f.dispatch.resume({ ...resume, revision, deployment: { ...deployment, actions: "  " } }, idleHerdr), /deployment.actions/);
	await assert.rejects(f.dispatch.resume({ ...resume, revision, liveContent }, idleHerdr), /both|combine/);
	const args = ["org-edit", "todo", f.project, resume.heading, "AUTO", "--expect", "HOLD", "--request", "cli:deploy", "--host", "kit", "--note", resume.note];
	assert.throws(() => f.run([...args, "--deployment", JSON.stringify(deployment)]), /revision/);
	assert.throws(() => f.run([...args, "--deployment", "{}", "--revision", revision]), /deployment/);
	assert.throws(() => f.run([...args.slice(0, -1), "  ", "--deployment", JSON.stringify(deployment), "--revision", revision]), /note recording/);
	assert.throws(() => f.run([...args, "--deployment", JSON.stringify(deployment), "--revision", "0".repeat(64)]), /revision changed/);
	const concurrent = `${original}\n** Dialog\n- Alex: Wait for a replacement build.\n`;
	const racing = new Dispatch(new Org(f.root), f.config, async (argv) => {
		await writeFile(f.project, concurrent);
		return f.run(argv);
	});
	await assert.rejects(racing.resume({ ...resume, revision }, idleHerdr), /revision changed/);
	assert.equal(await readFile(f.project, "utf8"), concurrent);
	for (const [changed, error] of [
		[original.replace("** Scope", "** Context"), /one non-empty Scope/],
		[original.replace(":END:", ":REVIEW_PHASE: fixes\n:END:"), /review contract/],
	] as const) {
		await writeFile(f.project, changed);
		await assert.rejects(f.dispatch.resume({ ...resume, revision: await f.revision() }, idleHerdr), error);
		assert.equal(await readFile(f.project, "utf8"), changed);
	}
	await writeFile(f.project, original);
	const old = new Dispatch(new Org(f.root), f.config, async () => { throw new Error("unknown option --deployment"); });
	await assert.rejects(old.resume({ ...resume, revision }, idleHerdr), /installed org-edit.*scoped deployment.*wrote nothing/i);
	assert.equal(await readFile(f.project, "utf8"), original);
});

test("explicit deployment approval crosses org_queue_task, resident OrgWorker, and dispatcher brief for one run", { skip: !hasEmacs }, async (t) => {
	const f = await reassignFixture();
	t.after(f.cleanup);
	await mkdir(f.options.env.JUNE_CONFIG_DIR, { recursive: true });
	await writeFile(join(f.options.env.JUNE_CONFIG_DIR, "config.json"), JSON.stringify({ org: f.config.org }));
	const rollout = {
		target: "kit, cog, bot and gem (June rollout)",
		actions: "Follow nixos-deploy: pull June, update the june flake input, switch kit, cog and bot, and install the APK on gem",
		limits: "Check idle before restarting services and phone focus before installing; preserve gem data; do not touch unrelated hosts",
	};
	const cleanEnv = Object.fromEntries(Object.entries(f.options.env).filter(([, v]) => v !== undefined)) as NodeJS.ProcessEnv;
	for (const k of ["HC_TERMINAL_ID", "CLAUDECODE", "PI_SESSION_ID"]) delete cleanEnv[k];
	const worker = new OrgWorker({ log: createLogger({ sink: () => {} }), env: cleanEnv, timeoutMs: 20_000 });
	t.after(() => worker.stop());
	const commands = new TaskCommands(async (argv) => f.run(argv), worker);
	const dispatch = new Dispatch(new Org(f.root), f.config, async (argv) => f.run(argv), commands);

	// Ordinary queue without deployment stays forbidden from deploying or activating system-wide.
	const plain = await dispatch.queue({
		file: request.file, title: "Read-only audit", host: "kit", agents: ["pax"], review: true, key: "inst:plain-q",
		body: taskBody({ reason: "Alex asked for an audit.", scope: "Inspect logs only.", checklist: ["Check logs"] }),
	});
	assert.equal(plain.written, true);
	const emacsAt = (id: string, form: string) => execFileSync("emacs", ["-Q", "--batch", "-l", f.options.env.ORG_DISPATCH_EL!, "--eval",
		`(progn (find-file ${JSON.stringify(f.project)}) (org-mode) (goto-char (org-find-property "ID" ${JSON.stringify(id)})) ${form})`,
	], { ...f.options, env: { ...f.options.env, ORG_DISPATCH_PROMPTS: fileURLToPath(new URL("../org/prompts", import.meta.url)) } }).toString();
	const render = (id: string) => emacsAt(id, '(princ (org-dispatch--render "task" (org-dispatch--task) (list (cons "DIALOG" ""))))');
	const plainPrompt = render(plain.id);
	assert.match(plainPrompt, /Do not deploy, activate, or install anything system-wide/);
	assert.doesNotMatch(plainPrompt, /Scoped deployment authorization/);

	// Queue with explicit deployment approval through the resident OrgWorker.
	const queuedReq = {
		file: request.file, title: "Install June everywhere", host: "kit", agents: ["pax"], dir: f.dir, review: true,
		key: "inst:deploy-q", scheduled: "2036-01-02 05:00", deployment: rollout,
		body: taskBody({
			reason: "Alex asked for the combined June rollout everywhere.",
			scope: "Integrate patches and follow nixos-deploy across kit, cog, bot and gem.",
			checklist: ["Publish patches", "Switch kit, cog and bot and install gem APK"],
		}),
	};
	const queued = await dispatch.queue(queuedReq);
	assert.equal(queued.written, true);
	const afterQueue = await readFile(f.project, "utf8");
	assert.match(afterQueue, /^\* AUTO Install June everywhere\nSCHEDULED: <2036-01-02 [A-Za-z]+ 05:00>/m);
	assert.doesNotMatch(afterQueue, /^:DEPLOY:/m);
	assert.match(afterQueue, /^:SCOPED_DEPLOY: /m);
	assert.match(afterQueue, /^:SCOPED_DEPLOY_SCOPE: +[0-9a-f]{64}$/m);
	assert.match(afterQueue, /- June .*Scoped deployment approval recorded for the next dispatch/);

	const prompt = render(queued.id);
	assert.match(prompt, /Scoped deployment authorization for this run, already approved by Jon/);
	for (const text of Object.values(rollout)) assert.ok(prompt.includes(text));
	assert.match(prompt, /replaces older manual-only, no-deploy, or system-activation gates only for those named operations/i);
	assert.match(prompt, /Any deployment, activation, or system-wide installation outside the named targets, operations, and limits remains forbidden/i);
	assert.doesNotMatch(prompt, /Do not deploy, activate, or install anything system-wide/);
	assert.doesNotMatch(prompt, /System-wide activation and installation are forbidden/i);
	assert.doesNotMatch(prompt, /Deploying is allowed/);
	assert.doesNotMatch(prompt, /\{\{[A-Z]+\}\}/);

	// Reassigning or rescheduling a queued task keeps the deployment approval valid.
	const revForEdit = async () => (await new Org(f.root).read(request.file, `id:${queued.id}`)).revision;
	await dispatch.reschedule({ file: request.file, heading: `id:${queued.id}`, scheduled: "2036-01-03 06:30", revision: await revForEdit(), note: "Alex moved the rollout to Thursday.", key: "inst:deploy-resched" });
	await dispatch.reassign({ file: request.file, heading: `id:${queued.id}`, agents: ["pi"], revision: await revForEdit(), note: "Alex asked pi to take the rollout.", key: "inst:deploy-reassign" });
	assert.ok(render(queued.id).includes(rollout.actions));

	// Tampering with bound fields fails closed before rendering a brief.
	const intact = await readFile(f.project, "utf8");
	for (const altered of [
		intact.replace("Integrate patches and follow nixos-deploy", "Deploy unrelated host dot"),
		intact.replace("Install June everywhere", "Install everything everywhere"),
		intact.replace(/^:HOST: +kit$/m, ":HOST: cog"),
		intact.replace(/^:DIR: .*$/m, ":DIR: /tmp"),
		intact.replace(/^:JUNE_REQUEST: +inst:deploy-q$/m, ":JUNE_REQUEST: other-run"),
		intact.replace(/^:SCOPED_DEPLOY_SCOPE:.*\n/m, ""),
		intact.replace("switch kit, cog and bot", "switch dot too"),
	]) {
		await writeFile(f.project, altered);
		assert.throws(() => render(queued.id), /scoped deployment/i);
	}
	await writeFile(f.project, intact);

	// Replay with identical request writes nothing; reusing the key with different deployment fails.
	assert.equal((await dispatch.queue(queuedReq)).written, false);
	assert.equal(await readFile(f.project, "utf8"), intact);
	await assert.rejects(
		dispatch.queue({ ...queuedReq, deployment: { ...rollout, target: "dot too" } }),
		/request key reused with different content/,
	);

	// Claiming consumes the one-run grant; a later replay cannot regrant it, and a plain resume has deployment off.
	emacsAt(queued.id, '(org-dispatch--claim (org-dispatch--task) nil nil)');
	const claimed = await readFile(f.project, "utf8");
	assert.doesNotMatch(claimed, /^:SCOPED_DEPLOY/m);
	f.run(["org-edit", "todo", f.project, `id:${queued.id}`, "LOOK"]);
	const afterLook = await readFile(f.project, "utf8");
	assert.equal((await dispatch.queue(queuedReq)).written, false);
	assert.equal(await readFile(f.project, "utf8"), afterLook, "replay after completion cannot regrant deployment");
	await dispatch.resume({ file: request.file, heading: `id:${queued.id}`, expected: "LOOK", host: "kit", note: "Alex asked for a read-only follow-up.", key: "inst:deploy-followup" }, idleHerdr);
	assert.match(render(queued.id), /Do not deploy, activate, or install anything system-wide/);
	assert.doesNotMatch(render(queued.id), /Scoped deployment authorization/);
});

test("queued deployment approval fails closed on invalid grants, agent review, workers, and older org-edit", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	await mkdir(f.options.env.JUNE_CONFIG_DIR, { recursive: true });
	await writeFile(join(f.options.env.JUNE_CONFIG_DIR, "config.json"), JSON.stringify({ org: f.config.org }));
	const original = await readFile(f.project, "utf8");
	const base = { ...request, body, key: "inst:bad-deploy", deployment };

	// Invalid deployment fields in TypeScript and CLI.
	for (const field of ["target", "actions", "limits"] as const) {
		for (const bad of ["", "   ", "two\nlines", "x\ry", "x\ty", "x".repeat(4001)]) {
			await assert.rejects(f.dispatch.queue({ ...base, deployment: { ...deployment, [field]: bad } }), /deployment/);
			assert.equal(await readFile(f.project, "utf8"), original);
		}
	}
	await assert.rejects(f.dispatch.queue({ ...base, review: "agent" }), /agent review/);
	assert.equal(await readFile(f.project, "utf8"), original);

	// Exercise the CLI boundary directly: malformed deployment, null deployment, missing Scope, agent review, worker caller.
	const cliSpec = (extra: Record<string, unknown>) => JSON.stringify({
		request: "cli:bad", host: "kit", agent: "pi", title: "Deploy check", body, deployment, ...extra,
	});
	const stderrOf = (fn: () => void): string => {
		try {
			fn();
		} catch (error) {
			return String((error as { stderr?: string }).stderr ?? "");
		}
		assert.fail("expected CLI command to fail");
	};
	for (const [extra, pattern] of [
		[{ deployment: null }, /scoped deployment needs only target, actions and limits/],
		[{ deployment: {} }, /scoped deployment needs only target, actions and limits/],
		[{ deployment: { target: "a", actions: "b", limits: "c", extra: "d" } }, /scoped deployment needs only target, actions and limits/],
		[{ deployment: { ...deployment, actions: "line1\nline2" } }, /scoped deployment needs only target, actions and limits/],
		[{ review: "agent" }, /cannot be combined with agent review/],
		[{ body: "No Scope section here." }, /one non-empty Scope section/],
	] as const) {
		assert.match(stderrOf(() => f.run(["org-edit", "queue-task", "--deployment", f.project, cliSpec(extra)])), pattern);
		assert.equal(await readFile(f.project, "utf8"), original);
	}
	// Passing --deployment without a deployment field in JSON fails closed.
	assert.match(
		stderrOf(() => f.run(["org-edit", "queue-task", "--deployment", f.project, JSON.stringify({ request: "cli:missing", host: "kit", agent: "pi", title: "Deploy check", body })])),
		/scoped deployment needs target, actions and limits/,
	);
	assert.equal(await readFile(f.project, "utf8"), original);
	// A coding worker (HC_TERMINAL_ID + PI_SESSION_ID) cannot grant deployment approval via queue-task.
	const edit = fileURLToPath(new URL("../org/edit/org-edit", import.meta.url));
	assert.match(
		stderrOf(() => execFileSync("bash", [edit, "queue-task", "--deployment", f.project, cliSpec({})], {
			...f.options, env: { ...f.options.env, HC_TERMINAL_ID: "t99", PI_SESSION_ID: "sess-1" },
		})),
		/coding worker cannot grant deployment approval/,
	);
	assert.equal(await readFile(f.project, "utf8"), original);

	// Older org-edit without --deployment support fails closed before writing.
	const old = new Dispatch(new Org(f.root), f.config, async () => { throw new Error("Not a writable agenda file: --deployment"); });
	await assert.rejects(old.queue(base), /installed org-edit cannot carry scoped deployment approval.*wrote nothing/i);
	assert.equal(await readFile(f.project, "utf8"), original);

	// Tool definition exposes deployment on org_queue_task and forwards it through queue-task --deployment.
	const seen: string[][] = [];
	const ext = createDispatchExtension(f.config, new Org(f.root), idleHerdr, "inst", async (argv) => {
		seen.push([...argv]);
		return argv[0] === "org-edit" ? f.run(argv) : "";
	});
	const queueTool = ext.tools?.find((tool) => tool.name === "org_queue_task")!;
	assert.ok(queueTool, "org_queue_task tool is registered");
	await queueTool.execute({
		file: request.file, title: "Tool deploy check", reason: "Alex asked to deploy.",
		scope: "Roll out the named target.", checklist: ["Deploy and verify"],
		host: "kit", agent: "pi", deployment,
	}, {
		taskId: "42", conversationId: "1", now: () => Date.now(),
		commit: async () => undefined, memo: async (_k: string, v: string) => v,
	} as never, {} as never);
	assert.equal(seen[0]?.[0], "org-edit");
	assert.equal(seen[0]?.[1], "queue-task");
	assert.equal(seen[0]?.[2], "--deployment");
	assert.match(await readFile(f.project, "utf8"), /^:SCOPED_DEPLOY: /m);
});

test("June-created TODO ownership survives real resume, repeated runs and completion without claiming reused tasks", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	const org = new Org(f.root);
	const database = join(f.dir, "june.sqlite");
	const writes = new OrgWrites(org, f.config, f.edit, undefined, new CreatedTasks(database));
	const task = { file: request.file, title: "Build review loop", body: "Alex asked for an independently reviewed change." };
	assert.equal((await writes.addTask(task, "inst:create")).written, true);
	const id = /^:ID: +(\S+)$/m.exec((await org.read(task.file, task.title)).text)![1]!;
	assert.ok(new CreatedTasks(database).has(id), "June remembers the TODO she created");
	assert.doesNotMatch(await readFile(f.project, "utf8"), /JUNE_CREATED/, "and the drawer does not say so");
	assert.equal((await writes.addTask(task, "inst:create")).written, false, "creation replay writes nothing");
	const stopped = join(f.dir, "stopped.sqlite");
	await new OrgWrites(org, f.config, f.edit, undefined, new CreatedTasks(stopped)).addTask(task, "inst:create");
	assert.ok(new CreatedTasks(stopped).has(id), "a replay records it too, in case the first run stopped before June did");
	const resume = { file: task.file, heading: task.title, expected: "TODO" as const, host: "kit", note: "Alex asked to queue this task.", key: "inst:create1" };
	const queued = await f.dispatch.resume(resume, idleHerdr);
	const auto = await readFile(f.project, "utf8");
	assert.match(auto, /^:ID: {2,}\S+$/m, "org-id-get-create pads the new ID");
	await f.dispatch.resume(resume, idleHerdr);
	assert.equal(await readFile(f.project, "utf8"), auto, "resume replay changes neither provenance nor history");
	for (let round = 0; round < 2; round++) {
		f.run(["org-edit", "todo", f.project, `id:${queued.id}`, "LOOK", "--expect", "AUTO"]);
		// A new Dispatch object has no creation history in memory; June's database has it.
		const dispatch = new Dispatch(org, f.config, async (argv) => f.run(argv), undefined, undefined, new CreatedTasks(database));
		assert.equal((await dispatch.complete(task.file, `id:${queued.id}`)).written, true);
		const done = await readFile(f.project, "utf8");
		assert.match(done, /^CLOSED: \[.+\]$/m);
		assert.doesNotMatch(done, /JUNE_CREATED/);
		assert.doesNotMatch(done, /Queued by June:/, "TODO authorship does not depend on a queue authorship line");
		assert.equal((await dispatch.complete(task.file, `id:${queued.id}`)).written, false);
		assert.equal(await readFile(f.project, "utf8"), done);
		if (round === 0) {
			f.run(["org-edit", "todo", f.project, `id:${queued.id}`, "HOLD", "--expect", "DONE"]);
			await dispatch.resume({ ...resume, heading: `id:${queued.id}`, expected: "HOLD", key: "inst:create2" }, idleHerdr);
		}
	}
	const before = await readFile(f.project, "utf8");
	assert.equal((await writes.addTask({ file: task.file, title: "Existing thread" })).written, false);
	assert.equal(await readFile(f.project, "utf8"), before, "a reused task is left as it was");
	f.run(["org-edit", "todo", f.project, "Existing thread", "HOLD", "--expect", "WORK"]);
	await f.dispatch.resume({ ...resume, heading: "Existing thread", expected: "HOLD", key: "inst:alex" }, idleHerdr);
	f.run(["org-edit", "todo", f.project, "Existing thread", "LOOK", "--expect", "AUTO"]);
	const mine = new Dispatch(org, f.config, async (argv) => f.run(argv), undefined, undefined, new CreatedTasks(database));
	await assert.rejects(mine.complete(task.file, "Existing thread"), /only tasks she created/, "a reused task is not recorded as hers");
	assert.equal((await mine.complete(task.file, `id:${queued.id}`)).written, false);
	await assert.rejects(f.dispatch.complete(task.file, `id:${queued.id}`), /only tasks she created/, "without June's record, a TODO with no marker is not hers");
});

test("real review wrapper creates one isolated exact-hash task and refuses ordinary completion", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	const source = join(f.dir, "source");
	await mkdir(source);
	const git = (...args: string[]) => execFileSync("git", ["-C", source, ...args], f.options).trim();
	git("init", "-b", "main");
	git("config", "user.name", "Fixture");
	git("config", "user.email", "fixture@example.invalid");
	await writeFile(join(source, "source.txt"), "source stays\n");
	git("add", "."); git("commit", "-m", "fixture");
	const commit = git("rev-parse", "HEAD");
	await writeFile(f.project, `* LOOK Build app\n:PROPERTIES:\n:ID: resume123\n:AGENT: pi\n:HOST: kit\n:DIR: ${source}\n:REVIEW: yes\n:DEPLOY: no\n:END:\nKeep scope.\n`);
	const start = { file: request.file, heading: "id:resume123", action: "start" as const, revision: await f.revision(), commit,
		authorization: "Alex delegated bounded fixes and independent review.", permissions: "Local tests only; no deployment.", checks: "Agent checks requirements.", human: ["Phone"], agent: "pi" };
	const first = await f.dispatch.review(start);
	assert.equal(first.state, "LOOK");
	assert.equal(first.review.phase, "review");
	const text = await readFile(f.project, "utf8");
	assert.equal(text.match(/^\* AUTO Review /gm)?.length, 1);
	assert.ok(text.includes(`:REVIEW_COMMIT: ${commit}`));
	const parent = await new Org(f.root).read(request.file, "id:resume123");
	// The live state is plain properties; the snapshot is named in the Reviews section.
	assert.doesNotMatch(parent.text, /DEV_REVIEW|^:[A-Z_]+: *\{/m);
	assert.match(parent.text, /^:REVIEW_PHASE: +review$/m);
	const metadata = { snapshot: /snapshot =kit:([^=]+)=/.exec(parent.text)![1]! };
	assert.notEqual(metadata.snapshot, source);
	assert.equal(execFileSync("git", ["-C", metadata.snapshot, "rev-parse", "HEAD"], f.options).trim(), commit);
	assert.equal(execFileSync("git", ["-C", metadata.snapshot, "remote"], f.options).trim(), "");
	assert.deepEqual(await f.dispatch.review(start), first, "a new Emacs process replays from Org");
	assert.equal(await readFile(f.project, "utf8"), text);
	assert.throws(() => f.run(["org-edit", "todo", f.project, "id:resume123", "DONE"]), /review contract/);
	assert.equal(await readFile(f.project, "utf8"), text);
	const reviewHeading = `id:${first.review.review}`;
	const reviewAtEval = text.replace(/^\* AUTO Review /m, "* LOOK Review ");
	await writeFile(f.project, reviewAtEval);
	await assert.rejects(f.dispatch.complete(request.file, reviewHeading), /review contract/);
	await assert.rejects(f.dispatch.resume({ file: request.file, heading: reviewHeading, expected: "LOOK", host: "kit", agent: "claude", note: "Bypass attempt.", key: "bypass" }, idleHerdr), /review contract/);
	assert.equal(await readFile(f.project, "utf8"), reviewAtEval, "generic tools cannot close or reassign a linked review");
	assert.equal(git("status", "--porcelain"), "");
});
