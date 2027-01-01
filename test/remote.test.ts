import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { createServer } from "node:http";
import { chmod, mkdir, readdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import { WebSocket } from "ws";
import { PAGE_HEADERS } from "../src/page.ts";
import { loadConfig } from "../src/config.ts";
import { Client, type Reply } from "../src/protocol.ts";
import { avatarFile, UNAUTHORIZED, UNSUPPORTED } from "../src/remote.ts";
import { applyChanges, type ViewItem } from "../src/transcript.ts";
import { ask, attachView, lines, openTestDaemon, tempDir, until } from "./helpers.ts";

type Closed = { code: number; reason: string };

/** A raw WebSocket client that keeps every reply and how it closed. */
async function connect(port: number, options: { autoPong?: boolean } = {}) {
	const ws = new WebSocket(`ws://127.0.0.1:${port}/`, options);
	const replies: Reply[] = [];
	ws.on("message", (data) => replies.push(JSON.parse(data.toString("utf8"))));
	const closed = new Promise<Closed>((resolve) => ws.on("close", (code, reason) => resolve({ code, reason: reason.toString() })));
	await new Promise<void>((resolve, reject) => {
		ws.once("open", resolve);
		ws.once("error", reject);
	});
	const send = (value: unknown) => ws.send(typeof value === "string" ? value : JSON.stringify(value));
	const reply = async (requestId: string, type?: Reply["type"]) => {
		await until(() => replies.some((r) => "requestId" in r && r.requestId === requestId && (type === undefined || r.type === type)));
		return replies.find((r) => "requestId" in r && r.requestId === requestId && (type === undefined || r.type === type))!;
	};
	return { ws, replies, closed, send, reply };
}

async function device(socket: string, action: "add" | "list" | "revoke", name?: string) {
	const client = await Client.open(socket);
	try {
		return await client.request({ op: "device", requestId: `d-${action}-${name}`, action, ...(name ? { name } : {}) });
	} finally {
		client.close();
	}
}

async function remoteDaemon(t: { after(fn: () => unknown): void }, responses: Parameters<ReturnType<typeof fauxProvider>["setResponses"]>[0] = [], helloMs = 10_000, pingMs = 30_000) {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const faux = fauxProvider();
	faux.setResponses(responses);
	const daemon = await openTestDaemon({ ...tmp, faux, config: { remote: { port: 0 } }, remoteTiming: { helloMs, pingMs } });
	t.after(() => daemon.close());
	const port = (await daemon.status()).remote!.port;
	return { tmp, faux, daemon, port };
}

test("the listener refuses a missing hello, a wrong token, another first frame, and an unknown protocol", async (t) => {
	const { tmp, port } = await remoteDaemon(t, [], 300);
	const added = await device(tmp.paths.socket, "add", "cog");
	assert.equal(added.type, "devices");
	const token = (added as Extract<Reply, { type: "devices" }>).token!;

	const silent = await connect(port);
	assert.deepEqual(await silent.closed, { code: UNAUTHORIZED, reason: "no hello" });

	const wrong = await connect(port);
	wrong.send({ op: "hello", requestId: "h", token: "not-a-token", protocol: 1 });
	assert.deepEqual(await wrong.closed, { code: UNAUTHORIZED, reason: "unknown device" });

	const empty = await connect(port);
	empty.send({ op: "hello", requestId: "h", protocol: 1 });
	assert.deepEqual(await empty.closed, { code: UNAUTHORIZED, reason: "unknown device" }, "no token");

	const rude = await connect(port);
	rude.send({ op: "status", requestId: "s" });
	assert.deepEqual(await rude.closed, { code: UNAUTHORIZED, reason: "hello first" }, "a request before hello");
	assert.deepEqual(rude.replies, [], "nothing answered before hello");

	const garbled = await connect(port);
	garbled.send("{not json");
	assert.deepEqual(await garbled.closed, { code: UNAUTHORIZED, reason: "hello first" });

	const future = await connect(port);
	future.send({ op: "hello", requestId: "h", token, protocol: 2 });
	assert.deepEqual(await future.closed, { code: UNSUPPORTED, reason: "protocol 1 only" });
});

test("a paired device attaches, sends, and a repeated submit is one message", async (t) => {
	const { tmp, faux, port } = await remoteDaemon(t, [fauxAssistantMessage("Hi from kit.")]);
	const token = ((await device(tmp.paths.socket, "add", "cog")) as Extract<Reply, { type: "devices" }>).token!;
	assert.match(token, /^[A-Za-z0-9_-]{43}$/, "32 random bytes, base64url");

	const file = join(tmp.paths.state, "devices.json");
	assert.equal((await stat(file)).mode & 0o777, 0o600);
	const stored = await readFile(file, "utf8");
	assert.ok(!stored.includes(token), "the token itself is never stored");
	assert.match(stored, /"sha256": "[0-9a-f]{64}"/);

	const c = await connect(port);
	t.after(() => c.ws.terminate());
	c.send({ op: "hello", requestId: "h1", token, protocol: 1 });
	const hello = (await c.reply("h1")) as Extract<Reply, { type: "hello" }>;
	assert.deepEqual({ ...hello, avatar: undefined, attached: undefined, media: undefined, evidence: undefined }, { type: "hello", requestId: "h1", device: "cog", protocol: 1, avatar: undefined, attached: undefined, media: undefined, evidence: undefined, features: ["speech", "written", "capture", "hidden", "unauthorized", "june-page", "heading", "edit", "find", "buffers", "archive", "trash", "answer", "image-sources", "thread", "activity", "document", "settle", "snooze", "editor-hosts", "taskbar", "create", "voice", "away", "cast", "lines", "notice", "radio", "radio-more", "read", "suggest", "suggest-session", "recent-files"] });
	assert.match(hello.attached ?? "", /^\/attached\/[\w-]{24}\/$/, "a path to the pictures messages brought, with the same key");
	assert.match(hello.media ?? "", /^\/media\/[\w-]{24}\/$/, "a path to the media tasks name");
	assert.match(hello.evidence ?? "", /^\/evidence\/[\w-]{24}\/$/, "a path to the Recall evidence June cites");
	assert.match(hello.avatar ?? "", /^\/avatar\/[\w-]{24}\/$/, "a path to the avatar set, with this device's key");

	let items: ViewItem[] = [];
	c.ws.on("message", (data) => {
		const reply = JSON.parse(data.toString("utf8")) as Reply;
		if (reply.type !== "view") return;
		items = "reset" in reply ? reply.items : applyChanges(items, reply.changes);
	});
	c.send({ op: "attach", requestId: "a1" });
	await c.reply("a1", "view");

	c.send({ op: "submit", requestId: "draft-1", text: "hello from the desktop client", source: "gui" });
	const first = (await c.reply("draft-1", "accepted")) as Extract<Reply, { type: "accepted" }>;
	await until(() => lines(items).includes("june: Hi from kit."));
	assert.deepEqual(lines(items), ["alex: hello from the desktop client", "june: Hi from kit."]);
	assert.equal(items[0]!.kind === "user" && items[0]!.source, "gui");

	// The same draft again, as after a dropped connection: on a new connection, the same submission.
	const again = await connect(port);
	t.after(() => again.ws.terminate());
	again.send({ op: "hello", requestId: "h2", token, protocol: 1 });
	await again.reply("h2", "hello");
	again.send({ op: "submit", requestId: "draft-1", text: "hello from the desktop client", source: "gui" });
	const second = (await again.reply("draft-1", "accepted")) as Extract<Reply, { type: "accepted" }>;
	assert.equal(second.submissionId, first.submissionId);
	c.send({ op: "submit", requestId: "draft-1", text: "hello from the desktop client", source: "gui" });
	await until(() => c.replies.filter((r) => r.type === "accepted").length === 2);
	assert.equal(faux.state.callCount, 1, "the repeats never reached the model");

	const listed = (await device(tmp.paths.socket, "list")) as Extract<Reply, { type: "devices" }>;
	assert.deepEqual(listed.devices.map((d) => [d.name, d.connections]), [["cog", 2]]);

	// The WebSocket may not manage devices, say hello twice, or send binary frames, and stays open.
	c.send({ op: "device", requestId: "d1", action: "list" });
	assert.deepEqual(await c.reply("d1"), { type: "error", requestId: "d1", message: "Devices are managed over the Unix socket" });
	c.send({ op: "hello", requestId: "h3", token, protocol: 1 });
	assert.equal((await c.reply("h3")).type, "error");
	c.ws.send(Buffer.from([1, 2, 3]));
	await until(() => c.replies.some((r) => r.type === "error" && /Binary/.test(r.message)));
	c.send({ op: "status", requestId: "s1" });
	assert.equal((await c.reply("s1")).type, "status");
});

test("revoking a device closes its connections at once and refuses its token", async (t) => {
	const { tmp, port } = await remoteDaemon(t);
	const cog = ((await device(tmp.paths.socket, "add", "cog")) as Extract<Reply, { type: "devices" }>).token!;
	const phone = ((await device(tmp.paths.socket, "add", "phone")) as Extract<Reply, { type: "devices" }>).token!;
	assert.equal((await device(tmp.paths.socket, "add", "cog")).type, "error", "a name is added once");
	assert.equal((await device(tmp.paths.socket, "add", "Bad Name")).type, "error");

	const a = await connect(port);
	a.send({ op: "hello", requestId: "h", token: cog, protocol: 1 });
	await a.reply("h", "hello");
	a.send({ op: "attach", requestId: "a" });
	await a.reply("a", "view");
	const b = await connect(port);
	t.after(() => b.ws.terminate());
	b.send({ op: "hello", requestId: "h", token: phone, protocol: 1 });
	await b.reply("h", "hello");

	const started = Date.now();
	const revoked = (await device(tmp.paths.socket, "revoke", "cog")) as Extract<Reply, { type: "devices" }>;
	assert.equal(revoked.closed, 1);
	assert.deepEqual(revoked.devices.map((d) => d.name), ["phone"]);
	assert.deepEqual(await a.closed, { code: UNAUTHORIZED, reason: "revoked" });
	assert.ok(Date.now() - started < 1000, "closed at once, not after a ping");

	const retry = await connect(port);
	retry.send({ op: "hello", requestId: "h", token: cog, protocol: 1 });
	assert.deepEqual(await retry.closed, { code: UNAUTHORIZED, reason: "unknown device" }, "the revoked token is refused");
	assert.equal((await device(tmp.paths.socket, "revoke", "cog")).type, "error", "nothing left to revoke");

	b.send({ op: "status", requestId: "s" });
	assert.equal((await b.reply("s")).type, "status", "the other device stays connected");
});

test("an unreadable device file refuses connections without stopping the daemon", async (t) => {
	const { tmp, port, daemon } = await remoteDaemon(t);
	const token = ((await device(tmp.paths.socket, "add", "cog")) as Extract<Reply, { type: "devices" }>).token!;
	await writeFile(join(tmp.paths.state, "devices.json"), "{broken");
	const c = await connect(port);
	c.send({ op: "hello", requestId: "h", token, protocol: 1 });
	assert.deepEqual(await c.closed, { code: UNAUTHORIZED, reason: "unknown device" });
	assert.equal((await device(tmp.paths.socket, "list")).type, "error");
	assert.equal((await daemon.status()).ok, true);
});

test("a connection that stops answering pings is dropped; one that answers stays", async (t) => {
	const { tmp, port, daemon } = await remoteDaemon(t, [], 10_000, 100);
	const token = ((await device(tmp.paths.socket, "add", "cog")) as Extract<Reply, { type: "devices" }>).token!;
	const deaf = await connect(port, { autoPong: false });
	deaf.send({ op: "hello", requestId: "h", token, protocol: 1 });
	await deaf.reply("h", "hello");
	const live = await connect(port);
	t.after(() => live.ws.terminate());
	live.send({ op: "hello", requestId: "h", token, protocol: 1 });
	await live.reply("h", "hello");
	await deaf.closed;
	await new Promise((r) => setTimeout(r, 300));
	assert.equal(live.ws.readyState, WebSocket.OPEN);
	assert.equal((await daemon.status()).remote?.connections, 1);
});

test("devices can be managed with the listener off, and the listener listens only on loopback", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const daemon = await openTestDaemon({ ...tmp, faux: fauxProvider() });
	t.after(() => daemon.close());
	assert.equal((await daemon.status()).remote, undefined);
	assert.equal((await device(tmp.paths.socket, "add", "cog")).type, "devices");

	const { daemon: on, port } = await remoteDaemon(t);
	assert.equal((await on.status()).remote?.connections, 0);
	const tcp = await readFile("/proc/net/tcp", "utf8");
	const hex = port.toString(16).toUpperCase().padStart(4, "0");
	const listening = tcp.split("\n").filter((l) => l.split(/\s+/)[2]?.endsWith(`:${hex}`) && l.split(/\s+/)[4] === "0A");
	assert.deepEqual(listening.map((l) => l.trim().split(/\s+/)[1]), [`0100007F:${hex}`], "bound to 127.0.0.1 only");
});

test("a port that is taken leaves the daemon running and says so in status", async (t) => {
	const { port } = await remoteDaemon(t);
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const daemon = await openTestDaemon({ ...tmp, faux: fauxProvider(), config: { remote: { port } } });
	t.after(() => daemon.close());
	const status = await daemon.status();
	assert.equal(status.ok, true);
	assert.match(status.remote?.error ?? "", /EADDRINUSE/);
});

test("JUNE_REMOTE_PORT turns the listener on", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	await mkdir(tmp.paths.config, { recursive: true });
	await writeFile(join(tmp.paths.config, "config.json"), JSON.stringify({ model: { chat: { provider: "faux", modelId: "faux-1" } } }));
	assert.equal(loadConfig(tmp.paths, {}).remote, undefined);
	assert.deepEqual(loadConfig(tmp.paths, { JUNE_REMOTE_PORT: "7347" }).remote, { port: 7347 });
	for (const bad of ["0", "70000", "http"]) assert.throws(() => loadConfig(tmp.paths, { JUNE_REMOTE_PORT: bad }), /JUNE_REMOTE_PORT/);
});

test("a paired device loads the avatar set over HTTP under its key, and nothing else", async (t) => {
	const { tmp, port } = await remoteDaemon(t);
	const set = join(tmp.paths.data, "avatar");
	await mkdir(join(set, "poses"), { recursive: true });
	await writeFile(join(set, "manifest.json"), '{"version":1}');
	await writeFile(join(set, "poses", "idle.webp"), "RIFFwebp");
	await writeFile(join(set, "notes.txt"), "not art");
	await writeFile(join(tmp.paths.data, "secret.png"), "outside the set");
	await symlink(join(tmp.paths.data, "secret.png"), join(set, "escape.png"));
	const token = ((await device(tmp.paths.socket, "add", "cog")) as Extract<Reply, { type: "devices" }>).token!;
	const c = await connect(port);
	t.after(() => c.ws.terminate());
	c.send({ op: "hello", requestId: "h", token, protocol: 1 });
	const base = `http://127.0.0.1:${port}${((await c.reply("h")) as Extract<Reply, { type: "hello" }>).avatar}`;

	const manifest = await fetch(`${base}manifest.json`);
	assert.equal(manifest.status, 200);
	assert.equal(manifest.headers.get("content-type"), "application/json");
	assert.equal(await manifest.text(), '{"version":1}');
	const pose = await fetch(`${base}poses/idle.webp`);
	assert.equal(pose.status, 200);
	assert.equal(pose.headers.get("content-type"), "image/webp");
	const etag = pose.headers.get("etag")!;
	assert.equal((await fetch(`${base}poses/idle.webp`, { headers: { "if-none-match": etag } })).status, 304, "unchanged art is not sent again");

	for (const path of ["notes.txt", "escape.png", "..%2Fsecret.png", "poses%2F..%2F..%2Fsecret.png", "missing.png", "poses"]) assert.equal((await fetch(`${base}${path}`)).status, 404, path);
	// fetch itself resolves a literal "..", so the path rule is checked directly.
	for (const path of ["poses/../manifest.json", "./manifest.json", "poses//idle.webp", "/manifest.json"]) assert.equal(avatarFile(set, path), undefined, path);
	assert.equal(avatarFile(set, "poses/idle.webp")?.type, "image/webp");
	await mkdir(join(set, "cels"));
	for (const name of ["cels.json", "notes.json", "chime.wav", "voice.wav"]) await writeFile(join(set, "cels", name), "{}");
	assert.equal(avatarFile(set, "cels/cels.json")?.type, "application/json", "the index of her moving drawings");
	assert.equal(avatarFile(set, "cels/chime.wav")?.type, "audio/wav", "the chime beside it");
	assert.equal(avatarFile(set, "cels/voice.wav"), undefined, "and no other sound");
	await mkdir(join(set, "cels/voice"));
	for (const name of ["oh-1a2b.wav", "notes.txt"]) await writeFile(join(set, "cels/voice", name), "{}");
	assert.equal(avatarFile(set, "cels/voice/oh-1a2b.wav")?.type, "audio/wav", "but her wordless ones");
	assert.equal(avatarFile(set, "cels/voice/notes.txt"), undefined);
	assert.equal(avatarFile(set, "cels/notes.json"), undefined);
	assert.equal((await fetch(`http://127.0.0.1:${port}/avatar/not-a-key/manifest.json`)).status, 404, "an unknown key");
	assert.equal((await fetch(`${base}manifest.json`, { method: "POST" })).status, 404, "read only");

	c.send({ op: "hello", requestId: "h2", token, protocol: 1 });
	await c.reply("h2", "error");
	const again = await connect(port);
	t.after(() => again.ws.terminate());
	again.send({ op: "hello", requestId: "h", token, protocol: 1 });
	assert.equal(`http://127.0.0.1:${port}${((await again.reply("h")) as Extract<Reply, { type: "hello" }>).avatar}`, base, "one key per device");

	await device(tmp.paths.socket, "revoke", "cog");
	assert.equal((await fetch(`${base}manifest.json`)).status, 404, "a revoked device's key stops working");
});

test("a paired device loads the picture a message brought, and only a user's own", async (t) => {
	const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP4z8DAAMIM/4EAAB/uBfsL2WiLAAAAAElFTkSuQmCC";
	const { tmp, port } = await remoteDaemon(t, [fauxAssistantMessage("a tiny square")]);
	const token = ((await device(tmp.paths.socket, "add", "gem")) as Extract<Reply, { type: "devices" }>).token!;
	const c = await connect(port);
	t.after(() => c.ws.terminate());
	c.send({ op: "hello", requestId: "h", token, protocol: 1 });
	const base = `http://127.0.0.1:${port}${((await c.reply("h")) as Extract<Reply, { type: "hello" }>).attached}`;
	c.send({ op: "submit", requestId: "s", text: "", images: [{ type: "image", mimeType: "image/png", data: PNG }], source: "app", wait: true });
	await c.reply("s", "settled");
	c.send({ op: "attach", requestId: "a" });
	const view = (await c.reply("a", "view")) as Extract<Reply, { type: "view"; reset: true }>;
	const sent = view.items.find((i) => i.kind === "user" && i.imageCount === 1)!;
	assert.ok(sent, "the message is in the view, with its picture counted");

	const picture = await fetch(`${base}${sent.id}/0`);
	assert.equal(picture.status, 200);
	assert.equal(picture.headers.get("content-type"), "image/png");
	assert.match(picture.headers.get("cache-control") ?? "", /immutable/, "a message never changes");
	assert.equal(Buffer.from(await picture.arrayBuffer()).toString("base64"), PNG);
	assert.equal((await fetch(`${base}${sent.id}/1`)).status, 404, "only the pictures it brought");
	const reply = view.items.find((i) => i.kind === "assistant")!;
	assert.equal((await fetch(`${base}${reply.id.split("#")[0]}/0`)).status, 404, "nothing June said");
	assert.equal((await fetch(`${base}999999/0`)).status, 404, "no such message");
	assert.equal((await fetch(`http://127.0.0.1:${port}/attached/not-a-key/${sent.id}/0`)).status, 404, "an unknown key");
});

/** A two-page PDF of blank 200x100 pages, with a correct cross-reference table. */
function twoPages(): Buffer {
	const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] >>"];
	let out = "%PDF-1.4\n";
	const offsets: number[] = [];
	objects.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
	const xref = out.length;
	out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	return Buffer.from(out);
}

test("a paired device opens a file a message brought while the inbox keeps it, sandboxed, under its own name", async (t) => {
	const { tmp, port } = await remoteDaemon(t, [fauxAssistantMessage("got the notes")]);
	const token = ((await device(tmp.paths.socket, "add", "gem")) as Extract<Reply, { type: "devices" }>).token!;
	const c = await connect(port);
	t.after(() => c.ws.terminate());
	c.send({ op: "hello", requestId: "h", token, protocol: 1 });
	const base = `http://127.0.0.1:${port}${((await c.reply("h")) as Extract<Reply, { type: "hello" }>).attached}`;
	const page = "<script>alert(1)</script><link rel=preconnect href=https://x.example>";
	c.send({ op: "submit", requestId: "s", text: "notes", files: [{ name: "My notes.pdf", mimeType: "application/pdf", data: Buffer.from("%PDF-1.4 tiny").toString("base64") }, { name: "page.html", mimeType: "text/html", data: Buffer.from(page).toString("base64") }, { name: "two pages.pdf", mimeType: "application/pdf", data: twoPages().toString("base64") }], source: "app", wait: true });
	await c.reply("s", "settled");
	c.send({ op: "attach", requestId: "a" });
	const view = (await c.reply("a", "view")) as Extract<Reply, { type: "view"; reset: true }>;
	const sent = view.items.find((i) => i.kind === "user" && i.files?.length === 3) as Extract<ViewItem, { kind: "user" }>;
	assert.ok(sent, "the message is in the view with its files");
	assert.equal(sent.files![0]!.mimeType, "application/pdf", "the type is kept with the message");

	const pdf = await fetch(`${base}${sent.id}/file/0`);
	assert.equal(pdf.status, 200);
	assert.equal(pdf.headers.get("content-type"), "application/pdf");
	assert.equal(pdf.headers.get("content-disposition"), "inline; filename*=UTF-8''My%20notes.pdf");
	assert.equal(await pdf.text(), "%PDF-1.4 tiny");
	// A player asks for a part, to seek in a video or a recording June showed.
	const part = await fetch(`${base}${sent.id}/file/0`, { headers: { range: "bytes=1-3" } });
	assert.equal(part.status, 206);
	assert.equal(part.headers.get("content-range"), "bytes 1-3/13");
	assert.equal(await part.text(), "PDF");
	assert.equal((await fetch(`${base}${sent.id}/file/0`, { headers: { range: "bytes=99-" } })).status, 416);
	const html = await fetch(`${base}${sent.id}/file/1`);
	assert.equal(html.headers.get("content-security-policy"), "sandbox", "a sent page cannot run script on this origin");
	// Its page for a preview, closed off from everything, this origin included; only HTML has one.
	const drawn = await fetch(`${base}${sent.id}/file/1/html`);
	assert.equal(drawn.status, 200);
	for (const [name, value] of Object.entries(PAGE_HEADERS)) assert.equal(drawn.headers.get(name), value);
	assert.doesNotMatch(await drawn.text(), /<link/i);
	assert.equal((await fetch(`${base}${sent.id}/file/0/html`)).status, 404, "a PDF is not a page");
	assert.equal((await fetch(`http://127.0.0.1:${port}/attached/not-a-key/${sent.id}/file/1/html`)).status, 404);
	// Code for a preview, as coloured tokens: the page by its extension, and nothing for a file that is not text.
	const lit = (await (await fetch(`${base}${sent.id}/file/1/highlight`)).json()) as { language: string; lines: [string, string][][] };
	assert.equal(lit.language, "html");
	assert.equal(lit.lines[0]!.map(([, text]) => text).join(""), page, "every character is kept, only split by what it is");
	assert.ok(lit.lines[0]!.some(([scope]) => scope === "tag"));
	assert.equal((await fetch(`${base}${sent.id}/file/0/highlight`)).status, 404, "a PDF is not code");
	assert.equal(html.headers.get("x-content-type-options"), "nosniff");
	assert.equal(await html.text(), page);
	// A file that cannot be read any more answers as missing; thrown unhandled, it would end the daemon.
	const inbox = (await readdir(tmp.dir, { recursive: true })).filter((name) => name.endsWith("page.html"));
	assert.equal(inbox.length, 1);
	await chmod(join(tmp.dir, inbox[0]!), 0);
	assert.equal((await fetch(`${base}${sent.id}/file/1/highlight`)).status, 404);
	assert.equal((await fetch(`${base}${sent.id}/file/3`)).status, 404, "only the files it brought");

	// A PDF's pages, for a preview: its count, then each page as a picture.
	assert.deepEqual(await (await fetch(`${base}${sent.id}/file/2/pages`)).json(), { pages: 2 });
	const second = await fetch(`${base}${sent.id}/file/2/page/2`);
	assert.equal(second.status, 200);
	assert.equal(second.headers.get("content-type"), "image/png");
	assert.deepEqual([...Buffer.from(await second.arrayBuffer()).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], "a PNG");
	assert.equal((await fetch(`${base}${sent.id}/file/2/page/3`)).status, 404, "past its last page");
	assert.deepEqual(await (await fetch(`${base}${sent.id}/file/0/pages`)).json(), { pages: 0 }, "a broken PDF has no pages to show");
	assert.equal((await fetch(`${base}${sent.id}/file/1/pages`)).status, 404, "only a PDF has pages");
	assert.equal((await fetch(`http://127.0.0.1:${port}/attached/not-a-key/${sent.id}/file/0`)).status, 404, "an unknown key");

	rmSync(sent.files![0]!.path);
	assert.equal((await fetch(`${base}${sent.id}/file/0`)).status, 404, "an expired file is gone");
	await device(tmp.paths.socket, "revoke", "gem");
	assert.equal((await fetch(`${base}${sent.id}/file/1`)).status, 404, "a revoked device's key stops working");
});

test("WebSocket retake, Back and Forward change only art, survive restart, and replay once", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const faux = fauxProvider();
	faux.setResponses([fauxAssistantMessage("the words stay put")]);
	const face = fauxProvider({ provider: "face", models: [{ id: "director" }] });
	face.setResponses([fauxAssistantMessage('{"expression":"smug"}'), fauxAssistantMessage('{"expression":"warm"}')]);
	const config = { remote: { port: 0 }, model: { chat: { provider: "faux", modelId: "faux-1", thinkingLevel: "off" as const }, expression: { provider: "face", modelId: "director", thinkingLevel: "off" as const } } };
	let daemon = await openTestDaemon({ ...tmp, faux, providers: [face], config });
	t.after(() => daemon.close());
	const token = ((await device(tmp.paths.socket, "add", "gem")) as Extract<Reply, { type: "devices" }>).token!;
	let desktop = await attachView(tmp.paths.socket); t.after(() => desktop.close());
	await ask(tmp.paths.socket, "keep this reply", "words", "gui");
	const current = () => desktop.items().findLast((i): i is Extract<ViewItem, { kind: "assistant" }> => i.kind === "assistant")!;
	await until(() => !!current()?.artVersion);
	const original = { ...current() };
	const dialogue = lines(desktop.items());
	let phone = await connect((await daemon.status()).remote!.port); t.after(() => phone.ws.terminate());
	const attachPhone = async () => {
		phone.send({ op: "hello", requestId: "hello", token, protocol: 1 }); await phone.reply("hello", "hello");
		phone.send({ op: "attach", requestId: "attach" }); await phone.reply("attach", "view");
	};
	await attachPhone();
	phone.send({ op: "retake", requestId: "take", reply: original.id, revision: original.artVersion });
	assert.equal((await phone.reply("take")).type, "reply");
	await until(() => current().take === 1);
	assert.equal(current().expression, "warm");
	assert.notEqual(current().pose, original.pose);
	assert.equal(current().at, original.at, "retake changes selection time, never the panel's lighting time");
	assert.deepEqual(lines(desktop.items()), dialogue);
	const retaken = { ...current() };
	phone.send({ op: "retake", requestId: "take", reply: original.id, revision: original.artVersion });
	await until(() => phone.replies.filter((r) => r.type === "reply" && r.requestId === "take").length === 2);
	assert.equal(face.state.callCount, 2, "same request replays without a third model call");
	phone.send({ op: "retake", requestId: "stale", reply: original.id, revision: original.artVersion });
	assert.equal((await phone.reply("stale")).type, "error");
	phone.send({ op: "retake", requestId: "missing", reply: "99999999", revision: "" });
	assert.equal((await phone.reply("missing")).type, "error");
	desktop.close(); phone.ws.terminate(); await daemon.close();
	daemon = await openTestDaemon({ ...tmp, faux, providers: [face], config });
	desktop = await attachView(tmp.paths.socket);
	phone = await connect((await daemon.status()).remote!.port);
	await attachPhone();
	assert.equal(current().take, 1);
	const client = await Client.open(tmp.paths.socket); t.after(() => client.close());
	await client.request({ op: "attach", requestId: "desktop" });
	assert.equal((await client.request({ op: "restore", requestId: "back", reply: original.id, revision: current().artVersion! })).type, "reply");
	await until(() => current().take === 0);
	const restored = current();
	assert.deepEqual([restored.expression, restored.pose, restored.side, restored.expressionAt, restored.at], [original.expression, original.pose, original.side, original.expressionAt, original.at]);
	assert.equal(face.state.callCount, 2, "restart does not backfill, Back does not use a model");
	assert.deepEqual(lines(desktop.items()), dialogue);
	let phoneItems: ViewItem[] = [];
	for (const reply of phone.replies) if (reply.type === "view") phoneItems = "reset" in reply ? reply.items : applyChanges(phoneItems, reply.changes);
	await until(() => phone.replies.some((r) => r.type === "view" && "changes" in r && r.changes.some((c) => c.op === "put" && c.item.kind === "assistant" && c.item.take === 0)));
	phoneItems = [];
	for (const reply of phone.replies) if (reply.type === "view") phoneItems = "reset" in reply ? reply.items : applyChanges(phoneItems, reply.changes);
	assert.deepEqual(phoneItems, desktop.items(), "both clients see the same art and take history");
	phone.send({ op: "advance", requestId: "forward", reply: original.id, revision: restored.artVersion });
	assert.equal((await phone.reply("forward")).type, "reply");
	await until(() => current().take === 1);
	assert.deepEqual([current().expression, current().pose, current().side, current().expressionAt, current().at], [retaken.expression, retaken.pose, retaken.side, retaken.expressionAt, retaken.at]);
	phone.send({ op: "advance", requestId: "forward", reply: original.id, revision: restored.artVersion });
	await until(() => phone.replies.filter((r) => r.type === "reply" && r.requestId === "forward").length === 2);
	assert.equal((await client.request({ op: "advance", requestId: "stale-forward", reply: original.id, revision: restored.artVersion! })).type, "error");
	assert.equal((await client.request({ op: "advance", requestId: "no-later", reply: original.id, revision: current().artVersion! })).type, "error");
	assert.equal(current().takes!.length, 2);
	assert.equal(face.state.callCount, 2, "Forward and its replay never call the model");
	assert.deepEqual(lines(desktop.items()), dialogue);
	await until(() => phone.replies.some((r) => r.type === "view" && "changes" in r && r.changes.some((c) => c.op === "put" && c.item.kind === "assistant" && c.item.take === 1)));
	phoneItems = [];
	for (const reply of phone.replies) if (reply.type === "view") phoneItems = "reset" in reply ? reply.items : applyChanges(phoneItems, reply.changes);
	assert.deepEqual(phoneItems, desktop.items(), "Forward reaches both clients too");
});

test("a paired device reads the daemon's quota over HTTP with its token, and nothing without one", async (t) => {
	const { tmp, port } = await remoteDaemon(t);
	const token = ((await device(tmp.paths.socket, "add", "cog")) as Extract<Reply, { type: "devices" }>).token!;
	const url = `http://127.0.0.1:${port}/quota`;
	assert.equal((await fetch(url)).status, 401, "no token");
	assert.equal((await fetch(url, { headers: { Authorization: "Bearer not-a-token" } })).status, 401, "a wrong token");
	const answer = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
	assert.equal(answer.status, 200);
	assert.deepEqual(await answer.json(), { quotas: [] }, "no accounts configured, so none to report");
	assert.equal((await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${token}` } })).status, 404, "only GET");
});

test("attach with client app or legacy apk suppresses ntfy pushes while the phone app is open", async (t) => {
	const pushed: string[] = [];
	const ntfy = createServer((req, res) => {
		let body = "";
		req.setEncoding("utf8");
		req.on("data", (chunk) => (body += chunk));
		req.on("end", () => { pushed.push(body); res.end("ok"); });
	});
	await new Promise<void>((resolve) => ntfy.listen(0, "127.0.0.1", resolve));
	t.after(() => ntfy.close());
	const ntfyPort = (ntfy.address() as { port: number }).port;
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const faux = fauxProvider();
	faux.setResponses([fauxAssistantMessage("First."), fauxAssistantMessage("Second."), fauxAssistantMessage("Third."), fauxAssistantMessage("Fourth."), fauxAssistantMessage("Fifth.")]);
	const daemon = await openTestDaemon({ ...tmp, faux, config: { remote: { port: 0 }, ntfy: { url: `http://127.0.0.1:${ntfyPort}/june` } } });
	t.after(() => daemon.close());
	const port = (await daemon.status()).remote!.port;
	const token = ((await device(tmp.paths.socket, "add", "gem")) as Extract<Reply, { type: "devices" }>).token!;

	// Phone attached with new client "app": reply is not pushed.
	const appConn = await connect(port);
	t.after(() => appConn.ws.terminate());
	appConn.send({ op: "hello", requestId: "h1", token, protocol: 1 });
	await appConn.reply("h1", "hello");
	appConn.send({ op: "attach", requestId: "a1", client: "app" });
	await appConn.reply("a1", "view");
	await ask(tmp.paths.socket, "from app", "m1", "app");
	await new Promise((r) => setTimeout(r, 250));
	assert.deepEqual(pushed, [], "no push while client app is attached");
	appConn.ws.close();
	await appConn.closed;

	// Legacy phone attached with client "apk": reply is also not pushed.
	const apkConn = await connect(port);
	t.after(() => apkConn.ws.terminate());
	apkConn.send({ op: "hello", requestId: "h2", token, protocol: 1 });
	await apkConn.reply("h2", "hello");
	apkConn.send({ op: "attach", requestId: "a2", client: "apk" });
	await apkConn.reply("a2", "view");
	await ask(tmp.paths.socket, "from old apk", "m2", "apk");
	await new Promise((r) => setTimeout(r, 250));
	assert.deepEqual(pushed, [], "no push while legacy client apk is attached");
	apkConn.ws.close();
	await apkConn.closed;

	// With no phone app open, a reply to an app message pushes through ntfy.
	await ask(tmp.paths.socket, "closed now", "m3", "app");
	await until(() => pushed.length === 1);
	assert.deepEqual(pushed, ["Third."]);

	// A phone that speaks replies hears the next one's number. Its screen is closed though its link is still up (away),
	// and what fetches the reply does not count as the app on screen.
	const away = await connect(port);
	t.after(() => away.ws.terminate());
	away.send({ op: "hello", requestId: "h3", token, protocol: 1 });
	await away.reply("h3", "hello");
	away.send({ op: "push", requestId: "p3", endpoint: `http://127.0.0.1:${ntfyPort}/gem`, replies: true });
	await away.reply("p3", "push");
	away.send({ op: "attach", requestId: "a3", client: "app" });
	await away.reply("a3", "view");
	away.send({ op: "away", requestId: "w3", away: true });
	await ask(tmp.paths.socket, "left the app", "m4", "app");
	await until(() => pushed.length === 3);
	assert.equal(pushed[1], "Fourth.");
	const number = /^reply (\d+) \d+$/.exec(pushed.at(-1)!)?.[1];
	assert.ok(number);
	const speaker = await connect(port);
	t.after(() => speaker.ws.terminate());
	speaker.send({ op: "hello", requestId: "h4", token, protocol: 1 });
	await speaker.reply("h4", "hello");
	speaker.send({ op: "attach", requestId: "a4", client: "speaker" });
	await speaker.reply("a4", "view");
	speaker.send({ op: "speech", requestId: "s4", mode: "auto", item: number, local: true, arrived: true });
	await until(() => speaker.replies.some((r) => r.type === "speech" && r.state === "text" && r.text === "Fourth."));
	away.send({ op: "away", requestId: "w4", away: false });
	await ask(tmp.paths.socket, "back again", "m5", "app");
	await new Promise((r) => setTimeout(r, 250));
	assert.equal(pushed.length, 3, "back on screen, nothing is pushed");
});
