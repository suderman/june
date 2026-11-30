// npm test's pretest: the suite needs what the dev shell provides, Poppler and ICU's current time-zone data. Without
// them, PDF and Alberta-time tests fail for reasons that are not bugs, so say what is missing and how to get it.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const missing = [];
if (spawnSync("pdfinfo", ["-v"]).error) missing.push("pdfinfo (Poppler)");
const icu = process.env.ICU_TIMEZONE_FILES_DIR;
if (!icu || !existsSync(icu)) missing.push("ICU_TIMEZONE_FILES_DIR (current time-zone data)");
if (missing.length) {
	console.error(`npm test needs ${missing.join(" and ")}. Run it inside the dev shell: nix develop -c npm test`);
	process.exit(1);
}
