// Group chats and mail the user has not kept up with, for Workshop Radio (Jon, 2026-12-30). Recall renews its copy of each
// chat every quarter of an hour, a day to a file, while its search is only made anew at night, so the days are read as
// they lie. What was written since the user last wrote there themselves is what they may have missed. What was said before
// that, by them too and to one person alone, and mail they have read, is there to be reminded of. Nothing is changed.
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Mail, Sorted } from "./mail.ts";
import { asksFor, GIVEN } from "./radio-rules.ts";

const DAY = 86_400_000;
/** How far back June goes for what is worth a reminder. */
const REMIND_DAYS = 3;
/** What a picture in a message shows, in a local model's words, who the user's own photo library names in it, and where it was taken. */
export type Seen = { shows?: string; people: string[]; place?: string };
/** One group chat: LINES are what others wrote since the user last did, the oldest first, and MINE when that was. */
export type Chat = { key: string; source: string; label: string; lines: { who: string; text: string; at: number; /** It is about a password or a code, or may be one. */ shut?: true; seen?: Seen; /** A photo nobody has described yet, though somebody may. */ blank?: true }[]; mine?: number };
/** Unread mail from people, and how much more came from machines and lists. */
export type Post = { people: Mail[]; rest: number };
/** One thing said lately, in the conversation TALK, which LABEL names: by WHO, or the user themselves where MINE. */
export type Note = { talk: string; source: string; label: string; direct?: true; who: string; mine?: true; text: string; at: number; shut?: true; seen?: Seen; blank?: true };
export type Missed = { chats: Chat[]; post?: Post; /** What was said over the last days, the oldest first, whether they have seen it or not. */ notes?: Note[] };

type Event = { event_id?: string; kind?: string; source?: string; account?: string; conversation_id?: string; conversation_label?: string; sender_identity_id?: string; text?: string; timestamp?: string; tags?: string[]; artifact_ids?: string[]; raw_fragment?: { parent_event_id?: string; people?: string[]; place?: string } | null };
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
type Talk = { key: string; source: string; label: string; direct: boolean; mine?: number; said: { who: string; text: string; at: number; tags: readonly string[]; shut: boolean; seen?: Seen; blank?: true }[] };
/** What Recall made of a photo in a message. */
function seenOf({ text = "", raw_fragment: r }: Event): Seen {
	const shows = /Shows \(described by a local model\): (.+)$/s.exec(text)?.[1]?.trim().replace(/^(?:The|This) (?:photo|image|picture) (?:shows|depicts|captures|features) /i, "");
	return { ...(shows ? { shows } : {}), people: r?.people ?? [], ...(r?.place ? { place: r.place.split(",")[0]! } : {}) };
}
/** The conversations in the Recall archive ROOT over DAYS, only those of a group unless ALL are wanted, each from its beginning. */
async function talks(root: string, now: number, days: number, all = false): Promise<Talk[]> {
	const replays = join(dirname(root), "replays"), events = new Map<string, Event>(), names = new Map<string, string>(), seen = new Map<string, Seen>();
	for (const name of await readdir(replays).catch(() => [])) {
		for (let n = days; n >= 0; n--) {
			const day = date(now - n * DAY);
			for (const e of await rows<Event>(join(replays, name, "data/normalized", day.slice(0, 4), `${day}.jsonl`))) {
				if (e.source === "message-photo" && e.raw_fragment?.parent_event_id) seen.set(e.raw_fragment.parent_event_id, seenOf(e));
				else if (e.kind === "message" && e.event_id && (e.tags?.includes("group") || (all && e.tags?.includes("direct")))) events.set(e.event_id, e);
			}
		}
	}
	const ids = new Set([...events.values()].flatMap((e) => e.sender_identity_id ?? [])), labels = new Map<string, string[]>();
	for (const name of await readdir(replays).catch(() => [])) for (const l of await rows<{ identity_id: string; labels?: string[] }>(join(replays, name, "data/state/rebuild/identity-labels.jsonl"))) if (ids.has(l.identity_id)) labels.set(l.identity_id, [...(labels.get(l.identity_id) ?? []), ...(l.labels ?? [])]);
	for (const [id, name] of people(join(root, "data/state/recall.sqlite3"), ids, labels)) names.set(id, name);
	const chats = new Map<string, Event[]>();
	for (const e of events.values()) { const id = JSON.stringify([e.source, e.account ?? "", e.conversation_id ?? ""]), held = chats.get(id); if (held) held.push(e); else chats.set(id, [e]); }
	return [...chats].map(([id, held]): Talk => {
		const from = now - days * DAY, timed = held.map((e) => ({ e, at: Date.parse(e.timestamp ?? "") })).filter(({ at }) => at > from && at <= now + DAY).sort((a, b) => a.at - b.at);
		// A thumb of theirs says that they have seen it, as much as a word: Recall has it as theirs, or as a mark on what it was put to.
		const mine = timed.findLast(({ e }) => e.tags!.includes("from_me") || e.tags!.includes("acknowledged"))?.at;
		// What the user asked counts too: the answer to it is the first thing after.
		const said = timed.filter(({ e }) => !e.tags!.includes("reaction")), shut = new Set(shutOf(said.map(({ e }) => e.text ?? "")).flatMap((is, i) => (is ? [said[i]!.e] : [])));
		return {
			key: createHash("sha256").update(id).digest("hex").slice(0, 16), source: held[0]!.source ?? "", label: timed.at(-1)?.e.conversation_label ?? "", direct: held[0]!.tags!.includes("direct"), ...(mine !== undefined ? { mine } : {}),
			said: said.map(({ e, at }) => ({ who: names.get(e.sender_identity_id ?? "") ?? "", text: e.text ?? "", at, tags: e.tags!, shut: shut.has(e), ...(seen.has(e.event_id!) ? { seen: seen.get(e.event_id!)! } : seen.size > 0 && (e.tags!.includes("photo") || (e.source === "bluebubbles" && (e.artifact_ids?.length ?? 0) > 0)) ? { blank: true as const } : {}) })),
		};
	});
}
/** The group chats in the Recall archive ROOT with something in them since the user last wrote, over DAYS, the latest first. */
export async function groupChats(root: string, now = Date.now(), days = 2): Promise<Chat[]> {
	return (await talks(root, now, days)).flatMap(({ key, source, label, mine, said }): Chat[] => {
		const lines = said.filter((l) => l.at > (mine ?? 0) && !["from_me", "automated"].some((t) => l.tags.includes(t))).map(({ who, text, at, shut, seen, blank }) => ({ ...(shut ? { shut: true as const } : {}), who, text, at, ...(seen ? { seen } : {}), ...(blank ? { blank } : {}) }));
		return lines.length === 0 ? [] : [{ key, source, label, lines, ...(mine !== undefined ? { mine } : {}) }];
	}).sort((a, b) => b.lines.at(-1)!.at - a.lines.at(-1)!.at);
}
/** Whatever people said in the Recall archive ROOT over DAYS, the user too, in groups and to one alone, the oldest first. */
export async function notesFrom(root: string, now = Date.now(), days = REMIND_DAYS): Promise<Note[]> {
	return (await talks(root, now, days, true)).flatMap(({ key, source, label, direct, said }) => said.filter((l) => (l.text.trim() !== "" || l.seen || l.blank) && !l.tags.includes("automated"))
		.map((l): Note => ({ talk: key, source, label, ...(direct ? { direct: true as const } : {}), who: l.who, ...(l.tags.includes("from_me") ? { mine: true as const } : {}), text: l.text, at: l.at, ...(l.shut ? { shut: true as const } : {}), ...(l.seen ? { seen: l.seen } : {}), ...(l.blank ? { blank: l.blank } : {}) }))).sort((a, b) => a.at - b.at);
}

/** What the user may have missed; what cannot be read is left out, and WARN told of it. */
export function createCatchUp({ root, mail, read, warn }: { root?: string; /** Unread mail that came between two times. */ mail?: (from: Date, to: Date) => Promise<Sorted>; /** The same of mail they have read. */ read?: (from: Date, to: Date) => Promise<Sorted>; warn: (error: Error) => void }) {
	return async (now = Date.now()): Promise<Missed> => {
		const failed = (error: Error) => { warn(error); return undefined; };
		const [chats, post, notes, had] = await Promise.all([root === undefined ? [] : groupChats(root, now).catch(failed), mail?.(new Date(now - DAY), new Date(now)).catch(failed),
			root === undefined ? [] : notesFrom(root, now).catch(failed), read?.(new Date(now - REMIND_DAYS * DAY), new Date(now)).catch(failed)]);
		const letters = (had?.people ?? []).flatMap((m): Note[] => (m.at === undefined ? [] : [{ talk: createHash("sha256").update(JSON.stringify(["email", m.address, m.subject])).digest("hex").slice(0, 16), source: "email", label: "", direct: true, who: m.from, text: m.subject, at: m.at }]));
		return { chats: chats ?? [], ...(post ? { post: { people: post.people, rest: post.automated.length + post.bulk } } : {}), notes: [...(notes ?? []), ...letters].sort((a, b) => a.at - b.at) };
	};
}
