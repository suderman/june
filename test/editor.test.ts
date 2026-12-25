import assert from "node:assert/strict";
import { test } from "node:test";
import { buffers, edit, editForm, editors, fileLink, idLink, notmuchLink } from "../src/editor.ts";
import { Herdr } from "../src/tools/herdr.ts";

test("a file: link gives its path and search, and nothing else is one", () => {
	assert.deepEqual(fileLink("file:~/org/projects/x.org::*Fix the thing"), { path: "~/org/projects/x.org", search: "*Fix the thing" });
	assert.deepEqual(fileLink("file:/home/j/org/a.org"), { path: "/home/j/org/a.org", search: "" });
	assert.deepEqual(fileLink("file:~/a.org::12"), { path: "~/a.org", search: "12" });
	assert.deepEqual(fileLink("file:~/a.org::*A :: B"), { path: "~/a.org", search: "*A :: B" });
	assert.deepEqual(fileLink("file:~/🌲.org::*Notes 🎸"), { path: "~/🌲.org", search: "*Notes 🎸" });
	assert.equal(fileLink("file:org/a.org"), undefined);
	assert.equal(fileLink('file:~/a.org\n(shell-command "x")'), undefined);
	assert.equal(fileLink("herdr:kit/pi:x"), undefined);
	assert.equal(fileLink("file:~/\ud800.org"), undefined);
});

test("the Lisp quotes the path and search as strings", () => {
	const form = editForm('~/org/a "b".org', "*T\\ (x)", "/june/june-links.el");
	assert.equal(form, String.raw`(progn (unless (fboundp 'june--terminal-keys) (load "/june/june-links.el" nil t t)) (june-open-terminal "~/org/a \"b\".org" "*T\\ (x)"))`);
});

test("an id: link opens its heading by Org ID", () => {
	assert.equal(idLink("id:8b1a82ab-1ca7-5d45-a170-d77c27035337"), "8b1a82ab-1ca7-5d45-a170-d77c27035337");
	assert.equal(idLink('id:8b1a82ab")(shell-command "x'), undefined);
	assert.equal(idLink("id:short"), undefined);
	assert.equal(idLink("file:~/a.org"), undefined);
	assert.equal(editForm(undefined, "", "/june/june-links.el", "8b1a82ab-1ca7"), String.raw`(progn (unless (fboundp 'june--terminal-keys) (load "/june/june-links.el" nil t t)) (june-open-terminal-id "8b1a82ab-1ca7"))`);
});

test("a notmuch: or notmuch-search: link opens its message or query in Emacs", () => {
	assert.deepEqual(notmuchLink("notmuch:id:abc@mail.gmail.com"), { query: "id:abc@mail.gmail.com", search: false });
	assert.deepEqual(notmuchLink('notmuch-search:subject:"Viking Sale"'), { query: 'subject:"Viking Sale"', search: true });
	assert.deepEqual(notmuchLink("notmuch-search:subject:📎"), { query: "subject:📎", search: true });
	assert.equal(notmuchLink("notmuch-search:subject:\udfff"), undefined);
	assert.equal(notmuchLink("notmuch:"), undefined);
	assert.equal(notmuchLink("notmuch:   "), undefined);
	assert.equal(notmuchLink("notmuch:id:a\n(kill-emacs)"), undefined);
	assert.equal(notmuchLink("notmuch:id:<bad>"), undefined);
	assert.equal(
		editForm(undefined, "", "/june/june-links.el", undefined, notmuchLink("notmuch:id:abc@mail.gmail.com")),
		String.raw`(progn (unless (fboundp 'june-open-terminal-notmuch) (load "/june/june-links.el" nil t t)) (june-open-terminal-notmuch "id:abc@mail.gmail.com" nil))`,
	);
	assert.equal(
		editForm(undefined, "", "/june/june-links.el", undefined, notmuchLink('notmuch-search:subject:"x") (kill-emacs')),
		String.raw`(progn (unless (fboundp 'june-open-terminal-notmuch) (load "/june/june-links.el" nil t t)) (june-open-terminal-notmuch "subject:\"x\") (kill-emacs" t))`,
	);
});

/** A fake hc on kit, and a fake emacsclient that fails until FRAMEAFTER calls. */
function fake(options: { live?: any[]; frameAfter?: number; ends?: boolean; read?: string } = {}) {
	const live = options.live ?? [];
	const runs: string[][] = [];
	const clients: string[][] = [];
	const herdr = new Herdr({ host: "kit", hosts: {}, allowPrompt: false }, async (argv) => {
		if (argv[1] === "run") {
			runs.push([...argv]);
			const labels: Record<string, string> = {};
			argv.forEach((a, i) => { if (a === "--label") { const [k, v] = argv[i + 1]!.split("="); labels[k!] = v!; } });
			live.push({ address: "t1m", state: options.ends ? "exited" : "live", agent: "emacsclient", labels });
			return JSON.stringify({ address: "t1m" });
		}
		if (argv[1] === "ls") {
			const label = argv.indexOf("--label") >= 0 ? argv[argv.indexOf("--label") + 1]!.split("=") : undefined;
			return JSON.stringify({ terminals: label ? live.filter((t) => t.state === "live" && t.labels?.[label[0]!] === label[1]) : live });
		}
		if (argv[1] === "get") return JSON.stringify(live.find((t) => t.address === argv[2]) ?? {});
		if (argv[1] === "read") return options.read ?? "emacsclient: could not start the daemon\n";
		return "";
	});
	const run = async (argv: readonly string[]) => {
		clients.push([...argv]);
		if (clients.length <= (options.frameAfter ?? 0)) throw Object.assign(new Error("emacsclient failed"), { stderr: "*ERROR*: No terminal frame for June's links yet" });
		return "nil\n";
	};
	return { herdr, runs, clients, run };
}

test("a first link starts the editor terminal, then opens once its frame is there", async () => {
	const f = fake({ frameAfter: 2 });
	assert.deepEqual(await edit(f.herdr, "kit", "file:~/org/a.org::*Task", { run: f.run, home: "/home/j", lisp: "/l.el", waitMs: 5_000 }), { host: "kit", terminal: "t1m" });
	assert.deepEqual(f.runs[0], ["hc", "run", "--json", "--bg", "--no-parent", "--name", "june-emacs", "--cwd", "/home/j", "--label", "june.editor=emacs", "--", "emacsclient", "-t", "-s", "june", "-a", ""]);
	assert.equal(f.clients.length, 3);
	assert.deepEqual(f.clients[2], ["emacsclient", "-s", "june", "-e", editForm("~/org/a.org", "*Task", "/l.el")]);
	assert.deepEqual(await editors(f.herdr, "kit"), [{ host: "kit", terminal: "t1m", agent: "emacs", status: "", cwd: "" }]);
	await edit(f.herdr, "kit", "file:~/org/b.org", { run: f.run, lisp: "/l.el" });
	assert.equal(f.runs.length, 1, "the next link reuses the terminal");
	// The Editor tab: no link, only the frame.
	await edit(f.herdr, "kit", "", { run: f.run, lisp: "/l.el" });
	assert.equal(f.clients.at(-1)![4], `(progn (unless (fboundp 'june--terminal-keys) (load "/l.el" nil t t)) (june-open-terminal nil ""))`);
	assert.equal(f.runs.length, 1);
});

test("an editor that ends at once, or never shows a frame, says so", async () => {
	const ended = fake({ frameAfter: 99, ends: true });
	await assert.rejects(edit(ended.herdr, "kit", "file:~/org/a.org", { run: ended.run, waitMs: 5_000 }), /Emacs ended at once: emacsclient: could not start the daemon/);
	const slow = fake({ frameAfter: 99 });
	await assert.rejects(edit(slow.herdr, "kit", "file:~/org/a.org", { run: slow.run, waitMs: 0 }), /Emacs did not open it: \*ERROR\*: No terminal frame/);
	await assert.rejects(edit(slow.herdr, "kit", "https://example.com", { run: slow.run }), /Only a file:, id:, or notmuch: link/);
	const nm = fake({ live: [{ address: "t1m", state: "live", agent: "emacsclient", labels: { "june.editor": "emacs" } }] });
	assert.deepEqual(await edit(nm.herdr, "kit", "notmuch:id:abc@mail.gmail.com", { run: nm.run, lisp: "/l.el" }), { host: "kit", terminal: "t1m" });
	assert.equal(nm.clients.at(-1)![4], String.raw`(progn (unless (fboundp 'june-open-terminal-notmuch) (load "/l.el" nil t t)) (june-open-terminal-notmuch "id:abc@mail.gmail.com" nil))`);
});

test("the editor's buffers come from one Lisp call whose buffer name is only a string, parsed from emacsclient's print", async () => {
	const { buffers, buffersForm } = await import("../src/editor.ts");
	assert.equal(buffersForm(undefined, false, "/l.el"), `(progn (unless (fboundp 'june--terminal-keys) (load "/l.el" nil t t)) (june-terminal-buffers nil nil))`);
	assert.equal(buffersForm('a") (kill-emacs', true, "/l.el"), String.raw`(progn (unless (fboundp 'june--terminal-keys) (load "/l.el" nil t t)) (june-terminal-buffers "a\") (kill-emacs" t))`);
	// The toolbar's commands go by name; Emacs runs only its own list of them.
	assert.equal(buffersForm(undefined, false, "/l.el", "files"), `(progn (unless (fboundp 'june--terminal-keys) (load "/l.el" nil t t)) (june-terminal-command "files"))`);
	const calls: string[][] = [];
	const json = JSON.stringify([{ name: "one.org [June]", file: "~/org/one.org", modified: true, current: true }, { name: "*scratch*", file: "", modified: false, current: false }]);
	const list = await buffers({ switch: "one.org [June]", lisp: "/l.el", run: async (argv) => { calls.push([...argv]); return JSON.stringify(json) + "\n"; } });
	assert.deepEqual(list, [{ name: "one.org [June]", file: "~/org/one.org", modified: true, current: true }, { name: "*scratch*", file: "", modified: false, current: false }]);
	assert.deepEqual(calls[0]!.slice(0, 4), ["emacsclient", "-s", "june", "-e"]);
	await assert.rejects(buffers({ run: async () => { throw Object.assign(new Error("x"), { stderr: "*ERROR*: No terminal frame for June's links yet" }); } }), /^Error: No terminal frame for June's links yet$/);
});

test("buffers and edit run emacsclient over SSH for remote editor hosts", async () => {
	const calls: string[][] = [];
	const json = JSON.stringify([{ name: "kit-dir", file: "/home/jon", modified: false, current: true }]);
	const list = await buffers({ ssh: "kit", run: async (argv) => { calls.push([...argv]); return JSON.stringify(json) + "\n"; } });
	assert.equal(list.length, 1);
	assert.equal(calls[0]![0], "ssh");
	assert.ok(calls[0]!.includes("kit"));
	assert.match(calls[0]!.at(-1)!, /^emacsclient -s june -e /);
	assert.match(calls[0]!.at(-1)!, /require '\\''june-links nil t/);
});

test("a live editor blocked on a minibuffer prompt fails fast on links, opens on the Editor tab, and explains timeouts in buffers", async () => {
	const promptScreen = "some buffer line\nFile /tmp/a.org is read-only on disk.  Make buffer read-only, too? (y or n)\n[hc] 2 lines\n";
	const f = fake({
		live: [{ address: "t1m", state: "live", agent: "emacsclient", labels: { "june.editor": "emacs" } }],
		read: promptScreen,
	});
	let attempts = 0;
	const timeoutRun = async () => {
		attempts++;
		throw Object.assign(new Error("Command failed: emacsclient -s june -e ..."), { timedOut: true });
	};
	await assert.rejects(
		edit(f.herdr, "kit", "file:~/org/a.org", { run: timeoutRun, lisp: "/l.el", waitMs: 45_000 }),
		/Emacs is waiting on a prompt \(open Editor to answer or press C-g\): File \/tmp\/a\.org is read-only on disk\.  Make buffer read-only, too\? \(y or n\)/,
	);
	assert.equal(attempts, 1, "fails fast on first timeout instead of retrying for 45s");
	assert.deepEqual(
		await edit(f.herdr, "kit", "", { run: timeoutRun, lisp: "/l.el", waitMs: 45_000 }),
		{ host: "kit", terminal: "t1m" },
	);
	await assert.rejects(
		buffers({ run: timeoutRun, lisp: "/l.el" }),
		/Emacs did not answer \(may be waiting on a minibuffer prompt\)/,
	);
});
