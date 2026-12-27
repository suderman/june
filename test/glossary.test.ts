import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as BG } from "@earendil-works/chord/context";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import { aloud, correct, glossaryFile, meant, parseGlossary } from "../src/glossary.ts";
import { Client, type Reply } from "../src/protocol.ts";
import { speechHub, spoken } from "../src/speech.ts";
import type { ViewItem } from "../src/transcript.ts";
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
- Hyprland :: hyper land, hyperland :: Hyper-land
- NixOS :: :: Nix O S
- zsh ::  :: Z shell
- password :: :: pass wurd
- -- :: ? :: dash
`;
const fix = (text: string) => correct(text, parseGlossary(org).heard);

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
	assert.equal(correct(plain, parseGlossary("").heard), plain);
	assert.equal(meant(plain, "/nonexistent"), plain);
});

test("June says a name the way the glossary has it, and only the names that say how", async (t) => {
	const { heard, said } = parseGlossary(org);
	assert.equal(correct("hyperland, z shell", heard), "Hyprland, z shell", "how it is said is not what is heard");
	assert.equal(correct(spoken("Hyprland's fine on NixOS; `zsh` and Herdr too."), said), "Hyper-land's fine on Nix O S; Z shell and Herdr too.");
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	await mkdir(tmp.paths.data, { recursive: true });
	await writeFile(glossaryFile(tmp.paths.data), org);
	const rendered: string[] = [];
	const session = speechHub(async (words) => { rendered.push(words); return "AAAA"; }, (words) => aloud(words, tmp.paths.data)).session(() => {}, "desk");
	t.after(() => session.close());
	session.control({ op: "speech", mode: "auto", requestId: "a" });
	const put = (id: string, text: string) => session.observe({ type: "view", changes: [{ op: "put", item: { kind: "assistant", id, text } as ViewItem }] } as Reply);
	put("1", "The password is Hyprland.");
	put("2", "Hyprland ".repeat(40));
	await until(() => rendered.length > 0);
	assert.equal(rendered.length, 1, "what is too private to say is not said another way");
	assert.match(rendered[0]!, /^Hyper-land Hyper-land/);
	assert.ok(rendered[0]!.length <= 240, "cut to length after it is respelled");
});

test("June and the conversation get a spoken message corrected, from the next one after an edit, and a typed one untouched", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const told: string[] = [];
	const faux = fauxProvider();
	const answer = (ctx: { messages: { content: unknown }[] }) => {
		told.push(ctx.messages.map((m) => JSON.stringify(m.content)).filter((said) => said.includes("Restart")).at(-1)!);
		return fauxAssistantMessage("Hyprland is done.");
	};
	faux.setResponses([answer, answer, answer, answer] as Parameters<typeof faux.setResponses>[0]);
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
	const spoke: string[] = [];
	client.on((reply) => { if (reply.type === "speech" && reply.state === "text") spoke.push(reply.text ?? ""); });
	await client.request({ op: "attach", requestId: "view" });
	await client.request({ op: "speech", mode: "auto", local: true, requestId: "listen" });
	await say("aloud", "Restart it", false);
	await until(() => spoke.length > 0);
	assert.deepEqual(spoke, ["Hyper-land is done."], "her voice gets it as it is said");
	assert.match(told[0]!, /Restart herder"/, "no glossary yet");
	assert.match(told[1]!, /Restart Herdr"/);
	assert.match(told[2]!, /Restart herder"/);
	const kept = (await daemon.root.context(BG)).entries.filter((e) => e.kind === "june.input").map((e) => (e.data as { text: string }).text);
	assert.deepEqual(kept, ["Restart herder", "Restart Herdr", "Restart herder", "Restart it"]);
});
