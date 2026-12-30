// The listener's own life on Workshop Radio (Jon, 2026-12-29), between the stories about the work: what is on the calendars,
// what is due from them, who waits to hear from them, and an account that will not last. Facts are made here by rule, as
// in radio-desk.ts. What somebody wrote goes to the writer only for its gist; it is never read out. The files on money and
// health are left alone, and so is what is marked private. Group chats and mail they have not kept up with (catchup.ts)
// come between these, each told from where it was last left.
import { createHash } from "node:crypto";
import type { Agenda, AgendaEntry, Agents, Task } from "./board.ts";
import { areaOf } from "./board.ts";
import type { Missed } from "./catchup.ts";
import { ago, ailing, type Card, cap, clock, count, type Job, type Headline, literal, low, named, type Show } from "./radio-desk.ts";
import { banned, CREDENTIAL, diary, INTIMATE, kept, type Rules, STRICT, telling } from "./radio-rules.ts";
import { gistOf } from "./radio-script.ts";
import type { Then } from "./throwback.ts";
import type { Waiting } from "./recall.ts";

const MINUTE = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
/** What the life cards are made from. SINCE is when the programme began: what came after that is news. */
export type Lives = { agenda: Agenda; agents: Agents; jobs: readonly Job[]; waiting: readonly Waiting[]; since: number; now: number; rules?: Rules; /** Chats and mail they have not kept up with, and the cards told, by when. */ missed?: Missed; /** This day in earlier years. */ then?: readonly Then[]; told?: ReadonlyMap<string, number> };

const LEGAL = /(^|[/_-])(legal|estate|journal|diary)(?=[/_.-])/i;
const mine = (task: Task, r: Rules) => !(r.money && areaOf(task.file) === "finance") && !LEGAL.test(task.file) && !kept(task.file, task.tags, r) && task.protected !== true;
/** A feed's events are somebody's bookings, with other people's names in them. All that is told of them is whether there are any today, and from when. */
const booking = (task: Task, r: Rules) => diary(task.file, r) !== undefined || (task.file.startsWith("feeds/") && task.state === undefined);
/** Something to do that is the listener's own, and no worker's. */
const chore = (task: Task) => (task.state === "TODO" || task.state === "HOLD") && task.agent === undefined;

type Entry = { task: Task; date: string; at?: number; due: boolean };
/** What is on a day for the listener, in order: events, and what they are to do. A worker's queue is not. */
function on(date: string, { agenda, rules = STRICT }: Lives): Entry[] {
	const out = new Map<string, Entry>();
	for (const e of agenda.days.find((d) => d.date === date)?.entries ?? []) {
		const task = agenda.tasks[e.task];
		if (!task || !mine(task, rules) || e.type.startsWith("past-") || e.type.startsWith("upcoming-") || !(task.state === undefined || chore(task))) continue;
		const key = `${task.title}|${e.at ?? ""}`;
		if (!booking(task, rules) && !out.has(key)) out.set(key, { task, date, due: e.type === "deadline", ...(e.at !== undefined ? { at: e.at } : {}) });
	}
	return [...out.values()].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
}
const dayOf = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const noon = (date: string) => new Date(`${date}T12:00:00`).getTime();
const after = (date: string, days: number) => dayOf(noon(date) + days * DAY);
const weekday = (date: string) => new Date(noon(date)).toLocaleDateString("en-CA", { weekday: "long" });
const place = (task: Task) => low(task.project);
// A date or a time in a title is for the eye.
// A slash would be taken for a path, and capitals throughout for shouting.
function titled(task: Task): string {
	const title = task.title.replace(/<[^>]*>/g, "").replace(/( (on|in|from|of|at))* (\d{4}-\d\d-\d\d|\d\d?:\d\d)\b/g, "").replace(/(?<=[\p{L}\p{N}])\/(?=[\p{L}\p{N}])/gu, " and ").replace(/[.\s]+$/, "").trim();
	return /\p{Lu}{4,}.* /u.test(title) && !/\p{Ll}/u.test(title) ? cap(title.toLowerCase()) : title;
}
/** Whose calendar an event is on, which may be another's in the house. */
const whose = (task: Task) => (task.file.startsWith("calendar/") && / calendar$/i.test(task.project) ? `, on the ${place(task)}` : "");
const line = (e: Entry) => `${e.at === undefined ? "" : `${cap(`at ${clock(e.at)}`)}: `}${titled(e.task)}${whose(e.task)}.`;
const listed = (task: Task) => (whose(task) ? `It is on the ${place(task)}.` : `It is on your ${place(task)} list.`);
/** A day in a few lines: the first MOST of what is named. */
function lines(entries: readonly Entry[], most: number): string[] {
	return [...entries.slice(0, most).map(line), ...(entries.length > most ? [`And ${count(entries.length - most, "more thing")} after that.`] : [])];
}

/** The same for a screen. */
const rows = (entries: readonly Entry[]): Show => ({ look: "list", rows: entries.slice(0, 4).map((e) => ({ when: e.at === undefined ? "" : hhmm(e.at), what: titled(e.task) })), ...(entries.length > 4 ? { more: entries.length - 4 } : {}) });
const hhmm = (at: number) => { const d = new Date(at); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };
const base = (key: string, now: number, title: string, facts: string[], more: Partial<Card> = {}): Card => ({ key: `life:${key}`, kind: "aside", own: true, title, facts, at: now, ...more });

/** Whether there are bookings today in each diary, and when the first begins; gone once the last has begun. */
function booked(l: Lives): Card[] {
	const { agenda, now, rules = STRICT } = l, today = dayOf(now), days = new Map<string, number[]>();
	for (const e of agenda.days.find((d) => d.date === today)?.entries ?? []) {
		const task = agenda.tasks[e.task];
		if (!task || !booking(task, rules) || task.state === "DONE" || !mine(task, rules) || e.at === undefined || e.type.startsWith("past-") || e.type.startsWith("upcoming-")) continue;
		const name = diary(task.file, rules) ?? "";
		days.set(name, [...(days.get(name) ?? []), e.at]);
	}
	return [...days].flatMap(([name, starts]) => {
		const first = Math.min(...starts);
		return Math.max(...starts) < now ? [] : [base(`booked:${today}:${name}`, now, name ? `${cap(name)} today` : "Bookings today", name ? [`There is ${name} today.`, `${first < now ? "It started" : "It starts"} at ${clock(first)}.`] : ["There are bookings today.", `The first ${first < now ? "was" : "is"} at ${clock(first)}.`], { show: { look: "clock", at: first, time: hhmm(first), what: name ? cap(name) : "Bookings" } })];
	});
}

function calendar(l: Lives): Card[] {
	const { now } = l, today = dayOf(now), tomorrow = after(today, 1), out: Card[] = [];
	for (const e of [...on(today, l), ...on(tomorrow, l)]) {
		if (e.at === undefined || e.at < now || e.at - now > HOUR) continue;
		const left = Math.max(5, Math.round((e.at - now) / (5 * MINUTE)) * 5);
		out.push(base(`soon:${e.task.key}:${e.at}`, now, titled(e.task), [`Coming up in about ${count(left, "minute")}, at ${clock(e.at)}: ${titled(e.task)}.`, listed(e.task)], { weight: 2.5, show: { look: "clock", at: e.at, time: hhmm(e.at), what: titled(e.task) } }));
	}
	out.push(...booked(l));
	const soon = (e: Entry) => out.some((c) => c.key === `life:soon:${e.task.key}:${e.at}`);
	const rest = on(today, l).filter((e) => !chore(e.task) && (e.at === undefined || e.at > now) && !soon(e));
	if (rest.length > 0) out.push(base(`today:${today}`, now, "The rest of today", ["Still to come for you today.", ...lines(rest, 4)], { every: 4 * HOUR, show: rows(rest) }));
	const next = on(tomorrow, l).filter((e) => !chore(e.task) && !soon(e));
	// Before the afternoon is out, tomorrow is far away.
	if (next.length > 0 && new Date(now).getHours() >= 15) out.push(base(`tomorrow:${tomorrow}`, now, "Tomorrow", ["On for you tomorrow.", ...lines(next, 4)], { every: 4 * HOUR, show: rows(next) }));
	const later = [2, 3, 4, 5, 6].map((n) => after(today, n)).flatMap((d) => on(d, l).map((e) => ({ d, e }))).filter(({ e }, i, all) => all.findIndex((x) => x.e.task.key === e.task.key) === i);
	if (later.length > 0) out.push(base("week", now, "Later this week", ["Further ahead for you.", ...later.slice(0, 4).map(({ d, e }) => `On ${weekday(d)}: ${titled(e.task)}${whose(e.task)}.`)], { every: 20 * HOUR, show: { look: "list", rows: later.slice(0, 4).map(({ d, e }) => ({ when: weekday(d).slice(0, 3), what: titled(e.task) })), ...(later.length > 4 ? { more: later.length - 4 } : {}) } }));
	return out;
}

function duties(l: Lives): Card[] {
	const { now } = l, today = dayOf(now), out: Card[] = [];
	for (const [date, when] of [[today, "today"], [after(today, 1), "tomorrow"]] as const) for (const e of on(date, l)) {
		// What is about to begin is told as that.
		if (!chore(e.task) || (e.at !== undefined && e.at >= now && e.at - now <= HOUR)) continue;
		out.push(base(`duty:${e.task.key}:${date}:${when}`, now, titled(e.task), [`${e.due ? "Due" : "Down for you to do"} ${when}${e.at === undefined ? "" : `, at ${clock(e.at)}`}: ${titled(e.task)}.`, listed(e.task)], { show: { look: "note", what: titled(e.task), when: `${e.due ? "Due " : ""}${when}` } }));
	}
	// Without a clanker on it work under way is the listener's, and moves at their pace: once in a while is enough.
	for (const j of l.jobs) if (j.state === "WORK" && !j.live && l.agenda.tasks[j.key]) {
		const task = l.agenda.tasks[j.key]!, name = titled(task), done = j.boxes.filter((b) => b.done).length;
		out.push(base(`work:${j.key}`, now, name, [`You have this under way: ${name}.`, ...(j.boxes.length > 1 ? [`${cap(count(done))} of ${count(j.boxes.length)} steps are done.`] : []), listed(task)], { every: 20 * HOUR, show: { look: "note", what: name, when: "Under way" } }));
	}
	const late = overdue(l);
	if (late.length > 0) out.push(base("late", now, "What has slipped", [`${cap(count(late.length, "thing"))} on your lists ${late.length === 1 ? "is" : "are"} past ${late.length === 1 ? "its" : "their"} day.`, slipped(late[0]!, now)], { every: 20 * HOUR, show: { look: "note", what: titled(late[0]!.task), when: "Overdue", late: true } }));
	return out;
}
type Late = { task: Task; date: string };
/** What is past its day, the latest to slip first. */
function overdue({ agenda, rules = STRICT }: Lives): Late[] {
	const seen = new Set<string>();
	return agenda.overdue.flatMap((e: AgendaEntry) => { const task = agenda.tasks[e.task]; return task && e.date !== undefined && mine(task, rules) && !booking(task, rules) && chore(task) && !seen.has(task.key) && seen.add(task.key) ? [{ task, date: e.date }] : []; }).sort((a, b) => b.date.localeCompare(a.date));
}
function slipped({ task, date }: Late, now: number): string {
	const days = Math.round((noon(dayOf(now)) - noon(date)) / DAY);
	return `${titled(task)}, which was for ${days <= 1 ? "yesterday" : `${count(days, "day")} ago`}.`;
}

const SOURCES: Record<string, string> = { slack: "on Slack", telegram: "on Telegram", bluebubbles: "by text", gmessages: "by text", email: "by email" };
const flat = (text: string, most: number) => { const one = text.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim(); return one.length > most ? `${one.slice(0, most)}…` : one; };
const COMMON = new Set("june notes calendar family house work todo events inbox health music video photo photos website home general misc other test".split(" "));
/** The job under way that is for the same project TEXT names, if one is. */
function kin(text: string, { jobs, agenda }: Lives): Job | undefined {
	return jobs.find((j) => {
		const name = agenda.tasks[j.key]?.project ?? "";
		return j.live === true && name.length >= 4 && !COMMON.has(name.toLowerCase()) && new RegExp(`(?<![\\p{L}\\p{N}])${literal(name)}(?![\\p{L}\\p{N}])`, "iu").test(text);
	});
}
/** What was written AT a time, with its days as they are called NOW: a "tomorrow" of yesterday's is today. */
export function dated(text: string, at: number, now: number): string {
	const named = (days: number, part = "") => {
		const date = after(dayOf(at), days), off = Math.round((noon(date) - noon(dayOf(now))) / DAY);
		return off === 0 ? (part === "" ? "today" : part === "night" ? "tonight" : `this ${part}`) : off === 1 || off === -1 ? (off === -1 && part === "night" ? "last night" : `${off === 1 ? "tomorrow" : "yesterday"}${part && ` ${part}`}`) : `on ${weekday(date)}${part && ` ${part}`}`;
	};
	return dayOf(at) === dayOf(now) ? text : text.replace(/\b(?:(today|tomorrow|tmrw?|yesterday)(?:'s)?(?: (morning|afternoon|evening|night))?|this (morning|afternoon|evening)|(tonight)|(last night))\b/gi, (_, day?: string, part?: string, now_?: string, tonight?: string, last?: string) => named(last ? -1 : tonight || now_ ? 0 : /^tod/i.test(day!) ? 0 : /^y/i.test(day!) ? -1 : 1, last || tonight ? "night" : now_ ?? part ?? ""));
}
/** They were asked for a password or a code, so what they wrote may be just that. */
const answers = (w: Waiting) => (w.context ?? []).some((c) => c.from_me && CREDENTIAL.test(c.text));
const wrote = (w: Waiting, most: number, now: number) => {
	if (answers(w)) return "";
	const others = (w.context ?? []).filter((c) => !c.from_me && !c.reaction && c.text), own = others.filter((c) => c.sender === w.sender);
	// Of several people, only the one who waits; under another spelling of the name, only the newest.
	const theirs = (own.length > 0 ? own : others.slice(-1)).map((c) => dated(c.text, Date.parse(c.timestamp) || now, now));
	return flat((theirs.length > 0 ? theirs.slice(-Math.min(2, Math.max(1, w.unanswered))) : [dated(w.text, Date.parse(w.timestamp) || now, now)]).join(" "), most);
};
/** A message's story, by a name that says nothing of whose it is. */
const letter = (w: Waiting) => `msg:${createHash("sha256").update(JSON.stringify([w.source, w.conversation])).digest("hex").slice(0, 16)}:${Date.parse(w.timestamp)}`;
function messages(l: Lives): Card[] {
	const { now, rules = STRICT } = l;
	return l.waiting.flatMap((w) => {
		const at = Date.parse(w.timestamp), email = w.source === "email", sender = flat(w.sender || (email ? "" : w.conversation), 60).replace(/\s*<[^>]*>|"/g, "");
		// A number alone is somebody unknown, and a short one a shop.
		const called = email && (sender === "" || sender.includes("@")) ? "Somebody" : /\p{L}/u.test(sender) ? sender : sender.replace(/\D/g, "").length >= 7 ? "Somebody who is not in your contacts" : "";
		// A clinic's or a bank's name says as much as its message.
		const from = telling(called, rules) ? "Somebody" : called;
		if (!Number.isFinite(at) || from === "") return [];
		const late = now - at > DAY, text = wrote(w, 1500, now), job = kin(`${w.conversation} ${text}`, l);
		return [base(`${letter(w)}${late ? ":late" : ""}`, now, `${from}, ${SOURCES[w.source] ?? "in a message"}`, [
			`${from} ${late ? "is still waiting" : "is waiting"} to hear from you, ${SOURCES[w.source] ?? "in a message"}.`,
			`They wrote ${ago(at, now)}.`,
			...(email || text || answers(w) ? [] : ["There were no words in it, so a picture or the like."]),
			...(job ? [`${job.who ?? "One of the crew"} is on a job for the same project right now, to ${low(job.title)}.`] : []),
		], { show: { look: "letter", from, by: SOURCES[w.source] ?? "in a message", at, ...(late ? { late: true as const } : {}) }, ...(at > l.since ? { weight: 1 } : {}), ...(email || text ? { message: [...(email ? [`Subject: ${flat(w.conversation, 120)}.`] : []), text].filter(Boolean).join(" ") } : {}) })];
	}).sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0));
}

/** Up to when the chat or inbox THREAD has been told of: its cards end in the time of the last thing in them. */
const heardOf = (thread: string, told: Lives["told"]) => Math.max(0, ...[...(told?.keys() ?? [])].filter((k) => k.startsWith(`life:${thread}:`)).map((k) => Number(k.slice(thread.length + 6)) || 0));
/** One who writes, by first name, or "Somebody" where the name is only a number or says too much. */
const caller = (name: string, rules: Rules) => { const said = flat(name.replace(/\s*<[^>]*>|"/g, ""), 60); return said === "" || said.includes("@") || !/\p{L}/u.test(said) || telling(said, rules) ? "Somebody" : said; };
/** Each of WROTE after its writer's name. What may not be told goes before they are joined, or another would be taken for its writer. */
const together = (wrote: readonly { who: string; text: string; shut?: true }[], rules: Rules) => wrote.slice(-80).flatMap(({ who, text, shut }) => { const gist = shut ? "" : gistOf(flat(text, 400), rules).replace(/\s*[<>]+\s*/g, " ").trim().replace(/([^.!?])$/, "$1."); return gist === "" ? [] : [`${who} wrote: ${gist}`]; }).slice(-24).reduceRight<string[]>((kept, line) => (kept.join(" ").length + line.length < 3000 ? [line, ...kept] : kept), []).join(" ");
/** A group chat, and the inbox, as they have gone on without the listener. ALL: with what was told already. */
function catchUps(l: Lives, all = false): Card[] {
	const { missed, now, rules = STRICT } = l;
	const chats = (missed?.chats ?? []).flatMap((c) => {
		const heard = all ? 0 : heardOf(`chat:${c.key}`, l.told), fresh = c.lines.filter((m) => m.at > heard), label = flat(c.label.replace(/[^\p{L}\p{N}\p{P} ]/gu, ""), 60);
		// Named by its members' numbers or addresses it has no name, and one that is kept off the air stays off.
		if (fresh.length === 0 || telling(label, rules) || l.waiting.some((w) => w.source === c.source && w.conversation === c.label)) return [];
		const slack = c.source === "slack", called = label.replace(/^#/, ""), crowded = !/\p{L}{2}/u.test(called) || /[@,]|^mpdm-|…$/.test(called) || called.length > 40;
		const name = crowded ? "a group chat" : `the ${slack ? called.replace(/[-_]+/g, " ") : called}${/\b(chat|group|channel)$/i.test(called) ? "" : slack ? " channel" : " chat"}`, who = [...new Set(fresh.map((m) => caller(m.who, rules)))], people = who.filter((w) => w !== "Somebody"), bare = fresh.filter((m) => m.text.trim() === "").length;
		const since = heard > 0 ? "since you last heard of it here" : c.mine !== undefined ? "since you last wrote there" : "in the last two days", text = together(fresh.map((m) => ({ ...m, who: caller(m.who, rules), text: dated(m.text, m.at, now) })), rules);
		return [base(`chat:${c.key}:${fresh.at(-1)!.at}`, now, `What has been going on in ${name}`, [
			`There ${fresh.length === 1 ? "is" : "are"} ${count(fresh.length, "new message")} in ${name}, ${SOURCES[c.source] ?? "in your messages"}, ${since}.`,
			...(people.length > 0 ? [`Those writing: ${named(people, 4)}.`] : []),
			...(bare > 0 ? [`${bare === 1 ? "One of them is a picture" : `${cap(count(bare))} of them are pictures`} or the like, without words.`] : []),
			`The last came ${ago(fresh.at(-1)!.at, now)}.`,
		], { show: { look: "letter", from: cap(name), by: `${count(fresh.length, "new message")}`, at: fresh.at(-1)!.at }, ...(text ? { message: text } : {}) })];
	});
	const heard = all ? 0 : heardOf("mail:inbox", l.told), post = (missed?.post?.people ?? []).filter((m) => (m.at ?? now) > heard && !l.waiting.some((w) => w.source === "email" && flat(w.sender, 60).toLowerCase().includes(m.from.toLowerCase())));
	if (post.length === 0) return chats;
	const known = (m: (typeof post)[number]) => m.known === true || m.contact === true || m.who !== undefined;
	post.sort((a, b) => Number(known(b)) - Number(known(a)) || (b.at ?? 0) - (a.at ?? 0));
	const from = post.map((m) => caller(m.from, rules)), called = (want: boolean) => [...new Set(from.filter((_, i) => known(post[i]!) === want))].filter((w) => w !== "Somebody"), friends = called(true), strangers = called(false).filter((w) => !friends.includes(w)), rest = missed!.post!.rest, last = Math.max(...post.map((m) => m.at ?? 0)), text = together(post.map((m, i) => ({ who: from[i]!, text: `Subject, ${dated(m.subject, m.at ?? now, now)}` })), rules);
	return [...chats, base(`mail:inbox:${last || now}`, now, "What is unread in your inbox", [
		`${cap(count(post.length, "email"))} ${post.length === 1 ? "is" : "are"} unread since yesterday, newsletters aside.`,
		...(friends.length > 0 ? [`From people you know: ${named(friends, 5)}.`] : []),
		...(strangers.length > 0 ? [`From others: ${named(strangers, 4)}.`] : []),
		...(rest > 0 ? [`Another ${count(rest)} came from newsletters and machines.`] : []),
	], { show: { look: "list", rows: post.slice(0, 3).map((m) => { const who = caller(m.from, rules); return { when: who, what: gistOf(m.subject, rules) || "An email" }; }), ...(post.length > 3 ? { more: post.length - 3 } : {}) }, ...(text ? { message: text } : {}) })];
}
/** TEXT without what is only for two, and what stands beside that. */
const open = (text: string) => { const parts = text.split(/(?<=[.!?])\s+/), shut = parts.map((p) => INTIMATE.test(p)); return parts.filter((_, i) => !shut[i] && !shut[i - 1] && !shut[i + 1]).join(" "); };
/** This day in an earlier year, from the listener's journal unless that is kept off the air, and a photo of theirs unless those are. */
function throwbacks({ then = [], now, rules = STRICT }: Lives): Card[] {
	const today = new Date(now), pages = !kept("journal/day.org", [], rules), photos = !banned("photos", rules);
	return then.flatMap(({ year, text, photo: p }) => {
		const words = pages && text ? gistOf(open(text), rules) : "", photo = photos ? p : undefined, years = today.getFullYear() - year;
		const who = (photo?.people ?? []).map((n) => caller(n, rules)).filter((n) => n !== "Somebody").map((n) => n.split(" ")[0]!), when = `${cap(count(years, "year"))} ago today`, place = photo?.place && !telling(photo.place, rules) ? photo.place : undefined;
		// Of a photo she has not seen there is nothing to say but who and where.
		if (words === "" && who.length === 0 && place === undefined) return [];
		return [base(`then:${year}:${dayOf(now)}`, now, when, [
			photo ? `On the screen is a photo from ${low(when)}, in ${year}${place ? `, taken in ${place}` : ""}${who.length > 0 ? `, with ${named(who, 4)} in it` : ""}.` : `${when}, in ${year}, as your journal has it.`,
		], { ...(photo ? { show: { look: "photo" as const, photo: photo.id, what: `${today.toLocaleDateString("en-CA", { month: "long", day: "numeric" })}, ${year}` } } : { show: { look: "note" as const, what: when, when: String(year) } }), ...(words ? { message: words } : {}) })];
	});
}
/** Something in the background that has stopped, which is news when it does. */
const broken = ({ agents, now }: Lives): Card[] => (agents.services ?? []).filter((s) => s.status === "down" && s.until > now).map((s) => base(`down:${s.name.toLowerCase().replace(/\W+/g, "-")}`, now, `${s.name} is down`, [ailing(s)], { weight: 1, every: 12 * HOUR, show: { look: "note", what: s.name, when: "Down", late: true } }));

const PROVIDERS: Record<string, string> = { anthropic: "Claude", openai: "ChatGPT", google: "Antigravity" };
type Level = { name: string; stale?: true; weekly?: number; hours?: number; five?: number; fiveHours?: number };
/** Each provider account once, whichever harness spends it. */
function levels(agents: Agents): [string, Level][] {
	const out = new Map<string, Level>();
	for (const { accounts } of agents.accounts ?? []) for (const a of accounts) {
		const spends = a.spends ?? a.account;
		if (out.has(spends)) continue;
		const { five, fiveHours } = a, weekly = a.weeklyUnread ? undefined : a.weekly, hours = a.resetUnknown ? undefined : a.hours;
		out.set(spends, { name: `the ${a.label ? `${a.label} ` : ""}${PROVIDERS[spends.split(" ")[0]!] ?? "model"} account${a.label ? "" : ` ${/\d+$/.exec(a.account)?.[0] ?? ""}`.trimEnd()}`, ...(a.stale ? { stale: true as const } : {}), ...(weekly !== undefined ? { weekly } : {}), ...(hours !== undefined ? { hours } : {}), ...(five !== undefined ? { five } : {}), ...(fiveHours !== undefined ? { fiveHours } : {}) });
	}
	return [...out].filter(([, a]) => !a.stale);
}
const within = (hours: number) => (hours < 1.5 ? "about an hour" : hours < 36 ? `about ${count(Math.round(hours), "hour")}` : `about ${count(Math.round(hours / 24), "day")}`);
/** An allowance nearly gone, or that will be before it is given again at the rate it has gone so far. */
function short(left: number | undefined, hours: number | undefined, span: number): { left: number; hours?: number; out?: number } | undefined {
	if (left === undefined || (hours !== undefined && hours <= 0)) return undefined;
	if (hours === undefined) return left <= 10 ? { left } : undefined;
	const gone = span - hours, rate = gone > 0 ? (100 - left) / gone : 0, out = rate > 0 ? left / rate : Infinity;
	// Early on, a rate says little.
	const runs = gone >= span * 0.2 && left <= 50 && out < hours * 0.8;
	return (left <= 10 && out < hours) || runs ? { left, hours, ...(left > 0 && runs ? { out } : {}) } : undefined;
}
function quota(l: Lives): Card[] {
	return levels(l.agents).flatMap(([spends, a]) => {
		const week = short(a.weekly, a.hours, 168), five = week ? undefined : short(a.five, a.fiveHours, 5), s = week ?? five;
		// Five hours that end within the hour are soon over.
		if (!s || (five && (s.hours ?? 0) < 1)) return [];
		return [base(`quota:${spends}:${week ? "week" : "five"}${s.left <= 10 ? ":low" : ""}`, l.now, "An account running low", [
			`${cap(a.name)} has ${s.left <= 0 ? "nothing" : `${count(Math.round(s.left))} percent`} left of its ${week ? "week" : "five hours"}.`,
			...(s.hours !== undefined ? [`It fills up again in ${within(s.hours)}.`] : []),
			...(s.out !== undefined ? [`At this rate it runs dry in ${within(s.out)}.`] : []),
		], { weight: 1, every: week ? DAY : 5 * HOUR, show: { look: "gauge", value: Math.max(0, Math.round(s.left)), what: cap(a.name.replace(/^the /, "")), under: `left of its ${week ? "week" : "five hours"}`, left: true } })];
	});
}

/** SOME with one of OTHERS after every second. */
const weave = (some: Card[], others: Card[]) => { const out: Card[] = [], rest = [...others]; some.forEach((c, i) => { out.push(c); if (i % 2 === 1) out.push(...rest.splice(0, 1)); }); return [...out, ...rest]; };
/** Every human story there is right now, those to tell first in front. One with a weight is news. */
export const lifeOf = (l: Lives): Card[] => [...calendar(l), ...messages(l), ...broken(l), ...weave([...catchUps(l), ...duties(l), ...quota(l)], throwbacks(l))];
/** What is next for the listener today, for the opening. */
export function nextUp(l: Lives): string | undefined {
	const e = on(dayOf(l.now), l).find((x) => x.at !== undefined && x.at > l.now);
	// Within the hour it is a story of its own.
	return e && e.at! - l.now > HOUR ? `Next on your calendar, at ${clock(e.at!)}: ${titled(e.task)}.` : undefined;
}
/** The next few things today, for the line of headlines along the top. */
export const headlines = (l: Lives): Headline[] => on(dayOf(l.now), l).filter((e) => e.at !== undefined && e.at > l.now).slice(0, 2).map((e) => ({ tag: hhmm(e.at!), text: titled(e.task), own: true }));
/** More of the human story KEY for a listener who asks, as things stand now; no facts when there is none. */
export function lifeMore(key: string, l: Lives): Partial<Card> {
	const kind = key.split(":")[1], today = dayOf(l.now), day = kind === "tomorrow" || (kind === "duty" && key.endsWith(":tomorrow")) ? after(today, 1) : today, own = { own: true as const };
	if (kind === "msg") {
		const all = messages(l), card = all.find((c) => c.key === key || c.key === `${key}:late`), others = all.filter((c) => c !== card);
		const w = l.waiting.find((x) => key.startsWith(`life:${letter(x)}`));
		if (!card || !w) return { facts: [] };
		return { ...own, title: card.title, facts: [...card.facts, ...(w.unanswered > 1 ? [`${cap(count(w.unanswered, "message"))} from them have had no answer.`] : []), ...(others.length > 0 ? [`Also waiting: ${others.slice(0, 3).map((c) => c.title).join("; ")}.`] : [])], message: [...(w.source === "email" ? [`Subject: ${flat(w.conversation, 120)}.`] : []), wrote(w, 1500, l.now)].join(" ") };
	}
	if (kind === "then") {
		const card = throwbacks(l).find((c) => c.key === key);
		// Of the photo all was said.
		return card?.message ? { ...own, title: card.title, facts: card.facts, message: card.message } : { facts: [] };
	}
	if (kind === "chat" || kind === "mail") {
		const thread = key.split(":").slice(0, 3).join(":"), card = catchUps(l, true).find((c) => c.key.startsWith(`${thread}:`));
		return card ? { ...own, title: card.title, facts: card.facts, ...(card.message ? { message: card.message } : {}) } : { facts: [] };
	}
	// All there is to say of these was on their card.
	if (kind === "work" || kind === "down") return { facts: [] };
	const facts = kind === "quota" ? levels(l.agents).map(([, a]) => a).filter((a) => a.weekly !== undefined).slice(0, 6).map((a) => `${cap(a.name)} has ${count(Math.round(a.weekly!))} percent of its week left${a.hours === undefined ? "" : `, and ${within(a.hours)} to go`}.`)
		: kind === "late" ? overdue(l).slice(1, 6).map((o) => slipped(o, l.now))
		: kind === "week" ? [2, 3, 4, 5, 6].map((n) => after(today, n)).flatMap((d) => on(d, l).map((e) => `On ${weekday(d)}${e.at === undefined ? "" : `, at ${clock(e.at)}`}: ${titled(e.task)}${whose(e.task)}.`)).slice(0, 8)
		: lines(on(day, l).filter((e) => e.at === undefined || e.at > l.now), 9);
	return { ...own, facts };
}
