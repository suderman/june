import { randomUUID } from "node:crypto";
import type { Watcher } from "../src/tools/follow.ts";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels, fauxProvider } from "@earendil-works/pi-ai";
import type { Extension } from "@earendil-works/pi-durable";
import type { PatterTiming } from "../src/patter.ts";
import type { createRadio } from "../src/radio.ts";
import type { Boards } from "../src/board.ts";
import type { TaskEdits } from "../src/board-edit.ts";
import type { Config, Paths } from "../src/config.ts";
import { type Daemon, startDaemon } from "../src/daemon.ts";
import { Client, type Reply, type Source } from "../src/protocol.ts";
import { createLogger } from "../src/runtime.ts";
import { applyChanges, type ViewItem, type ViewState } from "../src/transcript.ts";

import { type Run, runProcess } from "../src/tools/herdr.ts";

/** Run this checkout's Org commands with a private lock, settings and inert dispatcher integrations. */
export async function orgFixture(config: Config, dir: string, extra: string[] = []): Promise<Run> {
	const runtime = join(dir, "org-run");
	const settings = join(dir, "org-settings");
	await mkdir(runtime, { recursive: true });
	await mkdir(settings, { recursive: true });
	await writeFile(join(settings, "config.json"), JSON.stringify({ topology: config.topology, org: config.org }));
	return (argv, ms) => runProcess([
		"env", "-u", "HC_TERMINAL_ID", "-u", "CLAUDECODE", "-u", "PI_SESSION_ID", "-u", "ORG_EDIT_EL", "-u", "ORG_DISPATCH_EL",
		`HOME=${dir}`, `XDG_RUNTIME_DIR=${runtime}`, `XDG_STATE_HOME=${join(dir, "org-state")}`, `JUNE_CONFIG_DIR=${settings}`,
		`ORG_DISPATCH_ROOT=${config.org.root}`, `ORG_DISPATCH_HOST=${config.herdr.host}`, `ORG_DISPATCH_HOSTS=${config.dispatch.hosts.join(" ")}`,
		`ORG_DISPATCH_EMACS_INIT=${join(dir, "no-init.el")}`, "ORG_DISPATCH_JUNE=/nonexistent", ...extra,
		"bash", join(import.meta.dirname, "../org/edit/org-edit"), ...argv.slice(1),
	], ms);
}

export type Faux = ReturnType<typeof fauxProvider>;

export function testConfig(dir: string, extra: Partial<Config> = {}): Config {
	return {
		user: { name: "Alex" },
		model: { chat: { provider: "faux", modelId: "faux-1", thinkingLevel: "off" } },
		providersFile: "/nonexistent",
		envFiles: [],
		contextCap: 100_000,
		soulFile: undefined,
		memoryFile: undefined,
		journalFile: undefined,
		heartbeatFile: undefined,
		radioFile: undefined,
		moodFile: undefined,
		selfFile: undefined,
		openFile: undefined,
		instructionsFile: undefined,
		daemonHost: undefined,
		skillDirs: [],
		org: { root: join(dir, "org"), agendaFiles: join(dir, "agenda"), people: join(dir, "org", "people.org") },
		dispatch: { hosts: [] },
		herdr: { host: "kit", hosts: {}, allowPrompt: false },
		// Off unless a test turns it on, so no test depends on the hour it runs.
		rhythm: { wake: "05:00", quiet: "22:00", sleep: "01:00" },
		reflection: { enabled: false, quietMinutes: 60, recentDays: 3, periods: [] },
		heartbeat: { enabled: false, everyMinutes: 60, chattingMinutes: 15 },
		looseEnds: { enabled: false, at: "20:30" },
		open: { enabled: false, settleMinutes: 5, everyMinutes: 60, outsideHours: 4, maxTries: 3 },
		conflicts: { enabled: false, at: "00:30" },
		mail: { enabled: false, query: "tag:inbox and tag:unread", accounts: {} },
		recall: { enabled: false, command: "recall", root: join(dir, "recall"), days: 2 },
		watch: { enabled: false, gapMinutes: 10 },
		patter: { openAfterSeconds: 8, gapsSeconds: [25] },
		situation: { calendars: [], homeAssistant: { people: [], pollSeconds: 300 } },
		...extra,
	};
}

// Daemons opened in each temporary directory. node:test runs after hooks in the order they were added, so a test's
// cleanup often runs before its daemon's close; cleanup closes them first so no late write meets the removal.
const opened = new Map<string, Daemon[]>();

export async function tempDir(): Promise<{ dir: string; paths: Paths; cleanup(): Promise<void> }> {
	// Short base: Unix socket paths are limited to 108 bytes.
	const dir = await mkdtemp(join(tmpdir(), "june-"));
	const paths: Paths = {
		config: dir,
		data: dir,
		state: join(dir, "state"),
		runtime: join(dir, "run"),
		socket: join(dir, "run", "s"),
		database: join(dir, "state", "june.sqlite"),
	};
	const cleanup = async () => {
		// Closing twice is harmless: close returns the first close's promise.
		for (const daemon of opened.get(dir) ?? []) await daemon.close();
		opened.delete(dir);
		await rm(dir, { recursive: true, force: true });
	};
	return { dir, paths, cleanup };
}

export async function openTestDaemon(options: {
	dir: string;
	paths: Paths;
	faux: Faux;
	config?: Partial<Config>;
	secrets?: Record<string, string>;
	extensions?: Extension[];
	/** More providers, such as a separate one for patter so its requests never take June's scripted answers. */
	providers?: Faux[];
	patterTiming?: Partial<PatterTiming>;
	radio?: Partial<Parameters<typeof createRadio>[0]>;
	focusHoldMs?: number;
	reflectionClock?: { now: () => Date; tickMs: number };
	heartbeatClock?: { now: () => Date; tickMs: number };
	looseEndsClock?: { now: () => Date; tickMs: number };
	openClock?: { now: () => Date; tickMs: number };
	conflictsClock?: { now: () => Date; tickMs: number; run?: (argv: readonly string[]) => Promise<string> };
	mailRun?: (argv: readonly string[]) => Promise<string>;
	recallRun?: (argv: readonly string[]) => Promise<string>;
	watchClock?: { now: () => Date; tickMs: number; home: string; run: (argv: readonly string[]) => Promise<string> };
	subscriptionsClock?: { now: () => Date; tickMs: number };
	remoteTiming?: { helloMs?: number; pingMs?: number; maxBuffered?: number };
	boards?: Boards;
	edits?: Pick<TaskEdits, "apply"> & Partial<Pick<TaskEdits, "restore" | "create">>;
	watcher?: Watcher;
	/** Each log line the daemon writes, for a test that checks what it logs; none by default. */
	logSink?: (level: string, line: string) => void;
}): Promise<Daemon> {
	const models = createModels();
	models.setProvider(options.faux.provider);
	for (const extra of options.providers ?? []) models.setProvider(extra.provider);
	const daemon = await startDaemon({
		config: testConfig(options.dir, options.config),
		paths: options.paths,
		models,
		log: createLogger({ sink: options.logSink ?? (() => {}) }),
		extensions: options.extensions ?? [],
		// Never the developer's shell: HASS_URL and HASS_TOKEN there would reach a real Home Assistant.
		env: {},
		...(options.secrets ? { secrets: options.secrets } : {}),
		...(options.patterTiming ? { patterTiming: options.patterTiming } : {}),
		...(options.radio ? { radio: options.radio } : {}),
		...(options.focusHoldMs !== undefined ? { focusHoldMs: options.focusHoldMs } : {}),
		...(options.reflectionClock ? { reflectionClock: options.reflectionClock } : {}),
		...(options.heartbeatClock ? { heartbeatClock: options.heartbeatClock } : {}),
		...(options.looseEndsClock ? { looseEndsClock: options.looseEndsClock } : {}),
		...(options.openClock ? { openClock: options.openClock } : {}),
		...(options.conflictsClock ? { conflictsClock: options.conflictsClock } : {}),
		...(options.mailRun ? { mailRun: options.mailRun } : {}),
		...(options.recallRun ? { recallRun: options.recallRun } : {}),
		...(options.watchClock ? { watchClock: options.watchClock } : {}),
		...(options.subscriptionsClock ? { subscriptionsClock: options.subscriptionsClock } : {}),
		...(options.remoteTiming ? { remoteTiming: options.remoteTiming } : {}),
		...(options.boards ? { boards: options.boards } : {}),
		...(options.watcher ? { watcher: options.watcher } : {}),
		// A test's edits; restoring and creating are refused unless it brings its own.
		...(options.edits ? { edits: { restore: async () => { throw new Error("this test restores nothing"); }, create: async () => { throw new Error("this test creates nothing"); }, ...options.edits } } : {}),
	});
	opened.set(options.dir, [...(opened.get(options.dir) ?? []), daemon]);
	return daemon;
}

/** Submit over the socket and wait for the answer. */
export async function ask(socket: string, text: string, requestId: string = randomUUID(), source: Source = "cli") {
	const client = await Client.open(socket);
	try {
		const settled = new Promise<Extract<Reply, { type: "settled" }>>((resolve) =>
			client.on((r) => r.type === "settled" && r.requestId === requestId && resolve(r)),
		);
		const accepted = await client.request({ op: "submit", requestId, text, source, wait: true });
		if (accepted.type !== "accepted") throw new Error(JSON.stringify(accepted));
		return { submissionId: accepted.submissionId, ...(await settled) };
	} finally {
		client.close();
	}
}

/** A client attached to the folded view, as the terminal is: it holds the items and state the daemon sends. */
export async function attachView(
	socket: string,
	options: { detail?: boolean } = {},
): Promise<{ items(): ViewItem[]; state(): ViewState; earlier(): boolean; replies: Extract<Reply, { type: "view" }>[]; detail(on: boolean): Promise<Reply>; close(): void }> {
	const client = await Client.open(socket);
	let items: ViewItem[] = [];
	let state: ViewState | undefined;
	let earlier = false;
	const replies: Extract<Reply, { type: "view" }>[] = [];
	client.on((reply) => {
		if (reply.type !== "view") return;
		replies.push(reply);
		if ("reset" in reply) {
			items = reply.items;
			earlier = reply.earlier;
		} else items = applyChanges(items, reply.changes);
		if (reply.state !== undefined) state = reply.state;
	});
	const attached = await client.request({ op: "attach", requestId: randomUUID(), ...options });
	if (attached.type !== "view") throw new Error(JSON.stringify(attached));
	return {
		items: () => items,
		state: () => state!,
		earlier: () => earlier,
		replies,
		detail: (on) => client.request({ op: "detail", requestId: randomUUID(), on }),
		close: () => client.close(),
	};
}

/** Items as short lines: "alex: hi", "june: hello", "tool: name", "note: text", "patter: text". */
export function lines(items: readonly ViewItem[], user = "alex"): string[] {
	return items.map((i) =>
		i.kind === "user" ? `${user}: ${i.text}` : i.kind === "assistant" ? `june: ${i.text}${i.error ? ` ! ${i.error}` : ""}` : i.kind === "tool" ? `tool: ${i.name} ${i.status}` : i.kind === "shown" ? `shown: ${i.files.map((f) => f.name).join(", ")}` : `${i.kind}: ${i.text}`,
	);
}

/** Wait for CHECK to hold. The limit only bounds a failing test, so it is generous: a loaded machine, as in a Nix check
 * beside running workers, can take several seconds for what usually takes milliseconds. */
export async function until(check: () => boolean | Promise<boolean>, ms = 20_000): Promise<void> {
	const end = Date.now() + ms;
	while (!(await check())) {
		// Named by its condition, since a test can wait several times and CI logs carry no line for it.
		if (Date.now() > end) throw new Error(`timed out waiting for ${String(check).replace(/\s+/g, " ").slice(0, 160)}`);
		await new Promise((r) => setTimeout(r, 20));
	}
}

type Step = Parameters<Faux["setResponses"]>[0][number];

/**
 * Responses for a main thread and a working context that run at once: each request takes the next step from its own
 * queue, told apart by the working context's instructions, so the order between them cannot race.
 */
export function routed(main: Step[], worker: Step[]): Step[] {
	const queues = { main: [...main], worker: [...worker] };
	const next: Step = (ctx, ...rest) => {
		const queue = JSON.stringify(ctx.messages.filter((m) => m.role === "system")).includes("You are June's working context") ? queues.worker : queues.main;
		const step = queue.shift();
		if (step === undefined) throw new Error("no scripted response left");
		return typeof step === "function" ? step(ctx, ...rest) : step;
	};
	return Array.from({ length: main.length + worker.length }, () => next);
}

/**
 * A fake hc for Herdr's run hook: one live terminal, t1, carrying any session label asked for and reporting STATUS
 * (null for none). Calls are recorded in CALLS when given.
 */
export function hcStatus(status: string | null, calls?: string[][]) {
	return async (argv: readonly string[]) => {
		calls?.push([...argv]);
		if (argv.includes("ls")) return JSON.stringify({ terminals: [{ address: "t1", state: "live" }] });
		return JSON.stringify({ address: "t1", state: "live", status: status === null ? null : { state: status }, labels: {} });
	};
}

/** A LOGBOOK with one change to STATE at epoch SECONDS in the local zone, noting LINE as its headline, as org-dispatch logs a report. */
export function orgReport(state: string, seconds: number, line?: string, from = "WORK"): string {
	const d = new Date(seconds * 1000);
	const p = (n: number) => String(n).padStart(2, "0");
	const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()];
	const stamp = `[${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${day} ${p(d.getHours())}:${p(d.getMinutes())}]`;
	return `:LOGBOOK:\n- State ${`"${state}"`.padEnd(12)} from ${`"${from}"`.padEnd(12)} ${stamp}${line ? ` \\\\\n  ${line}` : ""}\n:END:\n`;
}
