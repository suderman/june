import { spawn, execFile, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Writable } from "node:stream";
import { promisify } from "node:util";
import { mouthTrack } from "./mouth.ts";
import { type As, pocketVoice } from "./pocket.ts";
import type { Reply, Request } from "./protocol.ts";

type Sink = { name: string; description: string; active_port?: string; properties: Record<string, string> };
type Route = { serial: string; label: string; key: string };
type Command = Extract<Request, { op: "speech" }>;
const run = promisify(execFile);
/** Bytes in a second of the voice's sound. */
const SECOND = 48000;
/** One piece of it. A longer one opens a sentence, with its rest in front (src/pocket.py). */
const PIECE = 3840, REST = 7200;
/** How long after a player is started its sound is heard, in ms. Measured on a private PipeWire: 28 to 35. */
const STARTS = 30;
/** The players stay on the output they were started on, and never go over to another by themselves. */
const PINNED = "node.dont-reconnect = true node.dont-fallback = true node.dont-move = true";
/** Words being made or made, to be played when their turn comes. */
type Made = { key: string; pieces: Buffer[]; done: boolean; failed: boolean; changed: () => void };
/**
 * What the living comic is told of a line it asked for (desktop/StageSpeech.qml). The daemon hands a line over in parts,
 * numbered from 0. `words`: a part's text, spelled as on screen. `track`: more of its mouth levels, twelve to a second,
 * and the seconds at which its sentences begin, with its whole length once it is made and whether the line ends there. `clock`: where in the part the
 * sound is now, a little before its start at first, whether it moves, and when that was so. `over`: the line has been said, or cannot be (`unsaid`). `lines`: those of the
 * lines asked for with ASK that will be said. `dropped`: what was asked for with that is cut off, or its voice `failed`.
 */
export type Sound =
	| { words: { item: string; part: number; text: string } }
	| { track: { item: string; part: number; mouth: string; starts: number[]; seconds?: number; last?: boolean } }
	| { clock: { item: string; part: number; at: number; on: boolean; when: number } }
	| { over: { item: string; unsaid?: boolean } }
	| { lines: string[]; ask: number }
	| { dropped: number; failed?: boolean };
const environment = () => ({ ...process.env, LC_ALL: "C" });

// PipeWire's device.serial can be just the USB vendor and product. Only a fixed
// controller or a device with its own hardware serial can carry a saved preference.
function usbHardware(p: Record<string, string>, read: (path: string) => string) {
	const path = p["sysfs.path"];
	if (!path?.startsWith("/devices/") || path.includes("..")) return;
	const parent = path.match(/^(.+\/\d+-[\d.]+)\/\d+-[\d.]+:\d+\.\d+\//)?.[1];
	if (!parent) return;
	try {
		const root = "/sys" + parent;
		if (read(root + "/removable").trim() === "fixed" && p["device.bus_path"]) return "fixed/" + p["device.bus_path"];
		const serial = read(root + "/serial").trim();
		if (serial.length < 4 || /^(.)\1+$|^(?:unknown|generic|none|default|1234567890?)$/i.test(serial)) return;
		const advertised = p["device.serial"];
		if (advertised === serial || advertised?.endsWith("_" + serial)) return advertised;
	} catch { /* Missing, inaccessible or already disconnected. */ }
}

export function output(sinks: Sink[], name: string, device: string, read = (path: string) => readFileSync(path, "utf8")): Route | undefined {
	const matches = sinks.filter(s => s.name === name);
	if (matches.length !== 1) return;
	const sink = matches[0]!;
	const serial = sink.properties["object.serial"];
	if (!serial || !/^[1-9]\d*$/.test(serial)) return;
	function identity(s: Sink) {
		const p = s.properties;
		const bt = p["api.bluez5.address"] || (p["device.api"] === "bluez5" && (p["device.address"] || p["device.string"]));
		if (bt) {
			if (!/^([a-f\d]{2}:){5}[a-f\d]{2}$/i.test(bt) || /^(?:02:00:00:00:00:00|([a-f\d]{2})(?::\1){5})$/i.test(bt)) return;
			return "bt/" + bt.toLowerCase();
		}
		if (p["device.api"] !== "alsa" || !s.active_port || s.active_port === "n/a") return;
		const hardware = p["device.bus"] === "usb" ? usbHardware(p, read)
			: p["device.bus"] === "pci" ? p["device.serial"] || p["device.bus_path"] : undefined;
		if (hardware) return JSON.stringify([hardware, p["device.profile.name"], s.active_port]);
	}
	const id = identity(sink);
	const key = device && id && sinks.filter(s => identity(s) === id).length === 1
		? createHash("sha256").update(device + "/" + id).digest("hex") : "";
	const label = (sink.description || "Output") + (sink.active_port && sink.active_port !== "n/a" ? " · " + sink.active_port : "");
	return { serial, key, label: label.replace(/[\x00-\x1f\x7f-\x9f]/g, "").slice(0, 100) };
}

async function inspect(device: string) {
	const pactl = (...args: string[]) => run("pactl", args, { env: environment(), timeout: 1500, maxBuffer: 4194304 });
	try {
		const [name, sinks] = await Promise.all([pactl("get-default-sink"), pactl("-f", "json", "list", "sinks")]);
		return output(JSON.parse(sinks.stdout), name.stdout.trim(), device);
	} catch { return undefined; }
}

// Both local clients use the same route guard. Only the private preference filename contains a digest.
// Revoke the generation before changing output, including when no player has started yet.
export function listener(kind: "desktop" | "terminal", send: (req: Command) => void, changed: (state: {
	version: string; mode: string; state: string; pauseTicket: string; playing: string; output: string; canSave: boolean; ready: boolean;
	engine: "kit" | "pocket"; local: boolean;
}) => void, machine?: string, pocket: ReturnType<typeof pocketVoice> | undefined = kind === "desktop" ? pocketVoice() : undefined, tell: (sound: Sound) => void = () => {}) {
	// Which voice this computer's desktop uses. Kit's until the user picks the local one.
	const choice = join(homedir(), ".local/state/june/speech-engine");
	let engine: "kit" | "pocket" = "kit";
	const dir = join(homedir(), ".local/state/june/automatic");
	let device = "";
	try { device = machine ?? readFileSync("/etc/machine-id", "utf8").trim(); } catch { /* Manual only */ }
	if (device) device += "/" + kind;
	let route: Route | undefined;
	let generation = "", playing = "", state = "idle";
	let mode: "auto" | "all" | "manual" = "manual";
	let version = "";
	// The living comic is in sight (`near`), and what arrives is its to ask for (`own`). Its lines are always this computer's
	// own voice. Each waits to be let go (`turn`), since whoever says it first comes to it.
	let near = false, own = false, words = false, staged = false;
	let turn = "";
	// The last request of the living comic, and the one being carried out.
	let asks = 0, carried = 0;
	let freed: (() => void) | undefined;
	let line = { item: "", part: -1 };
	let ahead: Made | undefined;
	let clock: { move(seconds: number): void; hold(on: boolean): void; seek(at: number): void; stop(): void } | undefined;
	/** The sound of the part in hand goes on AT seconds into it, or is over with -1, or without AT is silent until then. */
	let jump: ((at?: number) => void) | undefined;
	let pauseTicket = "";
	let timeout: NodeJS.Timeout | undefined;
	function arm(paused = false) {
		clearTimeout(timeout);
		timeout = setTimeout(() => {
			choose("quiet");
			if (!paused) { state = "unavailable"; report(); }
		}, paused ? 300_000 : 33_000);
	}
	let player: ChildProcess | undefined;
	// Workshop Radio is one stream in the volume control for as long as it is on (`airs`), where its lines and jingles would
	// each be one of their own, too short to turn down. They play into BUS, which plays on the output they were checked for.
	let airs = false, jingle = 0;
	let bus: { serial: string; name: string; child: ChildProcess; ready: Promise<boolean> } | undefined;
	let stinger: ChildProcess | undefined;
	/** The radio's stream on the output in use, made if need be. Undefined with the radio off, or without an output. */
	function onAir() {
		if (bus && (!airs || bus.serial !== route?.serial)) { bus.child.kill(); bus = undefined; }
		if (!airs || !route || bus) return bus;
		const name = "june-radio-" + randomUUID().slice(0, 8), serial = route.serial;
		// "Internal" keeps it from being offered as an output.
		const child = spawn("pw-loopback", ["-c", "1", "-m", "[ MONO ]",
			"--capture-props", `{ media.class = Audio/Sink/Internal node.name = ${name} }`,
			"--playback-props", `{ node.name = ${name}-out application.name = June application.id = june media.name = "Workshop Radio" target.object = ${serial} ${PINNED} }`],
			{ stdio: "ignore" });
		let gone = false;
		const lost = () => { gone = true; if (bus?.child === child) bus = undefined; };
		child.on("error", lost).on("close", lost);
		const ready = (async () => {
			for (let tries = 0; tries < 40 && !gone; tries++) {
				try { if ((await run("pw-link", ["-i"], { env: environment(), timeout: 1500 })).stdout.includes(name + ":")) return !gone; } catch { /* Not up yet, or no such program */ }
				await new Promise(free => setTimeout(free, 50));
			}
			return false;
		})();
		return bus = { serial, name, child, ready };
	}
	/** The radio is on here, or no longer is. */
	function radio(on: boolean) { airs = on; if (!on) sting(""); onAir(); }
	/** Play the jingle at PATH on the radio's stream, in place of any other; "" for none. */
	async function sting(path: string) {
		const turn = ++jingle;
		stinger?.kill("SIGKILL");
		stinger = undefined;
		const on = path ? onAir() : undefined;
		if (!on || !await on.ready || turn !== jingle || bus !== on) return;
		stinger = spawn("pw-play", ["--target", on.name, "--properties", `{ media.class = Stream/Output/Audio/Internal ${PINNED} }`, path], { stdio: "ignore" });
		stinger.on("error", () => {});
	}
	let watch: ChildProcess | undefined;
	let checking = 0;
	let settle: NodeJS.Timeout | undefined;
	function report() {
		changed({ version, mode, state, playing, pauseTicket, output: route?.label ?? "No output", canSave: !!route?.key, ready: !!route,
			engine, local: engine === "pocket" || pocket?.configured() === true });
	}
	/** Ends a sample being made, without one. */
	let sampling: (() => void) | undefined;
	function halt() {
		clearTimeout(timeout);
		sampling?.();
		pauseTicket = "";
		pocket?.cancel();
		ahead = undefined;
		freed = undefined;
		clock?.stop();
		clock = undefined;
		jump = undefined;
		player?.kill("SIGKILL");
		player = undefined;
		playing = "";
		state = "idle";
	}
	function choose(next: typeof mode | "quiet", item?: string, restore = false, lines?: { items: string[]; arrived: boolean; ask: number }) {
		halt();
		// Another request takes its place, which may be someone else's: the radio's lines and June's own are asked for apart.
		if (staged) tell({ dropped: carried });
		carried = lines?.ask ?? 0;
		staged = lines !== undefined;
		turn = "";
		line = { item: "", part: -1 };
		// An agent's reply is read in its clanker's voice, which only this computer's own can be.
		words = near || engine === "pocket" || (item?.startsWith("said:") === true && pocket?.configured() === true);
		mode = next === "quiet" ? "manual" : next;
		const requestId = randomUUID();
		const notify = generation || next !== "quiet";
		generation = next === "quiet" ? "" : requestId;
		if (item) { playing = item; state = "loading"; }
		if (notify) send({ op: "speech", requestId, mode: next, item, restore, ...(words && { local: true, cast: true }), ...(own && { own }), ...(lines && { items: lines.items, arrived: lines.arrived }) });
		report();
	}
	// The voice failed, not the output: drop what was queued and stay in the same mode. Never try the other voice instead.
	function broken() {
		if (staged) { staged = false; tell({ dropped: carried, failed: true }); }
		choose(mode, undefined, true);
		state = "unavailable";
		report();
	}
	function update(next?: Route) {
		if (next?.serial === route?.serial && next?.key === route?.key && next?.label === route?.label) return;
		route = next;
		version = randomUUID();
		choose("quiet");
		onAir();
		if (!next?.key) return;
		let saved: string;
		try { saved = readFileSync(join(dir, next.key), "utf8"); } catch { return; }
		// Legacy Automatic was an empty marker. Only an explicit "all" disables filtering.
		if (saved === "" || saved === "auto" || saved === "all") choose(saved || "auto", undefined, true);
	}
	async function refresh() {
		const seq = ++checking;
		const next = await inspect(device);
		if (seq === checking && watch) update(next);
	}
	function stop() {
		clearTimeout(settle);
		watch?.kill();
		watch = undefined;
		route = undefined;
		onAir();
		choose("quiet");
		pocket?.rest();
	}
	function start() {
		if (watch) return;
		engine = "kit";
		try { if (pocket && readFileSync(choice, "utf8").trim() === "pocket") engine = "pocket"; } catch { /* Never chosen */ }
		if (engine === "pocket" || near) pocket!.warm();
		const child = watch = spawn("pactl", ["subscribe"], { env: environment(), stdio: ["ignore", "pipe", "ignore"] });
		child.on("error", () => {});
		child.on("close", () => { if (watch === child) stop(); });
		createInterface({ input: child.stdout! }).on("line", line => {
			if (watch !== child || !/ on (server|sink|card)\b(?!-)/.test(line)) return;
			// A removal can precede the default change. Invalidate now and wait for routing to settle.
			if (/ on server| 'remove' | on card/.test(line)) {
				checking++;
				update();
				clearTimeout(settle);
				settle = setTimeout(refresh, 150);
			} else if (route || / 'new' /.test(line)) void refresh();
		});
		void refresh();
	}
	async function action(action: "manual" | "auto" | "all" | "play" | "pause" | "resume" | "stop" | "kit" | "pocket", item?: string, expected = version, ticket?: string) {
		const target = route;
		if (!target || expected !== version) return;
		if (action === "pause" || action === "resume") {
			const child = player, pause = action === "pause";
			if (!child || !ticket || ticket !== pauseTicket || item !== playing || state !== (pause ? "audio" : "paused")) return;
			if (!pause) {
				const now = await inspect(device);
				if (route !== target || child !== player || state !== "paused") return;
				update(now);
				if (target !== route) return;
				if (child.exitCode === 0) { if (staged) tell({ over: { item: line.item } }); return ended(ticket); }
			}
			// Keep the pinned player's input and stream position. halt() can kill it even while stopped.
			if (!child.kill(pause ? "SIGSTOP" : "SIGCONT")) return broken();
			arm(pause);
			state = pause ? "paused" : "audio";
			clock?.hold(pause);
			send({ op: "speech", requestId: randomUUID(), mode: action, ticket });
			report();
			return;
		}
		if (action === "stop") { asks++; return choose(mode); }
		if (action === "kit" || action === "pocket") {
			if (!pocket) return;
			mkdirSync(join(choice, ".."), { recursive: true, mode: 0o700 });
			writeFileSync(choice, action, { mode: 0o600 });
			engine = action;
			choose(mode, undefined, true);
			if (engine === "pocket") pocket.warm();
			else if (!near) pocket.close();
			return;
		}
		if (action === "manual") {
			choose("manual");
			if (target.key) rmSync(join(dir, target.key), { force: true });
			return;
		}
		if (action !== "play") {
			if (!target.key || (action !== "auto" && action !== "all")) return;
			// Revoke immediately, even if the output check stalls or focus is lost mid-change.
			choose("manual");
			rmSync(join(dir, target.key), { force: true });
		}
		const before = generation;
		const now = await inspect(device);
		if (target !== route || before !== generation) return;
		update(now);
		if (target !== route) return;
		if (action === "play") return choose(mode, item);
		if (!target.key) return;
		mkdirSync(dir, { recursive: true, mode: 0o700 });
		writeFileSync(join(dir, target.key), action, { mode: 0o600 });
		choose(action);
	}
	/** Whether the living comic is in sight, and whether NEWS is its own to ask for, so that nothing else is read out. */
	function stage(on: boolean, news: boolean) {
		near = on && pocket?.configured() === true;
		if (near && watch) pocket!.warm();
		if (own === (near && news)) return;
		own = near && news;
		if (generation) send({ op: "speech", requestId: randomUUID(), mode: "own", own });
	}
	/** Say these lines of the conversation in order, each once it is let go. `arrived`: they are news, read as MODE filters it. */
	async function say(items: string[], arrived: boolean, ask: number) {
		asks = ask;
		const target = route;
		const none = () => tell({ lines: [], ask });
		if (!near || !target) return none();
		const now = await inspect(device);
		// The user has gone on to something else.
		if (ask !== asks) return;
		if (target === route) update(now);
		if (target !== route) return none();
		// June began to say something of her own while the output was looked at: the radio's lines wait for her.
		if (playing !== "" && !/^r\d+$/.test(playing) && items.length > 0 && items.every(item => /^r\d+$/.test(item))) return tell({ dropped: ask });
		choose(mode, undefined, false, { items, arrived, ask });
	}
	/** Whoever says ITEM is ready to: let it be heard. "" holds what has not begun. */
	function go(item: string) {
		turn = item;
		if (item && item === line.item) freed?.();
	}
	/** The reader skips on within what is said: see `jump`. */
	function skip({ item, part, at }: { item: string; part: number; at?: number }) {
		if (item === line.item && part === line.part) jump?.(at);
	}
	/** Have TEXT made, AS someone else or by June. */
	function make(text: string, as?: As): Made {
		const made: Made = { key: JSON.stringify([text, as]), pieces: [], done: false, failed: false, changed() {} };
		pocket!.speak(text, pcm => {
			if (pcm) made.pieces.push(pcm);
			else made.done = true;
			made.changed();
		}, () => { made.failed = true; made.changed(); }, as);
		return made;
	}
	/** Follow what is heard of MADE: its mouth as it is made, and its place as it plays. */
	function follow(made: Made, { item, part }: typeof line, last: boolean) {
		const mouth = mouthTrack();
		let levels = "", starts = [0], seconds = 0, read = 0, over = false;
		let written = 0, from = 0, since = 0, on = false, held = false, base = 0;
		const place = () => on && !held ? Math.min(written, from + (performance.now() - since) / 1000) : from;
		const say = () => tell({ clock: { item, part, at: place(), on: on && !held, when: Date.now() } });
		return {
			made() {
				for (; read < made.pieces.length; read++) {
					const piece = made.pieces[read]!;
					if (read > 0 && piece.length > PIECE) starts.push(seconds + REST / SECOND);
					seconds += piece.length / SECOND;
					levels += mouth.push(piece);
				}
				if (over || (!made.done && levels.length < 6)) return;
				over = made.done;
				if (over) levels += mouth.end();
				tell({ track: { item, part, mouth: levels, starts, ...(over && { seconds, last }) } });
				levels = "";
				starts = [];
			},
			/** SECONDS more went to the player. One that had run dry goes on from there. */
			move(seconds: number) {
				if (!on || place() >= written) {
					from = on ? written : base - STARTS / 1000;
					since = performance.now();
					on = true;
					say();
				}
				written += seconds;
			},
			hold(still: boolean) {
				from = place();
				since = performance.now();
				held = still;
				say();
			},
			/** What plays next begins AT seconds, and nothing does until then. */
			seek(at: number) {
				base = written = from = at;
				on = held = false;
				say();
			},
			stop() { on = false; over = true; },
		};
	}
	async function receive(reply: Reply) {
		if (reply.type !== "speech" || !generation || reply.generation !== generation) return;
		if (reply.state === "ack") { if (reply.said && staged) tell({ lines: reply.said, ask: carried }); return; }
		if (reply.state === "quiet") { generation = ""; choose("quiet"); return; }
		if (reply.state !== "audio" && reply.state !== "text") {
			// A line's own voice may be in the making already.
			const kept = reply.state === "loading" ? ahead : undefined;
			if (kept) { clearTimeout(timeout); player = undefined; clock?.stop(); clock = undefined; jump = undefined; pauseTicket = ""; }
			else halt();
			playing = reply.item ?? "";
			state = reply.state;
			if (staged && state !== "loading") { staged = false; tell({ dropped: carried, failed: state === "unavailable" }); }
			if (state === "loading") line = playing === line.item ? { item: playing, part: line.part + 1 } : { item: playing, part: 0 };
			report();
			return;
		}
		if (!reply.ticket || !route || state !== "loading") return;
		const { ticket } = reply;
		if ((reply.state === "text") !== words) return broken();
		if (reply.state === "audio") {
			if (reply.pcm) (await open(ticket, reply.pausable))?.end(Buffer.from(reply.pcm, "base64"));
			return;
		}
		if (!reply.text) return broken();
		// Someone other than June speaks. Without a recording of theirs here yet, nobody says it: never June in their place.
		const as = reply.voices && pocket!.holds(reply.voices);
		// Nor does one that fails take June's reply behind it along: Automatic goes on to that.
		const now = line;
		const failed = !reply.voices ? broken : () => {
			if (mode === "manual" && !staged) return broken();
			player?.kill("SIGKILL");
			if (staged) tell({ over: { item: now.item, unsaid: true } });
			ended(ticket);
		};
		if (reply.voices && !as) return failed();
		if (staged) tell({ words: { item: now.item, part: now.part, text: reply.shown ?? reply.text } });
		const made = ahead?.key === JSON.stringify([reply.text, as]) ? ahead : make(reply.text, as);
		ahead = undefined;
		const heard = staged ? follow(made, now, !reply.more) : undefined;
		// Start playing on the first piece, once the line's turn has come. Whatever is made before that waits.
		// After a skip the player is a new one, that begins `from` bytes in.
		let out: Writable | undefined, opening = false, next = 0, from = 0, silent = false, tries = 0;
		function pour() {
			for (; next < made.pieces.length; next++) {
				const piece = made.pieces[next]!.subarray(Math.min(from, made.pieces[next]!.length));
				from -= made.pieces[next]!.length - piece.length;
				if (piece.length === 0) continue;
				out!.write(piece);
				heard?.move(piece.length / SECOND);
			}
			if (made.done) out!.end();
		}
		made.changed = async () => {
			if (made.failed || (made.done && made.pieces.length === 0)) return failed();
			heard?.made();
			// Everything is made: the next words are, while these are heard.
			if (made.done && reply.next && !ahead) {
				const their = reply.next.voices && pocket!.holds(reply.next.voices);
				if (!reply.next.voices || their) ahead = make(reply.next.text, their);
			}
			if (out) return pour();
			if (opening || silent) return;
			opening = true;
			const mine = tries;
			if (staged && turn !== now.item) await new Promise<void>(free => { freed = free; });
			if (mine !== tries) return;
			freed = undefined;
			const to = await open(ticket, reply.pausable, staged ? { item: now.item, more: reply.more === true } : undefined, () => mine === tries);
			if (!to) return;
			out = to;
			clock = heard;
			pour();
		};
		if (staged) jump = at => {
			tries++;
			player?.kill("SIGKILL");
			player = undefined;
			out = undefined;
			opening = false;
			freed = undefined;
			// The daemon has the line held as well.
			if (state === "paused") send({ op: "speech", requestId: randomUUID(), mode: "resume", ticket });
			state = "loading";
			pauseTicket = "";
			arm();
			const length = made.pieces.reduce((n, piece) => n + piece.length, 0);
			if (at !== undefined && (at < 0 || (made.done && at * SECOND >= length))) {
				jump = undefined;
				made.changed = () => {};
				if (!made.done) pocket!.cancel();
				if (!reply.more) tell({ over: { item: now.item } });
				return ended(ticket);
			}
			silent = at === undefined;
			if (at !== undefined) { next = 0; from = Math.floor(at * SECOND / 2) * 2; heard!.seek(at); }
			report();
			made.changed();
		};
		if (made.pieces.length > 0 || made.done || made.failed) made.changed();
	}
	/** TEXT in a voice being tried, as PCM, or in the first of VOICES that is here. Undefined if it could not be made. */
	async function sample({ text, pcm, voices }: { text: string; pcm?: string; voices?: string[] }): Promise<Buffer | undefined> {
		sampling?.();
		ahead = undefined;
		const as = pcm ? { pcm } : pocket?.holds(voices ?? []);
		if (!pocket?.configured() || !as) return;
		const pieces: Buffer[] = [];
		let cut: (() => void) | undefined;
		const made = await new Promise<boolean>(done => {
			sampling = cut = () => done(false);
			pocket.speak(text, piece => piece ? void pieces.push(piece) : done(true), () => done(false), as);
		});
		// A newer sample may have begun.
		if (sampling === cut) sampling = undefined;
		if (engine !== "pocket" && !near) pocket.rest();
		return made ? Buffer.concat(pieces) : undefined;
	}
	function ended(ticket: string) {
		clearTimeout(timeout);
		pauseTicket = "";
		player = undefined;
		send({ op: "speech", requestId: randomUUID(), mode: "ended", ticket });
	}
	// A player pinned to the current output, checked just before. Undefined when it or the request has changed.
	async function open(ticket: string, pausable?: boolean, line?: { item: string; more: boolean }, wanted = () => true): Promise<Writable | undefined> {
		const target = route, current = generation;
		if (!target) return;
		const now = await inspect(device);
		if (current !== generation || route !== target || state !== "loading" || !wanted()) return;
		update(now);
		if (target !== route) return;
		// A line of the radio goes into its stream, or without one straight to the output as anything else does.
		const on = line && /^r\d+$/.test(line.item) ? onAir() : undefined;
		const through = on && await on.ready && bus === on;
		if (current !== generation || route !== target || state !== "loading" || !wanted()) return;
		state = "audio";
		const child = player = spawn("pw-play", ["--target", through ? on.name : target.serial, "--properties",
			through ? `{ media.class = Stream/Output/Audio/Internal ${PINNED} }` : `{ application.name = June media.name = "June's voice" ${PINNED} }`,
			"--raw", "--rate", "24000", "--channels", "1", "--format", "s16", "--media-role", "Communication", "-"],
			{ stdio: ["pipe", "ignore", "ignore"] });
		arm();
		pauseTicket = pausable ? ticket : "";
		report();
		child.on("error", () => {});
		child.stdin!.on("error", () => {});
		child.once("close", code => {
			if (player !== child) return;
			if (code !== 0) { choose("quiet"); state = "unavailable"; report(); }
			// If the last frame raced Pause, wait for Resume before advancing the queue.
			else if (state !== "paused") {
				if (line && !line.more) tell({ over: { item: line.item } });
				ended(ticket);
			}
		});
		return child.stdin!;
	}
	return { start, stop, action, stage, say, go, skip, receive, sample, radio, sting, close() { radio(false); stop(); pocket?.close(); } };
}

if (process.argv[2] === "--desktop-speech" && process.argv[1]?.endsWith("/listen.ts")) {
	const write = (value: unknown) => process.stdout.write(JSON.stringify(value) + "\n");
	const voice = listener("desktop", req => write({ req }), state => write({ state }), undefined, undefined, sound => write({ sound }));
	createInterface({ input: process.stdin }).on("line", line => {
		const { listening, reply, action, item, version, ticket, sample, stage, say, go, skip, radio, sting } = JSON.parse(line);
		// The helper outlives a loss of focus when it holds a loaded voice, so the desktop says when to listen.
		if (listening !== undefined) listening ? voice.start() : voice.stop();
		else if (reply) void voice.receive(reply);
		else if (stage !== undefined) voice.stage(stage.on, stage.news);
		else if (radio !== undefined) voice.radio(radio);
		else if (sting !== undefined) void voice.sting(sting);
		else if (say) void voice.say(say.items, say.arrived, say.ask).catch(voice.stop);
		else if (go !== undefined) voice.go(go);
		else if (skip) voice.skip(skip);
		else if (sample) void voice.sample(sample).then(pcm => write({ sample: { id: sample.id, pcm: pcm?.toString("base64") } }));
		else void voice.action(action, item, version, ticket).catch(voice.stop);
	}).on("close", voice.close);
	process.on("SIGTERM", () => { voice.close(); process.exit(); });
}
