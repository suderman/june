// Paths and runtime configuration, in XDG directories. The config directory holds config.json and AGENTS.md, which
// `june harness apply` copies there from ~/.agents; the data directory holds what June keeps herself: SOUL.org, MEMORY.org,
// and JOURNAL.org. Machine plumbing comes from the environment June's Home Manager module sets: JUNE_DAEMON_HOST,
// JUNE_REMOTE_PORT, and TELEGRAM_ALLOWED_USERS beside the bot token.
import { daemonAddressOf } from "../shared/daemon-address.ts";
import { existsSync, readFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join, resolve } from "node:path";
import { LAUNCHABLE_HARNESSES, type HarnessName } from "../shared/harnesses.mjs";
import { DIGEST, type Period } from "./journal.ts";

export type HerdrHost = { readonly ssh?: string };

export type ModelChoice = { readonly provider: string; readonly modelId: string; readonly thinkingLevel: string };

export type Config = {
	/** The person June serves; her prompts use the name. Without one she says "the user". */
	readonly user: { readonly name?: string };
	/** June's three modes, and the model that picks her face. Focus, patter, and expression take the provider they leave out from chat. */
	readonly model: {
		/** Everyday conversation, and where every conversation starts. */
		readonly chat: ModelChoice;
		/** Careful heads-down work; effort defaults to chat's. */
		readonly focus?: ModelChoice;
		/** The cheap model that keeps the user company during long waits; thinking defaults to medium, which keeps its planning out of the line. */
		readonly patter?: ModelChoice;
		/** The model that picks June's face for each reply (expression.ts); without one, no faces are picked. The 2026-11 trial favoured chat's. */
		readonly expression?: ModelChoice;
		/** The cheap model that guesses what the user will say next to a resting session (suggest.ts); patter's, at low effort, without one. */
		readonly suggest?: ModelChoice;
	};
	/** Pi's models.json, read for the configured provider so codex-lb is defined in one place. */
	readonly providersFile: string;
	/** dotenv files read for provider keys at startup; values never reach the model. Empty under systemd. */
	readonly envFiles: readonly string[];
	readonly contextCap: number;
	/** SOUL.org from the data directory when it exists, MEMORY.org and JOURNAL.org beside it (maybe not yet made). */
	readonly soulFile: string | undefined;
	readonly memoryFile: string | undefined;
	/** JOURNAL.org beside SOUL.org: June's dated record of the user and their days together. */
	readonly journalFile: string | undefined;
	/** HEARTBEAT.org beside SOUL.org: what June watches for between conversations, in the user's words. */
	readonly heartbeatFile: string | undefined;
	/** MOOD.org beside SOUL.org: how June woke up feeling, replaced whole by the nightly reflection. */
	readonly moodFile: string | undefined;
	/** SELF.org beside SOUL.org: June's own account of who she has become, revised by the month's reflection. */
	readonly selfFile: string | undefined;
	/** OPEN.org beside SOUL.org: what June told the user she would do and has not finished, kept with her own tools. */
	readonly openFile: string | undefined;
	/** AGENTS.md from the config directory, when it exists. */
	readonly instructionsFile: string | undefined;
	/** The host that runs the daemon; elsewhere the client commands run there over SSH. */
	readonly daemonHost: string | undefined;
	readonly topology?: Topology;
	readonly skillDirs: readonly string[];
	readonly org: {
		readonly root: string;
		readonly agendaFiles: string;
		/** The user's rolodex, one heading per person. */
		readonly people: string;
		/** Files under the root that another program rebuilds, such as the Asana mirror: June's boards may set a heading
		 * there to TODO or DONE (which the mirror may sync back) and edit nothing else, and agents may not edit them.
		 * feeds/asana.org without it; see protectedFiles. */
		readonly protected?: readonly string[];
	};
	/**
	 * Hosts June may queue AUTO tasks for; empty turns the dispatch tools off. `host` and `agent` are the defaults the
	 * dispatcher writes into an AUTO task's drawer when it lacks them and no tag names one: `host` defaults to the first
	 * of `hosts`, `agent` to pi. `agents` are the ones June may choose for a task, `agent` alone without it. `settle` is
	 * how many seconds a heading the user typed must stay unchanged before the dispatcher launches it (120 without it).
	 * `improve` turns on june_improve: the Org file under the root its tasks go in, with optional defaults for the worker
	 * and host. Without those defaults it uses `dispatch.agent` and the local `herdr.host`.
	 */
	readonly dispatch: {
		readonly hosts: readonly string[];
		readonly host?: string;
		readonly agent?: string;
		readonly agents?: readonly string[];
		/** Executable overrides for AUTO workers, resolved on the launching host. */
		readonly commands?: Readonly<Partial<Record<HarnessName, string>>>;
		readonly settle?: number;
		readonly improve?: { readonly file: string; readonly agent?: string; readonly host?: string };
		/** Clankers (clankers/ beside SOUL.org) a task with no AGENT, AGENTS or agent tag goes to, in order; read by the dispatcher. */
		readonly roster?: readonly string[];
	};
	readonly herdr: {
		/** This machine's name, as Org host tags and herdr: links use it. */
		readonly host: string;
		/** Other machines, read natively when this hc core has them added, else over SSH. */
		readonly hosts: Readonly<Record<string, HerdrHost>>;
		readonly allowPrompt: boolean;
	};
	readonly telegram?: { readonly tokenEnv: string; readonly allowedUserIds: readonly number[] };
	/** The WebSocket listener on 127.0.0.1, from JUNE_REMOTE_PORT; none without it. Port 0 picks a free one, for tests. */
	readonly remote?: { readonly port: number };
	/**
	 * The user's day, in local "HH:MM": heartbeats run from `wake` until `quiet`, when they no longer want to be bothered even
	 * if he is up, and the nightly reflection runs from `sleep`, when he is surely asleep, until `wake`.
	 */
	readonly rhythm: { readonly wake: string; readonly quiet: string; readonly sleep: string };
	/**
	 * The phone's reminders from the agenda (android Reminders.kt). `dateOnly` is the local "HH:MM" a deadline without a
	 * time reminds on its day, or null for none; timed entries remind at their time.
	 */
	readonly reminders?: { readonly dateOnly: string | null };
	/** The nightly pass over the day's journal and memory, in the rhythm's sleep hours. */
	readonly reflection: {
		readonly enabled: boolean;
		/** Minutes the user must have been quiet before it runs; until then it waits, up to `rhythm.wake`. */
		readonly quietMinutes: number;
		/** How many recent days' "Day's end" entries June sees in her prompt; 0 shows none. */
		readonly recentDays: number;
		/** The longer digests written after the nightly pass on each period's last day, such as ["week", "month"]. */
		readonly periods: readonly Period[];
		/** Fetch bitcoin's price and its day and week change for the nightly mood, since the user follows it; off by default. */
		readonly bitcoin?: boolean;
	};
	/** June's periodic private check on the moment, which she may turn into a message to the user, or not. */
	readonly heartbeat: {
		readonly enabled: boolean;
		readonly everyMinutes: number;
		/** The user wrote this recently: they are chatting, so raising something is just her next line. */
		readonly chattingMinutes: number;
	};
	/**
	 * June's evening check for loose ends: once a day from `at`, local "HH:MM", until `rhythm.quiet`, she asks about a few
	 * things from the day whose outcome she never heard, so the nightly reflection can close the day; off by default.
	 */
	readonly looseEnds: { readonly enabled: boolean; readonly at: string };
	/**
	 * June's promises (src/open.ts): her own list of what she said she would do, and a pass around the clock that keeps
	 * it moving. An item yours to move gets a check `settleMinutes` after it changes, then every `everyMinutes`; one
	 * waiting outside every `outsideHours`; after `maxTries` checks without progress it is stuck and waits for the morning.
	 * On, her notices at night stop alerting the user, so the watch tells her news at any hour; off by default.
	 */
	readonly open: { readonly enabled: boolean; readonly settleMinutes: number; readonly everyMinutes: number; readonly outsideHours: number; readonly maxTries: number };
	/**
	 * June's nightly Syncthing check: once a day from `at`, local "HH:MM", until `rhythm.quiet`, the org-conflicts skill's
	 * command retires conflict copies under the Org root that add nothing, and she reconciles the rest; off by default.
	 */
	readonly conflicts: { readonly enabled: boolean; readonly at: string };
	/** New mail for the heartbeat, from a notmuch query; accounts name each maildir folder, such as {"work": "work"}. */
	readonly mail: { readonly enabled: boolean; readonly query: string; readonly accounts: Readonly<Record<string, string>> };
	/**
	 * Conversations waiting on the user for the heartbeat, from Recall's `waiting` view: `command` run with `--root` and
	 * `--days`, on the host that holds the archive; off by default.
	 */
	readonly recall: { readonly enabled: boolean; readonly command: string; readonly root: string; readonly days: number };
	/** The file where the agent browser's keep-alive writes sign-ins it lost, told once each in a heartbeat (src/sign-ins.ts); off without one. */
	readonly signIns?: { readonly file: string };
	/** Dispatched tasks June did not queue, on `dispatch.hosts`: news reaches her in waking hours, at most every `gapMinutes`. */
	readonly watch: { readonly enabled: boolean; readonly gapMinutes: number };
	/**
	 * Run-log subscriptions (src/subscriptions.ts): off (the default, the follow and watch tell all task news), shadow
	 * (also note what the subscriptions would tell, telling nothing more), or on (they tell this host's run news).
	 */
	readonly subscriptions?: { readonly mode: "off" | "shadow" | "on" };
	/** Replies meant for the phone, pushed to this ntfy topic's URL while the app is closed (src/ntfy.ts); off without one. */
	readonly ntfy?: { readonly url: string };
	/** The "now" prompt section: calendars read for today and tomorrow, and Home Assistant people (with HASS_URL and HASS_TOKEN). */
	readonly situation: {
		readonly calendars: readonly string[];
		readonly homeAssistant: { readonly people: readonly string[]; readonly weather?: string; readonly pollSeconds: number };
	};
	/** When patter speaks during a wait. */
	readonly patter: {
		/** A run busy this long is a wait; a brief or focus starts one at once. */
		readonly openAfterSeconds: number;
		/** Pauses between lines; the last repeats. */
		readonly gapsSeconds: readonly number[];
	};
};

export type Paths = {
	/** config.json and AGENTS.md. */
	readonly config: string;
	/** SOUL.org, MEMORY.org, and JOURNAL.org. */
	readonly data: string;
	readonly state: string;
	readonly runtime: string;
	readonly socket: string;
	readonly database: string;
};

const home = () => process.env.HOME || homedir();

export function expandHome(path: string): string {
	if (path === "~") return home();
	return path.startsWith("~/") ? join(home(), path.slice(2)) : resolve(path);
}

function xdg(name: string, fallback: string): string {
	const value = process.env[name];
	return value && value.startsWith("/") ? value : join(home(), fallback);
}

export function paths(env: NodeJS.ProcessEnv = process.env): Paths {
	const config = env.JUNE_CONFIG_DIR ?? join(xdg("XDG_CONFIG_HOME", ".config"), "june");
	const data = env.JUNE_DATA_DIR ?? join(xdg("XDG_DATA_HOME", ".local/share"), "june");
	const state = env.JUNE_STATE_DIR ?? join(xdg("XDG_STATE_HOME", ".local/state"), "june");
	const runtime = env.JUNE_RUNTIME_DIR ?? join(env.XDG_RUNTIME_DIR ?? join(state, "run"), "june");
	return {
		config,
		data,
		state,
		runtime,
		socket: env.JUNE_SOCKET ?? join(runtime, "june.sock"),
		database: join(state, "june.sqlite"),
	};
}

const DEFAULTS = {
	providersFile: "~/.pi/agent/models.json",
	envFiles: [] as string[],
	contextCap: 200_000,
	skillDirs: [] as string[],
	org: { root: "~/org", agendaFiles: "~/.local/state/org-dispatch/agenda-files", people: "~/org/areas/people.org", protected: ["feeds/asana.org"] as string[] },
	herdr: { hosts: {}, allowPrompt: true },
	rhythm: { wake: "05:00", quiet: "22:00", sleep: "01:00" },
	reminders: { dateOnly: "09:00" as string | null },
	reflection: { enabled: true, quietMinutes: 60, recentDays: 3, periods: ["week", "month", "quarter", "year"], bitcoin: false },
	heartbeat: { enabled: false, everyMinutes: 60, chattingMinutes: 15 },
	looseEnds: { enabled: false, at: "20:30" },
	open: { enabled: false, settleMinutes: 5, everyMinutes: 60, outsideHours: 4, maxTries: 3 },
	conflicts: { enabled: false, at: "00:30" },
	mail: { enabled: false, query: "tag:inbox and tag:unread", accounts: {} as Record<string, string> },
	recall: { enabled: false, command: "recall", root: "~/.local/share/recall/archive", days: 2 },
	watch: { enabled: false, gapMinutes: 10 },
	patter: { openAfterSeconds: 8, gapsSeconds: [25, 25, 25, 40, 60, 90, 120, 180] },
	situation: { calendars: [] as string[], homeAssistant: { people: [] as string[], pollSeconds: 300 } },
};

/** config.json, without defaults or checks; {} when it does not exist. */
export function readConfigFile(p: Paths): Record<string, any> {
	const file = join(p.config, "config.json");
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
		throw new Error(`${file}: ${(error as Error).message}`);
	}
}

/** Runtime addresses and Org wall time. Nix still enables the services. */
export type Topology = {
	hosts?: Readonly<Record<string, HerdrHost>>;
	daemonHost?: string;
	daemonUrl?: string;
	zone?: string;
};

export function topologyOf(raw: unknown): Topology {
	const topology = daemonAddressOf(raw);
	const { hosts, zone } = topology as Record<string, unknown>;
	const name = /^[a-z0-9][a-z0-9-]*$/;
	if (hosts !== undefined && (!hosts || typeof hosts !== "object" || Array.isArray(hosts) ||
		Object.entries(hosts).some(([key, value]) => !name.test(key) ||
			!value || typeof value !== "object" || Array.isArray(value) ||
			(value.ssh !== undefined && (typeof value.ssh !== "string" || !/^[A-Za-z0-9_][A-Za-z0-9_.@:%+\-]*$/.test(value.ssh))))))
		throw new Error("topology.hosts must map plain host names to objects with optional SSH destinations");
	if (zone !== undefined) {
		if (typeof zone !== "string" || !/^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)*$/.test(zone))
			throw new Error("topology.zone must be an IANA time zone");
		try { new Intl.DateTimeFormat("en", { timeZone: zone }); }
		catch { throw new Error(`Unknown topology.zone ${zone}`); }
	}
	return topology as Topology;
}

/** The Home Manager value or shell override keeps its existing precedence. */
export const daemonHost = (env: NodeJS.ProcessEnv = process.env, topology?: Topology) => env.JUNE_DAEMON_HOST?.trim() || topology?.daemonHost;

/** A config's protected files, feeds/asana.org when it names none. */
export const PROTECTED_DEFAULT: readonly string[] = ["feeds/asana.org"];
export const protectedOf = (org: Config["org"]): readonly string[] => org.protected ?? PROTECTED_DEFAULT;

/** org.protected: paths relative to the Org root, one line each. */
function protectedFiles(value: unknown): string[] {
	if (!Array.isArray(value) || value.some((f) => typeof f !== "string" || f.trim() === "" || f.startsWith("/") || f.includes("..") || /[\n:]/.test(f))) {
		throw new Error("org.protected must list files relative to org.root, such as \"feeds/asana.org\"");
	}
	return value.map((f: string) => f.trim());
}

/** The protected files config.json names, as loadConfig reads them, for commands that need no model, such as june host. */
export const protectedInFile = (p: Paths): readonly string[] => protectedFiles({ ...DEFAULTS.org, ...readConfigFile(p).org }.protected);

/** config.json over the defaults, with the machine's settings from the environment. */
export function loadConfig(p: Paths = paths(), env: NodeJS.ProcessEnv = process.env): Config {
	const raw = readConfigFile(p);
	const file = join(p.config, "config.json");
	if (!raw.model?.chat?.provider || !raw.model?.chat?.modelId) throw new Error(`No model.chat configured in ${file}`);
	// Telegram's settings come from the environment, for the bridge (`june telegram`); a telegram block here is ignored.
	for (const key of ["daemonHost"]) if (key in raw) throw new Error(`${file}: ${key} now comes from the Home Manager module, not config.json`);
	const allowed = (env.TELEGRAM_ALLOWED_USERS ?? "").split(/[\s,]+/).filter(Boolean);
	if (allowed.some((id) => !/^\d+$/.test(id))) throw new Error("TELEGRAM_ALLOWED_USERS must be numeric user ids, separated by commas");
	const port = env.JUNE_REMOTE_PORT?.trim();
	if (port && !(/^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= 65535)) throw new Error("JUNE_REMOTE_PORT must be a port number, 1 to 65535");
	const herdr = { ...DEFAULTS.herdr, ...raw.herdr };
	const topology = topologyOf(raw.topology);
	const here = herdr.host ?? shortHostname();
	const org = { ...DEFAULTS.org, ...raw.org };
	return {
		user: raw.user?.name ? { name: String(raw.user.name) } : {},
		model: withModes(raw.model),
		providersFile: expandHome(raw.providersFile ?? DEFAULTS.providersFile),
		envFiles: (raw.envFiles ?? DEFAULTS.envFiles).map(expandHome),
		contextCap: raw.contextCap ?? DEFAULTS.contextCap,
		...promptFiles(p),
		daemonHost: daemonHost(env, topology),
		topology,
		skillDirs: (raw.skillDirs ?? DEFAULTS.skillDirs).map(expandHome),
		org: { root: expandHome(org.root), agendaFiles: expandHome(org.agendaFiles), people: expandHome(org.people), protected: protectedFiles(org.protected) },
		dispatch: dispatch(raw.dispatch),
		herdr: {
			// hc takes its session from HC_SESSION; an old herdr.session setting is ignored.
			host: here,
			hosts: topology.hosts === undefined ? herdr.hosts : Object.fromEntries(Object.entries(topology.hosts).filter(([host]) => host !== here)),
			allowPrompt: herdr.allowPrompt === true,
		},
		rhythm: rhythm({ ...DEFAULTS.rhythm, ...raw.rhythm }),
		reminders: reminders({ ...DEFAULTS.reminders, ...raw.reminders }),
		reflection: reflection({ ...DEFAULTS.reflection, ...raw.reflection }),
		heartbeat: heartbeat({ ...DEFAULTS.heartbeat, ...raw.heartbeat }),
		looseEnds: daily("looseEnds", { ...DEFAULTS.looseEnds, ...raw.looseEnds }),
		open: open({ ...DEFAULTS.open, ...raw.open }),
		conflicts: daily("conflicts", { ...DEFAULTS.conflicts, ...raw.conflicts }),
		mail: mail({ ...DEFAULTS.mail, ...raw.mail }),
		recall: recall({ ...DEFAULTS.recall, ...raw.recall }),
		watch: watch({ ...DEFAULTS.watch, ...raw.watch }),
		...(raw.subscriptions !== undefined ? { subscriptions: subscriptions(raw.subscriptions) } : {}),
		...(raw.signIns !== undefined ? { signIns: signIns(raw.signIns) } : {}),
		...(raw.ntfy !== undefined ? { ntfy: ntfy(raw.ntfy) } : {}),
		patter: patterTiming({ ...DEFAULTS.patter, ...raw.patter }),
		situation: situation(raw.situation ?? {}),
		// Telegram is on where the module names who may use it; the token sits beside the ids in June's secret.
		...(port ? { remote: { port: Number(port) } } : {}),
		...(allowed.length > 0 ? { telegram: { tokenEnv: "TELEGRAM_BOT_TOKEN", allowedUserIds: allowed.map(Number) } } : {}),
	};
}

function withModes({ chat: given, focus, patter, expression, suggest }: Record<string, any>): Config["model"] {
	for (const [name, mode] of Object.entries({ focus, patter, expression, suggest })) if (mode !== undefined && !mode.modelId) throw new Error(`model.${name} needs a modelId`);
	const chat = { thinkingLevel: "medium", ...given };
	return {
		chat,
		...(focus ? { focus: { provider: chat.provider, thinkingLevel: chat.thinkingLevel, ...focus } } : {}),
		...(patter ? { patter: { provider: chat.provider, thinkingLevel: "medium", ...patter } } : {}),
		...(expression ? { expression: { provider: chat.provider, thinkingLevel: chat.thinkingLevel, ...expression } } : {}),
		// Without its own, suggestions take patter's model, at low effort.
		...(suggest ?? patter ? { suggest: { provider: chat.provider, thinkingLevel: "low", ...(suggest ?? { modelId: patter.modelId, ...(patter.provider ? { provider: patter.provider } : {}) }) } } : {}),
	} as Config["model"];
}

function rhythm(given: Config["rhythm"]): Config["rhythm"] {
	for (const key of ["wake", "quiet", "sleep"] as const)
		if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(given[key])) throw new Error(`rhythm.${key} must be HH:MM, not ${given[key]}`);
	return given;
}

function reminders(given: { dateOnly: string | null }): { dateOnly: string | null } {
	if (given.dateOnly !== null && !(typeof given.dateOnly === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(given.dateOnly))) {
		throw new Error(`reminders.dateOnly must be HH:MM, or null for no reminder at a deadline without a time, not ${given.dateOnly}`);
	}
	return { dateOnly: given.dateOnly };
}

function reflection(given: Config["reflection"] & { start?: unknown; end?: unknown }): Config["reflection"] {
	if ("start" in given || "end" in given) throw new Error("reflection.start and end are gone: the reflection runs from rhythm.sleep to rhythm.wake");
	if (!Number.isInteger(given.recentDays) || given.recentDays < 0) throw new Error("reflection.recentDays must be a whole number, 0 or more");
	if (!Array.isArray(given.periods) || given.periods.some((p) => !Object.hasOwn(DIGEST, p))) throw new Error(`reflection.periods may hold only ${Object.keys(DIGEST).join(", ")}`);
	if (typeof given.bitcoin !== "boolean") throw new Error("reflection.bitcoin must be true or false");
	return given;
}

function heartbeat(given: Config["heartbeat"]): Config["heartbeat"] {
	if (!(typeof given.everyMinutes === "number" && given.everyMinutes >= 5)) throw new Error("heartbeat.everyMinutes must be 5 or more");
	if (!(typeof given.chattingMinutes === "number" && given.chattingMinutes >= 0)) throw new Error("heartbeat.chattingMinutes must be 0 or more");
	return given;
}

function open(given: Config["open"]): Config["open"] {
	if (typeof given.enabled !== "boolean") throw new Error("open.enabled must be true or false");
	for (const key of ["settleMinutes", "everyMinutes", "outsideHours", "maxTries"] as const)
		if (!(typeof given[key] === "number" && given[key] >= 1)) throw new Error(`open.${key} must be 1 or more`);
	return given;
}

/** A once-a-day check's settings: on or off, and its local "HH:MM". */
function daily(name: string, given: { enabled: boolean; at: string }): { enabled: boolean; at: string } {
	if (typeof given.enabled !== "boolean") throw new Error(`${name}.enabled must be true or false`);
	if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(given.at))) throw new Error(`${name}.at must be HH:MM, not ${given.at}`);
	return { enabled: given.enabled, at: given.at };
}

function dispatch(given: Partial<Config["dispatch"]> | undefined): Config["dispatch"] {
	const hosts = given?.hosts ?? [];
	for (const key of ["host", "agent"] as const)
		if (given?.[key] !== undefined && !(typeof given[key] === "string" && /^[a-z0-9-]+$/.test(given[key]!))) throw new Error(`dispatch.${key} must be a plain name`);
	if (given?.settle !== undefined && !(Number.isInteger(given.settle) && given.settle >= 0)) throw new Error("dispatch.settle must be whole seconds, 0 or more");
	const agents = given?.agents;
	if (agents !== undefined) {
		if (!(Array.isArray(agents) && agents.length > 0 && agents.every((agent) => typeof agent === "string" && /^[a-z0-9-]+$/.test(agent))))
			throw new Error("dispatch.agents must be a list of plain names");
		if (given?.agent !== undefined && !agents.includes(given.agent)) throw new Error("dispatch.agent must be one of dispatch.agents");
	}
	const roster = given?.roster;
	if (roster !== undefined && !(Array.isArray(roster) && roster.length > 0 && roster.every((name) => typeof name === "string" && /^[a-z0-9-]+$/.test(name))))
		throw new Error("dispatch.roster must be a list of roster agent names, such as [\"bolt\", \"sprocket\"]");
	const commands = given?.commands;
	if (commands !== undefined && (!commands || typeof commands !== "object" || Array.isArray(commands) ||
		Object.entries(commands).some(([agent, command]) => !(LAUNCHABLE_HARNESSES as readonly string[]).includes(agent) ||
			typeof command !== "string" || !/^(?:[A-Za-z0-9_][A-Za-z0-9_.+-]*|\/[A-Za-z0-9_./+-]+)$/.test(command))))
		throw new Error(`dispatch.commands must map ${LAUNCHABLE_HARNESSES.join(", ")} to executable names or absolute paths, without arguments`);
	const improve = given?.improve;
	if (improve !== undefined) {
		if (!(typeof improve?.file === "string" && improve.file.endsWith(".org"))) throw new Error("dispatch.improve.file must be an Org file");
		if (improve.agent !== undefined && !(agents ?? [given?.agent ?? "pi"]).includes(improve.agent))
			throw new Error("dispatch.improve.agent must be one of dispatch.agents");
		if (improve.host !== undefined && !hosts.includes(improve.host)) throw new Error("dispatch.improve.host must be one of dispatch.hosts");
	}
	return {
		hosts,
		...(given?.host ? { host: given.host } : {}),
		...(given?.agent ? { agent: given.agent } : {}),
		...(agents ? { agents } : {}),
		...(commands ? { commands } : {}),
		...(roster ? { roster } : {}),
		...(given?.settle !== undefined ? { settle: given.settle } : {}),
		...(improve ? { improve } : {}),
	};
}

function signIns(given: unknown): NonNullable<Config["signIns"]> {
	const file = (given as { file?: unknown } | null)?.file;
	if (typeof file !== "string" || file.trim() === "") throw new Error("signIns.file must be the path of the keep-alive's state file");
	return { file: expandHome(file) };
}

function ntfy(given: unknown): NonNullable<Config["ntfy"]> {
	const url = (given as { url?: unknown } | null)?.url;
	if (typeof url !== "string" || !/^https?:\/\/[^\s/]+\/[\w-]+$/.test(url)) throw new Error("ntfy.url must be a topic's address, such as https://ntfy.example.com/june");
	return { url };
}

function watch(given: Config["watch"]): Config["watch"] {
	if (!(typeof given.gapMinutes === "number" && given.gapMinutes >= 0)) throw new Error("watch.gapMinutes must be 0 or more");
	return given;
}

function subscriptions(given: unknown): NonNullable<Config["subscriptions"]> {
	const mode = (given as { mode?: unknown } | null)?.mode ?? "off";
	if (typeof given !== "object" || given === null || !["off", "shadow", "on"].includes(mode as string)) throw new Error("subscriptions.mode must be off, shadow or on");
	return { mode: mode as "off" | "shadow" | "on" };
}

function mail(given: Config["mail"]): Config["mail"] {
	if (typeof given.query !== "string" || given.query.trim() === "") throw new Error("mail.query must be a notmuch query");
	const accounts = given.accounts ?? {};
	if (typeof accounts !== "object" || Object.values(accounts).some((v) => typeof v !== "string")) throw new Error("mail.accounts maps maildir folders to names");
	return { enabled: given.enabled === true, query: given.query, accounts };
}

function recall(given: Config["recall"]): Config["recall"] {
	if (typeof given.command !== "string" || given.command.trim() === "") throw new Error("recall.command must name the recall command");
	if (typeof given.root !== "string" || given.root.trim() === "") throw new Error("recall.root must be the Recall archive's path");
	if (!(typeof given.days === "number" && given.days > 0 && given.days <= 30)) throw new Error("recall.days must be more than 0 and at most 30");
	return { enabled: given.enabled === true, command: given.command, root: expandHome(given.root), days: given.days };
}

function situation(given: Record<string, any>): Config["situation"] {
	const strings = (v: unknown) => Array.isArray(v) && v.every((s) => typeof s === "string" && s.trim() !== "");
	const calendars = given.calendars ?? DEFAULTS.situation.calendars;
	const homeAssistant = { ...DEFAULTS.situation.homeAssistant, ...given.homeAssistant };
	if (!strings(calendars)) throw new Error("situation.calendars must be a list of paths");
	if (!strings(homeAssistant.people) || !homeAssistant.people.every((p: string) => p.startsWith("person.")))
		throw new Error("situation.homeAssistant.people must be a list of person.* entity ids");
	if (homeAssistant.weather !== undefined && !(typeof homeAssistant.weather === "string" && homeAssistant.weather.startsWith("weather.")))
		throw new Error("situation.homeAssistant.weather must be a weather.* entity id");
	if (!(typeof homeAssistant.pollSeconds === "number" && homeAssistant.pollSeconds >= 30))
		throw new Error("situation.homeAssistant.pollSeconds must be 30 or more");
	return { calendars: calendars.map(expandHome), homeAssistant };
}

function patterTiming(given: Config["patter"]): Config["patter"] {
	const positive = (n: unknown) => typeof n === "number" && n > 0;
	if (!positive(given.openAfterSeconds)) throw new Error("patter.openAfterSeconds must be a positive number");
	if (!Array.isArray(given.gapsSeconds) || given.gapsSeconds.length === 0 || !given.gapsSeconds.every(positive))
		throw new Error("patter.gapsSeconds must be a list of positive numbers");
	return given;
}

export type PromptFiles = Pick<Config, "soulFile" | "memoryFile" | "journalFile" | "heartbeatFile" | "moodFile" | "selfFile" | "openFile" | "instructionsFile">;

/** The prompt files as they are now; /reload calls this again so files made since startup are found. */
export function promptFiles(p: Pick<Paths, "config" | "data">): PromptFiles {
	const soulFile = join(p.data, "SOUL.org");
	const instructionsFile = join(p.config, "AGENTS.md");
	const soul = existsSync(soulFile);
	return {
		soulFile: soul ? soulFile : undefined,
		memoryFile: soul ? join(p.data, "MEMORY.org") : undefined,
		journalFile: soul ? join(p.data, "JOURNAL.org") : undefined,
		heartbeatFile: soul ? join(p.data, "HEARTBEAT.org") : undefined,
		moodFile: soul ? join(p.data, "MOOD.org") : undefined,
		selfFile: soul ? join(p.data, "SELF.org") : undefined,
		openFile: soul ? join(p.data, "OPEN.org") : undefined,
		instructionsFile: existsSync(instructionsFile) ? instructionsFile : undefined,
	};
}

export const shortHostname = () => hostname().split(".")[0]!;

/** KEY=value lines; quotes stripped, comments and blanks skipped. */
export function readEnvFiles(files: readonly string[]): Record<string, string> {
	const out: Record<string, string> = {};
	for (const file of files) {
		let text: string;
		try {
			text = readFileSync(file, "utf8");
		} catch {
			continue;
		}
		for (const line of text.split("\n")) {
			const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
			if (match === null) continue;
			out[match[1]!] = match[2]!.replace(/^(['"])(.*)\1$/, "$2");
		}
	}
	return out;
}
