import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers.ts";

const cli = join(import.meta.dirname, "..", "src", "cli.ts");

test("a help flag prints that command's usage and is never sent as a message or taken as a name", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	// No daemon at this socket: anything that tried to reach one would fail with 3.
	const env = { ...process.env, JUNE_CONFIG_DIR: tmp.dir, JUNE_STATE_DIR: tmp.dir, JUNE_DATA_DIR: tmp.dir, JUNE_SOCKET: join(tmp.dir, "none.sock") };
	const run = (...args: string[]) => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", cli, ...args], { env, encoding: "utf8" });

	const ask = run("ask", "--help");
	assert.equal(ask.status, 0);
	assert.match(ask.stdout, /^usage:\n  june ask \[--json\] TEXT/);
	assert.doesNotMatch(ask.stdout, /june status/, "only the command asked about");

	const quota = run("quota", "-h");
	assert.equal(quota.status, 0);
	assert.match(quota.stdout, /june quota \[NAME\]/);

	assert.match(run("agents", "pick", "--help").stdout, /june agents pick NAME\.\.\./, "a subcommand's flag too");

	// In a message, the same words are the user's, sent as written.
	const words = run("ask", "what", "does", "ls", "-h", "do");
	assert.equal(words.status, 3, "it went looking for the daemon");
	assert.doesNotMatch(words.stdout, /usage:/);
});
