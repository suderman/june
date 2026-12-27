// Words speech recognition gets wrong, from GLOSSARY.org beside SOUL.org: one list item each, the right spelling, " :: ",
// and what is heard instead, separated by commas ("- Herdr :: herder, hurdur"). Only messages the user spoke are
// corrected; what June knows about these names is in her other files. Read again for every spoken message, so an edit
// counts from the next one.

import { readFileSync } from "node:fs";
import { join } from "node:path";

export const glossaryFile = (dataDir: string) => join(dataDir, "GLOSSARY.org");

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** One spelling for the ways a phrase may be written: "Tail-Scale" and "tail  scale" are the same. */
const key = (text: string) => text.toLowerCase().replace(/[’]/g, "'").split(/[\s-]+/).filter(Boolean).join(" ");

/** What is heard, to what is meant. The first of two entries that claim the same words has them. */
export function parseGlossary(org: string): Map<string, string> {
	const heard = new Map<string, string>();
	for (const line of org.split("\n")) {
		const item = /^\s*[-+] (.+?)\s+::\s+(.+)$/.exec(line);
		if (!item) continue;
		for (const phrase of item[2]!.split(",").map(key)) if (/[\p{L}\p{N}]/u.test(phrase) && !heard.has(phrase)) heard.set(phrase, item[1]!.trim());
	}
	return heard;
}

/** TEXT with each heard phrase replaced, whole words only, the longest first, and nothing replaced twice. */
export function correct(text: string, heard: ReadonlyMap<string, string>): string {
	if (heard.size === 0) return text;
	const phrases = [...heard.keys()].sort((a, b) => b.length - a.length);
	const any = phrases.map((phrase) => phrase.split(" ").map((word) => literal(word).replaceAll("'", "['’]")).join("[\\s-]+")).join("|");
	return text.replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${any})(?![\\p{L}\\p{N}])`, "giu"), (found) => heard.get(key(found)) ?? found);
}

/** A spoken message as it was meant. Without a readable glossary it stays as it was heard. */
export function meant(text: string, dataDir: string): string {
	try {
		return correct(text, parseGlossary(readFileSync(glossaryFile(dataDir), "utf8")));
	} catch {
		return text;
	}
}
