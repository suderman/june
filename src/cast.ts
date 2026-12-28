// The voices beside June's: the user's, and the clankers'. A clanker speaks with its own recording if it has one, else its
// harness's, else the default clanker's, as its art falls back (clankerVoices in desktop/clankers.mjs). They are all made
// by Pocket on the device that plays them, so each needs only a short recording, and every device holds a copy.
//
// A clanker's own is kept in its folder, clankers/SLUG/voice, so it stays through a rename, goes with the clanker when it
// is destroyed, and is out of reach of a client that saves the card without knowing of voices. The rest are in cast/ in
// the daemon's voice directory. Each is a folder as src/voice.ts keeps June's.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { clankerVoices } from "../desktop/clankers.mjs";
import { HARNESSES } from "../shared/harnesses.mjs";
import { isClientSource } from "../shared/sources.ts";
import { clankersDir, readClankers } from "./clankers.ts";
import type { ChosenVoice } from "./protocol.ts";
import type { RunnerHub } from "./runners.ts";
import type { Logger } from "./runtime.ts";
import type { ViewItem } from "./transcript.ts";
import { give, given, hold, keep, recording } from "./voice.ts";

export type CastKeeper = ReturnType<typeof castKeeper>;

/** DIR is the daemon's voice directory, DATADIR June's own. */
export function castKeeper({ dir, dataDir, runners, log }: { dir: string; dataDir: string; runners?: () => RunnerHub | undefined; log: Logger }) {
	/** Everyone who can have a voice, and the folder it is kept in. */
	function places(): Map<string, string> {
		return new Map([
			["user", join(dir, "cast", "user")],
			["clanker", join(dir, "cast", "clanker")],
			...Object.keys(HARNESSES).map((name): [string, string] => [`harness:${name}`, join(dir, "cast", `harness-${name}`)]),
			...readClankers(dataDir).map(({ slug }): [string, string] => [`clanker:${slug}`, join(clankersDir(dataDir), slug, "voice")]),
		]);
	}
	function place(who: unknown): string {
		const folder = places().get(String(who));
		if (!folder) throw new Error(String(who).startsWith("clanker:") ? `There is no clanker called ${String(who).slice(8)}` : "There is nobody by that name to give a voice");
		return folder;
	}
	/** Those with a recording, which a folder still being synced may not have yet. */
	const recorded = () => [...places()].flatMap(([who, folder]) => {
		const voice = given(folder);
		return voice && existsSync(voice.reference) ? [{ who, voice }] : [];
	});
	const list = (): Record<string, ChosenVoice> => Object.fromEntries(recorded().map(({ who, voice: { id, name, at, seconds } }) => [who, { id, name, at, seconds }]));
	function samples(id: string): Buffer {
		const found = recorded().find(({ voice }) => voice.id === id);
		if (!found) throw new Error("That recording is no longer in use");
		return readFileSync(found.voice.reference).subarray(44);
	}

	/** Hosts being sent the voices, and whether they changed meanwhile. */
	const sending = new Map<string, boolean>();
	/** Give HOST's runner every recording in use and have it drop the rest. One that is away is brought up to date when it reconnects. */
	async function send(host: string) {
		if (sending.has(host)) return void sending.set(host, true);
		try {
			do {
				sending.set(host, false);
				const ids = [...new Set(Object.values(list()).map(({ id }) => id))];
				const missing = await runners!()!.command(host, "cast", { ids });
				// Only what was offered, whatever the runner says it misses.
				for (const id of ids) if (Array.isArray(missing) && missing.includes(id) && !sending.get(host)) await runners!()!.command(host, "cast", { id, pcm: samples(id).toString("base64") });
			} while (sending.get(host));
		} catch {
			// Unnamed: a runner's words could carry a path.
			log.warn("voices_not_sent", { host });
		} finally {
			const again = sending.get(host);
			sending.delete(host);
			// It reconnected while a command to its old connection failed.
			if (again && runners?.()?.connected(host)) void send(host);
		}
	}
	function spread() {
		// This host too, whose own desktop may speak.
		try { for (const id of hold(dir, Object.values(list()).map((voice) => voice.id))) keep(dir, id, samples(id)); }
		catch { log.warn("voices_not_held"); }
		for (const { host, capabilities } of runners?.()?.status() ?? []) if (capabilities.includes("cast")) void send(host);
	}

	return {
		list,
		samples,
		spread,
		/** A runner that can hold voices connected. */
		connected: (host: string) => void send(host),
		give(who: unknown, value: { name?: string; pcm?: string }) {
			give(place(who), recording(value, true));
			spread();
		},
		take(who: unknown) {
			rmSync(place(who), { recursive: true, force: true });
			spread();
		},
		/** The recordings ITEM may be spoken with, first choice first; undefined when it is not theirs to say. */
		voices(item: ViewItem): string[] | undefined {
			if (item.kind === "worker") return clankerVoices(list(), item.clanker ?? "", item.harness).map(({ voice }) => voice.id);
			if (item.kind === "user" && !item.private && isClientSource(item.source)) return [list().user?.id].filter((id) => id !== undefined);
			return undefined;
		},
	};
}
