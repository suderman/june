import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { apply, context, destinations, doctor, sync } from "../src/harness/deploy.ts";
import { parseStrict, pyDumpsSorted } from "../src/harness/files.ts";
import { ownSkills, personalSkills, skillCommand, untar } from "../src/harness/skills.ts";
import { tempDir } from "./helpers.ts";

const write = (file: string, content: string | object) => {
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content, null, 2) + "\n");
};
const json = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.invalid" };
const git = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, ...args], { env: gitEnv, encoding: "utf8" }).trim();
const PROMPT = "---\ndescription: Review changes\n---\nReview $ARGUMENTS\n";
const skill = (dir: string, name: string) => write(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: A skill\n---\nBody\n`);

/** A home with a minimal ~/.agents for every harness, one local skill, and a shared prompt. */
async function fixture(t: { after: (fn: () => unknown) => void }) {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	const data = join(home, ".agents");
	const mcp = { mcpServers: { web: { type: "http", url: "https://example.invalid/mcp" }, absent: { type: "stdio", command: "no-such-command-here", optional: true } } };
	for (const [file, content] of Object.entries({
		"pi/AGENTS.md": "pi instructions\n",
		"pi/settings.json": { theme: "declared", packages: ["npm:a"] },
		"pi/mcp.json": mcp,
		"pi/keybindings.json": {},
		"pi/models.json": {},
		"pi/pi-fff.json": {},
		"pi/settings-extensions.json": {},
		"pi/extensions/a.ts": "export {};\n",
		"pi/prompts/pi-only.md": PROMPT,
		"pi/themes/t.json": { name: "t" },
		"opencode/AGENTS.md": "opencode instructions\n",
		"opencode/opencode.json": { theme: "declared" },
		"opencode/dcp.jsonc": "{}\n",
		"opencode/notification-ntfy.json": {},
		"opencode/tui.json": {},
		"opencode/agents/a.md": "agent\n",
		"opencode/themes/t.json": {},
		"hermes/config.yaml": "model:\n  default: declared\n",
		"hermes/SOUL.md": "soul\n",
		"claude/AGENTS.md": "claude instructions\n",
		"claude/settings.json": { permissions: { defaultMode: "auto" }, modelSettings: { m: { effort: "high" } } },
		"claude/mcp.json": { ...mcp, retiredMcpServers: ["Old"] },
		"claude/state.json": { hasCompletedOnboarding: true },
		"claude/commands/only-claude.md": "---\ndescription: Claude only\n---\nBody\n",
		"june/config.json": { user: { name: "Jon" } },
		"june/AGENTS.md": "june instructions\n",
		"agy/AGENTS.md": "agy instructions\n",
		"agy/settings.json": { toolPermission: "always-proceed" },
		"agy/mcp.json": mcp,
		"codex/AGENTS.md": "codex instructions\n",
		"codex/config.toml": 'model_reasoning_effort = "high"\n',
		"codex/mcp.json": mcp,
		"skills.json": { skills: [{ name: "local-one", local: ["~/src/missing/local-one", "~/src/owner/repo/skills/local-one"] }, { name: "absent-one", local: "~/src/none/absent-one" }] },
		"skills.lock": { skills: [] },
		".gitignore": "/skills/\n/.scratch/\n",
	}))
		write(join(data, file), content);
	for (const dir of ["pi/prompts", "opencode/commands", "claude/commands"]) mkdirSync(join(data, dir), { recursive: true });
	git(home, "init", "-q", data);
	git(data, "add", "-A");
	git(data, "commit", "-q", "-m", "declared");
	skill(join(home, "src/owner/repo/skills/local-one"), "local-one");
	git(home, "init", "-q", join(home, "src/owner/repo"));
	write(join(home, "profile/prompts/review.md"), PROMPT);
	skill(join(home, "profile/skills/mine"), "mine");
	// Built from nothing, so no harness variable or HOME of the person running the tests reaches apply.
	const env: NodeJS.ProcessEnv = {
		HOME: home,
		PATH: process.env.PATH,
		XDG_CONFIG_HOME: join(home, ".config"),
		...Object.fromEntries(Object.entries(gitEnv).filter(([k]) => k.startsWith("GIT_"))),
	};
	const lines: string[] = [];
	const c = context(env, (line) => lines.push(line));
	assert.ok(c.home === home && c.data.startsWith(home), "the fixture deploys only inside its own home");
	return { home, data, env, c, lines };
}

const snapshot = (root: string): Record<string, string> => {
	const out: Record<string, string> = {};
	const walk = (dir: string) => {
		for (const e of readdirSync(dir, { withFileTypes: true })) {
			const path = join(dir, e.name);
			if (path.includes("/.agents/.git")) continue;
			const st = lstatSync(path);
			out[path] = e.isSymbolicLink() ? `link ${readlinkSync(path)}` : e.isDirectory() ? "dir" : `${createHash("sha256").update(readFileSync(path)).digest("hex")} ${st.mode} ${st.mtimeMs}`;
			if (e.isDirectory()) walk(path);
		}
	};
	walk(root);
	return out;
};

test("apply deploys every harness over its own state, repeats without writing, and doctor agrees", async (t) => {
	const { home, c, lines } = await fixture(t);
	write(join(home, ".pi/agent/settings.json"), { runtimeOnly: true, subagents: { x: 1 }, packages: ["npm:old"] });
	write(join(home, ".claude.json"), { oauthAccount: { emailAddress: "a@example.invalid" }, mcpServers: { native: { type: "http" }, Old: {} } });
	write(join(home, ".claude/settings.json"), { model: "opus", modelSettings: { m: { effort: "low" } } });
	write(join(home, ".codex/config.toml"), 'model = "gpt"\n\n[mcp_servers.web]\ncommand = "mine"\n');
	write(join(home, ".gemini/config/mcp_config.json"), { mcpServers: { native: { command: "n" } } });
	write(join(home, ".hermes/config.yaml"), "native: true\nmodel:\n  keep: yes\n");
	apply(c);
	assert.deepEqual(lines.filter((l) => l.includes("applied to")).length, 7);

	const pi = json(join(home, ".pi/agent/settings.json"));
	assert.deepEqual(pi, { packages: ["npm:a"], runtimeOnly: true, theme: "declared" }, "Pi's own keys stay, subagents go, declared lists replace");
	assert.deepEqual(Object.keys(json(join(home, ".pi/agent/mcp.json")).mcpServers), ["web"], "an optional server stays off a host without its command");
	assert.equal(readFileSync(join(home, ".pi/agent/prompts/review.md"), "utf8"), PROMPT);

	const claude = json(join(home, ".claude.json"));
	assert.equal(claude.oauthAccount.emailAddress, "a@example.invalid");
	assert.deepEqual(Object.keys(claude.mcpServers).sort(), ["native", "web"], "declared in, retired out, native kept");
	assert.equal(claude.hasCompletedOnboarding, true);
	assert.equal(claude.projects[join(home, "src/owner/repo")].hasTrustDialogAccepted, true);
	const settings = json(join(home, ".claude/settings.json"));
	assert.deepEqual([settings.model, settings.permissions.defaultMode, settings.modelSettings.m.effort], ["opus", "auto", "low"], "effort is a default");
	assert.equal(readlinkSync(join(home, ".claude/skills/local-one")), join(home, ".agents/skills/local-one"));
	assert.equal(readlinkSync(join(home, ".claude/skills/mine")), join(home, "profile/skills/mine"));
	assert.ok(!lstatSync(join(home, ".claude/skills/absent-one"), { throwIfNoEntry: false }), "a local skill absent here is skipped, not an error");
	assert.match(readFileSync(join(home, ".claude/commands/review.md"), "utf8"), /disable-model-invocation: true/);

	const codex = readFileSync(join(home, ".codex/config.toml"), "utf8");
	assert.match(codex, /model = "gpt"/);
	assert.match(codex, /model_reasoning_effort = "high"/);
	assert.match(codex, /command = "mine"/, "a server Codex already has is its own");
	assert.equal(statSync(join(home, ".codex/config.toml")).mode & 0o777, 0o600);
	assert.equal(readlinkSync(join(home, ".codex/skills/agents-profile")), join(home, "profile/skills"));

	const agy = json(join(home, ".gemini/config/mcp_config.json"));
	assert.deepEqual(Object.keys(agy.mcpServers).sort(), ["native", "web"]);
	assert.deepEqual(json(join(home, ".gemini/config/skills.json")).entries.map((e: { path: string }) => e.path), [join(home, ".agents/skills"), join(home, "profile/skills")]);
	assert.match(readFileSync(join(home, ".hermes/config.yaml"), "utf8"), /native: true[\s\S]*keep: yes[\s\S]*default: declared/);
	assert.deepEqual(json(join(home, ".config/june/config.json")), { user: { name: "Jon" } });
	assert.equal(statSync(join(home, ".config/june/config.json")).mode & 0o777, 0o444, "June's deployed config is read-only");

	const before = snapshot(home);
	apply(c);
	assert.deepEqual(snapshot(home), before, "a second apply writes nothing");
	lines.length = 0;
	assert.equal(doctor(c), false, lines.filter((l) => l.startsWith("FAIL")).join("\n"));
	assert.deepEqual(snapshot(home), before, "doctor writes nothing");
});

test("a preflight failure in any harness leaves every home and the skills tree untouched", async (t) => {
	const { home, c } = await fixture(t);
	apply(c);
	for (const [file, content, error] of [
		[".claude/settings.json", "[]", /must be a JSON object/],
		[".claude.json", '{"projects":[]}', /projects object/],
		[".codex/config.toml", "broken = [\n", /invalid or unsupported TOML/],
		[".gemini/antigravity-cli/settings.json", '{"a":1,"a":2}', /duplicate JSON key/],
		[".hermes/config.yaml", "- a\n", /must be one YAML map/],
		["profile/prompts/bad.md", "---\ndescription: x\nother: y\n---\n", /single plain description/],
		["profile/skills/local-one/SKILL.md", "---\nname: local-one\ndescription: d\n---\n", /community\/personal skill name collision/],
	] as const) {
		const path = join(home, file);
		const old = lstatSync(path, { throwIfNoEntry: false }) ? readFileSync(path) : undefined;
		write(path, content);
		const before = snapshot(home);
		assert.throws(() => apply(c), error, file);
		assert.deepEqual(snapshot(home), before, file);
		if (old) writeFileSync(path, old);
		else execFileSync("rm", ["-rf", file.startsWith("profile/skills/") ? dirname(path) : path]);
	}
});

test("managed entries changed outside apply are refused, and only unchanged ones are removed", async (t) => {
	const { home, data, c } = await fixture(t);
	apply(c);
	writeFileSync(join(home, ".claude/commands/review.md"), "edited\n");
	assert.throws(() => apply(c), /managed entry changed locally/);
	writeFileSync(join(home, ".claude/commands/review.md"), readFileSync(join(home, "profile/prompts/review.md"), "utf8").replace("\n---\n", "\ndisable-model-invocation: true\n---\n"));
	const agy = json(join(home, ".gemini/config/mcp_config.json"));
	agy.mcpServers.web.disabled = true;
	write(join(home, ".gemini/config/mcp_config.json"), agy);
	apply(c);
	assert.equal(json(join(home, ".gemini/config/mcp_config.json")).mcpServers.web.disabled, true, "agy's enable/disable flag is the user's");
	agy.mcpServers.web.url = "https://changed.invalid";
	write(join(home, ".gemini/config/mcp_config.json"), agy);
	assert.throws(() => apply(c), /agy managed MCP server changed locally: web/);
	agy.mcpServers.web.url = "https://example.invalid/mcp";
	write(join(home, ".gemini/config/mcp_config.json"), agy);
	write(join(data, "claude/mcp.json"), { mcpServers: {} });
	write(join(data, "agy/mcp.json"), { mcpServers: {} });
	apply(c);
	assert.deepEqual(Object.keys(json(join(home, ".claude.json")).mcpServers), [], "an undeclared managed server goes");
	assert.deepEqual(Object.keys(json(join(home, ".gemini/config/mcp_config.json")).mcpServers), [], "and in agy");
});

test("Pi apply refreshes configured account settings without replacing private state", async (t) => {
	const { home, data, env, c } = await fixture(t);
	const root = join(home, ".local/state/june/accounts");
	const file = (n: number) => join(root, "pi" + n, "settings.json");
	env.AGENTS_HARNESSES = "pi";
	env.PI_CODING_AGENT_DIR = dirname(file(1));
	write(join(data, "june/config.json"), { accounts: { pi: 3 } });
	write(join(data, "pi/settings.json"), { defaultModel: "new", enabledModels: ["other/new:high"] });
	write(file(1), { defaultModel: "old", runtimeOnly: true });
	write(file(2), { defaultModel: "old" });
	write(file(4), { retired: true });
	apply(c);
	for (const n of [1, 2]) {
		assert.equal(json(file(n)).defaultModel, "new");
		assert.deepEqual(json(file(n)).enabledModels, ["openai-codex/new:high"]);
		assert.equal(statSync(file(n)).mode & 0o777, 0o600);
	}
	assert.equal(json(file(1)).runtimeOnly, true);
	assert.deepEqual(json(file(4)), { retired: true });
	assert.deepEqual(readdirSync(root).sort(), ["pi1", "pi2", "pi4"]);
	write(file(1), { defaultModel: "local" });
	assert.equal(doctor(c), true, "doctor reports account drift");
	write(file(2), "{");
	assert.throws(() => apply(c), /invalid JSON.*pi2/);
	assert.equal(json(file(1)).defaultModel, "local", "preflight checks all accounts before writing");
	env.PI_CODING_AGENT_DIR = join(home, "custom");
	apply(c);
	assert.equal(json(file(1)).defaultModel, "local");
});

test("a harness variable pointing into June's account folders deploys to the home they link to", async (t) => {
	const { home, c } = await fixture(t);
	const accounts = join(home, ".local/state/june/accounts");
	const inside = (name: string) => join(accounts, name);
	const d = destinations({ ...c, env: { ...c.env, CLAUDE_CONFIG_DIR: inside("claude1"), CODEX_HOME: inside("codex2"), PI_CODING_AGENT_DIR: inside("pi3"), XDG_CONFIG_HOME: inside("x1"), OPENCODE_CONFIG_DIR: inside("o1"), HERMES_HOME: inside("h1"), JUNE_CONFIG_DIR: inside("j1") } });
	assert.deepEqual(Object.values(d), [join(home, ".pi/agent"), join(home, ".config/opencode"), join(home, ".hermes"), join(home, ".claude"), join(home, ".config/june"), join(home, ".gemini/antigravity-cli"), join(home, ".codex")], "no variable reaches an account folder");
	const custom = destinations({ ...c, env: { ...c.env, CLAUDE_CONFIG_DIR: join(home, "elsewhere") } });
	assert.equal(custom.claude, join(home, "elsewhere"), "any other directory is still honoured");
});

test("community skills are fetched at their locked revision, added and removed without moving others", async (t) => {
	const { home, data, c } = await fixture(t);
	const upstream = join(home, "upstream");
	skill(join(upstream, "skills/one"), "one");
	write(join(upstream, "skills/one/run"), "#!/bin/sh\n");
	execFileSync("chmod", ["+x", join(upstream, "skills/one/run")]);
	skill(join(upstream, "skills/two"), "two");
	git(home, "init", "-q", "-b", "main", upstream);
	git(upstream, "add", "-A");
	git(upstream, "commit", "-q", "-m", "x");
	const first = git(upstream, "rev-parse", "HEAD");
	skillCommand(["add", "one", upstream, "--path", "skills/one", "--ref", "main"], data, home);
	assert.equal(json(join(data, "skills.lock")).skills[0].revision, first);
	assert.equal(statSync(join(data, "skills/one/run")).mode & 0o777, 0o755);
	write(join(upstream, "skills/two/SKILL.md"), "---\nname: two\ndescription: Changed\n---\n");
	git(upstream, "commit", "-qam", "y");
	skillCommand(["add", "two", upstream, "--path", "skills/two", "--ref", "main"], data, home);
	const lock = json(join(data, "skills.lock")).skills;
	assert.deepEqual(lock.map((e: { name: string; revision: string }) => [e.name, e.revision === first]), [["one", true], ["two", false]], "adding one never advances another");
	assert.deepEqual(Object.keys(json(join(data, "skills.json")).skills[0]), ["name", "local"], "the manifest keeps its entries as written");
	skillCommand(["remove", "one"], data, home);
	assert.ok(!lstatSync(join(data, "skills/one"), { throwIfNoEntry: false }));
	assert.equal(readlinkSync(join(data, "skills/local-one")), join(home, "src/owner/repo/skills/local-one"), "a local skill links its first present path");
	git(data, "add", "-A");
	git(data, "commit", "-qm", "skills");
	apply(c);
	write(join(data, "skills/two/SKILL.md"), "---\nname: two\ndescription: Edited by hand\n---\n");
	assert.equal(doctor({ ...c, log: () => {} }), true, "doctor reports the drift without fixing it");
	apply(c);
	assert.match(readFileSync(join(data, "skills/two/SKILL.md"), "utf8"), /Changed/, "apply rebuilds a drifted tree from the lock");
	write(join(data, "skills.lock"), { skills: [] });
	assert.throws(() => apply(c), /skills.lock does not match skills.json/);
});

test("June's own skills follow the source june runs from, and doctor agrees through a rollback to the package", async (t) => {
	const { home, data, c, lines } = await fixture(t);
	const manifest = json(join(data, "skills.json"));
	manifest.skills.push({ name: "org-triage", local: ["~/src/suderman/june/skills/org-triage", "~/.config/june/skills/org-triage"] });
	write(join(data, "skills.json"), manifest);
	git(data, "commit", "-qam", "june skill");
	const checkout = join(home, "src/suderman/june/skills");
	const packaged = join(home, ".config/june/skills");
	const worktree = join(home, "worktree/skills");
	for (const dir of [checkout, packaged, worktree]) skill(join(dir, "org-triage"), "org-triage");
	const link = () => readlinkSync(join(data, "skills/org-triage"));
	const failures = (own: string) => {
		lines.length = 0;
		doctor({ ...c, own });
		return lines.filter((l) => l.startsWith("FAIL"));
	};

	apply({ ...c, own: checkout });
	assert.equal(link(), join(checkout, "org-triage"), "from the checkout, its own skill");
	assert.deepEqual(failures(checkout), []);
	assert.match(failures(packaged).join("\n"), /community tree: org-triage: link does not point at .*\.config\/june\/skills\/org-triage/, "doctor from the package sees the checkout's link");

	apply({ ...c, own: packaged });
	assert.equal(link(), join(packaged, "org-triage"), "rolled back to none, the packaged copy");
	assert.deepEqual(failures(packaged), [], "doctor passes while rolled back");
	assert.equal(readlinkSync(join(data, "skills/local-one")), join(home, "src/owner/repo/skills/local-one"), "other local skills keep their first present path");

	apply({ ...c, own: worktree });
	assert.equal(link(), join(worktree, "org-triage"), "a switch naming another checkout links that checkout's skill");
	assert.deepEqual(failures(worktree), []);

	apply({ ...c, own: join(home, "empty") });
	assert.equal(link(), join(checkout, "org-triage"), "a source without the skill falls back to the first present path");

	assert.equal(ownSkills(home), join(dirname(import.meta.dirname), "skills"), "a june run from a checkout uses its skills/");
	assert.equal(ownSkills(home, "/nix/store/abc-june/lib/june"), packaged, "the packaged june uses the packaged copy");
});

test("sync fast-forwards ~/.agents and refuses a dirty or diverged checkout", async (t) => {
	const { home, data, c } = await fixture(t);
	const origin = join(home, "origin.git");
	execFileSync("git", ["clone", "-q", "--bare", data, origin], { env: gitEnv });
	git(data, "remote", "add", "origin", origin);
	git(data, "fetch", "-q", "origin");
	git(data, "branch", "-q", "--set-upstream-to=origin/master");
	const other = join(home, "other");
	execFileSync("git", ["clone", "-q", origin, other], { env: gitEnv });
	write(join(other, "june/AGENTS.md"), "newer\n");
	git(other, "commit", "-qam", "newer");
	git(other, "push", "-q");
	write(join(data, "stray"), "x");
	assert.throws(() => sync(c), /dirty working tree/);
	execFileSync("rm", [join(data, "stray")]);
	git(data, "fetch", "-q");
	sync(c);
	assert.equal(readFileSync(join(home, ".config/june/AGENTS.md"), "utf8"), "newer\n");
	write(join(data, "local"), "x");
	git(data, "add", "local");
	git(data, "commit", "-qm", "ahead");
	write(join(other, "june/AGENTS.md"), "newest\n");
	git(other, "commit", "-qam", "newest");
	git(other, "push", "-q");
	git(data, "fetch", "-q");
	assert.throws(() => sync(c), /merge-base/);
});

test("JSON helpers match Python's digests and refuse duplicate keys; untar reads git archives", async (t) => {
	assert.equal(pyDumpsSorted({ b: [1, "é", null, true], a: { z: 1, y: "x" } }), '{"a": {"y": "x", "z": 1}, "b": [1, "\\u00e9", null, true]}');
	assert.throws(() => parseStrict('{"a":{"k":1,"k":2}}', "f"), /duplicate JSON key in f: k/);
	assert.doesNotThrow(() => parseStrict('{"a":[{"k":1},{"k":2}],"s":"},{\\"k\\":"}', "f"));
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const repo = join(tmp.dir, "r");
	write(join(repo, "a/".repeat(60) + "deep.txt"), "deep\n");
	symlinkSync("deep.txt", join(repo, "a/link"));
	git(tmp.dir, "init", "-q", repo);
	git(repo, "add", "-A");
	git(repo, "commit", "-qm", "x");
	const members = untar(execFileSync("git", ["-C", repo, "archive", "--format=tar", "HEAD"]));
	assert.ok(members.some((m) => m.name.endsWith("deep.txt") && m.name.length > 100 && m.data.toString() === "deep\n"), "a long path survives");
	assert.equal(members.find((m) => m.name === "a/link")?.type, "other");
});

test("personal skills this user cannot read, or broken links, are skipped with a warning; a malformed one still stops", async (t) => {
	const tmp = await tempDir();
	t.after(async () => {
		chmodSync(join(tmp.dir, "locked"), 0o700);
		await tmp.cleanup();
	});
	const home = join(tmp.dir, "home");
	const skills = join(home, "profile/skills");
	mkdirSync(join(skills, "good"), { recursive: true });
	writeFileSync(join(skills, "good/SKILL.md"), "---\nname: good\ndescription: d\n---\n");
	// A link into a home this user cannot enter, as on bot, and a link whose target is gone.
	mkdirSync(join(tmp.dir, "locked/hidden"), { recursive: true });
	writeFileSync(join(tmp.dir, "locked/hidden/SKILL.md"), "---\nname: hidden\ndescription: d\n---\n");
	chmodSync(join(tmp.dir, "locked"), 0o000);
	symlinkSync(join(tmp.dir, "locked/hidden"), join(skills, "hidden"));
	symlinkSync(join(tmp.dir, "gone"), join(skills, "gone"));
	const warnings: string[] = [];
	assert.deepEqual(Object.keys(personalSkills(home, (line) => warnings.push(line))), ["good"]);
	assert.equal(warnings.length, 2);
	assert.match(warnings.join("\n"), /skipping unreadable personal skill .*gone/);
	assert.match(warnings.join("\n"), /skipping unreadable personal skill .*hidden: EACCES/);
	// A readable folder without SKILL.md is a mistake to fix, not something to skip.
	mkdirSync(join(skills, "empty"));
	assert.throws(() => personalSkills(home, () => {}), /missing requested skill path or SKILL.md/);
});
