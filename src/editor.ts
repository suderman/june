// Editing a task in terminal Emacs inside June (Jon, 2026-12-08). On June's host her daemon keeps one herdr-core
// terminal, labelled june.editor, running `emacsclient -t` on an Emacs daemon of its own (named june). It is Jon's
// Emacs, his config, packages and ~/org, so nothing needs bringing to the clients: the desktop and the phone show that
// terminal through the same /terminal stream as an agent's. A link then opens in its frame with june-open-terminal
// (org/links/june-links.el), with the heading narrowed, as June's GUI frame does; the clients list the frame's buffers
// to switch between (buffers), so it makes no tabs. Closing the frame ends
// the terminal; the daemon and its buffers stay, and the next link starts a terminal again.
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { type AgentSummary, type Herdr, type Run, runProcess } from "./tools/herdr.ts";

export const EDITOR_LABEL = "june.editor";
/** The Emacs daemon's name (emacsclient -s): its own, so Jon's other Emacs daemons keep their frames. */
export const EDITOR_DAEMON = "june";
/** june-links.el beside this daemon, loaded into an Emacs whose installed copy predates june-open-terminal. */
const LISP = fileURLToPath(new URL("../org/links/june-links.el", import.meta.url));

/** The path and search of a file: link as June writes them (file:~/org/x.org::*Heading); undefined otherwise. */
export function fileLink(link: string): { path: string; search: string } | undefined {
	const m = /^file:((?:~\/|\/)[^\u0000-\u001f]*)$/.exec(String(link ?? ""));
	if (!m) return undefined;
	const [path, ...rest] = m[1]!.split("::");
	if (!path || /[\ud800-\udfff]/u.test(m[1]!)) return undefined;
	return { path, search: rest.join("::") };
}

/** The heading an id:UUID link names, by its Org ID, or undefined for any other link. */
export function idLink(link: string): string | undefined {
	return /^id:([0-9A-Za-z][0-9A-Za-z-]{7,63})$/.exec(String(link ?? ""))?.[1];
}

/** A notmuch: or notmuch-search: link's query and mode, or undefined for any other link. */
export function notmuchLink(link: string): { query: string; search: boolean } | undefined {
	const m = /^notmuch(-search)?:(\S[^\u0000-\u001f<>]*)$/.exec(String(link ?? ""));
	if (!m) return undefined;
	const query = m[2]!.trim();
	if (!query || /[\ud800-\udfff]/u.test(query)) return undefined;
	return { query, search: m[1] === "-search" };
}

function shellQuote(s: string): string {
	return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** Run emacsclient -s june -e FORM locally, or on a remote host via SSH when SSH is given. */
function emacsclientArgv(form: string, ssh?: string): string[] {
	if (!ssh) return ["emacsclient", "-s", EDITOR_DAEMON, "-e", form];
	return [
		"ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5",
		"-o", "ControlMaster=auto", "-o", "ControlPersist=60",
		ssh,
		`emacsclient -s ${EDITOR_DAEMON} -e ${shellQuote(form)}`,
	];
}

function loadLispForm(lisp: string | undefined, sym = "june--terminal-keys"): string {
	const q = (s: string) => JSON.stringify(s);
	if (lisp) return `(unless (fboundp '${sym}) (load ${q(lisp)} nil t t))`;
	return `(unless (fboundp '${sym}) (or (require 'june-links nil t) (load "~/src/suderman/june/org/links/june-links.el" nil t t)))`;
}

/**
 * The Lisp that opens PATH at SEARCH, or with PATH undefined only makes sure June's frame is there, or with ID the
 * heading that has that Org ID, or with NOTMUCH a notmuch message/search: all are quoted as Lisp strings (JSON's
 * escapes are Lisp's), never read as code.
 */
export function editForm(
	path: string | undefined,
	search: string,
	lisp: string | undefined = LISP,
	id?: string,
	notmuch?: { query: string; search: boolean },
): string {
	const q = (s: string) => JSON.stringify(s);
	const load = loadLispForm(lisp, notmuch ? "june-open-terminal-notmuch" : "june--terminal-keys");
	const open = notmuch !== undefined
		? `(june-open-terminal-notmuch ${q(notmuch.query)} ${notmuch.search ? "t" : "nil"})`
		: id !== undefined
			? `(june-open-terminal-id ${q(id)})`
			: `(june-open-terminal ${path === undefined ? "nil" : q(path)} ${q(search)})`;
	return `(progn ${load} ${open})`;
}

/**
 * The Lisp that lists the terminal frame's buffers, first showing SWITCH (a buffer's name) or saving the one on show:
 * a buffer's name is only ever a Lisp string, never read as code.
 */
export function buffersForm(switchTo: string | undefined, save: boolean, lisp: string | undefined = LISP, command?: EditorCommand): string {
	const q = (s: string) => JSON.stringify(s);
	const load = loadLispForm(lisp);
	if (command) return `(progn ${load} (june-terminal-command ${q(command)}))`;
	return `(progn ${load} (june-terminal-buffers ${switchTo ? q(switchTo) : "nil"} ${save ? "t" : "nil"}))`;
}

/** The editor toolbar's commands, which june-terminal-commands runs in the terminal frame. */
export const EDITOR_COMMANDS = ["previous", "next", "buffers", "files"] as const;
export type EditorCommand = (typeof EDITOR_COMMANDS)[number];

export type EditorBuffer = { name: string; file: string; modified: boolean; current: boolean };

function isTimeout(error: unknown): boolean {
	const e = error as { timedOut?: boolean; killed?: boolean; code?: unknown; message?: unknown } | null;
	return e?.timedOut === true || e?.killed === true || e?.code === "ETIMEDOUT" || /\btimed out\b/i.test(String(e?.message ?? ""));
}

async function readMinibufferPrompt(herdr: Herdr, host: string, terminal: string): Promise<string> {
	const raw = await herdr.read(host, terminal, 4).catch(() => "");
	const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("[hc]"));
	return (lines.at(-1) ?? "").slice(0, 200);
}

/**
 * The terminal frame's buffers (june-terminal-buffers), after switching to SWITCH, saving the one on show, or running
 * the toolbar's COMMAND there. With SSH, runs emacsclient on that remote host.
 */
export async function buffers(options: { switch?: string; save?: boolean; command?: EditorCommand; run?: Run; lisp?: string; ssh?: string } = {}): Promise<EditorBuffer[]> {
	const run = options.run ?? runProcess;
	const lisp = options.ssh ? (options.lisp ?? "") : (options.lisp ?? LISP);
	let out: string;
	try {
		out = await run(emacsclientArgv(buffersForm(options.switch, options.save === true, lisp, options.command), options.ssh), 10_000);
	} catch (error) {
		if (isTimeout(error)) throw new Error("Emacs did not answer (may be waiting on a minibuffer prompt)");
		const why = String((error as Error & { stderr?: string }).stderr || (error as Error).message).trim().split("\n").pop()!;
		throw new Error(why.replace(/^.*\*ERROR\*:\s*/, "").slice(0, 200) || "Emacs did not answer");
	}
	// emacsclient prints the JSON as a Lisp string, whose escapes are JSON's.
	const rows: unknown = JSON.parse(JSON.parse(out.trim()) as string);
	if (!Array.isArray(rows)) return [];
	return rows.map((r: Record<string, unknown>) => ({ name: String(r.name ?? ""), file: String(r.file ?? ""), modified: r.modified === true, current: r.current === true })).filter((b) => b.name !== "");
}

/** The editor terminals on HOST, as the terminal stream finds what it may attach to. */
export async function editors(herdr: Herdr, host: string): Promise<AgentSummary[]> {
	const live = await herdr.labelled(host, EDITOR_LABEL, "emacs");
	return live.map((t) => ({ host, terminal: String(t.address).replace(`${host}/`, ""), agent: "emacs", status: "", cwd: "" }));
}

export type EditOptions = { run?: Run; waitMs?: number; home?: string; lisp?: string; ssh?: string };

/**
 * Open LINK in the editor terminal on HOST, starting the terminal (and, through emacsclient -a '', the daemon) when
 * there is none; resolves to that terminal once its frame shows the link. An empty LINK (the Editor tab) only brings
 * the terminal up. With SSH, emacsclient runs on HOST over SSH and herdr omits local homedir.
 */
export async function edit(herdr: Herdr, host: string, link: string, options: EditOptions = {}): Promise<{ host: string; terminal: string }> {
	const id = idLink(link);
	const nm = id === undefined ? notmuchLink(link) : undefined;
	const file = link === "" || id !== undefined || nm !== undefined ? { path: undefined, search: "" } : fileLink(link);
	if (!file) throw new Error("Only a file:, id:, or notmuch: link opens in Emacs");
	const run = options.run ?? runProcess;
	let terminal = (await editors(herdr, host))[0]?.terminal;
	const started = terminal === undefined;
	if (terminal === undefined) {
		terminal = await herdr.start(host, ["emacsclient", "-t", "-s", EDITOR_DAEMON, "-a", ""], {
			name: "june-emacs",
			...(options.ssh ? (options.home ? { dir: options.home } : {}) : { dir: options.home ?? homedir() }),
			labels: { [EDITOR_LABEL]: "emacs" },
		});
	}
	const lisp = options.ssh ? (options.lisp ?? "") : (options.lisp ?? LISP);
	const form = editForm(file.path, file.search, lisp, id, nm);
	const callTimeout = started ? 15_000 : 8_000;
	const until = Date.now() + (options.waitMs ?? 45_000);
	for (;;) {
		let why = "";
		let timedOut = false;
		try {
			await run(emacsclientArgv(form, options.ssh), callTimeout);
			return { host, terminal };
		} catch (error) {
			timedOut = isTimeout(error);
			why = String((error as Error & { stderr?: string }).stderr || (error as Error).message).trim().split("\n").pop()!.slice(0, 200);
			// Waiting cannot find a heading Org does not know or install notmuch.
			if (/No Org heading has ID|Notmuch is not available/.test(why)) throw new Error(why.replace(/^\*ERROR\*:\s*/, ""));
		}
		const record = await herdr.terminal(host, terminal).catch(() => undefined);
		if (record && record.state !== "live") {
			const last = (await herdr.read(host, terminal, 6).catch(() => "")).trim().split("\n").slice(-3).join(" ").slice(0, 300);
			throw new Error(`Emacs ended at once${last ? `: ${last}` : ""}`);
		}
		// An already-live Emacs timing out is usually blocked on a minibuffer prompt (e.g. y-or-n-p).
		// On the Editor tab itself (no link), open the terminal anyway so the user can see and answer or cancel it;
		// on a file/ID link, fail fast with the actual prompt line instead of retrying for 45 s.
		if (timedOut && !started) {
			if (link === "") return { host, terminal };
			const prompt = await readMinibufferPrompt(herdr, host, terminal);
			throw new Error(prompt
				? `Emacs is waiting on a prompt (open Editor to answer or press C-g): ${prompt}`
				: "Emacs did not answer (open Editor to check or press C-g)");
		}
		if (Date.now() >= until) throw new Error(`Emacs did not open it: ${why}`);
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
}
