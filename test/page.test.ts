import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PAGE_HEADERS, PAGE_POLICY, pageOf } from "../src/page.ts";

const drawn = (bytes: Buffer | string) => pageOf(Buffer.from(bytes as string)).toString("utf8");

test("an HTML file's page keeps what it carries and has no link left to open a connection with", () => {
	const page = '<!doctype html><p>caf\u00e9</p><audio controls src="data:audio/wav;base64,UklGRg=="></audio><a href="#two">two</a>';
	assert.equal(drawn(page), page, "its words, recordings and headings are as written");
	for (const link of ["<link rel=preconnect href=//x>", "<LINK rel=dns-prefetch href=//x>", "<svg><Link/></svg>", "<<link rel=preconnect>"]) assert.doesNotMatch(drawn(link), /<link/i, link);
});

test("no other encoding hides a tag: a page is read and sent as UTF-8", () => {
	assert.equal(PAGE_HEADERS["content-type"], "text/html; charset=utf-8");
	assert.equal(drawn(Buffer.from("caf\xe9 <LINK>", "latin1")), "caf\u00e9 <x-link>", "an old page's letters survive");
	// With its mark left at the front, a browser would read this as UTF-16 whatever the header says.
	const hidden = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("<link rel=preconnect href=//x>", "utf16le")]);
	assert.notEqual(pageOf(hidden).subarray(0, 2).toString("hex"), "fffe");
	assert.equal(drawn(""), "");
});

test("the policy allows only what the page carries, and the phone's is the same", () => {
	const rules = new Map(PAGE_POLICY.split("; ").map((rule) => [rule.split(" ")[0], rule.split(" ").slice(1).join(" ")]));
	assert.equal(rules.get("sandbox"), "", "nothing is let back in: no scripts, forms, windows or June's own origin");
	assert.equal(rules.get("default-src"), "'none'");
	for (const kind of ["img-src", "media-src", "font-src"]) assert.equal(rules.get(kind), "data:");
	const kotlin = readFileSync(new URL("../android/src/main/kotlin/net/suderman/june/WebPage.kt", import.meta.url), "utf8");
	assert.ok(kotlin.includes(`"${PAGE_POLICY}"`));
});
