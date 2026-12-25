import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { Dispatch, hostFor, strangersIn } from "../src/tools/dispatch.ts";
import { Herdr } from "../src/tools/herdr.ts";
import { Org } from "../src/tools/org.ts";
import { PROJECT, fixture, request, removableTask, removal, idleHerdr, stopping, hasEmacs, removalFixture } from "./dispatch-fixture.ts";

test("real org-edit pauses AUTO in one save, preserves other edges and history, and replays without touching later work", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	for (const state of ["TODO", "LOOK", "HOLD", "AUTO"] as const) {
		await writeFile(f.project, removableTask(state));
		const rev = await f.revision();
		// Each fixture is a new request: the ledger remembers every key it applied.
		const key = `${removal.key}:${state}`;
		const result = await f.remove({ expected: state, key });
		assert.equal(result.state, state === "AUTO" ? "HOLD" : state);
		assert.deepEqual(result.depends, ["id:keep"]);
		const text = await readFile(f.project, "utf8");
		assert.match(text, /^SCHEDULED: <2026-11-10 Tue>$/m);
		assert.match(text, /^:ID: *resume123$/m);
		assert.match(text, /^:DEPENDS: *id:keep$/m);
		assert.ok(text.includes("Keep this scope. Wait for Drop before making art."), "prose is not silently rewritten");
		assert.ok(text.includes("- Jon [2026-11-07 Sat 22:00] Wait for Drop.\n- Agent [2026-11-07 Sat 22:01] Paused for Drop."));
		assert.ok(text.includes(removal.note), "correction is a new Dialog entry");
		assert.ok(text.endsWith(removableTask().split("* TODO Keep")[1]!.replace(/^/, "* TODO Keep")), "prerequisites stay byte-for-byte");
		// A replay of a successful edit must not pause a subsequently resumed task or rewrite its newer Dialog.
		const later = text.replace(/^\* (?:TODO|LOOK|HOLD) /, "* AUTO ").replace("** Dialog\n", "** Dialog\n- Jon: New instruction.\n");
		await writeFile(f.project, later);
		assert.equal((await f.remove({ expected: state, revision: rev, key })).written, false);
		assert.equal(await readFile(f.project, "utf8"), later);
	}
	await writeFile(f.project, removableTask("AUTO", "id:drop").replace("Keep this scope.", "Keep this scope. Café 🌲."));
	assert.deepEqual((await f.remove()).depends, []);
	assert.doesNotMatch(await readFile(f.project, "utf8"), /^:DEPENDS:/m);
});

test("real removal refuses stale or unsafe tasks and repairs only explicitly selected dangling edges", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	for (const [text, error] of [
		[removableTask("WORK"), /expected AUTO, found WORK/],
		[removableTask("DONE"), /expected AUTO, found DONE/],
		[removableTask().replace(":HOST: kit", ":HOST: cog"), /dispatcher host/],
		[removableTask(), /edge id:absent is absent/],
		[removableTask("AUTO", "id:drop id:missing"), /Missing dependency ID missing/],
		[removableTask().replace(":ID: keep", ":ID: resume123"), /duplicate task ID/],
		[removableTask() + "* TODO Duplicate\n:PROPERTIES:\n:ID: keep\n:END:\n", /Duplicate dependency ID keep/],
		[removableTask().replace(":ID: keep\n", ":ID: keep\n:DEPENDS: id:resume123\n"), /Dependency cycle/],
	] as const) {
		await writeFile(f.project, text);
		await assert.rejects(f.remove({ remove: /absent/.test(error.source) ? ["id:absent"] : ["id:drop"] }), error);
		assert.equal(await readFile(f.project, "utf8"), text);
	}
	await writeFile(f.project, removableTask("AUTO", "id:missing id:keep"));
	assert.deepEqual((await f.remove({ remove: ["id:missing"], key: "inst:missing" })).depends, ["id:keep"]);
	await writeFile(f.project, removableTask());
	await assert.rejects(f.remove({ heading: "id:gone" }), /heading/);
	assert.equal(await readFile(f.project, "utf8"), removableTask());
	const revision = await f.revision();
	const edited = removableTask().replace(":DEPENDS: id:drop id:keep", ":DEPENDS: id:drop id:keep id:new");
	const race = new Dispatch(new Org(f.root), f.config, async (argv) => { await writeFile(f.project, edited); return f.run(argv); });
	await assert.rejects(race.removeDependencies({ ...removal, revision }, idleHerdr), /revision changed/);
	assert.equal(await readFile(f.project, "utf8"), edited, "a concurrent edge edit is not overwritten");
});

test("real removal serializes against dispatch, refuses active state and agents, and detects writes during save", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	await writeFile(f.project, removableTask().replace("** Dialog", "- [[herdr:kit/pi:01a1176c-3aa6-7717-a4c6-eaa0aa0a0088@w9:p2][newer idle run]]\n\n** Dialog"));
	const before = await readFile(f.project, "utf8");
	const locked = new Dispatch(new Org(f.root), f.config, async (argv) => execFileSync("flock", ["-n", join(f.runtime, "org-dispatch.lock"), "bash", fileURLToPath(new URL("../org/edit/org-edit", import.meta.url)), ...argv.slice(1)], f.options));
	await assert.rejects(locked.removeDependencies({ ...removal, revision: await f.revision() }, idleHerdr), /dispatcher or task edit busy/);
	assert.equal(await readFile(f.project, "utf8"), before);
	const stateDir = join(f.dir, "state/org-dispatch");
	await mkdir(stateDir, { recursive: true });
	for (const status of ["starting", "running"]) {
		await writeFile(join(stateDir, "resume123.json"), JSON.stringify({ status }));
		await assert.rejects(f.remove(), /active dispatcher run/);
		assert.equal(await readFile(f.project, "utf8"), before);
	}
	await writeFile(join(stateDir, "resume123.json"), JSON.stringify({ status: "finished" }));
	// One live terminal carries the task's session and reports working.
	await writeFile(join(f.bin, "hc"), `#!/bin/sh
case "$1 $*" in
  "ls "*org.session=01a1176c-3aa6-7717-a4c6-eaa0aa0a0833*) echo '{"terminals":[{"address":"t1","state":"live","status":"working"}]}';;
  "ls "*) echo '{"terminals":[]}';;
  "get "*) echo '{"address":"t1","state":"live","status":{"state":"working"},"labels":{"org.agent":"pi","org.session":"01a1176c-3aa6-7717-a4c6-eaa0aa0a0833"}}';;
  *) exit 66;;
esac
`, { mode: 0o755 });
	await assert.rejects(f.remove(), /active agent/);
	assert.equal(await readFile(f.project, "utf8"), before);
	const history = before.replace(/:SESSIONS:\n(- [^\n]*)\n:END:\n([^]*?)\n\n\*\* Dialog/, "$2\n\n** Previous runs\n$1\n\n** Dialog");
	assert.notEqual(history, before);
	await writeFile(f.project, history);
	await assert.rejects(f.remove(), /active agent/, "a live historical session is still a worker, even outside :SESSIONS:");
	assert.equal(await readFile(f.project, "utf8"), history);
	await writeFile(f.project, before);
	await writeFile(join(f.bin, "hc"), '#!/bin/sh\nprintf \'%s\\n\' \'{"terminals":[]}\'\n', { mode: 0o755 });
	// Agenda discovery runs in a separate Emacs after the revision check. Simulate an external autosave there.
	await writeFile(f.init, `(require 'org)\n(setq org-agenda-files (list ${JSON.stringify(f.project)}))\n(write-region "\\n* TODO Concurrent autosave\\n" nil ${JSON.stringify(f.project)} t 'silent)\n`);
	await assert.rejects(f.remove(), /changed on disk/);
	assert.equal(await readFile(f.project, "utf8"), `${before}\n* TODO Concurrent autosave\n`);
});

test("real stop parks first, interrupts only its own worker, blocks late todo writes, and reassigns", { skip: !hasEmacs }, async (t) => {
	const f = await removalFixture();
	t.after(f.cleanup);
	await writeFile(f.project, removableTask("WORK").replace(":AGENT: pi", ":AGENT: claude").replace("herdr:kit/pi:", "herdr:kit/claude:"));
	const stateDir = join(f.dir, "state/org-dispatch");
	await mkdir(stateDir, { recursive: true });
	const stateFile = join(stateDir, "resume123.json");
	await writeFile(stateFile, JSON.stringify({ id: "resume123", file: f.project, heading: "Existing thread", dir: f.dir, status: "running", agent: "claude", host: "kit", terminal: "t1", run: "run-1", session: "01a1176c-3aa6-7717-a4c6-eaa0aa0a0833" }));
	const statusFile = join(f.dir, "status");
	const callsFile = join(f.dir, "calls");
	await writeFile(statusFile, "working\n");
	// The worker t1 carries the run's labels. Interrupting it checks that the task was parked first.
	await writeFile(join(f.bin, "hc"), `#!/bin/sh
set -eu
read -r status < ${JSON.stringify(statusFile)}
case "$1 $*" in
  "ls "*org.session=01a1176c-3aa6-7717-a4c6-eaa0aa0a0833*) printf '{"terminals":[{"address":"t1","state":"live","status":"%s"}]}\\n' "$status";;
  "get "*) printf '{"address":"t1","state":"live","status":{"state":"%s"},"labels":{"org.task":"resume123","org.run":"run-1","org.agent":"claude","org.session":"01a1176c-3aa6-7717-a4c6-eaa0aa0a0833"}}\\n' "$status";;
  "interrupt "*)
    grep -q '^\\* HOLD ' ${JSON.stringify(f.project)}
    grep -q '"status":"stopping"' ${JSON.stringify(stateFile)}
    printf '%s\\n' "$*" >> ${JSON.stringify(callsFile)}
    printf 'idle\\n' > ${JSON.stringify(statusFile)}
    printf '{"outcome":"stopped"}\\n';;
  *) exit 66;;
esac
`, { mode: 0o755 });
	const revision = await f.revision();
	const locked = new Dispatch(new Org(f.root), f.config, async (argv) => execFileSync("flock", ["-n", join(f.runtime, "org-dispatch.lock"), "bash", fileURLToPath(new URL("../org/edit/org-edit", import.meta.url)), ...argv.slice(1)], f.options));
	await assert.rejects(locked.stop({ ...stopping, revision }), /dispatcher or task edit busy/);
	await assert.rejects(f.dispatch.stop({ ...stopping, revision: "0".repeat(64) }), /revision changed/);
	const result = await f.dispatch.stop({ ...stopping, revision });
	assert.deepEqual([result.state, result.stopped, result.replay], ["HOLD", true, false]);
	assert.equal((await readFile(callsFile, "utf8")).trim(), "interrupt --json t1", "one stop key, to exactly the run's terminal");
	const parked = await readFile(f.project, "utf8");
	assert.match(parked, /^\* HOLD Existing thread$/m);
	assert.match(parked, /^:JUNE_STOPPED:/m);
	assert.match(parked, /Worker t1 stopped its turn at the interrupt\./);
	assert.match(parked, /^:AGENT: *claude$/m);
	assert.match(parked, /^:DEPENDS: *id:drop id:keep$/m);
	assert.ok(parked.includes("Keep this scope. Wait for Drop before making art."));
	assert.ok(parked.includes("- Jon [2026-11-07 Sat 22:00] Wait for Drop.\n- Agent [2026-11-07 Sat 22:01] Paused for Drop."));
	assert.equal(JSON.parse(await readFile(stateFile, "utf8")).status, "stopped");
	for (const state of ["LOOK", "HOLD", "DONE", "TODO", "WORK", "AUTO"]) {
		assert.throws(() => execFileSync("bash", [fileURLToPath(new URL("../org/edit/org-edit", import.meta.url)), "todo", f.project, stopping.heading, state], {
			...f.options, env: { ...f.options.env, HC_TERMINAL_ID: "t1", CLAUDECODE: "1" },
		}), /task stop is pending or completed/);
		assert.equal(await readFile(f.project, "utf8"), parked, "late writes from the stopped worker leave the task untouched");
	}
	assert.equal((await f.dispatch.stop({ ...stopping, revision })).replay, true);
	assert.equal((await readFile(callsFile, "utf8")).trim().split("\n").length, 1, "a replay sends nothing");
	const resumed = await f.dispatch.resume({ file: request.file, heading: stopping.heading, expected: "HOLD", note: "Jon asked to use pi.", agent: "pi", host: "kit", key: "inst:resume2" }, idleHerdr);
	assert.equal(resumed.written, true);
	const later = await readFile(f.project, "utf8");
	assert.match(later, /^\* AUTO Existing thread$/m);
	assert.match(later, /^:AGENT: *pi$/m);
	assert.equal((await f.dispatch.stop({ ...stopping, revision })).state, "AUTO", "old stop replay never parks a new run");
	assert.equal(await readFile(f.project, "utf8"), later);
});

test("a queued task runs on its clanker's host when none of its candidates works on the host asked for", () => {
	const card = (slug: string, host: string) => ({ name: slug, slug, host, harness: "claude" as const, instructions: "", problems: [] });
	const roster = [card("tally", "bot"), card("pax", "kit"), card("cid", "cog")];
	const hosts = ["kit", "cog", "bot"];
	assert.equal(hostFor("kit", ["tally"], roster, hosts), "bot", "the owner works on bot");
	assert.equal(hostFor("kit", ["tally", "pax"], roster, hosts), "kit", "pax can take it on kit");
	assert.equal(hostFor("kit", ["tally", "pi"], roster, hosts), "kit", "a plain harness runs anywhere");
	assert.equal(hostFor("kit", ["cid", "tally"], roster, hosts), "cog", "the first clanker's host");
	assert.equal(hostFor("kit", [], roster, hosts), "kit");
	assert.equal(hostFor("kit", ["tally"], roster, ["kit", "cog"]), "kit", "never a host June may not queue for");
});

test("strangersIn finds clankers a note hands the work to, unless it also names the task's own", () => {
	const roster = [{ name: "Pax", slug: "pax", problems: [] }, { name: "Biggs", slug: "biggs", problems: [] }, { name: "Null", slug: "null", problems: [] }] as never;
	assert.deepEqual(strangersIn("Alex asked Biggs to take over the remaining work.", roster, ["pax"]), ["Biggs"]);
	assert.deepEqual(strangersIn("Alex asked Pax to fix Null's findings.", roster, ["pax"]), [], "naming its own agent too is a plain resume");
	assert.deepEqual(strangersIn("Fix the null pointer; Paxton approved.", roster, ["pax"]), [], "case and word boundaries count");
	assert.deepEqual(strangersIn("Biggs and Null both.", roster, ["claude"]), ["Biggs", "Null"]);
});

test("resume refuses a note that hands the task to another clanker without passing agent", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const soulFile = join(f.root, "june-data", "SOUL.org");
	for (const name of ["Pax", "Biggs"]) {
		await mkdir(join(f.root, "june-data", "clankers", name.toLowerCase()), { recursive: true });
		await writeFile(join(f.root, "june-data", "clankers", name.toLowerCase(), "CARD.org"), `* ${name}\n:PROPERTIES:\n:HOST: kit\n:HARNESS: claude\n:END:\n`);
	}
	const dispatch = new Dispatch(new Org(f.root), { ...f.config, soulFile }, async (argv) => {
		f.runs.push([...argv]);
		return JSON.stringify({ id: "resume123", title: "Existing thread", host: "kit", written: true });
	});
	await writeFile(f.project, PROJECT.replace("* WORK Existing thread", "* LOOK Existing thread\n:PROPERTIES:\n:AGENT: pax\n:END:"));
	const herdr = new Herdr(f.config.herdr, async () => "{}");
	const resume = { file: request.file, heading: "Existing thread", expected: "LOOK" as const, host: "kit" };
	const before = f.runs.length;
	await assert.rejects(dispatch.resume({ ...resume, note: "Alex asked Biggs to take over the remaining work.", key: "inst:40" }, herdr),
		/names Biggs, but the task runs as pax.*pass agent/);
	assert.equal(f.runs.length, before, "nothing was written");
	await dispatch.resume({ ...resume, agent: "biggs", note: "Alex asked Biggs to take over the remaining work.", key: "inst:41" }, herdr);
	assert.deepEqual(f.runs.at(-1)!.slice(-4), ["--agent", "biggs", "--note", "Alex asked Biggs to take over the remaining work."]);
	await dispatch.resume({ ...resume, note: "Alex asked Pax to finish after Biggs's review.", key: "inst:42" }, herdr);
	assert.ok(!f.runs.at(-1)!.includes("--agent"), "a note naming the task's own clanker resumes it as before");
});

test("withdraw sends org-edit withdraw-question with the revision, request key and note", async (t) => {
	const f = await fixture();
	t.after(f.cleanup);
	const revision = "a".repeat(64);
	const result = await f.dispatch.withdraw({ file: request.file, heading: "id:resume123", revision, note: " Alex had Biggs finish it in other tasks. ", key: "inst:50" });
	assert.equal(result.written, true);
	assert.deepEqual(f.runs.at(-1), ["org-edit", "withdraw-question", f.project, "id:resume123", JSON.stringify({ revision, request: "inst:50", note: "Alex had Biggs finish it in other tasks." })]);
	await assert.rejects(f.dispatch.withdraw({ file: request.file, heading: "Existing thread", revision, note: "x", key: "inst:51" }), /id:UUID/);
	await assert.rejects(f.dispatch.withdraw({ file: request.file, heading: "id:resume123", revision, note: "two\nlines", key: "inst:52" }), /one non-empty line/);
});
