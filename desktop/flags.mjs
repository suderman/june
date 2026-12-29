// Messages the user has marked to answer (Jon, 2026-12-28): one or several, his own, June's or a clanker's, answered
// together without copying or quoting by hand. The answer carries a short quote of each at its head, one to a line, so June
// knows what it is about wherever it is read and nothing but its words has to travel. Plain JavaScript for QML and Node alike.

/** As many as one answer takes. */
export const MOST = 12;
/** Letters of each that go along: June has the rest in her own history. */
export const LETTERS = 600;

/** TEXT on one line, cut at a word. */
export function excerpt(text, letters) {
	const flat = String(text || "").replace(/^```\w*$/gm, "").replace(/\s+/g, " ").trim();
	if (flat.length <= letters) return flat;
	const cut = flat.slice(0, letters - 1), space = cut.lastIndexOf(" ");
	return (space > letters * 0.6 ? cut.slice(0, space) : cut) + "…";
}
/** Who a line is from, as a quote names them: "Me" for the user, whose words they are. */
export const nameOf = (beat) => (beat.who === "user" ? "Me" : beat.who === "june" ? "June" : String(beat.name || "Clanker").replace(/[,:\n]/g, " ").trim());
/** What is kept of a line (stage-history.mjs) once it is marked. */
export function flagOf(beat) {
	const files = (beat.files || []).map((f) => f.name || "picture");
	return { id: beat.id, name: nameOf(beat), at: `${beat.day} ${String(beat.time).padStart(5, "0")}`, text: excerpt(beat.text, LETTERS) || `[${files.join(", ")}]` };
}
/** Whether a line can be marked: something somebody said, and all of it. */
export const canFlag = (beat) => beat.who !== "note" && beat.writing !== true && beat.day !== "" && (String(beat.text || "") !== "" || (beat.files || []).length > 0);
/** FLAGS with FLAG added in the order they were said, or taken out if it was there. */
export function toggled(flags, flag) {
	if (flags.some((f) => f.id === flag.id)) return flags.filter((f) => f.id !== flag.id);
	if (flags.length >= MOST) return flags;
	return flags.concat([flag]).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}
/** What is sent: TEXT under the quotes of FLAGS. A command goes alone. */
export function answer(flags, text) {
	if (flags.length === 0 || /^\/\w/.test(String(text).trim())) return text;
	return flags.map((f) => `> ${f.name}, ${f.at}: ${f.text}`).join("\n") + "\n\n" + text;
}
const QUOTE = /^> ([^,:\n]{1,60}), (\d{4}-\d\d-\d\d \d\d:\d\d): (.+)$/;
/** What answer() made, taken apart again: { flags, text }. Anything else is all text. */
export function parse(sent) {
	const lines = String(sent || "").split("\n"), flags = [];
	let i = 0;
	for (; i < lines.length; i++) {
		const m = QUOTE.exec(lines[i]);
		if (m === null) break;
		flags.push({ name: m[1], at: m[2], text: m[3] });
	}
	if (flags.length === 0 || (i < lines.length && lines[i] !== "")) return { flags: [], text: String(sent || "") };
	return { flags, text: lines.slice(i + 1).join("\n") };
}
/** Sent words for where only words show, each quote cut down to a glance. */
export function brief(sent) {
	const { flags, text } = parse(sent);
	return flags.map((f) => `↩ ${f.name} ${f.at.slice(11)}: ${excerpt(f.text, 60)}`).concat(flags.length > 0 ? [text] : [sent]).join("\n");
}
/** Sent words where there is room for a line or two: whom they answer, then the words. */
export function glance(sent) {
	const { flags, text } = parse(sent);
	return flags.length === 0 ? text : `↩ ${flags.map((f) => f.name).join(", ")} · ${text}`;
}
/** The line a quote is of among BEATS, or -1 while it is not in them. */
export function whence(beats, flag) {
	const start = flag.text.replace(/…$/, "").slice(0, 80);
	return beats.findIndex((b) => canFlag(b) && nameOf(b) === flag.name && `${b.day} ${String(b.time).padStart(5, "0")}` === flag.at && flagOf(b).text.startsWith(start));
}
/** FLAGS as they are kept on disk, and read back; anything unreadable is none. */
export const keep = (flags) => (flags.length === 0 ? "" : JSON.stringify(flags));
export function kept(text) {
	try {
		const list = JSON.parse(text);
		return Array.isArray(list) ? list.filter((f) => f && ["id", "name", "at", "text"].every((k) => typeof f[k] === "string")).slice(0, MOST) : [];
	} catch (error) {
		return [];
	}
}
