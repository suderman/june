import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { listener, output } from "../src/listen.ts";
import type { Request } from "../src/protocol.ts";
import { tempDir, until } from "./helpers.ts";

function headset(name: string, serial: string, address: string) {
	return { name, description: "Headphones", properties: { "object.serial": serial, "api.bluez5.address": address } };
}
const first = headset("a", "81", "AA:11:22:33:44:55");
const second = headset("b", "82", "AA:11:22:33:44:56");

test("private keys distinguish machine, Bluetooth identity and port, never guessing from names", () => {
	const key = output([first], "a", "one")!.key;
	assert.match(key, /^[0-9a-f]{64}$/);
	assert.notEqual(key, output([first], "a", "two")!.key);
	assert.notEqual(key, output([second], "b", "one")!.key);
	assert.equal(key, output([{ ...first, description: "Renamed" }], "a", "one")!.key);
	assert.equal(output([first, { ...first, name: "other" }], "a", "one")!.key, "");
	assert.equal(output([headset("a", "12", "")], "a", "one")!.key, "");
	const wired = { name: "usb", description: "Desk", active_port: "phones",
		properties: { "device.api": "alsa", "device.bus": "pci", "device.serial": "unique", "object.serial": "123" } };
	assert.notEqual(output([wired], "usb", "one")!.key, output([{ ...wired, active_port: "speaker" }], "usb", "one")!.key);
});

test("placeholder addresses and successive unidentifiable USB devices stay Manual", () => {
	for (const addr of ["00:00:00:00:00:00", "02:00:00:00:00:00", "FF:FF:FF:FF:FF:FF", "ff:ff:ff:ff:ff:ff", "masked"])
		assert.equal(output([headset("a", "12", addr)], "a", "one")!.key, "");
	const usb = (port: number, serial = "Generic_USB_Audio") => ({
		name: "desk", description: "Twin", active_port: "speaker",
		properties: { "device.bus": "usb", "device.api": "alsa", "device.bus_path": "usb-" + port,
			"object.serial": String(90 + port), "device.serial": serial, "device.profile.name": "analog",
			"sysfs.path": "/devices/usb1/1-" + port + "/1-" + port + ":1.0/sound/card0" },
	});
	const removable = (path: string) => path.endsWith("/removable") ? "removable" : "";
	for (const port of [1, 2]) assert.equal(output([usb(port)], "desk", "one", removable)!.key, "");
	const fixed = (port: number) => output([usb(port)], "desk", "one", () => "fixed")!.key;
	assert.ok(fixed(1));
	assert.notEqual(fixed(1), fixed(2));
	const stable = (port: number) => output([usb(port, "Generic_USB_Audio_S4123")], "desk", "one",
		path => path.endsWith("/serial") ? "S4123" : "removable")!.key;
	assert.ok(stable(1));
	assert.equal(stable(1), stable(2));
});

test("the shared Linux listener flushes on switch during synthesis or audio, reconnect restores only the selected output", async t => {
	const tmp = await tempDir();
	const path = process.env.PATH, home = process.env.HOME;
	process.env.HOME = tmp.dir;
	process.env.PATH = tmp.dir;
	t.after(() => { process.env.PATH = path; process.env.HOME = home; return tmp.cleanup(); });
	const file = (name: string) => join(tmp.dir, name);
	const script = (name: string, body: string) => writeFileSync(file(name),
		`#!${process.execPath}\nconst fs = require("node:fs"), file = process.env.HOME + "/";\n${body}`, { mode: 0o700 });
	script("pactl", `
		const route = () => fs.readFileSync(file + "route", "utf8");
		if (process.argv[2] === "subscribe") fs.watchFile(file + "route", { interval: 10 }, () => console.log("Event 'change' on server"));
		else if (process.argv[2] === "get-default-sink") console.log(route());
		else console.log(JSON.stringify(${JSON.stringify([first, second])}));`);
	script("pw-play", `
		process.stdin.resume();
		fs.writeFileSync(file + "played", JSON.stringify({ pid: process.pid, args: process.argv.slice(2) }));
		setInterval(() => {}, 1000);`);
	const select = (name: string) => writeFileSync(file("route"), name);
	select("a");
	const sent: Extract<Request, { op: "speech" }>[] = [];
	let state = { version: "", ready: false, mode: "", playing: "" };
	const local = listener("terminal", r => sent.push(r), s => { state = s; }, "machine");
	try {
		local.start();
		await until(() => state.ready);
		assert.equal(state.mode, "manual");
		await local.action("auto");
		const generation = sent.at(-1)!.requestId;
		await local.receive({ type: "speech", generation, state: "loading", item: "1" });
		select("b");
		await until(() => state.ready && state.mode === "manual");
		await local.receive({ type: "speech", generation, state: "audio", ticket: "old", pcm: "AAAA" });
		assert.ok(!existsSync(file("played")));
		assert.equal(sent.at(-1)?.mode, "quiet");
		select("a");
		await until(() => state.mode === "auto");
		assert.equal(sent.at(-1)?.restore, true);
		assert.equal(sent.at(-1)?.item, undefined);
		const fresh = sent.at(-1)!.requestId;
		await local.receive({ type: "speech", generation: fresh, state: "loading", item: "2" });
		await local.receive({ type: "speech", generation: fresh, state: "audio", ticket: "fresh", pcm: "AAAA" });
		await until(() => existsSync(file("played")));
		const played = JSON.parse(readFileSync(file("played"), "utf8"));
		assert.deepEqual(played.args.slice(0, 2), ["--target", "81"]);
		assert.match(played.args[3], /dont-fallback = true/);
		select("gone");
		await until(() => !state.ready && !existsSync("/proc/" + played.pid));
		assert.equal(state.playing, "");
		assert.ok(!sent.some(r => r.mode === "ended"));
		local.stop();
		select("a");
		local.start();
		await until(() => state.mode === "auto");
		const pref = file(".local/state/june/automatic/" + output([first, second], "a", "machine/terminal")!.key);
		local.stop();
		writeFileSync(pref, "");
		local.start();
		await until(() => state.mode === "auto");
		const previous = state.version;
		await local.action("all");
		assert.equal(state.mode, "all");
		const stale = sent.at(-1)!.requestId;
		await local.receive({ type: "speech", generation: stale, state: "loading", item: "17" });
		await local.action("auto");
		await local.receive({ type: "speech", generation: stale, state: "audio", ticket: "old", pcm: "AAAA" });
		assert.equal(state.playing, "");
		assert.equal(readFileSync(pref, "utf8"), "auto");
		await local.action("all");
		select("b");
		await until(() => state.ready && state.mode === "manual");
		await local.action("all", undefined, previous);
		assert.equal(state.mode, "manual");
		await local.action("auto");
		select("a");
		await until(() => state.mode === "all");
		local.stop();
		local.start();
		await until(() => state.mode === "all");
		assert.equal(sent.at(-1)?.restore, true);
		assert.equal(sent.at(-1)?.item, undefined);
		await local.action("manual");
		select("b");
		await until(() => state.mode === "auto");
		await local.action("manual");
		assert.deepEqual(readdirSync(file(".local/state/june/automatic")), []);
		await local.action("play", "3");
		assert.equal(sent.at(-1)?.item, "3");
		local.stop();
		assert.equal(sent.at(-1)?.mode, "quiet");
	} finally { local.stop(); }
});
