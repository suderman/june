// Optional local audio.cpp worker. Paths and the reference transcript belong to this host alone.
// Run only for the duration of a request. No audio server, persistent GPU context or voice registry.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";

export function speechWorker(config = `${homedir()}/.local/state/june/speech.json`) {
	let active: { id: string; abort: AbortController } | undefined;
	return {
		enabled: existsSync(config),
		cancel(id?: string) {
			if (!id || id === active?.id) active?.abort.abort();
		},
		async run(id: string, text: unknown): Promise<string> {
			if (active && !active.abort.signal.aborted) throw new Error("Speech busy");
			if (typeof text !== "string" || !text || text.length > 240) throw new Error("Invalid speech request");
			const job = active = { id, abort: new AbortController() };
			try {
				return await synthesize(config, text, job.abort.signal);
			} catch {
				// Runner errors reach the log. Never include paths, arguments, output or private inputs.
				throw new Error("Speech unavailable");
			} finally {
				if (active === job) active = undefined;
			}
		},
	};
}

async function synthesize(config: string, text: string, signal: AbortSignal) {
	const { cli, libraries, model, reference, transcript } = JSON.parse(await readFile(config, "utf8"));
	const ref = (await readFile(transcript, "utf8")).trim();
	if (!ref || ![cli, model, reference].every(p => typeof p === "string" && p.startsWith("/"))) throw new Error();
	const dir = await mkdtemp("/dev/shm/june-voice-");
	try {
		const file = `${dir}/request.yaml`;
		const out = `${dir}/reply.wav`;
		await writeFile(file, `reference-text: ${JSON.stringify(ref)}\ntext: ${JSON.stringify(text)}\n`, { mode: 0o600 });
		signal.throwIfAborted();
		await new Promise<void>((resolve, reject) => {
			const child = spawn(cli, ["--family", "qwen3_tts", "--task", "clon", "--model", model, "--backend", "cuda",
				"--language", "en", "--voice-ref", reference, "--config-file", file, "--out", out], {
				stdio: "ignore", cwd: dir, timeout: 42000, killSignal: "SIGKILL",
				env: libraries ? { ...process.env, LD_LIBRARY_PATH: libraries } : process.env,
			});
			const cancel = () => child.kill("SIGKILL");
			signal.addEventListener("abort", cancel);
			child.on("error", reject);
			child.once("close", code => {
				signal.removeEventListener("abort", cancel);
				if (code === 0) resolve();
				else reject(new Error());
			});
		});
		signal.throwIfAborted();
		if ((await stat(out)).size > 1_440_044) throw new Error();
		const audio = await readFile(out);
		// audio.cpp writes a canonical 24 kHz mono PCM16 WAV. Send just the samples.
		if (audio.length <= 44 || audio.toString("ascii", 36, 40) !== "data" || audio.readUInt32LE(24) !== 24000 ||
			audio.readUInt16LE(22) !== 1 || audio.readUInt16LE(34) !== 16 || audio.readUInt32LE(40) !== audio.length - 44) throw new Error();
		return audio.subarray(44).toString("base64");
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}
