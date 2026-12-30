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
export const STRICT: Rules = { taste: "", money: true, health: true, files: ["finance/", "health/", "journal/"], tags: ["private"], words: [], also: [], bookings: new Map() };

const items = (body: string) => body.split("\n").flatMap((l) => /^\s*[-+] +(.+)$/.exec(l)?.[1]?.trim() ?? []);
/** A path such as finance/ or feeds/salon.org, without its Org markup. */
const pathOf = (item: string) => /^[=~]?([\w.-]+\/(?:[\w./-]*[\w/])?|[\w-]+\.org)[=~]?(?=$|[\s,.;:])/.exec(item)?.[1];

export function rulesOf(text: string): Rules {
	const parts = text.replace(/^#\+.*$/gm, "").split(/^(?=\* )/m), off = parts.find((p) => /^\* off the air\b/i.test(p)), booked = parts.find((p) => /^\* bookings\b/i.test(p));
	const taste = parts.filter((p) => p !== off && p !== booked).join("").trim().slice(0, 4000), said = items(off ?? "");
	const bookings = new Map(items(booked ?? "").flatMap((i): [string, string][] => { const path = pathOf(i), name = /\s::\s+(.+)$/.exec(i)?.[1]?.replace(/[.\s]+$/, ""); return path && name ? [[path, name]] : []; }));
	// Emptied by accident is likelier than on purpose, and that would put everything on the air.
	if (said.length === 0) return { ...STRICT, taste, bookings };
	const rules = { money: false, health: false, files: [] as string[], tags: ["private"], words: [] as string[], also: [] as string[] };
	for (const i of said) {
		const path = pathOf(i), tag = /^[=~]?:([\w@]+):[=~]?/.exec(i)?.[1], quoted = [...i.matchAll(/["“]([^"”]{2,})["”]/g)].map((m) => m[1]!);
		if (path) rules.files.push(path);
		else if (tag) rules.tags.push(tag.toLowerCase());
		else if (quoted.length > 0) rules.words.push(...quoted);
		else if (/^(health|money)\b/i.test(i)) { rules.health ||= /\bhealth\b/i.test(i); rules.money ||= /\bmoney\b/i.test(i); }
		else rules.also.push(i.slice(0, 300));
	}
	return { taste, bookings, ...rules };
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
	|| r.files.some((f) => (f.endsWith("/") ? file.startsWith(f) || file.includes(`/${f}`) : file === f || file.endsWith(`/${f}`))) || tags.some((t) => r.tags.includes(t.toLowerCase()));

// What turns up in any project's titles and reports, and what people write of to each other, which is wider.
const HEALTH = /\b(blood pressure|heart rate|sleep score|body weight|calories?|medications?|prescriptions?|diagnos(is|ed)|therap(y|ist)|pregnan\w+)\b|\b(my|your|their|his|her) weight\b|\bweigh(s|ed)? (in|about|\d)|\d ?(kg|kilos?|lbs?|pounds)\b/i;
const MONEY = /\b(divorce|salary|payslips?|paycheques?|paychecks?|mortgage|overdrawn|overdraft|chequing|savings account|credit card|net worth|tax (returns?|slips?|owing)|bank (balance|account|statement)s?)\b|\d ?(dollars|bucks)\b|[$€£] ?\d/i;
const HEALTH_SAID = /\b(cancer|tumou?rs?|biops\w+|surg(ery|eries|ical|eon)|hospital\w*|doctors?|psychiatr\w+|psycholog\w+|counsell\w+|dos(e|es|age)|medic(al|ine|ines|ation)|pills?|tablets?|symptoms?|sick|ill|illness|fever|flu|covid|infect\w+|ambulance|blood|mri|x-?rays?|ultrasound|miscarr\w+|anxiety|depress\w+|rehab|diabet\w+|vaccin\w+|injur\w+|test results?|chemo\w*|funeral|died)\b/i;
const MONEY_SAID = /\b(cheques?|e-?transfers?|ow(e|es|ed|ing)|loans?|debts?|rent|invoic\w+|refund\w*|payments?|pay|pays|paying|paid|bills|billed|billing|dollars?|cash|bank\w*|credit|deposit\w*|wages?|mortgag\w+|salar\w+|bonus|tax|taxes|lawyers?|custody|afford)\b/i;
/** Whether TEXT touches on what R keeps off the air; WIDE for what is written to the listener. */
export const touches = (text: string, r: Rules, wide = false) => (r.health && (HEALTH.test(text) || (wide && HEALTH_SAID.test(text)))) || (r.money && (MONEY.test(text) || (wide && MONEY_SAID.test(text)))) || banned(text, r);
export const banned = (text: string, r: Rules) => r.words.some((w) => text.toLowerCase().includes(w.toLowerCase()));
