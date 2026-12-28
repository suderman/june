// Optional local audio.cpp worker. Paths and the reference transcript belong to this host alone.
// Run only for the duration of a request. No audio server, persistent GPU context or voice registry.
import { spawn, type SpawnOptions } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { given, type Recording, wav } from "./voice.ts";

export function speechWorker(config = `${homedir()}/.local/state/june/speech.json`) {
	let active: { id: string; abort: AbortController } | undefined;
	return {
		enabled: existsSync(config),
		busy: () => !!active && !active.abort.signal.aborted,
		cancel(id?: string) {
			if (!id || id === active?.id) active?.abort.abort();
		},
		/** TRIAL speaks this once with another voice than June's. */
		async run(id: string, text: unknown, trial?: Recording): Promise<string> {
			if (active && !active.abort.signal.aborted) throw new Error("Speech busy");
			if (typeof text !== "string" || !text || text.length > 240) throw new Error("Invalid speech request");
			const job = active = { id, abort: new AbortController() };
			try {
				return await synthesize(config, text, job.abort.signal, trial);
			} catch {
				// Runner errors reach the log. Never include paths, arguments, output or private inputs.
				throw new Error("Speech unavailable");
			} finally {
				if (active === job) active = undefined;
			}
		},
	};
}

async function synthesize(config: string, text: string, signal: AbortSignal, trial?: Recording) {
	const { cli, libraries, model, cleanup, ...own } = JSON.parse(await readFile(config, "utf8"));
	// The voice chosen in June's settings (src/voice.ts) comes before the one this host was set up with.
	const chosen = given(join(dirname(config), "voice"));
	const reference = chosen?.reference ?? own.reference;
	const ref = trial?.words ?? chosen?.words ?? (await readFile(own.transcript, "utf8")).trim();
	if (!ref || ![cli, model, reference, cleanup ?? "/"].every(p => typeof p === "string" && p.startsWith("/"))) throw new Error();
	const dir = await mkdtemp("/dev/shm/june-voice-");
	try {
		const file = `${dir}/request.yaml`;
		const out = `${dir}/reply.wav`;
		const heard = trial ? `${dir}/voice.wav` : reference;
		if (trial) await writeFile(heard, wav(trial.pcm), { mode: 0o600 });
		await writeFile(file, `reference-text: ${JSON.stringify(ref)}\ntext: ${JSON.stringify(text)}\n`, { mode: 0o600 });
		await run(cli, ["--family", "qwen3_tts", "--task", "clon", "--model", model, "--backend", "cuda",
			"--language", "en", "--voice-ref", heard, "--config-file", file, "--out", out], signal, {
			stdio: "ignore", cwd: dir, timeout: 42000,
			env: libraries ? { ...process.env, LD_LIBRARY_PATH: libraries } : process.env,
		});
		if ((await stat(out)).size > 1_440_044) throw new Error();
		const audio = await readFile(out);
		// audio.cpp writes a canonical 24 kHz mono PCM16 WAV. Send just the samples.
		if (audio.length <= 44 || audio.toString("ascii", 36, 40) !== "data" || audio.readUInt32LE(24) !== 24000 ||
			audio.readUInt16LE(22) !== 1 || audio.readUInt16LE(34) !== 16 || audio.readUInt32LE(40) !== audio.length - 44) throw new Error();
		const pcm = audio.subarray(44);
		if (!cleanup) return pcm.toString("base64");
		// The runner's caller waits 48 seconds, so both limits together stay under that.
		const clean = await run(cleanup, [], signal, { stdio: ["pipe", "pipe", "ignore"], cwd: dir, timeout: 4000 }, pcm);
		if (clean.length !== pcm.length) throw new Error();
		return clean.toString("base64");
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

// Resolves with what the command printed, once it has exited cleanly. A cancelled one is killed.
async function run(command: string, args: string[], signal: AbortSignal, options: SpawnOptions, input?: Buffer) {
	signal.throwIfAborted();
	const chunks: Buffer[] = [];
	await new Promise<void>((resolve, reject) => {
		const child = spawn(command, args, { ...options, killSignal: "SIGKILL" });
		const cancel = () => child.kill("SIGKILL");
		signal.addEventListener("abort", cancel);
		child.on("error", reject);
		child.stdout?.on("data", chunk => chunks.push(chunk));
		child.stdin?.on("error", () => {});
		child.stdin?.end(input);
		child.once("close", code => {
			signal.removeEventListener("abort", cancel);
			if (code === 0) resolve();
			else reject(new Error());
		});
	});
	signal.throwIfAborted();
	return Buffer.concat(chunks);
}
