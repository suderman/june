// Herdr tools: structured reads and user-requested follow-ups through herdr-core's CLI, hc.
// hc runs each agent in a terminal with a permanent address (t7). Another machine's terminals are reached as
// HOST/t7 when this core has that machine added (`hc machine add HOST`), and over SSH otherwise.
import { execFile } from "node:child_process";
import { int, obj, opt, str } from "@earendil-works/pi-schema";
import { defineExtension, defineTool, type Extension } from "@earendil-works/pi-durable";
import { HARNESS_ALIASES } from "../../shared/harnesses.mjs";
import type { Config } from "../config.ts";
import { parseLimits, parseSaid, SAID_SCRIPT, saidArgs, type Limit, type Said, type SaidAsk } from "../said.ts";
import { type Activity, ACTIVITY_BYTES, parseActivity, parseThread, type Thread, THREAD_BYTES, THREAD_RAW_BYTES, THREAD_SCRIPT, threadArgs } from "../thread.ts";

/** A terminal address (t7), a name, or a session label value; never a path or an option. */
const TARGET = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const isKnownAgent = (name: unknown) => typeof name === "string" && name.toLowerCase() in HARNESS_ALIASES;
/** Whether an hc ls ROW has an agent in it now. Its labels do not say: a shell an agent left behind keeps them. */
const hasAgent = (row: any): boolean => row.state === "live" && row.agent !== "june" && (isKnownAgent(row.agent) || row.status != null);

/** Runs ARGV, with INPUT as its standard input if there is any, and gives what it printed. */
export type Run = (argv: readonly string[], timeoutMs: number, input?: Buffer) => Promise<string>;

export const runProcess: Run = (argv, timeoutMs, input) =>
	new Promise((resolve, reject) => {
		const child = execFile(argv[0]!, argv.slice(1), { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
			if (!error) return resolve(stdout);
			const failure = new Error(`${argv.slice(0, 4).join(" ")}: ${(stderr || error.message).trim().slice(0, 500)}`);
			// Past maxBuffer the program is killed; STDOUT holds what it wrote until then.
			const truncated = (error as { code?: unknown }).code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
			const timedOut = error.killed === true && !truncated;
			reject(Object.assign(failure, { exitCode: typeof error.code === "number" ? error.code : undefined, stdout, stderr, ...(truncated ? { truncated } : {}), ...(timedOut ? { timedOut } : {}) }));
		});
		// A program that ends without reading it all is judged by its exit code.
		child.stdin?.on("error", () => {});
		// Closed even with nothing to write, since a program that reads an open one waits: claude -p for three seconds.
		child.stdin?.end(input);
	});

/** An hc terminal record, as `hc get` prints it. */
export type Terminal = {
	address: string;
	state: "live" | "finished";
	status?: { state?: string; app?: string; kind?: string; msg?: string } | null;
	labels?: Record<string, string>;
	cwd?: string;
	title?: string;
	turn?: number;
	/** The terminal's own program: a shell in a tab, or the agent itself when it was started as one. */
	pid?: number;
	foreground?: { name?: string; cwd?: string; pid?: number } | null;
	/** What it was started with, and when, in Unix milliseconds. */
	argv?: string[];
	created_ms?: number;
	/** When the status last changed, in Unix milliseconds. */
	status_ms?: number;
};

export class Herdr {
	readonly #config: Config["herdr"];
	readonly #run: Run;
	#machines?: { at: number; names: Promise<Set<string>> };

	constructor(config: Config["herdr"], run: Run = runProcess) {
		this.#config = config;
		this.#run = run;
	}

	hosts(): string[] {
		return [this.#config.host, ...Object.keys(this.#config.hosts)];
	}

	/** The SSH target for remote HOST, or undefined for this machine. */
	sshTarget(host: string): string | undefined {
		if (host === this.#config.host) return undefined;
		return this.#config.hosts[host]?.ssh ?? host;
	}

	/** Whether this core reaches HOST itself: this machine, or a machine hc has added and is connected to. */
	native(host: string): Promise<boolean> {
		return this.#native(host);
	}

	/** Machines this core reaches natively, refreshed every half minute. */
	#native(host: string): Promise<boolean> {
		if (host === this.#config.host) return Promise.resolve(true);
		if (this.#machines === undefined || Date.now() - this.#machines.at > 30_000) {
			const names = this.#run(["hc", "machine", "ls", "--json"], 10_000)
				.then((out) => new Set<string>((JSON.parse(out).machines ?? []).filter((m: any) => m.state === "connected").map((m: any) => m.name)))
				.catch(() => new Set<string>());
			this.#machines = { at: Date.now(), names };
		}
		return this.#machines.names.then((names) => names.has(host));
	}

	/** argv for hc ARGS about HOST: local hc for this host and added machines, else hc over SSH with simple arguments. */
	async #argv(host: string, args: readonly string[]): Promise<{ argv: string[]; prefix: string }> {
		if (await this.#native(host)) return { argv: ["hc", ...args], prefix: host === this.#config.host ? "" : `${host}/` };
		const remote = this.#config.hosts[host];
		if (remote === undefined) throw new Error(`Unknown host ${host}; known: ${this.hosts().join(", ")}`);
		if (!args.every((arg) => TARGET.test(arg) || /^--?[a-z-]+$/.test(arg) || /^[a-z.]+=(?:[0-9a-f-]+|ses_[0-9A-Za-z]+)$/.test(arg)))
			throw new Error("Remote hc calls take simple arguments only");
		return { argv: ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", remote.ssh ?? host, "hc", ...args], prefix: "" };
	}

	async #json(host: string, args: readonly string[], timeoutMs = 15_000): Promise<any> {
		const { argv } = await this.#argv(host, args);
		const out = await this.#run(argv, timeoutMs).catch((error: Error & { stderr?: string }) => {
			const json = (() => { try { return JSON.parse(error.stderr ?? ""); } catch { return undefined; } })();
			if (json?.error) throw Object.assign(new Error(`hc on ${host}: ${json.error.kind}: ${json.error.message}`), { kind: json.error.kind });
			throw error;
		});
		return out.trim() === "" ? undefined : JSON.parse(out);
	}

	/** The address hc on this machine uses for HOST's terminal ADDRESS. */
	async #address(host: string, address: string): Promise<string> {
		checkTarget(address);
		return (await this.#argv(host, [])).prefix + address;
	}

	/** One terminal's full record, or undefined when hc has none. */
	async terminal(host: string, address: string): Promise<Terminal | undefined> {
		return this.#json(host, ["get", await this.#address(host, address), "--json"]).catch((error) => {
			if (error.kind === "not_found") return undefined;
			throw error;
		});
	}

	/** A terminal's reported status, "unknown" while live without one, undefined once it is gone. */
	async status(host: string, address: string): Promise<string | undefined> {
		const terminal = await this.terminal(host, address);
		return terminal?.state === "live" ? (terminal.status?.state ?? "unknown") : undefined;
	}

	/** End TARGET's program on HOST and with it the terminal (hc kill: a hangup, then harder). Its saved session stays. */
	async kill(host: string, target: string): Promise<void> {
		await this.#json(host, ["kill", await this.#address(host, target), "--json"]);
	}

	/** Live terminals on HOST carrying LABEL=VALUE, with full records. */
	async labelled(host: string, label: string, value: string): Promise<Terminal[]> {
		checkTarget(value);
		const { prefix } = await this.#argv(host, []);
		const list = await this.#json(host, ["ls", "--json", "--label", `${label}=${value}`]);
		const rows = (list?.terminals ?? []).filter((row: any) => row.state === "live" && sameHost(row.address, prefix));
		return (await Promise.all(rows.map((row: any) => this.#json(host, ["get", row.address, "--json"]).catch(() => undefined))))
			.filter((terminal): terminal is Terminal => terminal !== undefined);
	}

	/** The live terminal running agent SESSION on HOST, by its org.session label. */
	async session(host: string, session: string): Promise<Terminal | undefined> {
		const live = await this.labelled(host, "org.session", session);
		if (live.length > 1) throw new Error(`Session ${session} runs in ${live.length} terminals on ${host}`);
		return live[0];
	}

	/**
	 * The live terminals on HOST that belong to TASK (org.task) or run SESSION (org.session), the session's first. The
	 * dispatcher moves a session to a new terminal when its account runs out, so ask this each time, never reuse an address.
	 */
	async current(host: string, owner: { task?: string; session?: string }): Promise<{ terminal: string; status: string }[]> {
		const { prefix } = await this.#argv(host, []);
		const found = await Promise.all([
			owner.session ? this.labelled(host, "org.session", owner.session) : [],
			owner.task ? this.labelled(host, "org.task", owner.task) : [],
		]);
		const statuses = new Map(found.flat().map((t) => [t.address.startsWith(prefix) ? t.address.slice(prefix.length) : t.address, t.status?.state ?? "unknown"]));
		return [...statuses].map(([terminal, status]) => ({ terminal, status }));
	}

	async agents(host: string): Promise<AgentSummary[]> {
		const { prefix } = await this.#argv(host, []);
		const list = await this.#json(host, ["ls", "--json"]);
		const rows = (list?.terminals ?? []).filter((row: any) =>
			sameHost(row.address, prefix) && hasAgent(row));
		const full = await Promise.all(rows.map((row: any) => this.#json(host, ["get", row.address, "--json"]).catch(() => undefined)));
		return rows.map((row: any, i: number) => summarize(host, prefix, row, full[i]));
	}

	/**
	 * Start ARGV in a new terminal on HOST in DIR (absolute; the machine's home without one), in the background with no
	 * parent, named NAME with LABELS. Only this machine and machines this core has added: over SSH it would need a shell.
	 * Returns the terminal's address on HOST, as agents() names it (t7).
	 */
	async start(host: string, argv: readonly string[], options: { name: string; dir?: string; labels?: Record<string, string> }): Promise<string> {
		if (!(await this.#native(host))) throw new Error(`hc here has not added ${host}, so June cannot start a session there`);
		if (!/^[a-z0-9_-]{1,32}$/.test(options.name)) throw new Error(`bad terminal name ${options.name}`);
		const local = host === this.#config.host;
		const args = ["hc", "run", "--json", "--bg", "--no-parent", "--name", options.name, ...(local ? [] : ["--on", host]), ...(options.dir ? ["--cwd", options.dir] : [])];
		for (const [k, v] of Object.entries(options.labels ?? {})) args.push("--label", `${k}=${v}`);
		const out = await this.#run([...args, "--", ...argv], 30_000).catch((error: Error & { stderr?: string }) => {
			// hc says why it could not start the program as JSON; say it plainly, with where.
			const said = (() => { try { return JSON.parse(/\{[\s\S]*\}/.exec(error.stderr || error.message)?.[0] ?? ""); } catch { return undefined; } })();
			const why = String(said?.error?.message ?? "").replace(/^cannot start "[^"]*": /, "");
			if (why) throw new Error(`Could not start ${argv[0]} on ${host}${options.dir ? ` in ${options.dir}` : ""}: ${why}`);
			throw error;
		});
		const address = String(JSON.parse(out).address ?? "");
		if (!address) throw new Error(`hc run on ${host} returned no terminal`);
		return local ? address : address.replace(new RegExp(`^${host}/`), "");
	}

	/**
	 * The terminal on HOST running the session its herdr: LINK names, started again from its saved file when none does
	 * (herdr-link open, there, which knows its folder, account and space). Only on machines this core reaches itself.
	 */
	async reopen(host: string, link: string): Promise<string> {
		if (!(await this.#native(host))) throw new Error(`${host} is not connected, so June cannot reopen a session there`);
		const there = host === this.#config.host ? [] : ["hc", "exec", "--on", host, "--timeout", "40"];
		const out = await this.#run([...there, "herdr-link", "open", link], 45_000).catch((error: Error & { stderr?: string }) => {
			const why = /^herdr-link: (.+)$/m.exec(error.stderr ?? "")?.[1];
			throw why ? new Error(why) : error;
		});
		const address = out.trim().split("\n").pop() ?? "";
		if (!/^t[0-9a-z]{1,8}$/.test(address)) throw new Error(`herdr-link on ${host} named no terminal`);
		return address;
	}

	/**
	 * The herdr-app space on HOST named NAME, as the dispatcher finds one (org-dispatch--space): a live terminal there whose
	 * place reads "NAME / TAB" carries its id as herdr.space. Undefined when no terminal is in such a space.
	 */
	async space(host: string, name: string): Promise<string | undefined> {
		const { prefix } = await this.#argv(host, []);
		const list = await this.#json(host, ["ls", "--json"]);
		const place = new RegExp(`^(?:\\[\\d+\\] )?${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} / `);
		const rows = (list?.terminals ?? []).filter((row: any) => row.state === "live" && sameHost(row.address, prefix) && place.test(String(row.where ?? "")));
		for (const row of rows) {
			const id = (await this.#json(host, ["get", row.address, "--json"]).catch(() => undefined))?.labels?.["herdr.space"];
			if (typeof id === "string" && id !== "") return id;
		}
		return undefined;
	}

	/**
	 * Make a herdr-app space on HOST named NAME, its terminals starting in FOLDER, through the Herdr app open here (it
	 * reaches the machines this core has added), or on HOST via hc exec when this host has no Herdr app open (such as a
	 * headless daemon host), without changing what the app shows; it opens with a shell. Returns its id as a terminal's
	 * herdr.space label carries it, or undefined when no app is open to ask.
	 */
	async newSpace(host: string, name: string, folder: string): Promise<string | undefined> {
		const parse = (out: string) => {
			const id = (() => { try { return String(JSON.parse(out).space ?? ""); } catch { return ""; } })();
			return id ? id.replace(`${host}/`, "") : undefined;
		};
		const machine = host === this.#config.host ? "" : host;
		const local = parse(await this.#run(["herdr-app", "do", "space.new", "--name", name, "--folder", folder, "--machine", machine, "--focus", "false"], 15_000).catch(() => ""));
		if (local || host === this.#config.host || !(await this.#native(host))) return local;
		return parse(await this.#run(["hc", "exec", "--on", host, "--timeout", "15", "herdr-app", "do", "space.new", "--name", name, "--folder", folder, "--machine", "", "--focus", "false"], 20_000).catch(() => ""));
	}

	/**
	 * HOST's /proc/stat, /proc/meminfo, and any available GPU utilisation and VRAM: read here, through hc on a machine
	 * it has added, else over SSH. NVIDIA comes from nvidia-smi (percent, MiB used, MiB total); DRM cards exposing
	 * amdgpu sysfs counters come as percent and bytes. Missing or failing GPU probes leave CPU and memory intact. No
	 * single quotes, for SSH's shell.
	 */
	async load(host: string): Promise<string> {
		const script =
			'cat /proc/stat /proc/meminfo || exit 1; ' +
			'if command -v nvidia-smi >/dev/null 2>&1; then ' +
			'out=$(nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total --format=csv,noheader,nounits 2>/dev/null) && ' +
			'printf "%s\\n" "$out" | while IFS= read -r l; do if [ -n "$l" ]; then printf "GpuNvidia: %s\\n" "$l"; fi; done; ' +
			'fi; ' +
			'for c in /sys/class/drm/card*; do ' +
			'case "${c##*/}" in card[0-9]|card[0-9][0-9]) ;; *) continue ;; esac; ' +
			'd="$c/device"; ' +
			'[ -r "$d/gpu_busy_percent" ] || [ -r "$d/mem_info_vram_total" ] || continue; ' +
			'u=$(cat "$d/gpu_busy_percent" 2>/dev/null); ' +
			'mu=$(cat "$d/mem_info_vram_used" 2>/dev/null); ' +
			'mt=$(cat "$d/mem_info_vram_total" 2>/dev/null); ' +
			'printf "GpuDrm: %s, %s, %s\\n" "$u" "$mu" "$mt"; ' +
			'done; :';
		if (host === this.#config.host) return this.#run(["sh", "-c", script], 5_000);
		if (await this.#native(host)) return this.#run(["hc", "exec", "--on", host, "--timeout", "5", "sh", "-c", script], 10_000);
		const remote = this.#config.hosts[host];
		if (remote === undefined) throw new Error(`Unknown host ${host}; known: ${this.hosts().join(", ")}`);
		return this.#run(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", remote.ssh ?? host, `sh -c '${script}'`], 10_000);
	}

	/**
	 * HOST's agy account settings, for the model plain agy opens there (clankers.ts parseAgySettings): each account folder
	 * as a "== NAME" line and its settings.json. Read as load is; the script has no single quotes, for SSH's shell.
	 */
	async agySettings(host: string): Promise<string> {
		const script = 'cd "$HOME/.local/state/june/accounts" 2>/dev/null || exit 0; for d in agy*/; do d="${d%/}"; [ -d "$d" ] || continue; printf "== %s\\n" "$d"; cat "$d/settings.json" 2>/dev/null; echo; done';
		if (host === this.#config.host) return this.#run(["sh", "-c", script], 5_000);
		if (await this.#native(host)) return this.#run(["hc", "exec", "--on", host, "--timeout", "5", "sh", "-c", script], 10_000);
		const remote = this.#config.hosts[host];
		if (remote === undefined) throw new Error(`Unknown host ${host}; known: ${this.hosts().join(", ")}`);
		return this.#run(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", remote.ssh ?? host, `sh -c '${script}'`], 10_000);
	}

	/** The last replies of HOST's sessions in ASKS, from their session files (src/said.ts); read as load is. */
	async said(host: string, asks: readonly SaidAsk[]): Promise<Map<string, Said | undefined>> {
		return (await this.sessionEnds(host, asks)).said;
	}

	/** What each of ASKS on HOST said when its latest turn ended, and those whose latest turn ended on a usage limit. */
	async sessionEnds(host: string, asks: readonly SaidAsk[]): Promise<{ said: Map<string, Said | undefined>; limits: Map<string, Limit> }> {
		const args = saidArgs(asks);
		if (args.length === 0) return { said: new Map(), limits: new Map() };
		const agents = new Map(asks.map((a) => [a.key, a.agent]));
		const output = await this.#script(host, SAID_SCRIPT, args, 15);
		return { said: parseSaid(output, agents), limits: parseLimits(output, agents) };
	}

	/** The thread of AGENT's SESSION on HOST (src/thread.ts); Claude's PID finds its current one. */
	async thread(host: string, agent: string, session: string | undefined, pid?: number): Promise<Thread> {
		const args = threadArgs(agent, session, pid, THREAD_BYTES, THREAD_RAW_BYTES);
		if (args === undefined) throw new Error(`June cannot read ${agent} sessions yet`);
		return parseThread(agent, await this.#script(host, THREAD_SCRIPT, args, 15));
	}

	/** What a live session's newest turn has done so far (src/thread.ts parseActivity), from the end of the same file. */
	async activity(host: string, agent: string, session: string | undefined, pid?: number): Promise<Activity> {
		const args = threadArgs(agent, session, pid, ACTIVITY_BYTES);
		if (args === undefined) throw new Error(`June cannot read ${agent} sessions yet`);
		return parseActivity(agent, await this.#script(host, THREAD_SCRIPT, args, 15));
	}

	/** Run SCRIPT with ARGS (simple words only) as sh on HOST: here, under hc exec, or over SSH; no single quote in it. */
	async #script(host: string, script: string, args: readonly string[], seconds: number): Promise<string> {
		if (host === this.#config.host) return this.#run(["sh", "-c", script, "sh", ...args], seconds * 1000);
		if (await this.#native(host)) return this.#run(["hc", "exec", "--on", host, "--timeout", String(seconds), "sh", "-c", script, "sh", ...args], (seconds + 5) * 1000);
		const remote = this.#config.hosts[host];
		if (remote === undefined) throw new Error(`Unknown host ${host}; known: ${this.hosts().join(", ")}`);
		return this.#run(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", remote.ssh ?? host, `sh -c '${script}' sh ${args.join(" ")}`], (seconds + 5) * 1000);
	}

	async read(host: string, target: string, lines: number): Promise<string> {
		const { argv } = await this.#argv(host, ["read", await this.#address(host, target), "--lines", String(lines)]);
		return this.#run(argv, 15_000);
	}

	/** Press KEYS (hc names: 1, esc, enter) in TARGET on HOST; unlike a prompt, hc presses them into a dialog too. */
	async keys(host: string, target: string, keys: readonly string[]): Promise<any> {
		for (const k of keys) if (!/^[a-z0-9+]{1,12}$/.test(k)) throw new Error(`bad key ${k}`);
		return this.#json(host, ["keys", await this.#address(host, target), ...keys, "--json"]);
	}

	/** Type TEXT into a local terminal and press Enter; hc refuses one that is blocked on a dialog. June's own terminal
	 * client reports itself as app june, and June does not prompt herself. */
	async prompt(target: string, text: string): Promise<any> {
		return this.say(this.#config.host, target, text);
	}

	/** Send the local FILE beside TARGET on HOST (hc put), on its machine; where it landed there. */
	async put(host: string, target: string, file: string): Promise<string> {
		if (!(await this.#native(host))) throw new Error(`${host} is not on hc's network; June can send files only to terminals there`);
		const landed = await this.#json(host, ["put", await this.#address(host, target), file, "--json"], 60_000);
		if (typeof landed?.path !== "string") throw new Error("hc put did not say where the file landed");
		return landed.path;
	}

	/** Type TEXT into TARGET on HOST, here or on another hc machine, and press Enter, as prompt does. Only to an agent: a
	 * shell would run it. */
	async say(host: string, target: string, text: string): Promise<any> {
		if (!(await this.#native(host))) throw new Error(`${host} is not on hc's network; June can type only into terminals there`);
		const address = await this.#address(host, target);
		const terminal = await this.terminal(host, target);
		if (terminal?.status?.app === "june") throw new Error(`${target} is June's own terminal client`);
		if (terminal) {
			const row = ((await this.#json(host, ["ls", "--json"]))?.terminals ?? []).find((r: any) => r.address === terminal.address);
			if (!row || !hasAgent(row)) throw new Error(`${target} on ${host} has no agent in it now${row?.agent ? `, only ${row.agent}` : ""}, so nothing was sent`);
		}
		return this.#json(host, ["send", address, text, "--json"]);
	}
}

export type AgentSummary = {
	host: string;
	terminal: string;
	agent: string;
	status: string;
	where?: string;
	cwd: string;
	session?: string;
	task?: string;
	title?: string;
	herdrLink?: string;
	/** The roster agent this terminal belongs to (its june.agent label), while it works there. */
	rosterAgent?: string;
	/** When its status last changed, in Unix milliseconds: an agent waiting for a reply says "done" too, so this,
	 * not the status, tells a live session from an old one. */
	changedAt?: number;
	/** What it last said of its work (narration), for a working or blocked session; the board reads it (board.ts narration). */
	line?: string;
	/** The last few lines of its screen above the input box, for a working or blocked session. */
	tail?: string[];
	/** The dialog a blocked session shows, as hc reads it: its app (claude-code), kind (permission, question) and what
	 * it asks ("approve Bash: date > now.txt"). */
	dialog?: { app: string; kind: string; msg: string };
	/** What a permission prompt asks, whole, from its screen (src/answer.ts permissionAsk); the board adds it. */
	ask?: { id: string; text: string };
	/** Its foreground program's process, which finds a Claude session's file when it has no session label. */
	pid?: number;
	/** What it said when its latest turn ended, from its session file (src/said.ts); the board adds it. */
	said?: Said;
	/** Its latest turn ended on its account's usage limit, and when that resets (src/said.ts); the board adds it. */
	limit?: Limit;
	/** The dispatcher started it (its org.dispatch label): the dispatcher, not the board, carries it past a limit. */
	dispatched?: boolean;
	/** The dispatcher's own terminal too: every label it gives a worker, org.launch included, which only a terminal it
	 * started has, and the agent is the terminal's program. One it adopted, from a shell or a session the user opened, is
	 * dispatched, but the terminal is still theirs. */
	ownTerminal?: boolean;
	/** What the user will likely say next to it, while it rests after a turn (src/suggest.ts); the board adds it. */
	suggestion?: string;
	/** All of them, `suggestion` first, when the agent asked something and there is more than one answer. */
	suggestions?: string[];
};

function sameHost(address: string, prefix: string): boolean {
	return prefix === "" ? !address.includes("/") : address.startsWith(prefix);
}

function summarize(host: string, prefix: string, row: any, full: Terminal | undefined): AgentSummary {
	const labels = full?.labels ?? {};
	const terminal = String(row.address).slice(prefix.length);
	const rawAgent = String(row.agent ?? "unknown");
	const agent = labels["org.agent"] ?? HARNESS_ALIASES[rawAgent.toLowerCase()] ?? rawAgent;
	const session = labels["org.session"];
	return {
		host, terminal, agent,
		// No reported status is unknown, never idle.
		status: typeof row.status === "string" ? row.status : (full?.status?.state ?? "unknown"),
		...(row.where ? { where: String(row.where) } : {}),
		cwd: full?.foreground?.cwd ?? row.cwd,
		...(session ? { session, herdrLink: `herdr:${host}/${agent}:${session}@${terminal}` } : {}),
		...(labels["org.task"] ? { task: labels["org.task"] } : {}),
		...(labels["june.agent"] ? { rosterAgent: labels["june.agent"] } : {}),
		...(labels["org.dispatch"] ? { dispatched: true } : {}),
		...(labels["org.dispatch"] && labels["org.task"] && labels["org.run"] && labels["org.launch"] && session && typeof full?.pid === "number" && full.pid === full.foreground?.pid
			? { ownTerminal: true } : {}),
		...(full?.title ? { title: String(full.title).slice(0, 120) } : {}),
		...(typeof full?.status_ms === "number" ? { changedAt: full.status_ms } : {}),
		...(typeof full?.foreground?.pid === "number" ? { pid: full.foreground.pid } : {}),
		...(full?.status?.state === "blocked" && full.status.kind && full.status.msg
			? { dialog: { app: String(full.status.app ?? ""), kind: String(full.status.kind), msg: String(full.status.msg).slice(0, 300) } } : {}),
	};
}

/** Where TARGET stands now, to head its screen: a finished terminal keeps its last one, which reads like a live agent's. */
async function standing(herdr: Herdr, host: string, target: string): Promise<string> {
	const terminal = await herdr.terminal(host, target).catch(() => undefined);
	if (terminal === undefined) return "";
	if (terminal.state === "live") return `[${target} on ${host} is live; status now: ${terminal.status?.state ?? "unknown"}]\n\n`;
	const task = terminal.labels?.["org.task"];
	const session = terminal.labels?.["org.session"];
	const now = await herdr.current(host, { ...(task ? { task } : {}), ...(session ? { session } : {}) }).catch(() => []);
	const next = now.length > 0
		? `Its work is now in ${now.map((t) => `${t.terminal} (${t.status})`).join(", ")}; read that instead.`
		: "No live terminal was found for its work; check the task's Org state before saying how it stands.";
	return `[${target} on ${host} has finished, so this is an old screen, not what the agent is doing now. ${next}]\n\n`;
}

function checkTarget(target: string): string {
	if (!TARGET.test(target)) throw new Error(`Invalid hc terminal ${JSON.stringify(target)}`);
	return target;
}

function json(value: unknown) {
	return { output: [{ type: "text" as const, text: JSON.stringify(value, null, 1) }] };
}

export function createHerdrExtension(config: Config, herdr = new Herdr(config.herdr)): Extension {
	const host = opt(
		str({ description: `Machine to inspect; default ${config.herdr.host}. Known: ${herdr.hosts().join(", ")}` }),
	);
	const tools = [
		defineTool({
			name: "herdr_list_agents",
			description:
				"List the coding agents (Pi, Claude, Codex, Antigravity) running in herdr-core terminals on a machine, with terminal address, status (working, blocked, done, idle, or unknown when the agent reports none), directory, and session link. blocked means the agent waits for a person; idle or done means its terminal settled, not that its task succeeded, so read its output and the task's Org state before reporting success. Unknown is never idle. Inspect agents here to say what they are doing, but leave launching, watching, and nudging them to the dispatcher.",
			parameters: obj({ host, status: opt(str({ description: "Only agents with this status" })) }),
			replay: "safe",
			execute: async (args) => {
				const agents = await herdr.agents(args.host ?? config.herdr.host);
				return json(args.status ? agents.filter((a) => a.status === args.status) : agents);
			},
		}),
		defineTool({
			name: "herdr_get_agent",
			description: "Show one agent's herdr-core terminal in full, by its address (such as t7) or name.",
			parameters: obj({ target: str(), host }),
			replay: "safe",
			execute: async (args) => {
				const terminal = await herdr.terminal(args.host ?? config.herdr.host, args.target);
				if (terminal === undefined) throw new Error(`No terminal ${args.target}`);
				return json(terminal);
			},
		}),
		defineTool({
			name: "herdr_read_agent",
			description:
				"Read the recent screen and history of an agent's herdr-core terminal, to see what it is doing or asking. The first line gives the terminal's status now. The dispatcher moves a session to a new terminal when its account runs out of quota, so take the address from a [follow] message, clankers_status or herdr_list_agents each time, never from earlier in the conversation. A quota error on the screen is not the agent's state: call it paused only when its current terminal's status agrees.",
			parameters: obj({
				target: str(),
				host,
				lines: opt(int({ minimum: 10, maximum: 400, description: "Default 80" })),
			}),
			replay: "safe",
			execute: async (args) => {
				const on = args.host ?? config.herdr.host;
				const text = await herdr.read(on, args.target, args.lines ?? 80);
				return { output: [{ type: "text", text: `${await standing(herdr, on, args.target)}${text.trim() || "(no output)"}` }] };
			},
		}),
	];
	if (config.herdr.allowPrompt) {
		tools.push(
			defineTool({
				name: "herdr_prompt_agent",
				description: `Send a follow-up prompt to an existing agent on a machine on hc's network (default ${config.herdr.host}; known: ${herdr.hosts().join(", ")}), only when the user explicitly asks. First inspect the agent and its recent output to confirm the target and that it is ready for normal input. Never answer an approval or question dialog with this tool; blocked agents need the user, and hc refuses to type into them. Success means submitted, not started or finished; read the agent again before reporting its response. An error or restart may follow delivery, so inspect before any retry. The call is not repeated after a restart.`,
				parameters: obj({ target: str(), text: str({ minLength: 1, maxLength: 4000 }), host }),
				execute: async (args) => json((await herdr.say(args.host ?? config.herdr.host, args.target, args.text)) ?? { sent: true }),
			}) as never,
		);
	}
	return defineExtension({ name: "herdr", tools });
}
