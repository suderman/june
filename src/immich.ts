// Recognize faces in a byte-identical asset already in the user's Immich library. The search sends a checksum
// only, and names come from Immich's existing face assignments. A watch pings the server so lookups can skip it
// while it is down. The checksum is of the original file a client read before shrinking the picture, when the client
// sent one (submit's `imageSources`), else of the attached bytes.
import { createHash } from "node:crypto";
import { Worker } from "node:worker_threads";
import { writeFileSync } from "node:fs";
import type { ImageContent } from "@earendil-works/pi-ai";

export type Immich = { url: string; key: string };

/** The Immich server from the environment, or undefined when it is not configured. */
export function immichFrom(env: Readonly<Record<string, string | undefined>>): Immich | undefined {
	const url = env.IMMICH_URL?.trim().replace(/\/+$/, "");
	const key = env.IMMICH_API_KEY?.trim();
	return url && key ? { url, key } : undefined;
}

/** The photo's exact match in the library and its metadata. */
export type Original = { takenAt: string; place?: string; albums: string[] };
/** What a scan found: named people, how many faces it could not name, and the original if found. */
export type Seen = { names: string[]; unknown: number; original?: Original; event?: EventHint };
export type EventHint = { takenAt: string; place: string };

export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function photoText(value: unknown): string | undefined {
	if (typeof value !== "string" || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)) return undefined;
	if (/^\p{White_Space}*$/u.test(value)) return "";
	// Joiners and other format characters can be meaningful within international text.
	if (/[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{M}\u2800]/u.test(value)) return value.trim();
}

export function captureTimestamp(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const day = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.exec(value)?.[1];
	if (!day) return undefined;
	// Validate the calendar day before applying the offset, since Date rolls some invalid days forward.
	const midnight = new Date(`${day}T00:00:00.000Z`);
	if (!Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== day) return undefined;
	const instant = new Date(value);
	return Number.isFinite(instant.getTime()) ? instant.toISOString() : undefined;
}

const SHA1_HEX = /^[0-9a-f]{40}$/;

/**
 * Each image's source checksum from a submit's `imageSources`, as Immich's base64 SHA-1, or undefined where there is
 * none. An absent field is no sources. A field that is not one null or `{ sha1 }` per image throws, and the caller then
 * looks up the attached bytes as for a client that sent none, so a damaged field never pairs a photo with another's.
 */
export function imageSources(value: unknown, count: number): (string | undefined)[] {
	if (value === undefined) return Array.from({ length: count }, () => undefined);
	if (!Array.isArray(value) || value.length !== count) throw new Error("imageSources must have one entry per image");
	return value.map((source) => {
		if (source === null) return undefined;
		if (typeof source !== "object" || Array.isArray(source) || Object.keys(source).length !== 1 || typeof source.sha1 !== "string" || !SHA1_HEX.test(source.sha1)) {
			throw new Error("imageSources entries must be null or { sha1 } with 40 lowercase hex digits");
		}
		return Buffer.from(source.sha1, "hex").toString("base64");
	});
}

/**
 * Look up one exact match. A face lookup failure can still return verified capture metadata. `source` is the original
 * file's checksum (from imageSources); without it the attached bytes are looked up.
 */
export async function scan(
	immich: Immich,
	image: ImageContent,
	options: { fetch?: typeof fetch; warn?: (error: Error) => void; source?: string; visual?: VisualLookup } = {},
): Promise<Seen | undefined> {
	const get = options.fetch ?? fetch;
	const read = async (path: "/search/metadata" | `/faces?id=${string}`, body?: string) => {
		const method = body === undefined ? "GET" : "POST";
		const where = `Immich ${method} ${path.split("?")[0]}`;
		let response: Response;
		try {
			response = await get(`${immich.url}/api${path}`, {
				method,
				redirect: "error",
				headers: { "x-api-key": immich.key, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) },
				body,
				signal: AbortSignal.timeout(10_000),
			});
		} catch (error) {
			throw new Error(`${where}: ${failure(error, "request failed")}`);
		}
		if (response.redirected) throw new Error(`${where}: redirected response`);
		if (response.status !== 200) throw new Error(`${where}: HTTP ${response.status}`);
		let text: string;
		try {
			text = await response.text();
		} catch (error) {
			throw new Error(`${where}: ${failure(error, "response read failed")}`);
		}
		return readJson(text);
	};
	let original: Original | undefined;
	try {
		const checksum = options.source ?? createHash("sha1").update(Buffer.from(image.data, "base64")).digest("base64");
		const found = await read("/search/metadata", JSON.stringify({
			filter: { checksum: { eq: checksum }, trashedAt: { eq: null }, type: { eq: "IMAGE" } },
			size: 2,
			withExif: true,
		}));
		// Immich v4 dropped total; a v3 server's must still agree.
		const { items, count, total = count, nextPage, nextCursor } = found?.assets ?? {};
		if (!Array.isArray(items) || count !== items.length || (nextCursor !== null && typeof nextCursor !== "string")) {
			throw new Error("Immich metadata search: invalid result");
		}
		if (count === 0 && nextPage === null && nextCursor === null && total === 0 && options.visual) {
			// Failure of the optional index must never take the checksum service down.
			const event = await options.visual(image).catch(() => undefined);
			return { names: [], unknown: 0, ...(event ? { event } : {}) };
		}
		if (count !== 1 || nextPage != null || nextCursor != null) return { names: [], unknown: 0 };
		const asset = items[0];
		const id = asset?.id;
		if (typeof id !== "string" || !UUID_V4.test(id) || asset.checksum !== checksum || asset.isTrashed !== false || asset.visibility === "locked" || asset.type !== "IMAGE") {
			throw new Error("Immich metadata search: result does not match the requested photo");
		}

		// The identity-checked search result already contains EXIF. Immich's album GET updates thumbnails.
		const takenAt = captureTimestamp(asset.exifInfo?.dateTimeOriginal ?? asset.fileCreatedAt);
		if (takenAt) {
			const place = [asset.exifInfo?.city, asset.exifInfo?.state, asset.exifInfo?.country].map(photoText).filter(Boolean).join(", ");
			original = { takenAt, ...(place ? { place } : {}), albums: [] };
		}
		const faces: unknown = await read(`/faces?id=${id}`);
		if (!Array.isArray(faces)) throw new Error("Immich face lookup: invalid result");
		const faceIds = new Set<string>();
		const names = new Set<string>();
		let unknown = 0;
		for (const face of faces) {
			const faceId = typeof face?.id === "string" ? face.id.toLowerCase() : "";
			if (!UUID_V4.test(faceId) || faceIds.has(faceId)) {
				throw new Error("Immich face lookup: invalid or repeated face ID");
			}
			faceIds.add(faceId);
			const name = face.person === null ? "" : photoText(face.person?.name);
			if (name === undefined) throw new Error("Immich face lookup: invalid person record");
			if (name) names.add(name);
			else unknown++;
		}
		// Immich reports positions in its edited view, which can differ from the attachment.
		return { names: [...names].sort(), unknown, ...(original ? { original } : {}) };
	} catch (error) {
		options.warn?.(error as Error);
		return original ? { names: [], unknown: 0, original } : undefined;
	}
}

/**
 * What kind of transport or body-read failure this was, from a fixed list. The error's own text is never used: it reaches
 * the daemon's log, and an error raised while reading or relaying a response can quote what it carried.
 */
function failure(error: unknown, otherwise: string): string {
	try {
		const { name, cause } = (error ?? {}) as { name?: unknown; cause?: { message?: unknown } };
		if (name === "TimeoutError") return "timed out";
		if (name === "AbortError") return "aborted";
		// Native fetch's refusal under redirect: "error" (Node 22 and 24).
		if (cause?.message === "unexpected redirect") return "redirect refused";
	} catch {
		// A thrown value whose properties throw is classified no further.
	}
	return otherwise;
}

export function readJson(text: string): any {
	// JSON.parse's errors quote the text around the fault, which can hold a checksum or other response content, and
	// they reach the daemon's log; so each failure here gets a fixed message.
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		throw new Error("Immich response is not valid JSON");
	}
	// JSON.parse keeps the last repeated key, including on the nested asset with the ID and checksum.
	const objects: Set<string>[] = [];
	for (const [token, key] of text.matchAll(/("(?:[^"\\]|\\.)*")\s*:?|[{}]/g)) {
		if (token === "{") objects.push(new Set());
		else if (token === "}") objects.pop();
		else if (token.endsWith(":")) {
			const keys = objects.at(-1)!;
			// The whole text parsed above, so each of its keys parses too.
			const name = JSON.parse(key);
			if (keys.has(name)) throw new Error("Immich response has repeated JSON fields");
			keys.add(name);
		}
	}
	return value;
}

/** When a photo was taken, in local time: "today at 19:42", "yesterday at 13:16", or "on Wednesday, 2026-11-11 at 13:16". */
export function takenWhen(iso: string, now = new Date()): string {
	const at = new Date(iso);
	const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
	const time = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
	const days = Math.round((day(now) - day(at)) / 86_400_000);
	if (days === 0) return `today at ${time}`;
	if (days === 1) return `yesterday at ${time}`;
	const date = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
	return `on ${at.toLocaleDateString("en-CA", { weekday: "long" })}, ${date} at ${time}`;
}

/** The lines June reads beside a photo, or undefined when the scan failed or found nothing. */
export function seenNote(seen: Seen | undefined, user: string, which?: number, now = new Date()): string | undefined {
	if (seen === undefined) return undefined;
	const where = which === undefined ? "this photo" : `photo ${which}`;
	if (seen.event) {
		return `[Tentative context for ${where}: similar library photos with a recorded city were taken ${takenWhen(seen.event.takenAt, now).replace(" at ", " around ")} in ${seen.event.place}. This may be a different event. Do not identify people or a specific photo from this suggestion.]`;
	}
	const faces = (n: number) => (n === 1 ? "one face" : `${n} faces`);
	const lines: string[] = [];
	if (seen.names.length > 0) {
		const names = seen.names.length === 1 ? seen.names[0] : `${seen.names.slice(0, -1).join(", ")} and ${seen.names.at(-1)}`;
		const rest = seen.unknown === 0 ? "" : `, plus ${faces(seen.unknown)} it does not know`;
		lines.push(`[${user}'s photo library recognized in ${where}: ${names}${rest}.]`);
	} else if (seen.unknown > 0) lines.push(`[${user}'s photo library found ${faces(seen.unknown)} in ${where} that it does not know.]`);
	if (seen.original) {
		const { takenAt, place, albums } = seen.original;
		const album = albums.length === 0 ? "" : `, in ${albums.length === 1 ? "the album" : "the albums"} ${albums.map((name) => `"${name}"`).join(", ")}`;
		lines.push(`[The library matched this photo to one taken ${takenWhen(takenAt, now)}${place ? ` in ${place}` : ""}${album}.]`);
	}
	return lines.length ? lines.join("\n") : undefined;
}

export type ImmichWatch = { up(): boolean; down(error: Error): void; stop(): void };

/**
 * Whether Immich answered its last ping, checked now and every `everyMs`, with the result written to `file` for a
 * person to read. A scan that fails marks it down at once, so later photos skip it until a ping succeeds again. Until
 * the first ping answers it counts as down, which costs at most the names on a photo sent in the first second.
 */
export function watchImmich(immich: Immich, options: { file: string; observed?: (up: boolean, scan: boolean) => void; everyMs?: number; fetch?: typeof fetch; warn?: (error: Error) => void }): ImmichWatch {
	const get = options.fetch ?? fetch;
	let up = false;
	const record = (ok: boolean, error?: string, scan = false) => {
		options.observed?.(ok, scan);
		up = ok;
		try {
			writeFileSync(options.file, `${JSON.stringify({ up: ok, url: immich.url, checkedAt: new Date().toISOString(), ...(error ? { error } : {}) })}\n`);
		} catch (failure) {
			options.warn?.(failure as Error);
		}
	};
	const ping = async () => {
		try {
			const response = await get(`${immich.url}/api/server/ping`, { redirect: "error", signal: AbortSignal.timeout(5_000) });
			if (response.redirected) throw new Error("Redirected response");
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			record(true);
		} catch (error) {
			record(false, (error as Error).message);
		}
	};
	void ping();
	const timer = setInterval(() => void ping(), options.everyMs ?? 5 * 60_000);
	timer.unref?.();
	return { up: () => up, down: (error) => record(false, error.message, true), stop: () => clearInterval(timer) };
}

type VisualLookup = (image: ImageContent) => Promise<EventHint | undefined>;
export type IndexState = "building" | "ready" | "unavailable" | "forbidden";

/** Keep decoding, indexing and comparison off the daemon thread. Never queue behind another photo or a rebuild. */
export function visualIndex(server: Immich, report: (state: IndexState) => void) {
	let ready = false;
	let pending: ((hint?: EventHint) => void) | undefined;
	let worker: Worker | undefined;
	function stop() {
		ready = false;
		pending?.();
		void worker?.terminate();
		worker = undefined;
	}
	try {
		worker = new Worker(new URL("./immich-visual.ts", import.meta.url), { workerData: server, stderr: true, stdout: true });
		worker.on("message", ({ state, hint }: { state?: IndexState; hint?: EventHint }) => {
			if (!worker) return;
			if (state) {
				ready = state === "ready";
				report(state);
			} else pending?.(hint);
		});
		worker.on("error", () => {});
		worker.on("exit", () => {
			if (worker) report("unavailable");
			stop();
		});
		worker.unref();
	} catch {
		report("unavailable");
	}
	const lookup: VisualLookup = async (image) => {
		if (!ready || pending || image.data.length > 12_000_000) return;
		return new Promise((resolve) => {
			const timer = setTimeout(() => {
				report("unavailable");
				stop();
			}, 3500);
			pending = (hint) => {
				clearTimeout(timer);
				pending = undefined;
				resolve(hint);
			};
			worker!.postMessage(image.data);
		});
	};
	return { lookup, stop };
}
