// Pushes that tell a phone the agenda changed, so its widget and reminders refresh at once rather than at the next
// 15-minute refresh: a reminder June or the desktop sets a few minutes ahead then reaches the phone in time. The phone
// registers with its UnifiedPush distributor, the ntfy app, which gives it an address on the ntfy server; it sends that
// address here (the `push` request), and when the agenda's revision moves this posts a short message to it, which ntfy
// hands to June's app even while it is closed (android Push.kt). Only addresses on the configured ntfy server are kept,
// so a paired device cannot point the daemon elsewhere.
//
// The floor pushes too (Jon, 2026-12-18, after T3 Code's live updates): when how many agents are at work, how many
// things need the user, or which permissions and questions wait changes, it posts "floor", and the phone reads the
// agents board itself to keep its quiet ongoing notification current (android FloorNotice.kt). A push carries only
// that word, so no task's words pass through ntfy.
//
// A reply notified through ntfy.ts pushes "reply ID TIME" to a phone that speaks replies while its app is closed: it
// connects and asks for that reply's words itself (android Speaking.kt). TIME, in milliseconds, keeps it from
// speaking one that reached it late.
//
// A phone that makes June's notifications itself hears "notice ID TIME" for each reply meant for it, and asks for the
// words and the answers prepared for them (the `notice` request; android Notices.kt).
import { readFileSync } from "node:fs";
import type { Agents, Boards } from "./board.ts";
import { writeAtomic } from "./harness/files.ts";
import type { Logger } from "./runtime.ts";

type Post = (url: string, init: RequestInit) => Promise<{ ok: boolean; status: number }>;

export type PushesOptions = {
	/** Where each device's address is kept: { device: endpoint }, or { device: { endpoint, floor, replies, notices } } for a phone
	 * that takes those pushes too. */
	file: string;
	/** The ntfy server's origin, from ntfy.url; without one, pushes are off. */
	origin: string | undefined;
	boards: Pick<Boards, "onChange" | "revisions" | "subscribe" | "agents">;
	log: Logger;
	post?: Post;
	/** How long the agenda must stay unchanged before a push, so a burst of edits sends one. */
	debounceMs?: number;
};

/**
 * What a phone's floor notification shows of the agents board: how many sessions work, how many things need the user,
 * and which permissions and questions wait (by terminal or task). A push goes when it changes.
 */
export function floorSignature(agents: Pick<Agents, "workers" | "needs">): string {
	// A question's prepared answers come some seconds after it, and belong on its notification.
	const answers = (task: string | undefined) => agents.workers.reduce((n, w) => (task && w.taskKey === task ? n + (w.suggestions?.length ?? (w.suggestion ? 1 : 0)) : n), 0);
	// The next prompt of the same terminal is another one to answer.
	const asked = (at: { host: string; terminal: string }) => agents.workers.find((w) => w.host === at.host && w.terminal === at.terminal)?.ask?.id;
	const working = agents.workers.filter((w) => w.status === "working").length;
	const alerts = agents.needs
		.filter((n) => n.kind === "blocked" || n.kind === "asks")
		.map((n) => (n.kind === "blocked" && n.worker ? `${n.worker.host}/${n.worker.terminal}${asked(n.worker) ? ` ${asked(n.worker)}` : ""}` : `task:${n.task ?? ""}${answers(n.task) > 0 ? ` ${answers(n.task)}` : ""}`))
		.sort();
	// A replacement question or review can leave the counts unchanged.
	const revisions = agents.needs.filter((n) => n.since !== undefined).map((n) => [n.task, n.kind, n.since]).sort();
	return JSON.stringify([working, agents.needs.length, alerts, ...(revisions.length ? [revisions] : [])]);
}

export class Pushes {
	readonly #o: Required<Omit<PushesOptions, "origin">> & { origin: string | undefined };
	#endpoints: Record<string, string> = {};
	/** Devices that asked for floor pushes; an older app reads any push as the agenda's, so it is sent only those. */
	#floorDevices = new Set<string>();
	#replyDevices = new Set<string>();
	/** Devices whose app shows June's replies as notifications of its own. */
	#noticeDevices = new Set<string>();
	#pushed: string | undefined;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#floor: string | undefined;
	#floorTimer: ReturnType<typeof setTimeout> | undefined;
	#unwatch: (() => void) | undefined;
	readonly #stopListening: () => void;

	constructor(options: PushesOptions) {
		this.#o = { post: (url, init) => fetch(url, init), debounceMs: 2_000, ...options };
		try {
			const saved = JSON.parse(readFileSync(options.file, "utf8"));
			for (const [device, kept] of Object.entries(saved)) {
				const endpoint = typeof kept === "string" ? kept : (kept as { endpoint?: unknown })?.endpoint;
				if (typeof endpoint !== "string" || !this.#allowed(endpoint)) continue;
				this.#endpoints[device] = endpoint;
				if ((kept as { floor?: unknown })?.floor === true) this.#floorDevices.add(device);
				if ((kept as { replies?: unknown })?.replies === true) this.#replyDevices.add(device);
				if ((kept as { notices?: unknown })?.notices === true) this.#noticeDevices.add(device);
			}
		} catch {}
		this.#pushed = options.boards.revisions().agenda;
		this.#stopListening = options.boards.onChange(() => this.#changed());
		this.#watch();
	}

	/** DEVICE's push address, from its distributor; refused unless it is on the ntfy server. */
	register(device: string, endpoint: string, floor = false, replies = false, notices = false): void {
		if (!this.#o.origin) throw new Error("Pushes need ntfy.url in June's config");
		if (!this.#allowed(endpoint)) throw new Error(`A push address must be on ${this.#o.origin}`);
		if (this.#endpoints[device] === endpoint && this.#floorDevices.has(device) === floor && this.#replyDevices.has(device) === replies && this.#noticeDevices.has(device) === notices) return;
		this.#endpoints[device] = endpoint;
		if (floor) this.#floorDevices.add(device);
		else this.#floorDevices.delete(device);
		if (replies) this.#replyDevices.add(device);
		else this.#replyDevices.delete(device);
		if (notices) this.#noticeDevices.add(device);
		else this.#noticeDevices.delete(device);
		const kept = Object.fromEntries(Object.entries(this.#endpoints).map(([d, e]) => {
			const takes = { ...(this.#floorDevices.has(d) ? { floor: true } : {}), ...(this.#replyDevices.has(d) ? { replies: true } : {}), ...(this.#noticeDevices.has(d) ? { notices: true } : {}) };
			return [d, Object.keys(takes).length > 0 ? { endpoint: e, ...takes } : e];
		}));
		writeAtomic(this.#o.file, `${JSON.stringify(kept)}\n`);
		this.#o.log.info("push_registered", { device });
		this.#watch();
	}

	/** Reply or clanker report ITEM arrived: a phone that speaks while closed hears its id. */
	reply(item: string): void {
		this.#send(`reply ${item} ${Date.now()}`, this.#replyDevices);
	}

	/** Reply ITEM is to be notified of: tells each phone that does so itself, and says whether there is one. */
	notice(item: string): boolean {
		this.#send(`notice ${item} ${Date.now()}`, this.#noticeDevices);
		return this.#noticeDevices.size > 0;
	}

	/** Patter ITEM arrived: a phone that speaks while closed decides whether to say it based on its patter setting. */
	patter(item: string): void {
		this.#send(`patter ${item} ${Date.now()}`, this.#replyDevices);
	}

	stop(): void {
		clearTimeout(this.#timer);
		clearTimeout(this.#floorTimer);
		this.#stopListening();
		this.#unwatch?.();
		this.#unwatch = undefined;
	}

	#allowed(endpoint: string): boolean {
		try {
			const url = new URL(endpoint);
			return this.#o.origin !== undefined && url.origin === this.#o.origin && (url.protocol === "https:" || url.protocol === "http:");
		} catch {
			return false;
		}
	}

	/** While any phone takes pushes, both boards stay fresh even with no board open. */
	#watch(): void {
		if (!this.#unwatch && Object.keys(this.#endpoints).length > 0) this.#unwatch = this.#o.boards.subscribe();
	}

	/** Post BODY to every phone, or only to those in TAKERS. */
	#send(body: string, takers?: Set<string>): void {
		for (const [device, endpoint] of Object.entries(this.#endpoints)) {
			if (takers && !takers.has(device)) continue;
			void this.#o.post(endpoint, { method: "POST", body }).then(
				(r) => (r.ok ? this.#o.log.info("push_sent", { device, body }) : this.#o.log.warn("push_refused", { device, status: r.status })),
				(error: Error) => this.#o.log.warn("push_failed", { device, error: error.message }),
			);
		}
	}

	/** The floor's signature moved: push once it has held still for the debounce. */
	#floorChanged(): void {
		if (this.#floorDevices.size === 0) return;
		clearTimeout(this.#floorTimer);
		this.#floorTimer = setTimeout(() => {
			void this.#o.boards.agents(60_000).then(({ value }) => {
				const now = floorSignature(value);
				if (this.#floor === undefined) { this.#floor = now; return; }
				if (now === this.#floor) return;
				this.#floor = now;
				this.#send("floor", this.#floorDevices);
			}, () => {});
		}, this.#o.debounceMs);
	}

	#changed(): void {
		if (this.#o.boards.revisions().agents !== undefined) this.#floorChanged();
		const revision = this.#o.boards.revisions().agenda;
		if (revision === undefined || revision === this.#pushed || Object.keys(this.#endpoints).length === 0) return;
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => {
			const now = this.#o.boards.revisions().agenda;
			if (now === undefined || now === this.#pushed) return;
			this.#pushed = now;
			this.#send("agenda");
		}, this.#o.debounceMs);
	}
}
