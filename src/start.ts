// Starting from the boards: a raw harness session on a host, or a clanker on its own host, in a folder the user
// picks, each in a new herdr-core terminal the way the dispatcher starts its workers. A clanker already at work is
// visited instead: its terminal comes back, and nothing new starts. A raw session is the harness as the user would type
// it, so its wrapper picks the account, unless the request names one, whose own wrapper (claude2) runs; a clanker runs
// `june start NAME`, which gives it its card and memory. Each joins the Herdr app's space on its host named after its
// folder (june for ~/src/suderman/june), else the host's main space, made then if the host has none, so the app shows
// it; a terminal hc starts with no space stays hidden there.
import { homedir } from "node:os";
import { HARNESSES, isHarness, USE_RESERVED } from "./accounts.ts";
import { atWork, dispatchActive, findCard, readClankers } from "./clankers.ts";
import type { AgentSummary, Herdr } from "./tools/herdr.ts";

/** What a client asks to start: a CLANKER, or a HARNESS on HOST, on its ACCOUNT (claude2) if named; DIR is "~" or empty for home. */
export type StartRequest = { host?: string; harness?: string; account?: string; clanker?: string; dir?: string };

/** Where the session runs: its host and terminal (t7), whether it was already running, and whether hc lists it yet. */
export type Started = { host: string; terminal: string; existing?: boolean; listed: boolean };

/** DIR as a folder on the target host: undefined for its home ("", "~"), "~/x" under the home, or an absolute path. */
export function startDir(dir: string | undefined, home = homedir()): string | undefined {
	const d = (dir ?? "").trim();
	if (/[\u0000-\u001f]/.test(d) || d.length > 512) throw new Error("The folder must be one line");
	if (d === "" || d === "~") return undefined;
	if (d.startsWith("~/")) return `${home}/${d.slice(2)}`;
	if (d.startsWith("/")) return d;
	throw new Error(`The folder must start with / or ~/, not ${d}`);
}

const stamp = (d: Date) => [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, "0")).join("");

/** Start (or, for a clanker at work, find) the session REQUEST asks for. */
export async function startAgent(herdr: Herdr, dataDir: string, request: StartRequest, options: { now?: Date; home?: string; waitMs?: number } = {}): Promise<Started> {
	const now = options.now ?? new Date();
	const dir = startDir(request.dir, options.home);
	if (request.clanker) {
		const card = findCard(readClankers(dataDir), request.clanker);
		if (!card) throw new Error(`No clanker called ${request.clanker}`);
		if (card.problems.length) throw new Error(`${card.name}'s card has problems: ${card.problems.join("; ")}`);
		const host = card.host!;
		// Its label alone does not make a terminal its session: hc leaves a plain shell, labels and all, where it recovered
		// one, and a finished task's session stays open. So visit what its card counts as work, or one waiting in a dialog.
		const busy = atWork(card, await herdr.agents(host), (id, at, status) => status === "working" || status === "blocked" || (at === herdr.hosts()[0] && dispatchActive(id)))[0];
		if (busy) return { host, terminal: busy.terminal, existing: true, listed: true };
		// One started in the last minute may not be listed yet: a second press waits for it rather than starting another.
		const starting = (await herdr.labelled(host, "june.deploy", card.slug)).find((t) => t.argv?.[0] === "june" && now.getTime() - (t.created_ms ?? 0) < 60_000);
		if (starting) {
			const terminal = starting.address.replace(`${host}/`, "");
			return { host, terminal, existing: true, listed: await listed(herdr, host, terminal, options.waitMs) };
		}
		const terminal = await herdr.start(host, ["june", "start", card.slug], { name: `${card.slug}-${stamp(now)}`, ...(dir ? { dir } : {}), labels: { "june.agent": card.slug, "june.deploy": card.slug, ...(await spaceFor(herdr, host, dir, options.home)) } });
		return { host, terminal, listed: await listed(herdr, host, terminal, options.waitMs) };
	}
	const harness = String(request.harness ?? "");
	if (!isHarness(harness)) throw new Error(`Harness must be one of ${Object.keys(HARNESSES).join(", ")}`);
	// An account is one of the harness's numbered logins, each run by its wrapper of the same name (accounts.ts).
	const account = String(request.account ?? "");
	if (account !== "" && !new RegExp(`^${harness}[1-9][0-9]{0,2}$`).test(account)) throw new Error(`Account must be one of ${harness}'s, such as ${harness}1, not ${account.slice(0, 40)}`);
	const host = String(request.host ?? "");
	if (!herdr.hosts().includes(host)) throw new Error(`Host must be one of ${herdr.hosts().join(", ")}`);
	const command = account || harness;
	// Naming the account is the user's word for this run, which the wrapper of the one reserved for June asks for.
	const argv = account ? ["env", `${USE_RESERVED}=${account}`, account] : [harness];
	const terminal = await herdr.start(host, argv, { name: `${command}-${stamp(now)}`, ...(dir ? { dir } : {}), labels: { "june.deploy": harness, ...(await spaceFor(herdr, host, dir, options.home)) } });
	return { host, terminal, listed: await listed(herdr, host, terminal, options.waitMs) };
}

/**
 * Reopen the session a herdr: LINK names on HOST: the agent in the terminal that now runs it, once hc lists it. Asks for
 * one session at the same time share one start.
 */
export function reopener(herdr: Herdr, waitMs = 15_000): (host: string, link: string) => Promise<AgentSummary> {
	const opening = new Map<string, Promise<AgentSummary>>();
	return (host, link) => {
		const key = link.replace(/@[^@]*$/, "");
		const held = opening.get(key);
		if (held) return held;
		const run = (async () => {
			const terminal = await herdr.reopen(host, link);
			await listed(herdr, host, terminal, waitMs);
			const agent = (await herdr.agents(host)).find((a) => a.terminal === terminal);
			if (agent === undefined) throw new Error(`The session was reopened in ${host}/${terminal}, but its agent has not come up`);
			return agent;
		})().finally(() => opening.delete(key));
		opening.set(key, run);
		return run;
	};
}

/**
 * The herdr.space label for a session in DIR on HOST: the space named after the folder, else "main", which is made
 * then (in the home folder) when the host has none; no label when neither can be had, as with no Herdr app open here.
 */
async function spaceFor(herdr: Herdr, host: string, dir: string | undefined, home = homedir()): Promise<Record<string, string>> {
	const folder = dir?.split("/").filter(Boolean).pop();
	const space = (folder ? await herdr.space(host, folder).catch(() => undefined) : undefined) ??
		(await herdr.space(host, "main").catch(() => undefined)) ??
		(await herdr.newSpace(host, "main", home));
	return space ? { "herdr.space": space } : {};
}

/**
 * Whether hc lists TERMINAL among HOST's agents within WAITMS, so a client can attach to it at once; a session that
 * ended first (a folder that is not there, a harness that is not installed) is an error with its last words.
 */
async function listed(herdr: Herdr, host: string, terminal: string, waitMs = 8_000): Promise<boolean> {
	const until = Date.now() + waitMs;
	for (;;) {
		if ((await herdr.agents(host).catch(() => [])).some((a) => a.terminal === terminal)) return true;
		const record = await herdr.terminal(host, terminal).catch(() => undefined);
		if (record && record.state !== "live") {
			const last = (await herdr.read(host, terminal, 6).catch(() => "")).trim().split("\n").slice(-3).join(" ").slice(0, 300);
			throw new Error(`The session on ${host} ended at once${last ? `: ${last}` : ""}`);
		}
		if (Date.now() >= until) return false;
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
}
