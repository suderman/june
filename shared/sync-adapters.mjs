// QML cannot import JSON modules. Keep checkout imports usable without a build step.
import { readFileSync, writeFileSync } from "node:fs";

for (const [file, binding] of [["harnesses", "HARNESSES"], ["task-states", "TASK_STATES"]]) {
	const json = readFileSync(new URL(file + ".json", import.meta.url), "utf8").trimEnd();
	JSON.parse(json);
	const adapter = new URL(file + ".mjs", import.meta.url);
	const marker = "\n// End of generated table.\n";
	const before = (() => {
		try { return readFileSync(adapter, "utf8"); }
		catch (error) { if (error.code !== "ENOENT") throw error; return ""; }
	})();
	const end = before.indexOf(marker);
	if (end < 0 && before) throw new Error(`Missing generated table marker in ${file}.mjs`);
	const after = `// Generated from ${file}.json by sync-adapters.mjs.\nexport const ${binding} = ${json};${marker}` +
		(end < 0 ? "" : before.slice(end + marker.length));
	if (after === before) continue;
	if (process.argv.includes("--check")) {
		process.exitCode = 1;
		console.error(`Run node shared/sync-adapters.mjs to update ${file}.mjs`);
	} else writeFileSync(adapter, after);
}
