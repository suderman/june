import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmod, mkdir, readFile, truncate, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir, until } from "./helpers.ts";

// android/hearing.sh against an adb that writes down what it was asked, answers DONE, and stops for good on SLOW.
async function phone(t: { after(fn: () => unknown): void }, files: Record<string, string>, env: Record<string, string> = {}, size = 0) {
	const { dir, cleanup } = await tempDir();
	t.after(cleanup);
	const model = join(dir, "model"), log = join(dir, "log");
	await mkdir(model);
	await writeFile(log, "");
	for (const [name, text] of Object.entries({ "tokens.txt": "t", "decoder.int8.onnx": "d", "joiner.int8.onnx": "j", ...files })) await writeFile(join(model, name), text);
	if (size) await truncate(join(model, "encoder.int8.onnx"), size);
	await writeFile(join(dir, "adb"), `#!/bin/sh
line="$*"
case "$line" in
  *"content write"*) echo "write \${line##*/}" >> "$LOG"; cat > /dev/null; if [ "\${line##*/}" = "\${SLOW:-}" ]; then sleep 30; fi; [ "\${line##*/}" != "\${BREAKS:-}" ];;
  *) method="\${line#*--method }"; echo "\${method%% *}" >> "$LOG"; if [ "\${method%% *}" = "\${REFUSES:-}" ]; then echo "Result: Bundle[{done=false}]"; else echo "Result: Bundle[{done=true}]"; fi;;
esac
`);
	await chmod(join(dir, "adb"), 0o755);
	const child = spawn("bash", ["-euo", "pipefail", join(import.meta.dirname, "../android/hearing.sh"), model], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, LOG: log, ...env }, detached: true });
	let said = "";
	child.stdout.on("data", (d) => (said += d));
	child.stderr.on("data", (d) => (said += d));
	const ended = new Promise<void>((done) => child.on("close", () => done()));
	return { child, ended, asked: async () => (await readFile(log, "utf8")).split("\n").filter(Boolean), said: () => said };
}
const whole = { "encoder.int8.onnx": "see encoder.int8.weights", "encoder.int8.weights": "w" };

test("the phone's recogniser is installed whole, and a small model without separate weights too", async (t) => {
	const big = await phone(t, whole);
	await big.ended;
	assert.deepEqual(await big.asked(), ["hearing-begin", "write tokens.txt", "write decoder.int8.onnx", "write joiner.int8.onnx", "write encoder.int8.onnx", "write encoder.int8.weights", "hearing-commit"]);
	assert.equal(big.child.exitCode, 0, big.said());
	const small = await phone(t, { "encoder.int8.onnx": "all inside" });
	await small.ended;
	assert.equal(small.child.exitCode, 0, small.said());
	assert.equal((await small.asked()).at(-1), "hearing-commit");
});

test("a model the phone could not use is refused before anything is copied", async (t) => {
	const bare = await phone(t, { "encoder.int8.onnx": whole["encoder.int8.onnx"] });
	await bare.ended;
	assert.match(bare.said(), /Missing .*encoder\.int8\.weights/);
	const heavy = await phone(t, { "encoder.int8.onnx": "x" }, {}, 200_000_001);
	await heavy.ended;
	assert.match(heavy.said(), /into memory/);
	const again = await phone(t, {});
	await again.ended;
	assert.match(again.said(), /Missing .*encoder\.int8\.onnx/);
	for (const p of [bare, heavy, again]) { assert.equal(p.child.exitCode, 1); assert.deepEqual(await p.asked(), []); }
});

test("an installation that ends early takes back what it copied", async (t) => {
	for (const env of [{ REFUSES: "hearing-commit" }, { BREAKS: "joiner.int8.onnx" }] as Record<string, string>[]) {
		const p = await phone(t, whole, env);
		await p.ended;
		assert.notEqual(p.child.exitCode, 0);
		assert.equal((await p.asked()).at(-1), "hearing-begin", JSON.stringify(env));
	}
	for (const signal of ["SIGINT", "SIGTERM"] as const) {
		const p = await phone(t, whole, { SLOW: "encoder.int8.weights" });
		await until(async () => (await p.asked()).includes("write encoder.int8.weights"));
		process.kill(-p.child.pid!, signal);
		await p.ended;
		assert.equal((await p.asked()).at(-1), "hearing-begin", signal);
	}
});
