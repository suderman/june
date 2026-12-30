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
	/** What the listener calls a place their photos have another name for, by that name in small letters. */
	places: ReadonlyMap<string, string>;
};
/** What a journal has of two people that is for nobody else to hear. */
export const INTIMATE = /\b(sex\w*|intima\w+|naked|nude|lingerie|arous\w+|horny|(?:make|making|made) (?:love|out)|libido|(?:slept|sleep|sleeping|showered|bathed) together|(?:shower|bath) (?:together|with)|do not disturb|lock(?:ed|ing)? (?:the )?(?:bedroom )?door|bedroom|in bed|(?:hot |bath)tub|(?:the|in|a) tub|tub life|kiss\w*|cuddl\w*|snuggl\w*|spoon(?:ed|ing)|flirt\w*|romantic\w*|(?:her|my) period|(?:and I|we|she|he)(?: \w+)? (?:argued|arguing|fought|fighting)|(?:argued|arguing|fought|fight|argument) with (?!an? |the )|had an? (?:\w+ )?(?:argument|row)|had a (?:(?:big|huge|bad|small|little|silly|long|real) )?fight|quarrel\w*|(?:slept|sleep) on the (?:couch|sofa)|divorc\w*|cried|crying)\b/i;
/** Words that ask for, or announce, what lets somebody in. The answer to them often says nothing of what it is. */
export const CREDENTIAL = new RegExp([
	String.raw`\bpass ?(?:words?|codes?|phrases?|keys?)\b|\b(?:pwd|otp|credentials?)\b|\b(?:recovery|private|api|secret) (?:codes?|keys?)\b`,
	// Code alone is what programmers write, and a pin holds up a note.
	String.raw`\b(?:front |back |side )?(?:doors?|gates?|garage|alarm|entry|access|locks?|safe|security|verification|network|buzzer|keypad|building|wi-?fi|cabin|log-?in|sign-?in|one-time|two-factor|2fa|bank|card) (?:codes?|pins?|combos?|combinations?|keys?)\b|\b(?:codes?|pins?|combos?|combinations?) (?:for|to|of) (?:the |your |my |our )?(?:\w+ )?(?:front |back |side )?(?:doors?|gates?|garage|alarm|entry|access|locks?|safe|security|verification|network|buzzer|keypad|building|wi-?fi|cabin|log-?in|sign-?in|one-time|two-factor|2fa|bank|card)\b`,
	String.raw`\bwhat(?:'s|\u2019s| is| was|s) (?:the|your|my|our) (?:codes?|pin|combo|combination)\b(?! review)|\b(?:the|my|your|our) (?:code|pin|combo|combination) is:? \S*\d`,
].join("|"), "i");
/** What lets somebody in, by a word that has other uses: SURE ones have a value and little else to be said of them. */
const SURE = String.raw`(?:pass ?(?:words?|codes?|phrases?)|pins?|combos?|combinations?|wi-?fi|lockbox)`, KEY = String.raw`(?:${SURE}|codes?|log-?ins?|sign-?ins?)`;
/** After such a word: it is part of another, or something is told of how it does. */
const ELSE = String.raw`(?![\w-]| (?:review\w*|base|freeze|chang\w+|page|screen|button|form|works?|working|is|was|has|had|will|needs?|should|looks?)\b)`;
/** What is done to code by those who write it. */
const CRAFT = String.raw`\b(?:review|push|merg|deploy|commit|writ|wrote|fix|refactor|look|read|clean|test|chang|updat|finish|check over)\w*`;
const REQUEST = new RegExp([
	String.raw`\bwhat(?:'s|\u2019s|s| is| are| was)?(?: the| your| our| my)? (?:[\w'\u2019]+ ){0,2}?${KEY}${ELSE}`,
	String.raw`\b(?:send|text|give|share|tell|dm|remind|need|know|(?:you|anyone|anybody|who|we) (?:have|has|got)|have you got)\b(?:(?!${CRAFT})[^.?!\n]){0,40}\b${KEY}${ELSE}`,
	String.raw`^\W*(?!(?:is|are|was|does|did|has)\b)(?:(?!${CRAFT})[\w'\u2019-]+ ){0,3}${KEY}(?: please| pls| plz)?\W*[?]`,
	String.raw`\b${KEY},? (?:please|pls|plz)\b`,
].join("|"), "i");
/** Whether TEXT asks for or announces what lets somebody in, so that what follows it may be just that. */
export const asksFor = (text: string) => CREDENTIAL.test(text) || REQUEST.test(text);
/** How such a thing is doing, which is no value of it. */
const DOING = String.raw`(?!(?:[a-z]+(?:ing|ed)|up|down|back|in|on|off|out|not|no|ready|complete|done|slow\w*|fast\w*|fine|ok|okay|good|great|bad|worse|better|best|broken|spotty|flaky|patchy|weak|strong|dead|still|now|just|live|clean\w*|messy|too|very|so|an?|the|all|really|here|there|under|almost|nearly|pretty|much|only|that|what|where|how|also|again|gone|wrong|right|new|old|simple\w*|short\w*|easy|hard|written|open|free|safe|same|different|in|at|for|to|from|with|by|of|and|or)(?![\w-]))`;
const PLACED = String.raw` (?:at|for|to|in|on)(?: [\w'\u2019-]+){1,3}?`, IS = String.raw`(?: is| was|'s|\u2019s| are)(?: now| just| still)?:? `;
/** Such a thing given away in so many words: "the wifi is" or "the code for the shed is", and then anything but how it is doing. Of code and a login alone, only what is as short as a value. */
export const GIVEN = new RegExp([
	String.raw`\b${SURE}(?:${PLACED})?(?:${IS}|: ?)${DOING}\S`,
	String.raw`\b${KEY}${PLACED}(?:${IS}|: ?)${DOING}\S`,
	String.raw`\b(?:codes?|log-?ins?|sign-?ins?)(?:${IS}|: ?)${DOING}(?:[\w'\u2019-]+ ?){1,3}(?:[.!,;]|$)`,
	String.raw`\b(?:codes?|log-?ins?|sign-?ins?): ?${DOING}\S+(?: \S+){0,3}$`,
].join("|"), "i");
/** A label with nothing after it: what it names comes next. One that names code or a login may as well be over a list of work. */
export const LABEL = new RegExp(`^\\W*(?:[\\w'\u2019-]+ ){0,2}${SURE}\\W*:\\W*$`, "i"), LOOSER = /^\W*(?:[\w'’-]+ ){0,2}(?:codes?|log-?ins?|sign-?ins?)\W*:\W*$/i;
export const STRICT: Rules = { taste: "", money: true, health: true, files: ["finance", "health", "journal"], tags: ["private"], words: [], also: [], bookings: new Map(), places: new Map() };

/** A path as it is compared: from the Org folder down, in small letters, with no slash or star at its end. */
const pathOf = (path: string) => path.trim().replace(/^file:/, "").replace(/::.*$/, "").replace(/^(?:~\/|\/home\/[^/]+\/|\$HOME\/|\.?\/)*(?:org(?:\/|$))?/, "").replace(/(?:\/|\*)+$/, "").toLowerCase();
/** Whether FILE is PATH, or in it: a file, with or without its ending, or a folder of that name anywhere. */
const within = (file: string, path: string) => { const all = `/${file.toLowerCase()}`; return path !== "" && (all.endsWith(`/${path}`) || all.endsWith(`/${path}.org`) || all.includes(`/${path}/`)); };
const FILLER = /^(?:(?:anything|everything|nothing|never|no|not|mention|say|about|from|on|of|in|to|the|my|our|any|all|and|or|also|see|files?|folders?|tags?)\b|[^\p{L}\p{N}]+)+/iu;
/** What ITEM names, however it is marked, and the words that are left. What comes after "but" is an exception, for June to judge. */
function named(item: string): { paths: string[]; tags: string[]; words: string[]; rest: string } {
	const paths: string[] = [], tags: string[] = [], words: string[] = [], but = item.search(/\b(?:but(?! also)|except|unless)\b/i), line = but < 0 ? item : item.slice(0, but);
	const isPath = (body: string) => /\/|\.org\b/.test(body);
	const token = (body: string) => {
		const marks = [...body.matchAll(/(?<![\w:]):([\w@#%]+(?::[\w@#%]+)*):(?![\w:])/g)].flatMap((m) => m[1]!.split(":"));
		if (marks.length > 0) tags.push(...marks.map((t) => t.toLowerCase()));
		else {
			// A single word in code marks may be a folder's name or one never to be said.
			if (isPath(body) || !/\s/.test(body.trim())) paths.push(pathOf(body));
			if (!isPath(body)) words.push(body.trim());
		}
		return " ";
	};
	let rest = line.replace(/\[\[([^\]\n]+)\](?:\[[^\]\n]*\])?\]/g, (_, to: string) => token(to))
		.replace(/(?<![\w=~])([=~])(\S(?:.*?\S)?)\1(?![\w=~])/g, (_, __, body: string) => token(body))
		.replace(/["“]([^"”]{2,}?)["”]|(?<![\p{L}\p{N}])['‘]([^'’]{2,}?)['’](?![\p{L}\p{N}])/gu, (_, a?: string, b?: string) => { const body = (a ?? b)!; if (isPath(body) && !/\s/.test(body)) paths.push(pathOf(body)); else words.push(body); return " "; })
		.replace(/(?<!\S):[\w@#%]+(?::[\w@#%]+)*:(?=$|[\s,.;])/g, token);
	// A bare path is one where it stands first or among nothing but others: in running words it is only spoken of.
	const bare = /(?<!\S)(?:~?\/)?(?:[\w.-]+\/[\w./*-]*|[\w-]+\.org\b)/g, others = rest.replace(bare, " ").replace(FILLER, "").trim() === "";
	rest = rest.replace(bare, (path, at: number, all: string) => { if (!others && all.slice(0, at).trim() !== "") return path; paths.push(pathOf(path.replace(/[.,]+$/, ""))); return " "; });
	return { paths: paths.filter((p) => p !== ""), tags, words, rest: `${rest}${but < 0 ? "" : item.slice(but)}`.replace(/[*_+]/g, " ").replace(/\s+/g, " ").trim() };
}
const HEAD = /^(\*+)\s+(?:[A-Z]{2,}\s+)?(?:\[#\w+\]\s+)?(.*)$/, BULLET = /^\s*(?:[-+]|\*+|\d+[.)])\s+(?:\[[ Xx-]\]\s*)?/;

export function rulesOf(text: string): Rules {
	const parts: Record<"taste" | "off" | "booked" | "places", string[]> = { taste: [], off: [], booked: [], places: [] };
	let part: keyof typeof parts = "taste", level = 0, joins = false;
	for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
		// Org's own keywords, and comments.
		if (/^\s*#(\+|\s|$)/.test(line)) continue;
		const head = HEAD.exec(line), deep = head?.[1]!.length ?? 0;
		if (head && (part === "taste" || deep <= level)) {
			part = /^off the air\b/i.test(head[2]!) ? "off" : /^bookings\b/i.test(head[2]!) ? "booked" : /^places\b/i.test(head[2]!) ? "places" : "taste"; level = deep; joins = false;
			if (part !== "taste") continue;
		}
		const to = parts[part];
		// A line broken for width goes on with the one before.
		if (part !== "taste" && joins && line.trim() !== "" && !BULLET.test(line)) to.push(`${to.pop()} ${line.trim()}`);
		else if (line.trim() !== "" || part === "taste") to.push(line);
		joins = line.trim() !== "" && head === null;
	}
	const taste = parts.taste.join("\n").trim().slice(0, 4000);
	const bookings = new Map(parts.booked.flatMap((l) => { const [where = "", name = ""] = l.split(/\s::\s+/); return named(where.replace(BULLET, "")).paths.map((p): [string, string] => [p, name.replace(/[.\s]+$/, "")]); }));
	const places = new Map(parts.places.flatMap((l): [string, string][] => { const [from = "", name = ""] = l.replace(BULLET, "").split(/\s::\s+/).map((s) => s.trim().replace(/[.\s]+$/, "")); return from && name ? [[from.toLowerCase(), name]] : []; }));
	const found = parts.off.map((line) => ({ head: /^\*+ /.test(line), ...named(line.replace(BULLET, "")) }));
	const rules = { files: found.flatMap((f) => f.paths), tags: [...new Set(["private", ...found.flatMap((f) => f.tags)])], words: found.flatMap((f) => f.words), also: [] as string[] };
	for (const { head, rest, paths, tags, words } of found) {
		const name = rest.replace(FILLER, "").replace(/[^\p{L}\p{N}]+$/u, "");
		if (head || !/\p{L}{2}/u.test(name) || /^(health|money)\b/i.test(name)) continue;
		rules.also.push(rest.slice(0, 300));
		// A subject in a word or three can be looked for as well as judged. Beside something marked, words are only about that.
		if (name.length > 2 && name.split(" ").length <= 3 && paths.length + tags.length + words.length === 0) rules.words.push(name);
	}
	// Emptied by accident is likelier than on purpose, and that would put everything on the air.
	if (!parts.off.some((l) => BULLET.test(l))) return { ...STRICT, ...rules, files: [...STRICT.files, ...rules.files], taste, bookings, places };
	// Named anywhere in the section, marked or not, they are kept off: only taking them out lets them on. A path is only that.
	const all = parts.off.join("\n").replace(/[\w.~-]*\/[\w./-]*|[\w-]+\.org\b/g, (p) => (/^\w+\/\w+$/.test(p) ? p : " "));
	return { taste, bookings, places, money: /\b(money|financ\w*|bank\w*|income|salar\w*|budget\w*|tax(es)?|debts?|invoices?|wages?)\b/i.test(all), health: /\b(health\w*|medic\w*|illness\w*|sick\w*|doctors?)\b/i.test(all), ...rules };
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
const HEALTH_SAID = /\b(cancer|tumou?rs?|biops\w+|surg(ery|eries|ical|eon)|hospital\w*|doctors?|psychiatr\w+|psycholog\w+|counsell\w+|dos(e|es|age)|medic(al|ine|ines|ation)|pills?|tablets?|symptoms?|sick|ill|illness|unwell|fever\w*|flu|gastro\w*|vomit\w*|throw(?:ing|s)? up|threw up|nause\w+|migraines?|headaches?|cough\w*|sore throat|strep|rash(?:es)?|stomach (?:bug|ache)|covid|infect\w+|ambulance|blood|mri|x-?rays?|ultrasound|miscarr\w+|anxiety|depress\w+|rehab|diabet\w+|vaccin\w+|injur\w+|test results?|chemo\w*|funeral|died)\b/i;
const MONEY_SAID = /\b(cheques?|e-?transfers?|ow(e|es|ed|ing)|loans?|debts?|rent|invoic\w+|refund\w*|payments?|pay|pays|paying|paid|bills|billed|billing|dollars?|cash|bank\w*|credit|deposit\w*|wages?|mortgag\w+|salar\w+|bonus|tax|taxes|lawyers?|custody|afford)\b/i;
/** Whether TEXT touches on what R keeps off the air; WIDE for what is written to the listener. */
export const touches = (said: string, r: Rules, wide = false) => {
	const text = said.replace(/_/g, " ");
	return (r.health && (HEALTH.test(text) || (wide && HEALTH_SAID.test(text)))) || (r.money && (MONEY.test(text) || (wide && MONEY_SAID.test(text)))) || banned(said, r);
};
const HEALTH_NAME = /\b(clinics?|health\w*|dent(al|ists?|istry)|orthodont\w*|pharma\w*|physio\w*|chiro\w*|optomet\w*|fertility|hospice|wellness|medi\w*|patients?|labs?|laborator\w*|shoppers drug)\b/i;
const MONEY_NAME = /\b(visa|mastercard|amex|american express|paypal|insur\w*|wealth|invest\w*|collections|revenue|cra|accounts? (payable|receivable)|credit)\b/i;
/** Whether the NAME of somebody who writes says as much as a message on what is kept off the air, as a clinic's or a bank's does. */
export const telling = (name: string, r: Rules) => touches(name, r, true) || (r.health && HEALTH_NAME.test(name)) || (r.money && MONEY_NAME.test(name));
const plain = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Whether TEXT has a word or name that is never said, or its plural, however it is joined or marked. */
export function banned(text: string, r: Rules): boolean {
	if (r.words.length === 0) return false;
	const seen = ` ${plain(text)}  ${plain(text.replace(/(?<=\p{Ll})(?=\p{Lu})/gu, " "))}  ${plain(text.replace(/[*_=~+\p{Cf}]+/gu, ""))} `;
	return r.words.some((w) => { const word = plain(w); return word !== "" && [word, word.replace(/ /g, "")].some((x) => seen.includes(` ${x} `) || seen.includes(` ${x}s `)); });
}
/** Where a photo was taken, as it follows "taken": PLACE by the listener's own name for it, or "in" what the photo says. Undefined where either is off the air. */
export const whereabouts = (place: string | undefined, r: Rules): string | undefined => {
	const name = r.places.get(place?.trim().toLowerCase() ?? "");
	if (!place || telling(place, r) || (name !== undefined && telling(name, r))) return undefined;
	return name === undefined ? `in ${place}` : /^home\b/i.test(name) ? `at ${name}` : /^(?:at|around|near|in|on|by|outside)\s/i.test(name) ? name : `in ${name}`;
};
/** What a day with entries from FILE is called where it is a diary with other people's names in it, "" for one without a name. */
export const diary = (file: string, r: Rules): string | undefined => [...r.bookings].find(([path]) => within(file, path))?.[1];
