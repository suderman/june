// June's voice: one short recording and the words said in it, chosen in the desktop's settings and copied to each device
// that speaks as her. The daemon keeps the chosen one and the one before it; a runner (src/runner-link.ts) and the
// phone keep a copy of the chosen one. Everything is owner-only, and nothing here is ever logged but a device's name.
//
// On every host the recording is ID.wav in ~/.local/state/june/voice, and given.json names the one in use. A host
// without given.json speaks with the recording its own speech.json or pocket.json names. The other voices, the user's and
// the clankers' (src/cast.ts), are copied to held/ID.wav beside it on the devices that make them.
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { CastKeeper } from "./cast.ts";
import type { Reply, Request } from "./protocol.ts";
import type { RunnerHub } from "./runners.ts";
import type { Logger } from "./runtime.ts";

const RATE = 24000;
/** Seconds a recording may last: less says too little about a voice, more takes memory a phone does not have. */
export const SHORTEST = 2, LONGEST = 15;
/** What a recording is tried out with. */
const SAMPLE = "Hi, it's June. This is how I sound with this recording. Does it suit me?";

export type Recording = { name: string; words: string; pcm: Buffer };
/** A recording as given.json keeps it, beside its ID.wav. */
export type Given = { id: string; name: string; words: string; at: number; seconds: number };
type Kept = Given & { previous?: Given; devices?: Record<string, string> };

/**
 * A recording off the wire: 24 kHz mono 16-bit samples in base64, and its words. Refusals are for the user to read. Only
 * kit's voice needs the words, so one that Pocket alone will use goes WITHOUT them.
 */
export function recording(value: { name?: unknown; words?: unknown; pcm?: unknown }, without = false): Recording {
	const words = !without && typeof value.words === "string" ? value.words.replace(/\s+/g, " ").trim() : "";
	if (!words && !without) throw new Error("Type the words said in the recording");
	if (words.length > 600) throw new Error("Those are too many words for a short recording");
	const pcm = Buffer.from(typeof value.pcm === "string" && value.pcm.length <= LONGEST * RATE * 3 ? value.pcm : "", "base64");
	const seconds = pcm.length / 2 / RATE;
	if (pcm.length % 2 || seconds < SHORTEST || seconds > LONGEST) throw new Error(`The recording must last ${SHORTEST} to ${LONGEST} seconds`);
	const name = typeof value.name === "string" ? value.name.replace(/\p{C}/gu, "").trim().slice(0, 80) : "";
	return { name: name || "recording", words, pcm };
}

export function wav(pcm: Buffer): Buffer {
	const head = Buffer.alloc(44);
	head.write("RIFF", 0);
	head.writeUInt32LE(36 + pcm.length, 4);
	head.write("WAVEfmt ", 8);
	head.writeUInt32LE(16, 16);
	head.writeUInt16LE(1, 20);
	head.writeUInt16LE(1, 22);
	head.writeUInt32LE(RATE, 24);
	head.writeUInt32LE(RATE * 2, 28);
	head.writeUInt16LE(2, 32);
	head.writeUInt16LE(16, 34);
	head.write("data", 36);
	head.writeUInt32LE(pcm.length, 40);
	return Buffer.concat([head, pcm]);
}

export const identify = ({ words, pcm }: Pick<Recording, "words" | "pcm">) => createHash("sha256").update(words).update("\0").update(pcm).digest("hex");

export const voiceDir = () => join(homedir(), ".local/state/june/voice");

function kept(dir: string): Kept | undefined {
	try {
		const value = JSON.parse(readFileSync(join(dir, "given.json"), "utf8"));
		return /^[0-9a-f]{64}$/.test(value?.id) && typeof value.words === "string" ? value : undefined;
	} catch {
		return undefined;
	}
}

/** The voice given to this host and its file, if there is one. */
export function given(dir = voiceDir()): (Given & { reference: string }) | undefined {
	const value = kept(dir);
	return value && { ...value, reference: join(dir, `${value.id}.wav`) };
}

export function write(file: string, data: string | Buffer) {
	const next = `${file}.${randomUUID()}`;
	writeFileSync(next, data, { mode: 0o600 });
	renameSync(next, file);
}

/** Point given.json at VALUE and drop the recordings it no longer names. Only files named as recordings are touched. */
function point(dir: string, value: Kept) {
	write(join(dir, "given.json"), JSON.stringify(value));
	for (const file of readdirSync(dir))
		if (/^[0-9a-f]{64}\.wav(\.|$)/.test(file) && file !== `${value.id}.wav` && file !== `${value.previous?.id}.wav`) rmSync(join(dir, file), { force: true });
}

/** Keep RECORDING as this host's voice; the file is whole before anything points at it. */
export function give(dir: string, { name, words, pcm }: Recording, at = Date.now(), more: Pick<Kept, "previous" | "devices"> = {}): Given {
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	chmodSync(dir, 0o700);
	const id = identify({ words, pcm });
	const voice: Given = { id, name, words, at, seconds: Math.round(pcm.length / 2 / RATE * 10) / 10 };
	write(join(dir, `${id}.wav`), wav(pcm));
	point(dir, { ...voice, ...more });
	return voice;
}

/** Where DIR, a voice directory, holds recording ID. */
export const heldFile = (dir: string, id: string) => /^[0-9a-f]{64}$/.test(id) ? join(dir, "held", `${id}.wav`) : undefined;

/** Hold the recordings IDS in DIR and no others. Returns those still missing. */
export function hold(dir: string, ids: readonly string[]): string[] {
	const held = join(dir, "held");
	mkdirSync(held, { recursive: true, mode: 0o700 });
	for (const file of readdirSync(held)) if (/^[0-9a-f]{64}\.wav(\.|$)/.test(file) && !ids.some((id) => file === `${id}.wav`)) rmSync(join(held, file), { force: true });
	return ids.filter((id) => { const file = heldFile(dir, id); return file && !existsSync(file); });
}

/** Keep PCM as recording ID, which names its content. */
export function keep(dir: string, id: string, pcm: Buffer) {
	if (identify({ words: "", pcm }) !== id) throw new Error("not that recording");
	write(heldFile(dir, id)!, wav(pcm));
}

type Ask = Extract<Request, { op: "voice" }>;
type Answer = Extract<Reply, { type: "voice" }>;

/** The daemon's side: the chosen voice, who has it, and the clients that asked to hear of changes. */
export function voiceKeeper({ dir, runners, log, cast }: { dir: string; runners?: () => RunnerHub | undefined; log: Logger; cast?: CastKeeper }) {
	const listeners = new Set<(answer: Answer) => void>();
	/** Hosts being sent the voice, and what a newer connection of theirs said it holds. */
	const sending = new Map<string, string | undefined>();

	const show = (voice?: Given) => voice && { id: voice.id, name: voice.name, at: voice.at, seconds: voice.seconds };
	const state = (): Answer => {
		const now = kept(dir);
		return {
			type: "voice",
			...(now ? { current: show(now)! } : {}),
			...(now?.previous ? { previous: show(now.previous)! } : {}),
			...(cast ? { cast: cast.list() } : {}),
			devices: Object.entries(now?.devices ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([name, id]) => ({ name, has: id === now!.id })),
		};
	};
	const changed = () => { for (const listener of listeners) listener(state()); };
	const samples = (id: string) => readFileSync(join(dir, `${id}.wav`)).subarray(44);

	/** DEVICE speaks for itself and holds ID ("" for a voice set up there by hand). */
	function holds(device: string, id: string) {
		const now = kept(dir);
		if (!now || now.devices?.[device] === id) return;
		point(dir, { ...now, devices: { ...now.devices, [device]: id } });
		changed();
	}
	/** Give HOST's runner the chosen voice unless it has it. One it cannot take now is offered again when it reconnects. */
	async function send(host: string, has: string) {
		if (sending.has(host)) return;
		sending.set(host, undefined);
		try {
			holds(host, has);
			for (let now = kept(dir); now && now.id !== has; now = kept(dir)) {
				await runners!()!.command(host, "voice", { action: "set", name: now.name, words: now.words, at: now.at, pcm: samples(now.id).toString("base64") });
				holds(host, has = now.id);
			}
		} catch {
			// Unnamed: a runner's words could carry a path.
			log.warn("voice_not_sent", { host });
		} finally {
			const newer = sending.get(host);
			sending.delete(host);
			if (newer !== undefined) void send(host, newer);
		}
	}
	function spread() {
		changed();
		for (const { host, capabilities } of runners?.()?.status() ?? []) if (capabilities.includes("voice")) void send(host, kept(dir)?.devices?.[host] ?? "");
	}

	return {
		/** A runner that can take a voice connected, holding ID. */
		connected(host: string, id: string) {
			if (sending.has(host)) sending.set(host, id);
			else void send(host, id);
		},
		/** Clankers or their cards changed: their voices may have too. */
		recast() { cast?.spread(); changed(); },
		session(reply: (answer: Answer) => void, device?: string) {
			return {
				async handle(ask: Ask): Promise<void> {
					const now = kept(dir);
					const { requestId } = ask;
					switch (ask.action) {
						case "get":
							listeners.add(reply);
							if (device !== undefined && typeof ask.have === "string") holds(device, /^[0-9a-f]{64}$/.test(ask.have) ? ask.have : "");
							return reply({ ...state(), requestId });
						case "recording":
							if (ask.id !== undefined) return reply({ ...state(), requestId, id: ask.id, pcm: cast?.samples(ask.id).toString("base64") });
							if (!now) throw new Error("No voice has been chosen");
							return reply({ ...state(), requestId, pcm: samples(now.id).toString("base64") });
						case "try": {
							const { words, pcm } = recording(ask);
							const hub = runners?.();
							if (!hub?.connected("kit")?.capabilities.includes("voice")) throw new Error("kit makes the sample, and it is not connected or runs an older June");
							const sample = await hub.command("kit", "voice", { action: "try", text: SAMPLE, words, pcm: pcm.toString("base64") }).catch(() => {
								throw new Error("kit could not make a sample; it may be busy speaking");
							});
							if (typeof sample !== "string") throw new Error("kit could not make a sample");
							return reply({ ...state(), requestId, sample });
						}
						case "use": {
							const next = recording(ask);
							const { previous, devices, ...current } = now ?? ({} as Partial<Kept>);
							// The one replaced stays, for going back. Choosing the same one again keeps the one before it.
							const same = now !== undefined && now.id === identify(next);
							const before = same ? previous : now && (current as Given);
							give(dir, next, Date.now(), { ...(devices ? { devices } : {}), ...(before ? { previous: before } : {}) });
							break;
						}
						case "back": {
							if (!now?.previous) throw new Error("There is no earlier voice to go back to");
							const { previous, devices, ...current } = now;
							point(dir, { ...previous, devices, previous: current });
							break;
						}
						case "give":
						case "take":
							if (!cast) throw new Error("Unknown voice request");
							if (ask.action === "give") cast.give(ask.who, ask);
							else cast.take(ask.who);
							log.info("voice_cast", { device: device ?? "socket", action: ask.action });
							changed();
							return reply({ ...state(), requestId });
						default:
							throw new Error("Unknown voice request");
					}
					log.info("voice_chosen", { device: device ?? "socket", action: ask.action });
					spread();
					reply({ ...state(), requestId });
				},
				close: () => void listeners.delete(reply),
			};
		},
	};
}
