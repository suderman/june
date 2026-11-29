// When a message was written, beside when June received it (see "Offline clients: the daemon contract" in docs/architecture.org). A client
// that queued a message offline sends its device's times with the submit; the daemon checks only their types, estimates
// the written time from them, and never refuses a message for a wrong clock: an impossible estimate is marked uncertain.

/** Received more than this after it was written, a message is late and says so. */
export const LATE_MS = 2 * 60_000;
/** A skew correction larger than this leaves the estimate uncertain. */
export const MAX_CORRECTION_MS = 12 * 3_600_000;

/**
 * The device's times, as sent: when the user pressed Send or Add (`writtenAt`, epoch ms, in `writtenZone`), how long ago
 * that was by a monotonic clock (`age`, ms), and the device's clock as it sent this attempt (`sendingAt`, epoch ms).
 */
export type Clock = { writtenAt?: number; writtenZone?: string; age?: number; sendingAt?: number };

/** The written time June keeps: the estimate, her own receipt time, the device's zone, and whether the clock was wrong. */
export type Written = { at: number; received: number; zone?: string; uncertain?: true };

const ZONE = /^[A-Za-z0-9_+\-\/]{1,64}$/;

/** The submit's clock fields, checked for type only; a field that is present and wrong throws. Raw times ahead of the daemon's are kept. */
export function readClock(request: Readonly<Record<string, unknown>>): Clock {
	const clock: Clock = {};
	for (const field of ["writtenAt", "age", "sendingAt"] as const) {
		const value = request[field];
		if (value === undefined) continue;
		if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${field} must be a finite number of milliseconds`);
		if (field === "age" && value < 0) throw new Error("age cannot be negative");
		clock[field] = value;
	}
	const zone = request.writtenZone;
	if (zone !== undefined) {
		if (typeof zone !== "string" || !ZONE.test(zone)) throw new Error("writtenZone must be a time zone name");
		clock.writtenZone = zone;
	}
	return clock;
}

/**
 * The written time, from `age` when the device sent one (a monotonic clock, so a wrong wall clock does not matter), or
 * else `writtenAt` corrected by the device's skew (`received - sendingAt`). Undefined without a written time. Uncertain
 * when the times are impossible (written after sending, or after receipt) or the correction is over MAX_CORRECTION_MS.
 */
export function estimate(clock: Clock, received: number): Written | undefined {
	let at: number;
	let uncertain = false;
	if (clock.age !== undefined) at = received - clock.age;
	else if (clock.writtenAt !== undefined) {
		if (clock.sendingAt !== undefined) {
			const skew = received - clock.sendingAt;
			at = clock.writtenAt + skew;
			uncertain = clock.writtenAt > clock.sendingAt || Math.abs(skew) > MAX_CORRECTION_MS;
		} else at = clock.writtenAt;
	} else return undefined;
	if (at > received || at < 0) uncertain = true;
	return { at, received, ...(clock.writtenZone ? { zone: clock.writtenZone } : {}), ...(uncertain ? { uncertain: true as const } : {}) };
}

/** A stored written time read back from a june.input entry's data; undefined for anything malformed. */
export function writtenOf(value: unknown): Written | undefined {
	const w = value as Partial<Written> | undefined;
	if (typeof w?.at !== "number" || typeof w.received !== "number") return undefined;
	return { at: w.at, received: w.received, ...(typeof w.zone === "string" ? { zone: w.zone } : {}), ...(w.uncertain === true ? { uncertain: true as const } : {}) };
}

export const isLate = (w: Written) => w.uncertain === true || w.received - w.at > LATE_MS;

const pad = (n: number) => String(n).padStart(2, "0");
const day = (at: Date) => `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
const weekday = (at: Date) => at.toLocaleDateString("en-CA", { weekday: "short" });
const clockTime = (at: Date) => `${pad(at.getHours())}:${pad(at.getMinutes())}`;

/** Local "Sat 09:12", with the date ("2026-11-28 Fri 09:12", as in an Org timestamp) when it is another day than `beside` or `full` asks. */
function when(ms: number, beside: number, full = false): string {
	const at = new Date(ms);
	return full || day(at) !== day(new Date(beside)) ? `${day(at)} ${weekday(at)} ${clockTime(at)}` : `${weekday(at)} ${clockTime(at)}`;
}

/** "40 min", "2 h 35 min", "3 d 2 h". */
export function lateBy(ms: number): string {
	const minutes = Math.max(0, Math.round(ms / 60_000));
	if (minutes < 60) return `${minutes} min`;
	if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
	const hours = Math.floor(minutes / 60);
	return `${Math.floor(hours / 24)} d${hours % 24 ? ` ${hours % 24} h` : ""}`;
}

/**
 * What the message's tag adds for June: for a late one "written Sat 09:12, received 11:47 (2 h 35 min late)"; for a
 * wrong clock "written time unknown (device clock was wrong), received 11:47"; for a capture its written time with the
 * date. Nothing for a message sent as it was written.
 */
export function writtenNote(w: Written | undefined, capture = false): string | undefined {
	if (w === undefined) return undefined;
	const received = clockTime(new Date(w.received));
	if (w.uncertain) return `written time unknown (device clock was wrong), received ${received}`;
	if (w.received - w.at > LATE_MS) return `written ${when(w.at, w.received, capture)}, received ${received} (${lateBy(w.received - w.at)} late)`;
	return capture ? `written ${when(w.at, w.received, true)}` : undefined;
}

/** A reader's label for a late message, "written Sat 09:12 · arrived 11:47"; undefined when it was not late. */
export function writtenLabel(w: Written | undefined): string | undefined {
	if (w === undefined || !isLate(w)) return undefined;
	const arrived = clockTime(new Date(w.received));
	return w.uncertain ? `written time unknown, device clock was wrong · arrived ${arrived}` : `written ${when(w.at, w.received)} · arrived ${arrived}`;
}
