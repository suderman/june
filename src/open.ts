// June's open items: what she told the user she would do and has not finished, kept in OPEN.org beside her memory and
// journal, with no TODO keywords, since the user's Org records hold tasks for them and the clankers. She opens, updates
// and closes items with her own tools, and a pass decided here, not by the model, keeps them moving around the clock: a
// private check of the items that are hers to move, a few minutes after they change and then every hour or so, never
// while she is busy, the user is chatting, or a heartbeat is due. At night the notice hold in notify.ts keeps whatever
// she writes from alerting until morning, and her first heartbeat of the day tells the user what moved.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { randomBytes } from "node:crypto";
import { BACKGROUND_CONTEXT as BG } from "@earendil-works/chord/context";
import { bool, lit, obj, opt, str, union } from "@earendil-works/pi-schema";
import { type Conversation, defineExtension, defineTool, type Harness, LiveDoc, section } from "@earendil-works/pi-durable";
import { isJuneInputText } from "../shared/sources.ts";
import type { Config, PromptFiles } from "./config.ts";
import { within } from "./heartbeat.ts";
import { read, replaceIfUnchanged } from "./journal.ts";
import { admitNotice } from "./notify.ts";
import type { Logger } from "./runtime.ts";
import { isQuiet, QUIET } from "./transcript.ts";
import { User, user } from "./user.ts";

export type Waiting = "june" | "user" | "outside";

export type Item = {
	id: string;
	title: string;
	/** Who it is for, in her words: "Alex, for Ness". */
	for?: string;
	waiting: Waiting;
	next: string;
	/** A question for the user, pinned while she moves what does not depend on it. */
	question?: string;
	/** When the question was put to the user. */
	asked?: number;
	source?: string;
	opened: number;
	updated: number;
	/** Passes that looked at it without progress, and when the last one did. */
	tried: number;
	triedAt?: number;
	/** Any other lines the user or June wrote under the item, kept as they are. */
	notes: string[];
};

export type OpenConfig = Config["open"];

const PREAMBLE = `#+TITLE: Open items

What I told them I would do and have not finished yet. I keep this list with my open-item tools and close each item myself; anything that grows into real work moves to an Org task for a clanker.
`;

/** "[2026-12-03 Thu 14:05]", local time, as Org writes an inactive timestamp. */
export function stamp(ms: number): string {
	const d = new Date(ms);
	const pad = (n: number) => String(n).padStart(2, "0");
	const day = d.toLocaleDateString("en-US", { weekday: "short" });
	return `[${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${day} ${pad(d.getHours())}:${pad(d.getMinutes())}]`;
}

function parseStamp(text: string | undefined): number | undefined {
	const m = /(\d{4})-(\d{2})-(\d{2})(?:\s+\w+)?\s+(\d{2}):(\d{2})/.exec(text ?? "");
	return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime() : undefined;
}

const WAITING = new Set<Waiting>(["june", "user", "outside"]);

/** The items in OPEN.org's text; the text before the first heading is the preamble, kept as it is. */
export function parse(text: string): { preamble: string; items: Item[] } {
	const lines = text.split("\n");
	const first = lines.findIndex((l) => /^\* /.test(l));
	const preamble = first === -1 ? text : lines.slice(0, first).join("\n");
	const items: Item[] = [];
	if (first === -1) return { preamble, items };
	let block: string[] = [];
	const flush = () => {
		if (block.length === 0) return;
		const [head, ...rest] = block;
		const props: Record<string, string> = {};
		const notes: string[] = [];
		let next = "";
		let question: string | undefined;
		let source: string | undefined;
		let inDrawer = false;
		for (const line of rest) {
			if (/^\s*:PROPERTIES:\s*$/.test(line)) inDrawer = true;
			else if (inDrawer && /^\s*:END:\s*$/.test(line)) inDrawer = false;
			else if (inDrawer) {
				const m = /^\s*:([A-Z_]+):\s*(.*)$/.exec(line);
				if (m) props[m[1]!] = m[2]!.trim();
			} else if (line.startsWith("Next: ")) next = line.slice(6).trim();
			else if (line.startsWith("Question: ")) question = line.slice(10).trim() || undefined;
			else if (line.startsWith("Source: ")) source = line.slice(8).trim() || undefined;
			else if (line.trim() !== "") notes.push(line);
		}
		const waiting = (props.WAITING ?? "june").toLowerCase() as Waiting;
		const opened = parseStamp(props.OPENED) ?? Date.now();
		items.push({
			id: props.ID || randomId(),
			title: head!.replace(/^\* /, "").trim(),
			...(props.FOR ? { for: props.FOR } : {}),
			waiting: WAITING.has(waiting) ? waiting : "june",
			next,
			...(question ? { question } : {}),
			...(parseStamp(props.ASKED) !== undefined ? { asked: parseStamp(props.ASKED)! } : {}),
			...(source ? { source } : {}),
			opened,
			updated: parseStamp(props.UPDATED) ?? opened,
			tried: Number(props.TRIED) || 0,
			...(parseStamp(props.TRIED_AT) !== undefined ? { triedAt: parseStamp(props.TRIED_AT)! } : {}),
			notes,
		});
		block = [];
	};
	for (const line of lines.slice(first)) {
		if (/^\* /.test(line)) flush();
		block.push(line);
	}
	flush();
	return { preamble, items };
}

export function render(preamble: string, items: readonly Item[]): string {
	const body = items.map((item) => {
		const props = [
			["ID", item.id],
			...(item.for ? [["FOR", item.for]] : []),
			["WAITING", item.waiting],
			["OPENED", stamp(item.opened)],
			["UPDATED", stamp(item.updated)],
			...(item.asked !== undefined ? [["ASKED", stamp(item.asked)]] : []),
			...(item.tried > 0 ? [["TRIED", String(item.tried)]] : []),
			...(item.triedAt !== undefined ? [["TRIED_AT", stamp(item.triedAt)]] : []),
		];
		return [
			`* ${item.title}`,
			":PROPERTIES:",
			...props.map(([k, v]) => `:${k}:${" ".repeat(Math.max(1, 9 - k!.length))}${v}`),
			":END:",
			`Next: ${item.next}`,
			...(item.question ? [`Question: ${item.question}`] : []),
			...(item.source ? [`Source: ${item.source}`] : []),
			...item.notes,
		].join("\n");
	});
	const head = preamble.trimEnd();
	return `${head}${body.length ? `\n\n${body.join("\n\n")}` : ""}\n`;
}

function randomId(): string {
	return randomBytes(3).toString("hex");
}

function checkConflicts(file: string): void {
	const stem = basename(file, ".org");
	let names: string[] = [];
	try {
		names = readdirSync(dirname(file));
	} catch {
		return;
	}
	if (names.some((name) => name.startsWith(`${stem}.sync-conflict-`)))
		throw new Error(`${basename(file)} has a Syncthing conflict copy; resolve it with the org-conflicts skill first`);
}

/** Read, change, and write OPEN.org in one step, only if nothing changed it meanwhile. */
export function change<T>(file: string, f: (items: Item[]) => T): T {
	checkConflicts(file);
	const base = read(file);
	const { preamble, items } = parse(base || PREAMBLE);
	const result = f(items);
	const next = render(preamble || PREAMBLE, items);
	if (next !== base) {
		mkdirSync(dirname(file), { recursive: true });
		replaceIfUnchanged(file, base, next);
	}
	return result;
}

export function items(file: string | undefined): Item[] {
	if (file === undefined) return [];
	try {
		return parse(read(file)).items;
	} catch {
		return [];
	}
}

type Closed = { title: string; outcome: string; at: number };

/** What she closed, kept a week in the state directory so her first check of the day can say what moved overnight. */
function closedLog(state: string): Closed[] {
	try {
		return JSON.parse(readFileSync(join(state, "open-closed.json"), "utf8")) as Closed[];
	} catch {
		return [];
	}
}

function logClosed(state: string, entry: Closed): void {
	const week = entry.at - 7 * 86_400_000;
	const kept = [...closedLog(state).filter((c) => c.at >= week), entry];
	mkdirSync(state, { recursive: true });
	writeFileSync(join(state, "open-closed.json"), `${JSON.stringify(kept)}\n`);
}

/** One line for an item, as her prompt and her checks show it. */
export function line(item: Item, now: number, maxTries?: number): string {
	const waits = item.waiting === "june" ? "yours to move" : item.waiting === "user" ? `waits on ${user()}` : "waits on something outside";
	const stuck = maxTries !== undefined && item.tried >= maxTries ? `; stuck after ${item.tried} checks without progress` : "";
	const question = item.question ? `; question for ${user()}${item.asked !== undefined ? ` (asked ${stamp(item.asked)})` : " (not asked yet)"}: ${item.question}` : "";
	const age = Math.round((now - item.opened) / 3_600_000);
	return `- [${item.id}] ${item.title}${item.for ? `, for ${item.for}` : ""}: ${waits}${stuck}. Next: ${item.next}${question}${item.source ? `. Source: ${item.source}` : ""} (open ${age < 48 ? `${age}h` : `${Math.round(age / 24)} days`})`;
}

const RULE = () =>
	`When you tell ${user()} you will do something and do not finish it in the same turn, open an item for it with open_item before you reply, so it is not lost when the conversation moves on. Keep items light and your own: a lookup, a list, a follow-up, a check. Anything that grows into real work belongs in an Org task for a clanker; queue it and close the item. Keep each item current with update_open_item as you work on it, and close it with close_open_item once it is done or no longer wanted. A question for ${user()} does not stop an item: pin it on the item and do every step that does not depend on the answer; set the item waiting on ${user()} only when nothing else can move. Never hand ${user()} a step your own tools can do. Ask ${user()} your pinned questions together, once, and mark them asked.`;

export function createOpenExtension(options: { files: () => PromptFiles; state: string; maxTries: () => number | undefined; now?: () => Date }) {
	const now = () => (options.now?.() ?? new Date()).getTime();
	const file = () => {
		const f = options.files().openFile;
		if (f === undefined) throw new Error("No open items file: SOUL.org has no directory to keep it beside");
		return f;
	};
	const waiting = union([lit("june"), lit("user"), lit("outside")]);
	const openItem = defineTool({
		name: "open_item",
		description: `Open an item in your own list, OPEN.org: something you told ${user()} you would do and have not finished. Not for ${user()}'s tasks, which stay in their Org records. waiting is june (yours to move, the default), user (nothing can move until ${user()} answers its question), or outside (it waits on someone or something else).`,
		parameters: obj({
			title: str({ description: "What you will do, in a few words: \"Recipient list for the Christmas card\"" }),
			next: str({ description: "The next step you will take" }),
			for: opt(str({ description: `Who it is for, when not just ${user()}: "${user()}, for Ness"` })),
			waiting: opt(waiting),
			question: opt(str({ description: `A question for ${user()} pinned on it, if any` })),
			asked: opt(bool({ description: `True when you are putting its question to ${user()} in this reply` })),
			source: opt(str({ description: "An Org link to where it came from, such as a project file or a timeline moment" })),
		}),
		// A rerun finds the same item already open and opens nothing.
		replay: "safe",
		execute: async (args) => {
			const at = now();
			const result = change(file(), (list) => {
				const same = list.find((i) => i.title === args.title.trim());
				if (same) return { id: same.id, existing: true };
				const id = randomId();
				list.push({
					id,
					title: args.title.trim(),
					...(args.for?.trim() ? { for: args.for.trim() } : {}),
					waiting: (args.waiting as Waiting | undefined) ?? "june",
					next: args.next.trim(),
					...(args.question?.trim() ? { question: args.question.trim(), ...(args.asked ? { asked: at } : {}) } : {}),
					...(args.source?.trim() ? { source: args.source.trim() } : {}),
					opened: at,
					updated: at,
					tried: 0,
					notes: [],
				});
				return { id, existing: false };
			});
			return { output: [{ type: "text", text: result.existing ? `Already open as ${result.id}.` : `Opened ${result.id}.` }] };
		},
	});
	const updateItem = defineTool({
		name: "update_open_item",
		description: "Record where one of your open items stands: its next step, who it waits on, a question for the user pinned on it (an empty question clears it), or that you asked that question. Any update counts as progress.",
		parameters: obj({
			id: str({ description: "The item's id, in brackets in your list" }),
			next: opt(str({ description: "The new next step" })),
			waiting: opt(waiting),
			question: opt(str({ description: "A question to pin on it; empty clears it" })),
			asked: opt(bool({ description: "True once you have put its question to the user" })),
			source: opt(str({ description: "An Org link to where it came from" })),
		}),
		replay: "safe",
		execute: async (args) => {
			const at = now();
			const found = change(file(), (list) => {
				const item = list.find((i) => i.id === args.id.trim());
				if (!item) return false;
				if (args.next?.trim()) item.next = args.next.trim();
				if (args.waiting) item.waiting = args.waiting as Waiting;
				if (args.question !== undefined) {
					if (args.question.trim()) {
						if (args.question.trim() !== item.question) delete item.asked;
						item.question = args.question.trim();
					} else {
						delete item.question;
						delete item.asked;
					}
				}
				if (args.asked && item.question) item.asked = at;
				if (args.source?.trim()) item.source = args.source.trim();
				item.updated = at;
				item.tried = 0;
				delete item.triedAt;
				return true;
			});
			if (!found) throw new Error(`No open item ${args.id}; it may be closed already`);
			return { output: [{ type: "text", text: `Updated ${args.id}.` }] };
		},
	});
	const closeItem = defineTool({
		name: "close_open_item",
		description: "Close one of your open items: it is done, handed to an Org task, or no longer wanted. Say what came of it.",
		parameters: obj({
			id: str({ description: "The item's id" }),
			outcome: str({ description: "What came of it, in a line" }),
		}),
		replay: "safe",
		execute: async (args) => {
			const closed = change(file(), (list) => {
				const i = list.findIndex((item) => item.id === args.id.trim());
				return i === -1 ? undefined : list.splice(i, 1)[0];
			});
			if (!closed) return { output: [{ type: "text", text: `No open item ${args.id}; it is closed already.` }] };
			logClosed(options.state, { title: closed.title, outcome: args.outcome.trim(), at: now() });
			return { output: [{ type: "text", text: `Closed ${args.id}: ${closed.title}.` }] };
		},
	});
	return defineExtension({
		name: "june-open",
		tools: [openItem, updateItem, closeItem],
		sections: [
			section("open-items", () => {
				const f = options.files().openFile;
				if (f === undefined) return undefined;
				const list = items(f);
				const at = now();
				return [
					`Your open items, in ${f}: what you told ${user()} you would do and have not finished.`,
					RULE(),
					list.length ? list.map((i) => line(i, at, options.maxTries())).join("\n") : "Your list is empty.",
				].join("\n");
			}),
		],
	});
}

/** When an item next needs a check, or undefined when the pass leaves it alone. */
export function due(item: Item, config: OpenConfig, waking: boolean): number | undefined {
	if (item.tried >= config.maxTries) return undefined;
	const base = item.triedAt ?? item.updated + config.settleMinutes * 60_000;
	if (item.waiting === "june") return item.triedAt === undefined ? base : item.triedAt + config.everyMinutes * 60_000;
	if (item.waiting === "outside") return Math.max(item.updated, item.triedAt ?? 0) + config.outsideHours * 3_600_000;
	// Waiting on the user: only a question not yet asked, and only while they are awake to be asked.
	if (!waking || item.question === undefined || item.asked !== undefined) return undefined;
	return item.triedAt === undefined ? item.updated + config.settleMinutes * 60_000 : item.triedAt + config.everyMinutes * 60_000;
}

export function passPrompt({ due: list, rest, night, now }: { due: readonly Item[]; rest: readonly Item[]; night: boolean; now: number }): string {
	const unasked = list.filter((i) => i.question !== undefined && i.asked === undefined);
	return [
		`[heartbeat] A private check of your open items: what you told ${user()} you would do and have not finished. ${User()} does not see this or anything you do for it, only a message you choose to send them.`,
		`Move each item below forward now. Do its next step yourself with your tools, or hand a longer step to work with a self-contained brief. Then record where it stands with update_open_item (the new next step, who it waits on, a pinned question), or close it with close_open_item and what came of it. A question for ${user()} does not stop an item: pin it and do every step that does not depend on the answer. Set an item waiting on ${user()} only when nothing else can move, and on something outside only when that is truly what it waits for. If an item has grown into real work, queue an Org task for a clanker and close the item.`,
		`Your usual approval rules hold: nothing goes out on ${user()}'s behalf, such as mail, messages to others, purchases, or deploys, without their approval.`,
		night
			? `It is night and ${user()} is asleep. Do not message them: keep any question pinned on its item, unasked, for your first check in the morning, and answer ${QUIET}.`
			: unasked.length
				? `These questions for ${user()} are not asked yet. Ask only the ones that block an item, together in one short message, and mark each asked with update_open_item:\n${unasked.map((i) => `- ${i.title}: ${i.question}`).join("\n")}`
				: `Send ${user()} a message only if something now needs them.`,
		`Items to move now:\n${list.map((i) => line(i, now)).join("\n")}`,
		rest.length ? `Your other open items, for context only:\n${rest.map((i) => line(i, now)).join("\n")}` : "",
		`When you are done, answer with exactly ${QUIET} unless you are sending ${user()} a message; then answer with only that message, in the markup of where they last spoke.`,
	]
		.filter(Boolean)
		.join("\n\n");
}

/**
 * Her list as her first check of the day and her evening check read it: what she closed since `since`, what is still
 * open, the questions waiting for the user, and anything stuck. Empty when there is nothing to tell.
 */
export function summary(file: string | undefined, state: string, config: OpenConfig, since: number, now = Date.now()): string {
	const list = items(file);
	const closed = closedLog(state).filter((c) => c.at >= since);
	if (list.length === 0 && closed.length === 0) return "";
	return [
		closed.length ? `Closed since ${stamp(since)}:\n${closed.map((c) => `- ${c.title}: ${c.outcome}`).join("\n")}` : "",
		list.length ? `Still open:\n${list.map((i) => line(i, now, config.maxTries)).join("\n")}` : "",
	]
		.filter(Boolean)
		.join("\n");
}

export function createOpenPass(options: {
	config: OpenConfig;
	/** From the rhythm's wake until its quiet: outside it, the user is asleep. */
	window: { start: string; end: string };
	chattingMinutes: number;
	files: () => PromptFiles;
	/** Whether a heartbeat is due now, which goes first. */
	heartbeatDue: (at: Date) => boolean;
	log: Logger;
	/** Tests run the clock and the loop faster. */
	now?: () => Date;
	tickMs?: number;
}): { start(harness: Harness, root: Conversation): () => void } {
	const { config, log } = options;
	const now = options.now ?? (() => new Date());
	let busy = false;

	const start = (harness: Harness, root: Conversation) => {
		const tick = async () => {
			const at = now();
			const file = options.files().openFile;
			if (busy || file === undefined) return;
			const waking = within(at, options.window);
			const list = items(file);
			const ready = list.filter((i) => (due(i, config, waking) ?? Infinity) <= at.getTime());
			// No model is asked when nothing is hers to move.
			if (ready.length === 0) return;
			if (waking && options.heartbeatDue(at)) return;
			// Never queue behind a reply or a message waiting its turn; the next minute will do.
			if ((await harness.snapshot(LiveDoc, root.id, BG))?.run !== undefined) return;
			busy = true;
			try {
				const { messages } = await root.context(BG);
				const said = messages.findLast((m) => m.role === "user" && !isJuneInputText(typeof m.content === "string" ? m.content : m.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(" ")));
				// While the user is chatting, her items are in her prompt and she moves them in the conversation.
				if (said !== undefined && at.getTime() - said.timestamp < options.chattingMinutes * 60_000) return;
				const ids = new Set(ready.map((i) => i.id));
				// The check counted first: a crash after it costs one check; one before it would repeat it without end.
				change(file, (current) => {
					for (const item of current)
						if (ids.has(item.id)) {
							item.tried += 1;
							item.triedAt = at.getTime();
						}
				});
				const content = passPrompt({ due: ready, rest: list.filter((i) => !ids.has(i.id)), night: !waking, now: at.getTime() });
				const notice = { requestId: `open:${at.getTime()}`, content, source: "heartbeat", label: "open items" };
				const id = await root.commit((tx) => admitNotice(tx, root, root.id, notice), BG);
				const settled = await (await harness.submission(id, BG))!.wait(BG);
				if (settled.status !== "done") return log.warn("open_pass_unanswered", { status: settled.status });
				const answer = reply((await root.commit((tx) => tx.entry(settled.answer!), BG))?.model?.[0]);
				const left = items(file);
				const moved = ready.filter((i) => !left.some((l) => l.id === i.id && l.tried > 0)).length;
				log.info(isQuiet(answer) || answer === "" ? "open_pass_quiet" : "open_pass_spoke", { looked: ready.length, moved, night: !waking });
			} finally {
				busy = false;
			}
		};
		const timer = setInterval(() => void tick().catch((error) => log.warn("open_pass_failed", { error: (error as Error).message })), options.tickMs ?? 60_000);
		return () => clearInterval(timer);
	};
	return { start };
}

function reply(message: unknown): string {
	const content = (message as { content?: unknown })?.content;
	if (!Array.isArray(content)) return "";
	return content
		.filter((block) => block.type === "text")
		.map((block) => block.text)
		.join("")
		.trim();
}
