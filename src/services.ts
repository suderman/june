// Capacity only sees fixed descriptions and timestamps. Never copy a command error, URL or response into the board.
import { readFile } from "node:fs/promises";
import { fleet, type Fleet, tailnet } from "./fleet.ts";
import { homedir, uptime } from "node:os";
import { join } from "node:path";
import type { HostStatus } from "./host.ts";
import { runProcess, type Run } from "./tools/herdr.ts";

type Status = "healthy" | "degraded" | "down" | "unknown" | "idle";
export type Service = { name: string; status: Status; detail: string; at: number; until: number };
const minute = 60_000;
const row = (name: string, status: Status, detail: string, at = Date.now(), ttl = 3 * minute): Service =>
	({ name, status, detail, at, until: at + ttl });

export type RunnerHealth = {
	uptime?: number;
	pass?: { at: number; ok: boolean };
	comfy?: string;
	speech?: boolean;
};

/** System uptime, the completed pass and the state of the on-demand unit. Never start a job to check it. */
export async function runnerHealth(host: string, status: HostStatus, run = runProcess): Promise<RunnerHealth> {
	const last = status.last;
	const pass = last?.endedAt && status.dispatch ? { at: Date.parse(last.endedAt), ok: last.exit === 0 && !last.timedOut } : undefined;
	if (host !== "kit") return { pass, uptime: uptime() };
	const comfy = await run(["systemctl", "show", "docker-comfyui.service", "-p", "LoadState", "-p", "ActiveState"], 2000).catch(() => "");
	return { pass, uptime: uptime(), comfy: comfy.includes("LoadState=loaded") ? /^ActiveState=(\w+)$/m.exec(comfy)?.[1] : undefined };
}

type Host = { host: string; ok: boolean };
function group(name: string, hosts: Host[], good: string, bad: string, at: number): Service {
	const failed = hosts.filter(h => !h.ok);
	if (!hosts.length) return row(name, "unknown", "No hosts reporting", 0);
	if (!failed.length) return row(name, "healthy", good, at);
	return row(name, failed.length === hosts.length ? "down" : "degraded", bad + " · " + failed.map(h => h.host).join(", "), at);
}

export function runnerRows(hosts: string[], replies: (RunnerHealth | undefined)[], now: number): Service[] {
	const passes = hosts.map((host, i) => {
		const pass = replies[i]?.pass;
		const fresh = pass && Number.isFinite(pass.at) && pass.at <= now + minute && pass.at > now - 3 * minute;
		return { host, ok: !!fresh && pass?.ok === true, missing: !fresh, at: fresh ? pass.at : now };
	});
	const dispatcher = group("Dispatcher", passes, "Passes completed on all hosts", "Failed or missing pass", Math.min(...passes.map(p => p.at)));
	if (passes.length && passes.every(p => p.missing)) dispatcher.status = "unknown";
	const kit = replies[hosts.indexOf("kit")];
	const unit = kit?.comfy;
	return [
		dispatcher,
		unit === "active" ? row("ComfyUI", "healthy", "kit · container unit active", now)
			: unit === "inactive" ? row("ComfyUI", "idle", "kit · starts on demand", now)
			: unit === "failed" ? row("ComfyUI", "down", "kit · container unit failed", now)
			: row("ComfyUI", "unknown", "kit · no unit status", now),
		kit?.speech === true ? row("Speech", "healthy", "kit · rendering audio", now)
			: kit?.speech === false ? row("Speech", "idle", "kit · configured on demand", now)
			: row("Speech", "unknown", "kit · no speech worker reported", now),
	];
}

const parseUnits = (output: string) => output.trim().split(/\n\n+/).map(block => Object.fromEntries(block.split("\n").map(line => line.split("="))));

async function localSync(run: Run, sync: () => Promise<Service>) {
	const units = await run(["systemctl", "--user", "show", "--all", "--timestamp=unix",
		"-p", "Id,LoadState,ActiveState,Result,ExecMainExitTimestamp", "email-*.service", "recall-refresh.service", "vdirsyncer.service", "june-telegram.service", "syncthing.service"], 3000).catch(() => "");
	const daemon = parseUnits(units).find(u => u.Id === "syncthing.service" && u.LoadState === "loaded");
	const org = daemon?.ActiveState === "active" ? await sync()
		: daemon ? row("Syncthing", "down", "Local Org sync offline") : row("Syncthing", "unknown", "No Org sync status");
	return { units, org };
}

// Use the last exit, never the timer trigger, a message date or a file mtime. All mail accounts must have succeeded.
export function syncRows(output: string, now: number, accounts: { name: string; enabled?: boolean }[] = []): Service[] {
	const units = parseUnits(output);
	const sync = (name: string, pattern: RegExp, ttl: number) => {
		const jobs = units.filter(u => pattern.test(u.Id) && u.LoadState === "loaded");
		if (!jobs.length) return row(name, "unknown", "No job status", now);
		const failed = jobs.filter(j => j.ActiveState === "failed" || (j.Result && j.Result !== "success"));
		if (failed.length) return row(name, failed.length === jobs.length ? "down" : "degraded", "Last sync failed · data may lag", now);
		if (name === "Mail") {
			if (accounts.some(a => a.enabled === false)) return row(name, "degraded", "Sync paused for an account", now);
			if (accounts.some(a => !a.enabled || !jobs.some(j => j.Id === "email-" + a.name + ".service")))
				return row(name, "unknown", "Missing account sync status", now);
		}
		const times = jobs.map(j => j.Result === "success" && /^@\d+$/.test(j.ExecMainExitTimestamp) ? Number(j.ExecMainExitTimestamp.slice(1)) * 1000 : 0);
		const at = Math.min(...times);
		if (!at || at > now + minute) return row(name, "unknown", "No confirmed sync time", now);
		return row(name, "healthy", jobs.length > 1 ? "All sync jobs succeeded" : "Refresh job succeeded", at, ttl);
	};
	const bridge = units.find(u => u.Id === "june-telegram.service" && u.LoadState === "loaded");
	return [
		sync("Recall", /^recall-refresh\.service$/, 45 * minute),
		sync("Mail", /^email-.+\.service$/, 40 * minute),
		sync("Calendar", /^vdirsyncer\.service$/, 15 * minute),
		!bridge ? row("Telegram", "unknown", "No bridge status", now)
			: bridge.ActiveState === "active" ? row("Telegram", "healthy", "Bridge running · delivery unverified", now)
			: row("Telegram", "down", "Bridge offline", now),
	];
}

/** Authenticated, loopback only, no redirects. Read ORG summary counts, never filenames or peer addresses. */
export async function orgSync(get = fetch, runtime = process.env.XDG_RUNTIME_DIR): Promise<Service> {
	const name = "Syncthing";
	try {
		// Use the runtime header prepared for the local API by syncthing-init. Never read the full configuration.
		const file = runtime && join(runtime, "syncthing-init", "headers");
		const key = file && (await readFile(file, "utf8")).match(/^X-API-Key:\s*(\S+)\s*$/i)?.[1];
		if (!key) return row(name, "unknown", "No Org sync access");
		const response = await get("http://127.0.0.1:8384/rest/db/status?folder=ORG", {
			headers: { "X-API-Key": key }, redirect: "error", signal: AbortSignal.timeout(2500),
		});
		if (!response.ok) return row(name, "unknown", "Org status unavailable");
		const data = await response.json();
		if (data.error || data.invalid || data.state === "error") return row(name, "down", "Org folder stopped");
		if (data.watchError || data.errors || data.pullErrors) return row(name, "degraded", "Org folder has sync errors");
		if (data.state === "idle" && data.needTotalItems === 0) return row(name, "healthy", "Local Org folder caught up");
		if (data.state === "syncing" || data.state === "scanning") return row(name, "healthy", "Local Org sync in progress");
		return row(name, "unknown", "Org sync not confirmed");
	} catch {
		return row(name, "unknown", "Cannot read Org status");
	}
}

type Checks = {
	host: string;
	hosts: readonly string[];
	mail?: string[];
	inventory?: () => Promise<string[]>;
	runner(host: string): Promise<RunnerHealth | undefined>;
	browser(): Promise<boolean>;
	sync?: () => Promise<Service>;
	run?: Run;
};

/** One background sample per minute at most, shared by all board readers. Passive signals retain their own clocks. */
export class Services {
	#last = 0;
	#pending = false;
	#sample: Service[] = [];
	fleet?: Fleet;
	#passive = new Map<string, Service>();

	immich = (up: boolean, scan = false) => {
		this.#passive.set("Immich", row("Immich", up ? "healthy" : scan ? "degraded" : "down",
			up ? "Ping answered · access unverified" : scan ? "Photo lookup failed" : "Ping failed", Date.now(), 11 * minute));
	};

	home = (ok: boolean, interval: number) => {
		this.#passive.set("Home Assistant", row("Home Assistant", ok ? "healthy" : "degraded",
			ok ? "Authenticated state read" : "State read failed", Date.now(), 2 * interval + minute));
	};

	ntfy = (ok: boolean) => {
		this.#passive.set("ntfy", row("ntfy", ok ? "healthy" : "degraded",
			ok ? "Reply accepted · delivery unverified" : "Reply post failed", Date.now(), 24 * 60 * minute));
	};

	rows(): Service[] {
		return [...this.#sample, ...["Immich", "Home Assistant", "ntfy"].map(name =>
			this.#passive.get(name) ?? row(name, "unknown", name === "ntfy" ? "No recent reply post" : "No observation", 0))];
	}

	async refresh(checks: Checks, hosts: Host[], changed: () => void) {
		const now = Date.now();
		if (this.#pending || (now >= this.#last && now - this.#last < minute)) return;
		this.#pending = true;
		this.#last = now;
		try {
			const [replies, browser, { units, org }, accounts, names, peers] = await Promise.all([
				Promise.all(checks.hosts.map(host => checks.runner(host).catch(() => undefined))),
				checks.browser().catch(() => false),
				localSync(checks.run ?? runProcess, checks.sync ?? orgSync),
				// A mail timer exits successfully even if the account has sync turned off.
				Promise.all((checks.mail ?? []).map(async name => {
					if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name)) return { name };
					const flag = await readFile(join(homedir(), ".local/share/mail", name, ".sync-if-1"), "utf8").catch(() => undefined);
					return { name, enabled: flag === undefined ? undefined : flag.trim() === "1" };
				})),
				checks.inventory?.().catch(() => undefined),
				checks.inventory ? tailnet(checks.run) : [],
			]);
			if (checks.inventory) {
				const known = names ?? this.fleet?.hosts.map(h => h.host) ?? [];
				const uptimes = new Map(checks.hosts.map((host, i) => [host, replies[i]?.uptime]));
				this.fleet = fleet([...new Set([...known, ...checks.hosts])].sort(), peers, uptimes, now);
			}
			this.#sample = [
				group("Herdr", hosts, "Session lists available", "Sessions unavailable", now),
				...runnerRows([...checks.hosts], replies, now),
				row("Chromium", browser ? "healthy" : "down", checks.host + (browser ? " · DevTools reachable" : " · no DevTools response"), now),
				org, ...syncRows(units, Date.now(), accounts),
			];
			changed();
		} finally {
			this.#pending = false;
		}
	}
}
