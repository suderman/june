import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { homedir } from "node:os";
import { loadConfig, paths } from "../src/config.ts";
import { init } from "../src/init.ts";
import { createSettings } from "../src/runtime.ts";
import { modelWindows } from "../src/daemon.ts";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import { ask, openTestDaemon, tempDir } from "./helpers.ts";

test("config.json and AGENTS.md come from the config directory, SOUL.org and her files from the data directory, and machine settings from the environment", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const [config, data] = ["config", "data"].map((name) => join(tmp.dir, name)) as [string, string];
	for (const dir of [config, data]) await mkdir(dir);
	const dirs = { ...tmp.paths, config, data };
	await writeFile(join(config, "config.json"), JSON.stringify({ model: { chat: { provider: "p", modelId: "m" } }, skillDirs: ["/a"], herdr: { hosts: { cog: {} } } }));
	await writeFile(join(config, "AGENTS.md"), "rules");
	const bare = loadConfig(dirs, {});
	assert.equal(bare.soulFile, undefined, "no identity until SOUL.org exists");
	assert.equal(bare.daemonHost, undefined);
	assert.equal(bare.telegram, undefined, "Telegram is off unless the module names its users");
	await writeFile(join(data, "SOUL.org"), "june");
	const loaded = loadConfig(dirs, { JUNE_DAEMON_HOST: "kit", TELEGRAM_ALLOWED_USERS: "42, 7" });
	assert.deepEqual(loaded.model, { chat: { thinkingLevel: "medium", provider: "p", modelId: "m" } });
	assert.deepEqual(loaded.skillDirs, ["/a"]);
	assert.deepEqual(loaded.herdr.hosts, { cog: {} });
	assert.equal(loaded.herdr.allowPrompt, true, "worker follow-ups are on by default");
	assert.equal(loaded.soulFile, join(data, "SOUL.org"));
	assert.equal(loaded.memoryFile, join(data, "MEMORY.org"), "chosen even before it exists");
	assert.equal(loaded.journalFile, join(data, "JOURNAL.org"));
	assert.equal(loaded.moodFile, join(data, "MOOD.org"));
	assert.equal(loaded.selfFile, join(data, "SELF.org"));
	assert.equal(loaded.instructionsFile, join(config, "AGENTS.md"));
	assert.equal(loaded.daemonHost, "kit");
	assert.deepEqual(loaded.telegram, { tokenEnv: "TELEGRAM_BOT_TOKEN", allowedUserIds: [42, 7] });
	assert.throws(() => loadConfig(dirs, { TELEGRAM_ALLOWED_USERS: "alex" }), /TELEGRAM_ALLOWED_USERS must be numeric/);
	assert.throws(() => loadConfig({ ...dirs, config: data }, {}), /No model\.chat configured/);
	await writeFile(join(config, "config.json"), JSON.stringify({ model: { chat: { provider: "p", modelId: "m" } }, daemonHost: "kit" }));
	assert.throws(() => loadConfig(dirs, {}), /daemonHost now comes from the Home Manager module/, "an old personal setting is refused, not ignored");
	await writeFile(join(config, "config.json"), JSON.stringify({ model: { chat: { provider: "p", modelId: "m" } }, telegram: { allowedUserIds: [42] } }));
	assert.equal(loadConfig(dirs, {}).telegram, undefined, "a telegram block is the bridge's; the daemon starts without it");
	await writeFile(join(config, "config.json"), JSON.stringify({ model: { chat: { provider: "p", modelId: "m" }, focus: { modelId: "careful" }, patter: { modelId: "chatty" } } }));
	const modes = loadConfig(dirs, {}).model;
	assert.deepEqual(modes.focus, { provider: "p", thinkingLevel: "medium", modelId: "careful" }, "focus inherits what it leaves out");
	assert.deepEqual(modes.patter, { provider: "p", thinkingLevel: "medium", modelId: "chatty" }, "patter thinks a little unless told");
	assert.deepEqual(modes.suggest, { provider: "p", thinkingLevel: "low", modelId: "chatty" }, "suggestions take patter's model at low effort");
	await writeFile(join(config, "config.json"), JSON.stringify({ model: { chat: { provider: "p", modelId: "m" }, patter: { modelId: "chatty" }, suggest: { modelId: "guess", thinkingLevel: "off" } } }));
	assert.deepEqual(loadConfig(dirs, {}).model.suggest, { provider: "p", thinkingLevel: "off", modelId: "guess" }, "or their own");
	assert.equal(loaded.model.suggest, undefined, "no suggestions without either");
	assert.equal(loaded.model.focus, undefined, "no focus unless configured");
});

test("the rhythm, reflection, heartbeat, and patter timing have defaults, take overrides, and refuse nonsense", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const chat = { model: { chat: { provider: "p", modelId: "m" } } };
	const layer = async (name: string, extra: object) => {
		const dir = join(tmp.dir, name);
		await mkdir(dir);
		await writeFile(join(dir, "config.json"), JSON.stringify({ ...chat, ...extra }));
		return dir;
	};
	const plain = loadConfig({ ...tmp.paths, config: await layer("plain", {}) });
	assert.deepEqual(plain.rhythm, { wake: "05:00", quiet: "22:00", sleep: "01:00" });
	assert.deepEqual(plain.reflection, { enabled: true, quietMinutes: 60, recentDays: 3, periods: ["week", "month", "quarter", "year"], bitcoin: false }, "bitcoin is off unless configured");
	assert.equal(loadConfig({ ...tmp.paths, config: await layer("bitcoin", { reflection: { bitcoin: true } }) }).reflection.bitcoin, true);
	const yes = await layer("yes", { reflection: { bitcoin: "yes" } });
	assert.throws(() => loadConfig({ ...tmp.paths, config: yes }), /reflection\.bitcoin must be true or false/);
	assert.deepEqual(plain.heartbeat, { enabled: false, everyMinutes: 60, chattingMinutes: 15 }, "off unless configured");
	assert.deepEqual(plain.looseEnds, { enabled: false, at: "20:30" }, "the evening check is off unless configured");
	assert.deepEqual(loadConfig({ ...tmp.paths, config: await layer("evening", { looseEnds: { enabled: true, at: "19:45" } }) }).looseEnds, { enabled: true, at: "19:45" });
	const pm = await layer("pm", { looseEnds: { enabled: true, at: "8:30pm" } });
	assert.throws(() => loadConfig({ ...tmp.paths, config: pm }), /looseEnds\.at must be HH:MM/);
	assert.equal(plain.recall.enabled, false, "Recall's waiting view is off unless configured");
	assert.equal(plain.recall.root, join(process.env.HOME || homedir(), ".local/share/recall/archive"), "the default archive is under the home directory");
	const recall = loadConfig({ ...tmp.paths, config: await layer("recall", { recall: { enabled: true, days: 1 } }) }).recall;
	assert.deepEqual({ ...recall, root: "" }, { enabled: true, command: "recall", root: "", days: 1 });
	const forever = await layer("forever", { recall: { days: 365 } });
	assert.throws(() => loadConfig({ ...tmp.paths, config: forever }), /recall\.days/);
	assert.equal(plain.signIns, undefined, "no sign-in news unless configured");
	assert.deepEqual(loadConfig({ ...tmp.paths, config: await layer("signins", { signIns: { file: "/s/sign-ins.json" } }) }).signIns, { file: "/s/sign-ins.json" });
	const nowhere = await layer("nowhere", { signIns: {} });
	assert.throws(() => loadConfig({ ...tmp.paths, config: nowhere }), /signIns\.file/);
	assert.equal(plain.patter.openAfterSeconds, 8);
	const tuned = loadConfig({ ...tmp.paths, config: await layer("tuned", { herdr: { allowPrompt: false }, rhythm: { sleep: "00:30" }, heartbeat: { enabled: true, everyMinutes: 30 }, patter: { openAfterSeconds: 15 } }) });
	assert.equal(tuned.herdr.allowPrompt, false, "an explicit opt-out is preserved");
	assert.deepEqual(tuned.rhythm, { wake: "05:00", quiet: "22:00", sleep: "00:30" }, "an override keeps the other defaults");
	assert.deepEqual(tuned.heartbeat, { enabled: true, everyMinutes: 30, chattingMinutes: 15 });
	assert.equal(tuned.patter.openAfterSeconds, 15);
	const late = await layer("late", { rhythm: { quiet: "10pm" } });
	assert.throws(() => loadConfig({ ...tmp.paths, config: late }), /rhythm\.quiet must be HH:MM/);
	const old = await layer("old", { reflection: { start: "03:00" } });
	assert.throws(() => loadConfig({ ...tmp.paths, config: old }), /runs from rhythm\.sleep to rhythm\.wake/);
	const eager = await layer("eager", { heartbeat: { everyMinutes: 1 } });
	assert.throws(() => loadConfig({ ...tmp.paths, config: eager }), /heartbeat\.everyMinutes/);
	const forgetful = await layer("forgetful", { reflection: { recentDays: -1 } });
	assert.throws(() => loadConfig({ ...tmp.paths, config: forgetful }), /reflection\.recentDays/);
	const defaults = loadConfig({ ...tmp.paths, config: await layer("defaults", { dispatch: { hosts: ["kit", "cog"], host: "kit", agent: "pi" } }) });
	assert.deepEqual(defaults.dispatch, { hosts: ["kit", "cog"], host: "kit", agent: "pi" });
	const roster = loadConfig({ ...tmp.paths, config: await layer("roster", { dispatch: { hosts: ["kit"], roster: ["bolt", "sprocket"] } }) });
	assert.deepEqual(roster.dispatch.roster, ["bolt", "sprocket"]);
	const badClankers = await layer("badroster", { dispatch: { hosts: ["kit"], roster: "bolt" } });
	assert.throws(() => loadConfig({ ...tmp.paths, config: badClankers }), /dispatch\.roster must be a list/);
	const spaced = await layer("spaced", { dispatch: { hosts: ["kit"], agent: "pi claude" } });
	assert.throws(() => loadConfig({ ...tmp.paths, config: spaced }), /dispatch\.agent must be a plain name/);
	const agents = loadConfig({ ...tmp.paths, config: await layer("agents", { dispatch: { hosts: ["kit"], agent: "pi", agents: ["pi", "claude"] } }) });
	assert.deepEqual(agents.dispatch.agents, ["pi", "claude"]);
	const outside = await layer("outside", { dispatch: { hosts: ["kit"], agent: "codex", agents: ["pi", "claude"] } });
	assert.throws(() => loadConfig({ ...tmp.paths, config: outside }), /dispatch\.agent must be one of dispatch\.agents/);
	const empty = await layer("empty", { dispatch: { hosts: ["kit"], agents: [] } });
	assert.throws(() => loadConfig({ ...tmp.paths, config: empty }), /dispatch\.agents must be a list of plain names/);
	const improve = loadConfig({ ...tmp.paths, config: await layer("improve", { dispatch: { hosts: ["kit"], agents: ["pi", "claude"], improve: { file: "projects/june/june.org", agent: "claude" } } }) });
	assert.deepEqual(improve.dispatch.improve, { file: "projects/june/june.org", agent: "claude" });
	for (const [name, bad, message] of [
		["improve-file", { file: "june.txt" }, /dispatch\.improve\.file must be an Org file/],
		["improve-agent", { file: "june.org", agent: "claude" }, /dispatch\.improve\.agent must be one of dispatch\.agents/],
		["improve-host", { file: "june.org", host: "lux" }, /dispatch\.improve\.host must be one of dispatch\.hosts/],
	] as const) {
		const dir = await layer(name, { dispatch: { hosts: ["kit"], improve: bad } });
		assert.throws(() => loadConfig({ ...tmp.paths, config: dir }), message);
	}
	const settle = loadConfig({ ...tmp.paths, config: await layer("settle", { dispatch: { hosts: ["kit"], settle: 90 } }) });
	assert.equal(settle.dispatch.settle, 90);
	const negative = await layer("negative", { dispatch: { hosts: ["kit"], settle: -1 } });
	assert.throws(() => loadConfig({ ...tmp.paths, config: negative }), /dispatch\.settle must be whole seconds/);
	const fortnightly = await layer("fortnightly", { reflection: { periods: ["week", "fortnight"] } });
	assert.throws(() => loadConfig({ ...tmp.paths, config: fortnightly }), /reflection\.periods may hold only week, month, quarter, year/);
	assert.deepEqual(plain.situation, { calendars: [], homeAssistant: { people: [], pollSeconds: 300 } });
	const placed = loadConfig({ ...tmp.paths, config: await layer("placed", { situation: { calendars: ["~/org/calendar/family.org"], homeAssistant: { people: ["person.alex"] } } }) });
	assert.equal(placed.situation.calendars[0], join(process.env.HOME!, "org/calendar/family.org"), "calendar paths expand ~");
	assert.deepEqual(placed.situation.homeAssistant, { people: ["person.alex"], pollSeconds: 300 });
	const nobody = await layer("nobody", { situation: { homeAssistant: { people: ["alex"] } } });
	assert.throws(() => loadConfig({ ...tmp.paths, config: nobody }), /person\.\* entity ids/);
	const silent = await layer("silent", { patter: { gapsSeconds: [] } });
	assert.throws(() => loadConfig({ ...tmp.paths, config: silent }), /patter\.gapsSeconds/);
});

test("dispatch commands select executables, not agent types or shell snippets", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const config = async (commands?: unknown) => {
		await writeFile(join(tmp.paths.config, "config.json"), JSON.stringify({
			model: { chat: { provider: "p", modelId: "m" } }, dispatch: { commands },
		}));
		return loadConfig(tmp.paths, {});
	};
	assert.equal((await config()).dispatch.commands, undefined);
	assert.deepEqual((await config({ claude: "claude-auto", pi: "/opt/workers/pi" })).dispatch.commands,
		{ claude: "claude-auto", pi: "/opt/workers/pi" });
	assert.deepEqual((await config({})).dispatch.commands, {});
	for (const commands of [null, [], "claude-auto", { gemini: "gemini" }, { claude: 1 }, { claude: "" },
		{ claude: "claude-auto --explain" }, { claude: "claude;true" }, { claude: "./claude" },
		{ claude: "--help" }, { claude: "/" }, { claude: "claude\n" }]) {
		await assert.rejects(config(commands), /dispatch\.commands must map/);
	}
});

test("the templates load: the example config is valid, and the identity files are where June looks for them", () => {
	const templates = join(import.meta.dirname, "..", "templates");
	const config = loadConfig({ ...paths({}), config: templates, data: templates }, {});
	assert.equal(config.heartbeat.enabled, true);
	assert.deepEqual(config.looseEnds, { enabled: true, at: "20:30" });
	assert.equal(config.soulFile, join(templates, "SOUL.org"));
	assert.equal(config.heartbeatFile, join(templates, "HEARTBEAT.org"));
	for (const file of ["SOUL.org", "MEMORY.org", "HEARTBEAT.org"]) assert.match(readFileSync(join(templates, file), "utf8"), /^#\+TITLE: /);
});

test("June's prompts and tools name the configured user, and the code names nobody", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	await writeFile(join(tmp.dir, "SOUL.org"), "* June\n");
	let request = "";
	const faux = fauxProvider();
	faux.setResponses([
		(ctx) => {
			request = JSON.stringify(ctx);
			return fauxAssistantMessage("hi");
		},
	]);
	const daemon = await openTestDaemon({
		...tmp,
		faux,
		config: { user: { name: "Robin" }, soulFile: join(tmp.dir, "SOUL.org"), memoryFile: join(tmp.dir, "MEMORY.org"), journalFile: join(tmp.dir, "JOURNAL.org"), heartbeatFile: join(tmp.dir, "HEARTBEAT.org"), dispatch: { hosts: ["kit"] } },
	});
	t.after(() => daemon.close());
	await ask(tmp.paths.socket, "hello");
	assert.match(request, /Robin's/, "the name reaches her prompt");
	assert.doesNotMatch(request, /\$\{\s*[uU]ser\(\)\s*\}/, "no placeholder left uninterpolated");
	assert.doesNotMatch(request, /\bJon\b/, "nobody's real name in the code's own text");
	for (const file of ["SOUL.org", "MEMORY.org", "HEARTBEAT.org", "config.json", "AGENTS.md"])
		assert.doesNotMatch(readFileSync(join(import.meta.dirname, "..", "templates", file), "utf8"), /\bJon\b/, `templates/${file} names nobody`);
});

test("june init creates missing personal files from the templates with the name filled in, and keeps existing ones", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const dirs = { config: join(tmp.dir, "config"), data: join(tmp.dir, "data") };
	await mkdir(dirs.data);
	await writeFile(join(dirs.data, "MEMORY.org"), "mine\n");
	const results = init(dirs, "Robin");
	assert.deepEqual(
		results.map((r) => [r.path.slice(tmp.dir.length + 1), r.created]),
		[["data/SOUL.org", true], ["data/MEMORY.org", false], ["data/HEARTBEAT.org", true], ["config/config.json", true], ["config/AGENTS.md", true]],
	);
	const agents = readFileSync(join(dirs.config, "AGENTS.md"), "utf8");
	assert.match(agents, /Ask Robin before destructive/);
	assert.match(agents, /under `~\/org` are the authority/, "the Org root from config.json");
	assert.doesNotMatch(agents, /\{\{\w+\}\}/, "every placeholder filled");
	const soul = readFileSync(join(dirs.data, "SOUL.org"), "utf8");
	assert.match(soul, /^You are June, Robin's personal assistant/m);
	assert.doesNotMatch(soul, /\{\{name\}\}/, "every placeholder filled");
	assert.equal(readFileSync(join(dirs.data, "MEMORY.org"), "utf8"), "mine\n", "an existing file is never touched");
	assert.equal(JSON.parse(readFileSync(join(dirs.config, "config.json"), "utf8")).user.name, "Robin");
	assert.throws(() => init(dirs, " "), /a name is needed/);
});

test("june init names the Org root an existing config.json sets in the starter AGENTS.md", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const dirs = { config: join(tmp.dir, "config"), data: join(tmp.dir, "data") };
	await mkdir(dirs.config);
	await writeFile(join(dirs.config, "config.json"), JSON.stringify({ user: { name: "Robin" }, org: { root: "~/notes/org/" } }));
	init(dirs, "Robin");
	const agents = readFileSync(join(dirs.config, "AGENTS.md"), "utf8");
	assert.match(agents, /`~\/notes\/org\/projects\/<project>\/<project>\.org`/);
	assert.doesNotMatch(agents, /~\/org\b/);
});

test("a model that sends no response headers for a minute is given up on, so the harness retries it", () => {
	assert.equal(createSettings().stream?.timeoutMs, 60_000);
	assert.equal(createSettings({ contextCap: 1000, contextWindow: 4000 }).stream?.timeoutMs, 60_000);
});

test("each configured model compacts at the cap against its own window, not the chat model's", () => {
	const settings = createSettings({ contextCap: 200_000, contextWindow: 500_000, windows: { "p/chat": 500_000, "p/focus": 272_000, "p/small": 128_000 } });
	assert.equal(settings.compaction?.reserveTokens, 300_000);
	assert.equal(settings.compaction?.modelOverrides?.["p/chat"]?.reserveTokens, 300_000);
	assert.equal(settings.compaction?.modelOverrides?.["p/focus"]?.reserveTokens, 72_000, "a 272K model compacts at 200K, not before every request");
	assert.equal(settings.compaction?.modelOverrides?.["p/small"]?.reserveTokens, 16_384, "a model under the cap keeps pi-durable's default reserve");
	assert.equal(createSettings({ contextCap: 200_000, contextWindow: 128_000, windows: { "p/focus": 272_000 } }).compaction, undefined);
});

test("every model the registry knows gets its own window, so one switched to at runtime compacts at the cap too", () => {
	const listed = [
		{ provider: "p", id: "chat", contextWindow: 500_000 },
		{ provider: "p", id: "runtime", contextWindow: 272_000 },
		{ provider: "p", id: "unsized", contextWindow: 0 },
	];
	const registry = {
		getModels: () => listed as never,
		getModel: (provider: string, id: string) => (provider === "q" && id === "hidden" ? ({ provider, id, contextWindow: 128_000 } as never) : (listed.find((m) => m.provider === provider && m.id === id) as never)),
	};
	const windows = modelWindows({ chat: { provider: "p", modelId: "chat", thinkingLevel: "off" }, focus: { provider: "q", modelId: "hidden", thinkingLevel: "off" } }, registry);
	assert.deepEqual(windows, { "p/chat": 500_000, "p/runtime": 272_000, "q/hidden": 128_000 });
	assert.equal(createSettings({ contextCap: 200_000, contextWindow: 500_000, windows }).compaction?.modelOverrides?.["p/runtime"]?.reserveTokens, 72_000);
});

test("a deadline without a time reminds at 09:00 unless the config names another time, or null for none", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const dirs = paths({ JUNE_CONFIG_DIR: join(tmp.dir, "config"), JUNE_DATA_DIR: join(tmp.dir, "data"), JUNE_STATE_DIR: join(tmp.dir, "state") });
	await mkdir(dirs.config, { recursive: true });
	const write = (reminders?: unknown) => writeFile(join(dirs.config, "config.json"), JSON.stringify({ model: { chat: { provider: "p", modelId: "m" } }, ...(reminders === undefined ? {} : { reminders }) }));
	await write();
	assert.deepEqual(loadConfig(dirs, {}).reminders, { dateOnly: "09:00" });
	await write({ dateOnly: "07:30" });
	assert.deepEqual(loadConfig(dirs, {}).reminders, { dateOnly: "07:30" });
	await write({ dateOnly: null });
	assert.deepEqual(loadConfig(dirs, {}).reminders, { dateOnly: null });
	for (const bad of ["9am", "25:00", 9]) {
		await write({ dateOnly: bad });
		assert.throws(() => loadConfig(dirs, {}), /reminders.dateOnly must be HH:MM/);
	}
});

test("topology preserves legacy reachability and explicit dispatch permissions", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	await mkdir(tmp.paths.config, { recursive: true });
	const file = join(tmp.paths.config, "config.json");
	const base = { model: { chat: { provider: "p", modelId: "m" } } };
	const write = (extra: object) => writeFile(file, JSON.stringify({ ...base, ...extra }));
	await write({});
	const local = loadConfig(tmp.paths, {});
	assert.equal(local.daemonHost, undefined);
	assert.deepEqual(local.herdr.hosts, {});
	assert.deepEqual(local.dispatch.hosts, []);
	const herdr = { host: "relay", hosts: { old: { ssh: "old-alias" } } };
	await write({ herdr, dispatch: { hosts: ["old"] } });
	assert.deepEqual(loadConfig(tmp.paths, {}).herdr.hosts, herdr.hosts);
	const topology = {
		hosts: { relay: {}, ridge: { ssh: "june@ridge-alias" } },
		daemonHost: "ridge", daemonUrl: "wss://assistant.example/", zone: "Asia/Tokyo",
	};
	await write({ topology, herdr, dispatch: { hosts: [] } });
	assert.deepEqual(loadConfig(tmp.paths, {}).topology, topology);
	assert.deepEqual(loadConfig(tmp.paths, {}).herdr.hosts, { ridge: { ssh: "june@ridge-alias" } });
	assert.deepEqual(loadConfig(tmp.paths, {}).dispatch.hosts, []);
	assert.equal(loadConfig(tmp.paths, {}).daemonHost, "ridge");
	assert.equal(loadConfig(tmp.paths, { JUNE_DAEMON_HOST: "legacy-target" }).daemonHost, "legacy-target");
	for (const invalid of [{ zone: "Invalid/Zone" }, { zone: "../UTC" }, { hosts: { ridge: { ssh: "-oProxyCommand=false" } } }, { daemonUrl: "https://example.org/" }]) {
		await write({ topology: invalid });
		assert.throws(() => loadConfig(tmp.paths, {}), /topology/);
	}
});
