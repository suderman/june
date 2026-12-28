import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { given, heldFile, write } from "./voice.ts";

/** A piece of audio, or undefined once the whole text has been made. */
type Hear = (pcm: Buffer | undefined) => void;
/** The id a worker that speaks as others than June opens with. */
const CASTS = 0xffffffff;
/** Someone other than June: a recording this computer holds (src/voice.ts), or one being tried, as base64 samples. */
export type As = { voice: string } | { pcm: string };

// This computer's own voice: runs src/pocket.py, which keeps the model and the voice's conditioning in its memory.
// Only the newest request is ever heard. Errors stay unnamed, since they could carry private paths.
export function pocketVoice(config = join(homedir(), ".local/state/june/pocket.json"), { stallMs = 10000, restMs = 600000, doubtMs = 3000 } = {}) {
	const voices = join(dirname(config), "voice");
	let worker: ChildProcess | undefined;
	/** The voice it was started with. */
	let loaded: string | undefined;
	let job: { hear: Hear; failed: () => void } | undefined;
	let id = 0;
	let stall: NodeJS.Timeout | undefined, resting: NodeJS.Timeout | undefined, doubt: NodeJS.Timeout | undefined;
	/** Whether this worker speaks as others than June. It says so as it starts; one built before that never does. */
	let casts: boolean | undefined;
	function close() {
		clearTimeout(resting);
		clearTimeout(stall);
		clearTimeout(doubt);
		job = undefined;
		worker?.kill("SIGKILL");
		worker = undefined;
	}
	function fail() {
		const failed = job?.failed;
		close();
		failed?.();
	}
	function watch() {
		clearTimeout(stall);
		stall = setTimeout(fail, stallMs);
	}
	function start() {
		clearTimeout(resting);
		// The voice chosen in June's settings (src/voice.ts), if this computer was given one, before its own setting's.
		const chosen = given(voices);
		if (worker && loaded === chosen?.id) return;
		worker?.kill("SIGKILL");
		loaded = chosen?.id;
		casts = undefined;
		const own = JSON.parse(readFileSync(config, "utf8")), used = chosen ? join(voices, "pocket.json") : config;
		if (chosen) write(used, JSON.stringify({ ...own, reference: chosen.reference }));
		const child = worker = spawn(own.worker, [used], { stdio: ["pipe", "pipe", "ignore"] });
		let data: Buffer = Buffer.alloc(0);
		child.on("error", () => {});
		child.stdin!.on("error", () => {});
		child.on("close", () => { if (worker === child) fail(); });
		child.stdout!.on("data", (chunk: Buffer) => {
			data = Buffer.concat([data, chunk]);
			while (worker === child && data.length >= 8) {
				const from = data.readUInt32LE(0), length = data.readInt32LE(4);
				if (data.length < 8 + length) return;
				const pcm = data.subarray(8, 8 + Math.max(0, length));
				data = data.subarray(8 + pcm.length);
				if (from === CASTS) { casts = true; clearTimeout(doubt); continue; }
				if (!job || from !== id) continue;
				const { hear, failed } = job;
				if (length > 0) watch();
				else { clearTimeout(stall); job = undefined; }
				if (length < 0) failed();
				else hear(length ? pcm : undefined);
			}
		});
	}
	function cancel() {
		if (!job) return;
		clearTimeout(stall);
		clearTimeout(doubt);
		job = undefined;
		worker?.stdin!.write(JSON.stringify({ id: ++id }) + "\n");
	}
	return {
		configured: () => existsSync(config),
		/** Load the model before it is needed. */
		warm() { try { start(); } catch { /* The next Play reports it. */ } },
		/** Nobody is listening: let the memory go after a while. */
		rest() {
			clearTimeout(resting);
			if (worker) resting = setTimeout(close, restMs);
		},
		/** The first of these recordings that is here. */
		holds: (ids: readonly string[]): As | undefined => ids.map((id) => heldFile(voices, id)).filter((file) => file && existsSync(file)).map((file) => ({ voice: file! }))[0],
		/** Say TEXT as June, or AS someone else. */
		speak(text: string, hear: Hear, failed: () => void, as?: As) {
			cancel();
			job = { hear, failed };
			try { start(); } catch { return fail(); }
			// Without ending it: June's own words need it next.
			const cannot = () => { casts = false; clearTimeout(stall); job = undefined; failed(); };
			if (as && casts === false) return cannot();
			if (as && !casts) doubt = setTimeout(cannot, doubtMs);
			watch();
			worker!.stdin!.write(JSON.stringify({ id: ++id, ...(as ? { as: { text, ...as } } : { text }) }) + "\n");
		},
		cancel,
		close,
	};
}
