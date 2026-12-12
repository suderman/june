import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { imageSources, immichFrom, scan, seenNote, takenWhen, watchImmich } from "../src/immich.ts";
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
	t.after(() => rm(dir, { recursive: true, force: true }));
	const file = join(dir, "immich.json");
	let answer: "pong" | "refused" = "pong";
	const pinged: string[] = [];
	const fake = (async (input: string) => {
		pinged.push(input);
		if (answer === "refused") throw new Error("connect ECONNREFUSED");
		return new Response(JSON.stringify({ res: "pong" }), { status: 200 });
	}) as unknown as typeof fetch;
	const watch = watchImmich(immich, { file, everyMs: 20, fetch: fake });
	t.after(() => watch.stop());
	assert.equal(watch.up(), false, "down until the first ping answers");
	await new Promise((resolve) => setTimeout(resolve, 5));
	assert.equal(watch.up(), true);
	assert.equal(pinged[0], "https://photos.test/api/server/ping", "the ping needs no key");
	assert.equal(JSON.parse(await readFile(file, "utf8")).up, true);
	watch.down(new Error("a scan failed"));
	assert.equal(watch.up(), false, "a failed scan marks it down at once");
	assert.deepEqual((({ up, error }) => ({ up, error }))(JSON.parse(await readFile(file, "utf8"))), { up: false, error: "a scan failed" });
	await new Promise((resolve) => setTimeout(resolve, 40));
	assert.equal(watch.up(), true, "and the next ping brings it back");
	answer = "refused";
	await new Promise((resolve) => setTimeout(resolve, 40));
	assert.equal(watch.up(), false);
	assert.match(JSON.parse(await readFile(file, "utf8")).error, /ECONNREFUSED/);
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
