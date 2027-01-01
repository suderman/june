import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chmod, mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { configure, defineExtension, defineTool } from "@earendil-works/pi-durable";
import { obj } from "@earendil-works/pi-schema";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, type ToolResultMessage } from "@earendil-works/pi-ai";
import { WebSocket } from "ws";
// @ts-expect-error The desktop client's modules are plain JavaScript, shared with QML.
import { panels } from "../desktop/strip.mjs";
// @ts-expect-error As above.
import { lines as consoleLines } from "../desktop/console.mjs";
import { inboxFile } from "../src/daemon.ts";
import { shownFiles } from "../src/shown.ts";
import { createShowExtension } from "../src/tools/show.ts";
import { Client, type Reply } from "../src/protocol.ts";
import { applyChanges, diff, fold, type ViewItem } from "../src/transcript.ts";
import { BACKGROUND_CONTEXT as BG } from "@earendil-works/chord/context";
import { ask, attachView, openTestDaemon, routed, tempDir, until } from "./helpers.ts";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP4z8DAAMIM/4EAAB/uBfsL2WiLAAAAAElFTkSuQmCC", "base64");

test("a show result names its files on lines of their own, and nothing else in it counts", () => {
	const text = 'Shown to Alex beside your reply: fix.nix (text/plain, 12 B).\n[shown {"name":"fix.nix","mimeType":"text/plain","size":12,"path":"/i/fix.nix","language":"nix"}]\n[shown {"name":1}]\n[shown not json]\n[shown {"name":"a.png","mimeType":"image/png","size":3,"path":"/i/a.png"}][image]';
	assert.deepEqual(shownFiles(text), [{ name: "fix.nix", mimeType: "text/plain", size: 12, path: "/i/fix.nix", language: "nix" }, { name: "a.png", mimeType: "image/png", size: 3, path: "/i/a.png" }], "a picture block read after it on the same line is no matter");
});

test("a shown HTML file is a page, also one saved as plain text before; a snippet of HTML stays source", async (t) => {
	const old = (extra: object) => `[shown ${JSON.stringify({ name: "review.html", mimeType: "text/plain", size: 9, path: "/i/review.html", ...extra })}]`;
	const type = (text: string) => shownFiles(text)[0]!.mimeType;
	assert.equal(type(old({})), "text/html");
	assert.equal(type(old({ name: "REVIEW.HTM" })), "text/html");
	assert.equal(type(old({ language: "html" })), "text/plain", "she wrote it to be read");
	assert.equal(type(old({ name: "review.html.txt" })), "text/plain");

	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const path = join(tmp.dir, "review.html");
	await writeFile(path, "<p>hello</p>");
	const faux = fauxProvider();
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("show", { path })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxToolCall("show", { text: "<p>hello</p>", name: "snippet.html" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("The page, and how it is written."),
	]);
	const daemon = await openTestDaemon({ ...tmp, faux });
	t.after(() => daemon.close());
	const view = await attachView(tmp.paths.socket);
	t.after(() => view.close());
	await ask(tmp.paths.socket, "show me", "s1", "gui");
	await until(() => view.items().filter((i) => i.kind === "shown").length === 2);
	const shown = view.items().filter((i) => i.kind === "shown");
	assert.deepEqual(panels(view.items()).flatMap((p: any) => p.elements).filter((e: any) => e.kind === "shown").flatMap((e: any) => e.files).map((f: any) => [f.name, f.preview]), [["review.html", "html"], ["snippet.html", "text"]]);
	const served = await Promise.all(shown.map((i) => inboxFile(daemon.root, join(tmp.paths.state, "inbox"), i.id, 0)));
	assert.deepEqual(served.map((f) => f!.mimeType), ["text/html", "text/plain"], "the daemon draws the one and not the other");
});

test("June shows a picture and a snippet beside her reply: the view draws them on her side and the devices can fetch them", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const picture = join(tmp.dir, "panel.png");
	await writeFile(picture, PNG);
	const faux = fauxProvider();
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("show", { path: picture }), fauxToolCall("show", { text: "services.june.enable = true;\n", language: "nix" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Here is [[slide:panel.png mark 10,10,20,20]] the panel, and the line to add. [[slide:off]]"),
	]);
	const daemon = await openTestDaemon({ ...tmp, faux });
	t.after(() => daemon.close());
	const view = await attachView(tmp.paths.socket);
	t.after(() => view.close());
	assert.equal((await ask(tmp.paths.socket, "show me", "s1", "gui")).text, "Here is the panel, and the line to add.");
	// The view has a connection of its own, so the settled reply may be here before it.
	const last = () => view.items().findLast((i) => i.kind === "assistant" && i.text !== "");
	await until(() => { const i = last(); return view.items().filter((i) => i.kind === "shown").length === 2 && i?.kind === "assistant" && i.text.includes("to add."); });
	const reply = last();
	assert.ok(reply?.kind === "assistant");
	assert.equal(reply.text.trim(), "Here is the panel, and the line to add.", "nobody reads her cues");
	assert.deepEqual(reply.slides, [{ at: 8, name: "panel.png", how: "mark", box: [10, 10, 20, 20] }, { at: reply.text.length }]);

	// The two calls run at once, so either may finish first.
	const shown = view.items().filter((i) => i.kind === "shown").sort((a, b) => (a.kind === "shown" && b.kind === "shown" ? a.files[0]!.name.localeCompare(b.files[0]!.name) : 0));
	assert.deepEqual(
		shown.map((i) => i.kind === "shown" && i.files),
		[[{ name: "panel.png", size: PNG.length, mimeType: "image/png" }], [{ name: "snippet.nix", size: 29, mimeType: "text/plain", language: "nix" }]],
		"the view names each file, not where the inbox keeps it",
	);
	const inbox = join(tmp.paths.state, "inbox");
	const served = await Promise.all(shown.map((i) => inboxFile(daemon.root, inbox, i.id, 0)));
	assert.deepEqual(readFileSync(served[0]!.path), PNG, "the picture's copy in the inbox is served");
	assert.equal(served[0]!.mimeType, "image/png");
	assert.equal(readFileSync(served[1]!.path, "utf8"), "services.june.enable = true;\n");
	assert.equal(await inboxFile(daemon.root, inbox, shown[0]!.id, 1), undefined, "only what was shown");

	const panel = panels(view.items())[0];
	const card = panel.elements.filter((e: any) => e.kind === "shown");
	assert.equal(card.length, 1, "shows in a row make one card");
	assert.deepEqual(card[0].files.map((f: any) => [f.id, f.n, f.name, f.preview]).sort(), shown.map((i) => [i.id, 0, i.kind === "shown" ? i.files[0]!.name : "", i.kind === "shown" && i.files[0]!.mimeType === "image/png" ? "picture" : "text"]).sort(), "each file keeps the show it came from, for its address");
	assert.ok(consoleLines(panel).some((l: any) => l.text === "shown: snippet.nix (29 B)"), "the console says it in words");
});

test("explicit show results are public during private checks, without exposing their tools or inputs", () => {
	const file = { name: "panel.png", mimeType: "image/png", size: PNG.length, path: "/inbox/panel.png" };
	const result = (id: number, toolName = "show", isError = false, text = `[shown ${JSON.stringify(file)}]`) => ({
		id, kind: "pi.tool-result", model: [{ toolCallId: `c${id}`, toolName, isError, content: [{ type: "text", text }] }],
	});
	for (const source of ["work", "follow", "watch", "heartbeat"]) for (const legacy of [false, true]) {
		const input = legacy ? { id: 1, kind: "pi.user", model: [{ content: `[${source}] private report` }] } : { id: 1, kind: "june.input", data: { source, text: "private report" } };
		const entries = [input, result(2), result(3, "show", true), result(4, "bash"), result(5, "show", false, "no marker")];
		const before = fold([input], {});
		const normal = fold(entries, {});
		const detailed = fold(entries, {}, false, { detail: true });
		const expected = [{ kind: "shown", id: "2", files: [{ name: file.name, mimeType: file.mimeType, size: file.size }] }];
		assert.deepEqual(normal.items, expected, `${source}, legacy=${legacy}: only the explicit successful show is public, even without a reply`);
		assert.deepEqual(detailed.items.filter(i => i.kind === "shown"), expected);
		assert.ok(detailed.items.filter(i => i.kind !== "shown").every(i => "private" in i && i.private));
		assert.deepEqual(applyChanges(before.items, diff(before.items, normal.items, new Map())), normal.items);
		assert.deepEqual(fold(entries, {}), normal, "replay is stable");
	}
});

test("a work report shows two pictures beside the reply, through live updates, detail and reconnect", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const pictures = [join(tmp.dir, "desktop.png"), join(tmp.dir, "mobile.png")];
	await Promise.all(pictures.map(path => writeFile(path, PNG)));
	const faux = fauxProvider();
	let workerPrompt = "";
	faux.setResponses(routed([
		fauxAssistantMessage([fauxToolCall("work", { brief: "Prepare the pictures." })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Getting the pictures."),
		fauxAssistantMessage([...pictures.map(path => fauxToolCall("show", { path })), fauxToolCall("show", { path: join(tmp.dir, "gone.png") })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Here are both pictures."),
	], [(ctx) => {
		workerPrompt = JSON.stringify(ctx.messages.filter(m => m.role === "system"));
		return fauxAssistantMessage(`The pictures are ready at ${pictures.join(" and ")}. Show them in your reply.`);
	}]));
	const daemon = await openTestDaemon({ ...tmp, faux, config: { remote: { port: 0 } } });
	t.after(() => daemon.close());
	const view = await attachView(tmp.paths.socket);
	t.after(() => view.close());
	await ask(tmp.paths.socket, "show both pictures", "work-pictures", "gui");
	await until(() => view.items().some(i => i.kind === "assistant" && i.text === "Here are both pictures."));
	assert.doesNotMatch(workerPrompt, /"name":"show"/, "workers cannot promise cards from a conversation clients never read");
	assert.match(workerPrompt, /return.*paths.*main.*show/i, "the worker knows the supported handoff");
	const shown = view.items().filter(i => i.kind === "shown");
	assert.equal(shown.length, 2);
	assert.ok(shown.every(i => !i.private));
	assert.ok(!view.items().some(i => i.kind === "tool" && i.name === "show"), "private tool calls and failures stay hidden");
	const cards = (items: readonly ViewItem[]) => panels(items).flatMap((p: any) => p.elements).filter((e: any) => e.kind === "shown");
	const files = cards(view.items()).flatMap((e: any) => e.files);
	assert.deepEqual(files.map((f: any) => f.name).sort(), ["desktop.png", "mobile.png"]);
	assert.ok(files.every((f: any) => f.preview === "picture"));
	const full = await view.detail(true);
	assert.equal(full.type, "view");
	assert.deepEqual(view.items().filter(i => i.kind === "shown"), shown);
	assert.deepEqual(cards(view.items()), cards(shown), "detail does not hide or duplicate the cards");
	await view.detail(false);
	const again = await attachView(tmp.paths.socket);
	t.after(() => again.close());
	assert.deepEqual(again.items(), view.items(), "reconnect recovers both cards without rerunning show");

	// A paired fixture device fetches the bytes through the real HTTP file route.
	const client = await Client.open(tmp.paths.socket);
	t.after(() => client.close());
	const added = await client.request({ op: "device", requestId: "pair", action: "add", name: "show-probe" });
	assert.ok(added.type === "devices" && added.token);
	const port = (await daemon.status()).remote!.port;
	const ws = new WebSocket(`ws://127.0.0.1:${port}/`);
	t.after(() => ws.terminate());
	await new Promise<void>(resolve => ws.once("open", resolve));
	const hello = new Promise<Reply>(resolve => ws.once("message", data => resolve(JSON.parse(data.toString()))));
	ws.send(JSON.stringify({ op: "hello", requestId: "hello", protocol: 1, token: added.token }));
	const reply = await hello;
	assert.ok(reply.type === "hello" && reply.attached);
	for (const item of shown) {
		const response: Response = await fetch(`http://127.0.0.1:${port}${reply.attached}${item.id}/file/0`);
		assert.equal(response.status, 200);
		assert.equal(response.headers.get("content-type"), "image/png");
		assert.deepEqual(Buffer.from(await response.arrayBuffer()), PNG);
	}
});

test("an existing worker with show enabled gets an honest refusal before any file is saved", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	// Restore the inherited tool configuration an already-running worker can retain across an upgrade.
	const legacy = defineExtension({ name: "legacy-worker-fixture", tools: [defineTool({
		name: "restore_show", description: "Restore show in this worker for the legacy-configuration fixture.", parameters: obj({}), replay: "safe",
		execute: async (_args, api, context) => {
			await api.commit(tx => configure(tx, api.conversationId, { extensions: { add: [createShowExtension(join(tmp.paths.state, "inbox"), "kit")] } }), context);
			return { output: [{ type: "text", text: "Legacy worker configuration restored." }] };
		},
	})] });
	const faux = fauxProvider();
	let workerResults: ToolResultMessage[] = [];
	faux.setResponses(routed([
		fauxAssistantMessage([fauxToolCall("work", { brief: "Try to show a snippet." })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Checking."),
		fauxAssistantMessage("The worker cannot show cards directly."),
	], [
		fauxAssistantMessage([fauxToolCall("restore_show", {})], { stopReason: "toolUse" }),
		fauxAssistantMessage([
			fauxToolCall("show", { text: "Must stay private", name: "worker.txt" }),
			fauxToolCall("show", { path: join(tmp.dir, "missing.png") }),
			fauxToolCall("show", { url: "file:///not-a-page" }),
		], { stopReason: "toolUse" }),
		(ctx) => {
			workerResults = ctx.messages.filter((m): m is ToolResultMessage => m.role === "toolResult" && m.toolName === "show");
			return fauxAssistantMessage("Return file paths to the main thread instead of showing them here.");
		},
	]));
	const daemon = await openTestDaemon({ ...tmp, faux, extensions: [legacy] });
	t.after(() => daemon.close());
	const view = await attachView(tmp.paths.socket);
	t.after(() => view.close());
	await ask(tmp.paths.socket, "test worker display", "worker-display", "gui");
	await until(() => view.items().some(i => i.kind === "assistant" && i.text === "The worker cannot show cards directly."));
	assert.equal(workerResults.length, 3);
	for (const result of workerResults) {
		assert.equal(result.isError, true);
		assert.match(JSON.stringify(result.content), /only.*main conversation.*[Rr]eturn.*paths.*report/);
		assert.doesNotMatch(JSON.stringify(result.content), /Shown to|\[shown /);
	}
	await assert.rejects(stat(join(tmp.paths.state, "inbox")), { code: "ENOENT" }, "a refused show creates no inbox copy");
	assert.equal(view.items().filter(i => i.kind === "shown").length, 0);
});

test("a text file without a known extension shows as text, and a path that is not there fails plainly", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	await writeFile(join(tmp.dir, "flake.lock.nix"), "{ }\n");
	const faux = fauxProvider();
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("show", { path: join(tmp.dir, "flake.lock.nix") }), fauxToolCall("show", { path: join(tmp.dir, "gone.txt") })], { stopReason: "toolUse" }),
		fauxAssistantMessage("One of them was there."),
	]);
	const daemon = await openTestDaemon({ ...tmp, faux });
	t.after(() => daemon.close());
	const view = await attachView(tmp.paths.socket);
	t.after(() => view.close());
	await ask(tmp.paths.socket, "show both", "s2", "gui");
	await until(() => view.items().some((i) => i.kind === "shown"));
	assert.deepEqual(view.items().filter((i) => i.kind === "shown").map((i) => i.kind === "shown" && i.files[0]!.mimeType), ["text/plain"]);
	assert.ok(view.items().some((i) => i.kind === "tool" && i.name === "show" && i.status === "error"), "the missing file is the tool's error");
});

test("a web page shows as the picture a browser draws of it, and only an http or https page", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	// A stand-in for Chromium: it writes a picture where --screenshot says, as the real one does.
	const bin = join(tmp.dir, "bin");
	await mkdir(bin);
	await writeFile(join(bin, "chromium"), `#!/bin/sh\nfor a in "$@"; do case $a in --screenshot=*) printf '%s' '${PNG.toString("base64")}' | base64 -d > "\${a#--screenshot=}";; esac; done\n`);
	await chmod(join(bin, "chromium"), 0o755);
	// And for systemd-run, which the daemon uses when it may not gain privileges: run what follows its options.
	await writeFile(join(bin, "systemd-run"), `#!/bin/sh\nwhile [ "\${1#-}" != "$1" ]; do shift; done\nexec "$@"\n`);
	await chmod(join(bin, "systemd-run"), 0o755);
	const path = process.env.PATH;
	process.env.PATH = `${bin}:${path}`;
	t.after(() => {
		process.env.PATH = path;
	});
	const faux = fauxProvider();
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("show", { url: "https://example.com/news" }), fauxToolCall("show", { url: "file:///etc/passwd" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("That is the page."),
	]);
	const daemon = await openTestDaemon({ ...tmp, faux });
	t.after(() => daemon.close());
	const view = await attachView(tmp.paths.socket);
	t.after(() => view.close());
	await ask(tmp.paths.socket, "show me the page", "s3", "gui");
	await until(() => view.items().some((i) => i.kind === "shown"));
	assert.deepEqual(view.items().filter((i) => i.kind === "shown").map((i) => i.kind === "shown" && i.files[0]), [{ name: "example.com.png", size: PNG.length, mimeType: "image/png" }]);
	const tools = view.items().filter((i) => i.kind === "tool" && i.name === "show");
	assert.deepEqual(tools.map((i) => i.kind === "tool" && i.status).sort(), ["done", "error"], "a file: address is refused");
	const seen = JSON.stringify((await daemon.root.context(BG)).messages);
	assert.match(seen, /kept image [0-9a-f]{64} image\/png/, "June sees the page she showed: kept beside the database, given back to her on each request");
});
