import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { juneLogin, soonestBack, AccountCredentials, accountsConfig, BACKOFF_S, due, keepGood, sharedQuotas, savedQuotas, sinceReset, anthropicWindows, apply, withAuthLock, autoWrapper, budget, codexWindows, googleWindows, inUse, loginCommand, openaiWindows, parseAccountsOrg, places, projectRoots, quotas, rank, readQuota, refresh, resolveGroup, slots, status, trust } from "../src/accounts.ts";
import { AssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { failOver, retryAt } from "../src/models.ts";
import { tempDir } from "./helpers.ts";

// The system tools the wrappers use (readlink, mkdir, touch): wherever they are here, which in the Nix build's sandbox
// is none of the usual places, then those places. June's real wrappers on PATH stay out, so no test runs a real harness.
const SYSTEM_PATH = [dirname(execFileSync("sh", ["-c", "command -v readlink"]).toString().trim()), "/run/current-system/sw/bin", "/usr/bin", "/bin"].join(":");
import type { Run } from "../src/tools/herdr.ts";

const jwt = (payload: object) => `x.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.y`;

test("accounts config takes harness counts and refuses unknown harnesses; every harness can have numbered accounts", () => {
	assert.deepEqual(accountsConfig({ claude: 2, codex: 4 }), { harnesses: { claude: 2, codex: 4 }, commands: {} });
	assert.deepEqual(accountsConfig(undefined).harnesses, {});
	assert.throws(() => accountsConfig({ gemini: 1 }), /unknown harness/);
	assert.throws(() => accountsConfig({ constructor: 1 }), /unknown harness/);
	assert.throws(() => accountsConfig({ commands: { toString: "unknown" } }), /unknown harness/);
	assert.throws(() => accountsConfig({ codex: 0 }), /count from 1 to 9/);
	assert.deepEqual(accountsConfig({ agy: 2 }).harnesses, { agy: 2 }, "every harness can have numbered accounts");
	assert.throws(() => accountsConfig({ commands: { codex: "codex --x" } }), /command name/);
});

test("ACCOUNTS.org maps numbers to labels and each provider's address", () => {
	const people = parseAccountsOrg(
		[
			"#+TITLE: Accounts",
			"",
			"| Number | Label    | OpenAI           | Anthropic | Google        |",
			"|--------+----------+------------------+-----------+---------------|",
			"|      1 | personal | A@example.com    | a@example.com | g@example.com |",
			"|      2 | work     | b@example.com    |           |               |",
		].join("\n"),
	);
	assert.equal(people.labels.get(2), "work");
	assert.equal(people.emails.get("openai")?.get(1), "a@example.com");
	assert.equal(people.emails.get("anthropic")?.get(2), undefined);
	assert.equal(people.emails.get("google")?.get(1), "g@example.com");
});

test("apply makes account folders that keep their own login and share the rest, with wrappers on PATH", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	const p = places(home);
	mkdirSync(join(home, ".claude/projects"), { recursive: true });
	writeFileSync(join(home, ".claude/settings.json"), "{}");
	writeFileSync(join(home, ".claude/.credentials.json"), "{}");
	mkdirSync(join(home, ".pi/agent"), { recursive: true });
	writeFileSync(join(home, ".pi/agent/settings.json"), JSON.stringify({ defaultProvider: "cliproxyapi", theme: "x", enabledModels: ["cliproxyapi/gpt-6.2-sol:high"] }));
	writeFileSync(join(home, ".pi/agent/auth.json"), "{}");
	mkdirSync(join(home, ".gemini/antigravity-cli/conversations"), { recursive: true });
	const config = accountsConfig({ claude: 2, pi: 1, agy: 1 });
	const first = apply(config, p, () => undefined);
	assert.deepEqual(first.problems, []);
	assert.deepEqual(first.wrappers.sort(), ["agy", "agy1", "claude", "claude1", "claude2", "pi", "pi1"]);
	assert.equal(readlinkSync(join(p.links, "claude")), join(p.bin, "claude"));
	const claude2 = join(p.root, "claude2");
	assert.equal(readlinkSync(join(claude2, "projects")), join(home, ".claude/projects"));
	assert.equal(existsSync(join(claude2, ".credentials.json")), false, "a login is never shared");
	assert.equal(lstatSync(claude2).mode & 0o777, 0o700);
	assert.deepEqual(JSON.parse(readFileSync(join(p.root, "pi1/settings.json"), "utf8")), { defaultProvider: "openai-codex", theme: "x", enabledModels: ["openai-codex/gpt-6.2-sol:high"] });
	assert.equal(existsSync(join(p.root, "pi1/auth.json")), false);
	assert.equal(readlinkSync(join(p.root, "agy1/conversations")), join(home, ".gemini/antigravity-cli/conversations"), "agy accounts share conversations");
	assert.equal(readlinkSync(join(p.links, "claude2")), join(p.bin, "claude2"));
	// Repeat applies change nothing; a real file where a link belongs is reported, not replaced.
	assert.deepEqual(apply(config, p), { folders: [], links: 0, wrappers: [], removed: [], adopted: [], problems: [] });
	writeFileSync(join(home, ".claude/history.jsonl"), "");
	writeFileSync(join(claude2, "history.jsonl"), "mine");
	const again = apply(config, p);
	assert.match(again.problems.join("\n"), /claude2: history\.jsonl is the folder's own copy/);
	assert.equal(readFileSync(join(claude2, "history.jsonl"), "utf8"), "mine");
	// The problem carries a command that sets the copy aside, a SQLite database with its -wal and -shm; the next apply links it.
	writeFileSync(join(home, ".claude/state.sqlite"), "");
	for (const f of ["state.sqlite", "state.sqlite-wal", "state.sqlite-shm"]) writeFileSync(join(claude2, f), f);
	for (const problem of apply(config, p).problems) execFileSync("sh", ["-c", problem.slice(problem.indexOf(": cd ") + 2)]);
	const day = new Date();
	const aside = `.aside-${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
	for (const f of ["history.jsonl", "state.sqlite", "state.sqlite-wal", "state.sqlite-shm"]) assert.equal(existsSync(join(claude2, f + aside)), true, `${f} set aside`);
	assert.deepEqual(apply(config, p).problems, []);
	assert.equal(readlinkSync(join(claude2, "state.sqlite")), join(home, ".claude/state.sqlite"));
	assert.equal(readlinkSync(join(claude2, "history.jsonl")), join(home, ".claude/history.jsonl"));
	// Dropping an account removes its wrapper and link but keeps its folder and login.
	const fewer = apply(accountsConfig({ claude: 1, pi: 1, agy: 1 }), p, () => undefined);
	assert.deepEqual(fewer.removed, ["claude2"]);
	assert.equal(existsSync(join(p.links, "claude2")), false);
	assert.equal(existsSync(claude2), true);
});

test("accounts share a harness's sessions from the start, and one that kept its own is told how to join them", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	const p = places(home);
	for (const base of [".claude", ".codex", ".pi/agent", ".gemini/antigravity-cli"]) mkdirSync(join(home, base), { recursive: true });
	// codex2 ran before there was a shared store.
	const own = join(p.root, "codex2/sessions/2026/12/15");
	mkdirSync(own, { recursive: true });
	writeFileSync(join(own, "rollout-a.jsonl"), "a");
	writeFileSync(join(own, "rollout-b.jsonl"), "theirs");
	mkdirSync(join(home, ".codex/sessions/2026/12/15"), { recursive: true });
	writeFileSync(join(home, ".codex/sessions/2026/12/15/rollout-b.jsonl"), "shared");
	const config = accountsConfig({ claude: 1, codex: 2, pi: 1, agy: 1 });
	const first = apply(config, p, () => undefined);
	for (const [link, store] of [["claude1/projects", ".claude/projects"], ["claude1/sessions", ".claude/sessions"], ["codex1/sessions", ".codex/sessions"], ["codex2/thread-writer-locks", ".codex/thread-writer-locks"], ["pi1/sessions", ".pi/agent/sessions"], ["agy1/conversations", ".gemini/antigravity-cli/conversations"]] as const)
		assert.equal(readlinkSync(join(p.root, link)), join(home, store), `${link} is shared before anything has run`);
	assert.equal(first.problems.length, 1);
	assert.match(first.problems[0]!, /^codex2: sessions holds this account's own sessions/);
	execFileSync("sh", ["-c", first.problems[0]!.slice(first.problems[0]!.indexOf(": cp -a") + 2)]);
	assert.deepEqual(apply(config, p, () => undefined).problems, []);
	assert.equal(readlinkSync(join(p.root, "codex2/sessions")), join(home, ".codex/sessions"));
	assert.equal(readFileSync(join(home, ".codex/sessions/2026/12/15/rollout-a.jsonl"), "utf8"), "a");
	assert.equal(readFileSync(join(home, ".codex/sessions/2026/12/15/rollout-b.jsonl"), "utf8"), "shared", "joining replaces nothing");
});

test("a wrapper runs the real command with its account folder, skipping June's own wrappers", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	const p = places(home);
	mkdirSync(join(home, ".codex"), { recursive: true });
	const realBin = join(home, "real");
	mkdirSync(realBin);
	writeFileSync(join(realBin, "codex"), '#!/bin/sh\necho "$CODEX_HOME $JUNE_ACCOUNT $*"\n');
	chmodSync(join(realBin, "codex"), 0o755);
	apply(accountsConfig({ codex: 2 }), p);
	// A June wrapper named like the real command earlier on PATH must not be run again.
	mkdirSync(join(home, "first"));
	execFileSync("ln", ["-s", join(p.bin, "codex2"), join(home, "first", "codex")]);
	const out = execFileSync(join(p.links, "codex2"), ["exec", "hi"], { env: { HOME: home, PATH: `${join(home, "first")}:${realBin}:${SYSTEM_PATH}` } }).toString();
	assert.equal(out.trim(), `${join(p.root, "codex2")} codex2 --no-daemon exec hi`);
});

test("usage payloads become quota windows", () => {
	assert.deepEqual(
		openaiWindows({
			plan_type: "plus",
			rate_limit: { primary_window: { used_percent: 25, limit_window_seconds: 18000, reset_at: 1800000000 }, secondary_window: { used_percent: 90, limit_window_seconds: 604800 } },
		}),
		{ plan: "plus", windows: [{ name: "5 hour", remaining: 75, resetAt: 1800000000, seconds: 18000 }, { name: "Weekly", remaining: 10, seconds: 604800 }] },
	);
	assert.deepEqual(
		anthropicWindows({
			five_hour: { utilization: 7, resets_at: "2026-11-23T04:30:00Z" },
			seven_day: null,
			seven_day_sonnet: { utilization: 40, resets_at: "2026-11-30T00:00:00Z" },
			seven_day_fable: { utilization: 25 },
			seven_day_oauth_apps: null,
			extra_usage: { is_enabled: false, utilization: 0 },
		}).windows,
		[
			{ name: "5 hour", remaining: 93, resetAt: Date.parse("2026-11-23T04:30:00Z") / 1000, seconds: 18000 },
			{ name: "Sonnet weekly", remaining: 60, resetAt: Date.parse("2026-11-30T00:00:00Z") / 1000, seconds: 604800, group: "Sonnet" },
			{ name: "Fable weekly", remaining: 75, seconds: 604800, group: "Fable" },
		],
	);
	assert.deepEqual(
		anthropicWindows({
			limits: [
				{ kind: "session", group: "session", percent: 12, resets_at: "2026-11-23T04:30:00Z", scope: null },
				{ kind: "weekly_all", group: "weekly", percent: 5, resets_at: "2026-11-30T00:00:00Z", scope: null },
			],
		}).windows,
		[
			{ name: "5 hour", remaining: 88, resetAt: Date.parse("2026-11-23T04:30:00Z") / 1000, seconds: 18000 },
			{ name: "Weekly", remaining: 95, resetAt: Date.parse("2026-11-30T00:00:00Z") / 1000, seconds: 604800 },
		],
	);
	assert.deepEqual(
		googleWindows({
			groups: [
				{
					displayName: "Gemini models",
					description: "Models within this group: Gemini 4 Neon, Gemini 4 Argon",
					buckets: [{ remainingFraction: 0.4, window: "weekly" }, { remainingFraction: "80%", displayName: "Flash" }],
				},
			],
		}),
		{
			windows: [
				{ name: "Weekly", remaining: 40, seconds: 604800, group: "Gemini models" },
				{ name: "Flash", remaining: 80, group: "Gemini models" },
			],
			groups: [{ name: "Gemini models", models: ["Gemini 4 Neon", "Gemini 4 Argon"] }],
		},
	);
});

test("quota reads each provider account once, through a live login that is the right person", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	const p = places(home);
	mkdirSync(join(home, ".codex"), { recursive: true });
	mkdirSync(join(home, ".pi/agent"), { recursive: true });
	mkdirSync(join(home, ".claude"), { recursive: true });
	const config = accountsConfig({ codex: 2, pi: 2, claude: 1 });
	apply(config, p);
	const now = Date.parse("2026-11-22T20:00:00Z");
	const later = Math.floor(now / 1000) + 3600;
	// codex1 is expired, pi1 is live: account 1 is read through pi1. codex2 is someone else: account 2 has no usable login.
	writeFileSync(join(p.root, "codex1/auth.json"), JSON.stringify({ tokens: { access_token: jwt({ exp: later - 7200 }), id_token: jwt({ email: "a@x" }) } }));
	writeFileSync(join(p.root, "pi1/auth.json"), JSON.stringify({ "openai-codex": { access: jwt({ "https://api.openai.com/profile": { email: "a@x" }, "https://api.openai.com/auth": { chatgpt_account_id: "acct-1" } }), expires: now + 3_600_000 } }));
	writeFileSync(join(p.root, "codex2/auth.json"), JSON.stringify({ tokens: { access_token: jwt({ exp: later }), id_token: jwt({ email: "stranger@x" }) } }));
	writeFileSync(join(p.root, "claude1/.credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "tok", expiresAt: now + 3_600_000 } }));
	writeFileSync(join(p.root, "claude1/.claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "A@X" } }));
	const people = parseAccountsOrg("| Number | Label | OpenAI | Anthropic |\n| 1 | personal | a@x | a@x |\n| 2 | work | b@x | |\n");
	const calls: { url: string; headers: Record<string, string> }[] = [];
	const fetcher = async (url: string, init: { headers: Record<string, string> }) => {
		calls.push({ url, headers: init.headers });
		const body = url.includes("chatgpt") ? { rate_limit: { primary_window: { used_percent: 10, limit_window_seconds: 604800 } } } : { five_hour: { utilization: 50 } };
		return { status: 200, json: async () => body };
	};
	const rows = await quotas(config, people, { places: p, fetcher, now });
	assert.deepEqual(
		rows.map((r) => [r.provider, r.number, r.source, r.error, r.windows.map((w) => w.remaining)]),
		[
			["anthropic", 1, "claude1", undefined, [50]],
			["openai", 1, "pi1", undefined, [90]],
			["openai", 2, undefined, "every login's token here has expired or is someone else's; using the account refreshes it", []],
		],
	);
	assert.equal(calls.find((c) => c.url.includes("chatgpt"))?.headers["ChatGPT-Account-Id"], "acct-1");
	const st = await status(config, people, p);
	assert.deepEqual(st.find((s) => s.name === "codex2")?.problems, ["logged in as stranger@x, but ACCOUNTS.org says b@x"]);
	assert.deepEqual(st.find((s) => s.name === "pi2")?.loggedIn, false);
});

test("a Claude account's one-year token stands in for its ended sign-in, and is never refreshed", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const p = places(tmp.dir);
	mkdirSync(join(tmp.dir, ".claude"), { recursive: true });
	const config = accountsConfig({ claude: 1 });
	apply(config, p);
	// The /login sign-in reached its time limit: no access token left, as Claude Code leaves it.
	writeFileSync(join(p.root, "claude1/.credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "", refreshToken: "", expiresAt: 0, loginEnded: "time_limit" } }));
	writeFileSync(join(p.root, "claude1/.claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "A@X" } }));
	writeFileSync(join(p.root, "claude1/.oauth-token"), "sk-ant-oat-one-year\n");
	const people = parseAccountsOrg("| Number | Label | Anthropic |\n| 1 | personal | a@x |\n");
	// oauth/usage refuses such a token, so the quota comes from Claude Code's own rate_limit_event.
	const fetcher = async () => assert.fail("a one-year token cannot read oauth/usage");
	const runs: string[][] = [];
	const run: Run = async (argv) => {
		runs.push([...argv]);
		return [
			JSON.stringify({ type: "system", subtype: "init" }),
			JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "allowed", unifiedWindows: { five_hour: { utilization: 0.25, resetsAt: 1797876000 }, seven_day: { utilization: 0.63, resetsAt: 1797901200 } } } }),
			JSON.stringify({ type: "result", subtype: "success", result: "OK" }),
		].join("\n");
	};
	const now = Date.parse("2026-12-21T20:00:00Z");
	const rows = await quotas(config, people, { places: p, fetcher, run, now });
	assert.deepEqual(rows.map((r) => [r.source, r.error, r.probe, r.windows.map((w) => [w.name, w.remaining, w.resetAt])]), [["claude1", undefined, true, [["5 hour", 75, 1797876000], ["Weekly", 37, 1797901200]]]]);
	assert.deepEqual(runs.map((argv) => argv.slice(0, 4)), [["env", "JUNE_TRUSTED=1", join(p.bin, "claude1"), "-p"]]);
	assert.ok(runs[0]!.includes("--no-session-persistence"));
	// A probe spends quota, so it waits PROBE_S where an endpoint read waits MIN_READ_S.
	assert.equal(due({ ...rows[0]!, fetched: now / 1000 - 300 }, now), false);
	assert.equal(due({ ...rows[0]!, fetched: now / 1000 - 900 }, now), true);
	const [row] = await status(config, people, p);
	assert.deepEqual([row!.loggedIn, row!.email, row!.problems], [true, "a@x", []]);
});

test("a Claude sign-in still beside the one-year token reads the account and its free resets without a probe", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const p = places(tmp.dir);
	mkdirSync(join(tmp.dir, ".claude"), { recursive: true });
	const config = accountsConfig({ claude: 1 });
	apply(config, p);
	const now = Date.parse("2026-12-23T16:00:00Z");
	const file = join(p.root, "claude1/.credentials.json");
	const signIn = (expiresAt: number, ends: number) => writeFileSync(file, JSON.stringify({ claudeAiOauth: { accessToken: "old", refreshToken: "r1", expiresAt, refreshTokenExpiresAt: ends, scopes: ["user:inference", "user:profile"] } }));
	writeFileSync(join(p.root, "claude1/.oauth-token"), "sk-ant-oat-one-year\n");
	const people = parseAccountsOrg("| Number | Label | Anthropic |\n| 1 | personal | a@x |\n");
	const grant = (left: number, ends: string, paused = false) => ({ resets_left: left, ends_at: ends, paused });
	const payload = { five_hour: { utilization: 40, resets_at: "2026-12-23T18:10:00Z" }, seven_day: { utilization: 34, resets_at: "2026-12-29T01:00:00Z" }, seven_day_breakdown: { rows: [] }, cedar_ember: { grants: [grant(1, "2026-12-25T07:59:00Z"), grant(0, "2026-12-24T00:00:00Z"), grant(1, "2026-12-24T00:00:00Z", true)] } };
	const asked: string[] = [];
	const fetcher = async (url: string, init: { headers: Record<string, string> }) => {
		asked.push(`${new URL(url).pathname} ${init.headers.Authorization ?? ""}`.trim());
		return { status: 200, json: async () => (url.includes("/token") ? { access_token: "new", refresh_token: "r2", expires_in: 28_800 } : payload) };
	};
	const probed = JSON.stringify({ type: "rate_limit_event", rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.4 }, seven_day: { utilization: 0.34 } } } });
	const free = { places: p, fetcher, now, busy: () => false, run: async () => assert.fail("no probe while the sign-in can read") };
	const lapse = Date.parse("2026-12-25T07:59:00Z") / 1000;
	signIn(now + 3_600_000, now + 86_400_000);
	const [row] = await quotas(config, people, free);
	assert.deepEqual([row!.error, row!.probe, row!.windows.map((w) => [w.name, w.remaining]), row!.resets], [undefined, undefined, [["5 hour", 60], ["Weekly", 66]], { available: 1, expiresAt: lapse, read: now / 1000 }]);
	assert.deepEqual(asked, ["/v1/oauth/token", "/api/oauth/usage Bearer new"], "renewed early, then read with it");
	// In use it cannot be renewed, but serves until it lapses; then, or once the sign-in has ended, the probe reads instead.
	asked.length = 0;
	signIn(now + 3_600_000, now + 86_400_000);
	await quotas(config, people, { ...free, busy: () => true });
	assert.deepEqual(asked, ["/api/oauth/usage Bearer old"]);
	signIn(now - 1000, now - 1000);
	const [probe] = await quotas(config, people, { ...free, fetcher: async () => assert.fail("an ended sign-in is left alone"), run: async () => probed });
	assert.deepEqual([probe!.probe, probe!.resets], [true, undefined]);
	// The probe cannot see resets, so the last ones read stand for a day, and are gone once they lapse or are used.
	const [kept] = keepGood([row!], [probe!], now);
	assert.equal(kept!.resets?.available, 1);
	assert.equal(keepGood([row!], [probe!], now + 90_000_000)[0]!.resets, undefined);
	assert.equal(keepGood([row!], [{ ...row!, resets: undefined }], now)[0]!.resets, undefined, "a read that can see them says none are left");
	assert.equal(sinceReset(kept!, lapse * 1000 + 1).resets, undefined);
});

test("a probe of a Claude account at its limit reads the windows Claude Code printed before it failed", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const p = places(tmp.dir);
	mkdirSync(join(tmp.dir, ".claude"), { recursive: true });
	const config = accountsConfig({ claude: 1 });
	apply(config, p);
	writeFileSync(join(p.root, "claude1/.oauth-token"), "sk-ant-oat-one-year\n");
	const people = parseAccountsOrg("| Number | Label | Anthropic |\n| 1 | personal | a@x |\n");
	const fails = (...events: unknown[]): Run => async () => {
		throw Object.assign(new Error("env JUNE_TRUSTED=1 claude1 -p: Command failed"), { exitCode: 1, stdout: events.map((e) => JSON.stringify(e)).join("\n"), stderr: "" });
	};
	const limit = { type: "rate_limit_event", rate_limit_info: { status: "rejected", unifiedWindows: { five_hour: { utilization: 1.01, resetsAt: 1797988800 }, seven_day: { utilization: 0.21, resetsAt: 1798506000 } } } };
	const [spent] = await quotas(config, people, { places: p, run: fails(limit, { type: "result", is_error: true, result: "You've hit your 5-hour limit" }) });
	assert.deepEqual([spent!.error, spent!.probe, spent!.windows.map((w) => [w.name, w.remaining, w.resetAt])], [undefined, true, [["5 hour", 0, 1797988800], ["Weekly", 79, 1798506000]]]);
	// Without windows, the row says what Claude Code said, or else how the command failed.
	const [refused] = await quotas(config, people, { places: p, run: fails({ type: "result", is_error: true, result: "Invalid bearer token" }) });
	assert.deepEqual([refused!.error, refused!.windows], ["claude1: Invalid bearer token", []]);
	const [broken] = await quotas(config, people, { places: p, run: fails() });
	assert.equal(broken!.error, "claude1: env JUNE_TRUSTED=1 claude1 -p: Command failed");
});

test("a Codex login's limits come from its own app-server, else from ChatGPT's usage endpoint", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const p = places(tmp.dir);
	mkdirSync(join(tmp.dir, ".codex"), { recursive: true });
	mkdirSync(join(tmp.dir, ".local/libexec/june"), { recursive: true });
	const config = accountsConfig({ codex: 1 });
	apply(config, p);
	const now = Date.parse("2026-12-23T15:00:00Z");
	writeFileSync(join(p.root, "codex1/auth.json"), JSON.stringify({ tokens: { access_token: jwt({ exp: now / 1000 + 86400 }), id_token: jwt({ email: "a@x" }) } }));
	const people = parseAccountsOrg("| Number | Label | OpenAI |\n| 1 | personal | a@x |\n");
	const limits = { limitId: "codex", primary: { usedPercent: 18, windowDurationMins: 300, resetsAt: 1798049074 }, secondary: { usedPercent: 78, windowDurationMins: 10080, resetsAt: 1798322616 }, planType: "plus" };
	const credit = (status: string, expiresAt: number) => ({ status, expiresAt });
	const result = { rateLimits: limits, rateLimitResetCredits: { availableCount: 2, credits: [credit("redeemed", 1798000000), credit("available", 1798261516), credit("available", 1798300000)] } };
	// Like the real one, it says other things first, and leaves without answering if its stdin closes early.
	const codex = join(tmp.dir, ".local/libexec/june/codex");
	writeFileSync(codex, `#!/bin/sh\nread -r a; echo '{"id":1,"result":{}}'; echo '{"method":"other"}'\nread -r b; read -r c || exit 0\necho '${JSON.stringify({ id: 2, result })}'\n`);
	chmodSync(codex, 0o755);
	const [row] = await quotas(config, people, { places: p, now, fetcher: async () => assert.fail("the app-server answered") });
	assert.deepEqual([row!.error, row!.source, row!.plan, row!.resets], [undefined, "codex1", "plus", { available: 2, expiresAt: 1798261516, read: now / 1000 }]);
	assert.deepEqual(row!.windows, [{ name: "5 hour", remaining: 82, resetAt: 1798049074, seconds: 18000 }, { name: "Weekly", remaining: 22, resetAt: 1798322616, seconds: 604800 }]);
	assert.equal(codexWindows({ rateLimits: limits, rateLimitResetCredits: null }).resets, undefined);
	writeFileSync(codex, "#!/bin/sh\nexit 1\n");
	const fetcher = async () => ({ status: 200, json: async () => ({ rate_limit: { primary_window: { used_percent: 10, limit_window_seconds: 604800 } } }) });
	const [fallback] = await quotas(config, people, { places: p, now, fetcher });
	assert.deepEqual([fallback!.error, fallback!.windows.map((w) => w.remaining)], [undefined, [90]]);
});

test("a hung agy usage is given up on quickly and asked again", async () => {
	const answer = JSON.stringify({ status: "SUCCESS", command: { data: { groups: [{ name: "Gemini Models", buckets: [{ window: "weekly", remaining_fraction: 0.9 }] }] } } });
	// What runProcess gives for `timeout -k`, killed along with a program deaf to SIGTERM.
	const hung = () => Object.assign(new Error("timeout -k 1 8: Command failed: timeout -k 1 8 agy1"), { exitCode: undefined, stdout: "", stderr: "" });
	const busy = () => Object.assign(new Error("timeout: Command failed"), { exitCode: 1, stderr: "Error: retrieving quota summary: context deadline exceeded\n" });
	const reads = (...answers: (Error | string)[]) => {
		let asked = 0;
		const run: Run = async () => {
			const next = answers[asked++]!;
			if (typeof next === "string") return next;
			throw next;
		};
		return readQuota("google", { token: "t", source: "agy1" }, undefined, { places: places("/home/x"), run });
	};
	assert.deepEqual((await reads(hung(), busy(), answer)).windows.map((w) => w.remaining), [90]);
	await assert.rejects(reads(hung(), hung(), hung()), /agy usage failed 3 times: timed out after 8 s$/);
	const stopped = Object.assign(new Error("timeout -k 1 8: Command failed"), { exitCode: 124, stderr: "" });
	await assert.rejects(reads(hung(), hung(), stopped), /timed out after 8 s$/);
	await assert.rejects(reads(hung(), hung(), busy(), answer), /agy usage failed 3 times: retrieving quota summary: context deadline exceeded$/);
});

test("after a read that failed in passing the last good one is still used while fresh; a login at fault is only shown", () => {
	const now = Date.parse("2026-12-23T15:00:00Z");
	const [g1] = slots(accountsConfig({ agy: 1 }), places("/h"));
	const row = (age: number, error: string) => ({ provider: "google" as const, number: 1, windows: [{ name: "Weekly", remaining: 90, seconds: 604800, resetAt: now / 1000 + 432000 }], fetched: now / 1000 - age, stale: true, error });
	const ranked = (age: number, error: string) => {
		const r = rank([{ slot: g1!, quota: row(age, error) }], now)[0]!;
		return [r.usable, r.budget?.weekly, r.usable ? "" : r.reason];
	};
	const slow = "agy1: agy usage failed 3 times: timed out after 8 s";
	assert.deepEqual(ranked(300, slow), [true, 90, ""]);
	assert.deepEqual(ranked(900, slow), [false, 90, slow], "too old to spend by, but still known");
	assert.deepEqual(ranked(300, "agy1: signed out"), [false, 90, "agy1: signed out"]);
	assert.equal(rank([{ slot: g1!, quota: { provider: "google", number: 1, windows: [], error: slow } }], now)[0]!.budget, undefined);
});

test("each harness signs in through its own wrapper, by device code where it can", () => {
	const [claude2, codex3, pi1, opencode2, agy1] = slots(accountsConfig({ claude: 2, codex: 3, pi: 1, opencode: 2, agy: 1 }), places("/h")).filter((s) =>
		["claude2", "codex3", "pi1", "opencode2", "agy1"].includes(s.name),
	);
	assert.deepEqual(loginCommand(claude2!, "b@x"), ["claude2", "auth", "login", "--claudeai", "--email", "b@x"]);
	assert.deepEqual(loginCommand(codex3!), ["codex3", "login", "--device-auth"]);
	assert.deepEqual(loginCommand(pi1!), ["pi1", "auth", "login", "openai-codex", "--no-browser"]);
	assert.deepEqual(loginCommand(opencode2!), ["opencode2", "auth", "login", "openai", "--method", "chatgpt-headless", "--standalone"]);
	assert.deepEqual(loginCommand(agy1!), ["agy1"]);
});

test("the plain name runs the picked account, or the only one, and refuses sign-in commands", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	const p = places(home);
	mkdirSync(join(home, ".codex"), { recursive: true });
	mkdirSync(join(home, "real"));
	writeFileSync(join(home, "real", "codex"), '#!/bin/sh\necho "$JUNE_ACCOUNT $*"\n');
	writeFileSync(join(home, "real", "june"), "#!/bin/sh\necho codex2\n");
	for (const f of ["codex", "june"]) chmodSync(join(home, "real", f), 0o755);
	apply(accountsConfig({ codex: 2 }), p);
	const env = { HOME: home, PATH: `${p.links}:${join(home, "real")}:${SYSTEM_PATH}` };
	assert.equal(execFileSync("codex", ["exec", "hi"], { env }).toString().trim(), "codex2 --no-daemon exec hi");
	assert.throws(() => execFileSync("codex", ["login"], { env, stdio: "pipe" }), /use codex1, codex2/);
	const one = slots(accountsConfig({ agy: 1 }), p);
	assert.match(autoWrapper("agy", one, p), /exec "\$HOME\/\.local\/state\/june\/bin\/agy1" "\$@"/);
});

test("quota a probe read stays fresh for about two missed probes, where an endpoint read stays ten minutes", () => {
	const now = Date.parse("2026-12-21T20:00:00Z");
	const [c1] = slots(accountsConfig({ claude: 1 }), places("/h"));
	const windows = [
		{ name: "5 hour", remaining: 70, seconds: 18000, resetAt: now / 1000 + 3600 },
		{ name: "Weekly", remaining: 40, seconds: 604800, resetAt: now / 1000 + 86400 },
	];
	const row = (age: number, probe?: boolean) => ({ provider: "anthropic" as const, number: 1, windows, fetched: now / 1000 - age, ...(probe ? { probe } : {}) });
	assert.equal(rank([{ slot: c1!, quota: row(1200) }], now)[0]!.reason, "no fresh quota");
	assert.equal(rank([{ slot: c1!, quota: row(2400, true) }], now)[0]!.usable, true);
	assert.equal(rank([{ slot: c1!, quota: row(2800, true) }], now)[0]!.reason, "no fresh quota");
});

test("a window whose reset has passed since it was read counts as full, with its next reset unknown", () => {
	const now = Date.parse("2026-12-23T01:22:00Z");
	const [c1] = slots(accountsConfig({ claude: 1 }), places("/h"));
	const spent = { name: "5 hour", remaining: 0, seconds: 18000, resetAt: now / 1000 - 120 };
	const week = { name: "Weekly", remaining: 79, seconds: 604800, resetAt: now / 1000 + 6 * 86400 };
	const row = { provider: "anthropic" as const, number: 1, windows: [spent, week], fetched: now / 1000 - 600, probe: true };
	assert.deepEqual(sinceReset(row, now).windows, [{ name: "5 hour", remaining: 100, seconds: 18000 }, week]);
	assert.equal(row.windows[0]!.remaining, 0, "the saved reading is left alone");
	const picked = rank([{ slot: c1!, quota: row }], now)[0]!;
	assert.deepEqual([picked.usable, picked.budget!.five], [true, 100]);
	// Until the reset it is still spent, and a weekly window is judged on its own reset.
	assert.equal(rank([{ slot: c1!, quota: row }], now - 180_000)[0]!.reason, "5 hour at 0%");
	assert.equal(rank([{ slot: c1!, quota: { ...row, windows: [spent, { ...week, remaining: 0 }] } }], now)[0]!.reason, "weekly at 0%");
	// A row kept because its newest read failed stays the last good reading it says it is.
	const failed = { ...row, stale: true, error: "claude1: signed out" };
	assert.deepEqual(sinceReset(failed, now), failed);
});

test("ranking spends first what would otherwise be lost: weekly quota left over hours to its reset", () => {
	const now = Date.parse("2026-11-22T20:00:00Z");
	const at = (h: number) => now / 1000 + h * 3600;
	const config = accountsConfig({ codex: 4 });
	const [c1, c2, c3, c4] = slots(config, places("/h"));
	const q = (windows: object[]) => ({ provider: "openai" as const, number: 0, windows: windows as any, fetched: now / 1000 });
	const week = (remaining: number, h: number) => ({ name: "Weekly", remaining, seconds: 604800, resetAt: at(h) });
	const five = (remaining: number, h = 4) => ({ name: "5 hour", remaining, seconds: 18000, resetAt: at(h) });
	const ranked = rank(
		[
			// 80% over five days: about 0.67% an hour; no five-hour window, so nothing gates it.
			{ slot: c1!, quota: q([week(80, 120)]) },
			// 10% but resetting in two hours: 5% an hour, the most at risk of being wasted.
			{ slot: c2!, quota: q([five(90), week(10, 2)]) },
			// 10% with three days left: rationed.
			{ slot: c3!, quota: q([five(100), week(10, 72)]) },
			// Plenty of weekly, but the five-hour window is spent: it waits.
			{ slot: c4!, quota: q([five(5, 3), week(90, 30)]) },
		],
		now,
	);
	assert.deepEqual(ranked.map((r) => [r.slot, r.usable, Math.round(r.score * 100) / 100]), [["codex2", true, 5], ["codex1", true, 0.67], ["codex3", true, 0.14], ["codex4", false, 0]]);
	assert.equal(ranked[0]!.reason, "10% weekly left, resets in 2h");
	assert.equal(ranked.at(-1)!.reason, "5 hour at 5%");
	// A low five-hour window about to reset is usable again; an empty one waits, since every request would fail until then.
	assert.equal(rank([{ slot: c4!, quota: q([five(5, 0.1), week(90, 30)]) }], now)[0]!.usable, true);
	assert.equal(rank([{ slot: c4!, quota: q([five(0, 0.1), week(67, 49)]) }], now)[0]!.reason, "5 hour at 0%");
	assert.equal(rank([{ slot: c4!, quota: q([five(50), week(0, 0.1)]) }], now)[0]!.reason, "weekly at 0%");
	assert.equal(rank([{ slot: c4!, quota: q([five(50), week(0.5, 40)]) }], now)[0]!.reason, "weekly at 0.5%");
	assert.equal(rank([{ slot: c1! }], now)[0]!.usable, false);
});

test("provider-reported quota groups share pools across models, fail closed on unknown groups, and never mix windows", async () => {
	const now = Date.parse("2026-11-22T20:00:00Z");
	const [agy1] = slots(accountsConfig({ agy: 1 }), places("/h"));
	const [claude1] = slots(accountsConfig({ claude: 1 }), places("/h"));
	const quota = {
		provider: "google" as const,
		number: 1,
		fetched: now / 1000,
		groups: [
			{ name: "Gemini Models", models: ["Gemini 4 Neon", "Gemini 4 Carbon", "Gemini 4 Argon", "Gemini 4 Hydrogen", "Gemini 3.8 Flash"] },
			{ name: "Claude and GPT models", models: ["Claude Opus 5.5", "Claude Sonnet 5.5", "GPT-OSS 120B"] },
		],
		windows: [
			{ name: "Weekly", remaining: 66, seconds: 604800, resetAt: now / 1000 + 100 * 3600, group: "Gemini Models" },
			{ name: "5 hour", remaining: 48, seconds: 18000, resetAt: now / 1000 + 2 * 3600, group: "Gemini Models" },
			{ name: "Weekly", remaining: 20, seconds: 604800, resetAt: now / 1000 + 10 * 3600, group: "Claude and GPT models" },
			{ name: "5 hour", remaining: 100, seconds: 18000, group: "Claude and GPT models" },
		],
	};
	// Every Gemini model — including Argon, Hydrogen, Carbon, orchestrators and short aliases — maps to the same pool.
	for (const model of ["gemini-4-neon", "gemini-4-carbon-high", "gemini-4-argon-medium", "gemini-4-hydrogen-xhigh", "gemini-pro-orchestrator-argon", "argon", "neon"]) {
		assert.equal(resolveGroup(quota, model), "Gemini Models", model);
		assert.equal(budget(quota, now, model).weekly, 66, model);
		assert.equal(budget(quota, now, model).five, 48, model);
	}
	for (const model of ["claude-opus-5-5", "claude-sonnet-5-5-high", "opus-5-5", "gpt-oss-120b-medium"]) {
		assert.equal(resolveGroup(quota, model), "Claude and GPT models", model);
		assert.equal(budget(quota, now, model).weekly, 20, model);
		assert.equal(budget(quota, now, model).five, 100, model);
	}
	assert.equal(budget(quota, now, /gemini/i).weekly, 66);
	// Without a model, picks the highest-rate usable group without mixing Gemini's 5h into Claude/GPT's weekly.
	assert.deepEqual([budget(quota, now).group, budget(quota, now).weekly, budget(quota, now).five], ["Claude and GPT models", 20, 100]);
	// If one pool is spent, unmodelled checks still see the healthy sibling pool instead of marking the provider dead.
	const oneSpent = {
		...quota,
		windows: quota.windows.map((w) => (w.group === "Claude and GPT models" && w.name === "Weekly" ? { ...w, remaining: 0 } : w)),
	};
	assert.deepEqual([budget(oneSpent, now).group, budget(oneSpent, now).weekly], ["Gemini Models", 66]);
	assert.equal(rank([{ slot: agy1!, quota: oneSpent }], now, "claude-opus-5-5")[0]!.usable, false);
	assert.equal(rank([{ slot: agy1!, quota: oneSpent }], now, "gemini-4-argon")[0]!.usable, true);
	// A model whose group is missing or unfamiliar fails closed instead of inventing capacity from another pool.
	const missing = rank([{ slot: agy1!, quota }], now, "unknown-promo-model")[0]!;
	assert.equal(missing.usable, false);
	assert.equal(missing.reason, "no quota group for unknown-promo-model");

	// Anthropic: an exhausted model sub-bucket blocks only that model, not models using the shared account-wide pool.
	const claudeQuota = {
		provider: "anthropic" as const,
		number: 1,
		fetched: now / 1000,
		windows: [
			{ name: "5 hour", remaining: 90, seconds: 18000, resetAt: now / 1000 + 3 * 3600 },
			{ name: "Weekly", remaining: 80, seconds: 604800, resetAt: now / 1000 + 72 * 3600 },
			{ name: "Sonnet weekly", remaining: 0, seconds: 604800, resetAt: now / 1000 + 72 * 3600, group: "Sonnet" },
		],
	};
	assert.equal(rank([{ slot: claude1!, quota: claudeQuota }], now, "claude-opus-5-5")[0]!.usable, true);
	assert.equal(rank([{ slot: claude1!, quota: claudeQuota }], now, "claude-sonnet-5-5")[0]!.usable, false);
	assert.equal(rank([{ slot: claude1!, quota: claudeQuota }], now)[0]!.usable, true);

	// readQuota("google") reads agy's own `agy usage --json` through the account's wrapper, never a Google endpoint.
	const usage = {
		status: "SUCCESS",
		command: {
			name: "usage",
			data: {
				groups: [
					{
						name: "Gemini Models",
						description: "Models within this group: Gemini 4 Neon, Gemini 4 Carbon",
						buckets: [
							{ id: "gemini-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 0.5564, reset_time: "2026-12-12T21:59:09Z" },
							{ id: "gemini-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 1, reset_time: "2026-12-10T03:35:52Z" },
						],
					},
					// An unused group's buckets reset at the epoch: no reset time, not 1970.
					{ name: "Claude and GPT models", description: "Models within this group: Claude Opus 5.5", buckets: [{ id: "3p-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" }] },
				],
			},
		},
	};
	const ran: (readonly string[])[] = [];
	const agyPlaces = places("/home/x");
	const noFetch = async () => assert.fail("Antigravity quota is read through agy, not fetched");
	const read = await readQuota("google", { token: "t", source: "agy1" }, noFetch, { places: agyPlaces, run: async (argv) => (ran.push(argv), JSON.stringify(usage)) });
	assert.deepEqual(ran, [["timeout", "-k", "1", "8", "env", "JUNE_TRUSTED=1", join(agyPlaces.bin, "agy1"), "usage", "--json"]]);
	assert.deepEqual(read, {
		windows: [
			{ name: "Weekly", remaining: 55.6, resetAt: Date.parse("2026-12-12T21:59:09Z") / 1000, seconds: 604800, group: "Gemini Models" },
			{ name: "5 hour", remaining: 100, resetAt: Date.parse("2026-12-10T03:35:52Z") / 1000, seconds: 18000, group: "Gemini Models" },
			{ name: "Weekly", remaining: 100, seconds: 604800, group: "Claude and GPT models" },
		],
		groups: [
			{ name: "Gemini Models", models: ["Gemini 4 Neon", "Gemini 4 Carbon"] },
			{ name: "Claude and GPT models", models: ["Claude Opus 5.5"] },
		],
	});
	await assert.rejects(() => readQuota("google", { token: "t", source: "agy1" }, noFetch, { places: agyPlaces, run: async () => JSON.stringify({ status: "ERROR" }) }), /agy usage failed 3 times: ERROR/);
	await assert.rejects(() => readQuota("google", { token: "t", source: "agy1" }, noFetch, { places: agyPlaces, run: async () => "not signed in" }), /printed no JSON/);
});

test("an idle login's lapsed token is renewed into the harness's own file; a busy one is left alone", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	const p = places(home);
	mkdirSync(join(home, ".claude"), { recursive: true });
	mkdirSync(join(home, ".codex"), { recursive: true });
	const config = accountsConfig({ claude: 1, codex: 1 });
	apply(config, p);
	const now = Date.parse("2026-11-22T20:00:00Z");
	const credentials = join(p.root, "claude1/.credentials.json");
	writeFileSync(credentials, JSON.stringify({ claudeAiOauth: { accessToken: "old", refreshToken: "r1", expiresAt: now - 1000, scopes: ["user:inference"] } }));
	writeFileSync(join(p.root, "claude1/.claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "a@x" } }));
	const posted: any[] = [];
	const fetcher = async (url: string, init: { body?: string }) => {
		if (url.includes("oauth/token")) {
			posted.push({ url, ...JSON.parse(init.body!) });
			return { status: 200, json: async () => ({ access_token: "new", refresh_token: "r2", expires_in: 28800 }) };
		}
		return { status: 200, json: async () => ({ five_hour: { utilization: 20 } }) };
	};
	const [claude1, codex1] = slots(config, p);
	assert.equal(await refresh(claude1!, { fetcher, now, busy: () => true }), "busy");
	assert.equal(JSON.parse(readFileSync(credentials, "utf8")).claudeAiOauth.refreshToken, "r1");
	const people = parseAccountsOrg("| Number | Anthropic |\n| 1 | a@x |\n");
	const rows = await quotas(config, people, { places: p, fetcher, now, busy: () => false });
	assert.deepEqual(rows.find((r) => r.provider === "anthropic")?.windows.map((w) => w.remaining), [80]);
	assert.deepEqual(posted[0], { url: "https://platform.claude.com/v1/oauth/token", grant_type: "refresh_token", refresh_token: "r1", client_id: "9d1c250a-e61b-44d9-88ed-5944d1962f5e" });
	const saved = JSON.parse(readFileSync(credentials, "utf8")).claudeAiOauth;
	assert.deepEqual([saved.accessToken, saved.refreshToken, saved.expiresAt, saved.scopes], ["new", "r2", now + 28800_000, ["user:inference"]]);
	assert.equal(lstatSync(credentials).mode & 0o777, 0o600);
	assert.equal(existsSync(join(p.root, "claude1/.june-refresh.lock")), false);
	// A Codex login keeps its id token and records the refresh as Codex does.
	writeFileSync(join(p.root, "codex1/auth.json"), JSON.stringify({ tokens: { access_token: "a", refresh_token: "c1", id_token: "keep", account_id: "x" }, last_refresh: "then" }));
	assert.equal(await refresh(codex1!, { fetcher, now, busy: () => false }), "refreshed");
	const codex = JSON.parse(readFileSync(join(p.root, "codex1/auth.json"), "utf8"));
	assert.deepEqual([codex.tokens.access_token, codex.tokens.refresh_token, codex.tokens.id_token, codex.last_refresh], ["new", "r2", "keep", new Date(now).toISOString()]);
	assert.equal(posted[1].client_id, "app_EMoamEEZ73f0CkXaXp7hrann");
});

test("a login is in use while a process carries its account or folder", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const p = places("/h");
	const [claude2] = slots(accountsConfig({ claude: 2 }), p).slice(1);
	const proc = join(tmp.dir, "proc");
	mkdirSync(join(proc, "41"), { recursive: true });
	writeFileSync(join(proc, "41", "environ"), "HOME=/h\0PATH=/bin\0");
	assert.equal(inUse(claude2!, proc), false);
	mkdirSync(join(proc, "42"));
	writeFileSync(join(proc, "42", "environ"), `HOME=/h\0CLAUDE_CONFIG_DIR=${join(p.root, "claude2")}\0`);
	assert.equal(inUse(claude2!, proc), true);
});

test("a numbered wrapper runs the launcher the host hands over in libexec, and plain names leave ~/bin", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	const p = places(home);
	mkdirSync(join(home, ".pi/agent"), { recursive: true });
	mkdirSync(join(home, ".gemini/antigravity-cli"), { recursive: true });
	mkdirSync(p.libexec, { recursive: true });
	writeFileSync(join(p.libexec, "pi"), '#!/bin/sh\necho "handed $PI_CODING_AGENT_DIR $*"\n');
	chmodSync(join(p.libexec, "pi"), 0o755);
	// A plain-name link June left in ~/bin before is taken back; the user's own script there stays.
	mkdirSync(p.bin, { recursive: true });
	writeFileSync(join(p.bin, "pi"), "old");
	mkdirSync(join(home, "bin"));
	execFileSync("ln", ["-s", join(p.bin, "pi"), join(home, "bin", "pi")]);
	writeFileSync(join(home, "bin", "mine"), "#!/bin/sh\n");
	// Something else holding a name in ~/.local/bin is reported and left alone.
	mkdirSync(p.links, { recursive: true });
	writeFileSync(join(p.links, "agy"), "#!/bin/sh\n");
	const result = apply(accountsConfig({ pi: 1, agy: 1 }), p, () => undefined);
	assert.deepEqual(result.problems, [`${join(p.links, "agy")} exists and is not June's wrapper; left alone`]);
	assert.equal(existsSync(join(home, "bin", "pi")), false);
	assert.equal(existsSync(join(home, "bin", "mine")), true);
	const env = { HOME: home, PATH: SYSTEM_PATH };
	assert.equal(execFileSync(join(p.links, "pi"), ["-p", "hi"], { env }).toString().trim(), `handed ${join(p.root, "pi1")} -p hi`);
	// A configured command skips the handover.
	const configured = apply(accountsConfig({ pi: 1, commands: { pi: "pi-other" } }), p);
	assert.ok(configured.wrappers.includes("pi1"));
	assert.doesNotMatch(readFileSync(join(p.bin, "pi1"), "utf8"), /libexec/);
});

test("a Codex wrapper runs without the shared background server, which would lend every session its first terminal", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	const p = places(home);
	mkdirSync(join(home, ".codex"), { recursive: true });
	mkdirSync(p.libexec, { recursive: true });
	writeFileSync(join(p.libexec, "codex"), '#!/bin/sh\necho "$*"\n');
	chmodSync(join(p.libexec, "codex"), 0o755);
	apply(accountsConfig({ codex: 1 }), p, () => undefined);
	const env = { HOME: home, PATH: SYSTEM_PATH, JUNE_TRUSTED: "1" };
	assert.equal(execFileSync(join(p.bin, "codex1"), ["resume", "abc", "go on"], { env }).toString().trim(), "--no-daemon resume abc go on");
	assert.equal(execFileSync(join(p.bin, "codex1"), ["--model", "m", "start"], { env }).toString().trim(), "--no-daemon --model m start");
});

test("a project's trust root is its checkout, and a worktree's main checkout too; elsewhere the folder itself", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const repo = join(tmp.dir, "repo");
	const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-C", repo, ...args], { stdio: "pipe" });
	mkdirSync(join(repo, "sub"), { recursive: true });
	git("init", "-q", "-b", "main");
	git("commit", "-q", "--allow-empty", "-m", "x");
	git("worktree", "add", "-q", "-b", "other", join(tmp.dir, "wt"));
	assert.deepEqual(await projectRoots(join(repo, "sub")), [repo]);
	assert.deepEqual(await projectRoots(join(tmp.dir, "wt")), [repo, join(tmp.dir, "wt")]);
	mkdirSync(join(tmp.dir, "plain"));
	assert.deepEqual(await projectRoots(join(tmp.dir, "plain")), [join(tmp.dir, "plain")]);
	// Reached through a symlink, the root is also recorded under the path as typed, at the root or inside it.
	execFileSync("ln", ["-s", repo, join(tmp.dir, "link")]);
	assert.deepEqual((await projectRoots(join(tmp.dir, "link"))).sort(), [join(tmp.dir, "link"), repo].sort());
	assert.deepEqual((await projectRoots(join(tmp.dir, "link", "sub"))).sort(), [join(tmp.dir, "link"), repo].sort());
});

test("trust records a root the way each harness records its own yes, once", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	const p = places(home);
	mkdirSync(join(home, ".claude"), { recursive: true });
	mkdirSync(join(home, ".codex"), { recursive: true });
	writeFileSync(join(home, ".codex/config.toml"), 'model_reasoning_effort = "high"\n');
	mkdirSync(join(home, ".pi/agent"), { recursive: true });
	writeFileSync(join(home, ".pi/agent/trust.json"), JSON.stringify({ "/a": true }));
	mkdirSync(join(home, ".gemini/antigravity-cli"), { recursive: true });
	writeFileSync(join(home, ".gemini/antigravity-cli/settings.json"), JSON.stringify({ toolPermission: "always-proceed", trustedWorkspaces: ["/a"] }));
	const config = accountsConfig({ claude: 1, codex: 1, pi: 1, agy: 1 });
	apply(config, p);
	writeFileSync(join(p.root, "claude1/.claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "a@x" }, projects: { "/r": { allowedTools: [] } } }));
	const [claude1, codex1, pi1, agy1] = slots(config, p);
	for (const slot of [claude1!, codex1!, pi1!, agy1!]) assert.deepEqual(trust(slot, ["/r"], p), ["/r"], slot.name);
	for (const slot of [claude1!, codex1!, pi1!, agy1!]) assert.deepEqual(trust(slot, ["/r"], p), [], `${slot.name} again`);
	const claude = JSON.parse(readFileSync(join(p.root, "claude1/.claude.json"), "utf8"));
	assert.deepEqual([claude.oauthAccount.emailAddress, claude.projects["/r"]], ["a@x", { allowedTools: [], hasTrustDialogAccepted: true }]);
	assert.equal(readFileSync(join(home, ".codex/config.toml"), "utf8"), 'model_reasoning_effort = "high"\n\n[projects."/r"]\ntrust_level = "trusted"\n');
	assert.ok(lstatSync(join(p.root, "codex1/config.toml")).isSymbolicLink(), "the shared config stays shared");
	assert.deepEqual(JSON.parse(readFileSync(join(home, ".pi/agent/trust.json"), "utf8")), { "/a": true, "/r": true });
	assert.deepEqual(JSON.parse(readFileSync(join(p.root, "agy1/settings.json"), "utf8")), { toolPermission: "always-proceed", trustedWorkspaces: ["/a", "/r"] }, "agy trust lands in the account's own settings");
});

test("wrappers trust the folder they start in: the plain name through pick, a numbered one itself", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	const p = places(home);
	mkdirSync(join(home, ".codex"), { recursive: true });
	mkdirSync(join(home, "real"));
	const calls = join(home, "calls");
	writeFileSync(join(home, "real", "codex"), "#!/bin/sh\necho ran\n");
	writeFileSync(join(home, "real", "june"), `#!/bin/sh\necho "$*" >> ${calls}\necho codex2\n`);
	for (const f of ["codex", "june"]) chmodSync(join(home, "real", f), 0o755);
	apply(accountsConfig({ codex: 2 }), p);
	const env = { HOME: home, PATH: `${p.links}:${join(home, "real")}:${SYSTEM_PATH}` };
	execFileSync("codex", [], { env });
	execFileSync("codex1", [], { env });
	assert.deepEqual(readFileSync(calls, "utf8").trim().split("\n"), ["accounts pick codex --trust", "accounts trust codex1"]);
});

test("June's ChatGPT credentials come from a Pi login, written under Pi's lock, and move when that login is spent", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const p = places(tmp.dir);
	mkdirSync(join(tmp.dir, ".pi/agent"), { recursive: true });
	const config = accountsConfig({ pi: 2 });
	apply(config, p);
	const [pi1, pi2] = slots(config, p);
	for (const [slot, token] of [[pi1!, "a1"], [pi2!, "a2"]] as const)
		writeFileSync(join(slot.dir!, "auth.json"), JSON.stringify({ "openai-codex": { type: "oauth", access: token, refresh: "r", expires: 1 } }));
	let now = 0;
	let choice = pi1!;
	const store = new AccountCredentials(async () => choice, () => now);
	assert.equal((await store.read("openai-codex")).access, "a1");
	// A refresh writes back to the same login, and the lock is gone afterwards.
	await store.modify("openai-codex", async (current) => ({ ...current, access: "a1-new" }));
	assert.equal(JSON.parse(readFileSync(join(pi1!.dir!, "auth.json"), "utf8"))["openai-codex"].access, "a1-new");
	assert.equal(existsSync(join(pi1!.dir!, "auth.json.lock")), false);
	// It stays on its login until ten minutes pass, then takes the new choice.
	choice = pi2!;
	assert.equal((await store.read("openai-codex")).access, "a1-new");
	now = 600_001;
	assert.equal((await store.read("openai-codex")).access, "a2");
	// A stale lock left by a dead process is cleared; a fresh one is waited for.
	mkdirSync(join(pi2!.dir!, "auth.json.lock"));
	const old = new Date(Date.now() - 60_000);
	(await import("node:fs")).utimesSync(join(pi2!.dir!, "auth.json.lock"), old, old);
	assert.equal(await withAuthLock(join(pi2!.dir!, "auth.json"), async () => "ran"), "ran");
});

test("OpenCode account folders isolate auth.json under XDG_DATA_HOME while sharing the database and sibling XDG dirs", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	const p = places(home);
	mkdirSync(join(home, ".local/share/opencode/storage"), { recursive: true });
	mkdirSync(join(home, ".local/share/other-app"), { recursive: true });
	writeFileSync(join(home, ".local/share/opencode/auth.json"), "{}");
	writeFileSync(join(home, ".local/share/opencode/opencode.db"), "db");
	writeFileSync(join(home, ".local/share/opencode/mcp-auth.json"), "{}");
	const config = accountsConfig({ opencode: 2 });
	const applied = apply(config, p);
	assert.deepEqual(applied.problems, []);
	assert.deepEqual(applied.wrappers.sort(), ["opencode", "opencode1", "opencode2"]);
	const oc1 = join(p.root, "opencode1");
	assert.equal(readlinkSync(join(oc1, "other-app")), join(home, ".local/share/other-app"));
	assert.equal(readlinkSync(join(oc1, "opencode/storage")), join(home, ".local/share/opencode/storage"));
	assert.equal(readlinkSync(join(oc1, "opencode/mcp-auth.json")), join(home, ".local/share/opencode/mcp-auth.json"));
	assert.equal(existsSync(join(oc1, "opencode/auth.json")), false, "auth.json is per account");
	assert.equal(existsSync(join(oc1, "opencode/opencode.db")), false, "database is opened directly via OPENCODE_DB");
	assert.deepEqual(apply(config, p), { folders: [], links: 0, wrappers: [], removed: [], adopted: [], problems: [] });

	// Wrapper sets XDG_DATA_HOME and OPENCODE_DB, and plain opencode refuses auth/providers subcommands.
	mkdirSync(join(home, "real"));
	writeFileSync(join(home, "real", "opencode"), '#!/bin/sh\necho "$XDG_DATA_HOME|$OPENCODE_DB|$JUNE_ACCOUNT|$*"\n');
	writeFileSync(join(home, "real", "june"), "#!/bin/sh\necho opencode1\n");
	for (const f of ["opencode", "june"]) chmodSync(join(home, "real", f), 0o755);
	const env = { HOME: home, PATH: `${p.links}:${join(home, "real")}:${SYSTEM_PATH}` };
	assert.equal(
		execFileSync("opencode", ["run", "hi"], { env }).toString().trim(),
		`${oc1}|${join(home, ".local/share/opencode/opencode.db")}|opencode1|run hi`,
	);
	assert.throws(() => execFileSync("opencode", ["auth", "login"], { env, stdio: "pipe" }), /use opencode1, opencode2/);
	assert.throws(() => execFileSync("opencode", ["providers", "login"], { env, stdio: "pipe" }), /use opencode1, opencode2/);

	// OAuth login reads identity and refreshes; an API-key entry does not count as a ChatGPT OAuth login.
	const now = Date.parse("2026-11-23T12:00:00Z");
	const [slot1, slot2] = slots(config, p);
	writeFileSync(
		join(oc1, "opencode/auth.json"),
		JSON.stringify({
			openai: {
				type: "oauth",
				access: jwt({ "https://api.openai.com/profile": { email: "a@x" }, "https://api.openai.com/auth": { chatgpt_account_id: "acct-1" } }),
				refresh: "r1",
				expires: now - 1000,
			},
		}),
	);
	writeFileSync(join(p.root, "opencode2/opencode/auth.json"), JSON.stringify({ openai: { type: "api", key: "sk-x" } }));
	const people = parseAccountsOrg("| Number | OpenAI |\n| 1 | a@x |\n| 2 | b@x |\n");
	const st = await status(config, people, p);
	assert.equal(st[0]!.loggedIn, true);
	assert.equal(st[0]!.email, "a@x");
	assert.equal(st[1]!.loggedIn, false);
	assert.deepEqual(trust(slot1!, ["/r"], p), []);

	const fetcher = async (url: string) =>
		url.includes("oauth/token")
			? { status: 200, json: async () => ({ access_token: "new-oc", refresh_token: "r2", expires_in: 3600 }) }
			: { status: 200, json: async () => ({ rate_limit: { primary_window: { used_percent: 20, limit_window_seconds: 604800 } } }) };
	assert.equal(await refresh(slot1!, { fetcher, now, busy: () => false }), "refreshed");
	const saved = JSON.parse(readFileSync(join(oc1, "opencode/auth.json"), "utf8")).openai;
	assert.deepEqual([saved.access, saved.refresh, saved.expires], ["new-oc", "r2", now + 3_600_000]);
	assert.equal(await refresh(slot2!, { fetcher, now, busy: () => false }), "failed");
});

test("a failed quota read keeps the last good one, stale, and a rate limit waits before the account is read again", () => {
	const now = 1_800_000_000_000;
	const at = now / 1000;
	const good = { provider: "anthropic" as const, number: 1, windows: [{ name: "Weekly", used: 96, resetsAt: at + 1500 }] as never[], fetched: at - 300, source: "claude1" };
	const failed = { provider: "anthropic" as const, number: 1, windows: [], error: "claude1: usage endpoint rate limited" };
	const [kept] = keepGood([good], [failed], now);
	assert.deepEqual([kept!.windows.length, kept!.stale, kept!.fetched, kept!.error, kept!.retryAt], [1, true, at - 300, "claude1: usage endpoint rate limited", at + BACKOFF_S]);
	assert.equal(due(kept, now), false, "waiting out the rate limit");
	assert.equal(due(kept, now + (BACKOFF_S + 1) * 1000), true);
	const [never] = keepGood([], [failed], now);
	assert.deepEqual([never!.windows.length, never!.stale, never!.retryAt], [0, undefined, at + BACKOFF_S], "with nothing good to keep, the failure shows as it is");
	const [back] = keepGood([kept!], [{ ...good, fetched: at }], now);
	assert.deepEqual([back!.stale, back!.retryAt, back!.error], [undefined, undefined, undefined], "a good read clears the marks");
	assert.equal(due({ ...good, fetched: at - 10 }, now), false, "read a moment ago");
	const skipped = keepGood([good, { ...good, number: 2 }], [failed], now);
	assert.deepEqual(skipped.map((q) => q.number), [1, 2], "an account the read skipped stays as it was");
});

test("one reader keeps the quota: a fresh copy stands, a busy lock leaves it, and only accounts due are read", async (t) => {
	const tmp = await tempDir();
	t.after(() => tmp.cleanup());
	const file = join(tmp.dir, "quota.json");
	const now = 1_800_000_000_000;
	const config = accountsConfig({ claude: 2 });
	const people = parseAccountsOrg("");
	const asked: number[] = [];
	const read = (async (_c: unknown, _p: unknown, o: { only?: (q: { provider: "anthropic"; number: number }) => boolean }) => {
		const rows = [1, 2].filter((n) => !o.only || o.only({ provider: "anthropic", number: n }));
		asked.push(...rows);
		return rows.map((n) => (n === 1 ? { provider: "anthropic", number: 1, windows: [], error: "claude1: usage endpoint rate limited" } : { provider: "anthropic", number: 2, windows: [{ name: "Weekly" }], fetched: now / 1000 }));
	}) as never;
	const first = await sharedQuotas(config, people, file, { maxAge: 300, now, read });
	assert.deepEqual(asked, [1, 2]);
	assert.equal(first.find((q) => q.number === 1)!.retryAt, now / 1000 + BACKOFF_S);
	asked.length = 0;
	await sharedQuotas(config, people, file, { maxAge: 300, now: now + 60_000, read });
	assert.deepEqual(asked, [], "a copy under five minutes old stands");
	await sharedQuotas(config, people, file, { maxAge: 300, now: now + 400_000, read });
	assert.deepEqual(asked, [2], "the rate limited account waits out its ten minutes");
	asked.length = 0;
	writeFileSync(`${file}.lock`, "1");
	const held = await sharedQuotas(config, people, file, { maxAge: 0, now: now + 400_500, read });
	assert.deepEqual(asked, [], "another reader holds the lock");
	assert.equal(held.length, 2);
	assert.equal(savedQuotas(file)!.quotas.length, 2);
	// A forced read waits for that reader, then reads what it left due.
	const forced = sharedQuotas(config, people, file, { maxAge: 0, force: true, now: now + 500_000, read });
	setTimeout(() => rmSync(`${file}.lock`), 300);
	await forced;
	assert.deepEqual(asked, [2]);
	asked.length = 0;
	writeFileSync(`${file}.lock`, "1");
	await sharedQuotas(config, people, file, { maxAge: 0, force: true, waitMs: 250, now: now + 600_000, read });
	assert.deepEqual(asked, [], "it does not wait for ever");
});

test("a probe waits fifteen minutes between reads, or one when someone asks for the number now", () => {
	const now = 1_800_000_000_000;
	const row = (age: number) => ({ provider: "anthropic" as const, number: 1, windows: [], probe: true, fetched: now / 1000 - age });
	assert.deepEqual([due(row(300), now), due(row(300), now, true), due(row(30), now, true), due(row(901), now)], [false, true, false, true]);
});

test("each Antigravity account keeps its login in its own folder, never the shared keyring item", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	const p = places(home);
	const base = join(home, ".gemini/antigravity-cli");
	mkdirSync(join(base, "conversations"), { recursive: true });
	mkdirSync(join(base, "cache"));
	writeFileSync(join(base, "settings.json"), JSON.stringify({ theme: "x", trustedWorkspaces: ["/old"] }));
	writeFileSync(join(base, "jetbox_summaries_proto.pb"), "shared summaries");
	mkdirSync(join(tmp.dir, ".agents/agy"), { recursive: true });
	writeFileSync(join(tmp.dir, ".agents/agy/settings.json"), JSON.stringify({ toolPermission: "always-proceed" }));
	const login = { auth_method: "oauth", id_token_email: "A@Example.com", token: { access_token: "t1", refresh_token: "r1", expiry: "2026-12-01T00:00:00Z" } };
	const config = accountsConfig({ agy: 2 });
	const result = apply(config, p, () => JSON.stringify(login));
	assert.deepEqual(result.problems, []);
	assert.deepEqual(result.adopted, ["agy1: the login agy kept in the keyring"], "agy1 takes over the login agy kept in the keyring");
	const [agy1, agy2] = slots(config, p);
	assert.equal(statSync(join(agy1!.dir!, "antigravity-oauth-token")).mode & 0o777, 0o600);
	assert.equal(existsSync(join(agy2!.dir!, "antigravity-oauth-token")), false, "a second account signs in itself");
	assert.equal(readFileSync(join(agy1!.dir!, "jetbox_summaries_proto.pb"), "utf8"), "shared summaries", "agy1 keeps what agy held for its login");
	assert.equal(existsSync(join(agy2!.dir!, "jetbox_summaries_proto.pb")), false, "a new account starts its own");
	for (const own of ["cache", "jetbox_summaries_proto.pb"]) assert.equal(lstatSync(join(agy2!.dir!, own), { throwIfNoEntry: false })?.isSymbolicLink() ?? false, false, `${own} is the account's own`);
	// agy replaces settings.json when it writes it, so each account keeps its own, with the declared settings.
	assert.deepEqual(JSON.parse(readFileSync(join(agy2!.dir!, "settings.json"), "utf8")), { theme: "x", trustedWorkspaces: ["/old"], toolPermission: "always-proceed" });
	assert.equal(lstatSync(join(agy2!.dir!, "settings.json")).isSymbolicLink(), false);
	const marker = join(agy2!.dir!, "cache/antigravity-keyring-unavailable");
	assert.ok(statSync(marker).mtimeMs > Date.now() + 5 * 365 * 86_400_000, "the marker is dated years ahead");
	assert.deepEqual(apply(config, p, () => JSON.stringify(login)).adopted, [], "only once");

	const script = readFileSync(join(p.bin, "agy2"), "utf8");
	assert.match(script, /touch -d '\+10 years' "\$HOME\/\.local\/state\/june\/accounts\/agy2\/cache\/antigravity-keyring-unavailable" \|\| \{/);
	assert.match(script, /exec "\$cmd" --app_data_dir=\.\.\/\.local\/state\/june\/accounts\/agy2 "\$@"/);
	// The wrapper runs agy with its folder and refreshes the marker first.
	mkdirSync(join(home, "fake"));
	writeFileSync(join(home, "fake/agy"), '#!/bin/sh\necho "agy $*"\n');
	chmodSync(join(home, "fake/agy"), 0o755);
	utimesSync(marker, new Date(0), new Date(0));
	const env = { HOME: home, PATH: `${join(home, "fake")}:${SYSTEM_PATH}` };
	assert.equal(execFileSync(join(p.bin, "agy2"), ["models"], { env, encoding: "utf8" }).trim(), "agy --app_data_dir=../.local/state/june/accounts/agy2 models");
	assert.ok(statSync(marker).mtimeMs > Date.now(), "each launch dates the marker ahead again");

	writeFileSync(join(agy2!.dir!, "antigravity-oauth-token"), JSON.stringify({ ...login, id_token_email: "b@example.com" }));
	const people = { labels: new Map(), emails: new Map([["google" as const, new Map([[1, "a@example.com"], [2, "b@example.com"]])]]) };
	utimesSync(marker, new Date(), new Date());
	const rows = await status(config, people, p);
	assert.deepEqual(rows.map((r) => [r.name, r.email, r.loggedIn]), [["agy1", "a@example.com", true], ["agy2", "b@example.com", true]], "each login is read from its own folder");
	assert.match(rows[1]!.problems.join("\n"), /antigravity-keyring-unavailable is missing or lapsing/);
	assert.deepEqual(trust(agy2!, ["/r"], p), ["/r"]);
	assert.deepEqual(JSON.parse(readFileSync(join(agy2!.dir!, "settings.json"), "utf8")).trustedWorkspaces, ["/old", "/r"], "trust lands where the account reads it");
	// A folder trusted in the shared settings reaches an account whose own copy agy already wrote.
	writeFileSync(join(base, "settings.json"), JSON.stringify({ theme: "x", trustedWorkspaces: ["/old", "/new"] }));
	apply(config, p, () => undefined);
	assert.deepEqual(JSON.parse(readFileSync(join(agy2!.dir!, "settings.json"), "utf8")).trustedWorkspaces, ["/old", "/r", "/new"]);
});

test("June renews a lapsing Antigravity token by having agy itself call through the account's wrapper", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const p = places(tmp.dir);
	mkdirSync(join(tmp.dir, ".gemini/antigravity-cli"), { recursive: true });
	const config = accountsConfig({ agy: 2 });
	apply(config, p, () => undefined);
	const [agy1, agy2] = slots(config, p);
	const now = Date.parse("2026-12-01T12:00:00Z");
	const file = join(agy1!.dir!, "antigravity-oauth-token");
	const write = (expiry: string) => writeFileSync(file, JSON.stringify({ id_token_email: "a@x", token: { access_token: "t", refresh_token: "r", expiry } }));
	write("2026-12-01T11:30:00Z");
	const calls: string[][] = [];
	const renews: Run = async (argv) => {
		calls.push([...argv]);
		write("2026-12-01T13:00:00Z");
		return "gemini-4-neon-high\n";
	};
	assert.equal(await refresh(agy1!, { now, run: renews, places: p }), "refreshed");
	assert.deepEqual(calls, [["env", "JUNE_TRUSTED=1", join(p.bin, "agy1"), "models"]], "through the wrapper, so the marker is dated and the folder named");
	write("2026-12-01T11:30:00Z");
	assert.equal(await refresh(agy1!, { now, run: async () => "Please sign in\n", places: p }), "failed", "a call that leaves the token lapsed fails");
	assert.equal(await refresh(agy1!, { now, run: async () => { throw new Error("offline"); }, places: p }), "failed");
	assert.equal(await refresh(agy2!, { now, run: renews, places: p }), "failed", "an account never signed in is not started");
	assert.equal(calls.length, 1);
});

test("a usage limit before any output sets the login aside and sends the request again on the next", async () => {
	let now = 1_000_000;
	const logins = slots(accountsConfig({ pi: 3 }), places("/h"));
	const store = new AccountCredentials(async (aside) => logins.find((s) => !aside.has(s.name)), () => now);
	const message = (extra: object) => ({ role: "assistant", content: [], stopReason: "stop", timestamp: now, ...extra }) as any;
	const sent: string[] = [];
	let failure = (login: string): string | undefined => (login === "pi3" ? undefined : "Codex error: The usage limit has been reached");
	// Like pi-ai, the fake signs each request in with the store's login of the moment.
	const models: any = {
		streamSimple(model: { provider: string }) {
			const stream = new AssistantMessageEventStream();
			void (async () => {
				const login = model.provider === "openai-codex" ? (await store.slot()).name : "other";
				if (login !== "other") sent.push(login);
				const error = login === "other" ? undefined : failure(login);
				stream.push({ type: "start", partial: message({}) });
				if (error) stream.push({ type: "error", reason: "error", error: message({ stopReason: "error", errorMessage: error }) });
				else stream.push({ type: "done", reason: "stop", message: message({ content: [{ type: "text", text: login }] }) });
				stream.end();
			})();
			return stream;
		},
		stream: () => assert.fail("unused"),
	};
	const logged: string[] = [];
	failOver(models, store, (m) => logged.push(m), () => now);
	const codex = { provider: "openai-codex" };

	const events: any[] = [];
	for await (const e of models.streamSimple(codex)) events.push(e);
	assert.deepEqual(sent, ["pi1", "pi2", "pi3"]);
	assert.deepEqual(logged, ["pi1 hit its usage limit; going again on pi2", "pi2 hit its usage limit; going again on pi3"]);
	// Only the answering attempt reaches the caller: one start, one done.
	assert.deepEqual(events.map((e) => e.type), ["start", "done"]);
	assert.equal(events[1].message.content[0].text, "pi3");

	// Any other error passes through without switching.
	sent.length = 0;
	failure = () => "Codex error: server overloaded";
	assert.equal((await models.streamSimple(codex).result()).errorMessage, "Codex error: server overloaded");
	assert.deepEqual(sent, ["pi3"]);

	// With every login set aside, the usage limit reaches the caller.
	sent.length = 0;
	failure = () => "Codex error: The usage limit has been reached";
	assert.match((await models.streamSimple(codex).result()).errorMessage, /usage limit/);
	assert.deepEqual(sent, ["pi3"]);

	// Other providers are left alone.
	assert.equal((await models.streamSimple({ provider: "local" }).result()).content[0].text, "other");

	// Set-aside logins come back once their time is up: ChatGPT's own estimate, else a quarter hour.
	now += 16 * 60_000;
	sent.length = 0;
	failure = () => undefined;
	store.exhausted("pi3", now + 60_000);
	await models.streamSimple(codex).result();
	assert.deepEqual(sent, ["pi1"]);
	assert.equal(retryAt("You have hit your ChatGPT usage limit (plus plan). Try again in ~7 min.", 0), 8 * 60_000);
	assert.equal(retryAt("Codex error: The usage limit has been reached", 0), 15 * 60_000);
});

const reservedNow = Date.parse("2026-12-27T20:00:00Z");
const openaiQuota = (number: number, five: number, weekly: number, now = reservedNow, age = 0) => ({
	provider: "openai" as const,
	number,
	fetched: now / 1000 - age,
	windows: [
		{ name: "5 hour", remaining: five, seconds: 18000, resetAt: now / 1000 + number * 3600 },
		{ name: "Weekly", remaining: weekly, seconds: 604800, resetAt: now / 1000 + 86400 },
	],
});
const withQuotas = (harness: string, reserved: string | undefined, quotas: ReturnType<typeof openaiQuota>[]) =>
	slots(accountsConfig({ codex: 4, pi: 4, ...(reserved ? { reserved } : {}) }), places("/h"))
		.filter((s) => s.harness === harness)
		.map((slot) => ({ slot, quota: quotas.find((q) => q.number === slot.number)! }));

test("any ChatGPT login can name June's account, which covers all its logins; none is reserved without one", () => {
	const reserved = (raw: object) => slots(accountsConfig(raw), places("/h")).filter((s) => s.reserved).map((s) => s.name);
	const all = { claude: 2, codex: 4, pi: 4, opencode: 4, agy: 1 };
	assert.deepEqual(reserved(all), []);
	for (const n of [1, 2, 3, 4]) for (const h of ["codex", "pi", "opencode"]) assert.deepEqual(reserved({ ...all, reserved: `${h}${n}` }), [`codex${n}`, `pi${n}`, `opencode${n}`]);
	for (const bad of ["claude2", "agy1", "codex5", "codex", "nobody1", "", 2, null]) assert.throws(() => accountsConfig({ ...all, reserved: bad }), /accounts\.reserved must name/, String(bad));
	assert.throws(() => accountsConfig({ codex: 4, pi: 2, reserved: "codex3" }), /needs accounts\.pi of at least 3/);
});

test("the reserved account is never ranked for others, while June prefers it and moves on when it is spent", () => {
	const full = [1, 2, 3, 4].map((n) => openaiQuota(n, 90, n === 3 ? 100 : 50));
	for (const harness of ["codex", "pi"]) {
		assert.equal(rank(withQuotas(harness, undefined, full), reservedNow)[0]!.slot, `${harness}3`, "the best without a reservation");
		const ranked = rank(withQuotas(harness, "codex3", full), reservedNow);
		assert.deepEqual(ranked.map((r) => [r.slot, r.usable]), [[`${harness}1`, true], [`${harness}2`, true], [`${harness}4`, true], [`${harness}3`, false]]);
		assert.deepEqual([ranked[3]!.reason, ranked[3]!.budget!.weekly], ["reserved for June", 100], "its level still shows");
	}
	// Only June's has quota: nobody else gets it, and the wait names the first of the others back.
	const spent = [openaiQuota(1, 0, 50), openaiQuota(2, 0, 50), openaiQuota(3, 90, 90), openaiQuota(4, 0, 0)];
	const none = rank(withQuotas("codex", "codex3", spent), reservedNow);
	assert.equal(none.some((r) => r.usable), false);
	assert.equal(soonestBack(none), "codex1 is back in 1h");
	assert.equal(soonestBack(none.filter((r) => r.slot === "codex4")), "codex4 is back in 24h", "out of both windows it waits for the later");
	const june = (reserved: string | undefined, quotas: ReturnType<typeof openaiQuota>[], aside: string[] = []) =>
		juneLogin(withQuotas("pi", reserved, quotas).map((r) => r.slot).filter((s) => !aside.includes(s.name)), quotas, reservedNow)?.name;
	assert.equal(june("codex3", spent), "pi3");
	assert.equal(june("codex2", full), "pi2", "hers, though another has more to spare");
	assert.equal(june(undefined, full), "pi3", "without a reservation, the most to spare, as before");
	assert.equal(june("codex2", full, ["pi2"]), "pi3", "set aside at its limit, she goes on elsewhere");
	assert.equal(june("codex2", [full[0]!, openaiQuota(2, 0, 50), full[2]!, full[3]!]), "pi3", "spent");
	assert.equal(june("codex1", full), "pi1", "and back once it can work");
	// Stale readings: no account is usable, others' ranking still leaves hers out, and June stays on hers.
	const stale = full.map((q) => ({ ...q, fetched: q.fetched - 3600 }));
	assert.equal(rank(withQuotas("codex", "codex2", stale), reservedNow).at(-1)!.reason, "reserved for June");
	assert.equal(june("codex2", stale), "pi2");
	assert.equal(june(undefined, stale), "pi1");
	assert.equal(june("codex2", [stale[0]!, stale[1]!, full[2]!, stale[3]!]), "pi3", "a login known to work before a guess");
});

test("the reserved account's wrappers start only on the user's word for that run, which no child inherits", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	const p = places(home);
	for (const base of [".codex", ".pi/agent"]) mkdirSync(join(home, base), { recursive: true });
	mkdirSync(join(home, "real"));
	for (const f of ["codex", "pi"]) writeFileSync(join(home, "real", f), '#!/bin/sh\necho "$JUNE_ACCOUNT|${JUNE_USE_RESERVED-unset}|$*"\n');
	writeFileSync(join(home, "real", "june"), "#!/bin/sh\n[ \"$2\" = pick ] && echo codex1\nexit 0\n");
	for (const f of ["codex", "pi", "june"]) chmodSync(join(home, "real", f), 0o755);
	const config = { codex: 3, pi: 3 };
	apply(accountsConfig({ ...config, reserved: "codex2" }), p);
	const env = { HOME: home, PATH: `${p.links}:${join(home, "real")}:${SYSTEM_PATH}` };
	const go = (name: string, args: string[], extra = {}) => execFileSync(name, args, { env: { ...env, ...extra }, stdio: "pipe" }).toString().trim();
	const refused = (name: string, args: string[], extra = {}) => assert.throws(() => go(name, args, extra), (e: any) => e.status === 3 && /is reserved for June/.test(String(e.stderr)));
	for (const args of [[], ["resume", "abc"], ["exec", "hi"]]) refused("codex2", args);
	refused("pi2", ["--session", "f"]);
	refused("codex2", [], { JUNE_USE_RESERVED: "1" });
	refused("pi2", [], { JUNE_USE_RESERVED: "codex2" });
	refused("codex2", [], { JUNE_TRUSTED: "1" });
	const mine = { JUNE_USE_RESERVED: "codex2" };
	assert.equal(go("codex2", ["exec", "hi"], mine), "codex2|unset|--no-daemon exec hi");
	assert.equal(go("codex", ["exec", "hi"], mine), "codex1|unset|--no-daemon exec hi", "a plain name drops it");
	refused("codex2", []);
	assert.equal(go("codex2", ["login"]), "codex2|unset|--no-daemon login", "signing in needs no word");
	assert.equal(go("codex3", ["hi"]), "codex3|unset|--no-daemon hi", "other numbered logins are untouched");
	// Another account can be June's, or none: the next apply moves the check.
	apply(accountsConfig({ ...config, reserved: "codex3" }), p);
	refused("codex3", []);
	assert.equal(go("codex2", ["hi"]), "codex2|unset|--no-daemon hi");
	apply(accountsConfig(config), p);
	assert.equal(go("codex3", ["hi"]), "codex3|unset|--no-daemon hi");
});

test("pick and check leave June's account out, say the wait, and judge a run the user put on it by its own quota", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const home = tmp.dir;
	const p = places(home);
	for (const base of [".codex", ".pi/agent"]) mkdirSync(join(home, base), { recursive: true });
	const raw = { codex: 3, pi: 3 };
	const now = Date.now();
	apply(accountsConfig(raw), p);
	const jwt = (body: object) => `x.${Buffer.from(JSON.stringify(body)).toString("base64url")}.x`;
	const signIn = (n: number) => writeFileSync(join(p.root, `codex${n}/auth.json`), JSON.stringify({ tokens: { access_token: jwt({ exp: now / 1000 + 86400 }), id_token: jwt({ email: `${n}@x` }) } }));
	signIn(2);
	writeFileSync(join(home, "ACCOUNTS.org"), "| Number | OpenAI |\n|---+---|\n| 1 | 1@x |\n| 2 | 2@x |\n| 3 | 3@x |\n");
	const set = (reserved: string | undefined, quotas: object[]) => {
		writeFileSync(join(home, "config.json"), JSON.stringify({ accounts: { ...raw, ...(reserved ? { reserved } : {}) } }));
		writeFileSync(join(home, "quota.json"), JSON.stringify({ at: Math.floor(now / 1000), quotas }));
	};
	const { JUNE_DAEMON_HOST: _, ...rest } = process.env;
	const june = (...args: string[]) => spawnSync(process.execPath, [join(import.meta.dirname, "../src/cli.ts"), "accounts", ...args], { encoding: "utf8", env: { ...rest, HOME: home, JUNE_LOCAL: "1", JUNE_CONFIG_DIR: home, JUNE_DATA_DIR: home, JUNE_STATE_DIR: home, XDG_RUNTIME_DIR: home } });
	const spent = [openaiQuota(1, 0, 50, now), openaiQuota(2, 90, 90, now), openaiQuota(3, 0, 50, now)];
	set("codex2", spent);
	const alone = june("pick", "codex");
	assert.deepEqual([alone.status, alone.stdout], [1, ""], alone.stderr);
	assert.match(alone.stderr, /codex2 is reserved for June, and no other codex login/);
	signIn(1);
	signIn(3);
	const waiting = june("pick", "codex");
	assert.equal(waiting.stdout.trim(), "codex1", waiting.stderr);
	assert.match(waiting.stderr, /codex2: reserved for June.*codex1 is back in 1h/);
	assert.deepEqual(JSON.parse(june("check", "codex1", "--json").stdout), { name: "codex1", usable: false, reason: "5 hour at 0%; codex1 is back in 1h; codex2 is reserved for June" });
	assert.equal(JSON.parse(june("check", "codex2", "--json").stdout).usable, true);
	set("codex2", [spent[0]!, spent[1]!, openaiQuota(3, 90, 10, now)]);
	assert.equal(june("pick", "codex").stdout.trim(), "codex3");
	assert.equal(JSON.parse(june("check", "codex1", "--json").stdout).next, "codex3");
	// The lowest number may be June's too: the fallback passes over it.
	set("codex1", [openaiQuota(1, 90, 90, now), openaiQuota(2, 0, 50, now), openaiQuota(3, 0, 50, now)]);
	assert.equal(june("pick", "codex").stdout.trim(), "codex2");
	set(undefined, spent);
	assert.equal(june("pick", "codex").stdout.trim(), "codex2", "nothing is reserved without the setting");
});
