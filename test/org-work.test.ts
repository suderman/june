import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { clean, survey } from "../src/org-work.ts";
import { createLogger } from "../src/runtime.ts";
import { tempDir } from "./helpers.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-C", cwd, ...args], { stdio: "pipe" }).toString();

test("a runtime folder goes once every thread naming it is DONE or archived and closed long enough ago, and stays otherwise", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const root = join(tmp.dir, "org-work");
	const org = join(tmp.dir, "org");
	const folder = (dir: string, file = "out.txt") => { mkdirSync(join(root, dir), { recursive: true }); writeFileSync(join(root, dir, file), "x".repeat(1000)); };
	for (const d of ["p/2026-10-01-old-done", "p/2026-11-20-recent-done", "p/2026-10-02-open", "p/2026-10-03-art", "p/2026-10-04-nobody", "p/2026-10-05-archived", "p/2026-10-06-unsaved", "p/review-loop/rl-1", "vehicles/2026-10-09-tires"]) folder(d);
	mkdirSync(join(org, "projects", "p", "archive"), { recursive: true });
	writeFileSync(join(org, "projects", "p", "p.org"), [
		"* DONE Old work", "CLOSED: [2026-10-02 Fri 10:00]", "Files: [[file:~/.local/state/org-work/p/2026-10-01-old-done/][kit: old]]", "",
		"* DONE Fresh work", "CLOSED: [2026-11-20 Fri 10:00]", "=kit:~/.local/state/org-work/p/2026-11-20-recent-done/out.txt=", "",
		"* PROG Ongoing", "Uses =~/.local/state/org-work/p/2026-10-02-open=.", "",
		"* DONE Art", "CLOSED: [2026-10-04 Sun 10:00]", "=~/.local/state/org-work/p/2026-10-03-art=", "",
		"* DONE Kept git", "CLOSED: [2026-10-07 Wed 10:00]", "=~/.local/state/org-work/p/2026-10-06-unsaved=", "",
		"* DONE Reviewed", "CLOSED: [2026-10-08 Thu 10:00]", ":PROPERTIES:", ":ID:       rl-1", ":END:", "",
	].join("\n"));
	// A task in an area file keeps its folder under the file's base name.
	mkdirSync(join(org, "areas"), { recursive: true });
	writeFileSync(join(org, "areas", "vehicles.org"), "* DONE Swap the tires\nCLOSED: [2026-10-10 Sat 10:00]\n=~/.local/state/org-work/vehicles/2026-10-09-tires/quote.pdf=\n");
	writeFileSync(join(org, "projects", "p", "archive", "2026.org"), "* DONE Long gone\n=~/.local/state/org-work/p/2026-10-05-archived=\n");
	const keep = join(tmp.dir, "provenance.txt");
	writeFileSync(keep, "made from org-work/p/2026-10-03-art/run-7\n");
	// A git copy with a commit no remote has.
	const repo = join(root, "p/2026-10-06-unsaved/repo");
	mkdirSync(repo);
	git(repo, "init", "-q");
	writeFileSync(join(repo, "a"), "a");
	git(repo, "add", "a");
	git(repo, "commit", "-q", "-m", "local only");
	const options = { root, org, afterDays: 14, keep: [keep], today: "2026-11-21" };
	const verdicts = Object.fromEntries((await survey(options)).map((f) => [f.dir.split("/").at(-1), f.verdict]));
	assert.deepEqual(verdicts, {
		"2026-10-01-old-done": "delete",
		"2026-11-20-recent-done": "recent",
		"2026-10-02-open": "open",
		"2026-10-03-art": "keep",
		"2026-10-04-nobody": "unlinked",
		"2026-10-05-archived": "delete",
		"2026-10-06-unsaved": "unsaved",
		"rl-1": "delete",
		"2026-10-09-tires": "delete",
	});
	// A read-only folder the user owns still goes.
	execFileSync("chmod", ["-w", join(root, "p/2026-10-01-old-done")]);
	const record = join(org, "cleanup.org");
	const result = await clean({ ...options, record, log: createLogger({ sink: () => {} }) });
	assert.deepEqual(result.deleted.map((f) => f.dir).sort(), ["p/2026-10-01-old-done", "p/2026-10-05-archived", "p/review-loop/rl-1", "vehicles/2026-10-09-tires"]);
	assert.equal(result.failed.length, 0);
	assert.ok(!existsSync(join(root, "p/2026-10-01-old-done")) && existsSync(join(root, "p/2026-10-06-unsaved/repo")));
	const text = readFileSync(record, "utf8");
	assert.match(text, /^\* 2026-11-21: 4 folders/m);
	assert.match(text, /=p\/2026-10-01-old-done= \(0\.0 GB\): DONE 2026-10-02 Old work/);
	assert.match(text, /Waiting for the user: 2 \(1 with unsaved git work, 1 named by no thread\)/);
});

test("june org-work takes its rules from flags, so each host's timer can pass them", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const root = join(tmp.dir, "org-work");
	const org = join(tmp.dir, "org");
	for (const d of ["p/2026-10-01-done", "p/2026-10-02-art"]) { mkdirSync(join(root, d), { recursive: true }); writeFileSync(join(root, d, "f"), "x"); }
	mkdirSync(join(org, "projects"), { recursive: true });
	writeFileSync(join(org, "projects", "p.org"), "* DONE Done\nCLOSED: [2026-10-02 Fri]\n=org-work/p/2026-10-01-done=\n\n* DONE Art\nCLOSED: [2026-10-02 Fri]\n=org-work/p/2026-10-02-art=\n");
	writeFileSync(join(tmp.dir, "prov"), "org-work/p/2026-10-02-art\n");
	// As bin/june runs it; the Nix sandbox has no /usr/bin/env for that script's first line.
	const cli = join(import.meta.dirname, "..", "src", "cli.ts");
	const june = (args: string[], options = {}) => execFileSync(process.execPath, ["--disable-warning=ExperimentalWarning", cli, ...args], options);
	const out = june(["org-work", "--root", root, "--org", org, "--keep", join(tmp.dir, "prov"), "--after-days", "14", "--json"]).toString();
	assert.deepEqual(JSON.parse(out).map((f: { dir: string; verdict: string }) => [f.dir, f.verdict]), [["p/2026-10-01-done", "delete"], ["p/2026-10-02-art", "keep"]]);
	const record = join(tmp.dir, "kit.org");
	june(["org-work", "--clean", "--root", root, "--org", org, "--keep", join(tmp.dir, "prov"), "--record", record]);
	assert.ok(!existsSync(join(root, "p/2026-10-01-done")) && existsSync(join(root, "p/2026-10-02-art")));
	assert.match(readFileSync(record, "utf8"), /=p\/2026-10-01-done=/);
	assert.throws(() => june(["org-work", "--after-days", "0"], { stdio: "pipe" }), /after-days/);
});

test("june prints all of a long answer into a pipe before it exits", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const root = join(tmp.dir, "org-work");
	const org = join(tmp.dir, "org");
	mkdirSync(join(org, "projects"), { recursive: true });
	for (let i = 0; i < 1200; i++) mkdirSync(join(root, "p", `2026-10-01-${String(i).padStart(4, "0")}-${"x".repeat(60)}`), { recursive: true });
	// The dispatcher reads `june agents pick --json` through a pipe, which held 8 KiB on kit, and exiting before
	// the rest drained cut the JSON there. A real pipe (execFileSync alone gives a socketpair) and a late reader show it.
	const cli = join(import.meta.dirname, "..", "src", "cli.ts");
	const script = '"$0" --disable-warning=ExperimentalWarning "$1" org-work --root "$2" --org "$3" --json | { sleep 0.5; cat; }';
	const out = execFileSync("/bin/sh", ["-c", script, process.execPath, cli, root, org]).toString();
	assert.ok(out.length > 128 * 1024, `only ${out.length} bytes`);
	assert.equal(JSON.parse(out).length, 1200);
});
