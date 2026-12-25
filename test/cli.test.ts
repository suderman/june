import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { topologyOf } from "../src/config.ts";
import { tempDir } from "./helpers.ts";

const cli = join(import.meta.dirname, "..", "src", "cli.ts");

test("a help flag prints that command's usage and is never sent as a message or taken as a name", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	// No daemon at this socket: anything that tried to reach one would fail with 3.
	const env = { ...process.env, JUNE_CONFIG_DIR: tmp.dir, JUNE_STATE_DIR: tmp.dir, JUNE_DATA_DIR: tmp.dir, JUNE_SOCKET: join(tmp.dir, "none.sock") };
	const run = (...args: string[]) => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", cli, ...args], { env, encoding: "utf8" });

	const ask = run("ask", "--help");
	assert.equal(ask.status, 0);
	assert.match(ask.stdout, /^usage:\n  june ask \[--json\] TEXT/);
	assert.doesNotMatch(ask.stdout, /june status/, "only the command asked about");

	assert.match(run("ask", "--json", "--help").stdout, /^usage:\n  june ask /);
	const quota = run("quota", "-h");
	assert.equal(quota.status, 0);
	assert.match(quota.stdout, /june quota \[NAME\]/);

	assert.match(run("agents", "pick", "--help").stdout, /june agents pick NAME\.\.\./, "a subcommand's flag too");

	// In a message, the same words are the user's, sent as written.
	const words = run("ask", "what", "does", "ls", "-h", "do");
	assert.equal(words.status, 3, "it went looking for the daemon");
	assert.doesNotMatch(words.stdout, /usage:/);
});

test("a failed login command cannot report success from a previous sign-in", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const bin = join(tmp.dir, ".local/bin");
	const account = join(tmp.dir, ".local/state/june/accounts/codex1");
	await mkdir(bin, { recursive: true });
	await mkdir(account, { recursive: true });
	await writeFile(join(tmp.dir, "config.json"), JSON.stringify({ accounts: { codex: 1 } }));
	await writeFile(join(tmp.dir, "ACCOUNTS.org"), "| Number | OpenAI |\n| 1 | one@example.org |\n");
	await writeFile(join(account, "auth.json"), JSON.stringify({ tokens: { access_token: "old" } }));
	const env = { ...process.env, HOME: tmp.dir, PATH: bin, JUNE_CONFIG_DIR: tmp.dir, JUNE_DATA_DIR: tmp.dir, JUNE_STATE_DIR: tmp.dir };
	const login = () => spawnSync(process.execPath, [cli, "accounts", "login", "codex1"], { env, encoding: "utf8" });
	await writeFile(join(bin, "codex1"), "#!/bin/sh\nexit 7\n", { mode: 0o700 });
	const failed = login();
	assert.equal(failed.status, 1, failed.stdout);
	assert.match(failed.stderr, /codex1.*exit.*7/);
	assert.doesNotMatch(failed.stdout, /signed in as/);
	await writeFile(join(bin, "codex1"), "#!/no/such/interpreter\n");
	assert.match(login().stderr, /codex1.*ENOENT/);
});

test("status uses the explicit SSH destination with malformed or missing local topology", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const bin = join(tmp.dir, "bin");
	await mkdir(bin);
	await writeFile(join(bin, "ssh"), '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o700 });
	const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, JUNE_LOCAL: "0", JUNE_CONFIG_DIR: tmp.dir,
		JUNE_SOCKET: join(tmp.dir, "none.sock"), JUNE_DAEMON_HOST: "fixture-remote" };
	const run = (overrides = env) => spawnSync(process.execPath, [cli, "status", "--json"], { env: overrides, encoding: "utf8" });
	assert.match(run().stdout, /^fixture-remote$/m, "an SSH-only command needs no config");
	for (const config of ['{"topology":{"zone":false}}', '{malformed']) {
		await writeFile(join(tmp.dir, "config.json"), config);
		const result = run();
		assert.equal(result.status, 0, result.stderr);
		assert.match(result.stdout, /^fixture-remote$/m);
	}
	await writeFile(join(tmp.dir, "config.json"), '{"topology":{"daemonHost":"ridge","hosts":{"ridge":{"ssh":"fixture-ssh"}}}}');
	assert.match(run({ ...env, JUNE_DAEMON_HOST: "" }).stdout, /^fixture-ssh$/m, "configured SSH route still works");
	await writeFile(join(tmp.dir, "config.json"), '{"topology":{"daemonHost":"ridge","hosts":[]}}');
	const invalid = run({ ...env, JUNE_DAEMON_HOST: "" });
	assert.equal(invalid.status, 1);
	assert.match(invalid.stderr, /topology\.hosts must map/);
});

test("a daemon-bound command says it runs on the daemon's host only to a terminal, and local commands never reach SSH", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const bin = join(tmp.dir, "bin");
	await mkdir(bin);
	const called = join(tmp.dir, "ssh-called");
	await writeFile(join(bin, "ssh"), `#!/bin/sh\necho "$@" >> ${JSON.stringify(called)}\nprintf '{"ok":true}\\n'\n`, { mode: 0o700 });
	const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, JUNE_LOCAL: "0", JUNE_CONFIG_DIR: tmp.dir, JUNE_STATE_DIR: tmp.dir, JUNE_DATA_DIR: tmp.dir,
		JUNE_SOCKET: join(tmp.dir, "none.sock"), JUNE_DAEMON_HOST: "fixture-remote", JUNE_RUNTIME_DIR: join(tmp.dir, "run") };
	const june = (...args: string[]) => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", cli, ...args], { env, encoding: "utf8" });
	// Piped, as the dispatcher and scripts call it: the output is exactly the remote command's.
	const piped = june("status", "--json");
	assert.equal(piped.status, 0, piped.stderr);
	assert.equal(piped.stdout, '{"ok":true}\n');
	assert.equal(piped.stderr, "");
	const help = june("help");
	assert.match(help.stdout, /On a host without the daemon, june, june ask, june status, [^\n]*\nthe daemon's host over SSH, and say so on a terminal; every other command runs on this host\. --help never contacts anything\./);
	// Local commands run here, whatever the daemon's host.
	assert.equal(june("run-log", "--json").status, 0);
	assert.equal(june("status", "--help").status, 0);
	const { existsSync, readFileSync } = await import("node:fs");
	assert.equal(readFileSync(called, "utf8").trim().split("\n").length, 1, "only the one daemon-bound call went over SSH");
	// At a terminal, it says so on stderr, and never with --json.
	const script = spawnSync("script", ["--version"], { encoding: "utf8" });
	if (script.status !== 0) return t.diagnostic("no script(1) for a terminal; the terminal note is untested here");
	const tty = (...args: string[]) => spawnSync("script", ["-qec", [process.execPath, "--disable-warning=ExperimentalWarning", cli, ...args].map((a) => `'${a}'`).join(" "), "/dev/null"], { env, encoding: "utf8" });
	assert.match(tty("status").stdout, /^june status: on fixture-remote, over SSH\r?\n/);
	assert.doesNotMatch(tty("status", "--json").stdout, /over SSH/);
	assert.ok(existsSync(called));
});

test("desktop and Node validate the same daemon origins", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const helper = join(import.meta.dirname, "..", "shared", "daemon-address.ts");
	const settings = join(tmp.dir, "config.json");
	const read = () => spawnSync(process.execPath, [helper, settings], {
		env: { ...process.env, JUNE_DAEMON_HOST: "" }, encoding: "utf8",
	});
	for (const daemonUrl of ["ws://127.0.0.1:65536/", "wss://[::::]/", "wss://300.0.0.1/", "wss://bad!host/", "wss://host..example/", "wss://-host.example/", "wss://user@host/", "wss://host/path", "https://host/", false, null]) {
		await writeFile(settings, JSON.stringify({ topology: { daemonUrl } }));
		const result = read();
		assert.throws(() => topologyOf({ daemonUrl }), /topology\.daemonUrl/, String(daemonUrl));
		assert.equal(result.status, 1, result.stderr);
		assert.match(result.stderr, /topology\.daemonUrl/);
	}
	for (const [daemonUrl, expected] of [
		["ws://127.0.0.1:65535/", "ws://127.0.0.1:65535/"],
		["wss://[::1]/", "wss://[::1]/"],
		["wss://host.example", "wss://host.example/"],
		["ws:127.0.0.1:8765/", "ws://127.0.0.1:8765/"],
		["WSS://HOST.EXAMPLE:443", "wss://host.example/"],
		["wss://bücher.example/", "wss://xn--bcher-kva.example/"],
	] as const) {
		await writeFile(settings, JSON.stringify({ topology: { daemonUrl } }));
		const result = read();
		assert.equal(result.status, 0, result.stderr);
		assert.equal(result.stdout.trim(), expected);
		assert.deepEqual(topologyOf({ daemonUrl, hosts: { ridge: {} } }), { daemonUrl: expected, hosts: { ridge: {} } });
	}
	await writeFile(settings, '{"topology":{"daemonHost":"ridge"}}');
	assert.equal(read().stdout.trim(), "wss://june.ridge/");
});
