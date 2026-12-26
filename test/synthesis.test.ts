import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { speechWorker } from "../src/synthesis.ts";
import { tempDir, until } from "./helpers.ts";

const filter = process.env.JUNE_TEST_SPEECH_CLEANUP;

/** A worker on a fake audio.cpp that says SAMPLES, with CLEANUP as the body of its filter (or a path to one). */
async function worker(t: { after(fn: () => unknown): void }, samples: number[], cleanup?: string) {
	const { dir, cleanup: remove } = await tempDir();
	t.after(remove);
	const script = async (name: string, body: string) => {
		await writeFile(join(dir, name), `#!${process.execPath}\nconst fs = require("node:fs");\n${body}`, { mode: 0o700 });
		return join(dir, name);
	};
	await writeFile(join(dir, "words"), "Synthetic words.");
	const cli = await script("cli", `
		const pcm = Buffer.from(Int16Array.from(${JSON.stringify(samples)}).buffer), head = Buffer.alloc(44);
		head.write("data", 36); head.writeUInt32LE(24000, 24); head.writeUInt16LE(1, 22); head.writeUInt16LE(16, 34); head.writeUInt32LE(pcm.length, 40);
		fs.writeFileSync(process.argv[process.argv.indexOf("--out") + 1], Buffer.concat([head, pcm]));`);
	const path = cleanup?.startsWith("/") ? cleanup : cleanup && await script("filter", cleanup.replaceAll("DIR", dir));
	await writeFile(join(dir, "speech.json"), JSON.stringify({ cli, model: "/none", reference: "/none", transcript: join(dir, "words"), cleanup: path }));
	return { dir, ...speechWorker(join(dir, "speech.json")) };
}
const pcm = (text: string) => [...new Int16Array(new Uint8Array(Buffer.from(text, "base64")).buffer)];

test("a reply goes through the configured cleanup, or straight out without one", async t => {
	assert.deepEqual(pcm(await (await worker(t, [1, 2, 3])).run("a", "Hi")), [1, 2, 3]);
	const w = await worker(t, [1, 2, 3], `
		fs.writeFileSync("DIR/cwd", process.cwd());
		const bytes = fs.readFileSync(0); for (let i = 0; i < bytes.length; i += 2) bytes.writeInt16LE(-bytes.readInt16LE(i), i);
		process.stdout.write(bytes);`);
	assert.deepEqual(pcm(await w.run("a", "Hi")), [-1, -2, -3]);
	const scratch = readFileSync(join(w.dir, "cwd"), "utf8");
	assert.match(scratch, /^\/dev\/shm\/june-voice-/);
	assert.equal(existsSync(scratch), false);
});

test("a cleanup that fails, cuts the reply short or is missing leaves just the text, and says nothing private", async t => {
	for (const cleanup of ["process.stdout.write(fs.readFileSync(0)); process.exitCode = 1", "process.stdout.write(fs.readFileSync(0).subarray(2))", "/none/filter"]) {
		const w = await worker(t, [1, 2, 3], cleanup);
		await assert.rejects(w.run("a", "Hi"), { message: "Speech unavailable" });
	}
});

test("cancelling during cleanup kills it and frees the worker", async t => {
	const w = await worker(t, [1, 2, 3], `
		if (fs.existsSync("DIR/pid")) process.stdout.write(fs.readFileSync(0));
		else { fs.writeFileSync("DIR/pid.new", String(process.pid)); fs.renameSync("DIR/pid.new", "DIR/pid"); setTimeout(() => {}, 60000); }`);
	const job = assert.rejects(w.run("a", "Hi"), { message: "Speech unavailable" });
	await until(() => existsSync(join(w.dir, "pid")));
	const pid = Number(readFileSync(join(w.dir, "pid"), "utf8"));
	w.cancel("other");
	process.kill(pid, 0);
	w.cancel("a");
	await job;
	assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
	assert.deepEqual(pcm(await w.run("b", "Hi")), [1, 2, 3]);
});

// A 200 Hz tone from 0.5 to 1 s over quiet hiss, the same each run.
const noisy = Int16Array.from({ length: 36111 }, (_, i) => {
	const hiss = ((Math.imul(i + 1, 2654435761) >>> 16) / 65536 - 0.5) * 80;
	return Math.round(hiss + (i >= 12000 && i < 24000 ? 8000 * Math.sin(2 * Math.PI * 200 * i / 24000) : 0));
});
const level = (a: Int16Array | number[], from: number, to: number) => Math.sqrt([...a.slice(from, to)].reduce((sum, x) => sum + x * x, 0) / (to - from));

test("the real filter quiets the pauses, keeps the length and timing, and ignores how the bytes arrive", { skip: !filter }, async t => {
	const bytes = Buffer.from(noisy.buffer);
	const clean = pcm(await (await worker(t, [...noisy], filter!)).run("a", "Hi"));
	assert.equal(clean.length, noisy.length);
	assert.ok(level(clean, 30000, 36111) < level(noisy, 30000, 36111) / 3);
	assert.ok(Math.abs(clean.findIndex(x => Math.abs(x) > 1500) - noisy.findIndex(x => Math.abs(x) > 1500)) < 240);
	const child = spawn(filter!, { stdio: ["pipe", "pipe", "ignore"] });
	const out: Buffer[] = [];
	child.stdout.on("data", chunk => out.push(chunk));
	const closed = new Promise(resolve => child.once("close", resolve));
	for (let i = 0, n = 1; i < bytes.length; i += n, n = n * 7 % 4999 + 1) {
		if (!child.stdin.write(bytes.subarray(i, i + n))) await new Promise(resolve => child.stdin.once("drain", resolve));
	}
	child.stdin.end();
	assert.equal(await closed, 0);
	assert.deepEqual([...new Int16Array(new Uint8Array(Buffer.concat(out)).buffer)], clean);
	for (const n of [0, 1, 239, 240, 241, 512, 513, 720]) assert.equal(spawnSync(filter!, { input: bytes.subarray(0, 2 * n) }).stdout.length, 2 * n);
});
