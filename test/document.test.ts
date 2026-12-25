import assert from "node:assert/strict";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { documentFile, markdownSection, orgTarget, readDocument } from "../src/document.ts";
import { documentOn } from "../src/daemon.ts";
import { tempDir } from "./helpers.ts";

const ORG = `#+TITLE: Review

Intro with [[file:notes.org][notes]].

* DONE [#A] First finding :ui:
:PROPERTIES:
:ID:       0f0f0f0f-1111
:CUSTOM_ID: first
:END:
Body one.
** Detail
Deep <<spot>> words.
* Second finding
Body two.
`;

async function home() {
	const tmp = await tempDir();
	const h = join(tmp.dir, "home");
	for (const d of ["org/p", "src/r/docs", "secret", "tmp", ".local/state/org-dispatch/briefs"]) await mkdir(join(h, d), { recursive: true });
	await writeFile(join(h, "org/p/review.org"), ORG);
	await writeFile(join(h, "src/r/docs/guide.md"), "# Guide\n\nHi.\n\n## Set up\n\n```sh\n# not a heading\n```\n\n### Deeper\n\n## Use it\n\nEnd.\n");
	await writeFile(join(h, "secret/key.org"), "* Secret\n");
	await writeFile(join(h, ".local/state/org-dispatch/briefs/0f0f.org"), "* Autonomous task\n");
	await writeFile(join(h, ".local/state/org-dispatch/state.org"), "* State\n");
	await writeFile(join(h, "org/p/data.json"), "{}");
	await symlink(join(h, "secret/key.org"), join(h, "org/p/escape.org"));
	return { tmp, h, at: (path: string, search = "") => documentFile(path, search, h, join(h, "tmp")) };
}

test("a linked Org or Markdown file is read whole, from ~, with the folder its own links start in", async (t) => {
	const { tmp, h, at } = await home();
	t.after(tmp.cleanup);
	assert.deepEqual(at("~/org/p/review.org"), { path: "~/org/p/review.org", dir: "~/org/p", format: "org", text: ORG.trimEnd() });
	assert.equal(at(join(h, "src/r/docs/guide.md"))?.path, "~/src/r/docs/guide.md");
	assert.equal(at("~/.local/state/org-dispatch/briefs/0f0f.org")?.text, "* Autonomous task", "a dispatched worker's brief");
	assert.equal(at("~/.local/state/org-dispatch/state.org"), undefined, "nothing else of the dispatcher's");
	assert.equal(at("~/org/p/data.json"), undefined, "another type");
	assert.equal(at("~/secret/key.org"), undefined, "outside the folders");
	assert.equal(at("~/org/p/escape.org"), undefined, "a link out of them");
	assert.equal(at("~/org/p/gone.org"), undefined);
	assert.throws(() => readDocument({ path: "~/secret/key.org" }, h, join(h, "tmp")), /no such document/);
	assert.throws(() => readDocument({ path: "~/org/p/review.org", host: "x" }, h, join(h, "tmp")), /takes no field host/);
});

test("a link that names a heading gets that heading alone", async (t) => {
	const { tmp, at } = await home();
	t.after(tmp.cleanup);
	const lines = ORG.split("\n");
	for (const [search, line] of [["*First finding", 5], ["*DONE [#A] First finding :ui:", 5], ["*First finding/Detail", 11], ["#first", 5], ["id:0f0f0f0f-1111", 5], ["spot", 11], ["Second finding", 13], ["Body two", 13], ["12", 11], ["*Gone", undefined], ["2", undefined]] as const)
		assert.equal(orgTarget(lines, search), line, search);
	const found = at("~/org/p/review.org", "*Second finding");
	assert.deepEqual([found?.line, found?.text], [13, "* Second finding\nBody two."]);
	const gone = at("~/org/p/review.org", "*Gone");
	assert.deepEqual([gone?.missing, gone?.line, gone?.text], ["*Gone", undefined, ORG.trimEnd()], "the whole file, saying what it lacks");
	assert.deepEqual(markdownSection("# A\n## Set up\nx\n### In\n## Set up\ny".split("\n"), "#set-up-1"), { start: 5, end: 6 });
	assert.equal(at("~/src/r/docs/guide.md", "#set-up")?.text, "## Set up\n\n```sh\n# not a heading\n```\n\n### Deeper");
	assert.equal(at("~/src/r/docs/guide.md", "#not-a-heading")?.missing, "#not-a-heading");
});

test("a Markdown anchor skips fenced examples and assigns a distinct slug to every heading", () => {
	const lines = ["# Guide", "````md", "```", "# Example", "```", "````", "## Read", "## Read-1", "## Read"];
	assert.equal(markdownSection(lines, "#example"), undefined);
	assert.deepEqual(markdownSection(lines, "#read-1"), { start: 8, end: 8 });
	assert.deepEqual(markdownSection(lines, "#read-2"), { start: 9, end: 9 });
});

test("an outline link goes to the intended heading when another section has the same title", async (t) => {
	const { tmp, h, at } = await home();
	t.after(tmp.cleanup);
	const file = "~/org/p/long.org";
	await writeFile(join(h, "org/p/long.org"), `* Earlier\n** Read me\n* Later\n${"words ".repeat(70_000)}\n** READ   ME\nHere.\n`);
	const found = at(file, "*Later")!;
	assert.equal(found.outlined, true);
	assert.ok(found.text.endsWith(`[[file:${file}::5][READ   ME]]`));
	assert.equal(at(file, "5")?.text, "** READ   ME\nHere.");
});

test("an Org file too long for a page comes back as its headings, each a link of its own", async (t) => {
	const { tmp, h, at } = await home();
	t.after(tmp.cleanup);
	await writeFile(join(h, "org/p/long.org"), `#+TITLE: Long\nIntro.\n* TODO One\n${"words\n".repeat(80_000)}** In\n* Same\n* Same\n* See [[id:x][the odd one]]\n`);
	const found = at("~/org/p/long.org")!;
	assert.equal(found.outlined, true);
	assert.equal(found.text, "#+TITLE: Long\nIntro.\n\n- TODO [[file:~/org/p/long.org::*One][One]]\n- [[file:~/org/p/long.org::80005][Same]]\n- [[file:~/org/p/long.org::80006][Same]]\n- [[file:~/org/p/long.org::80007][See the odd one]]");
	await writeFile(join(h, "org/p/long.md"), "words\n".repeat(80_000));
	assert.throws(() => at("~/org/p/long.md"), /too long to read here; open it in the Editor/);
});

test("a repository file is read on the task's host, and the Editor opens this host's copy when there is one", async (t) => {
	const { tmp, h } = await home();
	t.after(tmp.cleanup);
	const was = process.env.HOME;
	process.env.HOME = h;
	t.after(() => { process.env.HOME = was; });
	const asked: string[] = [];
	const far = { path: "~/src/r/docs/guide.md", dir: "~/src/r/docs", format: "md", text: "# Newer" };
	const runners = { status: () => [{ host: "kit", capabilities: ["read-document"] }, { host: "cog", capabilities: ["read-media"] }], command: async (host: string) => { asked.push(host); if (host !== "kit") throw new Error("no"); return far; } };
	const scope = { org: { grep: async () => [] }, orgRoot: join(h, "org"), ownHost: "bot", runners, log: { info() {} } } as unknown as Parameters<typeof documentOn>[2];
	const there = await documentOn("file:~/src/r/docs/guide.md::#use", "kit", scope);
	assert.deepEqual([there.host, there.text, there.edit], ["kit", "# Newer", "file:~/src/r/docs/guide.md::#use"]);
	assert.equal((await documentOn("file:~/src/r/docs/only.md", "kit", scope)).edit, "", "nothing here for the Editor");
	const here = await documentOn("file:~/org/p/review.org", "kit", scope);
	assert.deepEqual([here.host, here.edit], ["bot", "file:~/org/p/review.org"], "Org syncs, so this host's copy");
	await mkdir(join(h, "org/p/archive"));
	await writeFile(join(h, "org/p/archive/2026-10.org"), "* Earlier work\nOctober.\n");
	await writeFile(join(h, "org/p/archive/2026-11.org"), "* Earlier work\nNovember.\n");
	const old = await documentOn("file:~/org/p/review.org::*Earlier work", "kit", scope);
	assert.equal(old.edit, "file:~/org/p/archive/2026-11.org::1");
	assert.equal(old.text, "* Earlier work\nNovember.");
	assert.deepEqual(asked, ["kit", "kit"], "an older runner is never asked");
	assert.equal((await documentOn("file:~/src/r/docs/guide.md", "", scope)).host, "bot");
});
