// RADIO.org (Jon, 2026-12-29): how the user wants Workshop Radio, in their own words, beside SOUL.org. What it says of
// taste goes to June's writer as it stands. What it keeps off the air is held to here and in the code that reads it, not
// left to a model; without the file, or without that section, everything below is kept off. Secrets always are.
import { readFileSync, statSync } from "node:fs";

export type Rules = {
	/** How it should sound and what to dwell on, for the writer. */
	taste: string;
	/** Kept out of messages, reports and what June says of them. */
	money: boolean;
	health: boolean;
	/** Org files and folders, and tags, nothing is told from. */
	files: readonly string[];
	tags: readonly string[];
	/** Words never said, and what only a reader can judge. */
	words: readonly string[];
	also: readonly string[];
	/** Diaries with other people's names in them, by file, and what to call a day that has any. */
	bookings: ReadonlyMap<string, string>;
};
export const STRICT: Rules = { taste: "", money: true, health: true, files: ["finance", "health", "journal"], tags: ["private"], words: [], also: [], bookings: new Map() };

/** A path as it is compared: from the Org folder down, in small letters, with no slash at its end. */
const pathOf = (path: string) => path.trim().replace(/^file:/, "").replace(/::.*$/, "").replace(/^(~|\/home\/[^/]+|\$HOME)\/org(\/|$)/, "").replace(/^\.?\/+|\/+$/g, "").toLowerCase();
/** Whether FILE is PATH, or in it: a file, with or without its ending, or a folder of that name anywhere. */
const within = (file: string, path: string) => { const all = `/${file.toLowerCase()}`; return path !== "" && (all.endsWith(`/${path}`) || all.endsWith(`/${path}.org`) || all.includes(`/${path}/`)); };
/** What LINE names, however it is marked, and the words that are left. */
function named(line: string): { paths: string[]; tags: string[]; words: string[]; rest: string } {
	const paths: string[] = [], tags: string[] = [], words: string[] = [];
	const token = (body: string) => {
		const marks = [...body.matchAll(/(?<![\w:]):([\w@#%]+(?::[\w@#%]+)*):(?![\w:])/g)].flatMap((m) => m[1]!.split(":"));
		if (marks.length > 0) { tags.push(...marks.map((t) => t.toLowerCase())); return ""; }
		// A single word in code marks may be a folder's name or one never to be said.
		if (/\/|\.org\b/.test(body) || !/\s/.test(body.trim())) paths.push(pathOf(body));
		if (!/\/|\.org\b/.test(body)) words.push(body.trim());
		return "";
	};
	const rest = line.replace(/\[\[([^\]\n]+)\](?:\[[^\]\n]*\])?\]/g, (_, to: string) => token(to))
		.replace(/(?<![\w=~])([=~])(\S(?:.*?\S)?)\1(?![\w=~])/g, (_, __, body: string) => token(body))
		.replace(/["“]([^"”]{2,}?)["”]|(?<![\p{L}\p{N}])['‘]([^'’]{2,}?)['’](?![\p{L}\p{N}])/gu, (_, a?: string, b?: string) => { words.push((a ?? b)!); return ""; })
		.replace(/(?<!\S):[\w@#%]+(?::[\w@#%]+)*:(?=$|[\s,.;])/g, token)
		.replace(/(?<!\S)(?:[~.]?\/)?[\w.-]+\/[\w./-]*|(?<!\S)[\w-]+\.org\b/g, (path) => { paths.push(pathOf(path.replace(/[.,]+$/, ""))); return /\w\/\w/.test(path) ? path : ""; });
	return { paths: paths.filter((p) => p !== ""), tags, words, rest: rest.replace(/[*_+]/g, " ").replace(/\s+/g, " ").trim() };
}
const HEAD = /^(\*+)\s+(?:[A-Z]{2,}\s+)?(?:\[#\w+\]\s+)?(.*)$/, BULLET = /^\s*(?:[-+]|\*+|\d+[.)])\s+(?:\[[ Xx-]\]\s*)?/;

export function rulesOf(text: string): Rules {
	const parts: Record<"taste" | "off" | "booked", string[]> = { taste: [], off: [], booked: [] };
	let part: keyof typeof parts = "taste", level = 0;
	for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
		if (/^\s*#\+/.test(line)) continue;
		const head = HEAD.exec(line), deep = head?.[1]!.length ?? 0;
		if (head && (part === "taste" || deep <= level)) {
			part = /^off the air\b/i.test(head[2]!) ? "off" : /^bookings\b/i.test(head[2]!) ? "booked" : "taste"; level = deep;
			if (part !== "taste") continue;
		}
		if (line.trim() !== "" || part === "taste") parts[part].push(line);
	}
	const taste = parts.taste.join("\n").trim().slice(0, 4000);
	const bookings = new Map(parts.booked.flatMap((l) => { const [where = "", name = ""] = l.split(/\s::\s+/); return named(where).paths.map((p): [string, string] => [p, name.replace(/[.\s]+$/, "")]); }));
	const found = parts.off.map((line) => ({ item: BULLET.test(line), head: /^\*+ /.test(line), ...named(line.replace(BULLET, "")) })), all = found.map((f) => f.rest).join("\n");
	const rules = { files: found.flatMap((f) => f.paths), tags: [...new Set(["private", ...found.flatMap((f) => f.tags)])], words: found.flatMap((f) => f.words), also: [] as string[] };
	for (const { item, head, rest } of found) {
		if (!item || head || /^(health|money)\b/i.test(rest)) continue;
		// What is named in a word or three can be looked for as well as judged.
		const name = rest.replace(/^(?:(?:anything|everything|nothing|about|from|on|of|in|to|the|my|our|any|all|and|or|also|see)\b|[^\p{L}\p{N}]+)+/iu, "").replace(/[^\p{L}\p{N}]+$/u, "");
		if (!/\p{L}{2}/u.test(name)) continue;
		rules.also.push(rest.slice(0, 300));
		if (name.length > 2 && name.split(" ").length <= 3) rules.words.push(name);
	}
	// Emptied by accident is likelier than on purpose, and that would put everything on the air.
	if (!found.some((f) => f.item)) return { ...STRICT, ...rules, files: [...STRICT.files, ...rules.files], taste, bookings };
	// Named anywhere in the section, in whatever words, they are kept off: only taking them out lets them on.
	return { taste, bookings, money: /\b(money|financ\w*|bank\w*|income|salary|budget\w*)\b/i.test(all), health: /\b(health|medical|medicine|illness\w*)\b/i.test(all), ...rules };
}
/** FILE's rules as they are now, read again only when it changed. One that cannot be read holds to what it last said. */
export function rulesFrom(file: () => string | undefined): () => Rules {
	let held = STRICT, stamp = "";
	return () => {
		const path = file();
		if (path === undefined) return STRICT;
		try {
			const s = statSync(path), now = `${path} ${s.size} ${s.mtimeMs}`;
			if (now !== stamp) { held = rulesOf(readFileSync(path, "utf8")); stamp = now; }
		} catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") { held = STRICT; stamp = ""; } }
		return held;
	};
}

const MONEY_FILE = /(^|[/_-])(finances?|money|tax(es)?|bank(ing)?|budget|mortgage|insurance)(?=[/_.-])/i, HEALTH_FILE = /(^|[/_-])(health|medical|doctors?)(?=[/_.-])/i;
/** Whether nothing is told from FILE, or of what is tagged TAGS. */
export const kept = (file: string, tags: readonly string[], r: Rules) => (r.money && MONEY_FILE.test(file)) || (r.health && HEALTH_FILE.test(file))
	|| r.files.some((f) => within(file, f)) || tags.some((t) => r.tags.includes(t.toLowerCase()));

// What turns up in any project's titles and reports, and what people write of to each other, which is wider.
const HEALTH = /\b(blood pressure|heart rate|sleep score|body weight|calories?|medications?|prescriptions?|diagnos(is|ed)|therap(y|ist)|pregnan\w+)\b|\b(my|your|their|his|her) weight\b|\bweigh(s|ed)? (in|about|\d)|\d ?(kg|kilos?|lbs?|pounds)\b/i;
const MONEY = /\b(divorce|salary|payslips?|paycheques?|paychecks?|mortgage|overdrawn|overdraft|chequing|savings account|credit card|net worth|tax (returns?|slips?|owing)|bank (balance|account|statement)s?)\b|\d ?(dollars|bucks)\b|[$€£] ?\d/i;
const HEALTH_SAID = /\b(cancer|tumou?rs?|biops\w+|surg(ery|eries|ical|eon)|hospital\w*|doctors?|psychiatr\w+|psycholog\w+|counsell\w+|dos(e|es|age)|medic(al|ine|ines|ation)|pills?|tablets?|symptoms?|sick|ill|illness|fever|flu|covid|infect\w+|ambulance|blood|mri|x-?rays?|ultrasound|miscarr\w+|anxiety|depress\w+|rehab|diabet\w+|vaccin\w+|injur\w+|test results?|chemo\w*|funeral|died)\b/i;
const MONEY_SAID = /\b(cheques?|e-?transfers?|ow(e|es|ed|ing)|loans?|debts?|rent|invoic\w+|refund\w*|payments?|pay|pays|paying|paid|bills|billed|billing|dollars?|cash|bank\w*|credit|deposit\w*|wages?|mortgag\w+|salar\w+|bonus|tax|taxes|lawyers?|custody|afford)\b/i;
/** Whether TEXT touches on what R keeps off the air; WIDE for what is written to the listener. */
export const touches = (text: string, r: Rules, wide = false) => (r.health && (HEALTH.test(text) || (wide && HEALTH_SAID.test(text)))) || (r.money && (MONEY.test(text) || (wide && MONEY_SAID.test(text)))) || banned(text, r);
const plain = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Whether TEXT has a word or name that is never said, however it is spaced, joined or marked. A short one has to stand alone. */
export function banned(text: string, r: Rules): boolean {
	const tight = plain(text).replace(/ /g, ""), loose = ` ${plain(text)} ${plain(text.replace(/(?<=\p{Ll})(?=\p{Lu})/gu, " "))} `;
	return r.words.some((w) => { const word = plain(w), one = word.replace(/ /g, ""); return one !== "" && (one.length >= 5 ? tight.includes(one) : loose.includes(` ${word} `) || loose.includes(` ${word}s `)); });
}
/** What a day with entries from FILE is called where it is a diary with other people's names in it, "" for one without a name. */
export const diary = (file: string, r: Rules): string | undefined => [...r.bookings].find(([path]) => within(file, path))?.[1];
