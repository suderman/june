import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { emacsCall, linkKind, markup, momentOf } from "../desktop/strip.mjs";

const herdr = "herdr:kit/claude:af748c8e-1d51-43b5-89c9-20cf5b7adb73@w4Z:p39";

test("only web pages and stamped herdr sessions are links a click opens", () => {
	assert.equal(linkKind("https://example.com/a?b=1"), "web");
	assert.equal(linkKind("http://kit:8080/"), "web");
	assert.equal(linkKind(herdr), "herdr");
	assert.equal(linkKind("herdr:kit/pi:01a1b773-ab2d-7241-b463-6da5ad4d8827"), "herdr", "the pane is optional");
	assert.equal(linkKind("file:~/org/projects/x/x.org::*A heading"), "file");
	assert.equal(linkKind("file:/home/jon/src/suderman/june/README.org"), "file");
	assert.equal(linkKind("june:at/38039"), "moment");
	assert.equal(linkKind("id:8b1a82ab-1ca7-5d45-a170-d77c27035337"), "id", "an Org heading by its ID");
	assert.equal(linkKind('id:8b1a82ab")(x'), null);
	assert.equal(linkKind("notmuch:id:abc@mail.gmail.com"), "notmuch");
	assert.equal(linkKind('notmuch-search:subject:"Viking Sale"'), "notmuch");
	assert.equal(linkKind("notmuch:"), null);
	assert.equal(linkKind("notmuch:   "), null);
	assert.equal(linkKind("notmuch:id:a\nb"), null);
	assert.equal(linkKind("notmuch:id:<bad>"), null);
	assert.equal(momentOf("june:at/38039"), 38039);
	assert.equal(momentOf("https://example.com/"), undefined);
	for (const bad of ["june:at/0", "june:at/12x", "june:at/-3", "june:at/38039/../x", "june:conversation", "javascript:alert(1)", "file:relative.org", "file:~/org/a\nb.org", "herdr:kit/claude:not-a-session", "herdr:kit/claude:af748c8e-1d51-43b5-89c9-20cf5b7adb73;rm -rf ~", "herdr:Kit$(id)/claude:af748c8e-1d51-43b5-89c9-20cf5b7adb73", "https://a b"])
		assert.equal(linkKind(bad), null, bad);
});

test("June's links become anchors, in Markdown or Org form, and anything else keeps only its label", () => {
	assert.equal(markup("see [the docs](https://example.com/a_b_c?x=1&y=2) now"), 'see <a href="https://example.com/a_b_c?x=1&amp;y=2">the docs</a> now', "the address survives the stress passes and is escaped");
	assert.equal(markup(`step in: [[${herdr}][claude@kit]]`), `step in: <a href="${herdr}">claude@kit</a>`);
	assert.equal(markup(`[pane](${herdr})`), `<a href="${herdr}">pane</a>`);
	assert.equal(markup("[[june:at/38039][Tuesday, about the boat]]"), '<a href="june:at/38039">Tuesday, about the boat</a>', "a moment in June's history");
	assert.equal(markup("[[file:~/org/todo.org::*Call the dentist][the dentist]]"), '<a href="file:~/org/todo.org::*Call the dentist">the dentist</a>', "Org's form lets a heading have spaces");
	assert.equal(markup("[[notmuch:id:abc@mail.gmail.com][December 11 reply]]"), '<a href="notmuch:id:abc@mail.gmail.com">December 11 reply</a>', "notmuch links become anchors");
	assert.equal(markup("here's the [clipboard task](file:~/org/projects/june/june.org::*Prefer Jon's approved June clipboard art)."), `here's the <a href="file:~/org/projects/june/june.org::*Prefer Jon's approved June clipboard art">clipboard task</a>.`, "June writes file links in Markdown's form too, spaces and all");
	assert.equal(markup("[secrets](ftp://example.com/x)"), "secrets");
	assert.equal(markup('[x](https://a.b/"onclick=)'), "x", "a quote cannot break out of the attribute");
	assert.equal(markup("**bold** and [it](https://a.b/**c**)"), '<span style="font-weight:800">bold</span> and <a href="https://a.b/**c**">it</a>');
	assert.equal(markup("<b>raw</b>"), "&lt;b&gt;raw&lt;/b&gt;", "still nothing she writes injects markup");
});

test("a file link becomes an emacsclient call whose path and search are only ever Lisp strings", () => {
	const call = emacsCall("file:~/org/todo.org::*Call the dentist");
	assert.deepEqual([call[0], call[1], call[3], call[4]], ["sh", "-c", "june-open", '(june-open "~/org/todo.org" "*Call the dentist")'], "the form is an argument, never script text");
	assert.match(call[2], /^emacsclient -r -n --eval "\$1" /m, "Emacs gets the form as $1");
	assert.ok(call[2].indexOf("june-emacs-place") < call[2].indexOf("emacsclient"), "the frame's place is set before it maps");
	assert.match(call[2], /title:\^June Emacs\$/, "then Hyprland focuses June's frame, not June's own window");
	assert.ok(!call[2].includes("dentist"));
	assert.deepEqual(emacsCall("file:~/org/notes.org").at(-1), '(june-open "~/org/notes.org" "")');
	assert.equal(emacsCall('file:~/org/a.org::x") (shell-command "rm') .at(-1), '(june-open "~/org/a.org" "x\\") (shell-command \\"rm")', "a quote stays inside the string");
	assert.equal(emacsCall("file:/tmp/a.org::two::colons").at(-1), '(june-open "/tmp/a.org" "two::colons")');
});

let hasEmacs = false;
try { execFileSync("emacs", ["--version"], { stdio: "ignore" }); hasEmacs = true; } catch { /* CI supplies Emacs; JS-only installs can still check markup. */ }

test("June's Emacs integration opens files and handles the phone protocol", { skip: !hasEmacs }, () => {
	execFileSync("emacs", ["-Q", "--batch", "-L", "org/links", "-l", "org/tests/links.el", "-f", "ert-run-tests-batch-and-exit"], {
		cwd: fileURLToPath(new URL("../", import.meta.url)),
		stdio: "pipe",
	});
});

test("a link's words take the colour the strip gives them", () => {
	assert.equal(markup("see [[https://a.ca][A]]", { link: "color:#5470b8" }), 'see <a href="https://a.ca"><span style="color:#5470b8">A</span></a>');
});

test("code in a balloon can read as a terminal, padded inside its dark background", () => {
	assert.equal(markup("edit =/etc/nixos/flake.nix= now", { code: "T", codePad: true }), 'edit <span style="T">&nbsp;/etc/nixos/flake.nix&nbsp;</span> now');
	assert.equal(markup("edit =/etc/nixos/flake.nix= now", { code: "T" }), 'edit <span style="T">/etc/nixos/flake.nix</span> now', "no padding unless asked");
});

test("markup of no words is nothing, not an error", () => {
	assert.equal(markup(undefined), "");
	assert.equal(markup(null), "");
});

test("a file link to an Org heading the boards know names that task, so it opens as a sheet", async () => {
	const { taskKeyOfLink } = await import("../desktop/strip.mjs");
	const tasks = {
		"id:aaaa": { file: "projects/june/june.org", title: "Finish the desktop's embedded terminal", path: [] },
		"areas/home.org::*Garage/Fix the door": { file: "areas/home.org", title: "Fix the door", path: ["Garage"] },
	};
	assert.equal(taskKeyOfLink("file:~/org/projects/june/june.org::*Finish the desktop's embedded terminal", tasks), "id:aaaa");
	assert.equal(taskKeyOfLink("file:/home/jon/org/projects/june/june.org::*WORK Finish the desktop's embedded terminal :kit:", tasks), "id:aaaa", "keyword and tags ignored");
	assert.equal(taskKeyOfLink("file:~/org/areas/home.org::*Garage/Fix the door", tasks), "areas/home.org::*Garage/Fix the door");
	assert.equal(taskKeyOfLink("file:~/org/areas/home.org::*Fix the door", tasks), "areas/home.org::*Garage/Fix the door");
	assert.equal(taskKeyOfLink("file:~/org/areas/home.org::*Paint the fence", tasks), "", "not a task the boards know");
	assert.equal(taskKeyOfLink("file:~/org/areas/home.org", tasks), "", "a file, not a heading");
	assert.equal(taskKeyOfLink("file:~/src/suderman/june/README.org::*Install", tasks), "", "outside ~/org");
	assert.equal(taskKeyOfLink("file:~/org/areas/home.org::*Fix the door", null), "");
	tasks["id:aaaa"].line = 42;
	assert.equal(taskKeyOfLink("file:~/org/projects/june/june.org::42", tasks), "id:aaaa", "a line, as taskLink writes it");
	assert.equal(taskKeyOfLink("file:~/org/projects/june/june.org::43", tasks), "");
	tasks["id:8b1a82ab-1ca7-5d45-a170-d77c27035337"] = { file: "projects/june/june.org", title: "Review round 2", id: "8b1a82ab-1ca7-5d45-a170-d77c27035337" };
	assert.equal(taskKeyOfLink("id:8b1a82ab-1ca7-5d45-a170-d77c27035337", tasks), "id:8b1a82ab-1ca7-5d45-a170-d77c27035337", "an id: link names the task with that ID");
	assert.equal(taskKeyOfLink("id:00000000-1ca7-5d45-a170-d77c27035337", tasks), "", "an ID the boards do not know");
});

test("an id: link becomes an emacsclient call that finds the heading by its ID", () => {
	assert.equal(emacsCall("id:8b1a82ab-1ca7-5d45-a170-d77c27035337").at(-1), '(june-open-id "8b1a82ab-1ca7-5d45-a170-d77c27035337")');
});

test("a notmuch: or notmuch-search: link becomes an emacsclient call with quoted query", () => {
	assert.equal(emacsCall("notmuch:id:abc@mail.gmail.com").at(-1), '(june-open-notmuch "id:abc@mail.gmail.com" nil)');
	assert.equal(emacsCall('notmuch-search:subject:"Viking Sale"').at(-1), '(june-open-notmuch "subject:\\"Viking Sale\\"" t)');
});

test("a clanker's report finds the task its session worked on, by its title where that says which", async () => {
	const { taskOfReport } = await import("../desktop/strip.mjs");
	const tasks = {
		"id:a": { title: "Oil the gate", sessions: ["herdr:kit/claude:11111111-2222-3333-4444-555555555555@t2"] },
		"id:b": { title: "Mend the fence", sessions: ["herdr:kit/claude:11111111-2222-3333-4444-555555555555@t2"] },
		"id:c": { title: "Water the tulips" },
		"areas/x.org::Mend the roof": { title: "Mend the roof" },
	};
	const session = "11111111-2222-3333-4444-555555555555";
	assert.equal(taskOfReport({ session, title: "Mend the fence" }, tasks), "id:b");
	assert.equal(taskOfReport({ session, title: "An older title" }, tasks), "id:a");
	assert.equal(taskOfReport({ session: "gone", title: "Water the tulips" }, tasks), "id:c", "a repeating task keeps no session of its own");
	assert.equal(taskOfReport({ session: "gone", title: "Mend the roof" }, tasks), "", "one without an ID has no link");
	assert.equal(taskOfReport(undefined, tasks), "");
});
