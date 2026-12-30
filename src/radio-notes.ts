// What Workshop Radio reads of a task's own page: what its clanker reported and when, and, when the listener asks to be
// told more, the notes on the work for June's reader. Nothing else in the page is taken: not what was said to a clanker or
// by June, no block, table or link, no other task beneath it, and nothing RADIO.org keeps off the air.
import { CREDENTIAL, GIVEN, LABEL, LOOSER, type Rules } from "./radio-rules.ts";
import { user } from "./user.ts";

/** One line a task's log has of a change of state, in the words of whoever made it. */
export type Report = { state: string; at: number; text: string };
/** The page up to its first child. */
const own = (page: string) => { const [head = "", ...rest] = page.split("\n"), end = rest.findIndex((l) => /^\*+ /.test(l)); return [head, ...(end < 0 ? rest : rest.slice(0, end))].join("\n"); };
/** The reports in the log of the task PAGE is, newest first. */
export function reportsOf(page: string): Report[] {
	const log = /^[ \t]*:LOGBOOK:[ \t]*\n([\s\S]*?)^[ \t]*:END:/m.exec(own(page))?.[1] ?? "";
	return [...log.matchAll(/^[ \t]*- State "(\w+)"[^[\n]*\[(\d{4})-(\d\d)-(\d\d)[^\]\d]*(\d\d?):(\d\d)\] *\\\\\n((?:[ \t]+(?!- )\S.*(?:\n|$))+)/gm)]
		.map(([, state, y, mo, d, h, mi, text]) => ({ state: state!, at: new Date(+y!, +mo! - 1, +d!, +h!, +mi!).getTime(), text: text!.replace(/\s+/g, " ").trim() }))
		.sort((a, b) => b.at - a.at);
}
const NOD = /^(?:has |have )?(?:approved|accepted|confirmed|tried|used|closed|checked|reviewed|heard|said|says|likes?|liked|is (?:happy|fine)|signed)\b/i;
/** Those of them that say by themselves that it is good, and what says it for the rest. */
const GOOD = /^(?:has |have )?(?:approved|accepted|likes?|liked|is (?:happy|fine)|signed)\b|\b(approv\w*|accept(?:ed|s)|fine|good|great|happy|works|worked|working|ok|okay|well|nice|love[sd]?|perfect|in use|done|as (?:expected|intended|asked))\b|^(?:has )?closed (?:it|this)(?: on [\d-]+)?(?:\.|$)/i;
const BAD = /;|\b(not|no|never|but|except|still|waiting|until|cannot|unless|without|broken|breaks?|wrong|fail\w*|bugs?|issues?|problems?|missing|duplicate|needs?|should|instead|worse|bad|slow\w*|off|odd|although|though|however|yet)\b|n['\u2019]t\b/i;
/** Whether TEXT only says that the listener is content with the work, and nothing of what was done. */
export function approval(text: string): boolean {
	const who = [user(), "The user", "You"].find((name) => text.toLowerCase().startsWith(`${name.toLowerCase()} `));
	return who !== undefined && text.length <= 110 && NOD.test(text.slice(who.length + 1)) && GOOD.test(text.slice(who.length + 1)) && !BAD.test(text) && text.split(/[.!?]\s+(?=\S)/).length <= 2;
}

/** A heading over what lets somebody in. One on work that has to do with such things is no list of them. */
const SECRETS = /^\W*(?:[\w-]+ ){0,2}(?:passwords?|pass ?(?:codes?|phrases?|keys?)|credentials?|secrets?|pins?|log ?ins?|(?:door|gate|alarm|safe|access|api|recovery) (?:codes?|keys?))\W*(?::[\w@#%:]+:)?\s*$/i;
const STATES = "TODO|AUTO|WORK|LOOK|ASK|HOLD|DONE", MOST = 20_000;
/** The notes in PAGE a line at a time, what is still to do apart from the rest. SAY is each as it may be said, "" for one that may not. */
export function notesOf(page: string, rules: Rules, say: (text: string) => string): { notes: string[]; ahead: string[] } {
	const notes: string[] = [], ahead: string[] = [];
	let left = MOST, shut = "", past = 0, hush = 0, looser = false;
	const add = (to: string[], text: string, what = "") => { const said = say(text); if (said === "" || said.length + what.length > left) return; left -= said.length + what.length; to.push(what + said); };
	for (const { text } of reportsOf(page).slice(0, 6)) if (!approval(text)) add(notes, text, "The clanker reported: ");
	for (const line of page.split("\n").slice(1)) {
		const head = /^(\*+) (.*)$/.exec(line);
		if (head) {
			shut = ""; hush = 0;
			const deep = head[1]!.length, tags = /[ \t]:([\w@#%:]+):[ \t]*$/.exec(head[2]!)?.[1]?.toLowerCase().split(":") ?? [];
			if (past > 0 && deep > past) continue;
			// Another task, or one marked private, and all beneath it.
			past = new RegExp(`^(${STATES})\\b`).test(head[2]!) || tags.some((t) => rules.tags.includes(t)) || SECRETS.test(head[2]!) ? deep : 0;
			continue;
		}
		if (past > 0) continue;
		if (line.trim() === "") hush = 0;
		if (shut) { if (new RegExp(`^[ \\t]*${shut}`, "i").test(line)) shut = ""; continue; }
		const block = /^[ \t]*#\+begin_(\w+)/i.exec(line);
		if (block) { shut = `#\\+end_${block[1]}`; continue; }
		if (/^[ \t]*:[\w-]+:[ \t]*$/.test(line)) { shut = ":END:"; continue; }
		if (line.trim() === "" || /^[ \t]*(#|\||(SCHEDULED|DEADLINE|CLOSED):)/.test(line)) continue;
		// What follows a line that announces a password may be one, and need not say so.
		// A few words right under "Code:" may be one.
		if (looser && line.trim().split(/\s+/).length <= (/^[ \t]*[-+] /.test(line) ? 2 : 5)) { looser = false; continue; }
		looser = LOOSER.test(line);
		if (LABEL.test(line)) { hush = Infinity; continue; }
		if (GIVEN.test(line)) continue;
		if (CREDENTIAL.test(line) && (say(line.trim()) === "" || /:[ \t]*$/.test(line))) { hush = /:[ \t]*$/.test(line) ? Infinity : 2; continue; }
		if (hush > 0) { hush--; continue; }
		const box = /^[ \t]*[-+] \[([ Xx-])\] (.+)$/.exec(line);
		if (box) add(/x/i.test(box[1]!) ? notes : ahead, box[2]!);
		else add(notes, line.trim());
	}
	return { notes, ahead };
}
