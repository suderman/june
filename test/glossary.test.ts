import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as BG } from "@earendil-works/chord/context";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import { correct, glossaryFile, meant, parseGlossary } from "../src/glossary.ts";
import { Client } from "../src/protocol.ts";
import { openTestDaemon, tempDir, until } from "./helpers.ts";

const org = `#+TITLE: Glossary

How to write an entry: the right spelling :: what is heard, and another.

* Software
- Herdr :: herder, hurdur
- Tailscale :: tail scale
- cog :: COG
- Arpi's North :: our piece north
- C++ :: c plus plus
- Nothing heard yet
- Empty :: , ;
* People
+ Davy :: Davey
- Davey Jones :: davey jones
- Other :: herder
`;
const fix = (text: string) => correct(text, parseGlossary(org));

test("what is heard becomes what is meant, whole words only, however it is written", () => {
	assert.equal(fix("Restart Herder, then ask herder's log about HURDUR."), "Restart Herdr, then ask Herdr's log about Herdr.");
	assert.equal(fix("Is tail-scale up? Tail  scale is down on COG."), "Is Tailscale up? Tailscale is down on cog.");
	assert.equal(fix("The sheepherder herders cogs."), "The sheepherder herders cogs.");
	assert.equal(fix("éherder herderé"), "éherder herderé", "a letter with an accent is part of the word");
	assert.equal(fix("write c plus plus"), "write C++", "what is meant goes in as it is written");
});

test("the longest phrase wins, the first entry keeps a phrase, and nothing is replaced twice", () => {
	assert.equal(fix("Davey Jones met Davey"), "Davey Jones met Davy");
	assert.equal(correct("a b", new Map([["a", "b"], ["b", "c"]])), "b c");
	assert.equal(correct("x", new Map([["x", "$& $1"]])), "$& $1");
});

test("text without an entry, prose in the file and an empty or missing glossary change nothing", () => {
	const plain = "How to write an entry, and another; nothing heard yet, empty.";
	assert.equal(fix(plain), plain);
	assert.equal(correct(plain, parseGlossary("")), plain);
	assert.equal(meant(plain, "/nonexistent"), plain);
});

test("June and the conversation get a spoken message corrected, from the next one after an edit, and a typed one untouched", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const told: string[] = [];
	const faux = fauxProvider();
	const answer = (ctx: { messages: { content: unknown }[] }) => {
		told.push(ctx.messages.map((m) => JSON.stringify(m.content)).filter((said) => said.includes("Restart")).at(-1)!);
		return fauxAssistantMessage("Done.");
	};
	faux.setResponses([answer, answer, answer] as Parameters<typeof faux.setResponses>[0]);
	const daemon = await openTestDaemon({ ...tmp, faux });
	t.after(() => daemon.close());
	const client = await Client.open(tmp.paths.socket);
	t.after(() => client.close());
	const say = async (requestId: string, text: string, voice: boolean) => {
		await client.request({ op: "submit", requestId, text, source: "cli", ...(voice ? { voice } : {}), wait: true });
	};
	await say("before", "Restart herder", true);
	await mkdir(tmp.paths.data, { recursive: true });
	await writeFile(glossaryFile(tmp.paths.data), org);
	await say("spoken", "Restart herder", true);
	await say("typed", "Restart herder", false);
	await until(() => told.length === 3);
	assert.match(told[0]!, /Restart herder"/, "no glossary yet");
	assert.match(told[1]!, /Restart Herdr"/);
	assert.match(told[2]!, /Restart herder"/);
	const kept = (await daemon.root.context(BG)).entries.filter((e) => e.kind === "june.input").map((e) => (e.data as { text: string }).text);
	assert.deepEqual(kept, ["Restart herder", "Restart Herdr", "Restart herder"]);
});
