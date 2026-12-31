// june: the daemon (`serve`) and its clients (`june`, `ask`, `status`, `doctor`).
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { createLogger } from "./runtime.ts";
import { daemonHost, loadConfig, paths, protectedInFile, readConfigFile, readEnvFiles, shortHostname, topologyOf } from "./config.ts";
import { hostOfDestination } from "../shared/daemon-address.ts";
import { startDaemon } from "./daemon.ts";
import { parseSince, renderHistory } from "./history.ts";
import { formatSize } from "./inbox.ts";
import { KINDS, parseRange, renderTimeline } from "./timeline.ts";
import { createJuneModels, DIRECT_PROVIDER, failOver, juneProvider } from "./models.ts";
import { findSkills } from "./prompt.ts";
import { Client, DaemonUnavailable, parseCommand, type Reply, type Status } from "./protocol.ts";
import type { Agenda, AgendaEntry, Agents } from "./board.ts";
import { runProcess } from "./tools/herdr.ts";

/** Commands that run on the daemon's host, over SSH from a host without a daemon; every other command runs here. */
const DAEMON_BOUND = ["tui", "ask", "status", "agenda", "tasks", "transcript", "device", "usage"];
const DAEMON_BOUND_AGENTS = ["record", "leaderboard", "stats", "history"];
/** A runner's live quota snapshot is trusted this long: two of the daemon's pushes, past its own ten-minute reuse. */
const RUNNER_QUOTA_MS = 12 * 60_000;

const USAGE = `usage:
  june                    open the terminal client
  june listen             open a local terminal with /voice controls (uses desktop pairing away from the daemon)
  june ask [--json] TEXT  send one message and print the answer ("-" or no text reads stdin)
  june status [--json]    daemon, model, and conversation state, without a model call
  june agenda [--json]    overdue, today and this week from the Org agenda, as June's clients see it
  june org read|set-section|patch|edit|dispatch|journal|guard ...
                          authoritative single-writer Org reads, CAS prose/section edits, routed org-edit/dispatch,
                          monotonic write journal verification, and non-bot write guards
  june org-work [--clean] [--keep PATH]... [--record FILE] [--after-days N] [--json]
                          this host's org-work folders and what the tidy rules make of them; --clean removes those due
  june agents [NAME] [--json]
                          the clankers (clankers/*/CARD.org): each agent's host, harness, model and effort, how many of its
                          tasks (:TASKS:, 3 by default) it is working, and its battery, the quota its harness has to spare there; NAME shows one agent's card
  june agents leaderboard [--json]
                          per-agent run counts, completions, handoffs, parked runs, and average duration from june.sqlite
  june agents history [NAME] [--limit N] [--json]
                          recent dispatched runs (newest first), optionally for one agent
  june agents pick NAME... [--host HOST] [--harnesses H,H] [--except A,A] [--taken A,A] [--file TASK.org] [--explain]
                          which of these agents, in your order, to give a task: the first available, unless a later
                          one would lose quota at a reset within hours; an idle agent goes ahead of one already working
                          another task; a harness name (pi, claude, codex, agy) is an unnamed worker on it; the
                          dispatcher passes its host, the harnesses it can start, and --taken, once for each task it
                          gave an agent earlier in its pass; --except skips agents altogether
  june agents hosts [--json]
                          the usable clankers and the host each works on; the dispatcher runs a task that names a clanker
                          but no host there
  june agents owners [--json]
                          the clankers whose card owns files (:OWNS:), with their host and each owned path in full;
                          the dispatcher gives an unassigned task in an owned file to its owners
  june run-log [--after SEQ] [--limit N] [--json]
                          this host's run log: the run starts, ends and worker states its dispatcher recorded, oldest first
  june run-log append KIND --task ID --host HOST [--run ID] [--started SECONDS] [--outcome O] [--status S]
                          [--state STATE] [--title T] [--note N]
                          add one event (launched, finished, status, task-changed); the dispatcher calls it
  june subscriptions parity [--json]
                          compare the notices June's run-log subscriptions would have sent in shadow mode with the
                          ones the follow and watch sent, from this host's parity record
  june start NAME [PROMPT...]
                          start clanker NAME here, in this terminal, on the account its harness picks; refuses
                          while NAME works all the tasks it may at once, or works on another host
  june tasks [--json]     the dispatched tasks: what needs you, what is working, what is queued, and what finished today
  june transcript [--last N] [--since WHEN] [--detail] [--json]
                          the recent conversation as text: the last N entries (200 by default), or those since
                          WHEN (30m, 2h, 1d, 16:20, or a date); --detail adds thinking, tool output, and private checks
  june transcript --search WORDS [--since WHEN] [--until WHEN] [--kinds K,K] [--last N] [--oldest] [--json]
                          search the whole timeline, newest first (--oldest: oldest first): every word must appear, "a phrase" as it is;
                          kinds are user, june, patter, action, note
  june transcript --around ID [--before N] [--after N] [--json]
                          the timeline around entry ID, from a search result
  june usage [--since WHEN] [--json]
                          what June uses (tools, skills, her journal) and the director's art picks, since WHEN (7 days
                          by default), with where more art would help
  june transcript --hide ID[-ID] | --unhide ID[-ID] | --hidden
                          leave entries out of the timeline, transcripts, and views (they stay in the database)
  june accounts [--json]  this host's numbered logins (claude1, codex2, ...): present, as whom, and any problem
  june accounts apply [--json]
                          make the account folders and wrappers that config.json's accounts names, and give each
                          Claude folder its trust, MCP servers and first-run answers from ~/.agents/claude
  june accounts login [NAME]
                          sign in each login this host lacks, or NAME, as the person ACCOUNTS.org names
  june accounts pick HARNESS [--model MODEL] [--explain] [--trust]
                          the login the plain claude, codex or pi runs: the account with quota to spare, five-hour
                          allowances first; --explain shows every account's standing as JSON; --trust also trusts here
  june accounts check NAME [--model MODEL] [--refresh] [--json]
                          whether login NAME can still work (for MODEL's quota group when given), and which login of
                          its harness would take over
  june accounts trust NAME [DIR]
                          trust DIR's project root (here by default) in login NAME's harness, which each launch does
  june quota [NAME] [--refresh] [--json]
                          each provider account's remaining quota, read with a login on this host (NAME: codex2,
                          openai2, ...); reads within two minutes reuse the last one unless --refresh
  june device add NAME    allow a device on the WebSocket and print its token, once
  june device list        devices, when each was added, and live connections
  june device revoke NAME remove a device and close its connections
  june harness apply      deploy ~/.agents' declared config over each harness's own home (AGENTS_HARNESSES limits it)
  june harness doctor     check that deployment, read-only
  june harness sync       fast-forward ~/.agents from its upstream, then apply
  june harness skill list|add NAME GIT [--path P] [--ref R]|remove NAME|update
                          the community skills ~/.agents/skills.lock pins
  june doctor             check configuration and dependencies
  june init [NAME]        create missing personal files from the templates, for NAME or user.name
  june serve              run the daemon
  june agy-steps FILE [--said]
                          an Antigravity conversation's steps as JSON lines, for the session readers
  june opencode-steps DB SESSION [--said]
                          an OpenCode session's messages as JSON lines, for the session readers
  june host               run this host's runner: the resident Org engine for June's daemon and, when
                          JUNE_HOST_DISPATCH names org-dispatch, its pass each minute in place of the timer
  june host status [--json]
                          whether a runner owns this host, its dispatcher passes and the last one's result
  june telegram           run the Telegram bridge, a client of the daemon

On a host without the daemon, ${DAEMON_BOUND.map((c) => (c === "tui" ? "june" : `june ${c}`)).join(", ")} and june agents ${DAEMON_BOUND_AGENTS.join("|")} run on
the daemon's host over SSH, and say so on a terminal; every other command runs on this host. --help never contacts anything.`;

/** USAGE's entries for COMMAND, each with its continuation lines; the whole text when none names it. */
export function usageFor(command: string): string {
	const lines = USAGE.split("\n").slice(1);
	const out: string[] = [];
	let keep = false;
	for (const line of lines) {
		if (/^  june\b/.test(line)) keep = line.split(/\s+/)[2] === command;
		if (keep) out.push(line);
	}
	return out.length ? `usage:\n${out.join("\n")}` : USAGE;
}

// Exit codes: 0 ok, 1 failed or unanswered, 2 usage, 3 daemon unavailable.
async function main(argv: string[]): Promise<number> {
	const [command = "tui", ...rest] = argv;
	const json = rest.includes("--json");
	const args = rest.filter((a) => a !== "--json");
	// After the first word, ask and start take free text that can include a help flag.
	const help = (a: string) => a === "--help" || a === "-h";
	const freeText = command === "ask" || command === "start";
	if (freeText ? help(args[0] ?? "") : args.some(help)) {
		console.log(usageFor(command));
		return 0;
	}
	const p = paths();
	// A run's start and end go in this host's own run log before anything is sent to the daemon host's history.
	const forwarded = command === "agents" && args[0] === "record" && args.includes("--forwarded");
	if (command === "agents" && args[0] === "record" && !forwarded) await recordRunEvent(p, args.slice(1));
	if (DAEMON_BOUND.includes(command) || (command === "agents" && DAEMON_BOUND_AGENTS.includes(args[0] ?? ""))) {
		const remote = remoteHost(p, "ssh");
		if (remote !== undefined) {
			// Said on stderr and only to a person at a terminal, so machine output and the dispatcher's calls stay as they were.
			if (!json && command !== "tui" && process.stderr.isTTY) console.error(`june ${command === "agents" ? `agents ${args[0]}` : command}: on ${remote.host}, over SSH`);
			// The receiving host leaves its own run log alone; an older one ignores the flag.
			return overSsh(remote.target, command, command === "agents" && args[0] === "record" && !forwarded ? [...argv, "--forwarded"] : argv);
		}
	}
	switch (command) {
		case "listen": {
			if (process.env.SSH_CONNECTION) throw new Error("Run june listen on the listening device");
			const { runTui } = await import("./tui.ts");
			const remote = remoteHost(p, "quota");
			if (!remote) {
				await runTui(p.socket);
				return 0;
			}
			const url = process.env.JUNE_DAEMON_URL || remote.url || `wss://june.${remote.host}`;
			const token = readFileSync(process.env.JUNE_DESKTOP_TOKEN_FILE || `${homedir()}/.local/state/june-desktop/token`, "utf8").trim();
			await runTui(p.socket, () => Client.paired(url.replace(/^https:/, "wss:"), token));
			return 0;
		}
		case "tui": {
			const { runTui } = await import("./tui.ts");
			await runTui(p.socket);
			return 0;
		}
		case "serve":
			return serve();
		case "host":
			return host(args, json);
		case "telegram": {
			const { runTelegram } = await import("./telegram.ts");
			return runTelegram();
		}
		case "ask":
			return ask(p.socket, args, json);
		case "status":
			return status(p.socket, json);
		case "agenda":
			return board(p.socket, "agenda", json);
		case "org": {
			const { orgCommand } = await import("./org-cli.ts");
			const passRaw = rest[0] === "edit" || rest[0] === "dispatch" || rest[0] === "guard";
			return orgCommand(passRaw ? rest : args, passRaw ? rest.includes("--json") && rest[0] === "guard" : json);
		}
		case "tasks":
			return board(p.socket, "agents", json);
		case "org-work":
			return orgWorkCommand(args, json);
		case "transcript":
			return transcript(p, args, json);
		case "usage":
			return usageReport(p, args, json);
		case "device":
			return device(p.socket, args, json);
		case "accounts":
			return accountsCommand(p, args, json);
		case "agents":
			return agentsCommand(p, args, json);
		case "run-log":
			return runLogCommand(p, args, json);
		case "subscriptions":
			return subscriptionsCommand(p, args, json);
		case "start":
			return startCommand(p, args);
		case "quota":
			return quotaCommand(p, args, json);
		case "doctor":
			return doctor();
		case "harness":
			return harnessCommand(args);
		case "init": {
			const { init } = await import("./init.ts");
			const name = args.join(" ") || String(readConfigFile(p).user?.name ?? "");
			for (const { path, created } of init(p, name)) console.log(`${created ? "created" : "kept   "} ${path}`);
			return 0;
		}
		case "agy-steps": {
			const { agyStepsCommand } = await import("./agy.ts");
			return agyStepsCommand(args);
		}
		case "opencode-steps": {
			const { opencodeStepsCommand } = await import("./opencode.ts");
			return opencodeStepsCommand(args);
		}
		case "help":
		case "--help":
		case "-h":
			console.log(USAGE);
			return 0;
		default:
			console.error(USAGE);
			return 2;
	}
}

/** `june harness apply|doctor|sync|skill`, on this host's harness homes. */
async function harnessCommand(args: string[]): Promise<number> {
	const h = await import("./harness/deploy.ts");
	const [sub, ...rest] = args;
	try {
		if (sub === "apply" && !rest.length) h.apply();
		else if (sub === "doctor" && !rest.length) return h.doctor() ? 1 : 0;
		else if (sub === "sync" && !rest.length) h.sync();
		else if (sub === "skill") {
			const { skillCommand } = await import("./harness/skills.ts");
			const c = h.context();
			for (const line of skillCommand(rest, c.data, c.home)) console.log(line);
		} else {
			console.error(USAGE);
			return 2;
		}
		return 0;
	} catch (error) {
		console.error(`june harness: ${(error as Error).message}`);
		return 1;
	}
}

/** The daemon host when it is another machine and no daemon answers here; undefined to run locally. */
function remoteHost(p: ReturnType<typeof paths>, transport: "ssh" | "quota") {
	if (process.env.JUNE_LOCAL === "1" || existsSync(p.socket)) return undefined;
	const explicit = daemonHost();
	// An explicit SSH destination works without any local runtime settings.
	if (transport === "ssh" && explicit)
		return hostOfDestination(explicit) === shortHostname() ? undefined : { host: hostOfDestination(explicit), target: explicit, url: undefined };
	const raw = readConfigFile(p);
	const topology = topologyOf(raw.topology);
	// An SSH destination such as jon@kit names the host kit, whose listener is june.kit.
	const host = explicit === undefined ? topology.daemonHost : hostOfDestination(explicit);
	if (host === undefined || host === shortHostname()) return undefined;
	const target = explicit ?? topology.hosts?.[host]?.ssh ?? host;
	return { host, target, url: topology.daemonUrl };
}

/** Run the same june command on `host`. Arguments are quoted for the remote shell; stdin and the terminal pass through. */
function overSsh(host: string, command: string, argv: readonly string[]): Promise<number> {
	const quote = (arg: string) => `'${arg.replaceAll("'", "'\\''")}'`;
	const tty = command === "tui" ? ["-t"] : [];
	const child = spawn("ssh", [...tty, "-o", "ConnectTimeout=10", host, "JUNE_LOCAL=1", "june", ...argv.map(quote)], {
		stdio: "inherit",
	});
	return new Promise((resolve) => {
		child.once("error", (error) => {
			console.error(`ssh ${host}: ${error.message}`);
			resolve(3);
		});
		child.once("exit", (code) => resolve(code === 255 ? 3 : (code ?? 1)));
	});
}

/**
 * June's models. With openai-codex she signs in through a Pi account login (pi1, pi2, ...): the one reserved for her, else
 * the one with most quota to spare (accounts.ts juneLogin), kept while it lasts, so no proxy stands between her and
 * ChatGPT. Other providers come from Pi's models.json.
 */
async function juneModels(p: ReturnType<typeof paths>, config: ReturnType<typeof loadConfig>, secrets: Record<string, string>) {
	const direct = [config.model.chat, config.model.focus, config.model.patter, config.model.expression].some((m) => m?.provider === DIRECT_PROVIDER);
	let credentials: InstanceType<typeof import("./accounts.ts").AccountCredentials> | undefined;
	if (direct) {
		const a = await import("./accounts.ts");
		credentials = new a.AccountCredentials(async (aside) => {
			const accounts = a.accountsConfig(readConfigFile(p).accounts);
			const logins = (await a.status(accounts, people(p, a.parseAccountsOrg))).filter((r) => r.harness === "pi" && r.loggedIn && !r.problems.length && !aside.has(r.name));
			if (!logins.length) return undefined;
			const quotas = await a.sharedQuotas(accounts, people(p, a.parseAccountsOrg), `${p.state}/quota.json`, { maxAge: 600 });
			return a.juneLogin(logins, quotas!);
		});
	}
	const models = createJuneModels(secrets, credentials as never);
	if (credentials) failOver(models, credentials);
	for (const id of new Set([config.model.chat.provider])) models.setProvider(juneProvider(config.providersFile, id));
	return models;
}

async function serve(): Promise<number> {
	const p = paths();
	const config = loadConfig(p);
	const secrets = readEnvFiles(config.envFiles);
	const models = await juneModels(p, config, secrets);
	const log = createLogger({ level: (process.env.JUNE_LOG_LEVEL as never) ?? "info" });
	const daemon = await startDaemon({ config, paths: p, models, secrets, log });
	await new Promise<void>((resolve) => {
		process.once("SIGTERM", resolve);
		process.once("SIGINT", resolve);
	});
	await daemon.close();
	return 0;
}

async function host(args: string[], json: boolean): Promise<number> {
	const { HostOwned, hostRequest, hostSocket, startHost } = await import("./host.ts");
	const p = paths();
	const socket = hostSocket(p);
	if (args[0] === "status" && args.length === 1) {
		const reply = await hostRequest(socket, { op: "status" }, 5_000).catch(() => undefined);
		if (!reply?.ok || !reply.status) {
			if (json) console.log(JSON.stringify({ ok: false, socket, error: "no host runner" }));
			else console.error(`No June host runner is running (${socket})`);
			return 3;
		}
		const s = reply.status;
		if (json) console.log(JSON.stringify({ ok: true, ...s }));
		else {
			console.log(`host runner pid ${s.pid} since ${s.startedAt}, socket ${s.socket}`);
			console.log(s.dispatch ? `dispatcher: ${s.passes} passes, ${s.skipped} skipped${s.running ? `, one running since ${s.running.startedAt}` : ""}` : "dispatcher: not run here");
			if (s.last) console.log(`last pass ${s.last.startedAt} to ${s.last.endedAt}, exit ${s.last.exit ?? s.last.signal}${s.last.timedOut ? " (timed out)" : ""}`);
			const r = s.runner as import("./runner-link.ts").RunnerLinkStatus | undefined;
			if (r) console.log(r.connected ? `runner channel: connected to ${r.url} since ${r.since}${r.runLog ? `, run log carried to ${r.runLog.acked}` : ""}${r.quotaAt ? `, quota from ${new Date(r.quotaAt).toISOString()}` : ", no quota snapshot yet"}` : `runner channel: not connected to ${r.url}${r.lastError ? ` (${r.lastError})` : ""}`);
			else console.log("runner channel: none (the daemon runs here, or none is configured)");
		}
		return 0;
	}
	if (args.length > 0) {
		console.error(usageFor("host"));
		return 2;
	}
	// Private files for the engine and the passes however the runner is started, as june-host.service's UMask makes them.
	process.umask(0o077);
	const log = createLogger({ level: (process.env.JUNE_LOG_LEVEL as never) ?? "info" });
	const { OrgWorker } = await import("./org-worker.ts");
	const expect = { configDir: p.config, protected: protectedInFile(p).join(":") };
	mkdirSync(p.runtime, { recursive: true, mode: 0o700 });
	const dispatcher = process.env.JUNE_HOST_DISPATCH;
	const engine = new OrgWorker({ log, env: { JUNE_CONFIG_DIR: p.config, ORG_EDIT_PROTECTED: expect.protected } });
	const link: { current?: import("./runner-link.ts").RunnerLink } = {};
	let runner;
	try {
		runner = await startHost({ socket, engine, expect, log, link, ...(dispatcher ? { dispatch: { argv: [dispatcher, "run"] } } : {}) });
	} catch (error) {
		engine.stop();
		console.error(error instanceof Error ? error.message : String(error));
		return error instanceof HostOwned ? 75 : 1;
	}
	// Only once this runner owns the host, so a second one never takes over the first's channel.
	link.current = await startLink(p, engine, expect, log, runner.status);
	let lost = false;
	await Promise.race([
		new Promise<void>((resolve) => {
			process.once("SIGTERM", resolve);
			process.once("SIGINT", resolve);
		}),
		runner.lost.then(() => {
			lost = true;
		}),
	]);
	await link.current?.close();
	await runner.close();
	return lost ? 1 : 0;
}

/**
 * The runner channel (Migration Step 6, src/runner-link.ts) from this host to the daemon's, when the daemon runs on
 * another host: this device's token (JUNE_RUNNER_TOKEN_FILE, else the desktop client's), its run log and quota file,
 * and the four commands for this host's own tasks, run with this runner's Org engine. JUNE_RUNNER_LINK=off leaves it out.
 */
async function startLink(p: ReturnType<typeof paths>, engine: import("./org-worker.ts").OrgEngine, expect: { configDir: string; protected: string }, log: ReturnType<typeof createLogger>, status: () => import("./host.ts").HostStatus) {
	if (process.env.JUNE_RUNNER_LINK === "off") return undefined;
	let topology: ReturnType<typeof topologyOf>;
	try {
		topology = topologyOf(readConfigFile(p).topology);
	} catch (error) {
		log.warn("runner_link_unconfigured", { error: (error as Error).message });
		return undefined;
	}
	const daemonAt = daemonHost(process.env, topology);
	const here = shortHostname();
	if (daemonAt === undefined || hostOfDestination(daemonAt) === here) return undefined;
	const { ownerCommands, runnerUrl, startRunnerLink, workerControlCommands } = await import("./runner-link.ts");
	let commands: import("./runner-link.ts").OwnerCommands | undefined;
	let workerControl: import("./runner-link.ts").WorkerControl | undefined;
	let host = here;
	try {
		const config = loadConfig(p);
		host = config.herdr.host;
		if (config.dispatch.hosts.includes(host)) {
			const [{ clankerCards, Dispatch }, { taskOwnerHost }, { Org }, { TaskCommands }, { runProcess }, { dirname, isAbsolute, join }] = await Promise.all([
				import("./tools/dispatch.ts"), import("./clankers.ts"), import("./tools/org.ts"), import("./task-commands.ts"), import("./tools/herdr.ts"), import("node:path"),
			]);
			(await import("./user.ts")).setUser(config.user.name);
			const org = new Org(config.org.root, undefined, config.topology?.zone);
			const dispatch = new Dispatch(org, config, runProcess, new TaskCommands(runProcess, engine, [`JUNE_CONFIG_DIR=${expect.configDir}`, `ORG_EDIT_PROTECTED=${expect.protected}`]));
			const { Herdr } = await import("./tools/herdr.ts");
			const herdr = new Herdr(config.herdr);
			const defaultHost = config.dispatch.host ?? config.dispatch.hosts[0]!;
			workerControl = workerControlCommands({
				host,
				dispatchStateDir: process.env.ORG_DISPATCH_STATE || join(dirname(p.state), "org-dispatch"),
			});
			commands = ownerCommands({
				dispatch: { updateTask: (r) => dispatch.updateTask(r), stop: (r) => dispatch.stop(r), pause: (r) => dispatch.pause(r), reassign: (r) => dispatch.reassign(r), reschedule: (r) => dispatch.reschedule(r), removeDependencies: (r) => dispatch.removeDependencies(r, herdr) },
				read: (file, heading) => org.read(file, heading),
				host,
				defaultHost,
				ownerHost: (text, file) => taskOwnerHost({
					text,
					file: isAbsolute(file) ? file : join(config.org.root, file),
					cards: clankerCards(config),
					allowedHosts: config.dispatch.hosts,
					defaultHost,
				}),
			});
		}
	} catch (error) {
		// Without a whole config the channel still carries the run log and quota; commands are refused as unsupported.
		log.warn("runner_commands_unavailable", { error: (error as Error).message.slice(0, 200) });
	}
	const { runnerHealth } = await import("./services.ts");
	return startRunnerLink({
		health: () => runnerHealth(host, status()),
		url: runnerUrl(daemonAt, topology.daemonUrl),
		tokenFile: process.env.JUNE_RUNNER_TOKEN_FILE || process.env.JUNE_DESKTOP_TOKEN_FILE || `${homedir()}/.local/state/june-desktop/token`,
		host,
		log,
		runLog: (await import("./runlog.ts")).runLogFile(p.state),
		quotaFile: `${p.state}/quota.json`,
		media: true,
		...(commands ? { commands } : {}),
		...(workerControl ? { workerControl } : {}),
	});
}

async function connect(socket: string): Promise<Client | undefined> {
	try {
		return await Client.open(socket);
	} catch (error) {
		console.error(error instanceof DaemonUnavailable ? error.message : String(error));
		return undefined;
	}
}

async function ask(socket: string, args: string[], json: boolean): Promise<number> {
	const text = args.length === 0 || (args.length === 1 && args[0] === "-") ? readFileSync(0, "utf8") : args.join(" ");
	if (!text.trim()) {
		console.error(USAGE);
		return 2;
	}
	const client = await connect(socket);
	if (client === undefined) return 3;
	const requestId = randomUUID();
	const command = parseCommand(text);
	if (command !== undefined) {
		const reply = await client.request({ op: "command", requestId, ...command });
		client.close();
		if (reply.type !== "reply") {
			console.error(reply.type === "error" ? reply.message : "unexpected reply");
			return 1;
		}
		console.log(json ? JSON.stringify({ requestId, command: command.name, text: reply.text }) : reply.text);
		return 0;
	}
	const settled = new Promise<Extract<Reply, { type: "settled" }>>((resolve) =>
		client.on((reply) => {
			if (reply.type === "settled" && reply.requestId === requestId) resolve(reply);
		}),
	);
	const accepted = await client.request({ op: "submit", requestId, text, source: "cli", wait: true });
	if (accepted.type === "error") {
		console.error(accepted.message);
		client.close();
		return 1;
	}
	const result = await Promise.race([settled, client.closed.then(() => undefined)]);
	client.close();
	if (result === undefined) {
		console.error("June closed the connection before answering; the request is still queued.");
		return 1;
	}
	if (json) console.log(JSON.stringify({ requestId, status: result.status, text: result.text, reason: result.reason }));
	else if (result.status === "done") console.log(result.text ?? "");
	else console.error(`unanswered: ${result.reason}`);
	return result.status === "done" ? 0 : 1;
}

/** What June uses (tools, skills, journal) and the director's art picks, since WHEN (7 days by default). */
async function usageReport(p: ReturnType<typeof paths>, args: string[], json: boolean): Promise<number> {
	const at = args.indexOf("--since");
	const since = at >= 0 ? parseSince(args[at + 1] ?? "") : Date.now() - 7 * 24 * 60 * 60_000;
	if (since === undefined) {
		console.error("--since takes 30m, 2h, 3d, 16:20, or a date");
		return 2;
	}
	const { readRows, renderUsage, summarize } = await import("./usage.ts");
	const { loadManifest } = await import("./expression.ts");
	const { TEMPLATES } = await import("./init.ts");
	// Her tools and her conversation from the daemon when it runs; the report still reads without them.
	const client = await Client.open(p.socket).catch(() => undefined);
	const reply = client ? await client.request({ op: "status", requestId: randomUUID() }).catch(() => undefined) : undefined;
	client?.close();
	const status = reply?.type === "status" ? (reply.status as { tools?: string[]; conversation?: number }) : undefined;
	const pool = loadManifest([`${p.data}/avatar/manifest.json`, `${TEMPLATES}avatar/manifest.json`], createLogger({ sink: () => {} }));
	const report = summarize(readRows(p.database), since, status?.tools ?? [], pool, status?.conversation ?? 1);
	console.log(json ? JSON.stringify(report) : renderUsage(report));
	return 0;
}

async function transcript(p: ReturnType<typeof paths>, args: string[], json: boolean): Promise<number> {
	let limit: number | undefined;
	let since: number | undefined;
	let until: number | undefined;
	let detail = false;
	let search: string | undefined;
	let around: number | undefined;
	let before: number | undefined;
	let after: number | undefined;
	let kinds: string[] | undefined;
	let oldest = false;
	let hide: { action: "add" | "remove" | "list"; range?: [number, number] } | undefined;
	const count = (text: string | undefined) => (/^\d+$/.test(text ?? "") ? Number(text) : undefined);
	for (let i = 0; i < args.length; i++) {
		const next = args[i + 1];
		if (args[i] === "--detail") detail = true;
		else if (args[i] === "--oldest") oldest = true;
		else if (args[i] === "--last" && /^[1-9]\d*$/.test(next ?? "")) limit = Number(args[++i]);
		else if (args[i] === "--since" && (since = parseSince(next ?? "")) !== undefined) i++;
		else if (args[i] === "--until" && (until = parseSince(next ?? "")) !== undefined) i++;
		else if (args[i] === "--search" && next?.trim()) search = args[++i];
		else if (args[i] === "--around" && (around = count(next)) !== undefined) i++;
		else if (args[i] === "--before" && (before = count(next)) !== undefined) i++;
		else if (args[i] === "--after" && (after = count(next)) !== undefined) i++;
		else if (args[i] === "--kinds" && next?.split(",").every((k) => (KINDS as readonly string[]).includes(k))) kinds = args[++i]!.split(",");
		else if ((args[i] === "--hide" || args[i] === "--unhide") && parseRange(next ?? "")) hide = { action: args[i] === "--hide" ? "add" : "remove", range: parseRange(args[++i]!)! };
		else if (args[i] === "--hidden") hide = { action: "list" };
		else {
			console.error(USAGE);
			return 2;
		}
	}
	const user = String(readConfigFile(p).user?.name ?? "") || "user";
	if (hide || search !== undefined || around !== undefined || until !== undefined || kinds !== undefined) {
		const client = await connect(p.socket);
		if (client === undefined) return 3;
		const reply = hide
			? await client.request({ op: "hide", requestId: randomUUID(), action: hide.action, ...(hide.range ? { from: hide.range[0], to: hide.range[1] } : {}) })
			: await client.request({
					op: "timeline",
					requestId: randomUUID(),
					...(around !== undefined ? { around, ...(before !== undefined ? { before } : {}), ...(after !== undefined ? { after } : {}) } : { query: search ?? "", ...(since !== undefined ? { since } : {}), ...(until !== undefined ? { until } : {}), ...(kinds ? { kinds } : {}), ...(limit ? { limit } : {}), ...(oldest ? { oldest: true } : {}) }),
				});
		client.close();
		if (reply.type === "hidden") {
			if (json) console.log(JSON.stringify({ ranges: reply.ranges }));
			else console.log(reply.ranges.length ? reply.ranges.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join("\n") : "nothing hidden");
			return 0;
		}
		if (reply.type !== "timeline") {
			console.error(reply.type === "error" ? reply.message : "unexpected reply");
			return 1;
		}
		if (json) console.log(JSON.stringify({ more: reply.more, items: reply.items }));
		else if (reply.items.length === 0) console.log("nothing found");
		else console.log(`${renderTimeline(reply.items, { user, ...(search && around === undefined ? { query: search } : {}), ...(around !== undefined ? { mark: around } : {}) })}${reply.more ? "\n(more not shown)" : ""}`);
		return 0;
	}
	const client = await connect(p.socket);
	if (client === undefined) return 3;
	const reply = await client.request({ op: "history", requestId: randomUUID(), ...(limit ? { limit } : {}), ...(since !== undefined ? { since } : {}) });
	client.close();
	if (reply.type !== "history") {
		console.error(reply.type === "error" ? reply.message : "unexpected reply");
		return 1;
	}
	if (json) console.log(JSON.stringify({ earlier: reply.earlier, entries: reply.entries }));
	else console.log(renderHistory(reply.entries, { detail, user, earlier: reply.earlier }));
	return 0;
}

async function device(socket: string, args: string[], json: boolean): Promise<number> {
	const [action, name, ...extra] = args;
	if (!((action === "list" && name === undefined) || ((action === "add" || action === "revoke") && name !== undefined)) || extra.length > 0) {
		console.error(USAGE);
		return 2;
	}
	const client = await connect(socket);
	if (client === undefined) return 3;
	const reply = await client.request({ op: "device", requestId: randomUUID(), action, ...(name ? { name } : {}) });
	client.close();
	if (reply.type !== "devices") {
		console.error(reply.type === "error" ? reply.message : "unexpected reply");
		return 1;
	}
	if (json) console.log(JSON.stringify({ devices: reply.devices, ...(reply.token ? { token: reply.token } : {}), ...(reply.closed !== undefined ? { closed: reply.closed } : {}) }));
	else if (action === "add") console.log(`${name}: ${reply.token}\nShown once; paste it into the device. Revoke with: june device revoke ${name}`);
	else if (action === "revoke") console.log(`revoked ${name}${reply.closed ? `, closed ${reply.closed} connection${reply.closed === 1 ? "" : "s"}` : ""}`);
	else if (reply.devices.length === 0) console.log("no devices");
	else for (const d of reply.devices) console.log(`${d.name}\tadded ${d.createdAt}${d.connections ? `\t${d.connections} connected` : ""}`);
	return 0;
}

async function status(socket: string, json: boolean): Promise<number> {
	const client = await Client.open(socket).catch(() => undefined);
	if (client === undefined) {
		if (json) console.log(JSON.stringify({ ok: false, socket, error: "daemon unavailable" }));
		else console.error(`June is not running (${socket})`);
		return 3;
	}
	const reply = await client.request({ op: "status", requestId: randomUUID() });
	client.close();
	if (reply.type !== "status") {
		console.error(reply.type === "error" ? reply.message : "unexpected reply");
		return 1;
	}
	if (json) console.log(JSON.stringify(reply.status));
	else console.log(formatStatus(reply.status));
	return 0;
}

/** Print one of the boards (see board.ts) the way the clients get it, or as plain lines. */
async function board(socket: string, which: "agenda" | "agents", json: boolean): Promise<number> {
	const client = await Client.open(socket).catch(() => undefined);
	if (client === undefined) {
		console.error(`June is not running (${socket})`);
		return 3;
	}
	const reply = await client.request({ op: which, requestId: randomUUID() });
	client.close();
	if (reply.type === "agenda") console.log(json ? JSON.stringify(reply.agenda) : formatAgenda(reply.agenda));
	else if (reply.type === "agents") console.log(json ? JSON.stringify(reply.agents) : formatAgents(reply.agents));
	else {
		console.error(reply.type === "error" ? reply.message : "unexpected reply");
		return 1;
	}
	return 0;
}

function formatAgenda(a: Agenda): string {
	const row = (e: AgendaEntry) => {
		const t = a.tasks[e.task];
		return `  ${(e.time ?? "").padEnd(5)} ${(t?.state ?? "").padEnd(4)} ${t?.title ?? e.task}${e.extra ? `  (${e.extra.replace(/\s+/g, " ")})` : ""}  · ${t?.project ?? ""}`;
	};
	const lines = [`Agenda for ${a.today}`];
	if (a.overdue.length > 0) lines.push("Overdue", ...a.overdue.map(row));
	for (const [i, day] of a.days.entries()) if (i === 0 || day.entries.length > 0) lines.push(i === 0 ? "Today" : day.date, ...day.entries.map(row));
	lines.push(`By state: ${Object.entries(a.counts).map(([s, n]) => `${s} ${n}`).join(", ")}`);
	return lines.join("\n");
}

function formatAgents(a: Agents): string {
	const title = (key?: string) => (key ? (a.tasks[key]?.title ?? key) : "no task");
	const kinds = { blocked: "blocked on a prompt", asks: "asks you", review: "ready for you to evaluate" };
	const lines: string[] = [];
	const down = a.hosts.filter((h) => !h.ok);
	if (down.length > 0) lines.push(`Unreachable: ${down.map((h) => `${h.host} (${h.error})`).join(", ")}`);
	lines.push(`Needs you: ${a.needs.length === 0 ? "nothing" : ""}`);
	for (const n of a.needs) lines.push(`  ${n.level} ${kinds[n.kind]}: ${title(n.task)}${n.worker ? ` · ${n.worker.host}/${n.worker.terminal}` : ""}`);
	lines.push(`Workers: ${a.workers.length === 0 ? "none" : ""}`);
	for (const w of a.workers) lines.push(`  ${w.agent}@${w.host}/${w.terminal} ${w.status}: ${w.taskKey ? title(w.taskKey) : (w.title ?? w.cwd)}`);
	if (a.queued.length > 0) lines.push("Queued:");
	for (const k of a.queued) {
		const t = a.tasks[k]!;
		lines.push(`  ${t.title} · ${t.agent ?? "?"} on ${t.host ?? "?"}${t.scheduled ? ` · ${t.scheduled}` : ""}${t.dependency && t.dependency.kind !== "ready" ? ` · ${t.dependency.kind}: ${t.dependency.reason}` : ""}`);
	}
	if (a.reviewing.length > 0) lines.push("In agent review:");
	for (const k of a.reviewing) lines.push(`  ${a.tasks[k]!.title}${a.tasks[k]!.reviewParent ? " (the review)" : ""}`);
	if (a.recent.length > 0) lines.push("Reported today:");
	for (const k of a.recent) {
		const t = a.tasks[k]!;
		lines.push(`  ${t.state} ${t.title}: ${t.headline?.text ?? ""}`);
	}
	return lines.join("\n");
}

function formatStatus(s: Status): string {
	return [
		`June ${s.version}, pid ${s.pid}, up since ${s.startedAt}`,
		`code ${s.source}`,
		`model ${s.model} (${s.thinkingLevel})`,
		`conversation ${s.conversation}: ${s.entries} entries, ${s.busy ? "working" : "idle"}${s.background ? `, ${s.background} in the background` : ""}${s.queued ? `, ${s.queued} queued` : ""}`,
		...(s.databaseBytes !== undefined ? [`database ${formatSize(s.databaseBytes)}`] : []),
		`tools ${s.tools.join(", ")}`,
		...(s.remote ? [`remote 127.0.0.1:${s.remote.port}: ${s.remote.error ? `not listening, ${s.remote.error}` : `${s.remote.connections} connected`}`] : []),
	].join("\n");
}

async function doctor(): Promise<number> {
	const checks: [string, () => string | Promise<string>][] = [];
	const p = paths();
	let config: ReturnType<typeof loadConfig> | undefined;
	const check = (name: string, run: () => string | Promise<string>) => checks.push([name, run]);
	check("config", () => {
		config = loadConfig(p);
		return `${p.config}/config.json${config.daemonHost ? `, daemon on ${config.daemonHost}` : ""}`;
	});
	check("declared config", () => {
		// June's config is deployed from ~/.agents; a copy edited in place drifts until the next june harness apply undoes it.
		const declared = `${homedir()}/.agents/june/config.json`;
		if (!existsSync(declared)) return `no ${declared}; nothing to compare`;
		if (!readFileSync(declared).equals(readFileSync(`${p.config}/config.json`)))
			throw new Error(`${p.config}/config.json differs from ${declared}; change the declared one and run june harness apply`);
		return `matches ${declared}`;
	});
	check("identity", () => {
		if (config!.soulFile === undefined) throw new Error(`no SOUL.org in ${p.data}; june init creates it from the templates`);
		accessSync(config!.soulFile, constants.R_OK);
		const memory = existsSync(config!.memoryFile!) ? config!.memoryFile : `${config!.memoryFile} (not yet created)`;
		return `${config!.soulFile}; memory ${memory}; instructions ${config!.instructionsFile ?? "none"}`;
	});
	check("model", async () => {
		const secrets = readEnvFiles(config!.envFiles);
		const models = await juneModels(paths(), config!, secrets);
		const { provider, modelId } = config!.model.chat;
		if (models.getModel(provider, modelId) === undefined) throw new Error(`${provider}/${modelId} is not in ${config!.providersFile}`);
		const { focus, patter, expression } = config!.model;
		for (const [name, mode] of Object.entries({ focus, patter, expression })) {
			if (mode === undefined) continue;
			if (mode.provider !== provider) models.setProvider(juneProvider(config!.providersFile, mode.provider));
			if (models.getModel(mode.provider, mode.modelId) === undefined) throw new Error(`${name} model ${mode.provider}/${mode.modelId} is not in ${config!.providersFile}`);
		}
		const auth = await models.getAuth(provider);
		// The service reads keys from its EnvironmentFile, which an ordinary shell does not have.
		const modes = Object.entries({ focus, patter, expression }).flatMap(([name, m]) => (m ? [`${name} ${m.provider}/${m.modelId} ${m.thinkingLevel}`] : []));
		const both = [`chat ${provider}/${modelId} ${config!.model.chat.thinkingLevel}`, ...modes].join(", ");
		if (auth === undefined) return `${both}; no key in this shell, the service has its own`;
		return `${both}, key from ${auth.source ?? "?"}`;
	});
	check("daemon", async () => {
		const client = await Client.open(p.socket);
		const reply = await client.request({ op: "status", requestId: randomUUID() });
		client.close();
		if (reply.type !== "status") throw new Error("bad status reply");
		return `pid ${reply.status.pid}`;
	});
	check("hc", async () => {
		const status = JSON.parse(await runProcess(["hc", "server", "status", "--json"], 5000));
		const machines = JSON.parse(await runProcess(["hc", "machine", "ls", "--json"], 5000)).machines ?? [];
		const others = machines.map((m: { name: string; state?: string }) => `${m.name} ${m.state ?? "?"}`).join(", ");
		return `core ${status.core?.name ?? "?"} ${status.version ?? "?"}, ${status.live ?? 0} live terminals${others ? `; machines: ${others}` : ""}`;
	});
	check("org", async () => {
		accessSync(config!.org.root, constants.R_OK);
		await runProcess(["rg", "--version"], 5000);
		return config!.org.root;
	});
	check("org-dispatch", async () => {
		await runProcess(["sh", "-c", "command -v org-dispatch"], 5000);
		return "on PATH";
	});
	check("skills", async () => `${(await findSkills(config!.skillDirs)).length} in ${config!.skillDirs.join(", ")}`);

	let failed = 0;
	for (const [name, run] of checks) {
		try {
			console.log(`ok    ${name}: ${await run()}`);
		} catch (error) {
			failed++;
			console.log(`FAIL  ${name}: ${(error as Error).message}`);
			if (name === "config") break;
		}
	}
	return failed === 0 ? 0 : 1;
}

// A pipe takes stdout asynchronously, so exiting at once cut piped output at 8 KiB, such as the
// dispatcher's `june agents pick --json`. An empty write calls back once the writes before it flush.
const exit = (code: number) => process.stdout.write("", () => process.stderr.write("", () => process.exit(code)));
main(process.argv.slice(2)).then(exit, (error) => {
	console.error(error instanceof Error ? error.message : error);
	exit(1);
});

/**
 * `june org-work`: this host's runtime folders by verdict; `--clean` removes those the rules let go (src/org-work.ts).
 * Each host where agents work runs it weekly from its own timer (programs.june.orgWork in nix/home/org.nix), passing
 * --keep PATH (repeatable), --record FILE and --after-days N; --root and --org override ~/.local/state/org-work and ~/org.
 */
async function orgWorkCommand(args: string[], json: boolean): Promise<number> {
	const { survey, clean } = await import("./org-work.ts");
	const { expandHome } = await import("./config.ts");
	const { createLogger } = await import("./runtime.ts");
	const values = (flag: string) => args.flatMap((a, i) => (a === flag && args[i + 1] !== undefined ? [args[i + 1]!] : []));
	const one = (flag: string) => values(flag).at(-1);
	const known = new Set(["--clean", "--keep", "--record", "--after-days", "--root", "--org"]);
	for (let i = 0; i < args.length; i++) {
		if (!known.has(args[i]!)) { console.error(`june org-work: unknown argument ${args[i]}`); return 2; }
		if (args[i] !== "--clean") i++;
	}
	const afterDays = Number(one("--after-days") ?? 14);
	if (!Number.isInteger(afterDays) || afterDays < 1) { console.error("june org-work: --after-days must be a whole number, 1 or more"); return 2; }
	const now = new Date();
	const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
	const options = { root: expandHome(one("--root") ?? "~/.local/state/org-work"), org: expandHome(one("--org") ?? "~/org"), afterDays, keep: values("--keep").map(expandHome), today };
	const record = one("--record");
	if (args.includes("--clean")) {
		const result = await clean({ ...options, ...(record ? { record: expandHome(record) } : {}), log: createLogger() });
		if (json) console.log(JSON.stringify(result));
		else console.log(`removed ${result.deleted.length}, could not remove ${result.failed.length}, waiting for you ${result.waiting.length}`);
		return result.failed.length ? 1 : 0;
	}
	const folders = await survey(options);
	if (json) { console.log(JSON.stringify(folders)); return 0; }
	const gb = (n: number) => (n / 1e9).toFixed(2);
	for (const verdict of ["delete", "unsaved", "unlinked", "keep", "open", "recent"] as const) {
		const these = folders.filter((f) => f.verdict === verdict);
		if (!these.length) continue;
		console.log(`${verdict}: ${these.length} folders, ${gb(these.reduce((n, f) => n + f.bytes, 0))} GB`);
		for (const f of these) console.log(`  ${gb(f.bytes).padStart(6)} GB  ${f.dir}${f.why ? `  (${f.why})` : ""}`);
	}
	return 0;
}

/** `june accounts [apply]`: this host's numbered logins, from config.json's accounts and the private ACCOUNTS.org (src/accounts.ts). */
async function accountsCommand(p: ReturnType<typeof paths>, args: string[], json: boolean): Promise<number> {
	const a = await import("./accounts.ts");
	const config = a.accountsConfig(readConfigFile(p).accounts);
	if (!Object.keys(config.harnesses).length) {
		console.error("june accounts: config.json names no accounts");
		return 1;
	}
	if (args[0] === "apply" && args.length === 1) {
		const result = a.apply(config);
		const claude = await claudeStates(a, config, true);
		const updated = claude.flatMap((c) => (c.error || !c.parts.length ? [] : [`${c.name}: ${c.parts.join(", ")}`]));
		result.problems.push(...claude.flatMap((c) => (c.error ? [`${c.name}: ${c.error}`] : [])));
		if (json) console.log(JSON.stringify({ ...result, claude: updated }));
		else {
			for (const f of result.folders) console.log(`made    ${f}`);
			if (result.links) console.log(`linked  ${result.links} shared entries`);
			for (const w of result.wrappers) console.log(`wrote   ${w}`);
			for (const r of result.removed) console.log(`removed ${r}`);
			for (const a of result.adopted) console.log(`adopted ${a}`);
			for (const u of updated) console.log(`updated ${u}`);
			for (const problem of result.problems) console.log(`problem ${problem}`);
		}
		return result.problems.length ? 1 : 0;
	}
	if (args[0] === "login" && args.length <= 2) return accountsLogin(a, config, p, args[1]);
	if (args[0] === "pick" && args.length >= 2) {
		const rest = args.slice(2);
		let model: string | undefined;
		let explain = false;
		let trust = false;
		for (let i = 0; i < rest.length; i++) {
			if (rest[i] === "--explain") explain = true;
			else if (rest[i] === "--trust") trust = true;
			else if (rest[i] === "--model" && rest[i + 1]) model = rest[++i];
			else {
				console.error(USAGE);
				return 2;
			}
		}
		return accountsPick(a, config, p, args[1]!, explain, trust, model);
	}
	if (args[0] === "trust" && (args.length === 2 || args.length === 3)) return accountsTrust(a, config, args[1]!, args[2] ?? here());
	if (args[0] === "check" && args.length >= 2) {
		const rest = args.slice(2);
		let model: string | undefined;
		let fresh = false;
		for (let i = 0; i < rest.length; i++) {
			if (rest[i] === "--refresh") fresh = true;
			else if (rest[i] === "--model" && rest[i + 1]) model = rest[++i];
			else {
				console.error(USAGE);
				return 2;
			}
		}
		return accountsCheck(a, config, p, args[1]!, fresh, json, model);
	}
	if (args.length) {
		console.error(USAGE);
		return 2;
	}
	const rows = await a.status(config, people(p, a.parseAccountsOrg));
	for (const c of await claudeStates(a, config, false)) {
		const row = rows.find((r) => r.name === c.name);
		if (c.error) row?.problems.push(c.error);
		else if (c.parts.length) row?.problems.push(`Claude ${c.parts.join(", ")} out of date; run june accounts apply`);
	}
	if (json) {
		console.log(JSON.stringify(rows));
		return 0;
	}
	const nameWidth = Math.max(8, ...rows.map((x) => x.name.length));
	const labelWidth = Math.max(...rows.map((x) => (x.label ?? "").length)) + 1;
	for (const r of rows) {
		const who = r.email ?? (r.loggedIn ? "logged in" : "not logged in");
		console.log(`${r.name.padEnd(nameWidth)} ${(r.label ?? "").padEnd(labelWidth)} ${who}${r.expected && r.email !== r.expected ? `  (expects ${r.expected})` : ""}${r.reserved ? `  (${a.RESERVED})` : ""}`);
		for (const problem of r.problems) console.log(`${"".padEnd(nameWidth)} ${problem}`);
	}
	return rows.some((r) => r.problems.length) ? 1 : 0;
}

/**
 * Each Claude account folder's trust, MCP servers and first-run answers, brought up to ~/.agents/claude's declarations
 * when `write` (claude-state.ts): per folder, what was out of date, or why it could not be.
 */
async function claudeStates(
	a: typeof import("./accounts.ts"),
	config: import("./accounts.ts").AccountsConfig,
	write: boolean,
): Promise<{ name: string; parts: string[]; error?: string }[]> {
	const accounts = a.slots(config).filter((s) => s.harness === "claude" && s.dir && existsSync(s.dir));
	if (!accounts.length) return [];
	const c = await import("./claude-state.ts");
	const p = a.places();
	const roots = c.pretrustRoots(p.home);
	return accounts.map((slot) => {
		try {
			return { name: slot.name, parts: c.claudeState(slot, p, roots, write) };
		} catch (error) {
			return { name: slot.name, parts: [], error: (error as Error).message };
		}
	});
}

/** `june accounts login [NAME]`: sign in each login this host lacks, or NAME, as the person ACCOUNTS.org names. */
async function accountsLogin(a: typeof import("./accounts.ts"), config: import("./accounts.ts").AccountsConfig, p: ReturnType<typeof paths>, name?: string): Promise<number> {
	const who = people(p, a.parseAccountsOrg);
	const rows = await a.status(config, who);
	const chosen = name ? rows.filter((r) => r.name === name) : rows.filter((r) => !r.loggedIn);
	if (name && !chosen.length) {
		console.error(`june accounts login: ${name} is not one of ${rows.map((r) => r.name).join(", ")}`);
		return 2;
	}
	if (!chosen.length) {
		console.log("Every login on this host is signed in.");
		return 0;
	}
	let failed = 0;
	for (const slot of chosen) {
		const person = [slot.expected, slot.label && `(${slot.label})`].filter(Boolean).join(" ") || "the right person";
		console.log(`\n${slot.name}: sign in to ${a.PROVIDERS[slot.provider]} as ${person}. Use a private browser window, or sign out first.`);
		if (slot.harness === "agy") console.log("Antigravity starts; sign in there, then quit it.");
		const command = a.loginCommand(slot, slot.expected);
		const run = spawnSync(command[0]!, command.slice(1), { stdio: "inherit" });
		if (run.error || run.status !== 0) {
			console.error(`${slot.name}: login failed: ${run.error?.message ?? run.signal ?? `exit ${run.status}`}`);
			failed++;
			continue;
		}
		const now = (await a.status(config, who)).find((r) => r.name === slot.name)!;
		// OpenCode can exit 0 even when sign-in failed. Check the account too.
		if (!now.loggedIn) {
			console.log(`${slot.name}: not signed in.`);
			failed++;
		} else if (now.problems.length) {
			for (const problem of now.problems) console.log(`${slot.name}: ${problem}`);
			failed++;
		} else console.log(`${slot.name}: signed in as ${now.email ?? "an account June cannot name"}.`);
	}
	if (chosen.some((s) => s.harness === "claude"))
		for (const c of await claudeStates(a, config, true)) if (c.error) console.log(`${c.name}: ${c.error}`);
	return failed ? 1 : 0;
}

/**
 * The daemon host's quota from its listener (GET /quota), authorised by this device's desktop token, as the desktop
 * client connects: undefined when it cannot be reached. JUNE_DAEMON_URL overrides https://june.HOST.
 */
async function daemonQuotas(remote: NonNullable<ReturnType<typeof remoteHost>>, fresh: boolean): Promise<import("./accounts.ts").Quota[] | undefined> {
	const base = process.env.JUNE_DAEMON_URL?.replace(/\/+$/, "") || remote.url?.replace(/^ws/, "http").replace(/\/+$/, "") || `https://june.${remote.host}`;
	const tokenFile = process.env.JUNE_DESKTOP_TOKEN_FILE || `${homedir()}/.local/state/june-desktop/token`;
	let token: string;
	try {
		token = readFileSync(tokenFile, "utf8").trim();
	} catch {
		return undefined;
	}
	try {
		const response = await fetch(`${base}/quota${fresh ? "?refresh=1" : ""}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(fresh ? 30_000 : 8_000) });
		if (!response.ok) return undefined;
		const body = (await response.json()) as { quotas?: unknown };
		return Array.isArray(body.quotas) ? (body.quotas as import("./accounts.ts").Quota[]) : undefined;
	} catch {
		return undefined;
	}
}

/**
 * The quota this host's runner keeps from the runner channel (src/runner-link.ts): live while its last snapshot is
 * recent or was just refreshed, otherwise its rows marked stale; undefined without a runner or a channel.
 */
async function runnerQuotas(p: ReturnType<typeof paths>, fresh: boolean): Promise<{ live: boolean; quotas: import("./accounts.ts").Quota[] } | undefined> {
	const { hostRequest, hostSocket } = await import("./host.ts");
	const reply = await hostRequest(hostSocket(p), { op: fresh ? "quota-refresh" : "quota" }, fresh ? 35_000 : 5_000).catch(() => undefined);
	const quota = reply?.ok ? (reply.quota as { live?: boolean; at?: number; quotas?: import("./accounts.ts").Quota[] } | undefined) : undefined;
	if (!Array.isArray(quota?.quotas)) return undefined;
	const live = fresh || (quota.live === true && typeof quota.at === "number" && Date.now() - quota.at < RUNNER_QUOTA_MS);
	return { live, quotas: live ? quota.quotas : quota.quotas.map((q) => ({ ...q, stale: true, error: q.error ?? "the runner's quota snapshot is old" })) };
}

/**
 * Every account's quota. Only the daemon's host reads providers, through one shared, rate-limit-aware reader
 * (accounts.ts sharedQuotas) that the daemon keeps fresh; a caller there reads providers itself only when the
 * daemon's copy is ten minutes old, or for --refresh. A worker host never reads them: it asks the daemon host's
 * listener, and while that cannot be reached it uses its last answer, marked stale.
 */
async function currentQuotas(a: typeof import("./accounts.ts"), config: import("./accounts.ts").AccountsConfig, p: ReturnType<typeof paths>, fresh = false) {
	const file = `${p.state}/quota.json`;
	const remote = remoteHost(p, "quota");
	if (!remote) return a.sharedQuotas(config, people(p, a.parseAccountsOrg), file, { maxAge: 600, force: fresh });
	// The host runner's channel first: the daemon's last pushed snapshot, or with --refresh a fresh one asked for.
	const runner = await runnerQuotas(p, fresh);
	if (runner?.live) return runner.quotas;
	const saved = fresh ? undefined : a.cached(file, 120);
	if (saved) return saved;
	const quotas = await daemonQuotas(remote, fresh);
	if (quotas) {
		a.save(file, quotas);
		return quotas;
	}
	// Before the runner's first live snapshot: its saved rows, each marked stale.
	if (runner) return runner.quotas;
	const last = a.savedQuotas(file)?.quotas ?? [];
	return last.map((q) => ({ ...q, stale: true, error: q.error ?? `${remote.host} did not answer for its quota` }));
}

/**
 * `june accounts pick HARNESS [--explain]`: the login the plain-name wrapper runs, printed alone. Without fresh quota
 * for any account it falls back to the lowest-numbered login, so a session still starts. The account reserved for June is
 * never picked, nor fallen back to.
 */
async function accountsPick(
	a: typeof import("./accounts.ts"),
	config: import("./accounts.ts").AccountsConfig,
	p: ReturnType<typeof paths>,
	harness: string,
	explain: boolean,
	trustHere = false,
	model?: string,
): Promise<number> {
	if (!a.isHarness(harness) || !config.harnesses[harness]) {
		console.error(`june accounts pick: ${harness} has no accounts here`);
		return 2;
	}
	const rows = (await a.status(config, people(p, a.parseAccountsOrg))).filter((r) => r.harness === harness && r.loggedIn && !r.problems.length);
	if (!rows.length) {
		console.error(`june accounts pick: no ${harness} login here is signed in as ACCOUNTS.org expects; run june accounts login`);
		return 1;
	}
	const open = rows.filter((r) => !r.reserved);
	if (!open.length) {
		console.error(`june accounts pick: ${rows.map((r) => r.name).join(", ")} is ${a.RESERVED}, and no other ${harness} login here can work; run june accounts login`);
		return 1;
	}
	const quotas = await currentQuotas(a, config, p);
	const ranked = a.rank(
		rows.map((slot) => ({ slot, quota: quotas.find((q) => q.provider === slot.provider && q.number === slot.number) })),
		undefined,
		model,
	);
	const chosen = ranked.find((r) => r.usable)?.slot;
	const back = a.soonestBack(ranked);
	const fallback = chosen ? undefined : open[0]!.name;
	if (trustHere) await accountsTrust(a, config, chosen ?? fallback!, here());
	if (explain) console.log(JSON.stringify({ selected: chosen ?? fallback, fallback: !!fallback, accounts: ranked }));
	else {
		if (fallback) console.error(`june accounts pick: no account has fresh quota to spare (${ranked.map((r) => `${r.slot}: ${r.reason}`).join("; ")})${back && `; ${back}`}; using ${fallback}`);
		console.log(chosen ?? fallback);
	}
	return 0;
}

/**
 * `june accounts check NAME [--model MODEL] [--refresh] [--json]`: whether login NAME can still work, and if not, the
 * login of the same harness that would take over. The dispatcher asks this of an idle worker before nudging it, to
 * continue its session on another account rather than nudge one that has run out.
 */
async function accountsCheck(
	a: typeof import("./accounts.ts"),
	config: import("./accounts.ts").AccountsConfig,
	p: ReturnType<typeof paths>,
	name: string,
	fresh: boolean,
	json: boolean,
	model?: string,
): Promise<number> {
	const rows = await a.status(config, people(p, a.parseAccountsOrg));
	const slot = rows.find((r) => r.name === name);
	if (!slot) {
		console.error(`june accounts check: ${name} is not a login here`);
		return 2;
	}
	const mine = rows.filter((r) => r.harness === slot.harness && r.loggedIn && !r.problems.length);
	const quotas = await currentQuotas(a, config, p, fresh);
	const ranked = a.rank(
		mine.map((s) => ({ slot: s, quota: quotas.find((q) => q.provider === s.provider && q.number === s.number) })),
		undefined,
		model,
	);
	// A run the user put on the reserved account is judged by what that account has left; it is never the next one.
	const own = slot.reserved ? a.rank([{ slot, quota: quotas.find((q) => q.provider === slot.provider && q.number === slot.number) }], undefined, model, true)[0] : ranked.find((r) => r.slot === name);
	// Another account of the same provider number shares this one's quota, so it cannot take over.
	const next = ranked.find((r) => r.usable && r.slot !== name && mine.find((s) => s.name === r.slot)?.number !== slot.number)?.slot;
	const usable = own?.usable ?? false;
	// With nothing to take over, say what the wait is, and which account was left alone.
	const kept = mine.find((s) => s.reserved && s.name !== name)?.name;
	const wait = usable || next ? [] : [a.soonestBack(ranked), kept ? `${kept} is ${a.RESERVED}` : ""].filter(Boolean);
	const result = { name, usable, reason: [own?.reason ?? "not signed in here", ...wait].join("; "), ...(next ? { next } : {}) };
	if (json) console.log(JSON.stringify(result));
	else console.log(`${name}: ${result.usable ? "can work" : `out (${result.reason})`}${next ? `; ${next} would take over` : ""}`);
	return 0;
}

/** The working directory as the shell names it: $PWD keeps a symlinked path that process.cwd() resolves. */
function here(): string {
	const pwd = process.env.PWD;
	try {
		if (pwd?.startsWith("/") && realpathSync(pwd) === realpathSync(process.cwd())) return pwd;
	} catch {}
	return process.cwd();
}

/** `june accounts trust NAME [DIR]`: trust DIR's project root (the working directory's by default) in login NAME's harness,
 * as the harness records a "trust this folder" answer. The wrappers run it before each launch; it never stops one. */
async function accountsTrust(a: typeof import("./accounts.ts"), config: import("./accounts.ts").AccountsConfig, name: string, dir: string): Promise<number> {
	const slot = a.slots(config).find((s) => s.name === name);
	if (!slot) {
		console.error(`june accounts trust: ${name} is not a login here`);
		return 2;
	}
	try {
		for (const root of a.trust(slot, await a.projectRoots(dir))) console.error(`${name}: trusted ${root}`);
	} catch (error) {
		console.error(`june accounts trust: ${(error as Error).message}`);
		return 1;
	}
	return 0;
}

/** ACCOUNTS.org beside SOUL.org; empty when it does not exist. */
function people<T>(p: ReturnType<typeof paths>, parse: (text: string) => T): T {
	const file = `${p.data}/ACCOUNTS.org`;
	return parse(existsSync(file) ? readFileSync(file, "utf8") : "");
}

/** `june quota [NAME] [--refresh]`: remaining quota per provider account, cached for two minutes in the state directory. */
async function quotaCommand(p: ReturnType<typeof paths>, args: string[], json: boolean): Promise<number> {
	const a = await import("./accounts.ts");
	const refresh = args.includes("--refresh");
	const names = args.filter((x) => x !== "--refresh");
	if (names.length > 1) {
		console.error(USAGE);
		return 2;
	}
	const config = a.accountsConfig(readConfigFile(p).accounts);
	const name = names[0];
	let only: ((q: { provider: string; number: number }) => boolean) | undefined;
	if (name) {
		const m = /^([a-z]+)(\d)$/.exec(name);
		const provider = m && (a.isHarness(m[1]!) ? a.HARNESSES[m[1]!].provider : Object.hasOwn(a.PROVIDERS, m[1]!) ? m[1] : undefined);
		if (!m || !provider) {
			console.error(`june quota: ${name} is not an account such as codex2 or openai2`);
			return 2;
		}
		only = (q) => q.provider === provider && q.number === Number(m[2]);
	}
	let rows = (await currentQuotas(a, config, p, refresh)).map((q) => a.sinceReset(q));
	if (only) rows = rows.filter(only);
	if (json) {
		console.log(JSON.stringify(rows));
		return 0;
	}
	const reset = (t?: number) => (t ? new Date(t * 1000).toLocaleString("en-CA", { weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }) : "unknown");
	for (const q of rows) {
		console.log(`${a.PROVIDERS[q.provider]} ${q.number}${q.label ? ` (${q.label})` : ""}${q.email ? ` ${q.email}` : ""}${q.source ? `, via ${q.source}` : ""}`);
		if (q.error) console.log(`  ${q.error}`);
		if (q.fetched) console.log(`  read ${reset(q.fetched)}`);
		for (const w of q.windows) console.log(`  ${w.group ? `${w.group}: ` : ""}${w.name}: ${w.remaining}% left, resets ${reset(w.resetAt)}`);
		if (q.resets) console.log(`  ${q.resets.available} free limit reset${q.resets.available === 1 ? "" : "s"} to use${q.resets.expiresAt ? `, by ${new Date(q.resets.expiresAt * 1000).toLocaleString("en-CA", { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}` : ""}`);
	}
	return rows.some((q) => q.error) ? 1 : 0;
}

/** Each roster card with whether it is busy (a live terminal carries its june.agent label) and, on this host, its battery:
 * the tightest window left on the account its harness would pick now. */
async function clankerStanding(p: ReturnType<typeof paths>): Promise<import("./clankers.ts").Standing[]> {
	const { assignClankers, computeStanding, readClankers } = await import("./clankers.ts");
	const { activeRunsByTask } = await import("./runs.ts");
	const a = await import("./accounts.ts");
	const { Herdr } = await import("./tools/herdr.ts");
	const cards = readClankers(p.data);
	const config = loadConfig(p);
	const herdr = new Herdr(config.herdr);
	const here = shortHostname();
	let running = new Map<string, { agent: string }>();
	try {
		running = activeRunsByTask(p.database);
	} catch {}
	const hosts = new Map<string, Awaited<ReturnType<typeof herdr.agents>> | undefined>();
	for (const host of new Set(cards.flatMap((c) => (c.host ? [c.host] : [])))) {
		const found = await herdr.agents(host).catch(() => undefined);
		hosts.set(host, found ? assignClankers(cards, found, { runAgent: (taskId) => running.get(taskId)?.agent }) : undefined);
	}
	const accounts = a.accountsConfig(readConfigFile(p).accounts);
	const logins = await a.status(accounts, people(p, a.parseAccountsOrg));
	const quotas = logins.length ? await currentQuotas(a, accounts, p) : [];
	return computeStanding(cards, hosts, logins, quotas, here);
}

/** `june agents [NAME|pick|leaderboard|history|record]`: roster, picker, run history and leaderboard. */
async function agentsCommand(p: ReturnType<typeof paths>, args: string[], json: boolean): Promise<number> {
	if (args[0] === "pick") return agentsPick(p, args.slice(1).filter((x) => x !== "--explain"), json || args.includes("--explain"));
	if (args[0] === "owners" && args.length === 1) return agentsOwners(p, json);
	if (args[0] === "hosts" && args.length === 1) return agentsHosts(p, json);
	if (args[0] === "record") return agentsRecord(p, args.slice(1));
	if (args[0] === "leaderboard" || args[0] === "stats") return agentsLeaderboard(p, json);
	if (args[0] === "history") return agentsHistory(p, args.slice(1), json);
	if (args.length > 1) {
		console.error(USAGE);
		return 2;
	}
	const { findCard } = await import("./clankers.ts");
	const { statsByAgent } = await import("./runs.ts");
	let rows = await clankerStanding(p);
	if (!rows.length) {
		console.error(`june agents: ${p.data}/clankers holds no clankers`);
		return 1;
	}
	const { stats } = statsByAgent(p.database);
	for (const row of rows) {
		const s = stats.get(row.card.slug);
		if (s) row.stats = { rank: s.rank, runs: s.runs, completed: s.completed, failed: s.failed, handoffs: s.handoffs, parked: s.parked, xp: s.xp, level: s.level, title: s.title, ...(s.avgDurationMs !== undefined ? { avgDurationMs: s.avgDurationMs } : {}), ...(s.lastRunAt !== undefined ? { lastRunAt: s.lastRunAt } : {}) };
	}
	if (args[0]) {
		const card = findCard(rows.map((r) => r.card), args[0]);
		if (!card) {
			console.error(`june agents: no clanker called ${args[0]}; the clankers are ${rows.map((r) => r.card.name).join(", ")}`);
			return 2;
		}
		rows = rows.filter((r) => r.card === card);
	}
	if (json) {
		console.log(JSON.stringify(args[0] ? rows[0] : rows));
		return 0;
	}
	const battery = (b: import("./clankers.ts").Standing["battery"]) =>
		!b ? "" : "account" in b && b.weeklyUnread ? `weekly unread, via ${b.account}${b.reason !== undefined ? `; waits: ${b.wait}` : ""}` : "account" in b ? `${b.weekly}% weekly, ${b.resetUnknown ? "reset unknown" : `resets in ${b.hours < 48 ? `${Math.round(b.hours)}h` : `${Math.round(b.hours / 24)}d`}`}, via ${b.account}${b.reason !== undefined ? `; waits: ${b.wait}` : ""}` : b.reason;
	if (args[0]) {
		const { card, status, terminal, battery: b, stats: s } = rows[0]!;
		const runSummary = s ? `#${s.rank}${s.level !== undefined ? ` · Lv.${s.level} ${s.title ?? ""} (${s.xp ?? 0} XP)` : ""} · ${s.runs} run${s.runs === 1 ? "" : "s"} (${s.completed} ok${s.handoffs ? `, ${s.handoffs} handoff` : ""}${s.parked ? `, ${s.parked} parked` : ""}${s.avgDurationMs ? `, ${formatDuration(s.avgDurationMs)} avg` : ""})` : undefined;
		console.log(`${card.name} (${card.slug})`);
		const load = rows[0]!.running ? `, ${rows[0]!.running} of ${rows[0]!.tasks} tasks` : "";
		for (const [k, v] of [["host", card.host], ["harness", card.harness], ["model", card.model ?? "the harness's default"], ["effort", card.effort ?? "the harness's default"], ["status", terminal ? `${status} in ${terminal}${load}` : status], ["battery", battery(b)], ["history", runSummary]] as const)
			if (v) console.log(`  ${k.padEnd(8)} ${v}`);
		for (const problem of card.problems) console.log(`  problem  ${problem}`);
		if (card.instructions) console.log(`\n${card.instructions}`);
		return card.problems.length ? 1 : 0;
	}
	const width = Math.max(...rows.map((r) => r.card.name.length));
	for (const { card, status, terminal, running, tasks, battery: b } of rows) {
		const kit = [card.harness, card.model, card.effort].filter(Boolean).join(" ");
		const shown = terminal ? `${status} ${terminal}${running ? ` ${running}/${tasks}` : ""}` : status;
		console.log(`${card.name.padEnd(width)}  ${(card.host ?? "?").padEnd(4)}  ${kit.padEnd(28)}  ${shown.padEnd(16)}  ${battery(b)}`);
		for (const problem of card.problems) console.log(`${"".padEnd(width)}  ${problem}`);
	}
	return 0;
}

function formatDuration(ms?: number): string {
	if (ms === undefined || ms < 0) return "—";
	const sec = Math.round(ms / 1000);
	if (sec < 60) return `${sec}s`;
	const min = Math.floor(sec / 60);
	if (min < 60) return `${min}m`;
	const h = Math.floor(min / 60);
	const m = min % 60;
	return m ? `${h}h ${m}m` : `${h}h`;
}

/** `june agents record start|end ...`: called by org-dispatch to record run history in june.sqlite. */
async function agentsRecord(p: ReturnType<typeof paths>, args: string[]): Promise<number> {
	const phase = args[0];
	const rest = args.slice(1);
	const flag = (name: string): string | undefined => {
		const i = rest.indexOf(name);
		if (i < 0) return undefined;
		const val = rest[i + 1];
		rest.splice(i, 2);
		return val;
	};
	const { recordRunEnd, recordRunStart } = await import("./runs.ts");
	const at = flag("--at");
	const atMs = at !== undefined && Number.isFinite(Number(at)) ? Number(at) : undefined;
	if (phase === "start") {
		recordRunStart(p.database, {
			run: flag("--run") ?? "",
			taskId: flag("--task") ?? "",
			taskTitle: flag("--title") ?? "",
			agent: flag("--agent") ?? "",
			harness: flag("--harness") ?? "",
			host: flag("--host") ?? "",
			model: flag("--model") ?? "",
			...(atMs !== undefined ? { startedAt: atMs } : {}),
		});
		return 0;
	}
	if (phase === "end") {
		const sw = flag("--switches");
		recordRunEnd(p.database, {
			run: flag("--run") ?? "",
			outcome: flag("--outcome") ?? "",
			taskId: flag("--task"),
			taskTitle: flag("--title"),
			agent: flag("--agent"),
			harness: flag("--harness"),
			host: flag("--host"),
			model: flag("--model"),
			...(atMs !== undefined ? { endedAt: atMs } : {}),
			...(sw !== undefined && Number.isFinite(Number(sw)) ? { switches: Number(sw) } : {}),
			note: flag("--note") ?? "",
		});
		return 0;
	}
	console.error("usage: june agents record start|end --run ID ...");
	return 2;
}

/** Flags of the form --name VALUE, and the words left over. */
function flags(args: readonly string[], names: readonly string[]): { values: Record<string, string>; rest: string[] } {
	const values: Record<string, string> = {};
	const rest: string[] = [];
	for (let i = 0; i < args.length; i++) {
		const arg = args[i]!;
		if (names.includes(arg) && i + 1 < args.length) values[arg.slice(2)] = args[++i]!;
		else rest.push(arg);
	}
	return { values, rest };
}

/** The flags of a run-log event; a function, since main() runs before this module's constants are set. */
function runFlags(): readonly string[] {
	return ["--task", "--host", "--run", "--started", "--outcome", "--status", "--state", "--title", "--note", "--at"];
}

/** One event from run-log flags; --started is the dispatcher's epoch seconds. */
function runEventFrom(kind: string, values: Record<string, string>): import("./runlog.ts").RunEventDraft {
	const started = Number(values.started);
	const at = Number(values.at);
	return {
		kind: kind as import("./runlog.ts").RunEventKind,
		task: values.task ?? "",
		host: values.host || shortHostname(),
		...(values.run ? { run: values.run } : {}),
		...(Number.isFinite(started) && started > 0 ? { started: Math.round(started * 1000) } : {}),
		...(values.outcome ? { outcome: values.outcome } : {}),
		...(values.status ? { status: values.status } : {}),
		...(values.state ? { state: values.state } : {}),
		...(values.title ? { title: values.title } : {}),
		...(values.note ? { note: values.note } : {}),
		...(Number.isFinite(at) && at > 0 ? { at } : {}),
	};
}

/** `june agents record start|end` also appends `launched` or `finished` to this host's run log; never fails the record. */
async function recordRunEvent(p: ReturnType<typeof paths>, args: string[]): Promise<void> {
	const kind = args[0] === "start" ? "launched" : args[0] === "end" ? "finished" : undefined;
	if (kind === undefined) return;
	const { values } = flags(args.slice(1), runFlags());
	if (!values.run || !values.task) return;
	try {
		const { appendRunEvent, runLogFile } = await import("./runlog.ts");
		appendRunEvent(runLogFile(p.state), runEventFrom(kind, values));
	} catch (error) {
		console.error(`june: run log: ${(error as Error).message}`);
	}
}

/** `june run-log [--after SEQ] [--limit N]` and `june run-log append KIND ...`. */
async function runLogCommand(p: ReturnType<typeof paths>, args: string[], json: boolean): Promise<number> {
	const { appendRunEvent, readRunLog, runLogFile, RUN_EVENTS } = await import("./runlog.ts");
	const file = runLogFile(p.state);
	if (args[0] === "append") {
		const { values, rest } = flags(args.slice(1), runFlags());
		const kind = rest[0];
		if (rest.length !== 1 || !kind || !(RUN_EVENTS as readonly string[]).includes(kind) || !values.task) {
			console.error(usageFor("run-log"));
			return 2;
		}
		try {
			const { seq } = appendRunEvent(file, runEventFrom(kind, values));
			if (json) console.log(JSON.stringify({ seq }));
			return 0;
		} catch (error) {
			console.error(`june run-log: ${(error as Error).message}`);
			return 1;
		}
	}
	const { values, rest } = flags(args, ["--after", "--limit"]);
	const after = Number(values.after ?? 0);
	const limit = Number(values.limit ?? 200);
	if (rest.length || !Number.isInteger(after) || after < 0 || !Number.isInteger(limit) || limit < 1) {
		console.error(usageFor("run-log"));
		return 2;
	}
	const page = readRunLog(file, after, limit);
	if (json) {
		console.log(JSON.stringify(page ?? { events: [], last: 0 }));
		return 0;
	}
	if (!page || page.events.length === 0) {
		console.log(page ? "No run-log events after that." : "This host has no run log yet.");
		return 0;
	}
	for (const e of page.events) {
		const what = e.outcome ?? e.status ?? e.state ?? "";
		console.log(`${e.seq}\t${new Date(e.at).toISOString()}\t${e.host}\t${e.kind}${what ? ` ${what}` : ""}\t${e.task}${e.title ? `\t${e.title}` : ""}`);
	}
	return 0;
}

/** `june subscriptions parity`: what shadow mode recorded, compared. */
async function subscriptionsCommand(p: ReturnType<typeof paths>, args: string[], json: boolean): Promise<number> {
	if (args[0] !== "parity" || args.length !== 1) {
		console.error(usageFor("subscriptions"));
		return 2;
	}
	const { compareParity, parityFile, readParity } = await import("./subscriptions.ts");
	// A watch line and its pair each wait for their own batch, up to a gap apart.
	const gap = Number((readConfigFile(p).watch as { gapMinutes?: unknown } | undefined)?.gapMinutes);
	const tolerance = 5 * 60_000;
	const report = compareParity(readParity(parityFile(p.state)), Date.now(), tolerance, tolerance + (Number.isFinite(gap) && gap >= 0 ? gap : 10) * 60_000);
	if (json) {
		console.log(JSON.stringify(report));
		return 0;
	}
	console.log(`${report.matched} matched, ${report.missing.length} missing from the subscriptions, ${report.extra.length} only from the subscriptions, ${report.kept} told by a follow before any launch, ${report.ignored} on hosts without a subscription, ${report.recent} too recent to judge.`);
	for (const r of report.missing) console.log(`missing\t${new Date(r.seenAt).toISOString()}\t${r.host}\t${r.signal}\t${r.task}\t${r.via}`);
	for (const r of report.extra) console.log(`extra\t${new Date(r.seenAt).toISOString()}\t${r.host}\t${r.signal}\t${r.task}\t${r.via}`);
	return report.missing.length || report.extra.length ? 1 : 0;
}

/** `june agents leaderboard [--json]`: per-agent completion counts and stats from june.sqlite. */
async function agentsLeaderboard(p: ReturnType<typeof paths>, json: boolean): Promise<number> {
	const { leaderboard } = await import("./runs.ts");
	const rows = leaderboard(p.database);
	if (json) {
		console.log(JSON.stringify(rows));
		return 0;
	}
	if (!rows.length) {
		console.log("No agent runs recorded yet.");
		return 0;
	}
	const width = Math.max(5, ...rows.map((r) => r.agent.length));
	console.log(`${"#".padEnd(3)} ${"AGENT".padEnd(width)}  ${"LVL".padStart(3)}  ${"XP".padStart(5)}  ${"RUNS".padStart(4)}  ${"OK".padStart(4)}  ${"FAIL".padStart(4)}  ${"RATE".padStart(5)}  ${"AVG".padStart(6)}  LAST`);
	for (const r of rows) {
		const finished = r.runs - r.running;
		const rate = finished > 0 ? `${Math.round((r.completed * 100) / finished)}%` : "—";
		const last = r.lastRunAt ? new Date(r.lastRunAt).toLocaleString("en-CA", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) : "—";
		console.log(`${String(r.rank).padEnd(3)} ${r.agent.padEnd(width)}  ${`L${r.level}`.padStart(3)}  ${String(r.xp).padStart(5)}  ${String(r.runs).padStart(4)}  ${String(r.completed).padStart(4)}  ${String(r.failed).padStart(4)}  ${rate.padStart(5)}  ${formatDuration(r.avgDurationMs).padStart(6)}  ${last}`);
	}
	return 0;
}

/** `june agents history [NAME] [--limit N] [--json]`: recent dispatched runs, newest first. */
async function agentsHistory(p: ReturnType<typeof paths>, args: string[], json: boolean): Promise<number> {
	const rest = [...args];
	const li = rest.indexOf("--limit");
	let limit = 20;
	if (li >= 0) {
		limit = Number(rest[li + 1] ?? 20);
		rest.splice(li, 2);
	}
	const agent = rest[0];
	const { listRuns } = await import("./runs.ts");
	const rows = listRuns(p.database, { ...(agent ? { agent } : {}), limit });
	if (json) {
		console.log(JSON.stringify(rows));
		return 0;
	}
	if (!rows.length) {
		console.log(agent ? `No runs recorded for ${agent}.` : "No agent runs recorded yet.");
		return 0;
	}
	const width = Math.max(5, ...rows.map((r) => r.agent.length));
	for (const r of rows) {
		const at = new Date(r.startedAt).toLocaleString("en-CA", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
		const dur = r.endedAt !== undefined && r.endedAt >= r.startedAt ? formatDuration(r.endedAt - r.startedAt) : "live";
		const label = r.taskTitle || r.taskId;
		console.log(`${at.padEnd(13)}  ${r.agent.padEnd(width)}  ${r.outcome.padEnd(7)}  ${dur.padStart(6)}  ${label}${r.note ? ` — ${r.note}` : ""}`);
	}
	return 0;
}

/**
 * `june agents pick NAME... [--explain]`: the candidate to give a task, from names in the user's order: the first one
 * available, unless a later one would otherwise lose quota at a reset within hours. Prints the name alone.
 */
/** `june agents hosts`: the usable clankers, by slug, and the host each works on. */
async function agentsHosts(p: ReturnType<typeof paths>, json: boolean): Promise<number> {
	const { readClankers } = await import("./clankers.ts");
	const hosts = readClankers(p.data).filter((c) => !c.problems.length && c.host).map((c) => [c.slug, c.host!] as const);
	if (json) console.log(JSON.stringify(Object.fromEntries(hosts)));
	else for (const [slug, host] of hosts) console.log(`${slug}\t${host}`);
	return 0;
}

/** `june agents owners`: the usable clankers that own files, in roster order, with ~ expanded. */
async function agentsOwners(p: ReturnType<typeof paths>, json: boolean): Promise<number> {
	const { readClankers } = await import("./clankers.ts");
	const { expandHome } = await import("./config.ts");
	const owners = readClankers(p.data)
		.filter((c) => !c.problems.length && c.owns?.length)
		.map((c) => ({ slug: c.slug, host: c.host!, owns: c.owns!.map((path) => expandHome(path).replace(/\/+$/, "")) }));
	if (json) console.log(JSON.stringify(owners));
	else for (const o of owners) console.log(`${o.slug}\t${o.host}\t${o.owns.join(" ")}`);
	return 0;
}

async function agentsPick(p: ReturnType<typeof paths>, args: string[], json: boolean): Promise<number> {
	const { pickAgent, launchInstructions } = await import("./clankers.ts");
	const flag = (name: string) => {
		const i = args.indexOf(name);
		if (i < 0) return undefined;
		const value = args[i + 1];
		args.splice(i, 2);
		return value;
	};
	// The dispatcher asks for agents on its own host that it knows how to start.
	const host = flag("--host");
	const harnesses = flag("--harnesses")?.split(",");
	// The task's Org file, so the instructions carry its project's notes and the clanker's lessons for that project.
	const file = flag("--file");
	// Agents to skip, such as those a handoff already tried.
	const skipped = new Set(flag("--except")?.split(",") ?? []);
	// Agents the dispatcher has given a task earlier in this pass, once per task, not yet labelled as working it.
	const taken = new Map<string, number>();
	for (const name of flag("--taken")?.split(",").filter(Boolean) ?? []) taken.set(name, (taken.get(name) ?? 0) + 1);
	const names = args;
	if (!names.length) {
		console.error("june agents pick: name the candidates, in order");
		return 2;
	}
	const { result, options } = pickAgent(await clankerStanding(p), names, { host, harnesses, skipped, taken });
	const picked = options.find((o) => o.name === result.chosen);
	if (json)
		console.log(
			JSON.stringify({
				...result,
				// The dispatcher launches with the card's instructions: its directives and its memory.
				...(picked?.row ? { card: { ...picked.row.card, instructions: launchInstructions(picked.row.card, file) } } : {}),
				...(picked?.legacy ? { legacy: picked.legacy } : {}),
				options: options.map(({ row: _, ...o }) => o),
			}),
		);
	else if (result.chosen) console.log(result.chosen);
	else console.error(`june agents pick: none is available (${result.why})`);
	return result.chosen ? 0 : 1;
}

/** `june start NAME [PROMPT...]`: run a roster agent in this terminal, labelled as its while it runs. */
async function startCommand(p: ReturnType<typeof paths>, args: string[]): Promise<number> {
	const [name, ...words] = args;
	if (!name) {
		console.error(USAGE);
		return 2;
	}
	const { findCard, launchArgs } = await import("./clankers.ts");
	const rows = await clankerStanding(p);
	const row = rows.find((r) => r.card === findCard(rows.map((x) => x.card), name));
	if (!row) {
		console.error(`june start: no clanker called ${name}; the clankers are ${rows.map((r) => r.card.name).join(", ") || "none"}`);
		return 2;
	}
	const { card } = row;
	if (card.problems.length) {
		console.error(`june start: ${card.name}'s card has problems: ${card.problems.join("; ")}`);
		return 1;
	}
	if (card.host !== shortHostname()) {
		console.error(`june start: ${card.name} works on ${card.host}; start it there`);
		return 1;
	}
	if (row.terminal && (row.running ?? 0) >= (row.tasks ?? 1)) {
		console.error(`june start: ${card.name} is working all ${row.tasks} of its tasks, the first in ${row.terminal}`);
		return 1;
	}
	// Label this terminal as the agent's while it runs, so the roster shows it busy; the label goes when it stops.
	const terminal = process.env.HC_TERMINAL_ID;
	const label = (value: string) => terminal && spawnSync("hc", ["label", terminal, `june.agent=${value}`], { stdio: "ignore" });
	if (!terminal) console.error(`june start: not in a herdr terminal, so the board cannot show ${card.name} busy`);
	label(card.slug);
	// Ctrl+C belongs to the agent; june stays to take the label off when it exits.
	for (const signal of ["SIGINT", "SIGQUIT"] as const) process.on(signal, () => {});
	const run = spawnSync(card.harness!, launchArgs(card, words.join(" ") || undefined), { stdio: "inherit" });
	label("");
	if (run.error) {
		console.error(`june start: ${card.harness}: ${run.error.message}`);
		return 1;
	}
	return run.status ?? 1;
}
