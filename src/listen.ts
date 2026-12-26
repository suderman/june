import { spawn, execFile, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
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
	version: string; mode: string; state: string; playing: string; output: string; canSave: boolean; ready: boolean;
}) => void, machine?: string) {
	const dir = join(homedir(), ".local/state/june/automatic");
	let device = "";
	try { device = machine ?? readFileSync("/etc/machine-id", "utf8").trim(); } catch { /* Manual only */ }
	if (device) device += "/" + kind;
	let route: Route | undefined;
	let generation = "", playing = "", state = "idle";
	let mode: "auto" | "all" | "manual" = "manual";
	let version = "";
	let player: ChildProcess | undefined;
	let watch: ChildProcess | undefined;
	let checking = 0;
	let settle: NodeJS.Timeout | undefined;
	function report() {
		changed({ version, mode, state, playing, output: route?.label ?? "No output", canSave: !!route?.key, ready: !!route });
	}
	function halt() {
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
		if (notify) send({ op: "speech", requestId, mode: next, item, restore });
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
	}
	function start() {
		if (watch) return;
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
	async function action(action: "manual" | "auto" | "all" | "play" | "stop", item?: string, expected = version) {
		const target = route;
		if (!target || expected !== version) return;
		if (action === "stop") return choose(mode);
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
		if (reply.state !== "audio") {
			halt();
			playing = reply.item ?? "";
			state = reply.state;
			report();
			return;
		}
		if (!reply.pcm || !reply.ticket || !route || state !== "loading") return;
		const target = route;
		const now = await inspect(device);
		if (reply.generation !== generation || route !== target || state !== "loading") return;
		update(now);
		if (target !== route) return;
		state = "audio";
		report();
		const child = player = spawn("pw-play", ["--target", target.serial, "--properties",
			"{ node.dont-reconnect = true node.dont-fallback = true node.dont-move = true }",
			"--raw", "--rate", "24000", "--channels", "1", "--format", "s16", "--media-role", "Communication", "-"],
			{ stdio: ["pipe", "ignore", "ignore"], timeout: 33000 });
		child.on("error", () => {});
		child.stdin!.on("error", () => {});
		child.stdin!.end(Buffer.from(reply.pcm, "base64"));
		child.once("close", code => {
			if (player !== child) return;
			player = undefined;
			if (code !== 0) { choose("quiet"); state = "unavailable"; report(); }
			else send({ op: "speech", requestId: randomUUID(), mode: "ended", ticket: reply.ticket });
		});
	}
	return { start, stop, action, receive };
}

if (process.argv[2] === "--desktop-speech" && process.argv[1]?.endsWith("/listen.ts")) {
	const write = (value: unknown) => process.stdout.write(JSON.stringify(value) + "\n");
	const voice = listener("desktop", req => write({ req }), state => write({ state }));
	createInterface({ input: process.stdin }).on("line", line => {
		const { reply, action, item, version } = JSON.parse(line);
		if (reply) void voice.receive(reply);
		else void voice.action(action, item, version).catch(voice.stop);
	}).on("close", voice.stop);
	process.on("SIGTERM", () => { voice.stop(); process.exit(); });
	voice.start();
}
