// This day in earlier years, for a lull on Workshop Radio (Jon, 2026-12-30): what the user's journal says of it, and one of
// the photos they took on it. The journal is an Org file for each day, YEAR/MONTH/YEAR-MONTH-DAY.org; years join in as they
// are written. Photos come from Immich by the day they were taken. The picture goes to the user's own screens and never to
// a model, which is told only when and where it was taken and which of the people Immich knows are in it.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { type Immich, photoText, UUID_V4 } from "./immich.ts";

/** A photo by its ID in the library. */
export type Photo = { id: string; people: string[]; place?: string };
export type Then = { year: number; text?: string; photo?: Photo };

const two = (n: number) => String(n).padStart(2, "0");
/** The words of a day's PAGE: neither its heading, nor what it was made from, nor the notes to that. */
export function wordsOf(page: string): string {
	const body = page.split(/^\*\* /m)[0]!.split(/^\[fn:/m)[0]!;
	return body.split("\n").filter((l) => !/^\s*(\*+ |#\+|:|#\s)/.test(l)).join("\n").replace(/\s*\[fn:[^\]]*\]/g, "").replace(/\[\[[^\]]*\]\[([^\]]*)\]\]/g, "$1").replace(/\[\[[^\]]*\]\]/g, "").replace(/\s+/g, " ").trim();
}
/** What the journal in DIR says of the day AT in the years before, by year. */
export async function journalOf(dir: string, at: Date): Promise<Map<number, string>> {
	const out = new Map<number, string>(), month = two(at.getMonth() + 1), day = two(at.getDate());
	for (const name of await readdir(dir).catch(() => [])) {
		if (!/^\d{4}$/.test(name) || Number(name) >= at.getFullYear()) continue;
		const text = wordsOf(await readFile(join(dir, name, month, `${name}-${month}-${day}.org`), "utf8").catch(() => ""));
		if (text !== "") out.set(Number(name), text);
	}
	return out;
}

/** How telling a photo is: one marked as a favourite, then one with people Immich knows, then one it knows the place of. */
const worth = (p: { favourite: boolean; photo: Photo }) => (p.favourite ? 4 : 0) + (p.photo.people.length > 0 ? 2 : 0) + (p.photo.place ? 1 : 0);
/** One photo of the day AT in YEAR, the same one all day, none where there is none that a camera took. */
export async function photoOf(immich: Immich, year: number, at: Date, get: typeof fetch = fetch): Promise<Photo | undefined> {
	const from = new Date(year, at.getMonth(), at.getDate()), to = new Date(year, at.getMonth(), at.getDate() + 1);
	// The 29th of February comes one year in four.
	if (from.getDate() !== at.getDate()) return undefined;
	const response = await get(`${immich.url}/api/search/metadata`, {
		method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
		headers: { "x-api-key": immich.key, accept: "application/json", "content-type": "application/json" },
		body: JSON.stringify({ filter: { takenAt: { gte: from.toISOString(), lt: to.toISOString() }, trashedAt: { eq: null }, type: { eq: "IMAGE" } }, size: 200, withExif: true, withPeople: true }),
	});
	if (response.status !== 200) throw new Error(`Immich photos of a day: HTTP ${response.status}`);
	const items = ((await response.json()) as { assets?: { items?: unknown } } | undefined)?.assets?.items;
	if (!Array.isArray(items)) throw new Error("Immich photos of a day: invalid result");
	const good = items.flatMap((a) => {
		const people = Array.isArray(a?.people) ? [...new Set<string>(a.people.filter((p: any) => p?.isHidden !== true).flatMap((p: any) => photoText(p?.name) || []))] : [], place = photoText(a?.exifInfo?.city);
		// Neither a screenshot nor a picture somebody sent, unless it has someone they know in it.
		if (typeof a?.id !== "string" || !UUID_V4.test(a.id) || a.isTrashed === true || a.visibility !== "timeline" || /screen.?shot/i.test(String(a.originalFileName ?? "")) || (people.length === 0 && !a.exifInfo?.make)) return [];
		return [{ favourite: a.isFavorite === true, photo: { id: a.id.toLowerCase(), people, ...(place ? { place } : {}) } as Photo }];
	});
	const best = good.sort((a, b) => worth(b) - worth(a) || (a.photo.id < b.photo.id ? -1 : 1))[0];
	return best?.photo;
}

/** Which years come first: last year, then those the journal tells of, then the round ones, then the rest from the latest. */
const order = (then: Then, year: number) => { const years = year - then.year; return years === 1 ? 0 : then.text ? 1 : years % 10 === 0 ? 2 : years % 5 === 0 ? 3 : 4; };
/**
 * This day in the years before, looked up once a day; JOURNAL is its folder. A photo is given out by `picture` only when it
 * is one of those that were found, or KNOWN from what was on the air.
 */
export function createThrowbacks({ journal, immich, warn, fetch: get = fetch, back = 30 }: { journal: string; immich?: Immich; warn: (error: Error) => void; fetch?: typeof fetch; /** How many years photos are looked for. */ back?: number }) {
	let held: { day: string; until: number; all: Promise<Then[]>; photos: Map<number, Photo>; /** Years whose look-up failed. */ left: number[] } | undefined;
	const seen = new Set<string>();
	const look = async (now: Date, held: { until: number; photos: Map<number, Photo>; left: number[] }): Promise<Then[]> => {
		const words = await journalOf(journal, now), { photos } = held, years = !immich ? [] : held.left.length > 0 ? held.left : Array.from({ length: back }, (_, n) => now.getFullYear() - 1 - n), missed = new Set(years);
		// A few at a time, as the library is a household's. One that fails is asked for again soon, and when all do nothing more is asked now.
		let failed = 0;
		for (let i = 0, before = -1; i < years.length && failed - before < 5; i += 5) {
			before = failed;
			await Promise.all(years.slice(i, i + 5).map(async (year) => {
				try { const photo = await photoOf(immich!, year, now, get); missed.delete(year); if (photo) { photos.set(year, photo); seen.add(photo.id); } else photos.delete(year); } catch (error) { if (failed++ === 0) warn(error as Error); }
			}));
		}
		held.left = [...missed];
		if (failed > 0) held.until = Math.min(held.until, now.getTime() + 10 * 60_000);
		return [...new Set([...words.keys(), ...photos.keys()])].map((year): Then => ({ year, ...(words.has(year) ? { text: words.get(year)! } : {}), ...(photos.has(year) ? { photo: photos.get(year)! } : {}) }))
			.sort((a, b) => order(a, now.getFullYear()) - order(b, now.getFullYear()) || b.year - a.year);
	};
	return {
		/** Looked up again every few hours, as a year may have been written meanwhile. */
		then(now = Date.now()): Promise<Then[]> {
			const day = new Date(now).toDateString();
			if (held?.day !== day || now > held.until) { const same = held?.day === day ? held : undefined; held = { day, until: now + 4 * 3_600_000, all: Promise.resolve([]), photos: new Map(same?.photos), left: same?.left ?? [] }; held.all = look(new Date(now), held); }
			return held.all;
		},
		async picture(id: string, known: (id: string) => boolean = () => false): Promise<Buffer | undefined> {
			if (!immich || !UUID_V4.test(id) || !(seen.has(id) || known(id))) return undefined;
			const response = await get(`${immich.url}/api/assets/${id}/thumbnail?size=preview`, { redirect: "error", headers: { "x-api-key": immich.key }, signal: AbortSignal.timeout(10_000) });
			return response.status === 200 && (response.headers.get("content-type") ?? "").startsWith("image/jpeg") ? Buffer.from(await response.arrayBuffer()) : undefined;
		},
	};
}
