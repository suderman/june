// This worker owns the whole visual index. Only state changes and tentative event hints leave it.
import { readFileSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import { initSync, PhotonImage, resize, SamplingFilter } from "@silvia-odwyer/photon/photon_rs.js";
import { captureTimestamp, type EventHint, type Immich, type IndexState, photoText, readJson, UUID_V4 } from "./immich.ts";

const server: Immich = workerData;
const port = parentPort!;
const report = (state: IndexState) => port.postMessage({ state });
const forbidden = new Error("forbidden");
const unavailable = new Error("unavailable");
const filter = { type: { eq: "IMAGE" }, trashedAt: { eq: null }, visibility: { in: ["timeline", "archive"] } };
// Only photos with a city can supply an event. Ask Immich for that catalog up front:
// an unlocated asset may have no renditions at all. Never skip failed reads within it.
// Burst and freshness searches still cover all eligible images, including unlocated ones.
const catalogFilter = { ...filter, city: { ne: null } };
const maxEntries = 100_000; // 32 × 32 RGB, at most 307.2 MB of fingerprint bytes per pass.

async function read(signal: AbortSignal, request: { search: object } | { id: string; size?: "thumbnail" | "preview" }) {
	const search = "search" in request;
	const size = search ? undefined : request.size;
	if (!search && !UUID_V4.test(request.id)) throw unavailable;
	const path = search ? "/search/metadata" : `/assets/${request.id}` + (size ? `/thumbnail?size=${size}&edited=false` : "");
	const response = await fetch(server.url + "/api" + path, {
		method: search ? "POST" : "GET",
		headers: { "x-api-key": server.key, ...(search ? { "content-type": "application/json" } : {}) },
		body: search ? JSON.stringify(request.search) : undefined,
		redirect: "error",
		signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
	});
	const limit = size === "thumbnail" ? 512_000 : 4_000_000;
	if (response.status !== 200 || response.redirected || !response.body || Number(response.headers.get("content-length")) > limit) {
		await response.body?.cancel();
		throw response.status === 403 ? forbidden : unavailable;
	}
	const chunks: Uint8Array[] = [];
	let bytes = 0;
	for await (const chunk of response.body) {
		if ((bytes += chunk.length) > limit) throw unavailable;
		chunks.push(chunk);
	}
	const data = Buffer.concat(chunks);
	return size ? data : readJson(new TextDecoder("utf8", { fatal: true }).decode(data));
}

type Stamp = { id: string; updatedAt: string; thumbhash: string | null };
type Entry = Stamp & { pixels: Uint8Array };
function stamp(asset: any): Stamp {
	const { id, updatedAt, thumbhash, visibility, isTrashed, type } = asset;
	if (typeof id !== "string" || !UUID_V4.test(id) || !captureTimestamp(updatedAt) ||
		!(thumbhash === null || (typeof thumbhash === "string" && thumbhash.length <= 128)) ||
		isTrashed !== false || type !== "IMAGE" || !filter.visibility.in.includes(visibility)) throw unavailable;
	return { id: id.toLowerCase(), updatedAt, thumbhash };
}

function unchanged(a: Stamp, b: Stamp) {
	return a.id === b.id && a.updatedAt === b.updatedAt && a.thumbhash === b.thumbhash;
}

async function page(signal: AbortSignal, options: object) {
	// Immich v4 dropped total; a v3 server's must still agree.
	const { items, count, total = count, nextCursor, nextPage } = (await read(signal, { search: { size: 250, filter, ...options } })).assets;
	if (!Array.isArray(items) || count !== items.length || total !== count || count > 250 || nextPage !== null ||
		(nextCursor !== null && (!count || typeof nextCursor !== "string" || !nextCursor || nextCursor.length > 1024))) throw unavailable;
	return { items, nextCursor };
}

// Only decode bounded, single-frame camera/client JPEG, PNG and lossy WebP inputs.
function dimensions(data: Buffer): [number, number] {
	if (data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP") {
		// Immich tags renditions with an ICC profile. In extended WebP the VP8 frame
		// follows the canvas and profile chunks. Bound the actual frame as well.
		let canvas: [number, number] | undefined;
		for (let i = 12; i + 8 <= data.length;) {
			const chunk = data.toString("latin1", i, i + 4);
			const length = data.readUInt32LE(i + 4);
			i += 8;
			if (i + length > data.length) throw unavailable;
			if (chunk === "VP8X") {
				if (length !== 10 || data[i] & 2 || canvas) throw unavailable;
				canvas = [data.readUIntLE(i + 4, 3) + 1, data.readUIntLE(i + 7, 3) + 1];
			} else if (chunk === "VP8 ") {
				const width = data.readUInt16LE(i + 6) & 16383;
				const height = data.readUInt16LE(i + 8) & 16383;
				if (canvas && (width !== canvas[0] || height !== canvas[1])) throw unavailable;
				return [width, height];
			} else if (!["ICCP", "EXIF", "XMP ", "ALPH"].includes(chunk)) throw unavailable;
			i += length + length % 2;
		}
	}
	if (data.readUInt32BE(0) === 0x89504e47 && data.toString("ascii", 12, 16) === "IHDR") {
		return [data.readUInt32BE(16), data.readUInt32BE(20)];
	}
	if (data.readUInt16BE(0) === 0xffd8) {
		for (let i = 2; data[i] === 255; i += 2 + data.readUInt16BE(i + 2)) {
			const marker = data[i + 1];
			if (marker === 0xc0 || marker === 0xc2) return [data.readUInt16BE(i + 7), data.readUInt16BE(i + 5)];
			if (marker === 0xda || data.readUInt16BE(i + 2) < 2) break;
		}
	}
	throw unavailable;
}

function pixels(data: Buffer, side: number) {
	const [width, height] = dimensions(data);
	if (Math.min(width, height) < (side === 32 ? 1 : 64) || width * height > 8_000_000 || Math.max(width, height) > 5000) throw unavailable;
	const image = PhotonImage.new_from_byteslice(data);
	try {
		if (image.get_width() !== width || image.get_height() !== height) throw unavailable;
		const scaled = resize(image, side, side, SamplingFilter.Triangle);
		try {
			const rgba = scaled.get_raw_pixels();
			const rgb = new Uint8Array(side * side * 3);
			for (let i = 0, j = 0; i < rgba.length; i += 4) {
				if (rgba[i + 3] !== 255) {
					// Transparent library art can be indexed but never verify such a preview.
					if (side !== 32) throw unavailable;
					j += 3;
					continue;
				}
				rgb[j++] = rgba[i];
				rgb[j++] = rgba[i + 1];
				rgb[j++] = rgba[i + 2];
			}
			return rgb;
		} finally { scaled.free(); }
	} finally { image.free(); }
}

// Full-frame copies only. Keep every plausible neighbour, with no top-k tie breaker.
function close(a: Uint8Array, b: Uint8Array) {
	let error = 0;
	for (let i = 0; i < a.length; i++) {
		error += Math.abs(a[i] - b[i]);
		if (error > 14 * a.length) return false;
	}
	return true;
}

// At preview resolution require low RGB error even locally, and matching detail spread
// across the frame. Flat sky, snow and a single sharp logo provide too little evidence.
function similar(a: Uint8Array, b: Uint8Array) {
	let textured = 0, error = 0;
	for (let y = 0; y < 192; y += 24) {
		for (let x = 0; x < 192; x += 24) {
			let block = 0, aa = 0, bb = 0, ab = 0;
			for (let row = y; row < y + 24; row++) {
				for (let col = x; col < x + 24; col++) {
					const i = 3 * (192 * row + col);
					for (let channel = i; channel < i + 3; channel++) block += Math.abs(a[channel] - b[channel]);
					if (col === x || row === y) continue;
					const green = i + 1;
					const da = 2 * a[green] - a[green - 3] - a[green - 192 * 3];
					const db = 2 * b[green] - b[green - 3] - b[green - 192 * 3];
					aa += da * da;
					bb += db * db;
					ab += da * db;
				}
			}
			if (block > 18 * 24 * 24 * 3) return false;
			error += block;
			if (Math.min(aa, bb) > 64 * 23 * 23 && ab > 0.85 * Math.sqrt(aa * bb)) textured++;
		}
	}
	return textured >= 16 && error <= 5 * a.length;
}

// Immich cursors are offsets. A deletion during a long pass can silently skip the
// first asset on a later page, so confirm the complete membership before publishing.
async function* catalog(signal: AbortSignal) {
	const cursors = new Set<string>();
	const seen = new Set<string>();
	let cursor: string | undefined;
	do {
		const { items, nextCursor } = await page(signal, { filter: catalogFilter, cursor });
		for (const asset of items) {
			const current = stamp(asset);
			if (seen.has(current.id) || seen.size >= maxEntries) throw unavailable;
			seen.add(current.id);
			yield current;
		}
		cursor = nextCursor;
		if (cursor && cursors.has(cursor)) throw unavailable;
		if (cursor) cursors.add(cursor);
	} while (cursor);
}

let index = new Map<string, Entry>();
let started = 0;
let busy = false;
let ready = false;

async function rebuild(): Promise<void> {
	if (busy) {
		setTimeout(rebuild, 5000);
		return;
	}
	busy = true;
	ready = false;
	report("building");
	started = Date.now();
	const signal = AbortSignal.timeout(6 * 3600_000);
	const next = new Map<string, Entry>();
	try {
		for await (const current of catalog(signal)) {
			const id = current.id;
			const old = index.get(id);
			next.set(id, old && unchanged(old, current) ? old :
				{ ...current, pixels: pixels(await read(signal, { id, size: "thumbnail" }), 32) });
		}
		let confirmed = 0;
		for await (const current of catalog(signal)) {
			const entry = next.get(current.id);
			if (!entry || !unchanged(entry, current)) throw unavailable;
			confirmed++;
		}
		if (confirmed !== next.size) throw unavailable;
		index = next;
		ready = true;
		report("ready");
	} catch (error) {
		// Never serve a partial pass. Reuse successful downloads only after a fresh full pass.
		index = error === forbidden ? new Map() : next;
		report(error === forbidden ? "forbidden" : "unavailable");
	} finally {
		busy = false;
		setTimeout(rebuild, ready ? 3600_000 : 900_000);
	}
}

function context(asset: any): EventHint {
	const exif = asset.exifInfo;
	const takenAt = captureTimestamp(exif?.dateTimeOriginal);
	const parts = [exif?.city, exif?.state, exif?.country].map((value) => photoText(value ?? ""));
	if (!takenAt || !parts[0] || parts.some((part) => part === undefined || part.length > 100 || /[\[\]\p{Cf}]/u.test(part))) throw unavailable;
	return { takenAt, place: parts.filter(Boolean).join(", ") };
}

async function match(data: string, signal: AbortSignal): Promise<EventHint | undefined> {
	const bytes = Buffer.from(data, "base64");
	const query = pixels(bytes, 32);
	const candidates: Entry[] = [];
	for (const entry of index.values()) {
		if (close(query, entry.pixels)) candidates.push(entry);
		if (candidates.length > 12) return;
	}
	if (!candidates.length) return;
	const detail = pixels(bytes, 192);
	let verified = false;
	const events: EventHint[] = [];
	for (const entry of candidates) {
		const id = entry.id;
		const asset = await read(signal, { id });
		if (!unchanged(entry, stamp(asset))) return;
		// Even a weaker neighbour can veto a suggestion.
		events.push(context(asset));
		const preview = await read(signal, { id, size: "preview" });
		if (similar(detail, pixels(preview, 192))) verified = true;
	}
	if (!verified) return;
	const event = events[0];
	const time = Date.parse(event.takenAt);
	const takenAt = { gte: new Date(time - 60_000).toISOString(), lte: new Date(time + 60_000).toISOString() };
	const burst = await page(signal, { filter: { ...filter, takenAt }, withExif: true });
	if (burst.nextCursor) return;
	const remaining = new Set(candidates.map((entry) => entry.id));
	for (const asset of burst.items) {
		const current = stamp(asset);
		const entry = index.get(current.id);
		if (!entry || !unchanged(entry, current)) return;
		remaining.delete(current.id);
		events.push(context(asset));
	}
	if (remaining.size || events.some((other) => other.place !== event.place)) return;
	const times = events.map((other) => Date.parse(other.takenAt));
	if (Math.max(...times) - Math.min(...times) > 60_000) return;
	// A new or updated photo during or since the pass can hide a conflict.
	const changes = await page(signal, { filter: { ...filter, updatedAt: { gte: new Date(started - 5000).toISOString() } }, size: 1 });
	if (changes.items.length || changes.nextCursor) return;
	signal.throwIfAborted();
	return event;
}

initSync({ module: readFileSync(new URL(import.meta.resolve("@silvia-odwyer/photon/photon_rs_bg.wasm"))) });
port.on("message", async (data: string) => {
	if (busy || !ready || Date.now() - started > 24 * 3600_000) return port.postMessage({});
	busy = true;
	try {
		port.postMessage({ hint: await match(data, AbortSignal.timeout(2500)) });
	} catch {
		port.postMessage({});
	} finally {
		busy = false;
	}
});
void rebuild();
