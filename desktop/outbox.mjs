// The desktop's outbox (Offline Stage 5): what Jon sent from a compose bar and June has not yet shown, in the order he
// sent it, as the phone's SendQueue.kt keeps it, so the shared contract (android/src/test/resources/outbox-contract.json,
// test/outbox.test.ts) runs against both. Only an explicit Send makes an entry, kept on disk (outbox.sh, by
// OutboxKeeper.qml) before the draft is cleared or anything goes on the network. Commands and task edits never queue.
//
// An entry's `id` is the submit's requestId (`out-<uuid>`) on every attempt, made once: a restart, a lost answer or a
// Retry sends the same id and the daemon admits it once; Edit takes it back into the draft, and the next Send makes a
// new one. State: queued, sending, accepted (delivered, words kept until the conversation shows its `ref`), failed
// (refused, with `error`, waiting for Retry, Edit or Delete) or done (a tombstone without words, gone after a week).
//
// Pure functions over plain lists, so QML's engine and Node run the same code: no Array.prototype.at, Object.hasOwn or
// object spread. Attachment bytes travel as base64 in `files[].data` in memory; index() leaves them out of the list on
// disk, where each has its own file.

export const VERSION = 1;
export const QUEUED = "queued";
export const SENDING = "sending";
export const ACCEPTED = "accepted";
export const FAILED = "failed";
export const DONE = "done";
/** A message received more than this after it was written is late (src/written.ts LATE_MS). */
export const LATE_MS = 2 * 60000;
/** A delivered entry the conversation never showed here loses its words this long after delivery. */
export const DELIVERED_MS = 24 * 3600000;
/** A tombstone goes this long after it was made. */
export const TOMBSTONE_MS = 7 * 24 * 3600000;
/** The daemon's WebSocket payload limit (src/remote.ts MAX_PAYLOAD), less room for the frame's header. */
export const MAX_FRAME = 32 * 1024 * 1024 - 64 * 1024;

const ID = /^out-[A-Za-z0-9-]{1,64}$/;
const KEY = /^[A-Za-z0-9_-]{1,64}$/;
const ZONE = /^[A-Za-z0-9_+\-/]{1,64}$/;
const SHA1 = /^[0-9a-f]{40}$/;
const STATES = [QUEUED, SENDING, ACCEPTED, FAILED, DONE];

export const valid = (id) => typeof id === "string" && ID.test(id);

/**
 * Whether an entry can still be called back (Edit, Delete): queued or failed, or sending but not on its way in this
 * process (`flying`), which is what a crash mid-send leaves. Its id stays the same if it is left to go.
 */
export function callable(e, flying) {
	if (flying.indexOf(e.id) >= 0) return false;
	return e.state === QUEUED || e.state === FAILED || e.state === SENDING;
}

/**
 * The features a hello lists, as a plain array; none for an older daemon. A list that crossed a QML `var` signal is a
 * sequence that Qt 6.12's Array.isArray refuses, so it is read by its length.
 */
export function featuresOf(reply) {
	const list = reply && reply.features;
	if (!list || typeof list !== "object" || typeof list.length !== "number") return [];
	return Array.from(list).filter((f) => typeof f === "string");
}
export const waiting = (e) => e.state === QUEUED || e.state === SENDING;

/** A fresh id, `out-` and a version 4 UUID. QML has no crypto; the id need only be unique, not secret. */
export function newId() {
	const hex = [];
	for (let i = 0; i < 32; i++) hex.push(Math.floor(Math.random() * 16).toString(16));
	hex[12] = "4";
	hex[16] = "89ab"[Math.floor(Math.random() * 4)];
	const h = hex.join("");
	return `out-${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** The longest hint a capture carries about where it was made. */
export const WHERE_MAX = 120;

/** An entry's attachment: a picture keeps its original file's checksum (attach.mjs) when it has a well-formed one. */
function attached(f, picture, extra) {
	const out = Object.assign({ key: f.key, name: String(f.name ?? "file"), mimeType: String(f.mimeType ?? "application/octet-stream"), picture }, extra);
	if (picture && typeof f.sha1 === "string" && SHA1.test(f.sha1)) out.sha1 = f.sha1;
	return out;
}

/**
 * A new entry for what Jon sent: his words, the compose bar's attachments ({ key, kind, name, mimeType, size, data }),
 * Enter (steer) or Shift+Enter (followUp), and when and where he pressed Send. The desktop keeps no monotonic age: a
 * laptop's suspend pauses it, and its wall clock is network-synced, so the daemon's skew correction is the honest
 * figure (see "Offline clients" in docs/interfaces.org).
 */
export function entry(id, text, attachments, whenBusy, writtenAt, writtenZone, kind = "chat", where = "", voice = false) {
	const e = {
		v: VERSION,
		id,
		kind,
		text,
		files: attachments.map((a) => attached(a, a.kind === "picture" || a.picture === true, { size: Number(a.size) || 0, data: a.data })),
		writtenAt,
		writtenZone: ZONE.test(writtenZone ?? "") ? writtenZone : "",
		whenBusy: whenBusy === "followUp" ? "followUp" : "steer",
		state: QUEUED,
		attempts: 0,
		error: "",
		deliveredAt: 0,
		submissionId: 0,
		doneAt: 0,
	};
	// A capture's hint at what the desk showed, for June to place it ("the desk, open lens: WORK").
	if (kind === "capture" && where) e.where = String(where).slice(0, WHERE_MAX);
	// Spoken: its words are a recogniser's, which the daemon puts right from the glossary.
	if (voice) e.voice = true;
	return e;
}

const copy = (e, change) => Object.assign({}, e, change);

/**
 * `list` with `e` added at its end, or null when its id or an attachment key is unusable, or the id is already kept. The
 * desktop sends chat and the desk's captures; a capture, as from the phone's widget, is text only.
 */
export function add(list, e) {
	if (!valid(e.id) || list.some((x) => x.id === e.id)) return null;
	if (e.kind !== "chat" && !(e.kind === "capture" && e.files.length === 0)) return null;
	if (e.files.some((f) => !KEY.test(f.key) || typeof f.data !== "string")) return null;
	return list.concat([e]);
}

/**
 * The next entry to send, marked sending with one more attempt: the oldest waiting one this process does not already
 * have on its way (`flying`, ids). One a crash left sending goes again. Failed and delivered ones are passed over, so a
 * refused picture never holds up what was sent after it. Null when nothing waits or the pairing was refused.
 */
export function next(list, flying, refused) {
	if (refused) return null;
	const i = list.findIndex((e) => waiting(e) && flying.indexOf(e.id) < 0);
	if (i < 0) return null;
	const e = copy(list[i], { state: SENDING, attempts: list[i].attempts + 1 });
	const out = list.slice();
	out[i] = e;
	return { list: out, entry: e };
}

/**
 * What an attempt came to (`outcome`: { type: accepted, submissionId } | { type: failed, reason } | { type: refused } |
 * { type: unreachable, reason }), for the entry still sending; one the conversation already showed stays done.
 */
export function settle(list, id, outcome, now) {
	return list.map((e) => {
		if (e.id !== id || e.state !== SENDING) return e;
		if (outcome.type === "accepted") return copy(e, { state: ACCEPTED, deliveredAt: now, submissionId: outcome.submissionId ?? 0, error: "" });
		if (outcome.type === "failed") return copy(e, { state: FAILED, error: String(outcome.reason ?? "refused") });
		return copy(e, { state: QUEUED, error: String(outcome.reason ?? "") });
	});
}

function tombstone(e, now) {
	return copy(e, { state: DONE, text: "", files: [], error: "", doneAt: now, deliveredAt: e.deliveredAt || now });
}

/**
 * The conversation shows these request ids (its user items' `ref`): June has them, so their entries lose their words
 * and attachments and stay as tombstones. That holds for one delivered, one whose answer has not come back yet, and
 * one waiting to go again after a lost answer. A refused one never reached the conversation. Null when nothing moved.
 */
export function folded(list, refs, now) {
	let moved = false;
	const out = list.map((e) => {
		if (refs.indexOf(e.id) < 0 || !(e.state === ACCEPTED || waiting(e))) return e;
		moved = true;
		return tombstone(e, now);
	});
	return moved ? out : null;
}

/** The request ids the view's user items carry. */
export function refsOf(items) {
	const refs = [];
	for (const item of items ?? []) if (item && item.kind === "user" && typeof item.ref === "string" && item.ref !== "") refs.push(item.ref);
	return refs;
}

/** A failed entry goes again under its id, after what already waits. Null when it is not failed. */
export function retry(list, id) {
	const e = list.find((x) => x.id === id && x.state === FAILED);
	if (!e) return null;
	return list.filter((x) => x.id !== id).concat([copy(e, { state: QUEUED, error: "" })]);
}

/**
 * Takes an entry out with its attachments (callable(): queued, failed, or left sending by a crash), for Edit (back to
 * the draft, to go later under a new id) or Delete. Null for one on its way (`flying`) or delivered.
 */
export function take(list, id, flying) {
	const e = list.find((x) => x.id === id && callable(x, flying));
	if (!e) return null;
	return { list: list.filter((x) => x.id !== id), entry: e };
}

/**
 * Housekeeping: a delivered entry the conversation never showed here loses its words a day after delivery, and a
 * tombstone goes after a week. Null when nothing changed.
 */
export function tidy(list, now) {
	let changed = false;
	const out = [];
	for (const e of list) {
		if (e.state === DONE && now - e.doneAt > TOMBSTONE_MS) changed = true;
		else if (e.state === ACCEPTED && now - e.deliveredAt > DELIVERED_MS) {
			changed = true;
			out.push(tombstone(e, now));
		} else out.push(e);
	}
	return changed ? out : null;
}

/** The ids whose attachment folders must stay on disk. */
export function folders(list) {
	return list.filter((e) => e.state !== DONE && e.files.length > 0).map((e) => e.id);
}

/** The list as saved (outbox.sh save): no attachment bytes; "" when nothing is kept, which removes the list. */
export function index(list, refused) {
	if (list.length === 0 && !refused) return "";
	return JSON.stringify({
		v: VERSION,
		refused: refused ? "refused" : "",
		entries: list.map((e) => {
			const saved = copy(e, { files: e.files.map((f) => attached(f, f.picture, { size: f.size })) });
			return saved;
		}),
	});
}

function entryOf(o) {
	if (!o || typeof o !== "object" || !valid(o.id) || (o.kind !== "chat" && o.kind !== "capture")) return null;
	const state = STATES.indexOf(o.state) >= 0 ? o.state : null;
	if (state === null) return null;
	const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
	const e = {
		v: VERSION,
		id: o.id,
		kind: o.kind,
		text: typeof o.text === "string" ? o.text : "",
		files: (Array.isArray(o.files) ? o.files : []).filter((f) => f && KEY.test(f.key)).map((f) => attached(f, f.picture === true, { size: num(f.size) })),
		writtenAt: num(o.writtenAt),
		writtenZone: ZONE.test(o.writtenZone ?? "") ? o.writtenZone : "",
		whenBusy: o.whenBusy === "steer" ? "steer" : "followUp",
		state,
		attempts: num(o.attempts),
		error: typeof o.error === "string" ? o.error : "",
		deliveredAt: num(o.deliveredAt),
		submissionId: num(o.submissionId),
		doneAt: num(o.doneAt),
	};
	if (o.kind === "capture" && typeof o.where === "string" && o.where) e.where = o.where.slice(0, WHERE_MAX);
	if (o.voice === true) e.voice = true;
	return e;
}

/**
 * What `outbox.sh load` printed: `zone\tNAME`, `outbox\tINDEX`, then `file\tID\tKEY\tBASE64` for each kept attachment.
 * A waiting or failed entry whose attachment bytes are gone fails, with why, rather than going without them. A list a
 * newer client wrote is `newer`: nothing here may overwrite it. A damaged list is none.
 */
export function parse(output) {
	let saved = null;
	let zone = "";
	const data = Object.create(null);
	for (const line of String(output).split("\n")) {
		const tab = line.indexOf("\t");
		if (tab < 0) continue;
		const kind = line.slice(0, tab);
		const rest = line.slice(tab + 1);
		if (kind === "zone") zone = ZONE.test(rest) ? rest : "";
		else if (kind === "outbox") {
			try {
				saved = JSON.parse(rest);
			} catch (e) {
				saved = null;
			}
		} else if (kind === "file") {
			const parts = rest.split("\t");
			if (parts.length === 3) data[`${parts[0]}/${parts[1]}`] = parts[2];
		}
	}
	if (saved && typeof saved.v === "number" && saved.v > VERSION) return { list: [], refused: false, zone, newer: true };
	if (!saved || saved.v !== VERSION || !Array.isArray(saved.entries)) return { list: [], refused: false, zone, newer: false };
	const list = [];
	for (const raw of saved.entries) {
		const e = entryOf(raw);
		if (e === null || list.some((x) => x.id === e.id)) continue;
		if (e.state === DONE || e.state === ACCEPTED) {
			list.push(copy(e, { files: e.state === DONE ? [] : e.files.map((f) => copy(f, { data: data[`${e.id}/${f.key}`] ?? "" })) }));
			continue;
		}
		const missing = e.files.filter((f) => !data[`${e.id}/${f.key}`]).map((f) => f.name);
		const files = e.files.map((f) => copy(f, { data: data[`${e.id}/${f.key}`] ?? "" }));
		if (missing.length > 0) list.push(copy(e, { files, state: FAILED, error: `not readable on this device: ${missing.join(", ")}` }));
		else list.push(copy(e, { files }));
	}
	return { list, refused: typeof saved.refused === "string" && saved.refused !== "", zone, newer: false };
}

/**
 * The submit for an attempt (src/protocol.ts): the same requestId every time; when the daemon's hello lists `written`,
 * the written time, its zone and the sending time (never `age`: see entry()). A message that waited past LATE_MS
 * queues behind a busy June rather than steering her.
 */
export function frame(e, features, now) {
	const late = now - e.writtenAt > LATE_MS;
	const request = { op: "submit", requestId: e.id, source: "gui", text: e.text, whenBusy: late ? "followUp" : e.whenBusy };
	if (e.voice) request.voice = true;
	// A capture from the desk's field (as from the phone's widget): its own kind, or to an older daemon the old words.
	if (e.kind === "capture") {
		if (features.indexOf("capture") >= 0) {
			request.kind = "capture";
			if (e.where) request.where = e.where;
		}
		else request.text = `Add a TODO for me: ${e.text}`;
	}
	if (features.indexOf("written") >= 0) {
		request.writtenAt = e.writtenAt;
		request.sendingAt = now;
		if (ZONE.test(e.writtenZone)) request.writtenZone = e.writtenZone;
	}
	const pictures = e.files.filter((f) => f.picture);
	const files = e.files.filter((f) => !f.picture);
	if (pictures.length > 0) request.images = pictures.map((f) => ({ type: "image", data: f.data, mimeType: f.mimeType }));
	// Each picture's original checksum, in the same order, only to a daemon that reads it and only when one is known.
	const sources = pictures.map((f) => (typeof f.sha1 === "string" && SHA1.test(f.sha1) ? { sha1: f.sha1 } : null));
	if (features.indexOf("image-sources") >= 0 && sources.some((s) => s !== null)) request.imageSources = sources;
	if (files.length > 0) request.files = files.map((f) => ({ name: f.name, mimeType: f.mimeType, data: f.data }));
	return request;
}

/** The length of `text` in UTF-8, as it goes on the wire, without encoding it. */
export function utf8(text) {
	let n = 0;
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		if (c < 0x80) n += 1;
		else if (c < 0x800) n += 2;
		else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
			n += 4;
			i++;
		} else n += 3;
	}
	return n;
}

/** The frame's text, or a failure for one bigger than the connection takes, so it is passed over, not retried. */
export function encode(request, maxFrame) {
	const text = JSON.stringify(request);
	const size = utf8(text);
	if (size > maxFrame) {
		const mib = (n) => n / 1024 / 1024;
		return { failed: `too big to send: ${mib(size).toFixed(1)} MiB with its attachments, over the ${mib(maxFrame).toFixed(0)} MiB a message can be` };
	}
	return { text };
}

/**
 * How a frame on the live link bears on the attempt for `id`: the daemon's `unauthorized` frame refuses this device's
 * pairing (with or without a request id); `accepted` or an error for this id ends the attempt; anything else is not
 * this attempt's answer (null). A close without that frame, 4401 included, is only out of reach.
 */
export function answer(reply, id) {
	if (!reply || typeof reply !== "object") return null;
	if (reply.type === "error" && reply.code === "unauthorized") return { type: "refused", reason: String(reply.message ?? "not paired") };
	if (reply.requestId !== id) return null;
	if (reply.type === "accepted") return { type: "accepted", submissionId: Number(reply.submissionId) || 0 };
	if (reply.type === "error") return { type: "failed", reason: String(reply.message ?? "refused") };
	return null;
}

const pad = (n) => (n < 10 ? `0${n}` : `${n}`);
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function clock(ms) {
	const at = new Date(ms);
	return `${pad(at.getHours())}:${pad(at.getMinutes())}`;
}
function when(ms, now) {
	const at = new Date(ms);
	const today = new Date(now);
	const same = at.getFullYear() === today.getFullYear() && at.getMonth() === today.getMonth() && at.getDate() === today.getDate();
	return same ? clock(ms) : `${WEEKDAYS[at.getDay()]} ${clock(ms)}`;
}

/**
 * Where an entry stands, for the pending list at the foot of the chat, as the phone's Pending.kt says it: waiting ones
 * with their written time, a delivered one keeping its words, a failed one with why. Tombstones show nothing.
 */
export function status(e, now, flying = []) {
	// Sending only while this process has it on its way; one a crash left sending waits like any other.
	if (e.state === SENDING && flying.indexOf(e.id) >= 0) return "sending…";
	if (e.state === ACCEPTED) return `delivered ${clock(e.deliveredAt)}, waiting for June`;
	if (e.state === FAILED) return `not sent: ${e.error}`;
	if (e.state === QUEUED || e.state === SENDING) return `waiting for June · written ${when(e.writtenAt, now)}`;
	return "";
}

/** The entries the pending list shows, oldest first: all but tombstones, each with its words and what it can do. */
export function pending(list, now, flying) {
	return list
		.filter((e) => e.state !== DONE)
		.map((e) => ({
			id: e.id,
			text: e.text.trim() !== "" ? e.text : e.files.map((f) => f.name).join(", "),
			attached: e.files.length > 0 && e.text.trim() !== "" ? e.files.length : 0,
			status: status(e, now, flying),
			failed: e.state === FAILED,
			retry: e.state === FAILED,
			edit: callable(e, flying),
		}));
}

/** How many entries wait to go. */
export function waitingCount(list) {
	return list.filter((e) => waiting(e)).length;
}
