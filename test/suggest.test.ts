import assert from "node:assert/strict";
import { test } from "node:test";
import { createSuggest, offerable, offerables, suggestionKey, suggestionOutcome, suggestRequest, suggestRoute, wantsSuggestion } from "../src/suggest.ts";

test("a suggestion is offered only when the model wrote a message", () => {
	assert.equal(offerable("  go ahead and push it  "), "go ahead and push it");
	assert.equal(offerable('"yes, do that"'), "yes, do that");
	assert.equal(offerable("“ship it”"), "ship it");
	for (const empty of ["", "  ", "-", "…", "...", "Nothing", "(none)", "n/a"]) assert.equal(offerable(empty), undefined, `"${empty}" is no message`);
	assert.equal(offerable("Agent: I will push it now"), undefined, "never the agent's voice");
	assert.equal(offerable("x".repeat(300)), undefined, "too long to be one typed message");
});

test("a resting session gets a suggestion; one at work, waiting on a prompt or stopped on its limit does not", () => {
	const said = { text: "Done. Push to main?", at: 2_000 };
	const resting = { status: "done", said };
	assert.equal(wantsSuggestion(resting, undefined), true, "a hand-started session with no task");
	assert.equal(wantsSuggestion({ ...resting, status: "idle" }, undefined), true);
	for (const status of ["working", "blocked", "unknown"]) assert.equal(wantsSuggestion({ ...resting, status }, undefined), false, status);
	assert.equal(wantsSuggestion({ status: "done" }, undefined), false, "nothing said yet");
	assert.equal(wantsSuggestion({ ...resting, limit: { at: 2_000, text: "limit" } }, undefined), false, "its latest turn hit the limit");
	assert.equal(wantsSuggestion({ ...resting, limit: { at: 1_000, text: "limit" } }, undefined), true, "a reply came after the limit");
	assert.equal(wantsSuggestion(resting, { state: "WORK", noSuggestion: true }), false, "SUGGEST: no, or a repeating task");
});

test("a dispatched session gets one only while its task waits on the user", () => {
	const run = { status: "done", said: { text: "Finished.", at: 1 }, dispatched: true };
	assert.equal(wantsSuggestion(run, { state: "LOOK" }), true, "in review");
	assert.equal(wantsSuggestion(run, { state: "HOLD", asked: "[2026-12-21 Mon 10:00]" }), true, "with a question");
	assert.equal(wantsSuggestion(run, { state: "HOLD" }), false, "held for something else");
	assert.equal(wantsSuggestion(run, { state: "DONE" }), false);
	assert.equal(wantsSuggestion(run, undefined), false, "no task found");
	assert.equal(wantsSuggestion(run, { state: "LOOK", noSuggestion: true }), false, "a repeating task, seldom read");
});

test("a new reply or another session makes a new turn to suggest for", () => {
	const w = { host: "kit", terminal: "t1", session: "s1", said: { text: "Done.", at: 5 } };
	assert.equal(suggestionKey(w), suggestionKey({ ...w }));
	assert.notEqual(suggestionKey(w), suggestionKey({ ...w, said: { text: "Done.", at: 6 } }));
	assert.notEqual(suggestionKey(w), suggestionKey({ ...w, session: "s2" }));
	assert.notEqual(suggestionKey(w), suggestionKey({ ...w, terminal: "t2" }));
});

test("what the user sent is the suggestion as is, an edit of it, or something else", () => {
	assert.equal(suggestionOutcome("go ahead and push it", "Go ahead and push it "), "sent");
	assert.equal(suggestionOutcome("go ahead and push it to main", "go ahead and push it to a branch"), "edited");
	assert.equal(suggestionOutcome("go ahead and push it", "wait, run the tests first"), "other");
});

test("the model reads the session's turns in order, ending on the agent's last reply, in the user's name", () => {
	const items = [
		{ kind: "you" as const, text: "fix the flaky test" },
		{ kind: "tools" as const, count: 3, names: ["Bash"] },
		{ kind: "said" as const, text: "Fixed. Push?" },
	];
	const request = suggestRequest({ user: "Jon", task: "Fix flaky tests", items, said: "Fixed. Push?", model: "gpt-6.3-astra" }, 0);
	const [system, user] = request.messages as { content: string }[];
	assert.match(system!.content, /next message Jon will type/);
	assert.equal(user!.content, 'The session works on the task "Fix flaky tests".\n\nJon: fix the flaky test\n\nAgent: Fixed. Push?\n\nWhat will Jon type next?');
	const behind = suggestRequest({ user: "Jon", items: items.slice(0, 1), said: "Fixed. Push?", model: "gpt-6.3-astra" }, 0);
	assert.match((behind.messages[1] as { content: string }).content, /Jon: fix the flaky test\n\nAgent: Fixed\. Push\?/, "the boards' newer reply when the thread is behind");
});

test("the model that did the turn guesses: Claude's through Claude Code, any other through June's own models", async () => {
	assert.deepEqual(suggestRoute("claude-opus-5-5"), { via: "claude", model: "claude-opus-5-5" });
	assert.deepEqual(suggestRoute("gpt-6.3-astra"), { via: "models", provider: "openai-codex", model: "gpt-6.3-astra" }, "Codex names its model bare: ChatGPT's");
	assert.deepEqual(suggestRoute("minimax/m3"), { via: "models", provider: "minimax", model: "m3" }, "pi names its provider");
	const asked: unknown[] = [];
	const models = {
		getModel: (provider: string, id: string) => (provider === "openai-codex" && id === "gpt-6.3-astra" ? { provider, id } : undefined),
		completeSimple: async (model: unknown, _request: unknown, options: { reasoning?: string }) => { asked.push(["models", model, options.reasoning]); return { stopReason: "stop", content: [{ type: "text", text: " ship it " }] }; },
	};
	const claude = async (model: string, system: string, prompt: string) => { asked.push(["claude", model, system.includes("next message Jon"), prompt.endsWith("What will Jon type next?")]); return "yes, push it\n"; };
	const suggest = createSuggest({ models: models as never, claude });
	const input = { user: "Jon", items: [], said: "Done. Push?" };
	assert.deepEqual(await suggest({ ...input, model: "claude-opus-5-5" }), ["yes, push it"]);
	assert.deepEqual(await suggest({ ...input, model: "gpt-6.3-astra" }), ["ship it"]);
	await assert.rejects(suggest({ ...input, model: "gemini-4-neon" }), /cannot reach gemini-4-neon/, "a model June cannot reach makes none");
	assert.deepEqual(asked, [["claude", "claude-opus-5-5", true, true], ["models", { provider: "openai-codex", id: "gpt-6.3-astra" }, "low"]]);
});

test("a question gets up to three different answers, one a line", () => {
	assert.deepEqual(offerables("1. yes, push it\n- run the tests first\n\nYes, push it\nnothing\nleave it for now\nand a fifth"), ["yes, push it", "run the tests first", "leave it for now"]);
	assert.deepEqual(offerables("nothing"), []);
});

test("asked for, there are always several, none seen before, and an agent at work is steered", () => {
	const items = [{ kind: "you" as const, text: "fix the flaky test" }, { kind: "said" as const, text: "Reading it now." }];
	const words = (input: object) => (suggestRequest({ user: "Jon", items, said: "", model: "m", ...input } as never, 0).messages as { content: string }[]).map((m) => m.content);
	const [rules, ask] = words({ asked: { seen: ["push it"], working: true } });
	assert.match(rules!, /Write 3 different messages Jon could send.*still working/s);
	assert.match(ask!, /^Jon: fix the flaky test\n\nAgent: Reading it now\.\n\nAlready suggested.*\n- push it\n\nWhat could Jon type next\?$/s, "no empty reply at its end");
	assert.doesNotMatch(words({ said: "Reading it now.", asked: { seen: [], working: false } }).join(), /still working|Already suggested/);
});
