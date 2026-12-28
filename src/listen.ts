import { spawn, execFile, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Writable } from "node:stream";
import { promisify } from "node:util";
import { pocketVoice } from "./pocket.ts";
import type { Reply, Request } from "./protocol.ts";

type Sink = { name: string; description: string; active_port?: string; properties: Record<string, string> };
type Route = { serial: string; label: string; key: string };
type Command = Extract<Request, { op: "speech" }>;
const run = promisify(execFile);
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
}) => void, machine?: string, pocket: ReturnType<typeof pocketVoice> | undefined = kind === "desktop" ? pocketVoice() : undefined) {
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
		player?.kill("SIGKILL");
		player = undefined;
		playing = "";
		state = "idle";
	}
	function choose(next: typeof mode | "quiet", item?: string, restore = false) {
		halt();
		mode = next === "quiet" ? "manual" : next;
		const requestId = randomUUID();
		const notify = generation || next !== "quiet";
		generation = next === "quiet" ? "" : requestId;
		if (item) { playing = item; state = "loading"; }
		if (notify) send({ op: "speech", requestId, mode: next, item, restore, ...(engine === "pocket" && { local: true, cast: true }) });
		report();
	}
	// The voice failed, not the output: drop what was queued and stay in the same mode. Never try the other voice instead.
	function broken() {
		choose(mode, undefined, true);
		state = "unavailable";
		report();
	}
	function update(next?: Route) {
		if (next?.serial === route?.serial && next?.key === route?.key && next?.label === route?.label) return;
		route = next;
		version = randomUUID();
		choose("quiet");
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
		choose("quiet");
		pocket?.rest();
	}
	function start() {
		if (watch) return;
		engine = "kit";
		try { if (pocket && readFileSync(choice, "utf8").trim() === "pocket") engine = "pocket"; } catch { /* Never chosen */ }
		if (engine === "pocket") pocket!.warm();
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
				if (child.exitCode === 0) return ended(ticket);
			}
			// Keep the pinned player's input and stream position. halt() can kill it even while stopped.
			if (!child.kill(pause ? "SIGSTOP" : "SIGCONT")) return broken();
			arm(pause);
			state = pause ? "paused" : "audio";
			send({ op: "speech", requestId: randomUUID(), mode: action, ticket });
			report();
			return;
		}
		if (action === "stop") return choose(mode);
		if (action === "kit" || action === "pocket") {
			if (!pocket) return;
			mkdirSync(join(choice, ".."), { recursive: true, mode: 0o700 });
			writeFileSync(choice, action, { mode: 0o600 });
			engine = action;
			choose(mode, undefined, true);
			if (engine === "pocket") pocket.warm();
			else pocket.close();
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
	async function receive(reply: Reply) {
		if (reply.type !== "speech" || !generation || reply.generation !== generation || reply.state === "ack") return;
		if (reply.state === "quiet") { generation = ""; choose("quiet"); return; }
		if (reply.state !== "audio" && reply.state !== "text") {
			halt();
			playing = reply.item ?? "";
			state = reply.state;
			report();
			return;
		}
		if (!reply.ticket || !route || state !== "loading") return;
		const { ticket } = reply;
		if ((reply.state === "text") !== (engine === "pocket")) return broken();
		if (reply.state === "audio") {
			if (reply.pcm) (await open(ticket, reply.pausable))?.end(Buffer.from(reply.pcm, "base64"));
			return;
		}
		if (!reply.text) return broken();
		// Someone other than June speaks. Without a recording of theirs here yet, nobody says it: never June in their place.
		const as = reply.voices && pocket!.holds(reply.voices);
		// Nor does one that fails take June's reply behind it along: Automatic goes on to that.
		const failed = !reply.voices ? broken : () => {
			if (mode === "manual") return broken();
			player?.kill("SIGKILL");
			ended(ticket);
		};
		if (reply.voices && !as) return failed();
		// Start playing on the first piece. Whatever is made during the route check waits here.
		let out: Writable | undefined;
		let waiting: Buffer[] | undefined;
		let made = false;
		pocket!.speak(reply.text, async pcm => {
			if (out) return void (pcm ? out.write(pcm) : out.end());
			if (!pcm) {
				made = true;
				if (!waiting) failed();
				return;
			}
			if (waiting) return void waiting.push(pcm);
			waiting = [pcm];
			out = await open(ticket, reply.pausable);
			for (const piece of waiting) out?.write(piece);
			if (made) out?.end();
		}, failed, as);
	}
	/** TEXT in a voice being tried, as PCM, or in the first of VOICES that is here. Undefined if it could not be made. */
	async function sample({ text, pcm, voices }: { text: string; pcm?: string; voices?: string[] }): Promise<Buffer | undefined> {
		sampling?.();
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
		if (engine !== "pocket") pocket.rest();
		return made ? Buffer.concat(pieces) : undefined;
	}
	function ended(ticket: string) {
		clearTimeout(timeout);
		pauseTicket = "";
		player = undefined;
		send({ op: "speech", requestId: randomUUID(), mode: "ended", ticket });
	}
	// A player pinned to the current output, checked just before. Undefined when it or the request has changed.
	async function open(ticket: string, pausable?: boolean): Promise<Writable | undefined> {
		const target = route, current = generation;
		if (!target) return;
		const now = await inspect(device);
		if (current !== generation || route !== target || state !== "loading") return;
		update(now);
		if (target !== route) return;
		state = "audio";
		const child = player = spawn("pw-play", ["--target", target.serial, "--properties",
			"{ node.dont-reconnect = true node.dont-fallback = true node.dont-move = true }",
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
			else if (state !== "paused") ended(ticket);
		});
		return child.stdin!;
	}
	return { start, stop, action, receive, sample, close() { stop(); pocket?.close(); } };
}

if (process.argv[2] === "--desktop-speech" && process.argv[1]?.endsWith("/listen.ts")) {
	const write = (value: unknown) => process.stdout.write(JSON.stringify(value) + "\n");
	const voice = listener("desktop", req => write({ req }), state => write({ state }));
	createInterface({ input: process.stdin }).on("line", line => {
		const { listening, reply, action, item, version, ticket, sample } = JSON.parse(line);
		// The helper outlives a loss of focus when it holds a loaded voice, so the desktop says when to listen.
		if (listening !== undefined) listening ? voice.start() : voice.stop();
		else if (reply) void voice.receive(reply);
		else if (sample) void voice.sample(sample).then(pcm => write({ sample: { id: sample.id, pcm: pcm?.toString("base64") } }));
		else void voice.action(action, item, version, ticket).catch(voice.stop);
	}).on("close", voice.close);
	process.on("SIGTERM", () => { voice.close(); process.exit(); });
}
