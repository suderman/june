// The unsent draft on disk, as the phone's Outbox.kt keeps it: the words in the compose bar and the attachments waiting
// with them, shared by live June, the strip and the strip window, saved so they outlast a desktop restart and never
// sent by themselves. draft.sh writes it privately; this module decides what to write and reads it back. The index
// holds the words and each attachment's description, and each attachment's bytes go in their own file, named by a key,
// written once when it is attached rather than again with every word typed.

export const VERSION = 1;
const KEY = /^[A-Za-z0-9_-]{1,64}$/;
const SHA1 = /^[0-9a-f]{40}$/;

/** A fresh attachment key, safe as a file name. */
export function newKey() {
	return Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
}

/** `items` with a key each, keeping one an item already has. */
export function keyed(items) {
	return items.map((item) => (item.key && KEY.test(item.key) ? item : Object.assign({}, item, { key: newKey() })));
}

/** The index to save for `text` and `outbox`, or "" when there is nothing to keep, which removes the draft. */
export function index(text, outbox) {
	if (text === "" && outbox.length === 0) return "";
	return JSON.stringify({
		v: VERSION,
		text,
		items: outbox.map((a) => {
			const item = { key: a.key, kind: a.kind, name: a.name, mimeType: a.mimeType, size: a.size };
			// A picture's original checksum (attach.mjs), kept so a restored draft still finds it in Immich.
			if (a.kind === "picture" && SHA1.test(a.sha1 ?? "")) item.sha1 = a.sha1;
			return item;
		}),
	});
}

/** The attachment whose bytes are not on disk yet, if any: `kept` holds the keys draft.sh has written. */
export function unkept(outbox, kept) {
	return outbox.find((a) => !kept[a.key]) ?? null;
}

export function putCommand(script, key) {
	return ["bash", script, "put", key];
}

export function saveCommand(script, outbox) {
	return ["bash", script, "save", ...outbox.map((a) => a.key)];
}

export function loadCommand(script) {
	return ["bash", script, "load"];
}

/** The task sheets' unsent replies (ReplyKeeper.qml), { key: text }, as draft.sh replies-save takes them: "" for none. */
export function repliesIndex(texts) {
	// QML's JavaScript has no Object.fromEntries.
	const kept = {};
	for (const [k, t] of Object.entries(texts ?? {})) if (k !== "" && typeof t === "string" && t !== "") kept[k] = t;
	return Object.keys(kept).length === 0 ? "" : JSON.stringify({ v: VERSION, replies: kept });
}

/** What draft.sh replies-load printed, as { key: text }; anything unreadable is none. */
export function parseReplies(text) {
	try {
		const saved = JSON.parse(text);
		const out = {};
		if (saved && saved.v === VERSION && saved.replies && typeof saved.replies === "object")
			for (const [k, t] of Object.entries(saved.replies)) if (k !== "" && typeof t === "string" && t !== "") out[k] = t;
		return out;
	} catch (error) {
		return {};
	}
}

export function repliesSaveCommand(script) {
	return ["bash", script, "replies-save"];
}

export function repliesLoadCommand(script) {
	return ["bash", script, "replies-load"];
}

/**
 * What `draft.sh load` printed, as the words and the attachments whose bytes are there, in the order they were
 * attached. A missing or unreadable index is no draft.
 */
export function parse(output) {
	let saved = null;
	const data = Object.create(null);
	for (const line of String(output).split("\n")) {
		const tab = line.indexOf("\t");
		const kind = line.slice(0, tab);
		if (kind === "draft") {
			try {
				saved = JSON.parse(line.slice(tab + 1));
			} catch (e) {
				saved = null;
			}
		} else if (kind === "file") {
			const rest = line.slice(tab + 1);
			const second = rest.indexOf("\t");
			if (second > 0) data[rest.slice(0, second)] = rest.slice(second + 1);
		}
	}
	if (!saved || saved.v !== VERSION || typeof saved.text !== "string") return { text: "", items: [] };
	const items = (Array.isArray(saved.items) ? saved.items : [])
		.filter((a) => a && KEY.test(a.key) && (a.kind === "picture" || a.kind === "file") && data[a.key])
		.map((a) => {
			const item = { key: a.key, kind: a.kind, name: String(a.name ?? "file"), mimeType: String(a.mimeType ?? ""), size: Number(a.size) || 0, data: data[a.key] };
			if (a.kind === "picture" && typeof a.sha1 === "string" && SHA1.test(a.sha1)) item.sha1 = a.sha1;
			return item;
		});
	return { text: saved.text, items };
}

/**
 * The saved draft joined with anything typed or attached before it loaded: the saved words first, then the new ones
 * on a line of their own, as a share into a saved draft does on the phone.
 */
export function restore(saved, text, outbox) {
	const words = saved.text === "" ? text : text === "" ? saved.text : `${saved.text}\n${text}`;
	return { text: words, outbox: saved.items.concat(outbox) };
}
