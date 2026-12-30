import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { askOf, asks, labelFor, OFFERS, offerRules, parseOffers, replyToOffer, startOffers, suggestRequest, suggestRules } from "../src/answers.ts";
import { createNtfy } from "../src/ntfy.ts";
import type { Reply } from "../src/protocol.ts";
import { silentLogger } from "../src/runtime.ts";
import { fold, type ViewItem, type ViewState } from "../src/transcript.ts";
import { tempDir } from "./helpers.ts";

const say = (id: string, text: string, extra: object = {}): ViewItem => ({ kind: "assistant", id, text, streaming: false, answers: "app", ...extra }) as ViewItem;
const ask = (id: string, text: string): ViewItem => ({ kind: "user", id, source: "app", text });
const rest = { running: false, compacting: false };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("only a reply that asks something wants answers", () => {
	for (const yes of ["Shall I send it?", "Send it now, or wait? Your call.", "*Want me to?*", "Which one (blue or green?)", "Is =a.txt= the one?"]) assert.equal(asks(yes), true, yes);
	for (const no of ["Done.", "See [[https://x.example/?q=1][the page]].", "It runs =grep foo?= first.", "#+begin_src sh\necho ok?\n#+end_src\nThat is all.", "https://x.example/a?b=c"]) assert.equal(asks(no), false, no);
});

test("the newest settled question is answered, never one the user has moved past", () => {
	assert.equal(replyToOffer([ask("1", "hi"), say("2", "Tea or coffee?")], rest)!.reply.id, "2");
	assert.equal(replyToOffer([say("2", "Tea or coffee?"), ask("3", "tea")], rest), null);
	assert.equal(replyToOffer([say("2", "Tea or coffee?"), say("4", "Never mind.")], rest), null, "a later reply took its place");
	assert.equal(replyToOffer([say("2", "Tea or coffee?")], { ...rest, running: true }), null);
	assert.equal(replyToOffer([say("2", "Tea or", { streaming: true })], rest), null);
});

test("answers are whole, short and all different, and each has a label a watch can show", () => {
	const made = parseOffers('Sure: {"answers":[{"label":"Send it","text":"Yes, send it."},{"label":"send it","text":"Send it tomorrow morning."},{"label":"x","text":"yes, send it."},{"label":"","text":"No, I\'ll write to them myself later this week."},{"label":"d","text":"A fourth."}]}');
	assert.deepEqual(made.map((o) => o.text), ["Yes, send it.", "Send it tomorrow morning.", "No, I'll write to them myself later this week."]);
	assert.deepEqual(made.map((o) => o.label), ["Send it", "2 send it", "No, I'll write to them…"]);
	assert.ok(made.every((o) => o.label.length <= 24));
	assert.deepEqual([parseOffers("none"), parseOffers('{"answers":[]}'), parseOffers('{"answers":[{"text":"' + "x".repeat(300) + '"}]}')], [[], [], []]);
	assert.equal(labelFor("Yes"), "Yes");
	assert.match(offerRules(), /Never make up a fact/);
});

test("the view offers a question's answers until the user says something", () => {
	const entry = (id: number, kind: string, rest: object) => ({ id, kind, ...rest }) as never;
	const said = [
		entry(1, "june.input", { data: { source: "app", text: "hi" }, model: [{ role: "user", content: "hi", timestamp: 1 }] }),
		entry(2, "pi.assistant", { model: [{ role: "assistant", content: [{ type: "text", text: "Tea or coffee?" }], stopReason: "stop", timestamp: 2 }] }),
		entry(3, OFFERS, { data: { for: "2", offers: [{ label: "Tea", text: "Tea, please." }, { bad: true }] } }),
	];
	assert.deepEqual(fold(said, {}).state.offers, { for: "2", answers: [{ label: "Tea", text: "Tea, please." }] });
	assert.equal(fold(said, {}).items.length, 2, "nothing of it shows as a message");
	assert.equal(fold([...said, entry(4, "june.input", { data: { source: "app", text: "tea" }, model: [{ role: "user", content: "tea", timestamp: 4 }] })], {}).state.offers, undefined);
});

test("answers are prepared once for each new question, and who waits for them is told", async () => {
	let send: (reply: Reply) => void = () => {};
	const written: { kind: string; data: { for: string; offers: { text: string }[] } }[] = [];
	const asked: string[] = [];
	const state = (running: boolean) => ({ running, background: 0, queued: 0, model: "", compacting: false, expression: "idle" }) as ViewState;
	const pass = startOffers({
		root: { submit: async (input: { entry: never }) => void written.push(input.entry) } as never,
		models: { getModel: () => ({}), completeSimple: async (_m: unknown, r: { messages: { content: string }[] }) => { asked.push(r.messages[1]!.content); await sleep(20); return { stopReason: "stop", content: [{ type: "text", text: '{"answers":[{"label":"Tea","text":"Tea, please."}]}' }] }; } } as never,
		model: { provider: "p", modelId: "m", thinkingLevel: "medium" },
		attach: async (s) => { send = s; s({ type: "view", reset: true, items: [say("2", "An old one?")], state: state(false), earlier: false }); return { stop: async () => {} }; },
		log: silentLogger,
	});
	await sleep(5);
	assert.equal(asked.length, 0, "a restart prepares nothing for old ones");
	send({ type: "view", changes: [{ op: "put", item: ask("3", "thirsty"), after: "2" }, { op: "put", item: say("4", "Tea or coffee?"), after: "3" }], state: state(true) });
	const waited = pass.settled("4", 1000);
	assert.equal(asked.length, 0, "not while she is still at it");
	send({ type: "view", changes: [], state: state(false) });
	assert.deepEqual(await waited, [{ label: "Tea", text: "Tea, please." }]);
	assert.match(asked[0]!, /thirsty\nJune: Tea or coffee\?$/);
	send({ type: "view", changes: [], state: state(false) });
	await sleep(40);
	assert.deepEqual([asked.length, written.map((w) => [w.kind, w.data.for])], [1, [["june.offers", "4"]]]);
	send({ type: "view", changes: [{ op: "put", item: ask("5", "tea"), after: "4" }, { op: "put", item: say("6", "On its way."), after: "5" }], state: state(false) });
	const before = Date.now();
	assert.deepEqual(await pass.settled("6", 5000), []);
	assert.ok(Date.now() - before < 1000, "a reply that asks nothing is not waited for");
	await pass.stop();
});

test("suggestions are made when asked, from what was said and what is marked, and never the same twice", async () => {
	const items = [ask("1", "> June, 2026-12-29 23:43: Close it?\n\nyes, close"), say("2", "Closed. A few ideas are queued."), { ...say("3", "Aside"), private: true } as ViewItem, { kind: "worker", id: "4#w0", text: "Frame rate is up.", title: "", signal: "LOOK", harness: "codex", clanker: "ada" } as ViewItem];
	const words = suggestRequest(items, { marked: [], seen: [] });
	assert.match(words, /↩ June 23:43: Close it\?\nyes, close/, "an earlier answer's quote is cut down");
	assert.match(words, /June: Closed\..*\n\nada \(an agent, reporting\): Frame rate is up\./s);
	assert.doesNotMatch(words, /Aside|Marked|Already/);
	assert.match(suggestRequest([], { marked: [], seen: [] }), /Nothing has been said yet/);

	const wish = askOf({ flags: [{ name: "June", at: "2026-12-29 23:43", text: "Close it, or keep it open?" }, { text: 7 }, null], not: ["Close it.", 3] });
	assert.deepEqual(wish, { marked: [{ name: "June", at: "2026-12-29 23:43", text: "Close it, or keep it open?" }], seen: ["Close it."] });
	assert.match(suggestRequest(items, wish), /Marked to answer:\nJune, 2026-12-29 23:43: Close it, or keep it open\?.*Already suggested.*- Close it\./s);
	assert.match(suggestRules(true), /marked one or more/);
	assert.doesNotMatch(suggestRules(false), /marked/);

	const asked: string[] = [], written: unknown[] = [];
	const pass = startOffers({
		root: { submit: async (input: unknown) => void written.push(input) } as never,
		models: { getModel: () => ({}), completeSimple: async (_m: unknown, r: { messages: { content: string }[] }) => { asked.push(r.messages[0]!.content); return { stopReason: "stop", content: [{ type: "text", text: '{"answers":[{"label":"Close","text":"close it."},{"label":"Keep","text":"Keep it open for now."}]}' }] }; } } as never,
		model: { provider: "p", modelId: "m", thinkingLevel: "low" },
		attach: async (s) => { s({ type: "view", reset: true, items, state: { running: true, compacting: false } as ViewState, earlier: false }); return { stop: async () => {} }; },
		log: silentLogger,
	});
	assert.deepEqual((await pass.suggest(wish)).map((o) => o.text), ["Keep it open for now."], "while June works too, without what was passed over");
	assert.equal(asked[0], suggestRules(true));
	assert.deepEqual(written, [], "nothing is kept");
	await pass.stop();
});

test("a phone that notifies itself is told the reply's id, and ntfy gets the words only when it does not ask", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const posts: string[] = [], told: string[] = [];
	const ntfy = createNtfy({ url: "https://ntfy.example/june", state: join(tmp.dir, "ntfy.json"), viewing: () => false, noticeMs: 30, notice: (id) => (told.push(id), true), log: silentLogger, post: async (_u, init) => (posts.push(String(init.body)), { ok: true, status: 200 }) });
	const state = { running: false } as never;
	const put = (id: string, text: string, after: string) => ntfy.onView({ type: "view", changes: [{ op: "put", item: say(id, text, { alert: "app" }), after }] });
	ntfy.onView({ type: "view", reset: true, items: [say("1", "old")], state, earlier: false });
	put("2", "Tea?", "1");
	assert.equal(ntfy.take("2")?.text, "Tea?");
	assert.equal(ntfy.take("2")?.text, "Tea?", "a second phone gets it too");
	put("3", "Coffee?", "2");
	await sleep(60);
	assert.deepEqual([told, posts], [["2", "3"], ["Coffee?"]]);
	assert.equal(ntfy.take("3"), undefined, "too late: ntfy already said it");
	put("4", "Cake?", "3");
	ntfy.stop();
	assert.deepEqual(posts, ["Coffee?", "Cake?"], "nothing is lost to a restart");
});
