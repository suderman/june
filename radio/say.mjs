// A JSON array of texts on stdin, each as June would say it, on stdout. The rules are her own: spoken() drops anything
// that looks like a secret and never reads out a path or code, and aloud() applies the glossary.
import { homedir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { aloud } from "../src/glossary.ts";
import { spoken } from "../src/speech.ts";

const data = join(process.env.XDG_DATA_HOME || join(homedir(), ".local/share"), "june");
const tidy = (text) => spoken(text.replace(/:contentReference\S*/g, "")).replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b/g, "that commit").replace(/\s+/g, " ").trim();
process.stdout.write(JSON.stringify(JSON.parse(readFileSync(0, "utf8")).map((text) => (text ? aloud(tidy(text), data) : ""))));
