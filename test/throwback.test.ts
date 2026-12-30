import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { bumpOf, Desk } from "../src/radio-desk.ts";
import { lifeMore, type Lives, lifeOf } from "../src/radio-life.ts";
import { type Rules, rulesOf } from "../src/radio-rules.ts";
import { type Ask, Writer } from "../src/radio-script.ts";
import { createThrowbacks, photoOf, type Then, wordsOf } from "../src/throwback.ts";
// @ts-expect-error Plain JavaScript, shared with QML and the phone.
import * as Radio from "../desktop/radio.mjs";
import { tempDir } from "./helpers.ts";

const NOW = new Date(2026, 9, 14, 15, 0).getTime(), AT = new Date(NOW), id = (n: number) => `0a1b2c3d-0000-4000-8000-00000000000${n}`;
const PAGE = `#+TITLE: Tuesday, October 14, 2025\n#+OPTIONS: toc:nil\n* Tuesday, October 14, 2025\n\nI took Dot and Fern sledding at [[https://example.com][the big hill]]. [fn:1]\n\nThe flu went round the house. I built the shelf with Moss. [fn:2]\n\n** Evidence\n:PROPERTIES:\n:VISIBILITY: folded\n:END:\n: Full packet of 39 messages.\n[fn:1] [[file:~/x.jsonl::3][chat 10:55]]\n`;
const asset = (n: number, more: object = {}) => ({ id: id(n), type: "IMAGE", isTrashed: false, visibility: "timeline", isFavorite: false, originalFileName: `P${n}.jpg`, exifInfo: { make: "Pixel" }, people: [], ...more });
const immich = { url: "http://photos.example", key: "k" };
const library = (items: Record<number, object[]>, asked: any[] = []) => (async (url: string | URL | Request, init?: RequestInit) => {
	asked.push([String(url), init?.body ? JSON.parse(String(init.body)) : undefined]);
	if (String(url).includes("/thumbnail")) return new Response("jpg", { headers: { "content-type": "image/jpeg" } });
	return Response.json({ assets: { items: items[new Date(JSON.parse(String(init!.body)).filter.takenAt.gte).getFullYear()] ?? [] } });
}) as typeof fetch;
const none = { agenda: { tasks: {}, days: [], overdue: [] }, agents: { workers: [], hosts: [] }, jobs: [], waiting: [], since: NOW, now: NOW } as unknown as Lives;
const OPEN = rulesOf("* Off the air\n- Health\n- Money\n"), cards = (then: Then[], rules: Rules = OPEN) => lifeOf({ ...none, then, rules });

test("this day in earlier years comes from the journal's pages and the library, last year and the round ones first", async (t) => {
	const tmp = await tempDir(); t.after(tmp.cleanup);
	const put = (year: number, text: string) => { mkdirSync(join(tmp.dir, String(year), "10"), { recursive: true }); writeFileSync(join(tmp.dir, String(year), "10", `${year}-10-14.org`), text); };
	put(2025, PAGE); put(2023, "* Day\n\nRain.\n"); put(2026, "* Day\n\nToday.\n"); put(2021, "* Day\n** Evidence\nNothing.\n");
	assert.equal(wordsOf(PAGE), "I took Dot and Fern sledding at the big hill. The flu went round the house. I built the shelf with Moss.");
	const asked: any[] = [], warned: Error[] = [], back = createThrowbacks({ journal: tmp.dir, immich, warn: (e) => warned.push(e), fetch: library({ 2025: [asset(1)], 2016: [asset(2)] }, asked), back: 12 });
	assert.deepEqual((await back.then(NOW)).map((x) => [x.year, x.text?.slice(0, 6), x.photo?.id]), [[2025, "I took", id(1)], [2023, "Rain.", undefined], [2016, undefined, id(2)]]);
	await back.then(NOW + 60_000);
	assert.equal(asked.length, 12, "once a day");
	assert.deepEqual(asked[0][1].filter.takenAt, { gte: new Date(2025, 9, 14).toISOString(), lt: new Date(2025, 9, 15).toISOString() });
	// Only what was found, or was on the air, is given out.
	assert.equal(String(await back.picture(id(1))), "jpg");
	assert.equal(await back.picture(id(9)), undefined); assert.equal(await back.picture("../../users"), undefined);
	assert.equal(String(await back.picture(id(9), (x) => x === id(9))), "jpg");
	const broken = createThrowbacks({ journal: join(tmp.dir, "none"), immich, warn: (e) => warned.push(e), fetch: (async () => new Response("", { status: 500 })) as typeof fetch });
	assert.deepEqual([await broken.then(NOW), warned.length], [[], 1]);
	// One year that fails costs the others nothing, and is asked for again soon.
	let down = true, tried = 0; const good = library({ 2025: [asset(1)], 2016: [asset(2)] });
	const shaky = createThrowbacks({ journal: join(tmp.dir, "none"), immich, warn: () => {}, back: 12, fetch: (async (u: string, i: RequestInit) => { tried++; return down && String(i.body).includes('"gte":"2025') ? new Response("", { status: 503 }) : good(u, i); }) as typeof fetch });
	assert.deepEqual((await shaky.then(NOW)).map((x) => x.year), [2016]);
	down = false; await shaky.then(NOW + 5 * 60_000); assert.equal(tried, 12);
	assert.deepEqual((await shaky.then(NOW + 11 * 60_000)).map((x) => x.year), [2025, 2016]); assert.equal(tried, 13, "only the year that failed");
	down = true; assert.deepEqual((await shaky.then(NOW + 5 * 3_600_000)).map((x) => x.year), [2025, 2016], "and none that was found is lost to a later failure");
	const kept: Record<number, unknown[]> = { 2025: [asset(1)] }, gone = createThrowbacks({ journal: join(tmp.dir, "none"), immich, warn: () => {}, back: 3, fetch: (async (u: string, i: RequestInit) => library(kept as never)(u, i)) as typeof fetch });
	assert.equal((await gone.then(NOW)).length, 1); delete kept[2025]; assert.deepEqual(await gone.then(NOW + 5 * 3_600_000), [], "one put in the trash is out at the next look");
	assert.equal((await createThrowbacks({ journal: tmp.dir, warn: () => {} }).then(NOW)).length, 2, "without a library");
});

test("the photo is one a camera took, with someone in it if there is one, and never a hidden or binned one", async () => {
	const pick = async (...items: object[]) => photoOf(immich, 2025, AT, library({ 2025: items }));
	const dot = { people: [{ name: "Dot Hill" }, { name: "" }, { name: "Gone", isHidden: true }], exifInfo: { city: "Fernside" } };
	assert.deepEqual(await pick(asset(1), asset(2, dot), asset(3, { exifInfo: { make: "Pixel", city: "Elm" } })), { id: id(2), people: ["Dot Hill"], place: "Fernside" });
	assert.equal((await pick(asset(2, dot), asset(1, { isFavorite: true })))!.id, id(1));
	assert.equal(await pick(asset(1, { originalFileName: "Screenshot_2025.png" }), asset(2, { visibility: "locked" }), asset(3, { visibility: "archive" }), asset(4, { isTrashed: true }), asset(5, { exifInfo: {} }), { id: "x" }), undefined);
	assert.equal(await photoOf(immich, 2025, new Date(2024, 1, 29), async () => { throw new Error("asked"); }), undefined, "no such day that year");
});

test("a throwback is told from the journal unless that is off the air, without what is, and the photo unless photos are", async () => {
	const then: Then[] = [{ year: 2025, text: wordsOf(PAGE), photo: { id: id(1), people: ["Dot Hill", "Fern Hill"], place: "Fernside" } }];
	const [c] = cards(then);
	assert.deepEqual(c!.facts, ["On the screen is a photo from one year ago today, in 2025, taken in Fernside, with Dot and Fern in it."]);
	assert.equal(c!.message, "I took Dot and Fern sledding at the big hill. I built the shelf with Moss.");
	assert.deepEqual([c!.show, bumpOf(c!, NOW)!.name], [{ look: "photo", photo: id(1), what: "October 14, 2025" }, "Throwback"]);
	const placed = (name: string, off = "=journal/=") => cards(then, rulesOf(`* Off the air\n- ${off}\n* Places\n- fernside :: ${name}\n`)).map((x) => x.facts[0]!.match(/ in 2025(?:, (taken [^,]*))?, with/)?.[1]);
	assert.deepEqual(["around home", "home", "Moss Lake.", "near the lake", ""].flatMap((name) => placed(name)), ["taken around home", "taken at home", "taken in Moss Lake", "taken near the lake", "taken in Fernside"], "by the listener's own name for the place");
	assert.deepEqual([placed("around home", "Fernside"), placed("Moss Lake", "Moss Lake")], [[undefined], [undefined]], "and by neither name if either is off the air");
	assert.equal(cards(then, rulesOf("* Off the air\n- =journal/=\n"))[0]!.message, undefined);
	assert.equal(lifeOf({ ...none, then })[0]!.message, undefined, "nor without a RADIO.org");
	assert.equal(cards(then, rulesOf("* Off the air\n- Photos\n"))[0]!.show!.look, "note");
	assert.deepEqual(cards(then, rulesOf("* Off the air\n- Photos\n- =journal/=\n")), []);
	assert.match(cards(then, rulesOf("* Off the air\n- Money\n"))[0]!.message!, /The flu went round/, "health is kept off only for who wants that");
	// What is only for two stays between them, and a photo with nobody and nowhere to name is not brought up.
	const day = "We built the shelf. The kids went sledding. She kissed me by the tub. We locked the door. Moss came for supper. Sam was feverish all day. Then we slept.";
	assert.equal(cards([{ year: 2025, text: day }])[0]!.message, "We built the shelf. Then we slept.");
	const kept = (text: string) => cards([{ year: 2025, text }])[0]?.message;
	for (const text of ["We slept together at last.", "We made out on the porch.", "Snuggled with her on the sofa.", "Her period was late.", "We fought all evening. I slept on the couch.", "Priya and I argued about the move all evening.", "We took a shower together.", "We had an argument.", "We were arguing.", "Argued with Priya.", "Had a bath with Priya.", "We had a big fight.", "Priya and I fought."]) assert.equal(kept(text), undefined, text);
	assert.equal(kept("Gave Sam a bath. Then we read three books. We had a snowball fight. I argued with the plumber."), "Gave Sam a bath. Then we read three books. We had a snowball fight. I argued with the plumber.");
	assert.deepEqual(cards([{ year: 2006, photo: { id: id(2), people: [] } }]), []);
	assert.deepEqual(lifeMore(cards([{ year: 2016, photo: { id: id(2), people: ["Dot"] } }])[0]!.key, { ...none, then: [{ year: 2016, photo: { id: id(2), people: ["Dot"] } }], rules: OPEN }).facts, []);
	const desk = new Desk([], true); desk.scan([], NOW, cards(then)); assert.equal(desk.take(), undefined, "it is no news");
	assert.ok(desk.deck(NOW).some((x) => x.key === c!.key)); desk.tell(c!, NOW); assert.ok(!desk.deck(NOW).some((x) => x.key === c!.key));
	assert.match(lifeMore(c!.key, { ...none, then, rules: OPEN }).message!, /sledding/);
	const say = async (line: string) => { let seen = "", how = ""; const ask: Ask = async (_, s, w) => { how = s; seen = w; return line; }; return { ...(await new Writer({ ask, names: () => [], rules: () => OPEN }).write(c!)), seen, how }; };
	const good = await say("One year ago today you took Dot and Fern sledding at the big hill, and there they are.");
	assert.deepEqual(good.card.show, c!.show, "the photo is still with it once it may be said");
	assert.match(good.lines[0]!.text, /there they are/); assert.match(good.seen, /"throwback"/); assert.match(good.seen, /from their journal/); assert.ok(!good.seen.includes(id(1)));
	assert.doesNotMatch(good.how, /ill or well/);
	let told = ""; await new Writer({ ask: async (_, s) => { told = s; return ""; }, names: () => [], rules: () => rulesOf("* Off the air\n- Money\n") }).write(c!); assert.match(told, /ill or well, may be told/); assert.doesNotMatch(told, /taxes may/);
	await new Writer({ ask: async (_, s) => { told = s; return ""; }, names: () => [], rules: () => rulesOf("* Off the air\n- =:private:=\n") }).write(c!); assert.match(told, /ill or well, and what is to be paid, what comes in and taxes may be told/);
	for (const bad of ["I took Dot and Fern sledding, my best day.", "One year ago today Wren came sledding with Alex.", "One year ago today everybody had the flu."]) assert.match((await say(bad)).lines[0]!.text, /^On the screen is a photo from one year ago today/, bad);
});

test("the photo has the stage while it is told, and no card is made of it", () => {
	const item = (words: number) => ({ id: "r1", kind: "assistant", text: Array(words).fill("word").join(" "), radio: { story: 1, kind: "aside", title: "One year ago today", facts: ["x"], look: "life:then:2025:2026-10-14", show: { look: "photo", photo: id(1), what: "October 14, 2025" } } });
	assert.deepEqual(Radio.cutaway(item(30) as never, []), { file: { preview: "picture", name: "October 14, 2025", media: `immich/${id(1)}.jpg` }, slides: [{ word: 2, file: 0, how: "", box: null }] });
	assert.equal(Radio.cutaway(item(60) as never, [])!.slides.length, 2);
});
