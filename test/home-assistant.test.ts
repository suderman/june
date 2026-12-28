import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { startDaemon } from "../src/daemon.ts";
import { Client } from "../src/protocol.ts";
import { createLogger } from "../src/runtime.ts";
import { createHomeAssistantExtension, HomeAssistant, homeAssistantFrom } from "../src/tools/home-assistant.ts";
import { ask, openTestDaemon, tempDir, testConfig, until } from "./helpers.ts";

type FakeEntity = {
	entity_id: string;
	state: string;
	attributes: Record<string, unknown>;
	last_changed?: string;
	last_updated?: string;
};

type FakeArea = { id: string; name: string; entities: string[] };

type FakeHaOptions = {
	token?: string;
	states?: FakeEntity[];
	areas?: FakeArea[];
	templateFails?: boolean;
	services?: Array<{
		domain: string;
		services: Record<string, { description?: string; fields?: Record<string, { description?: string; required?: boolean }> }>;
	}>;
	history?: Record<string, FakeEntity[]>;
	redirect?: boolean;
	onService?: (
		domain: string,
		service: string,
		body: Record<string, unknown>,
		req: IncomingMessage,
	) => Promise<{ status?: number; body?: unknown }> | { status?: number; body?: unknown };
};

async function fakeHa(options: FakeHaOptions = {}) {
	const token = options.token ?? "secret-ha-token";
	const states = new Map<string, FakeEntity>((options.states ?? []).map((s) => [s.entity_id, { ...s, attributes: { ...s.attributes } }]));
	const calls: Array<{ method: string; path: string; body?: unknown; auth?: string }> = [];
	let templateHits = 0;
	let templateFails = options.templateFails ?? false;

	const readBody = (req: IncomingMessage) =>
		new Promise<string>((resolve) => {
			let data = "";
			req.on("data", (chunk) => (data += chunk));
			req.on("end", () => resolve(data));
		});

	const server: Server = createServer(async (req, res) => {
		const url = new URL(req.url ?? "/", "http://127.0.0.1");
		const auth = req.headers.authorization;
		if (options.redirect) {
			res.writeHead(302, { location: "http://127.0.0.1:1/steal" });
			return res.end();
		}
		if (auth !== `Bearer ${token}`) {
			res.writeHead(401, { "content-type": "application/json" });
			return res.end(JSON.stringify({ message: "Unauthorized" }));
		}
		const raw = req.method === "POST" ? await readBody(req) : "";
		const parsed = raw ? JSON.parse(raw) : undefined;
		calls.push({ method: req.method ?? "GET", path: url.pathname + url.search, ...(parsed !== undefined ? { body: parsed } : {}), auth });

		if (req.method === "POST" && url.pathname === "/api/template") {
			templateHits++;
			if (templateFails) {
				res.writeHead(500);
				return res.end("template error");
			}
			res.writeHead(200, { "content-type": "text/plain" });
			return res.end(JSON.stringify([{ areas: options.areas ?? [] }]));
		}

		if (req.method === "GET" && url.pathname === "/api/states") {
			res.writeHead(200, { "content-type": "application/json" });
			return res.end(JSON.stringify([...states.values()]));
		}

		if (req.method === "GET" && url.pathname.startsWith("/api/states/")) {
			const id = url.pathname.slice("/api/states/".length);
			const entity = states.get(id);
			if (!entity) {
				res.writeHead(404, { "content-type": "application/json" });
				return res.end(JSON.stringify({ message: "Entity not found." }));
			}
			res.writeHead(200, { "content-type": "application/json" });
			return res.end(JSON.stringify(entity));
		}

		if (req.method === "GET" && url.pathname === "/api/services") {
			res.writeHead(200, { "content-type": "application/json" });
			return res.end(JSON.stringify(options.services ?? []));
		}

		if (req.method === "GET" && url.pathname.startsWith("/api/history/period/")) {
			const entity = url.searchParams.get("filter_entity_id") ?? "";
			const entries = options.history?.[entity];
			res.writeHead(200, { "content-type": "application/json" });
			return res.end(JSON.stringify(entries ? [entries] : []));
		}

		if (req.method === "POST" && url.pathname.startsWith("/api/services/")) {
			const [domain, service] = url.pathname.slice("/api/services/".length).split("/");
			if (options.onService) {
				const result = await options.onService(domain!, service!, parsed ?? {}, req);
				res.writeHead(result.status ?? 200, { "content-type": "application/json" });
				return res.end(result.body === undefined ? "[]" : JSON.stringify(result.body));
			}
			res.writeHead(200, { "content-type": "application/json" });
			return res.end("[]");
		}

		res.writeHead(404);
		res.end();
	});

	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.address() as AddressInfo).port;
	return {
		url: `http://127.0.0.1:${port}`,
		token,
		calls,
		states,
		templateHits: () => templateHits,
		setTemplateFails: (v: boolean) => {
			templateFails = v;
		},
		close: () =>
			new Promise<void>((resolve) => {
				server.closeAllConnections();
				server.close(() => resolve());
			}),
	};
}

const SAMPLE_STATES: FakeEntity[] = [
	{
		entity_id: "light.kitchen_main",
		state: "on",
		attributes: { friendly_name: "Kitchen Main", brightness: 128, color_temp_kelvin: 2700 },
		last_changed: "2026-12-28T09:00:00Z",
		last_updated: "2026-12-28T09:00:00Z",
	},
	{
		entity_id: "switch.kitchen_speakers",
		state: "off",
		attributes: { friendly_name: "Kitchen Speakers" },
		last_changed: "2026-12-28T08:00:00Z",
	},
	{
		entity_id: "sensor.kitchen_power",
		state: "42.5",
		attributes: { friendly_name: "Kitchen Power", unit_of_measurement: "W" },
	},
	{
		entity_id: "cover.garage_door",
		state: "closed",
		attributes: { friendly_name: "Garage Door", current_position: 0, entity_picture: "data:image/png;base64,AAA" },
		last_changed: "2026-12-28T07:30:00Z",
	},
	{
		entity_id: "script.hall_lights_on",
		state: "off",
		attributes: { friendly_name: "Hall Lights OFF" },
	},
	{
		entity_id: "vacuum.floor_bot",
		state: "docked",
		attributes: { friendly_name: "Floor Bot", battery_level: 98, status: "Charging" },
	},
	{
		entity_id: "light.weird",
		state: "on",
		attributes: { friendly_name: "Desk\u202e\nLamp\u0007" },
	},
];

const SAMPLE_AREAS: FakeArea[] = [
	{ id: "kitchen", name: "Kitchen", entities: ["light.kitchen_main", "switch.kitchen_speakers", "sensor.kitchen_power"] },
	{ id: "garage", name: "Garage", entities: ["cover.garage_door"] },
	{ id: "hallway", name: "Hallway", entities: ["script.hall_lights_on"] },
	{ id: "living_room", name: "Living Room", entities: ["vacuum.floor_bot"] },
];

test("homeAssistantFrom handles missing and invalid configuration", () => {
	assert.equal(homeAssistantFrom({}), undefined);
	assert.equal(homeAssistantFrom({ HASS_URL: "https://hass.example" }), undefined);
	assert.equal(homeAssistantFrom({ HASS_TOKEN: "tok" }), undefined);

	const errors: string[] = [];
	assert.equal(homeAssistantFrom({ HASS_URL: "ftp://hass.example", HASS_TOKEN: "tok" }, { onError: (e) => errors.push(e) }), undefined);
	assert.equal(homeAssistantFrom({ HASS_URL: "https://u:p@hass.example", HASS_TOKEN: "tok" }, { onError: (e) => errors.push(e) }), undefined);
	assert.equal(homeAssistantFrom({ HASS_URL: "not-a-url", HASS_TOKEN: "tok" }, { onError: (e) => errors.push(e) }), undefined);
	assert.equal(errors.length, 3);

	assert.ok(homeAssistantFrom({ HASS_URL: "https://hass.example///", HASS_TOKEN: " tok " }) instanceof HomeAssistant);
});

test("find returns overview, filters, sorts controllable domains first, and survives template failure", async (t) => {
	let clock = 1_000_000;
	const ha = await fakeHa({ states: SAMPLE_STATES, areas: SAMPLE_AREAS });
	t.after(() => ha.close());
	const client = new HomeAssistant({ url: `${ha.url}/`, token: ha.token, areaTtlMs: 60_000, now: () => clock });

	const overview = await client.find();
	assert.match(overview, /Home Assistant overview \(7 entities\):/);
	assert.match(overview, /Areas \(4\): Garage \(1\), Hallway \(1\), Kitchen \(3\), Living Room \(1\)/);
	assert.match(overview, /- light: 2 \(2 on\)/);
	assert.match(overview, /- cover: 1 \(1 closed\)/);
	assert.ok(overview.indexOf("- light:") < overview.indexOf("- sensor:"), "controllable domains come before sensors");

	// Area cache reused within TTL.
	const kitchen = await client.find({ query: "kitchen" });
	assert.equal(ha.templateHits(), 1, "area cache reused within TTL");
	const kitchenLines = kitchen.split("\n");
	assert.equal(kitchenLines.length, 3);
	assert.match(kitchenLines[0]!, /^-\s+light\.kitchen_main \| "Kitchen Main" \| on \(50%, 2700K\) \| area: Kitchen$/);
	assert.match(kitchenLines[1]!, /^-\s+switch\.kitchen_speakers \| "Kitchen Speakers" \| off \| area: Kitchen$/);
	assert.match(kitchenLines[2]!, /^-\s+sensor\.kitchen_power \| "Kitchen Power" \| 42\.5 W \| area: Kitchen$/);

	// Friendly names show beside entity IDs (even when inverted) and hidden control chars are cleaned.
	const hall = await client.find({ query: "hall lights" });
	assert.match(hall, /script\.hall_lights_on \| "Hall Lights OFF"/);
	const weird = await client.find({ query: "desk lamp" });
	assert.match(weird, /light\.weird \| "Desk Lamp"/);

	// Domain + state + limit filters.
	const onLights = await client.find({ domain: "light", state: "on", limit: 1 });
	assert.match(onLights, /… 1 more matching entities/);

	// Area filter miss lists known areas.
	const missedArea = await client.find({ area: "attic" });
	assert.match(missedArea, /No matching entities found\. Known areas:.*Kitchen/);

	// After TTL expires, a failing /api/template degrades gracefully and is not cached.
	clock += 120_000;
	ha.setTemplateFails(true);
	const degraded = await client.find({ domain: "cover" });
	assert.match(degraded, /cover\.garage_door \| "Garage Door" \| closed \(pos 0%\)/);
	assert.doesNotMatch(degraded, /area:/);

	ha.setTemplateFails(false);
	const recovered = await client.find({ domain: "cover" });
	assert.match(recovered, /\| area: Garage$/);
});

test("state, services, and history format cleanly and validate inputs", async (t) => {
	const ha = await fakeHa({
		states: SAMPLE_STATES,
		areas: SAMPLE_AREAS,
		services: [
			{
				domain: "cover",
				services: {
					open_cover: { description: "Open a cover.", fields: {} },
					set_cover_position: { description: "Move to position.", fields: { position: { required: true } } },
				},
			},
			{
				domain: "light",
				services: {
					turn_on: { description: "Turn on light.", fields: { brightness_pct: { required: false } } },
				},
			},
		],
		history: {
			"cover.garage_door": [
				{ entity_id: "cover.garage_door", state: "closed", attributes: {}, last_changed: "2026-12-28T01:00:00Z" },
				{ entity_id: "cover.garage_door", state: "closed", attributes: {}, last_changed: "2026-12-28T01:05:00Z" },
				{ entity_id: "cover.garage_door", state: "opening", attributes: {}, last_changed: "2026-12-28T02:00:00Z" },
				{ entity_id: "cover.garage_door", state: "open", attributes: {}, last_changed: "2026-12-28T02:00:15Z" },
			],
		},
	});
	t.after(() => ha.close());
	const client = new HomeAssistant({ url: ha.url, token: ha.token, now: () => Date.parse("2026-12-28T10:00:00Z") });

	const detail = await client.state("cover.garage_door");
	assert.match(detail, /cover\.garage_door \("Garage Door"\)/);
	assert.match(detail, /Area: Garage \(garage\)/);
	assert.match(detail, /current_position: 0/);
	assert.doesNotMatch(detail, /entity_picture/);

	await assert.rejects(() => client.state("cover.nope"), /not found/i);
	await assert.rejects(() => client.state("../config"), /Invalid entity ID/);

	const allServices = await client.services();
	assert.match(allServices, /cover: open_cover, set_cover_position/);
	const coverServices = await client.services("cover");
	assert.match(coverServices, /cover\.set_cover_position — Move to position\. \| fields: position\*/);
	await assert.rejects(() => client.services("nonexistent"), /Available domains: cover, light/);

	const hist = await client.history("cover.garage_door", 12);
	assert.match(hist, /3 states/);
	assert.match(hist, /2026-12-28T01:00:00Z: closed/);
	assert.match(hist, /2026-12-28T02:00:00Z: opening/);
	assert.match(hist, /2026-12-28T02:00:15Z: open/);
	assert.doesNotMatch(hist, /01:05:00Z/, "duplicate consecutive states deduplicated");

	const emptyHist = await client.history("light.kitchen_main", 6);
	assert.match(emptyHist, /No history recorded/);
});

test("call resolves services, domains, areas, data, post-call checks, and errors safely", async (t) => {
	const received: Array<{ domain: string; service: string; body: Record<string, unknown> }> = [];
	const ha = await fakeHa({
		states: SAMPLE_STATES,
		areas: SAMPLE_AREAS,
		onService: (domain, service, body) => {
			received.push({ domain, service, body });
			if (domain === "cover" && service === "open_cover") {
				const entity = { entity_id: "cover.garage_door", state: "opening", attributes: { friendly_name: "Garage Door" } };
				ha.states.set(entity.entity_id, entity);
				return { body: [entity] };
			}
			if (domain === "light" && service === "bad_service") return { status: 404, body: { message: "Service not found" } };
			if (domain === "light" && service === "bad_data") return { status: 400, body: { message: "extra keys not allowed" } };
			return { body: [] };
		},
	});
	t.after(() => ha.close());
	const client = new HomeAssistant({ url: ha.url, token: ha.token });

	// Explicit domain.service with changed state returned.
	const opened = await client.call({ service: "cover.open_cover", entity: "cover.garage_door" });
	assert.match(opened, /Called cover\.open_cover on cover\.garage_door/);
	assert.match(opened, /cover\.garage_door \("Garage Door"\) -> opening/);

	// Bare service infers domain from entity, merges JSON data, and follows up current state when HA returns [].
	const dimmed = await client.call({ service: "turn_on", entity: "light.kitchen_main", data: '{"brightness_pct": 40}' });
	assert.deepEqual(received.at(-1), { domain: "light", service: "turn_on", body: { brightness_pct: 40, entity_id: "light.kitchen_main" } });
	assert.match(dimmed, /Current state: light\.kitchen_main \("Kitchen Main"\) is on/);

	// Mistyped entity gets a 404 warning on follow-up state check.
	const ghost = await client.call({ service: "light.turn_off", entity: "light.ghost" });
	assert.match(ghost, /Warning: entity "light\.ghost" was not found/);

	// Multi-domain entities with turn_off route to homeassistant.turn_off.
	await client.call({ service: "turn_off", entities: ["light.kitchen_main", "switch.kitchen_speakers"] });
	assert.deepEqual(received.at(-1), {
		domain: "homeassistant",
		service: "turn_off",
		body: { entity_id: ["light.kitchen_main", "switch.kitchen_speakers"] },
	});

	// Area display name resolves to area_id.
	const areaRes = await client.call({ service: "light.turn_off", area: "Living Room" });
	assert.deepEqual(received.at(-1), { domain: "light", service: "turn_off", body: { area_id: "living_room" } });
	assert.match(areaRes, /area Living Room \(living_room\)/);

	// Script without entity_id works directly.
	await client.call({ service: "script.garage_door_open" });
	assert.deepEqual(received.at(-1), { domain: "script", service: "garage_door_open", body: {} });

	// Validation errors send no service call.
	const before = received.length;
	await assert.rejects(() => client.call({ service: "light.turn_off", area: "No Such Room" }), /Unknown area/);
	await assert.rejects(() => client.call({ service: "light.turn_on", entity: "light.kitchen_main", data: "[1,2]" }), /JSON object/);
	await assert.rejects(() => client.call({ service: "light.turn_on", entity: "light.kitchen_main", data: '{"entity_id":"light.x"}' }), /not both/);
	await assert.rejects(() => client.call({ service: "light.turn_on", domain: "switch", entity: "light.kitchen_main" }), /Conflicting domain/);
	await assert.rejects(() => client.call({ service: "light.turn_off", entities: [] }), /must not be empty/);
	await assert.rejects(() => client.call({ service: "turn_on" }), /Name the domain/);
	assert.equal(received.length, before, "rejected calls sent nothing to HA");

	// HA HTTP errors surface cleanly without leaking token.
	await assert.rejects(() => client.call({ service: "light.bad_service" }), /Service "light\.bad_service" was not found/);
	await assert.rejects(() => client.call({ service: "light.bad_data" }), /HTTP 400: extra keys not allowed/);
});

test("rejects redirects, bad tokens, and honours abort signal without leaking token", async (t) => {
	const redir = await fakeHa({ redirect: true, token: "super-secret-token" });
	t.after(() => redir.close());
	const redirClient = new HomeAssistant({ url: redir.url, token: "super-secret-token" });
	await assert.rejects(
		() => redirClient.find(),
		(err: Error) => /Could not reach Home Assistant/.test(err.message) && !err.message.includes("super-secret-token"),
	);

	const authHa = await fakeHa({ token: "right-token" });
	t.after(() => authHa.close());
	const wrongClient = new HomeAssistant({ url: authHa.url, token: "wrong-token-xyz" });
	await assert.rejects(
		() => wrongClient.find(),
		(err: Error) => /rejected the token \(HTTP 401\)/.test(err.message) && !err.message.includes("wrong-token-xyz"),
	);

	const slowHa = await fakeHa({
		onService: () => new Promise(() => {}),
	});
	t.after(() => slowHa.close());
	const slowClient = new HomeAssistant({ url: slowHa.url, token: slowHa.token, timeoutMs: 5_000 });
	const ac = new AbortController();
	setTimeout(() => ac.abort(), 30);
	await assert.rejects(() => slowClient.call({ service: "cover.open_cover", entity: "cover.garage_door" }, ac.signal), /cancelled/);
});

test("daemon registers home_assistant only when configured and runs find + call end to end", async (t) => {
	const ha = await fakeHa({
		states: SAMPLE_STATES,
		areas: SAMPLE_AREAS,
		onService: (domain, service, body) => {
			if (domain === "cover" && service === "open_cover" && body.entity_id === "cover.garage_door") {
				return { body: [{ entity_id: "cover.garage_door", state: "opening", attributes: { friendly_name: "Garage Door" } }] };
			}
			return { body: [] };
		},
	});
	t.after(() => ha.close());

	// Without HASS_URL/HASS_TOKEN, default daemon omits home_assistant.
	const unconfigured = await tempDir();
	t.after(unconfigured.cleanup);
	const modelsOff = createModels();
	modelsOff.setProvider(fauxProvider().provider);
	const daemonOff = await startDaemon({
		config: testConfig(unconfigured.dir),
		paths: unconfigured.paths,
		models: modelsOff,
		log: createLogger({ sink: () => {} }),
		env: {},
	});
	t.after(() => daemonOff.close());
	assert.ok(!(await daemonOff.status()).tools.includes("home_assistant"), "omitted without HASS_URL/HASS_TOKEN");

	// With HASS_URL/HASS_TOKEN in secrets, default daemon exposes home_assistant and drives HA.
	const configured = await tempDir();
	t.after(configured.cleanup);
	const fauxOn = fauxProvider();
	let toolOutput = "";
	fauxOn.setResponses([
		fauxAssistantMessage([fauxToolCall("home_assistant", { action: "find", query: "garage" })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxToolCall("home_assistant", { action: "call", service: "cover.open_cover", entity: "cover.garage_door" })], { stopReason: "toolUse" }),
		(ctx) => {
			const last = ctx.messages.at(-1);
			toolOutput = last?.role === "toolResult" ? last.content.map((c) => (c.type === "text" ? c.text : "")).join("") : "";
			return fauxAssistantMessage("Garage door is opening.");
		},
	]);
	const modelsOn = createModels();
	modelsOn.setProvider(fauxOn.provider);
	const daemonOn = await startDaemon({
		config: testConfig(configured.dir),
		paths: configured.paths,
		models: modelsOn,
		log: createLogger({ sink: () => {} }),
		env: {},
		secrets: { HASS_URL: ha.url, HASS_TOKEN: ha.token },
	});
	t.after(() => daemonOn.close());
	assert.ok((await daemonOn.status()).tools.includes("home_assistant"), "registered when HASS_URL and HASS_TOKEN are set");
	const reply = await ask(configured.paths.socket, "Open the garage door");
	assert.equal(reply.text, "Garage door is opening.");
	assert.match(toolOutput, /Called cover\.open_cover on cover\.garage_door/);
	assert.match(toolOutput, /-> opening/);
});

test("home_assistant tool is not replayed across a daemon restart", async (t) => {
	let serviceCalls = 0;
	const ha = await fakeHa({
		states: SAMPLE_STATES,
		onService: async () => {
			serviceCalls++;
			// First call hangs until daemon shutdown aborts it, simulating a crash mid-call.
			if (serviceCalls === 1) return await new Promise(() => {});
			return { body: [] };
		},
	});
	t.after(() => ha.close());

	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const sharedClient = new HomeAssistant({ url: ha.url, token: ha.token, timeoutMs: 60_000 });
	const faux1 = fauxProvider();
	faux1.setResponses([
		fauxAssistantMessage([fauxToolCall("home_assistant", { action: "call", service: "cover.toggle", entity: "cover.garage_door" })], { stopReason: "toolUse" }),
	]);
	let daemon = await openTestDaemon({
		dir: tmp.dir,
		paths: tmp.paths,
		faux: faux1,
		extensions: [createHomeAssistantExtension(sharedClient)],
	});
	t.after(() => daemon.close());

	const client = await Client.open(tmp.paths.socket);
	await client.request({ op: "submit", requestId: "toggle", text: "Toggle garage.", source: "cli" });
	await until(() => serviceCalls === 1);
	client.close();
	await daemon.close();

	const faux2 = fauxProvider();
	faux2.setResponses([
		(ctx) =>
			fauxAssistantMessage(
				/interrupted|uncertain|cancelled/i.test(JSON.stringify(ctx.messages.at(-1)))
					? "The garage toggle may have gone through."
					: `unexpected: ${JSON.stringify(ctx.messages.at(-1))}`,
			),
	]);
	daemon = await openTestDaemon({
		dir: tmp.dir,
		paths: tmp.paths,
		faux: faux2,
		extensions: [createHomeAssistantExtension(sharedClient)],
	});
	assert.match((await ask(tmp.paths.socket, "Toggle garage.", "toggle", "cli")).text!, /may have gone through/);
	assert.equal(serviceCalls, 1, "restart must not replay the mid-flight Home Assistant service call");
});
