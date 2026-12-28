import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { imageSources, immichFrom, scan, seenNote, takenWhen, visualIndex, watchImmich } from "../src/immich.ts";
import { TimelineFold } from "../src/timeline.ts";

const image = { type: "image" as const, data: Buffer.from("jpeg bytes").toString("base64"), mimeType: "image/jpeg" };
const checksum = "LuQJyTCFDNov86PxfG5Ao/+i3WA="; // SHA-1 of the fixture bytes, encoded as Immich returns it.
const immich = { url: "https://photos.test", key: "secret" };
const assetId = "11725156-99ee-4661-928f-6ad645292968";
const otherId = "d236f35d-6b08-4d84-a228-bbac359406c0";
const asset = { id: assetId, checksum, isTrashed: false, type: "IMAGE" };
const searchBody = { filter: { checksum: { eq: checksum }, trashedAt: { eq: null }, type: { eq: "IMAGE" } }, size: 2, withExif: true };
const empty = { names: [], unknown: 0 };

function face(number: number, name: string | null, boundingBoxX1: number) {
	return {
		id: `abe312f4-785d-4c31-a58f-${String(number).padStart(12, "0")}`,
		person: name === null ? null : { name },
		boundingBoxX1,
		boundingBoxX2: boundingBoxX1 + 40,
	};
}

/** A search result as Immich v4 sends it; v3 also sent a total, the page's own count. */
function matches(items: unknown[], nextCursor: string | null = null) {
	return { assets: { count: items.length, items, nextCursor, nextPage: null } };
}

function server(options: { search?: Response; faces?: Response } = {}) {
	const calls: { method: string; path: string; key: string | null; body?: BodyInit | null }[] = [];
	const fetch: typeof globalThis.fetch = async (input, init) => {
		const url = new URL(String(input));
		const path = url.pathname + url.search;
		const method = init?.method ?? "GET";
		calls.push({ method, path, key: new Headers(init?.headers).get("x-api-key"), body: init?.body });
		if (method === "POST" && path === "/api/search/metadata") return options.search ?? Response.json(matches([asset]));
		if (method === "GET" && path === `/api/faces?id=${assetId}`) return options.faces ?? Response.json([]);
		throw new Error(`Unexpected request: ${method} ${path}`);
	};
	return { calls, fetch };
}

test("immich is configured only with both its address and key", () => {
	assert.deepEqual(immichFrom({ IMMICH_URL: "https://photos.test/", IMMICH_API_KEY: " k " }), { url: "https://photos.test", key: "k" });
	assert.equal(immichFrom({ IMMICH_URL: "https://photos.test" }), undefined);
	assert.equal(immichFrom({ IMMICH_API_KEY: "k" }), undefined);
});

test("an exact checksum match uses its EXIF and already-recognized faces in one read each", async () => {
	const takenAt = "2020-05-17T02:13:05.000Z";
	const fake = server({
		search: Response.json(matches([{ ...asset, exifInfo: { dateTimeOriginal: takenAt, city: "Sundre", state: "Alberta" } }])),
		faces: Response.json([
			face(1, "Sam", 800),
			face(2, null, 400),
			face(3, " Mum ", 200),
			face(4, "Sam", 900),
			face(5, "  ", 300),
		]),
	});
	assert.deepEqual(await scan(immich, image, { fetch: fake.fetch }), {
		names: ["Mum", "Sam"], unknown: 2, original: { takenAt, place: "Sundre, Alberta", albums: [] },
	});
	assert.deepEqual(fake.calls, [
		{ method: "POST", path: "/api/search/metadata", key: "secret", body: JSON.stringify(searchBody) },
		{ method: "GET", path: `/api/faces?id=${assetId}`, key: "secret", body: undefined },
	]);
});

test("a client's source checksums are one null or 40-hex sha1 per image, as Immich's base64, and anything else is refused whole", () => {
	const hex = createHash("sha1").update("synthetic original").digest("hex");
	const b64 = createHash("sha1").update("synthetic original").digest("base64");
	assert.deepEqual(imageSources(undefined, 2), [undefined, undefined]);
	assert.deepEqual(imageSources([{ sha1: hex }, null], 2), [b64, undefined]);
	for (const bad of [null, "x", [], [{ sha1: hex }], [{ sha1: hex }, null, null], [{ sha1: hex.toUpperCase() }, null], [{ sha1: hex.slice(1) }, null], [{ sha1: `${hex}0` }, null], [{ sha1: b64 }, null], [{ sha1: hex, size: 1 }, null], [[hex], null], [hex, null], [{}, null], [undefined, null]]) {
		assert.throws(() => imageSources(bad, 2), /imageSources/, JSON.stringify(bad));
	}
});

test("an original's checksum is looked up instead of the resized attachment's, and only an asset with that checksum matches", async () => {
	const original = Buffer.from("synthetic 4032x3024 original the client read before shrinking it");
	const source = createHash("sha1").update(original).digest("base64");
	assert.notEqual(source, checksum, "the resized JPEG's digest differs from its original's");
	const takenAt = "2019-07-04T20:23:11.000Z";
	const found = { id: assetId, checksum: source, isTrashed: false, type: "IMAGE", exifInfo: { dateTimeOriginal: takenAt, city: "Sundre" } };
	const fake = server({ search: Response.json(matches([found])), faces: Response.json([face(1, "Sam", 10)]) });
	assert.deepEqual(await scan(immich, image, { fetch: fake.fetch, source }), { names: ["Sam"], unknown: 0, original: { takenAt, place: "Sundre", albums: [] } });
	assert.deepEqual(JSON.parse(String(fake.calls[0]!.body)), { ...searchBody, filter: { ...searchBody.filter, checksum: { eq: source } } });
	assert.equal(fake.calls.length, 2);

	// Immich answering with another photo, such as the resized copy's own checksum, gives nothing and reads no faces.
	for (const other of [{ ...found, checksum }, { ...found, checksum: source.toLowerCase() }]) {
		const warned: Error[] = [];
		const mismatch = server({ search: Response.json(matches([other])) });
		assert.equal(await scan(immich, image, { fetch: mismatch.fetch, source, warn: (e) => warned.push(e) }), undefined);
		assert.deepEqual(mismatch.calls.map((c) => c.path), ["/api/search/metadata"]);
		assert.match(String(warned[0]?.message), /does not match the requested photo/);
	}
	// A miss or two matches for the original give no note.
	for (const items of [[], [found, { ...found, id: otherId }]]) {
		const fake2 = server({ search: Response.json(matches(items)) });
		assert.deepEqual(await scan(immich, image, { fetch: fake2.fetch, source }), empty);
		assert.equal(fake2.calls.length, 1);
	}
});

test("face names carry no left-to-right claim when Immich mirrors an edit", async () => {
	const faces = [face(1, "Mum", 20), face(2, "Sam", 80), face(3, null, 190)];
	const mirrored = faces.map((row) => ({ ...row, boundingBoxX1: 300 - row.boundingBoxX2, boundingBoxX2: 300 - row.boundingBoxX1 })).reverse();
	for (const [isEdited, records] of [[false, faces], [true, mirrored]] as const) {
		const fake = server({ search: Response.json(matches([{ ...asset, isEdited }])), faces: Response.json(records) });
		const seen = await scan(immich, image, { fetch: fake.fetch });
		assert.deepEqual(seen, { names: ["Mum", "Sam"], unknown: 1 });
		assert.equal(seenNote(seen, "Alex"), "[Alex's photo library recognized in this photo: Mum and Sam, plus one face it does not know.]");
	}
});

test("malformed or repeated face records give no names or counts and retain valid EXIF", async (t) => {
	const takenAt = "2020-05-17T02:13:05.000Z";
	const verified = { takenAt, place: "Sundre, Canada", albums: [] };
	const known = face(1, "Sam", 20);
	const unassigned = face(2, null, 80);
	const cases = [
		["non-object entries", [false, 17, {}, "not a face"]],
		["missing ID", [{ person: null }]],
		["invalid ID", [{ ...unassigned, id: "nope" }]],
		["numeric name", [{ ...unassigned, person: { name: 37 } }]],
		["multiline name", [{ ...unassigned, person: { name: "Sam\nMum" } }]],
		["bidi control only", [{ ...unassigned, person: { name: " \u202e " } }]],
		["joiner and variation selector only", [{ ...unassigned, person: { name: "\u200d\ufe0f" } }]],
		["byte-order mark only", [{ ...unassigned, person: { name: "\ufeff" } }]],
		["missing person", [{ ...unassigned, person: undefined }]],
		["missing name", [{ ...unassigned, person: {} }]],
		["duplicate ID", [{ ...known, id: known.id.toUpperCase() }]],
	] as const;
	for (const [name, records] of cases) {
		await t.test(name, async () => {
			const fake = server({
				search: Response.json(matches([{ ...asset, exifInfo: { dateTimeOriginal: takenAt, city: "Sundre", country: "Canada" } }])),
				faces: Response.json([known, unassigned, ...records]),
			});
			const warnings: string[] = [];
			const seen = await scan(immich, image, { fetch: fake.fetch, warn: (error) => warnings.push(error.message) });
			assert.deepEqual(seen, { ...empty, original: verified });
			assert.equal(warnings.length, 1);
		});
	}
});

test("EXIF place uses only nonblank single-line strings and can keep the date alone", async () => {
	const takenAt = "2020-05-17T02:13:05.000Z";
	const fake = server({
		search: Response.json(matches([{ ...asset, exifInfo: { dateTimeOriginal: takenAt, city: {}, state: ["Alberta"], country: " Canada " } }])),
	});
	assert.deepEqual(await scan(immich, image, { fetch: fake.fetch }), {
		...empty, original: { takenAt, place: "Canada", albums: [] },
	});
	const noPlace = server({
		search: Response.json(matches([{ ...asset, exifInfo: { dateTimeOriginal: takenAt, city: 123, state: "  ", country: "a\nb" } }])),
	});
	assert.deepEqual(await scan(immich, image, { fetch: noPlace.fetch }), { ...empty, original: { takenAt, albums: [] } });
});

test("Immich keeps international names and places and drops invisible-only place components", async () => {
	const takenAt = "2020-05-17T02:13:05.000Z";
	const name = "می\u200cنا";
	const city = "Sa\u0303o Paulo";
	const fake = server({
		search: Response.json(matches([{ ...asset, exifInfo: { dateTimeOriginal: takenAt, city, state: "\u202e", country: "  Brasil  " } }])),
		faces: Response.json([face(1, name, 20)]),
	});
	assert.deepEqual(await scan(immich, image, { fetch: fake.fetch }), {
		names: [name], unknown: 0, original: { takenAt, place: `${city}, Brasil`, albums: [] },
	});
	const invisible = server({
		search: Response.json(matches([{ ...asset, exifInfo: { dateTimeOriginal: takenAt, city: "\u2800", state: "\u200b", country: "\u0301" } }])),
	});
	assert.deepEqual(await scan(immich, image, { fetch: invisible.fetch }), { ...empty, original: { takenAt, albums: [] } });
});

test("impossible calendar days and invalid timestamps do not become capture metadata", async () => {
	for (const invalid of [
		"2023-02-30T12:00:00.000Z",
		"1900-02-29T12:00:00Z",
		"2026-04-31T23:40:00-04:00",
		"2024-13-10T12:00:00Z",
		"2024-02-29T24:00:00Z",
		"2024-02-29T14:00:00+24:00",
		"2024-02-29T14:00:00",
	]) {
		const fake = server({
			search: Response.json(matches([{
				...asset,
				fileCreatedAt: "2024-03-01T00:00:00Z",
				exifInfo: { dateTimeOriginal: invalid, city: "Fixture City" },
			}])),
			faces: Response.json([face(1, "Sam", 20)]),
		});
		assert.deepEqual(await scan(immich, image, { fetch: fake.fetch }), { names: ["Sam"], unknown: 0 }, invalid);
	}
	const fallback = server({ search: Response.json(matches([{ ...asset, fileCreatedAt: "2023-02-30T12:00:00Z" }])) });
	assert.deepEqual(await scan(immich, image, { fetch: fallback.fetch }), empty);
});

test("capture timestamps preserve leap days, fractional seconds and zone offsets", async () => {
	for (const [fields, takenAt] of [
		[{ exifInfo: { dateTimeOriginal: "2000-02-29T00:15:00.123456+05:30" } }, "2000-02-28T18:45:00.123Z"],
		[{ exifInfo: { dateTimeOriginal: "2024-02-29T23:59:59.999-07:00" } }, "2024-03-01T06:59:59.999Z"],
		[{ exifInfo: { dateTimeOriginal: null }, fileCreatedAt: "2024-02-29T12:00:00Z" }, "2024-02-29T12:00:00.000Z"],
	] as const) {
		const fake = server({ search: Response.json(matches([{ ...asset, ...fields }])) });
		assert.deepEqual(await scan(immich, image, { fetch: fake.fetch }), { ...empty, original: { takenAt, albums: [] } });
	}
});

test("misses and ambiguous matches return no note and make only the checksum lookup", async (t) => {
	for (const [name, result] of [
		["miss", matches([])],
		["two matches", matches([asset, { ...asset, id: otherId }])],
		["more results", matches([asset], "opaque-next-cursor")],
	] as const) {
		await t.test(name, async () => {
			const fake = server({ search: Response.json(result) });
			assert.deepEqual(await scan(immich, image, { fetch: fake.fetch }), empty);
			assert.deepEqual(fake.calls.map(({ path }) => path), ["/api/search/metadata"]);
		});
	}
});

test("malformed search responses and unbound asset records stop before faces or metadata are used", async (t) => {
	const json = JSON.stringify(matches([asset]));
	const cases: [string, Response][] = [
		["unrelated checksum", Response.json(matches([{ ...asset, checksum: "another-checksum", fileCreatedAt: "2020-05-01" }]))],
		["missing checksum", Response.json(matches([{ ...asset, checksum: undefined }]))],
		["invalid ID", Response.json(matches([{ ...asset, id: `${assetId}?extra` }]))],
		["trashed asset", Response.json(matches([{ ...asset, isTrashed: true }]))],
		["wrong asset type", Response.json(matches([{ ...asset, type: "VIDEO" }]))],
		["repeated asset ID", new Response(json.replace(`"id":"${assetId}"`, `"id":"${otherId}","\\u0069d":"${assetId}"`))],
		["repeated checksum", new Response(json.replace(`"checksum":"${checksum}"`, `"checksum":"other","checksum":"${checksum}"`))],
		["invalid count", Response.json({ assets: { items: [asset], count: 0, nextCursor: null } })],
		["missing cursor support", Response.json({ assets: { items: [asset], count: 1 } })],
		["malformed JSON", new Response("{")],
		["unsupported lookup", new Response(null, { status: 404 })],
		["missing permission", new Response(null, { status: 403 })],
		["unexpected HTTP creation status", Response.json(matches([asset]), { status: 201 })],
	];
	for (const [name, search] of cases) {
		await t.test(name, async () => {
			const fake = server({ search });
			const warnings: string[] = [];
			assert.equal(await scan(immich, image, { fetch: fake.fetch, warn: (error) => warnings.push(error.message) }), undefined);
			assert.deepEqual(fake.calls.map(({ path }) => path), ["/api/search/metadata"]);
			assert.equal(warnings.length, 1);
		});
	}
});

test("lookup failures leave any already verified metadata available", async () => {
	const takenAt = "2020-05-17T02:13:05.000Z";
	const fake = server({ search: Response.json(matches([{ ...asset, fileCreatedAt: takenAt }])), faces: new Response(null, { status: 404 }) });
	const warnings: string[] = [];
	assert.deepEqual(await scan(immich, image, { fetch: fake.fetch, warn: (error) => warnings.push(error.message) }), {
		...empty, original: { takenAt, albums: [] },
	});
	assert.deepEqual(fake.calls.map(({ path }) => path), ["/api/search/metadata", `/api/faces?id=${assetId}`]);
	assert.deepEqual(warnings, ["Immich GET /faces: HTTP 404"]);
	const gone = server({ faces: new Response(null, { status: 404 }) });
	assert.equal(await scan(immich, image, { fetch: gone.fetch }), undefined, "with neither faces nor a date a failed match adds no note");
	assert.equal(await scan(immich, image, { fetch: async () => { throw new Error("fixture timeout"); } }), undefined);
});

test("malformed Immich JSON warns with a fixed message that quotes no checksum or response content", async (t) => {
	const takenAt = "2020-05-17T02:13:05.000Z";
	// A synthetic original's checksum, as a client sends it in imageSources, and markers standing in for private text.
	const sourceHex = createHash("sha1").update("synthetic original before resizing").digest("hex");
	const source = Buffer.from(sourceHex, "hex").toString("base64");
	const fixed = ["Immich response is not valid JSON"];
	const leaks = (warnings: string[]) => warnings.some((w) => /PRIVATE|MARKER/.test(w) || [source, sourceHex].some((c) => [...Array(c.length - 5).keys()].some((i) => w.includes(c.slice(i, i + 6)))));
	const searches: [string, string][] = [
		["leading text", `PRIVATE-MARKER ${source}`],
		["unquoted checksum", `{"assets":{"count":1,"items":[{"checksum":x${source}}],"nextCursor":null}}`],
		["text after an element", `{"assets":{"count":1,"items":[{"checksum":"${source}"} PRIVATE-MARKER]}}`],
		["truncated", `{"assets":{"count":1,"items":[{"checksum":"${source}`],
		["error page", `<html>PRIVATE-MARKER ${source}</html>`],
	];
	for (const [name, body] of searches) {
		await t.test(`metadata search: ${name}`, async () => {
			const fake = server({ search: new Response(body) });
			const warnings: string[] = [];
			assert.equal(await scan(immich, image, { fetch: fake.fetch, source, warn: (error) => warnings.push(error.message) }), undefined);
			assert.deepEqual(fake.calls.map(({ path }) => path), ["/api/search/metadata"]);
			assert.deepEqual(warnings, fixed);
			assert.equal(leaks(warnings), false);
		});
	}
	const sourced = { ...asset, checksum: source, exifInfo: { dateTimeOriginal: takenAt, city: "Sundre" } };
	const id = face(1, null, 0).id;
	const faces: [string, string][] = [
		["unquoted name", `[{"id":"${id}","person":{"name":PRIVATE-MARKER}}]`],
		["truncated name", `[{"id":"${id}","person":{"name":"PRIVATE-MARKER`],
		["text after the list", `[{"id":"${id}","person":null}] PRIVATE-MARKER ${source}`],
	];
	for (const [name, body] of faces) {
		await t.test(`face lookup: ${name}`, async () => {
			const fake = server({ search: Response.json(matches([sourced])), faces: new Response(body) });
			const warnings: string[] = [];
			assert.deepEqual(await scan(immich, image, { fetch: fake.fetch, source, warn: (error) => warnings.push(error.message) }), {
				...empty, original: { takenAt, place: "Sundre", albums: [] },
			});
			assert.deepEqual(fake.calls.map(({ method, path }) => `${method} ${path}`), ["POST /api/search/metadata", `GET /api/faces?id=${assetId}`]);
			assert.deepEqual(warnings, fixed);
			assert.equal(leaks(warnings), false);
		});
	}
});

test("transport and response-read failures warn with a fixed kind, never the error's own text", async (t) => {
	const takenAt = "2020-05-17T02:13:05.000Z";
	const sourceHex = createHash("sha1").update("synthetic original before resizing").digest("hex");
	const source = Buffer.from(sourceHex, "hex").toString("base64");
	const secret = `PRIVATE-MARKER ${source} ${sourceHex}`;
	const leaks = (warnings: string[]) => warnings.some((w) => /PRIVATE|MARKER/.test(w) || [source, sourceHex].some((c) => [...Array(c.length - 5).keys()].some((i) => w.includes(c.slice(i, i + 6)))));
	// A body that sends part of a response, then fails with an error quoting it.
	const broken = (error: unknown) => new Response(new ReadableStream({
		start(controller) {
			controller.enqueue(new TextEncoder().encode(`{"assets":{"items":[{"checksum":"${source}"`));
			controller.error(error);
		},
	}));
	const hostile = { get name() { throw new Error(secret); }, message: secret };
	const thrown: [string, unknown, string][] = [
		["plain error", new Error(secret), "request failed"],
		["error with a cause", new TypeError(secret, { cause: new Error(secret) }), "request failed"],
		["non-error value", secret, "request failed"],
		["undefined", undefined, "request failed"],
		["properties that throw", hostile, "request failed"],
		["timeout", new DOMException(secret, "TimeoutError"), "timed out"],
		["abort", new DOMException(secret, "AbortError"), "aborted"],
		["refused redirect", new TypeError(secret, { cause: new Error("unexpected redirect") }), "redirect refused"],
	];
	for (const [name, error, kind] of thrown) {
		await t.test(`metadata request: ${name}`, async () => {
			const calls: string[] = [];
			const fetch = (async (input: string) => { calls.push(String(input)); throw error; }) as unknown as typeof globalThis.fetch;
			const warnings: string[] = [];
			assert.equal(await scan(immich, image, { fetch, source, warn: (e) => warnings.push(e.message) }), undefined);
			assert.equal(calls.length, 1);
			assert.deepEqual(warnings, [`Immich POST /search/metadata: ${kind}`]);
			assert.equal(leaks(warnings), false);
		});
	}
	for (const [name, error, kind] of [["stream error", new Error(secret), "response read failed"], ["stream timeout", new DOMException(secret, "TimeoutError"), "timed out"], ["stream non-error", secret, "response read failed"]] as const) {
		await t.test(`metadata body: ${name}`, async () => {
			const fake = server({ search: broken(error) });
			const warnings: string[] = [];
			assert.equal(await scan(immich, image, { fetch: fake.fetch, source, warn: (e) => warnings.push(e.message) }), undefined);
			assert.deepEqual(fake.calls.map(({ path }) => path), ["/api/search/metadata"]);
			assert.deepEqual(warnings, [`Immich POST /search/metadata: ${kind}`]);
			assert.equal(leaks(warnings), false);
		});
	}
	const sourced = { ...asset, checksum: source, exifInfo: { dateTimeOriginal: takenAt, city: "Sundre" } };
	const kept = { ...empty, original: { takenAt, place: "Sundre", albums: [] } };
	await t.test("face request fails: the verified date and place stay", async () => {
		const calls: string[] = [];
		const fetch = (async (input: string, init?: RequestInit) => {
			calls.push(`${init?.method} ${new URL(input).pathname}`);
			if (init?.method === "POST") return Response.json(matches([sourced]));
			throw new Error(secret);
		}) as unknown as typeof globalThis.fetch;
		const warnings: string[] = [];
		assert.deepEqual(await scan(immich, image, { fetch, source, warn: (e) => warnings.push(e.message) }), kept);
		assert.deepEqual(calls, ["POST /api/search/metadata", "GET /api/faces"]);
		assert.deepEqual(warnings, ["Immich GET /faces: request failed"]);
	});
	await t.test("face body fails: the verified date and place stay", async () => {
		const fake = server({ search: Response.json(matches([sourced])), faces: broken(new Error(secret)) });
		const warnings: string[] = [];
		assert.deepEqual(await scan(immich, image, { fetch: fake.fetch, source, warn: (e) => warnings.push(e.message) }), kept);
		assert.deepEqual(warnings, ["Immich GET /faces: response read failed"]);
		assert.equal(leaks(warnings), false);
	});
	await t.test("native fetch refusing a loopback redirect", async () => {
		const looked: string[] = [];
		const redirector = createServer((req, res) => {
			looked.push(`${req.method} ${req.url}`);
			res.writeHead(302, { location: `/elsewhere?${encodeURIComponent(secret)}` }).end();
		});
		redirector.listen(0, "127.0.0.1");
		await once(redirector, "listening");
		t.after(() => redirector.close());
		const local = { url: `http://127.0.0.1:${(redirector.address() as { port: number }).port}`, key: "k" };
		const warnings: string[] = [];
		assert.equal(await scan(local, image, { source, warn: (e) => warnings.push(e.message) }), undefined);
		assert.deepEqual(looked, ["POST /api/search/metadata"], "the redirect is not followed");
		assert.deepEqual(warnings, ["Immich POST /search/metadata: redirect refused"]);
	});
});

test("repeated and overlapping lookups keep a match separate from a miss", async () => {
	const distinct = { ...image, data: Buffer.from("other bytes").toString("base64") };
	let lookups = 0;
	let faces = 0;
	const fetch: typeof globalThis.fetch = async (input, init) => {
		if (new URL(String(input)).pathname === "/api/search/metadata" && init?.method === "POST") {
			lookups++;
			const payload = JSON.parse(String(init.body));
			return Response.json(matches(payload.filter.checksum.eq === checksum ? [asset] : []));
		}
		assert.equal(String(input), `${immich.url}/api/faces?id=${assetId}`);
		assert.equal(init?.method, "GET");
		assert.equal(init?.body, undefined);
		faces++;
		return Response.json([face(1, "Sam", 20)]);
	};
	const results = await Promise.all([scan(immich, image, { fetch }), scan(immich, distinct, { fetch }), scan(immich, image, { fetch })]);
	assert.deepEqual(results, [{ names: ["Sam"], unknown: 0 }, empty, { names: ["Sam"], unknown: 0 }]);
	assert.deepEqual({ lookups, faces }, { lookups: 3, faces: 2 });
});

test("checksum search and face redirects never reach the loopback destination", async (t) => {
	const calls: string[] = [];
	const redirects: string[] = [];
	let redirectSearch = true;
	const destination = createServer((req, res) => {
		redirects.push(req.method ?? "");
		req.resume();
		res.end(JSON.stringify(matches([asset])));
	});
	t.after(() => { destination.closeAllConnections(); destination.close(); });
	destination.listen(0, "127.0.0.1");
	await once(destination, "listening");
	const location = `http://127.0.0.1:${(destination.address() as { port: number }).port}/other`;
	const origin = createServer((req, res) => {
		calls.push(`${req.method} ${req.url}`);
		req.resume();
		if (!redirectSearch && req.url === "/api/search/metadata") return res.end(JSON.stringify(matches([asset])));
		res.writeHead(307, { location }).end();
	});
	t.after(() => { origin.closeAllConnections(); origin.close(); });
	origin.listen(0, "127.0.0.1");
	await once(origin, "listening");
	const target = { ...immich, url: `http://127.0.0.1:${(origin.address() as { port: number }).port}` };
	assert.equal(await scan(target, image), undefined);
	redirectSearch = false;
	assert.equal(await scan(target, image), undefined);
	assert.deepEqual(redirects, []);
	assert.deepEqual(calls, ["POST /api/search/metadata", "POST /api/search/metadata", `GET /api/faces?id=${assetId}`]);
});

test("the note names who the library recognized, and says nothing for a failed or empty scan", () => {
	assert.equal(seenNote({ names: ["Sam"], unknown: 0 }, "Alex"), "[Alex's photo library recognized in this photo: Sam.]");
	assert.equal(seenNote({ names: ["Sam", "Mum", "Nathan"], unknown: 1 }, "Alex", 2), "[Alex's photo library recognized in photo 2: Sam, Mum and Nathan, plus one face it does not know.]");
	assert.equal(seenNote({ names: [], unknown: 2 }, "Alex"), "[Alex's photo library found 2 faces in this photo that it does not know.]");
	assert.equal(seenNote({ names: [], unknown: 0 }, "Alex"), undefined);
	assert.equal(seenNote(undefined, "Alex"), undefined);
});

test("the timeline shows who the library recognized in a photo", () => {
	const fold = new TimelineFold();
	const [item] = fold.push({ id: 7, kind: "june.input", model: [{ timestamp: 1 }], data: { source: "app", text: "storytime", imageCount: 1, imagePeople: ["Sam", "Mum"] } });
	assert.equal(item!.text, "storytime [1 image: Sam, Mum]");
});

test("the watch counts Immich down until a ping answers, records each check, and a failed scan marks it down", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "june-immich-"));
	t.mock.timers.enable({ apis: ["setInterval"] });
	const file = join(dir, "immich.json");
	let answer: "pong" | "refused" = "pong";
	const pinged: string[] = [];
	const fake = (async (input: string) => {
		pinged.push(input);
		if (answer === "refused") throw new Error("connect ECONNREFUSED");
		return new Response(JSON.stringify({ res: "pong" }), { status: 200 });
	}) as unknown as typeof fetch;
	const observed: boolean[][] = [];
	const watch = watchImmich(immich, { file, everyMs: 20, fetch: fake, observed: (...args) => observed.push(args) });
	t.after(async () => {
		watch.stop();
		await rm(dir, { recursive: true, force: true });
	});
	assert.equal(watch.up(), false, "down until the first ping answers");
	await setImmediate(); // Let the initial ping settle.
	assert.equal(watch.up(), true);
	assert.equal(pinged[0], "https://photos.test/api/server/ping", "the ping needs no key");
	assert.equal(JSON.parse(await readFile(file, "utf8")).up, true);
	watch.down(new Error("a scan failed"));
	assert.equal(watch.up(), false, "a failed scan marks it down at once");
	assert.deepEqual((({ up, error }) => ({ up, error }))(JSON.parse(await readFile(file, "utf8"))), { up: false, error: "a scan failed" });
	t.mock.timers.tick(20);
	await setImmediate();
	assert.equal(watch.up(), true, "and the next ping brings it back");
	answer = "refused";
	t.mock.timers.tick(20);
	await setImmediate();
	assert.equal(watch.up(), false);
	assert.match(JSON.parse(await readFile(file, "utf8")).error, /ECONNREFUSED/);
	assert.deepEqual(observed, [[true, false], [false, true], [true, false], [false, false]]);
});

test("when a photo was taken reads as today, yesterday, or a dated weekday, in local time", () => {
	const now = new Date(2026, 10, 12, 22, 0);
	assert.equal(takenWhen(new Date(2026, 10, 12, 19, 42).toISOString(), now), "today at 19:42");
	assert.equal(takenWhen(new Date(2026, 10, 11, 13, 16).toISOString(), now), "yesterday at 13:16");
	assert.equal(takenWhen(new Date(2026, 10, 9, 8, 5).toISOString(), now), "on Monday, 2026-11-09 at 08:05");
	const note = seenNote({ names: ["Mum", "Sam"], unknown: 0, original: { takenAt: new Date(2026, 10, 11, 13, 16).toISOString(), place: "Heritage Pointe, Alberta, Canada", albums: ["Fall"] } }, "Alex", undefined, now);
	assert.equal(note, "[Alex's photo library recognized in this photo: Mum and Sam.]\n[The library matched this photo to one taken yesterday at 13:16 in Heritage Pointe, Alberta, Canada, in the album \"Fall\".]");
	assert.equal(seenNote({ names: [], unknown: 0, original: { takenAt: new Date(2026, 10, 12, 19, 42).toISOString(), albums: [] } }, "Alex", undefined, now), "[The library matched this photo to one taken today at 19:42.]", "a photo without faces can still be dated");
});

test("the timeline shows when and where the original was taken", () => {
	const at = new Date(2026, 10, 11, 13, 16).toISOString();
	const [item] = new TimelineFold().push({ id: 8, kind: "june.input", model: [{ timestamp: 1 }], data: { source: "app", text: "", imageCount: 1, imagePeople: ["Mum", "Sam"], imageTaken: [{ takenAt: at, place: "Heritage Pointe, Alberta, Canada" }] } });
	assert.equal(item!.text, "[1 image: Mum, Sam; taken 2026-11-11 13:16, Heritage Pointe, Alberta, Canada]");
});

test("only an unambiguous, complete checksum miss permits a visual lookup", async () => {
	let calls = 0;
	const visual = async () => {
		calls++;
		return undefined;
	};
	for (const search of [
		Response.json(matches([asset])), Response.json(matches([asset, asset])), Response.json(matches([], "more")),
		Response.json({ assets: { ...matches([]).assets, nextPage: "2" } }),
		Response.json({ assets: { ...matches([]).assets, total: 1 } }),
		Response.json({ assets: { ...matches([]).assets, total: null } }),
		Response.json({ assets: { count: 0, items: [] } }),
		Response.json({ assets: { count: 0, items: [], nextCursor: null } }),
		Response.json({ assets: { count: 0, items: [], nextPage: null } }),
		new Response("bad"), new Response("", { status: 403 }), Response.redirect("https://photos.test/"),
	]) {
		await scan(immich, image, { fetch: server({ search }).fetch, visual });
	}
	assert.equal(calls, 0);
	for (const [i, miss] of [matches([]), { assets: { ...matches([]).assets, total: 0 } }].entries()) {
		assert.deepEqual(await scan(immich, image, { fetch: server({ search: Response.json(miss) }).fetch, visual }), empty);
		assert.equal(calls, i + 1, i ? "v3, with a total" : "v4, without one");
	}
});

test("the visual worker verifies resized copies, withholds on conflict or failed reads and never follows redirects", { timeout: 30_000 }, async (t) => {
	// Synthetic textured scene, then a neighbouring frame, the library renditions and a social copy.
	const render = (input: Buffer, ...args: string[]) => execFileSync("magick", ["-", ...args], { input, maxBuffer: 4_000_000 });
	const rgb = Buffer.alloc(720 * 480 * 3);
	for (let i = 0; i < rgb.length; i++) {
		const x = Math.floor(i / 3) % 720, y = Math.floor(i / 2160);
		rgb[i] = 120 + 48 * Math.sin(x * y / 8000 + i % 3) + 55 * Math.cos((x + y) / 7) + 20 * Math.sin(y / 2);
	}
	const frame = execFileSync("magick", ["-size", "720x480", "-depth", "8", "rgb:-", "-quality", "92", "jpeg:-"], { input: rgb });
	const neighbour = render(frame, "-fill", "white", "-draw", "circle 360,240 364,240", "jpeg:-");
	const copy = { ...image, data: render(frame, "-resize", "430x", "-quality", "60", "jpeg:-").toString("base64") };
	const takenAt = "2024-04-07T15:20:31.000Z";
	const photo = { ...asset, updatedAt: takenAt, visibility: "timeline", thumbhash: "hash", exifInfo: { dateTimeOriginal: takenAt, city: "Example" }, people: [{ name: "PRIVATE" }] };
	const second = { ...photo, id: otherId, exifInfo: { ...photo.exifInfo } };
	const library = [second, photo];
	// Immich can list images without a city, thumbnail, preview or ThumbHash.
	const unlocated = { ...photo, id: "d236f35d-6b08-4d84-a228-bbac359406c1", thumbhash: null, exifInfo: { dateTimeOriginal: takenAt } };
	const thumbs = [neighbour, frame].map((bytes) => render(bytes, "-resize", "250x", "-quality", "80", "webp:-"));
	// Exercise an extended WebP container, as produced for colour-tagged thumbnails.
	const extended = Buffer.from("565038580a00000020000000f90000a60000494343500400000074657374", "hex");
	thumbs[0] = Buffer.concat([thumbs[0].subarray(0, 12), extended, thumbs[0].subarray(12)]);
	thumbs[0].writeUInt32LE(thumbs[0].length - 8, 4);
	const previews = [neighbour, frame].map((bytes) => render(bytes, "-quality", "80", "jpeg:-"));
	let mode = "normal";
	let passes = 0;
	let redirected = 0;
	const target = createServer((_req, res) => { redirected++; res.end(); });
	target.listen(0, "127.0.0.1");
	await once(target, "listening");
	t.after(() => target.close());
	const requests: string[] = [];
	const fake = createServer(async (req, res) => {
		requests.push(`${req.method} ${req.url}`);
		if (req.headers["x-api-key"] !== immich.key) return res.writeHead(401).end();
		const json = (value: unknown) => res.setHeader("content-type", "application/json").end(JSON.stringify(value));
		if (req.method === "POST" && req.url === "/api/search/metadata") {
			let text = "";
			for await (const chunk of req) text += chunk;
			const { filter, cursor } = JSON.parse(text);
			if (filter.checksum) return json(matches([]));
			assert.deepEqual(filter.visibility, { in: ["timeline", "archive"] });
			assert.deepEqual(filter.trashedAt, { eq: null });
			assert.equal(filter.type.eq, "IMAGE");
			if (mode === "shifting" && !cursor && ++passes === 2) return json(matches([]));
			if (filter.takenAt || filter.updatedAt) assert.equal(filter.city, undefined);
			const items = filter.updatedAt ? (mode === "changed" ? [unlocated] : [])
				: filter.takenAt ? (mode === "unlocated burst" ? [...library, unlocated] : library)
				: cursor ? library.slice(1) : library.slice(0, 1);
			if (!filter.updatedAt && !filter.takenAt && cursor) {
				if (!filter.city) items.push(unlocated);
				else assert.deepEqual(filter.city, { ne: null });
				if (mode === "page error") return res.writeHead(500).end();
			}
			const more = !cursor && !filter.updatedAt && !filter.takenAt && library.length > 1;
			const total = mode === "v3" ? { total: items.length } : mode === "wrong total" ? { total: items.length + 1 } : {};
			return json({ assets: { ...matches(items, more ? "next" : null).assets, ...total } });
		}
		if (req.url === `/api/assets/${unlocated.id}/thumbnail?size=thumbnail&edited=false`) return res.writeHead(404).end();
		for (const [i, item] of library.entries()) {
			const path = `/api/assets/${item.id}`;
			if (req.method !== "GET") break;
			if (req.url === path) return json(mode === "stale" ? { ...item, updatedAt: "2026-01-01T00:00:00Z" } : item);
			if (req.url === path + "/thumbnail?size=thumbnail&edited=false") {
				if (mode === "missing thumbnail" && i === 1) return res.writeHead(404).end();
				if (mode === "denied" && i === 1) return res.writeHead(403).end("PRIVATE");
				return res.end(thumbs[i]);
			}
			if (req.url === path + "/thumbnail?size=preview&edited=false") {
				if (mode === "redirect") return res.writeHead(307, { location: `http://127.0.0.1:${(target.address() as { port: number }).port}/` }).end();
				if (mode === "timeout") return;
				if (mode === "bad") return res.end("PRIVATE");
				return res.end(previews[i]);
			}
		}
		res.writeHead(405).end();
	});
	fake.listen(0, "127.0.0.1");
	await once(fake, "listening");
	t.after(() => { fake.closeAllConnections(); fake.close(); });
	const config = { ...immich, url: `http://127.0.0.1:${(fake.address() as { port: number }).port}` };
	const start = async (expected = "ready") => {
		let resolve!: (state: string) => void;
		const promise = new Promise<string>((done) => { resolve = done; });
		const index = visualIndex(config, (state) => { if (state !== "building") resolve(state); });
		t.after(() => index.stop());
		assert.equal(await index.lookup(copy), undefined);
		assert.equal(await promise, expected);
		return index;
	};
	for (mode of ["missing thumbnail", "page error", "wrong total"]) {
		const incomplete = await start("unavailable");
		assert.equal(await incomplete.lookup(copy), undefined);
		incomplete.stop();
	}
	mode = "shifting";
	const shifting = await start("unavailable");
	assert.equal(await shifting.lookup(copy), undefined);
	shifting.stop();
	mode = "denied";
	const partial = await start("forbidden");
	assert.equal(await partial.lookup(copy), undefined);
	partial.stop();
	mode = "normal";
	const index = await start();
	const lookup = () => scan(config, copy, { visual: index.lookup });
	const hint = { takenAt, place: "Example" };
	const seen = await lookup();
	assert.deepEqual(seen, { ...empty, event: hint });
	assert.match(seenNote(seen, "User", 2)!, /Tentative context for photo 2:.*Example.*Do not identify/);
	second.exifInfo.city = "Elsewhere";
	assert.deepEqual(await lookup(), empty);
	second.exifInfo.city = photo.exifInfo.city;
	second.exifInfo.dateTimeOriginal = "2024-04-07T15:21:32Z";
	assert.deepEqual(await lookup(), empty);
	second.exifInfo.dateTimeOriginal = takenAt;
	second.visibility = "locked";
	assert.deepEqual(await lookup(), empty);
	second.visibility = "timeline";
	for (mode of ["unlocated burst", "changed", "stale", "redirect", "bad", "timeout"]) assert.deepEqual(await lookup(), empty, mode);
	assert.equal(redirected, 0);
	mode = "normal";
	assert.deepEqual(await lookup(), seen);
	index.stop();
	mode = "v3";
	const older = await start();
	assert.deepEqual(await older.lookup(copy), hint, "a consistent total is still accepted");
	older.stop();
	mode = "normal";
	library.pop();
	const absent = await start();
	assert.deepEqual(await absent.lookup(copy), hint); // Only a burst neighbour survives. Still no asset identity.
	assert.equal(await absent.lookup({ ...image, data: render(frame, "-negate", "jpeg:-").toString("base64") }), undefined);
	assert.ok(!requests.some((path) => path.includes(unlocated.id)));
	assert.ok(!requests.some((path) => /faces|original|album/.test(path)));
});
