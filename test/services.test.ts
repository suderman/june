import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { inventory } from "../src/fleet.ts";
import { Services, orgSync, runnerHealth, runnerRows, syncRows } from "../src/services.ts";
import { Browser } from "../src/tools/browser.ts";
import { tempDir } from "./helpers.ts";

const now = 1_800_000_000_000;
const minute = 60_000;

test("only completed passes count, remote omissions and optional workers stay distinct", async () => {
	const status = { dispatch: true, last: { endedAt: new Date(now - minute).toISOString(), exit: 0 } } as Parameters<typeof runnerHealth>[1];
	const kit = await runnerHealth("kit", status, async args => {
		assert.deepEqual(args.slice(0, 3), ["systemctl", "show", "docker-comfyui.service"]);
		return "LoadState=loaded\nActiveState=inactive\n";
	});
	const hosts = ["kit", "cog"];
	const rows = runnerRows(hosts, [{ ...kit, speech: false }, undefined], now);
	assert.deepEqual(rows.map(r => r.status), ["degraded", "idle", "idle"]);
	assert.match(rows[0].detail, /cog/);
	assert.equal(rows[0].at, now - minute);
	assert.deepEqual(runnerRows(hosts, [undefined, { pass: { at: now - 4 * minute, ok: true } }], now).map(r => r.status), ["unknown", "unknown", "unknown"]);
	assert.deepEqual(runnerRows(hosts, [{ ...kit, speech: true, comfy: "failed" }, kit], now).map(r => r.status), ["healthy", "down", "healthy"]);
	assert.equal(runnerRows(["kit"], [{ pass: { at: now, ok: false } }], now)[0].status, "down");
});

test("quiet sync jobs use their oldest successful exit, failures omit account names and raw results", () => {
	const job = (name: string, age: number, result = "success") =>
		`Id=${name}.service\nLoadState=loaded\nActiveState=inactive\nResult=${result}\nExecMainExitTimestamp=@${(now - age * minute) / 1000}`;
	const jobs = [job("recall-refresh", 20), job("email-secret", 2), job("email-private", 12), job("vdirsyncer", 17)];
	const rows = syncRows(jobs.join("\n\n"), now);
	assert.equal(rows[1].at, now - 12 * minute);
	assert.equal(syncRows(jobs.join("\n\n"), now, [{ name: "secret", enabled: false }])[1].status, "degraded");
	assert.equal(syncRows(jobs.join("\n\n"), now, [{ name: "missing", enabled: true }])[1].status, "unknown");
	assert.ok(rows[0].until > now);
	assert.ok(rows[2].until < now);
	assert.equal(rows[3].status, "unknown");
	jobs.push(job("email-more", 1, "secret-error"));
	const failed = syncRows(jobs.join("\n\n"), now);
	assert.equal(failed[1].status, "degraded");
	assert.doesNotMatch(JSON.stringify(failed), /private|secret|email-more/);
	assert.ok(syncRows("", now).every(r => r.status === "unknown"));
});

test("local Org status never queries files, follows redirects or forwards content", async t => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	await mkdir(join(tmp.dir, "syncthing-init"));
	await writeFile(join(tmp.dir, "syncthing-init", "headers"), "X-API-Key: secret\n");
	const read = (body: object) => orgSync(async (input, init) => {
		assert.equal(String(input), "http://127.0.0.1:8384/rest/db/status?folder=ORG");
		assert.equal(init?.redirect, "error");
		assert.equal(init?.method ?? "GET", "GET");
		assert.ok(init?.signal);
		assert.equal(new Headers(init.headers).get("X-API-Key"), "secret");
		return Response.json(body);
	}, tmp.dir);
	const failure = await read({ state: "idle", pullErrors: 1, watchError: "secret" });
	assert.equal(failure.status, "degraded");
	assert.doesNotMatch(JSON.stringify(failure), /secret/);
	assert.equal((await read({ state: "idle", needTotalItems: 0 })).status, "healthy");
	assert.equal((await read({})).status, "unknown");
});

test("Chromium reads version alone and never follows a redirect to tabs", async t => {
	const requests: string[] = [];
	const server = createServer((req, res) => {
		requests.push(req.method + " " + req.url);
		if (requests.length === 1) res.writeHead(302, { Location: "/json/list" });
		res.end(JSON.stringify({ Browser: "Chromium", webSocketDebuggerUrl: "private" }));
	});
	await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
	t.after(() => { server.close(); });
	const address = server.address();
	assert.ok(address && typeof address === "object");
	const browser = new Browser({ endpoint: "http://127.0.0.1:" + address.port });
	await assert.rejects(browser.reachable());
	assert.equal(await browser.reachable(), true);
	assert.deepEqual(requests, ["GET /json/version", "GET /json/version"]);
});

test("readers share a bounded sample, failures recover and passive observations keep their age", async t => {
	t.mock.timers.enable({ apis: ["Date"], now });
	const s = new Services();
	let updates = 0;
	let calls = 0;
	const checks = {
		host: "bot", hosts: ["kit"],
		browser: async () => { if (++calls === 1) throw Error("private"); return true; },
		sync: async () => { throw Error("Must not contact a stopped service"); },
		runner: async () => { throw Error("private"); },
		run: async () => "Id=syncthing.service\nLoadState=loaded\nActiveState=inactive",
	};
	const sample = () => s.refresh(checks, [{ host: "kit", ok: calls > 0 }], () => updates++);
	const state = (name: string) => s.rows().find(r => r.name === name)!;
	s.immich(false, true);
	s.home(false, minute);
	s.ntfy(false);
	await Promise.all([sample(), sample()]);
	await sample();
	assert.equal(updates, 1);
	assert.equal(state("Chromium").status, "down");
	assert.equal(state("Syncthing").status, "down");
	assert.equal(state("Herdr").status, "down");
	assert.equal(state("Immich").status, "degraded");
	assert.equal(state("ntfy").status, "degraded");
	t.mock.timers.tick(minute);
	await sample();
	assert.equal(updates, 2);
	assert.equal(state("Home Assistant").at, now);
	s.immich(true);
	s.home(true, minute);
	s.ntfy(true);
	for (const name of ["Chromium", "Herdr", "Immich", "Home Assistant"]) assert.equal(state(name).status, "healthy");
	assert.doesNotMatch(JSON.stringify(s.rows()), /private/);
});

test("fleet refresh admits only inventory, drops old status and never contacts a non-runner", async t => {
	t.mock.timers.enable({ apis: ["Date"], now });
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	for (const name of ["kit", "dot", "wit", "iso", "sim", ".git"]) await mkdir(join(tmp.dir, name));
	await writeFile(join(tmp.dir, "README.md"), "");
	const services = new Services();
	const peers = {
		a: { HostName: "dot", Online: true, LastSeen: new Date(now - minute).toISOString(), DNSName: "private" },
		b: { HostName: "wit", Online: false, LastSeen: new Date(now - minute).toISOString() },
		c: { HostName: "phone", Online: true },
	};
	const status = { BackendState: "Running", Self: { HostName: "kit", Online: true }, Peer: peers };
	let output = JSON.stringify(status);
	let calls = 0;
	const runners: string[] = [];
	const sample = () => services.refresh({
		host: "kit", hosts: ["kit"], inventory: () => inventory(tmp.dir),
		browser: async () => true,
		runner: async host => { runners.push(host); return { uptime: 777 }; },
		run: async (args, timeout) => {
			if (args[0] !== "tailscale") return "";
			assert.deepEqual(args, ["tailscale", "status", "--json"]);
			assert.equal(timeout, 3000);
			calls++;
			return output;
		},
	}, [], () => {});
	await Promise.all([sample(), sample()]);
	assert.equal(calls, 1);
	assert.deepEqual(JSON.parse(JSON.stringify(services.fleet?.hosts)), [
		{ host: "dot", online: true }, { host: "kit", online: true, uptime: 777 },
		{ host: "wit", online: false, seenAt: now - minute },
	]);
	for (output of ["private error", JSON.stringify({ ...status, BackendState: "Stopped" })]) {
		t.mock.timers.tick(minute);
		await sample();
		assert.ok(services.fleet?.hosts.every(h => h.online === undefined && !h.seenAt));
		assert.equal(services.fleet?.hosts[1]?.uptime, 777);
	}
	await mkdir(join(tmp.dir, "new"));
	t.mock.timers.tick(minute);
	output = JSON.stringify({ ...status, Peer: { ...peers, d: peers.a, e: { HostName: "new", Online: false, LastSeen: "0001-01-01T00:00:00Z" } } });
	await sample();
	assert.deepEqual(services.fleet?.hosts.map(h => [h.host, h.online, h.seenAt]), [
		["dot", undefined, undefined], ["kit", true, undefined], ["new", false, undefined], ["wit", false, now - minute],
	]);
	assert.deepEqual(runners, ["kit", "kit", "kit", "kit"]);
});
