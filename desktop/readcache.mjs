// The desktop's read cache (Offline Stage 5), as the phone's ReadCache.kt keeps it: the last simple chat, the days list,
// up to seven past days opened online, the agenda and the agents board, so the strip and the boards read offline. One
// record per pairing (cache.sh, by ReadCache.qml), at most a week old and 2 MB. Each part keeps when it was fetched and
// the daemon's revision; on loading, nothing live shows (no spinner, no streaming cursor, no running tool).
//
// Never cached: detail items, June's private checks, tool output, terminals, search hits. When the daemon's `hidden`
// revision moves, the chat, the days list and every opened day go before anything else is kept, and a reply to a
// request made before it moved is not kept (ReadCache.qml's epoch). Only the daemon's explicit `unauthorized` frame
// deletes the cache; a restart, a timeout or a proxy error never does.
//
// Pure functions over plain objects, for QML's engine and Node: no Array.prototype.at, Object.hasOwn or object spread.

export const VERSION = 1;
export const MAX_BYTES = 2000000;
export const MAX_AGE = 7 * 24 * 3600000;
export const MAX_DAYS = 7;
export const PARTS = ["chat", "days", "agenda", "agents"];
const SIMPLE = ["user", "assistant", "tool", "shown", "note", "patter", "worker"];

/** A record for a pairing with nothing in it yet. */
export function empty() {
	return { version: VERSION, hidden: "" };
}

function clone(value) {
	return JSON.parse(JSON.stringify(value));
}

/** The view items a simple client shows, without live flags, tool output or June's private checks. */
export function simpleItems(items) {
	const out = [];
	for (const item of items ?? []) {
		if (!item || item.private === true || item.detail === true || SIMPLE.indexOf(item.kind) < 0) continue;
		if (item.kind === "tool" && item.status === "running") continue;
		const kept = clone(item);
		delete kept.output;
		if (kept.kind === "assistant") {
			// A reply still being written is kept as far as it got, without its cursor.
			kept.streaming = false;
			delete kept.thinking;
			delete kept.artContext;
			delete kept.artRequests;
			delete kept.alert;
		}
		out.push(kept);
	}
	return out;
}

/** The view state, idle: what she was doing then is not what she is doing now. */
export function idleState(state) {
	const s = state ?? {};
	return { running: false, background: 0, queued: 0, model: typeof s.model === "string" ? s.model : "", compacting: false, expression: typeof s.expression === "string" ? s.expression : "idle", following: 0 };
}

/** The agents board without readings that are live only: each clanker's and harness's quota battery, each host's too. */
export function simpleAgents(agents) {
	const kept = clone(agents ?? {});
	const hosts = Array.isArray(kept.hosts) ? kept.hosts : [];
	for (const rows of [kept.harnesses, kept.roster, ...hosts.map((h) => h && h.harnesses)]) {
		if (!Array.isArray(rows)) continue;
		for (const row of rows) if (row && typeof row === "object") delete row.battery;
	}
	return kept;
}

function sized(record) {
	return JSON.stringify(record).length;
}

function current(part, now) {
	const age = now - (part && typeof part.fetchedAt === "number" ? part.fetchedAt : 0);
	return age >= 0 && age < MAX_AGE;
}

/** Each part, and each opened day, at most a week since it was fetched. Null when nothing was too old. */
export function expire(record, now) {
	const out = clone(record);
	let changed = false;
	for (const name of PARTS) {
		if (out[name] !== undefined && !current(out[name], now)) {
			delete out[name];
			changed = true;
		}
	}
	const days = out.opened ?? {};
	for (const date of Object.keys(days)) {
		if (!current(days[date], now)) {
			delete days[date];
			changed = true;
		}
	}
	return changed ? out : null;
}

/**
 * The record within its bounds: at most seven opened days, the newest dates kept, and then at most MAX_BYTES of JSON,
 * shedding the oldest opened day first and then the part fetched longest ago. A part too large alone never stays.
 */
export function bound(record) {
	const out = clone(record);
	out.version = VERSION;
	const days = out.opened ?? {};
	const dates = Object.keys(days).sort();
	while (dates.length > MAX_DAYS) delete days[dates.shift()];
	// JSON length counts UTF-16 units; the daemon's text is mostly ASCII, and cache.sh refuses a file over its own bound.
	while (sized(out) > MAX_BYTES && dates.length > 0) delete days[dates.shift()];
	const parts = PARTS.filter((p) => out[p] !== undefined).sort((a, b) => (out[a].fetchedAt ?? 0) - (out[b].fetchedAt ?? 0));
	while (sized(out) > MAX_BYTES && parts.length > 0) delete out[parts.shift()];
	if (Object.keys(days).length === 0) delete out.opened;
	return out;
}

/** The record with `name` (chat, days, agenda or agents) fetched now at `revision`, within bounds. */
export function keep(record, name, value, revision, now) {
	const out = clone(record);
	out[name] = { fetchedAt: now, revision: revision ?? "", value };
	return bound(out);
}

/** The record with a past day's items as opened now. */
export function keepDay(record, date, items, now) {
	const out = clone(record);
	if (!out.opened) out.opened = {};
	out.opened[date] = { fetchedAt: now, revision: "", value: simpleItems(items) };
	return bound(out);
}

/**
 * The record after the daemon said its hidden revision is `hidden`: unchanged when it matches; else the chat, the days
 * list and every opened day go, since any of them may hold what is hidden now. Null when nothing changed.
 */
export function reconcile(record, hidden) {
	const revision = typeof hidden === "string" ? hidden : "";
	if ((record.hidden ?? "") === revision) return null;
	const out = clone(record);
	delete out.chat;
	delete out.days;
	delete out.opened;
	out.hidden = revision;
	return out;
}

/**
 * The disk's record (`disk`, already reconciled with this link's hidden revision) with what was kept while it loaded
 * (`fresh`) over it: each part and each opened day that `fresh` holds is newer than the disk's. The hidden revision is
 * the disk's, which the reconcile set. Within bounds.
 */
export function merge(disk, fresh) {
	const out = clone(disk);
	for (const name of PARTS) if (fresh[name] !== undefined) out[name] = clone(fresh[name]);
	const days = fresh.opened ?? {};
	for (const date of Object.keys(days)) {
		if (!out.opened) out.opened = {};
		out.opened[date] = clone(days[date]);
	}
	return bound(out);
}

/** The record as saved. */
export function serialize(record) {
	return JSON.stringify(bound(record));
}

/** What cache.sh load printed, expired as of `now`; none, damaged or another version is an empty record. */
export function parse(text, now) {
	let record;
	try {
		record = JSON.parse(String(text).trim().replace(/"EVAL"/g, '"LOOK"'));
	} catch (e) {
		return empty();
	}
	if (!record || typeof record !== "object" || record.version !== VERSION) return empty();
	if (typeof record.hidden !== "string") record.hidden = "";
	return expire(record, now) ?? record;
}

/** Whether the record holds anything to read. */
export function hasReads(record) {
	return PARTS.some((p) => record[p] !== undefined) || Object.keys(record.opened ?? {}).length > 0;
}

/** The cached chat as a view (strip.mjs applyView's shape), idle, or null when none is kept. */
export function view(record) {
	const chat = record.chat;
	if (!chat || !chat.value) return null;
	return { items: simpleItems(chat.value.items), state: idleState(chat.value.state), earlier: true };
}

/** The cached days list ({ days, today }), or null. */
export function days(record) {
	const d = record.days;
	return d && d.value && Array.isArray(d.value.days) ? { days: d.value.days, today: String(d.value.today ?? "") } : null;
}

/** A past day opened online, its items, or null when it was never opened here or has expired. */
export function day(record, date) {
	const d = (record.opened ?? {})[date];
	return d && Array.isArray(d.value) ? d.value : null;
}

/** When the newest read in the record was fetched, 0 for none. */
export function fetchedAt(record) {
	let at = 0;
	for (const name of PARTS) if (record[name] && record[name].fetchedAt > at) at = record[name].fetchedAt;
	return at;
}

const pad = (n) => (n < 10 ? `0${n}` : `${n}`);
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Sat 14:32", local. */
export function asOf(ms) {
	const at = new Date(ms);
	return `${WEEKDAYS[at.getDay()]} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/**
 * The masthead's line while not connected: a refused pairing first, with what waits to send; then what was read when;
 * then the honest empty state.
 */
export function offlineLine(o) {
	const waiting = o.waiting > 0 ? (o.waiting === 1 ? "1 message waiting" : `${o.waiting} messages waiting`) : "";
	if (o.refused) return `pairing needed${waiting ? `; ${waiting}` : ""}`;
	const head = o.fetchedAt > 0 ? `offline · as of ${asOf(o.fetchedAt)}` : o.everLinked ? `reconnecting to ${o.host}…` : waiting ? "Not connected to June yet" : "Not connected to June yet; nothing saved on this device";
	return waiting ? `${head} · ${waiting}` : head;
}
