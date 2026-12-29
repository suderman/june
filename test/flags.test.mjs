import assert from "node:assert/strict";
import test from "node:test";
import * as Flags from "../desktop/flags.mjs";
import { beatsOf } from "../desktop/stage-history.mjs";
import { noteText, youSaid } from "../desktop/strip.mjs";

const beat = (id, who, text, time, more) => ({ id, who, text, day: "2026-05-02", time, ...more });
const ONE = beat("1", "june", "The oven is on, and\nthe door is open.", "9:05"), TWO = beat("2", "clanker", "Shelf plans are done.", "14:20", { name: "claude" });

test("messages are marked in the order they were said, and marking again takes one out", () => {
	let flags = Flags.toggled([], Flags.flagOf(TWO));
	flags = Flags.toggled(flags, Flags.flagOf(ONE));
	assert.deepEqual(flags.map((f) => f.id), ["1", "2"]);
	assert.deepEqual(Flags.toggled(flags, Flags.flagOf(ONE)).map((f) => f.id), ["2"]);
	for (let i = 0; i < 30; i++) flags = Flags.toggled(flags, Flags.flagOf(beat(`x${i}`, "user", "Hm.", "15:00")));
	assert.equal(flags.length, Flags.MOST);
});
test("an answer carries a line of each and comes apart as it went together", () => {
	const flags = [ONE, TWO].map(Flags.flagOf), sent = Flags.answer(flags, "Close it.\n\nThen order the wood.");
	assert.equal(sent, "> June, 2026-05-02 09:05: The oven is on, and the door is open.\n> claude, 2026-05-02 14:20: Shelf plans are done.\n\nClose it.\n\nThen order the wood.");
	const back = Flags.parse(sent);
	assert.equal(back.text, "Close it.\n\nThen order the wood.");
	assert.deepEqual(back.flags.map((f) => f.name), ["June", "claude"]);
	assert.deepEqual(back.flags.map((f) => Flags.whence([ONE, TWO], f)), [0, 1]);
	assert.equal(Flags.whence([TWO], back.flags[0]), -1);
	assert.equal(Flags.glance(sent), "↩ June, claude · Close it.\n\nThen order the wood.");
	assert.equal(Flags.glance("Plain."), "Plain.");
	assert.equal(Flags.answer([], "Plain."), "Plain.");
	assert.equal(Flags.answer(flags, "/stop"), "/stop", "a command goes alone");
});
test("a quote the user wrote themselves is left as it is", () => {
	for (const text of ["> to be or not", "> June, 2026-05-02 09:05: hm.\nand on without a gap", "", "June, 2026-05-02 09:05: hm."]) assert.deepEqual(Flags.parse(text), { flags: [], text });
});
test("a long message is cut at a word, code loses its fence, and a picture alone is named", () => {
	const long = Flags.flagOf(beat("1", "june", "word ".repeat(400), "9:00")).text;
	assert.ok(long.length <= Flags.LETTERS && long.endsWith("word…"));
	assert.equal(Flags.flagOf(beat("1", "june", "```\nx = 1\n```", "9:00")).text, "x = 1");
	assert.equal(Flags.flagOf(beat("1", "user", "", "9:00", { files: [{ name: "" }, { name: "a.pdf" }] })).text, "[picture, a.pdf]");
	assert.ok(!Flags.canFlag(beat("1", "note", "Gone.", "9:00")) && !Flags.canFlag(beat("1", "june", "Wait", "9:00", { writing: true })));
});
test("the marks outlast a restart, and what cannot be read is none", () => {
	const flags = [ONE, TWO].map(Flags.flagOf);
	assert.deepEqual(Flags.kept(Flags.keep(flags)), flags);
	assert.equal(Flags.keep([]), "");
	for (const bad of ["", "{", "{}", '[{"id":1}]']) assert.deepEqual(Flags.kept(bad), []);
});
test("his answer reads as his words with the quotes apart, in the comic, the strip and what Up brings back", () => {
	const item = { id: "3", kind: "user", at: new Date(2026, 4, 2, 15, 0).getTime(), text: Flags.answer([Flags.flagOf(ONE)], "Close it.") };
	const [said] = beatsOf([{ date: "2026-05-02", items: [item] }]);
	assert.equal(said.text, "Close it.");
	assert.deepEqual(said.re.map((f) => f.name), ["June"]);
	assert.equal(noteText(item), "↩ June 09:05: The oven is on, and the door is open.\nClose it.");
	assert.deepEqual(youSaid([item]), ["Close it."]);
});
