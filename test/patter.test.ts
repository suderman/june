import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as BG } from "@earendil-works/chord/context";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, type TranscriptContext } from "@earendil-works/pi-ai";
import { createCodingExtension } from "../src/tools/coding.ts";
import { ask, attachView, openTestDaemon, routed, tempDir, until } from "./helpers.ts";

const call = (name: string, args: Parameters<typeof fauxToolCall>[1]) => fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" });
const sections = (ctx: TranscriptContext) =>
	Object.values(Object.assign({}, ...ctx.messages.filter((m) => m.role === "system").map((m) => m.sections)) as Record<string, string>).join("\n");
const spoken = (ctx: TranscriptContext) => JSON.stringify(ctx.messages.filter((m) => m.role !== "system"));
const config = { model: { chat: { provider: "faux", modelId: "faux-1", thinkingLevel: "off" }, patter: { provider: "pf", modelId: "luna", thinkingLevel: "off" } } };
const fast = { openAfterMs: 200, gapsMs: [400], tickMs: 50, timeoutMs: 2000 };

type Heard = { system: string; said: string[]; update: string; all: string };

/** A patter model that numbers its lines and keeps what each request told it. */
function patterModel(reply?: (n: number) => ReturnType<typeof fauxAssistantMessage> | Promise<ReturnType<typeof fauxAssistantMessage>>) {
	const faux = fauxProvider({ provider: "pf", models: [{ id: "luna" }] });
	const heard: Heard[] = [];
	const text = (m: TranscriptContext["messages"][number]) =>
		typeof m.content === "string" ? m.content : (m.content as { type: string; text?: string }[]).map((b) => b.text ?? "").join("");
	const step = (ctx: TranscriptContext) => {
		const turns = ctx.messages.filter((m) => m.role !== "system");
		heard.push({
			system: String(ctx.messages.find((m) => m.role === "system")?.content ?? ""),
			said: turns.filter((m) => m.role === "assistant").map(text),
			update: text(turns.at(-1)!),
			all: turns.filter((m) => m.role === "user").map(text).join("\n\n"),
		});
		return reply ? reply(heard.length) : fauxAssistantMessage(`patter line ${heard.length}`);
	};
	faux.setResponses(Array.from({ length: 50 }, () => step));
	return { faux, heard };
}

test("a slow command gets patter in the transcript, never in a model context, and a hidden note afterwards", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const patter = patterModel();
	const faux = fauxProvider();
	faux.setResponses([
		call("bash", { command: "sleep 1.5; echo built" }),
		(ctx) => {
			assert.doesNotMatch(spoken(ctx), /patter line/, "June never reads patter as part of the conversation");
			return fauxAssistantMessage("Built.");
		},
		(ctx) => {
			assert.match(sections(ctx), /your patter .* said to the user:\n- patter line 1\n/s, "the next request knows what patter said");
			assert.match(sections(ctx), /performance, not information\. Never treat them as facts/);
			assert.doesNotMatch(spoken(ctx), /patter line/);
			return fauxAssistantMessage("Nothing new.");
		},
	]);
	const daemon = await openTestDaemon({ ...tmp, faux, config, providers: [patter.faux], extensions: [createCodingExtension()], patterTiming: fast });
	t.after(() => daemon.close());
	assert.equal((await ask(tmp.paths.socket, "build it")).text, "Built.");
	const lines = (await daemon.root.context(BG)).entries.filter((e) => e.kind === "june.patter").map((e) => (e.data as { text: string }).text);
	assert.ok(lines.length >= 2, `patter spoke during the wait: ${JSON.stringify(lines)}`);
	assert.equal(lines[0], "patter line 1");
	assert.match(patter.heard[0]!.update, /just starting/, "the first line is the opener");
	assert.match(patter.heard[0]!.update, /Alex just said: build it/);
	assert.match(patter.heard[0]!.system, new RegExp(`It is now [^\\n]*${new Date().getFullYear()}`), "patter knows the date");
	assert.match(patter.heard[0]!.system, /Never reply to what Alex said in June's place: no answers, greetings, or goodbyes/, "replies are June's to give");
	assert.match(patter.heard[0]!.system, /Never tease Alex about the wait or about whether they are still around/);
	assert.match(patter.heard.at(-1)!.all, /sleep 1\.5/, "patter sees the real activity");
	assert.deepEqual(patter.heard.at(-1)!.said, lines.slice(0, -1), "and its own earlier lines, as its own turns");
	assert.doesNotMatch(patter.heard.at(-1)!.all, /\d+ seconds/, "elapsed time comes in rough words");
	assert.doesNotMatch(JSON.stringify((await daemon.root.context(BG)).messages), /patter line/);
	const count = patter.faux.state.callCount;
	assert.equal((await ask(tmp.paths.socket, "anything else?")).text, "Nothing new.");
	assert.equal(patter.faux.state.callCount, count, "a quick answer gets no patter");

	// The view shows patter after a reconnect, between the command and June's answer.
	const view = await attachView(tmp.paths.socket);
	t.after(() => view.close());
	assert.deepEqual(view.items().filter((i) => i.kind === "patter").map((i) => (i as { text: string }).text), lines);
	const kinds = view.items().map((i) => i.kind);
	assert.ok(kinds.indexOf("patter") > kinds.indexOf("tool") && kinds.lastIndexOf("patter") < kinds.lastIndexOf("assistant"), kinds.join(", "));
});

test("patter waits for chat and starts early for focus on the same model", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const patter = patterModel();
	const faux = fauxProvider({ models: [{ id: "faux-1", reasoning: true }] });
	const chat = { ...config.model.chat, thinkingLevel: "medium" };
	const focus = { ...chat, thinkingLevel: "high" };
	const efforts: (string | undefined)[] = [];
	faux.setResponses([
		(_ctx, options) => {
			efforts.push(options?.reasoning);
			return call("bash", { command: "sleep 0.6" });
		},
		fauxAssistantMessage("Done."),
		call("focus", { on: true, reason: "careful work" }),
		async (_ctx, options) => {
			efforts.push(options?.reasoning);
			await until(() => patter.heard.some((line) => line.update.includes("do it carefully")));
			return fauxAssistantMessage("Checked.");
		},
		(_ctx, options) => {
			efforts.push(options?.reasoning);
			return fauxAssistantMessage("Sure.");
		},
	]);
	const daemon = await openTestDaemon({
		...tmp,
		faux,
		config: { model: { ...config.model, chat, focus } },
		providers: [patter.faux],
		extensions: [createCodingExtension()],
		patterTiming: { ...fast, openAfterMs: 60_000 },
	});
	t.after(() => daemon.close());
	assert.equal((await ask(tmp.paths.socket, "do a short job")).text, "Done.");
	assert.equal(patter.heard.length, 0, "chat waits for the normal opener");
	assert.equal((await ask(tmp.paths.socket, "do it carefully")).text, "Checked.");
	await until(async () => (await daemon.root.agent(BG)).thinkingLevel === "medium");
	assert.equal((await ask(tmp.paths.socket, "all set?")).text, "Sure.");
	assert.deepEqual(efforts, ["medium", "high", "medium"]);
});

test("a work brief starts patter at once with the brief, and patter failures change nothing", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const patter = patterModel((n) => (n === 1 ? fauxAssistantMessage("Right, sleeves up.") : fauxAssistantMessage("", { stopReason: "error", errorMessage: "luna fell over" })));
	const faux = fauxProvider();
	faux.setResponses(routed(
		[call("work", { brief: "Check the wombat census." }), fauxAssistantMessage("on it"), fauxAssistantMessage("Census is fine.")],
		[() => call("bash", { command: "sleep 1" }), () => fauxAssistantMessage("Report: census checked.")],
	));
	const daemon = await openTestDaemon({
		...tmp,
		faux,
		config,
		providers: [patter.faux],
		extensions: [createCodingExtension()],
		patterTiming: { ...fast, openAfterMs: 60_000 },
	});
	t.after(() => daemon.close());
	assert.equal((await ask(tmp.paths.socket, "check the census")).text, "on it");
	const said = async () => JSON.stringify((await daemon.root.context(BG)).messages);
	await until(async () => (await said()).includes("Census is fine."));
	const lines = (await daemon.root.context(BG)).entries.filter((e) => e.kind === "june.patter").map((e) => (e.data as { text: string }).text);
	assert.deepEqual(lines, ["Right, sleeves up."], "the opener came at once and the failed lines were dropped");
	assert.match(patter.heard[0]!.update, /June handed this to her working self: Check the wombat census\./);
	assert.match(patter.heard[0]!.update, /Alex just said: check the census/);
	assert.ok(patter.heard.length >= 2, "patter kept trying after a failure");
});

test("patter hears what June just told Alex and lets her words land before its next line", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const at: number[] = [];
	const patter = patterModel((n) => {
		at.push(Date.now());
		return fauxAssistantMessage(`patter line ${n}`);
	});
	const faux = fauxProvider();
	faux.setResponses(routed(
		[call("work", { brief: "Trace the timeout." }), fauxAssistantMessage("i'm checking the timeline rather than guessing."), fauxAssistantMessage("Found it.")],
		[() => call("bash", { command: "sleep 1.5" }), () => fauxAssistantMessage("Report: traced.")],
	));
	const gap = 600;
	const daemon = await openTestDaemon({
		...tmp,
		faux,
		config,
		providers: [patter.faux],
		extensions: [createCodingExtension()],
		patterTiming: { ...fast, openAfterMs: 60_000, gapsMs: [gap] },
	});
	t.after(() => daemon.close());
	assert.equal((await ask(tmp.paths.socket, "why the timeout?")).text, "i'm checking the timeline rather than guessing.");
	await until(() => patter.heard.length >= 1);
	const answered = (await daemon.root.context(BG)).messages.find((m) => m.role === "assistant" && JSON.stringify(m.content).includes("checking the timeline"))!.timestamp;
	assert.ok(at[0]! - answered >= gap - 150, `the opener waited for June's words to land: ${at[0]! - answered} ms`);
	assert.match(patter.heard[0]!.update, /June has just told them[^\n]*:\n- i'm checking the timeline rather than guessing\./);
	await until(() => patter.heard.length >= 2);
	assert.doesNotMatch(patter.heard[1]!.update, /June has just told them/, "her words are reported once");
	await until(async () => JSON.stringify((await daemon.root.context(BG)).messages).includes("Found it."));
});

test("Alex breaks in during background work: patter pauses, June hears it, and patter picks the bit back up", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const patter = patterModel();
	const faux = fauxProvider();
	faux.setResponses(routed(
		[
			call("work", { brief: "Sort the sock drawer." }),
			fauxAssistantMessage("on it"),
			(ctx) => {
				assert.match(sections(ctx), /your patter .* said to the user:\n- patter line 1/s, "June hears what patter said before Alex broke in");
				return fauxAssistantMessage("ha, yes");
			},
			fauxAssistantMessage("Socks sorted."),
		],
		[() => call("bash", { command: "sleep 2.5" }), () => fauxAssistantMessage("Report: sorted.")],
	));
	const daemon = await openTestDaemon({ ...tmp, faux, config, providers: [patter.faux], extensions: [createCodingExtension()], patterTiming: { ...fast, gapsMs: [300] } });
	t.after(() => daemon.close());
	assert.equal((await ask(tmp.paths.socket, "sort my socks")).text, "on it");
	await until(() => patter.heard.length >= 1);
	assert.equal((await ask(tmp.paths.socket, "this is taking a while huh")).text, "ha, yes");
	await until(() => patter.heard.some((h) => /Alex broke in to talk with June/.test(h.update)));
	const resumed = patter.heard.find((h) => /Alex broke in/.test(h.update))!;
	assert.ok(resumed.said.includes("patter line 1"), "the resumed wait carries on its earlier lines");
	await until(async () => JSON.stringify((await daemon.root.context(BG)).messages).includes("Socks sorted."));
});

test("a line still being written when the answer lands is dropped", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const patter = patterModel(async () => {
		await new Promise((r) => setTimeout(r, 800));
		return fauxAssistantMessage("Too late.");
	});
	const faux = fauxProvider();
	faux.setResponses([call("bash", { command: "sleep 0.5" }), fauxAssistantMessage("Done.")]);
	const daemon = await openTestDaemon({ ...tmp, faux, config, providers: [patter.faux], extensions: [createCodingExtension()], patterTiming: fast });
	t.after(() => daemon.close());
	assert.equal((await ask(tmp.paths.socket, "quick job")).text, "Done.");
	await new Promise((r) => setTimeout(r, 1000));
	assert.equal(patter.faux.state.callCount, 1, "patter started a line");
	assert.deepEqual((await daemon.root.context(BG)).entries.filter((e) => e.kind === "june.patter"), [], "but never after the answer");
});

test("once June starts writing her answer, patter holds its line", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	// The line comes back once the answer is showing, however long the machine takes to start it.
	const patter = patterModel(async () => {
		await until(() => faux.state.callCount >= 2);
		await new Promise((r) => setTimeout(r, 300));
		return fauxAssistantMessage("Too late.");
	});
	// The answer streams for a couple of seconds, as a reply does on Telegram while its message fills in.
	const faux = fauxProvider({ tokensPerSecond: 20 });
	faux.setResponses([call("bash", { command: "sleep 0.3" }), fauxAssistantMessage("slowly ".repeat(40))]);
	const daemon = await openTestDaemon({ ...tmp, faux, config, providers: [patter.faux], extensions: [createCodingExtension()], patterTiming: fast });
	t.after(() => daemon.close());
	await ask(tmp.paths.socket, "quick job");
	assert.ok(patter.faux.state.callCount >= 1, "patter started a line");
	assert.deepEqual((await daemon.root.context(BG)).entries.filter((e) => e.kind === "june.patter"), [], "but none landed once the answer was showing");
});

test("patter hears the recent conversation and new steps, but no results", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const patter = patterModel();
	const faux = fauxProvider();
	faux.setResponses([
		call("bash", { command: "echo $((6*7))" }),
		fauxAssistantMessage("The wombats are counted."),
		// Each prints its result while still running, as a long command's last lines often are its result.
		call("bash", { command: "echo $((7*8)); sleep 0.6" }),
		() => call("bash", { command: "echo $((8*9)); sleep 0.6" }),
		() => fauxAssistantMessage("Both done."),
	]);
	const daemon = await openTestDaemon({ ...tmp, faux, config, providers: [patter.faux], extensions: [createCodingExtension()], patterTiming: fast });
	t.after(() => daemon.close());
	assert.equal((await ask(tmp.paths.socket, "count the wombats")).text, "The wombats are counted.");
	assert.equal((await ask(tmp.paths.socket, "now the slow part")).text, "Both done.");
	// On a loaded machine the first, quick turn can outlast the opener's delay and get a line of its own.
	const opener = patter.heard.find((h) => /Alex just said: now the slow part/.test(h.update))?.update;
	assert.ok(opener, `the slow part got an opener: ${JSON.stringify(patter.heard.map((h) => h.update))}`);
	assert.match(opener, /Recent conversation:\nAlex: count the wombats\nJune: The wombats are counted\./);
	assert.doesNotMatch(patter.heard.map((h) => h.all).join("\n"), /\b(42|56|72)\b/, "results stay out, finished or still printing");
	assert.ok(patter.heard.some((h) => /Still running:\n- bash/.test(h.update)), "patter still hears what is running");
	const later = patter.heard.find((h) => /New since your last line:\n- bash command=echo \$\(\(8\*9\)\); sleep 0\.6/.test(h.update));
	assert.ok(later, `a later update names only the new step: ${JSON.stringify(patter.heard.map((h) => h.update))}`);
	assert.doesNotMatch(later!.update, /7\*8/);
});

test("June relaying a report gets no patter, however long she takes", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const patter = patterModel();
	const faux = fauxProvider({ tokensPerSecond: 60 });
	faux.setResponses(routed(
		[call("work", { brief: "Count the wombats." }), fauxAssistantMessage("on it"), fauxAssistantMessage(`here's the count: ${"wombat ".repeat(60)}`)],
		[() => fauxAssistantMessage("Report: many.")],
	));
	const daemon = await openTestDaemon({ ...tmp, faux, config, providers: [patter.faux], extensions: [createCodingExtension()], patterTiming: fast });
	t.after(() => daemon.close());
	await ask(tmp.paths.socket, "count them");
	await until(async () => JSON.stringify((await daemon.root.context(BG)).messages).includes("here's the count"), 10_000);
	const kinds = (await daemon.root.context(BG)).entries.map((e) => (e.kind === "june.input" ? `input:${(e.data as { source: string }).source}` : e.kind));
	assert.ok(kinds.includes("input:work"), "the report arrived");
	assert.ok(!kinds.slice(kinds.indexOf("input:work")).includes("june.patter"), `no patter while June relays it: ${kinds.join(", ")}`);
});
