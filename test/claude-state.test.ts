import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { accountsConfig, apply, places, slots, trust } from "../src/accounts.ts";
import { claudeState, declaredMcp, pretrustRoots, RECORD, serverDigest } from "../src/claude-state.ts";
import { tempDir } from "./helpers.ts";

const git = (dir: string, ...args: string[]) =>
	execFileSync("git", ["-C", dir, ...args], { env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });

test("pre-trusted folders are /tmp, home, ~/src, ~/org and each checkout under them, a worktree through its main one", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = realpathSync(tmp.dir);
	const repo = join(home, "src/owner/repo");
	mkdirSync(join(repo, "nested"), { recursive: true });
	git(repo, "init", "-q", "-b", "main");
	git(repo, "-c", "user.name=T", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "x");
	git(join(repo, "nested"), "init", "-q", "-b", "main");
	mkdirSync(join(home, "org"));
	git(repo, "worktree", "add", "-q", "-b", "other", join(home, "org/worktree"));
	const outside = join(home, "elsewhere");
	mkdirSync(outside);
	git(outside, "init", "-q", "-b", "main");
	symlinkSync(outside, join(home, "src/linked"));
	assert.deepEqual(
		pretrustRoots(home),
		[realpathSync("/tmp"), home, join(home, "org"), join(home, "src"), repo, join(repo, "nested")].sort(),
		"the worktree is trusted through its main checkout, and a linked folder is not followed",
	);
});

test("an optional MCP server is declared only where its command is, without the flag; retired names stay out", async (t) => {
	const dir = await tempDir();
	t.after(dir.cleanup);
	const tmp = join(dir.dir, "mcp.json");
	writeFileSync(tmp, JSON.stringify({ retiredMcpServers: ["Old"], mcpServers: { web: { type: "http", url: "https://x.invalid" }, local: { type: "stdio", command: "tool", optional: true } } }));
	assert.deepEqual(declaredMcp(tmp, () => true), { servers: { web: { type: "http", url: "https://x.invalid" }, local: { type: "stdio", command: "tool" } }, retired: ["Old"] });
	assert.deepEqual(Object.keys(declaredMcp(tmp, () => false).servers), ["web"]);
	writeFileSync(tmp, JSON.stringify({ retiredMcpServers: ["web"], mcpServers: { web: { type: "http" } } }));
	assert.throws(() => declaredMcp(tmp), /must not name a declared server/);
	writeFileSync(tmp, JSON.stringify({ mcpServers: { web: { type: "http", optional: true } } }));
	assert.throws(() => declaredMcp(tmp), /optional must be a boolean on a stdio server/);
});

test("a Claude account folder gets the declared trust, MCP servers and first-run answers, once, keeping its own", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	const p = places(home);
	mkdirSync(join(home, ".claude"), { recursive: true });
	mkdirSync(join(home, ".agents/claude"), { recursive: true });
	writeFileSync(join(home, ".agents/claude/state.json"), JSON.stringify({ hasCompletedOnboarding: true, hasSeenAutoDefaultNotice: true }));
	writeFileSync(join(home, ".agents/claude/mcp.json"), JSON.stringify({
		retiredMcpServers: ["Old"],
		mcpServers: { web: { type: "http", url: "https://x.invalid" }, absent: { type: "stdio", command: "no-such-command-here", optional: true } },
	}));
	// What ~/.agents recorded for ~/.claude, which each account folder links, before June kept her own record.
	writeFileSync(join(home, ".claude/.agents-managed.json"), JSON.stringify({ skills: {}, commands: {}, mcpServers: { web: "old", gone: "old" } }));
	const config = accountsConfig({ claude: 1 });
	apply(config, p);
	const [slot] = slots(config, p);
	const file = join(slot!.dir!, ".claude.json");
	writeFileSync(file, JSON.stringify({
		oauthAccount: { emailAddress: "a@x" },
		hasSeenAutoDefaultNotice: false,
		mcpServers: { web: { type: "http", url: "https://before.invalid" }, gone: { type: "http" }, Old: { type: "stdio" }, mine: { type: "http" } },
		projects: { "/r": { allowedTools: ["Read"] } },
	}));
	const before = readFileSync(file, "utf8");
	assert.deepEqual(claudeState(slot!, p, ["/r", "/s"], false), ["first-run answers", "MCP servers", "trust for 2 folders"]);
	assert.equal(readFileSync(file, "utf8"), before, "a check writes nothing");
	assert.deepEqual(claudeState(slot!, p, ["/r", "/s"], true), ["first-run answers", "MCP servers", "trust for 2 folders"]);
	const state = JSON.parse(readFileSync(file, "utf8"));
	assert.equal(state.oauthAccount.emailAddress, "a@x");
	assert.equal(state.hasCompletedOnboarding, true);
	assert.equal(state.hasSeenAutoDefaultNotice, false, "the login's own answer wins over the default");
	assert.deepEqual(state.mcpServers, { web: { type: "http", url: "https://x.invalid" }, mine: { type: "http" } });
	assert.deepEqual(state.projects, { "/r": { allowedTools: ["Read"], hasTrustDialogAccepted: true }, "/s": { hasTrustDialogAccepted: true } });
	assert.equal(statSync(file).mode & 0o777, 0o600);
	assert.deepEqual(JSON.parse(readFileSync(join(slot!.dir!, RECORD), "utf8")), { mcpServers: { web: serverDigest({ type: "http", url: "https://x.invalid" }) } });
	assert.deepEqual(claudeState(slot!, p, ["/r", "/s"], true), [], "nothing left to do");

	state.mcpServers.web.url = "https://changed.invalid";
	writeFileSync(file, JSON.stringify(state));
	assert.throws(() => claudeState(slot!, p, [], true), /web was changed in Claude/);
	state.mcpServers.web.url = "https://x.invalid";
	writeFileSync(file, JSON.stringify(state));
	writeFileSync(join(home, ".agents/claude/mcp.json"), JSON.stringify({ mcpServers: { web: { type: "http", url: "https://x.invalid" }, mine: { type: "http" } } }));
	assert.throws(() => claudeState(slot!, p, [], true), /mine is the login's own/);
	writeFileSync(join(home, ".agents/claude/mcp.json"), JSON.stringify({ mcpServers: {} }));
	assert.deepEqual(claudeState(slot!, p, [], true), ["MCP servers"], "an undeclared managed server goes");
	assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).mcpServers, { mine: { type: "http" } });
});

test("trust reports what it would add without writing when asked", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const p = places(tmp.dir);
	mkdirSync(join(tmp.dir, ".pi/agent"), { recursive: true });
	const config = accountsConfig({ pi: 1 });
	apply(config, p);
	const [pi1] = slots(config, p);
	assert.deepEqual(trust(pi1!, ["/r"], p, false), ["/r"]);
	assert.deepEqual(trust(pi1!, ["/r"], p, false), ["/r"], "still missing");
	assert.deepEqual(trust(pi1!, ["/r"], p), ["/r"]);
	assert.deepEqual(trust(pi1!, ["/r"], p, false), []);
});
