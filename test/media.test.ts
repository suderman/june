import assert from "node:assert/strict";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { WebSocket } from "ws";
import { Devices } from "../src/devices.ts";
import { mediaFile, readMedia } from "../src/media.ts";
import { startRemote } from "../src/remote.ts";
import { startRunnerLink } from "../src/runner-link.ts";
import { createRunnerHub, RunnerRefused } from "../src/runners.ts";
import type { Logger } from "../src/runtime.ts";
import { tempDir, until } from "./helpers.ts";

const quiet = { debug() {}, info() {}, warn() {}, error() {} } as unknown as Logger;

/** A home with media in Org, a runtime folder and outside both. */
async function home() {
	const tmp = await tempDir();
	const h = join(tmp.dir, "home");
	await mkdir(join(h, "org/projects/p/2026-12-14-t"), { recursive: true });
	await mkdir(join(h, ".local/state/org-work/p/t"), { recursive: true });
	await mkdir(join(h, "secret"), { recursive: true });
	await writeFile(join(h, "org/projects/p/2026-12-14-t/shot.png"), Buffer.from("89504e470d0a1a0a", "hex"));
	await writeFile(join(h, ".local/state/org-work/p/t/clip.mp4"), Buffer.from("0123456789"));
	await writeFile(join(h, "org/projects/p/notes.txt"), "words");
	await writeFile(join(h, "org/projects/p/plan.org"), "* One\n* Two\n");
	await mkdir(join(h, "tmp"), { recursive: true });
	await writeFile(join(h, "tmp/built.png"), "built");
	await writeFile(join(h, "secret/key.png"), "not media of yours");
	await symlink(join(h, "secret/key.png"), join(h, "org/projects/p/escape.png"));
	await symlink(join(h, "org/projects/p/notes.txt"), join(h, "org/projects/p/renamed.png"));
	return { tmp, h };
}

test("only media files inside the home's media folders are found", async (t) => {
	const { tmp, h } = await home();
	t.after(tmp.cleanup);
	assert.deepEqual(mediaFile(join(h, "org/projects/p/2026-12-14-t/shot.png"), h), { file: join(h, "org/projects/p/2026-12-14-t/shot.png"), name: "shot.png", mimeType: "image/png", size: 8 });
	assert.equal(mediaFile("~/.local/state/org-work/p/t/clip.mp4", h)?.mimeType, "video/mp4", "~/ is the home");
	assert.equal(mediaFile(join(h, "org/projects/p/notes.txt"), h, join(h, "tmp")), undefined, "not a media type");
	assert.equal(mediaFile(join(h, "secret/key.png"), h, join(h, "tmp")), undefined, "outside the media folders");
	assert.equal(mediaFile(join(h, "org/projects/p/escape.png"), h, join(h, "tmp")), undefined, "a link out of them");
	assert.equal(mediaFile(join(h, "org/projects/p/renamed.png"), h, join(h, "tmp")), undefined, "a link named as media to something else");
	assert.equal(mediaFile(join(h, "org/../secret/key.png"), h, join(h, "tmp")), undefined, "dot-dot out of them");
	assert.equal(mediaFile("org/projects/p/2026-12-14-t/shot.png", h, join(h, "tmp")), undefined, "a relative path");
	assert.equal(mediaFile(join(h, "org/projects/p/missing.png"), h, join(h, "tmp")), undefined, "a missing file");
	assert.equal(mediaFile(join(h, "tmp/built.png"), h, join(h, "tmp"))?.name, "built.png", "the temporary folder");
	assert.deepEqual(readMedia({ path: join(h, "org/projects/p/2026-12-14-t/shot.png") }, h), { name: "shot.png", mimeType: "image/png", size: 8, data: "iVBORw0KGgo=" });
	assert.throws(() => readMedia({ path: join(h, "secret/key.png") }, h, join(h, "tmp")), /no such media file/);
	assert.throws(() => readMedia({ path: join(h, "org/projects/p/2026-12-14-t/shot.png"), more: 1 }, h), /takes no field more/);
});

test("a paired device gets media by its hello's path, one range at a time, and nothing without its key", async (t) => {
	const { tmp, h } = await home();
	t.after(tmp.cleanup);
	const devices = new Devices(join(tmp.dir, "devices.json"));
	const { token } = devices.add("phone");
	const asked: [string, string][] = [];
	const remote = await startRemote({
		port: 0,
		devices,
		log: quiet,
		session: () => ({ handle() {}, close() {} }),
		media: async (host, path) => {
			asked.push([host, path]);
			const found = mediaFile(path, h, join(h, "tmp"));
			return found && { path: found.file, name: found.name, mimeType: found.mimeType };
		},
	});
	t.after(() => remote.close());
	const ws = new WebSocket(`ws://127.0.0.1:${remote.port}/`);
	t.after(() => ws.close());
	const hello = new Promise<Record<string, unknown>>((resolve) => ws.on("message", (data) => resolve(JSON.parse(data.toString()))));
	await new Promise<void>((resolve) => ws.once("open", () => resolve()));
	ws.send(JSON.stringify({ op: "hello", requestId: "h", token, protocol: 1 }));
	const greeting = await hello;
	assert.match(String(greeting.media), /^\/media\/[\w-]+\/$/);
	const base = `http://127.0.0.1:${remote.port}${greeting.media}`;
	const clip = encodeURIComponent("~/.local/state/org-work/p/t/clip.mp4");

	const whole = await fetch(`${base}cog/${clip}`);
	assert.equal(whole.status, 200);
	assert.equal(whole.headers.get("content-type"), "video/mp4");
	assert.equal(whole.headers.get("accept-ranges"), "bytes");
	assert.equal(await whole.text(), "0123456789");
	assert.deepEqual(asked[0], ["cog", "~/.local/state/org-work/p/t/clip.mp4"], "the host and the path, decoded");

	const part = await fetch(`${base}cog/${clip}`, { headers: { range: "bytes=2-5" } });
	assert.equal(part.status, 206);
	assert.equal(part.headers.get("content-range"), "bytes 2-5/10");
	assert.equal(await part.text(), "2345");
	const tail = await fetch(`${base}cog/${clip}`, { headers: { range: "bytes=-3" } });
	assert.equal(await tail.text(), "789");
	assert.equal((await fetch(`${base}cog/${clip}`, { headers: { range: "bytes=20-" } })).status, 416);

	assert.equal((await fetch(`${base}cog/${encodeURIComponent(join(h, "secret/key.png"))}`)).status, 404, "outside the media folders");
	assert.equal((await fetch(`${base}cog/${clip}/pages`)).status, 404, "pages only for a PDF");
	assert.equal((await fetch(`http://127.0.0.1:${remote.port}/media/not-a-key/cog/${clip}`)).status, 404, "an unknown key");
	devices.revoke("phone");
	assert.equal((await fetch(`${base}cog/${clip}`)).status, 404, "a revoked device's key");
});

test("the daemon reads a runner host's media over its channel, and the runner checks the path again", async (t) => {
	const { tmp, h } = await home();
	t.after(tmp.cleanup);
	const devices = new Devices(join(tmp.dir, "devices.json"));
	const tokenFile = join(tmp.dir, "token");
	await writeFile(tokenFile, `${devices.add("cog").token}\n`);
	const hub = createRunnerHub({ host: "kit", hosts: ["kit", "cog"], state: join(tmp.dir, "state"), log: quiet, pingMs: 1_000 });
	const remote = await startRemote({ port: 0, devices, log: quiet, session: () => ({ handle() {}, close() {} }), runner: (hello, device, socket) => hub.accept(hello, device, socket), helloMs: 2_000, pingMs: 60_000 });
	// The runner reads the home it runs in.
	const was = { HOME: process.env.HOME, TMPDIR: process.env.TMPDIR };
	Object.assign(process.env, { HOME: h, TMPDIR: join(h, "tmp") });
	t.after(() => {
		for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
	});
	const link = startRunnerLink({ url: `ws://127.0.0.1:${remote.port}/runner`, tokenFile, host: "cog", log: quiet, media: true, retryMs: [50] });
	t.after(async () => {
		await link.close();
		hub.close();
		await remote.close();
	});
	await until(async () => hub.connected("cog") !== undefined, 5_000);
	assert.ok(hub.connected("cog")!.capabilities.includes("read-media"));
	assert.ok(!hub.connected("cog")!.capabilities.includes("stop-task"), "media without the task commands");
	const read = (await hub.command("cog", "read-media", { path: "~/org/projects/p/2026-12-14-t/shot.png" })) as { name: string; data: string };
	assert.deepEqual([read.name, read.data], ["shot.png", "iVBORw0KGgo="]);
	const doc = (await hub.command("cog", "read-document", { path: "~/org/projects/p/plan.org", search: "*Two" })) as { path: string; text: string };
	assert.deepEqual([doc.path, doc.text], ["~/org/projects/p/plan.org", "* Two"], "its documents too");
	await assert.rejects(hub.command("cog", "read-document", { path: "~/org/projects/p/notes.txt" }), /no such document/);
	await assert.rejects(hub.command("cog", "read-media", { path: join(h, "secret/key.png") }), (error: Error) => error instanceof RunnerRefused && /no such media file/.test(error.message));
	await assert.rejects(hub.command("cog", "stop-task", { file: "x" }), /not a runner command|does not support|unavailable/i);
});
