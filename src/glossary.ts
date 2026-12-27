// Names that speech gets wrong, from GLOSSARY.org beside SOUL.org: one list item each, the right spelling, " :: ", what
// is heard instead, separated by commas, and if June's voice misreads it, " :: " and how to say it
// ("- Hyprland :: hyper land, hyperland :: Hyper-land"). Only messages the user spoke are corrected, and only what June
// says aloud is respelled; what she knows about these names is in her other files. Read again each time, so an edit
// counts from the next message.

import { readFileSync } from "node:fs";
import { join } from "node:path";

export const glossaryFile = (dataDir: string) => join(dataDir, "GLOSSARY.org");

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const word = /[\p{L}\p{N}]/u;
/** One spelling for the ways a phrase may be written: "Tail-Scale" and "tail  scale" are the same. */
const key = (text: string) => text.toLowerCase().replace(/[’]/g, "'").split(/[\s-]+/).filter(Boolean).join(" ");

/** HEARD: what is heard, to what is meant. SAID: a name, to how it is said. The first of two entries that claim the same words has them. */
export function parseGlossary(org: string): { heard: Map<string, string>; said: Map<string, string> } {
	const heard = new Map<string, string>();
	const said = new Map<string, string>();
	for (const line of org.split("\n")) {
		if (!/^\s*[-+] /.test(line)) continue;
		const [name = "", wrong = "", say = ""] = line.replace(/^\s*[-+] /, "").split(/\s::(?=\s|$)/).map((part) => part.trim());
		if (!word.test(name)) continue;
		for (const phrase of wrong.split(",").map(key)) if (word.test(phrase) && !heard.has(phrase)) heard.set(phrase, name);
		// spoken() (speech.ts) writes "NixOS" as "Nix OS".
		if (say) for (const written of [name, name.replace(/([a-z])([A-Z])/g, "$1 $2")].map(key)) if (!said.has(written)) said.set(written, say);
	}
	return { heard, said };
}

/** TEXT with each phrase replaced, whole words only, the longest first, and nothing replaced twice. */
export function correct(text: string, instead: ReadonlyMap<string, string>): string {
	if (instead.size === 0) return text;
	const phrases = [...instead.keys()].sort((a, b) => b.length - a.length);
	const any = phrases.map((phrase) => phrase.split(" ").map((word) => literal(word).replaceAll("'", "['’]")).join("[\\s-]+")).join("|");
	return text.replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${any})(?![\\p{L}\\p{N}])`, "giu"), (found) => instead.get(key(found)) ?? found);
}

function by(which: "heard" | "said", text: string, dataDir: string): string {
	try {
		return correct(text, parseGlossary(readFileSync(glossaryFile(dataDir), "utf8"))[which]);
	} catch {
		return text;
	}
}

/** A spoken message as it was meant. Without a readable glossary it stays as it was heard. */
export const meant = (text: string, dataDir: string) => by("heard", text, dataDir);

/** June's words as her voice should read them. */
export const aloud = (text: string, dataDir: string) => by("said", text, dataDir);
