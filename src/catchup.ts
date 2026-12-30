// Group chats and mail the user has not kept up with, for Workshop Radio (Jon, 2026-12-30). Recall renews its copy of each
// chat every quarter of an hour, a day to a file, while its search is only made anew at night, so the days are read as
// they lie. What was written since the user last wrote there themselves is what they may have missed. Nothing is changed.
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Mail, Sorted } from "./mail.ts";
import { asksFor, GIVEN } from "./radio-rules.ts";

const DAY = 86_400_000;
/** One group chat: LINES are what others wrote since the user last did, the oldest first, and MINE when that was. */
export type Chat = { key: string; source: string; label: string; lines: { who: string; text: string; at: number; /** It is about a password or a code, or may be one. */ shut?: true }[]; mine?: number };
/** Unread mail from people, and how much more came from machines and lists. */
export type Post = { people: Mail[]; rest: number };
export type Missed = { chats: Chat[]; post?: Post };

type Event = { event_id?: string; kind?: string; source?: string; account?: string; conversation_id?: string; conversation_label?: string; sender_identity_id?: string; text?: string; timestamp?: string; tags?: string[] };
const rows = async <T>(file: string): Promise<T[]> => (await readFile(file, "utf8").catch(() => "")).split("\n").flatMap((l) => { try { return l === "" ? [] : [JSON.parse(l) as T]; } catch { return []; } });
const date = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/** What those with the identities IDS are called: the person Recall knows them as in FILE, or the fullest name among their LABELS, not one that only says where the number is from. */
function people(file: string, ids: ReadonlySet<string>, labels: ReadonlyMap<string, string[]>): [string, string][] {
	let db: DatabaseSync | undefined;
	const persons = new Map<string, string>();
	try {
		db = new DatabaseSync(file, { readOnly: true });
		const person = db.prepare("select p.display_name as name from identities i join persons p on p.person_id = i.person_id where i.identity_id = ?");
		for (const id of ids) { const name = (person.get(id) as { name?: unknown } | undefined)?.name; if (typeof name === "string" && name !== "") persons.set(id, name); }
	} catch {} finally { db?.close(); }
	return [...ids].flatMap((id): [string, string][] => {
		const words = (labels.get(id) ?? []).filter((l) => /\p{L}{2}/u.test(l) && !/[@/]|^(bluebubbles|telegram|slack|gmessages)\b/i.test(l)), called = persons.get(id) ?? words.find((l) => l.includes(" ")) ?? words[0];
		return called === undefined ? [] : [[id, called]];
	});
}

/** Which of TEXTS, one after another in a chat, may hold a password or a code: any that speaks of one, what stands beside it, and after it whatever is as short as an answer. */
export function shutOf(texts: readonly string[]): boolean[] {
	const asks = texts.map(asksFor), since = (i: number, many: number) => asks.slice(Math.max(0, i - many), i).includes(true);
	return texts.map((t, i) => asks[i]! || GIVEN.test(t) || asks[i + 1] === true || since(i, 3) || (since(i, 10) && (/\d/.test(t) || t.trim().split(/\s+/).length <= 4)));
}
/** The group chats in the Recall archive ROOT with something in them since the user last wrote, over DAYS, the latest first. */
export async function groupChats(root: string, now = Date.now(), days = 2): Promise<Chat[]> {
	const replays = join(dirname(root), "replays"), events = new Map<string, Event>(), names = new Map<string, string>();
	for (const name of await readdir(replays).catch(() => [])) {
		for (let n = days; n >= 0; n--) {
			const day = date(now - n * DAY);
			for (const e of await rows<Event>(join(replays, name, "data/normalized", day.slice(0, 4), `${day}.jsonl`))) if (e.kind === "message" && e.event_id && e.tags?.includes("group")) events.set(e.event_id, e);
		}
	}
	const ids = new Set([...events.values()].flatMap((e) => e.sender_identity_id ?? [])), labels = new Map<string, string[]>();
	for (const name of await readdir(replays).catch(() => [])) for (const l of await rows<{ identity_id: string; labels?: string[] }>(join(replays, name, "data/state/rebuild/identity-labels.jsonl"))) if (ids.has(l.identity_id)) labels.set(l.identity_id, [...(labels.get(l.identity_id) ?? []), ...(l.labels ?? [])]);
	for (const [id, name] of people(join(root, "data/state/recall.sqlite3"), ids, labels)) names.set(id, name);
	const chats = new Map<string, Event[]>();
	for (const e of events.values()) { const id = JSON.stringify([e.source, e.account ?? "", e.conversation_id ?? ""]), held = chats.get(id); if (held) held.push(e); else chats.set(id, [e]); }
	return [...chats].flatMap(([id, all]): Chat[] => {
		const from = now - days * DAY, timed = all.map((e) => ({ e, at: Date.parse(e.timestamp ?? "") })).filter(({ at }) => at > from && at <= now + DAY).sort((a, b) => a.at - b.at);
		// A thumb of theirs says that they have seen it, as much as a word: Recall has it as theirs, or as a mark on what it was put to.
		const mine = timed.findLast(({ e }) => e.tags!.includes("from_me") || e.tags!.includes("acknowledged"))?.at;
		// What the user asked counts too: the answer to it is the first thing after.
		const said = timed.filter(({ e }) => !e.tags!.includes("reaction")), shut = new Set(shutOf(said.map(({ e }) => e.text ?? "")).flatMap((is, i) => (is ? [said[i]!.e] : [])));
		const lines = said.filter(({ e, at }) => at > (mine ?? 0) && !["from_me", "automated"].some((t) => e.tags!.includes(t))).map(({ e, at }) => ({ ...(shut.has(e) ? { shut: true as const } : {}), who: names.get(e.sender_identity_id ?? "") ?? "", text: e.text ?? "", at }));
		return lines.length === 0 ? [] : [{ key: createHash("sha256").update(id).digest("hex").slice(0, 16), source: all[0]!.source ?? "", label: timed.at(-1)!.e.conversation_label ?? "", lines, ...(mine !== undefined ? { mine } : {}) }];
	}).sort((a, b) => b.lines.at(-1)!.at - a.lines.at(-1)!.at);
}

/** What the user may have missed; what cannot be read is left out, and WARN told of it. */
export function createCatchUp({ root, mail, warn }: { root?: string; /** Unread mail that came between two times. */ mail?: (from: Date, to: Date) => Promise<Sorted>; warn: (error: Error) => void }) {
	return async (now = Date.now()): Promise<Missed> => {
		const failed = (error: Error) => { warn(error); return undefined; };
		const [chats, post] = await Promise.all([root === undefined ? [] : groupChats(root, now).catch(failed), mail?.(new Date(now - DAY), new Date(now)).catch(failed)]);
		return { chats: chats ?? [], ...(post ? { post: { people: post.people, rest: post.automated.length + post.bulk } } : {}) };
	};
}
