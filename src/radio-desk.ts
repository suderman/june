// What Workshop Radio may talk about (src/radio.ts). A Card is one thing to say something about, its facts short plain
// sentences made here from the boards; a report is the one line a worker wrote for June to quote when it finished. Dialogs,
// chat and anything a terminal printed never get in: from a session only the kind of each step does. A task's notes are read
// only for a listener who asks to be told more of it (radio-notes.ts).
import { diary, kept, STRICT } from "./radio-rules.ts";
import type { Agenda, Agents, Task } from "./board.ts";
import { areaOf } from "./board.ts";
import { approval } from "./radio-notes.ts";
import type { Ahead, Sky } from "./situation.ts";
import type { Step } from "./thread.ts";

const MINUTE = 60_000, HOUR = 3_600_000, DAY = 86_400_000;

export type CardKind = "question" | "finish" | "start" | "tick" | "visit" | "recap" | "aside" | "opening";
export type Card = {
	key: string;
	kind: CardKind;
	title: string;
	facts: string[];
	/** The clanker, by its folder, and by the name June says. */
	clanker?: string;
	who?: string;
	harness?: string;
	report?: string;
	/** The listener has said that they are content with it. */
	nod?: true;
	/** For a story asked for: steps that are done, and those still to do. */
	did?: string[];
	ahead?: string[];
	/** The task's board key, and its state; ASK for a LOOK with a question. */
	task?: string;
	state?: string;
	done?: number;
	steps?: number;
	/** From the listener's own life (radio-life.ts), KEY beginning "life:"; what somebody wrote to them, for the writer alone. */
	own?: true;
	message?: string;
	/** How pressing it is, if not by its kind, and how long until it may be told again. */
	weight?: number;
	every?: number;
	/** What its picture is made of, for the screens. */
	show?: Show;
	at: number;
};
/** One graphic of the programme: what there is to draw, in figures and a few words that may be read as well as heard. */
export type Show =
	/** Something at a set time. */
	| { look: "clock"; at: number; /** That as it is said, where the listener is. */ time: string; what: string }
	/** A running order: WHEN is a time or a day in a few letters. */
	| { look: "list"; rows: { when: string; what: string }[]; more?: number }
	/** Somebody waits: their name, by what road, and since when. */
	| { look: "letter"; from: string; by: string; at: number; late?: true }
	/** How much is left, or in use, of a hundred. */
	| { look: "gauge"; value: number; what: string; under?: string; left?: true }
	| { look: "sky"; sky?: string; degrees?: number }
	/** One large figure and what it counts. */
	| { look: "count"; count: number; what: string }
	/** Something the listener is to do. */
	| { look: "note"; what: string; when: string; late?: true }
	/** One of the listener's own photos, by its ID in their library. */
	| { look: "photo"; photo: string; what: string };
/** One item of the line of headlines that runs along the top of the picture: OWN is a title of the listener's. */
export type Headline = { tag: string; text: string; /** How far along, after it. */ done?: string; own?: true };
/** One line of a task's checklist. */
export type Box = { done: boolean; words: string };
/** A task as the radio sees it. */
export type Job = { key: string; state: string; title: string; clanker?: string; who?: string; /** What it runs in, for its art and voice. */ harness?: string; report?: { text: string; at: number }; boxes: Box[]; /** Its checklist could not be read yet. */ unread?: true; /** A clanker is at it now. Without this one in WORK is under way, and is a person's to do. */ live?: true; /** When its question was asked. */ asked?: string };

const URGENCY: Partial<Record<CardKind, number>> = { question: 3, finish: 2, start: 1, tick: 1, opening: 3 };
export const urgency = (card: Card) => card.weight ?? URGENCY[card.kind] ?? 0;

const WORDS = "no one two three four five six seven eight nine ten eleven twelve".split(" ");
/** TEXT as a pattern for just that, in a Unicode one too. */
export const literal = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
export const cap = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1);
export const low = (text: string) => text.slice(0, 1).toLowerCase() + text.slice(1);
export function count(n: number, thing = "", many = `${thing}s`): string {
	const number = WORDS[n] ?? String(n);
	return thing ? `${number} ${n === 1 ? thing : many}` : number;
}
export function ago(when: number, now: number): string {
	const minutes = (now - when) / MINUTE;
	if (minutes < 4) return "just now";
	if (minutes < 50) return `about ${count(Math.round(minutes / 5) * 5, "minute")} ago`;
	if (minutes < 80) return "about an hour ago";
	const then = new Date(when);
	const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(when).setHours(0, 0, 0, 0)) / DAY);
	const part = then.getHours() < 12 ? "morning" : then.getHours() < 18 ? "afternoon" : "evening";
	if (days === 0) return then.getHours() < 5 ? "in the small hours" : `${minutes < 180 ? "earlier this" : "this"} ${part}`;
	return days === 1 ? `yesterday ${part}` : `${count(days)} days ago`;
}
/** How long MS is, in words. */
export function span(ms: number): string {
	const minutes = Math.round(ms / MINUTE), hours = Math.round(minutes / 60);
	return minutes < 50 ? `about ${count(Math.max(5, Math.round(minutes / 5) * 5), "minute")}` : hours < 2 ? "about an hour" : `about ${count(hours, "hour")}`;
}
/** The time in words with the part of the day it is in: a writer told only "quarter to eleven" says good morning at night. */
export function oclock(now: number): string {
	return `about ${clock(now)}`;
}
/** The same of a time that is set. */
export function clock(at: number): string {
	const near = new Date(at + 2.5 * MINUTE), hour = near.getHours();
	if (hour % 12 === 0 && near.getMinutes() < 5) return hour === 0 ? "midnight" : "noon";
	return `${dial(at)} ${hour === 0 || hour >= 21 ? "at night" : hour < 5 ? "in the dead of night" : hour < 12 ? "in the morning" : hour < 18 ? "in the afternoon" : "in the evening"}`;
}
function dial(now: number): string {
	const at = new Date(now), names = [...WORDS.slice(1), "one"];
	const hour = names[(at.getHours() + 11) % 12]!, after = names[at.getHours() % 12]!;
	const near = Math.round(at.getMinutes() / 5) * 5;
	if (near % 60 === 0) return `${near === 0 ? hour : after} o'clock`;
	if (near === 15 || near === 30) return `${near === 15 ? "quarter" : "half"} past ${hour}`;
	return near === 45 ? `quarter to ${after}` : near < 30 ? `${count(near)} past ${hour}` : `${count(60 - near)} to ${after}`;
}

/** Projects about the household's own affairs, wherever they are kept. */
const PERSONAL = /(^|[/_-])(finances?|money|tax(es)?|bank(ing)?|budget|mortgage|insurance|health|medical|doctors?|legal|estate|family|kids|school|gifts?|birthdays?|christmas|journal|diary)(?=[/_.-])/i;
/** Work that may be named aloud: a project's, never the household's or anything marked private. */
const open = (task: Task) => areaOf(task.file) === "projects" && !PERSONAL.test(task.file) && task.protected !== true && !task.tags.some((t) => t.toLowerCase() === "private");
/** The work a worker is on, or has reported. */
export const onAir = (task: Task, rules = STRICT): boolean => open(task) && !kept(task.file, task.tags, rules) && diary(task.file, rules) === undefined && (task.agent !== undefined || task.sessions.length > 0);
/** The checklist under a task's own Checklist heading, TEXT being the task with all beneath it: a child may be private, or another's. */
export function boxesOf(text: string): Box[] {
	const own = /^\*+(?= )/.exec(text)?.[0].length ?? 0;
	const list = new RegExp(`^\\*{${own + 1}} Checklist[ \\t]*\\n([\\s\\S]*?)(?=^\\*+ |$(?![\\s\\S]))`, "m").exec(text)?.[1] ?? "";
	return [...list.matchAll(/^- \[([ Xx-])\] (.+)$/gm)].map(([, mark, words]) => ({ done: /x/i.test(mark!), words: words! }));
}
export function jobOf(task: Task, names: ReadonlyMap<string, string>, boxes?: Box[]): Job {
	const clanker = task.agent !== undefined && names.has(task.agent) ? task.agent : undefined;
	const harness = /^(?:herdr:)?[\w-]+\/(\w+):/.exec(task.sessions.at(-1) ?? "")?.[1];
	return {
		key: task.key,
		state: task.state === "LOOK" && task.asked !== undefined ? "ASK" : (task.state ?? ""),
		// A date or a time in a title is for the eye.
		title: task.title.replace(/( (on|in|from|of|at|the morning))* (\d{4}-\d\d-\d\d|\d\d?:\d\d)\b/g, ""),
		...(clanker ? { clanker, who: names.get(clanker)! } : {}),
		...(task.headline?.at !== undefined ? { report: { text: task.headline.text, at: task.headline.at } } : {}),
		...(harness ? { harness } : {}),
		...(task.state === "WORK" && (task.tags.includes("live") || task.liveFrom !== undefined) ? { live: true as const } : {}),
		...(task.asked !== undefined ? { asked: task.asked } : {}),
		boxes: boxes ?? [],
		...(boxes === undefined ? { unread: true as const } : {}),
	};
}

const ticked = (job: Job) => job.boxes.filter((b) => b.done).length;
const card = (job: Job, kind: CardKind, key: string, at: number, facts: string[]): Card => ({
	key, kind, title: job.title, facts, at, task: job.key, state: job.state,
	...(job.clanker ? { clanker: job.clanker, who: job.who! } : {}),
	...(job.harness ? { harness: job.harness } : {}),
	...(job.boxes.length > 0 ? { done: ticked(job), steps: job.boxes.length } : {}),
});
function finish(job: Job, kind: "finish" | "recap", now: number): Card {
	const at = job.report?.at ?? now;
	return { ...card(job, kind, `report:${job.key}:${at}`, at, [`The clanker finished ${ago(at, now)}.`]), ...(job.report ? { report: job.report.text } : {}) };
}
/** When the question of JOB was put, where that is known. */
const askedAt = (job: Job) => { const at = Date.parse(job.asked ?? ""); return Number.isNaN(at) ? undefined : at; };
/** The card for a job that has moved, if that is news. AWAY: nobody looked for a while, so when it did is only known of a report. */
export function changed(old: Job | undefined, job: Job, now: number, away = false): Card | undefined {
	if (old?.state !== job.state) {
		if (job.state === "ASK") {
			// What it says of itself is the question only if it came with it.
			const asks = job.report && (askedAt(job) ?? now) - job.report.at < 10 * MINUTE ? { report: job.report.text } : {};
			return { ...card(job, "question", `ask:${job.key}:${job.asked ?? now}`, now, ["It has a question for you."]), ...asks };
		}
		if (job.state === "LOOK" || (job.state === "DONE" && old)) return away && now - (job.report?.at ?? now) > 10 * MINUTE ? { ...finish(job, "recap", now), weight: URGENCY.finish! } : finish(job, "finish", now);
		if (job.live) return card(job, "start", `start:${job.key}:${now}`, now, [away ? "Work on this started while the radio was paused." : old && !["AUTO", "TODO"].includes(old.state) ? "Work on this is under way again." : "Work on this has just started."]);
	} else if (job.live && !old.unread && ticked(job) > ticked(old)) {
		const before = new Set(old.boxes.filter((b) => b.done).map((b) => b.words));
		const fresh = job.boxes.filter((b) => b.done && !before.has(b.words)).at(-1);
		return card(job, "tick", `tick:${job.key}:${ticked(job)}`, now, [
			...(fresh ? [`${away ? "Ticked off while the radio was paused" : "Just ticked off"}: ${fresh.words}`] : []),
			`That makes ${count(ticked(job))} of ${count(job.boxes.length)} steps done.`,
		]);
	}
	return undefined;
}

// What a step was for, by what it ran. Only the name on the left ever leaves this file.
const KINDS: [string, RegExp][] = [
	["running tests", /npm (run )?test|node[^|;]* --test|pytest|unittest|gradlew?[^|;]*test|flake check|cargo test/i],
	["building", /nix build|gradlew?\b|cargo build|npm run build|\bmake\b/],
	["saving work to Git", /git (-C \S+ )?(commit|push)/],
	["working on pictures or sound", /ffmpeg|magick|comfy|screenshot|\.wav|\.mp4|\.png/i],
	["searching the web", /web ?search|web ?fetch/i],
	["writing", /apply_patch|cat > |sed -i|\btee\b|^(edit|write)\b/i],
];
/** What a session's newest turn has been doing, as facts. */
export function doing(steps: readonly Step[]): string[] {
	const kinds = steps.filter((s) => s.kind === "tool").map((s) => KINDS.find(([, p]) => p.test(s.text))?.[0] ?? "reading and checking");
	if (kinds.length < 3) return [];
	const most = [...new Set(kinds)].sort((a, b) => kinds.filter((k) => k === b).length - kinds.filter((k) => k === a).length)[0]!;
	return [`Lately it has mostly been ${most}.`, ...(kinds.at(-1) !== most ? [`The latest was ${kinds.at(-1)}.`] : [])];
}
/** For a listener who comes back after AWAY ms: how long that was, and what came of the work since. */
export function welcome(jobs: readonly Job[], away: number, now: number, coming?: string): Card {
	const since = now - away, done = jobs.filter((j) => (j.state === "LOOK" || j.state === "DONE") && (j.report?.at ?? 0) > since).sort((a, b) => b.report!.at - a.report!.at), asks = jobs.filter((j) => j.state === "ASK").length;
	return {
		key: "back", kind: "opening", title: "", at: now,
		facts: [`You are back after ${span(away)}, and the programme waited.`, `It is ${oclock(now)}.`, done.length > 0 ? `${cap(count(done.length, "job has", "jobs have"))} reported in since then.` : "No job has reported in since then.", ...(asks > 0 ? [`${cap(count(asks, "clanker has", "clankers have"))} a question for you.`] : []), ...(coming ? [coming] : [])],
		...(done.length > 0 ? { show: { look: "list" as const, rows: done.slice(0, 3).map((j) => ({ when: j.who ?? "Crew", what: j.title })), ...(done.length > 3 ? { more: done.length - 3 } : {}) } } : {}),
	};
}
/** What a clanker at work is up to. */
export function visit(job: Job, now: number): Card {
	const next = job.boxes.find((b) => !b.done);
	return card(job, "visit", `visit:${job.key}`, now, job.boxes.length === 0 ? [] : [
		`${ticked(job) === 0 ? "None" : cap(count(ticked(job)))} of ${count(job.boxes.length)} steps are done.`,
		...(next ? [`${ticked(job) === 0 ? "The first" : "The step after that"}: ${next.words}`] : []),
	]);
}

const STANDS: Record<string, string> = { WORK: "It is being worked on right now.", ASK: "It is waiting for your answer to a question.", DONE: "It is finished and closed.", AUTO: "It is queued, and has not started.", HOLD: "It is on hold." };
/**
 * What there is to tell of JOB beyond a story of it, as things stand NOW: how it stands, what DOES says of its session, and
 * the lines of its checklist, a few at a time. TOLD holds those that were told, and takes these. Empty when there is no more.
 */
export function deeper(job: Job, told: Set<string>, does: string[], now: number): Pick<Card, "facts" | "did" | "ahead"> {
	const fresh = job.boxes.filter((b) => !told.has(b.words)), did = fresh.filter((b) => b.done).slice(-4), ahead = fresh.filter((b) => !b.done).slice(0, 3);
	if (did.length + ahead.length === 0 && (does.length === 0 || told.size > 0)) return { facts: [] };
	for (const b of [...did, ...ahead]) told.add(b.words);
	told.add("");
	return {
		facts: [
			job.state === "LOOK" ? `The clanker finished ${ago(job.report?.at ?? now, now)}, and it is yours to look at.` : (job.state === "WORK" && !job.live ? "It is under way, and no clanker is on it just now." : job.state === "AUTO" && ticked(job) > 0 ? "It is queued to be taken up again." : STANDS[job.state] ?? "Nobody is on it right now."),
			...(job.boxes.length > 0 ? [`${cap(count(ticked(job)))} of ${count(job.boxes.length)} steps are done.`] : []),
			...does,
		],
		did: did.map((b) => b.words), ahead: ahead.map((b) => b.words),
	};
}

export type Around = { agenda: Agenda; agents: Agents; jobs: readonly Job[]; sky?: Sky; ahead?: Ahead; now: number };
const WEATHER: Record<string, string> = { "clear-night": "a clear night", cloudy: "cloudy", fog: "foggy", hail: "hailing", lightning: "stormy", "lightning-rainy": "stormy", partlycloudy: "partly cloudy", pouring: "pouring", rainy: "raining", snowy: "snowing", "snowy-rainy": "sleeting", sunny: "sunny", windy: "windy", "windy-variant": "windy" };
/** For the joke slot: told as they stand without a model, and what she makes something of with one. */
export const JOKES = [
	"I asked the 3D printer how its day was, and it's been going round and round about it ever since.",
	"The label maker has labelled itself. It says label maker. That's the most self-aware thing in here.",
	"There are two kinds of tape measure. The one you own, and the one you can find.",
	"The spirit level and I had a chat. Very balanced. A bit of a bubble, though.",
	"Somebody left the glue gun on. Nobody's owned up, but they're all sticking together.",
	"The robot vacuum has asked for a transfer. It says the work sucks.",
	"Today's workshop horoscope: a small screw will leave your life, and it will be the important one.",
	"This programme is brought to you by the wrong size of hex key. The wrong size of hex key: there's one in every drawer.",
	"I told the toaster something in confidence. It popped up in the next conversation.",
	"The clock on the wall's been dismissed for taking its time.",
	"And now sport. The extension lead finished second. It was a tie.",
	"A reminder that the coffee machine is not a colleague, however much more it gets done.",
];
const degrees = (n: number) => { const d = Math.round(n); return `${d < 0 ? "minus " : ""}${count(Math.abs(d)).replace(/^no$/, "zero")}`; };
/** The next days there is a forecast for: today until the evening, and tomorrow. */
function coming(ahead: Ahead | undefined, now: number, most = 2) {
	const day = (n: number) => { const d = new Date(now); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return d; }, key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
	return Array.from({ length: most }, (_, n) => ({ name: n === 0 ? "Today" : n === 1 ? "Tomorrow" : `On ${day(n).toLocaleDateString("en-CA", { weekday: "long" })}`, f: ahead?.days.find((f) => f.date === key(day(n))), n }))
		.flatMap(({ name, f, n }) => (f && (n > 0 || new Date(now).getHours() < 18) ? [{ name, f }] : []));
}
/** The machines that say how long they have been up, the longest first. */
const running = (agents: Agents) => (agents.fleet?.hosts ?? []).filter((h) => h.uptime !== undefined).sort((a, b) => b.uptime! - a.uptime!);
const lasting = (seconds: number) => (seconds < 2 * 3600 ? count(Math.max(1, Math.round(seconds / 60)), "minute") : seconds < 48 * 3600 ? count(Math.round(seconds / 3600), "hour") : count(Math.round(seconds / 86_400), "day"));
/** NAMES as they are said, the first MOST of them. */
export const named = (names: readonly string[], most: number) => { const few = names.slice(0, most), rest = names.length - few.length, all = [...few, ...(rest > 0 ? [count(rest, "more")] : [])].map((n) => n.replace(/ mores$/, " more")); return all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`; };
/** What is wrong with a service, in the fixed words of the board. */
export const ailing = (s: { name: string; status: string; detail: string }) => `${s.name} is ${s.status === "down" ? "down" : "not quite right"}: ${s.detail.replace(/\s*·\s*/g, ", ")}.`;
// A look round the workshop, for a lull. Each is one fixed thing to read, made only when its turn comes.
// MORE is what it tells to a listener who asks.
const LOOKS: Record<string, { about: string; /** How often it may come round. */ every?: number; look(a: Around): string[]; show?(a: Around): Show | undefined; more?(a: Around): string[] }> = {
	capacity: {
		about: "how busy the machines are",
		look({ agents }) {
			const hosts = agents.hosts.filter((h) => h.ok && h.load?.cpu !== undefined);
			const busy = hosts.sort((a, b) => b.load!.cpu! - a.load!.cpu!)[0];
			if (!busy) return [];
			const { cpu = 0, mem, memTotal } = busy.load!, total = Math.round(memTotal);
			return [
				`The busiest machine is ${busy.host}, and it is ${cpu > 85 ? "flat out" : cpu > 40 ? "working up a sweat" : "barely breathing hard"}.`,
				...(total > 0 ? [`It has ${count(Math.round(memTotal - mem), "gig")} of memory free, out of ${count(total)}.`] : []),
			];
		},
		show({ agents }) {
			const busy = agents.hosts.filter((h) => h.ok && h.load?.cpu !== undefined).sort((a, b) => b.load!.cpu! - a.load!.cpu!)[0];
			return busy && { look: "gauge", value: Math.round(busy.load!.cpu!), what: cap(busy.host), under: "busiest machine" };
		},
		more: ({ agents }) => agents.hosts.filter((h) => h.ok && h.load?.cpu !== undefined).sort((a, b) => b.load!.cpu! - a.load!.cpu!).slice(0, 4).map((h) => `${cap(h.host)} is at ${count(Math.round(h.load!.cpu!))} percent.`),
	},
	bit: {
		about: "the joke slot",
		every: 25 * MINUTE,
		// By the clock, so the same one stands while its turn is written, and all of them come before one comes again.
		look: ({ now }) => [JOKES[Math.floor(now / (25 * MINUTE)) % JOKES.length]!],
	},
	weather: {
		about: "the weather outside",
		look({ sky }) {
			const says = sky?.condition === undefined ? undefined : WEATHER[sky.condition], degrees = sky?.temperature === undefined ? undefined : Math.round(sky.temperature);
			if (says === undefined && degrees === undefined) return [];
			return [`Outside it is ${[...(says ? [says] : []), ...(degrees === undefined ? [] : [`${degrees < 0 ? "minus " : ""}${count(Math.abs(degrees), "degree").replace(/^no /, "zero ")}`])].join(" and ")}.`];
		},
		show: ({ sky }) => (sky?.condition === undefined && sky?.temperature === undefined ? undefined : { look: "sky", ...(sky.condition !== undefined ? { sky: sky.condition } : {}), ...(sky.temperature !== undefined ? { degrees: Math.round(sky.temperature) } : {}) }),
	},
	forecast: {
		about: "what the weather will do",
		every: 4 * HOUR,
		look: ({ ahead, now }) => coming(ahead, now).flatMap(({ name, f }) => [`${name}: ${[...(WEATHER[f.condition] ? [WEATHER[f.condition]!] : []), ...(f.high === undefined ? [] : [`a high of ${degrees(f.high)}`]), ...(f.low === undefined ? [] : [`a low of ${degrees(f.low)}`])].join(", ")}.`, ...(f.precipitation ? [`${name} there is a ${count(Math.round(f.precipitation))} percent chance of rain or snow.`] : [])])
			.concat(ahead?.sun === undefined ? [] : [ahead.sun.up ? `The sun goes down at ${clock(ahead.sun.setting)}.` : `The sun comes up at ${clock(ahead.sun.rising)}.`]),
		show({ ahead, now }) { const days = coming(ahead, now); return days.length === 0 ? undefined : { look: "list", rows: days.map(({ name, f }) => ({ when: name, what: [WEATHER[f.condition], f.high === undefined ? undefined : `high ${Math.round(f.high)}°`, f.low === undefined ? undefined : `low ${Math.round(f.low)}°`].filter(Boolean).join(", ") })) }; },
		more: ({ ahead, now }) => coming(ahead, now, 5).slice(1).map(({ name, f }) => `${name}: ${[WEATHER[f.condition], f.high === undefined ? undefined : `a high of ${degrees(f.high)}`, f.low === undefined ? undefined : `a low of ${degrees(f.low)}`].filter(Boolean).join(", ")}.`),
	},
	machines: {
		about: "how long the machines have been running",
		every: 4 * HOUR,
		look({ agents }) {
			const up = running(agents), old = up[0], young = up.at(-1), off = (agents.fleet?.hosts ?? []).filter((h) => h.online === false).map((h) => cap(h.host));
			return [
				...(old ? [`${cap(old.host)} has been running the longest without a restart, ${lasting(old.uptime!)}.`] : []),
				...(young && young !== old ? [`${cap(young.host)} was started last, ${lasting(young.uptime!)} ago.`] : []),
				...(off.length > 0 ? [`Not to be reached just now: ${named(off, 4)}.`] : []),
			];
		},
		show({ agents }) { const up = running(agents); return up.length === 0 ? undefined : { look: "list", rows: up.slice(0, 4).map((h) => ({ when: cap(h.host), what: `up ${lasting(h.uptime!)}` })), ...(up.length > 4 ? { more: up.length - 4 } : {}) }; },
		more: ({ agents, now }) => [...running(agents).slice(1, 4).map((h) => `${cap(h.host)} has been up ${lasting(h.uptime!)}.`), ...(agents.fleet?.hosts ?? []).filter((h) => h.online === false && h.seenAt).slice(0, 3).map((h) => `${cap(h.host)} was last seen ${ago(h.seenAt!, now)}.`)],
	},
	services: {
		about: "whether everything that runs in the background is well",
		every: 3 * HOUR,
		look({ agents, now }) {
			const all = (agents.services ?? []).filter((s) => s.until > now && s.status !== "unknown"), ill = all.filter((s) => s.status === "down" || s.status === "degraded");
			return all.length === 0 ? [] : ill.length === 0 ? [`All ${count(all.length)} services are well.`, `That is ${named(all.map((s) => s.name), 4)}.`] : [`${cap(count(all.length - ill.length))} of ${count(all.length)} services are well.`, ...ill.slice(0, 3).map(ailing)];
		},
		show({ agents, now }) { const all = (agents.services ?? []).filter((s) => s.until > now && s.status !== "unknown"), well = all.filter((s) => s.status === "healthy" || s.status === "idle").length; return all.length === 0 ? undefined : { look: "count", count: well, what: `of ${all.length} services well` }; },
		more: ({ agents, now }) => (agents.services ?? []).filter((s) => s.until > now && s.status !== "unknown").slice(0, 8).map((s) => (s.status === "healthy" || s.status === "idle" ? `${s.name} is ${s.status === "idle" ? "resting until it is needed" : "well"}.` : ailing(s))),
	},
	queue: {
		about: "what is waiting to start",
		look({ jobs }) {
			const waiting = jobs.filter((j) => j.state === "AUTO");
			return waiting.length === 0 ? ["Nothing is queued up behind the jobs that are running."] : [`${cap(count(waiting.length, "job is", "jobs are"))} queued.`, `First in line: ${waiting[0]!.title}.`];
		},
		show({ jobs }) { const waiting = jobs.filter((j) => j.state === "AUTO"); return waiting.length === 0 ? { look: "count", count: 0, what: "jobs waiting" } : { look: "list", rows: waiting.slice(0, 3).map((j, n) => ({ when: String(n + 1), what: j.title })), ...(waiting.length > 3 ? { more: waiting.length - 3 } : {}) }; },
		more: ({ jobs }) => jobs.filter((j) => j.state === "AUTO").slice(1, 5).map((j) => `Also waiting: ${j.title}${j.who ? `, for ${j.who}` : ""}.`),
	},
	tally: {
		about: "the time, and how many jobs reported in today",
		look({ jobs, now }) {
			const midnight = new Date(now).setHours(0, 0, 0, 0);
			return [`${cap(count(jobs.filter((j) => (j.report?.at ?? 0) >= midnight).length, "job has", "jobs have"))} reported in since midnight.`, `It is ${oclock(now)}.`];
		},
		show({ jobs, now }) { const today = jobs.filter((j) => (j.report?.at ?? 0) >= new Date(now).setHours(0, 0, 0, 0)).length; return { look: "count", count: today, what: today === 1 ? "report today" : "reports today" }; },
		more: ({ jobs, now }) => jobs.filter((j) => (j.report?.at ?? 0) >= new Date(now).setHours(0, 0, 0, 0)).sort((a, b) => b.report!.at - a.report!.at).slice(0, 4).map((j) => `${j.who ?? "One of the crew"} reported ${ago(j.report!.at, now)}, on the job to ${low(j.title)}.`),
	},
};
/** What there is to tell beyond a story that was about no one job: a look around by its KEY, or the opening's work under way. */
export const further = (key: string, around: Around): string[] => key === "opening"
	? around.jobs.filter((j) => j.live).slice(0, 5).map((j) => `${j.who ?? "One of the crew"} is on a job to ${low(j.title)}${j.boxes.length > 0 ? `, with ${count(ticked(j))} of ${count(j.boxes.length)} steps done` : ""}.`)
	: (LOOKS[key]?.more?.(around) ?? []);

/** How a story is announced: what the picture says, and the sting under it (desktop/radio.mjs BUMPS). */
export type Bump = { name: string; sting: string };
const PARTS: Partial<Record<CardKind, Bump>> = {
	question: { name: "Breaking news", sting: "breaking" }, finish: { name: "Just in", sting: "justin" }, start: { name: "New on the bench", sting: "bench" }, tick: { name: "Progress report", sting: "bench" },
	visit: { name: "Live from the bench", sting: "bench" }, recap: { name: "In case you missed it", sting: "recap" },
};
const SLOTS: Record<string, Bump> = {
	weather: { name: "Weather", sting: "weather" }, forecast: { name: "The forecast", sting: "weather" }, machines: { name: "The engine room", sting: "traffic" }, services: { name: "System check", sting: "traffic" }, capacity: { name: "Traffic report", sting: "traffic" }, queue: { name: "Departures", sting: "traffic" }, tally: { name: "The big number", sting: "traffic" }, bit: { name: "The zoo", sting: "zoo" },
	"life:soon": { name: "Coming up", sting: "coming" }, "life:booked": { name: "Today", sting: "coming" }, "life:today": { name: "Your day", sting: "coming" }, "life:tomorrow": { name: "Tomorrow", sting: "coming" }, "life:week": { name: "The week ahead", sting: "coming" },
	"life:work": { name: "On your own bench", sting: "coming" }, "life:duty": { name: "Your to-do", sting: "coming" }, "life:late": { name: "Past due", sting: "gauge" }, "life:msg": { name: "The mailbag", sting: "mail" }, "life:chat": { name: "The group chat", sting: "mail" }, "life:mail": { name: "The inbox", sting: "mail" }, "life:again": { name: "Don't forget", sting: "mail" }, "life:then": { name: "Throwback", sting: "recap" }, "life:down": { name: "Out of order", sting: "breaking" }, "life:quota": { name: "Fuel gauge", sting: "gauge" },
};
export function bumpOf(card: Card, now: number): Bump | undefined {
	if (card.key === "back") return { name: "While you were away", sting: "recap" };
	if (card.kind === "opening") { const hour = new Date(now).getHours(); return { name: hour < 5 ? "The night shift" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening", sting: "open" }; }
	return card.kind === "aside" ? SLOTS[card.key.split(":").slice(0, 2).join(":")] : PARTS[card.kind];
}
/** The headlines of the work: questions first, then what is on the go, and what came in within the hour. */
export function crawl(jobs: readonly Job[], now: number): Headline[] {
	const who = (j: Job) => j.who ?? "One of the crew", of = (state: string) => jobs.filter((j) => j.state === state);
	return [
		...of("ASK").slice(0, 2).map((j) => ({ tag: "Question", text: `${who(j)}: ${j.title}` })),
		...of("WORK").filter((j) => j.live).slice(0, 5).map((j) => ({ tag: who(j), text: j.title, ...(j.boxes.length > 1 ? { done: `${ticked(j)} of ${j.boxes.length} done` } : {}) })),
		...of("LOOK").filter((j) => now - (j.report?.at ?? 0) < 60 * MINUTE).slice(0, 2).map((j) => ({ tag: "Just in", text: `${who(j)}: ${j.title}` })),
	];
}
/** The conversation a message's story is of. */
const threadOf = (key: string) => (/^life:(msg|chat|mail):/.test(key) ? key.split(":").slice(0, 3).join(":") : undefined);
/** What is on the boards, what is news, and what has been told already: TOLD, by card, when. */
export class Desk {
	jobs?: Map<string, Job>;
	readonly news = new Map<string, Card>();
	readonly told: Map<string, number>;
	#quiet = 0;
	#life: readonly Card[] = [];
	/** Whether the programme has had its opening, as one that goes on after a break. */
	#opened: boolean;
	/** JOBS as they were last seen, for one that goes on after a break to find what moved. */
	constructor(told: Iterable<[string, number]> = [], opened = false, jobs?: Map<string, Job>) { this.told = new Map(told); this.#opened = opened; if (opened && jobs) this.jobs = jobs; }

	/** JOBS as they are, and the human stories there are: LIFE, with what is NEXT for the listener. AWAY: the first look after a long pause. */
	scan(jobs: readonly Job[], now: number, life: readonly Card[] = [], coming?: string, away = false): void {
		const next = new Map(jobs.map((j) => [j.key, j]));
		// What was new before it is not now; how those jobs stand is told when they are visited.
		if (away) for (const [key, news] of this.news) if (news.kind !== "question") this.news.delete(key);
		if (this.jobs === undefined) {
			const busy = jobs.filter((j) => j.live);
			if (!this.#opened) this.news.set("opening", {
				key: "opening", kind: "opening", title: "", at: now,
				facts: [`It is ${oclock(now)}.`, cap(`${count(busy.length, "job")} on the go.`), ...busy.slice(0, 2).map((j) => `${j.who ?? "One of the crew"} is on a job to ${low(j.title)}.`), ...(coming ? [coming] : [])],
				...(busy.length > 0 ? { show: { look: "list" as const, rows: busy.slice(0, 3).map((j) => ({ when: j.who ?? "Crew", what: j.title })), ...(busy.length > 3 ? { more: busy.length - 3 } : {}) } } : {}),
			});
			// One put while nobody looked is as open as any.
			for (const job of jobs) if (job.state === "ASK" && now - (askedAt(job) ?? 0) < 2 * DAY) { const ask = changed(undefined, job, now)!; if (!this.told.has(ask.key)) this.news.set(job.key, ask); }
		} else {
			for (const key of this.jobs.keys()) if (!next.has(key)) this.news.delete(key);
			for (const job of jobs) {
				const old = this.jobs.get(job.key);
				if (old?.state !== job.state) this.news.delete(job.key);
				const news = changed(old, job, now, away);
				// A clanker that is spoken with starts on it again at every turn.
				if (news?.kind === "start" && !this.#fresh(`visit:${job.key}`, now, 30 * MINUTE)) continue;
				if (news && !this.told.has(news.key)) this.news.set(job.key, news);
			}
		}
		this.jobs = next;
		// A human story is news while it holds: the minutes run on, and a message gets its answer.
		for (const key of this.news.keys()) if (key.startsWith("life:")) this.news.delete(key);
		for (const c of life) if (c.weight !== undefined && this.#due(c, now)) this.news.set(c.key, c);
		this.#life = life.filter((c) => c.weight === undefined);
	}
	/** The most pressing news, taken off the pile: a question, or anything but. */
	take(question = false): Card | undefined {
		const [key, news] = [...this.news].filter(([, c]) => (c.kind === "question") === question).sort(([, a], [, b]) => urgency(b) - urgency(a) || b.at - a.at)[0] ?? [];
		if (key === undefined) return undefined;
		this.news.delete(key);
		this.#quiet = 0;
		return news;
	}
	/** What was told, had CARDS not been. */
	without(cards: Iterable<Card>): [string, number][] { const as = new Desk(this.told); for (const card of cards) as.untell(card.key); return [...as.told]; }
	#fresh(key: string, now: number, ms: number) { return now - (this.told.get(key) ?? 0) > ms; }
	#due(card: Card, now: number) {
		const thread = threadOf(card.key);
		// One who writes line after line is not told of at each.
		if (thread && !this.#fresh(thread, now, card.key.endsWith(":late") ? DAY / 2 : 60 * MINUTE)) return false;
		return card.every === undefined ? !this.told.has(card.key) : this.#fresh(card.key, now, card.every);
	}
	/** What to talk about while nothing is happening, best first: a visit, sooner to a job that has got further since, two stories, one of the listener's own life, a look around, and again. */
	deck(now: number): Card[] {
		const jobs = [...(this.jobs?.values() ?? [])], seen = new Set<string>();
		const visits = jobs.filter((j) => j.live && this.#fresh(`visit:${j.key}`, now, 8 * MINUTE) && this.#fresh(`visit:${j.key}:${ticked(j)}`, now, 40 * MINUTE)).map((j) => visit(j, now));
		const recaps = jobs.filter((j) => ["LOOK", "ASK", "DONE"].includes(j.state) && j.report && now - j.report.at < 2 * DAY).map((j) => finish(j, "recap", now))
			.sort((a, b) => b.at - a.at).filter((c) => !this.told.has(c.key) && (approval(c.report!) || !seen.has(c.report!) && seen.add(c.report!)));
		const asides = Object.entries(LOOKS).filter(([key, { every }]) => this.#fresh(key, now, every ?? 45 * MINUTE)).map(([key, { about }]): Card => ({ key, kind: "aside", title: about, facts: [], at: now }));
		const life = this.#life.filter((c) => this.#due(c, now));
		const out: Card[] = [];
		while (visits.length + recaps.length + life.length + asides.length > 0) out.push(...visits.splice(0, 1), ...recaps.splice(0, 2), ...life.splice(0, 1), ...asides.splice(0, 1));
		return out;
	}
	look(aside: Card, around: Around): Card {
		if (aside.kind !== "aside" || aside.own) return aside;
		const look = LOOKS[aside.key], show = look?.show?.(around);
		return { ...aside, title: "", facts: look?.look(around) ?? [], ...(show ? { show } : {}) };
	}
	tell(told: Card, now: number): void {
		this.told.set(told.key, now);
		const thread = threadOf(told.key);
		if (thread) this.told.set(thread, now);
		// It has just named them.
		if (told.kind === "opening") for (const job of [...(this.jobs?.values() ?? [])].filter((j) => j.live).slice(0, 2)) this.told.set(`visit:${job.key}`, now - 5 * MINUTE);
		if (told.kind === "start" || told.kind === "tick") this.told.set(`visit:${told.task}`, now);
		if (["visit", "start", "tick"].includes(told.kind)) this.told.set(`visit:${told.task}:${told.done ?? 0}`, now);
		if (urgency(told) === 0) this.#quiet++;
		// Reports older than the two days they can be told in need no remembering.
		for (const [key, at] of this.told) if (now - at > 4 * DAY) this.told.delete(key);
	}
	/** The listener asked about TASK and has just had it at length. */
	dwelt(task: string, now: number): void { this.told.set(`visit:${task}`, now); }
	untell(key: string): void { for (const k of [...this.told.keys()]) if (k === key || k === threadOf(key) || key.startsWith("visit:") && k.startsWith(`${key}:`)) this.told.delete(k); }
	/** CARD was let go before it was heard. A question is news again until it is answered; the rest comes round by itself. */
	again(card: Card): void { if (card.kind === "question" && card.task !== undefined && this.jobs?.get(card.task)?.state === "ASK") this.news.set(card.task, card); }
	/** How long to rest after a story, in ms: brisk after news, a breath longer as a lull goes on. More than this sounds like dead air (Jon, 2026-12-29). */
	gap(): number { return [1200, 1600, 2000, 2500, 3000][Math.min(this.#quiet, 4)]!; }
}
