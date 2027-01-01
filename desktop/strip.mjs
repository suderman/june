// The desktop client's logic without Qt: it keeps the folded view, groups it into comic panels, turns June's Markdown into
// the rich text a balloon shows, and reads what the user typed. QML imports it (`import "strip.mjs" as Strip`), and
// test/desktop.test.mjs runs it under Node, so it uses nothing but the language, as far as QML's engine knows it: no
// Array.prototype.at, Object.hasOwn, object spread, or tagged template literals (Qt 6.12's incremental GC sweeps
// ExecutableCompilationUnit::templateObjects without a write barrier).
import { clankerState, harnessName } from "./clankers.mjs";
import { brief, parse } from "./flags.mjs";

/** A fresh copy of the view after `reply`, a `view` reply from the daemon; any other reply returns `view` as it was. */
export function applyView(view, reply) {
	if (reply === null || typeof reply !== "object" || reply.type !== "view") return view;
	if (reply.reset === true) {
		return { items: [...reply.items], state: reply.state ?? view.state, earlier: reply.earlier === true };
	}
	const items = [...view.items];
	for (const change of reply.changes ?? []) {
		if (change.op === "drop") {
			const at = items.findIndex((item) => item.id === change.id);
			if (at >= 0) items.splice(at, 1);
			continue;
		}
		if (change.op !== "put") continue;
		const old = items.findIndex((item) => item.id === change.item.id);
		if (old >= 0) items.splice(old, 1);
		const after = change.after === null ? -1 : items.findIndex((item) => item.id === change.after);
		items.splice(after + 1, 0, change.item);
	}
	return { items, state: reply.state ?? view.state, earlier: view.earlier };
}

export const emptyView = () => ({ items: [], state: { running: false, background: 0, queued: 0, model: "", compacting: false }, earlier: false });

/**
 * A reply's beats: its paragraphs, with short ones joined to the next and a list kept with the line that introduces it,
 * at most four, so a long answer reads as a few balloons rather than one wall or a dozen scraps.
 */
export function beats(text) {
	const paragraphs = text
		.split(/\n\s*\n/)
		.map((p) => p.trim())
		.filter((p) => p !== "");
	const out = [];
	for (const [i, p] of paragraphs.entries()) {
		const last = out[out.length - 1];
		// A list marker still arriving on its own at the end ("1", "1." or "-" while she writes) already counts as a list,
		// so the balloon or panel it would start does not appear for one update and vanish when its words come.
		const list = /^([-*+]|\d+[.)])\s/.test(p) || (i === paragraphs.length - 1 && /^([-*+]|\d+[.)]?)$/.test(p));
		if (last !== undefined && (last.length < 120 || list || /:$/.test(last))) out[out.length - 1] = `${last}\n\n${p}`;
		else out.push(p);
	}
	if (out.length > 4) return [...out.slice(0, 3), out.slice(3).join("\n\n")];
	return out;
}

// About how much a panel holds before an exchange continues in the next panel, in characters of words. The user's
// message counts, and a tool card or a thought counts as a short line, so a panel keeps a fair share of art to words.
const PANEL_BUDGET = 480;
const weightOf = (e) => (e.kind === "user" || e.kind === "worker" ? e.text.length : e.kind === "june" ? e.text.length : e.kind === "burst" ? 60 : 80);

/**
 * The strip's panels, oldest first. Each of the user's messages opens a panel; what June does after it follows in the
 * same panel until a different reply starts or it holds about a panel's worth, then continues in the next panel at one
 * of her balloons, taking the tool calls and thought that lead into that balloon with it. Each panel has one reply's
 * performance and take menu. Private items (detail only) are left out.
 *
 * A panel's elements, in reading order: `user` (their message), `june` (one beat of a reply, `streaming` on the last
 * while she writes), `tools` (consecutive tool calls, drawn as a chip or a status card), `thought` (patter; a panel keeps
 * only its latest), `shown` (what she showed with her show tool: pictures as polaroids, files as cards, on her side),
 * `burst` (a notice, or a reply that failed), and `worker` (a worker's own headline: its clanker joins the panel to
 * say it, `harness` and `state` naming the art; it opens the panel, and June's answer follows in it).
 */
export function panels(items, now = Date.now()) {
	const out = [];
	let current = null;
	const open = (id, carried = []) => {
		current = { id: carried.length > 0 ? carried[0].id : id, user: null, elements: carried };
		out.push(current);
	};
	const weight = () => current.elements.reduce((sum, e) => sum + weightOf(e), 0);
	for (const item of items) {
		if (item.private === true) continue;
		if (item.kind === "user") {
			open(item.id);
			current.user = item;
			// The comic draws the pictures (polaroids) and files (document cards) clipped to the note; the console says
			// them in words.
			current.elements.push({ kind: "user", id: item.id, item, text: noteText(item, false, false), pictures: item.imageCount ?? 0, files: noteFiles(item, now) });
			continue;
		}
		if (item.kind === "worker") {
			open(item.id);
			current.elements.push({ kind: "worker", id: item.id, item, text: item.text, harness: harnessName(item.harness), state: clankerState(item.signal) });
			continue;
		}
		if (current === null) open(item.id);
		if (item.kind === "assistant" && !item.error) {
			// A turn of only tool calls leaves an assistant item with no words: nothing to letter.
			if (item.text.trim() === "" && !item.streaming) continue;
			const parts = [];
			for (const part of item.parts ?? [{ text: item.text }]) {
				if (part.artifact) parts.push(part);
				else for (const text of beats(part.text)) parts.push({ text });
			}
			if (parts.length === 0) parts.push({ text: "" });
			for (const [i, part] of parts.entries()) {
				const text = part.text;
				const lastJune = current.elements.map((e) => e.kind).lastIndexOf("june");
				if (lastJune >= 0 && (current.elements[lastJune].replyId !== item.id || weight() > PANEL_BUDGET)) {
					// The next panel starts with what leads into this balloon: the tools and thought since her last one.
					const carried = current.elements.splice(lastJune + 1);
					open(`${item.id}#${i}`, carried);
				}
				const beat = { kind: "june", id: `${item.id}#${i}`, text, streaming: item.streaming && i === parts.length - 1 };
				if (part.artifact) beat.artifact = { text, language: part.language ?? "text", lines: part.lines ?? null };
				// The face the daemon picked for the reply (expression.ts), once it has settled.
				if (item.expression) beat.expression = item.expression;
				if (item.pose) beat.pose = item.pose;
				beat.replyId = item.id;
				beat.artVersion = item.artVersion ?? "";
				beat.canRestore = (item.takes ?? []).some(t => t.take < item.take);
				beat.canAdvance = (item.takes ?? []).some(t => t.take > item.take);
				if (item.side) beat.side = item.side;
				if (typeof item.expressionAt === "number") beat.expressionAt = item.expressionAt;
				// When she wrote it, for the panel's light (light.mjs).
				if (typeof item.at === "number") beat.at = item.at;
				current.elements.push(beat);
			}
		} else if (item.kind === "tool") {
			const last = current.elements[current.elements.length - 1];
			if (last?.kind === "tools") last.items.push(item);
			else current.elements.push({ kind: "tools", id: item.id, items: [item] });
		} else if (item.kind === "shown") {
			// Several shows in a row, one per call, are one card: their pictures fan together as a note's do.
			const last = current.elements[current.elements.length - 1];
			if (last?.kind === "shown") last.files.push(...shownFiles(item));
			else current.elements.push({ kind: "shown", id: item.id, files: shownFiles(item) });
		} else if (item.kind === "patter") {
			current.elements = current.elements.filter((e) => e.kind !== "thought");
			current.elements.push({ kind: "thought", id: item.id, item });
		} else {
			current.elements.push({ kind: "burst", id: item.id, item });
		}
	}
	return out;
}

/**
 * A tool summary as narration: `key=value` arguments lose their keys, paths keep only their last part, and paging
 * arguments such as offset and limit go.
 */
export function narrate(summary) {
	return summary
		.replace(/\b(?:offset|limit)=\S+/g, "")
		.replace(/\b[a-z_]+=/g, "")
		.replace(/[^\s/]*(?:\/[^\s/]+)*\/([^\s/]+)/g, "$1")
		.replace(/\s+/g, " ")
		.trim();
}

/** One line for a tool's caption box: its summary as narration, and the first line of a failure. */
export function caption(item) {
	const told = item.summary ? narrate(item.summary) : "";
	const summary = `${item.name}${told ? ` · ${told}` : ""}`;
	if (item.status === "error") return `${summary} · failed${item.error ? `: ${item.error}` : ""}`;
	return summary;
}

const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A herdr: link to an agent's session, HOST/AGENT:SESSION[@PANE], as org/bin/herdr-link stamps it. */
const HERDR = /^herdr:[a-z0-9-]+\/[a-z]+:(?:[0-9a-f-]{36}|ses_[0-9A-Za-z]{20,40})(?:@[A-Za-z0-9:]+)?$/;

/**
 * What a link in June's words opens, or null for one a tap leaves alone: "web" for an http or https page, "herdr" for an
 * agent's session, "file" for a file Emacs opens (file:PATH or file:PATH::SEARCH, PATH from ~ or /), "moment" for a
 * moment in June's history the client opens itself (june:at/ENTRY). Links come from the model, so only these, and only
 * ones that open or focus, never run anything.
 */
/** id:UUID, an Org heading by its ID, as src/editor.ts idLink reads it. */
const ID_LINK = /^id:[0-9A-Za-z][0-9A-Za-z-]{7,63}$/;
/** notmuch:QUERY or notmuch-search:QUERY, as src/editor.ts notmuchLink reads it. */
const NOTMUCH_LINK = /^notmuch(-search)?:(\S[^\u0000-\u001f<>]*)$/;

export function linkKind(url) {
	if (/^https?:\/\/[^\s<>"]+$/.test(url)) return "web";
	if (HERDR.test(url)) return "herdr";
	if (/^file:(~\/|\/)[^\n<>"]*$/.test(url)) return "file";
	// An Org heading by its ID: a task's sheet when the boards know it, else Emacs.
	if (ID_LINK.test(url)) return "id";
	if (NOTMUCH_LINK.test(url)) return "notmuch";
	if (momentOf(url) !== undefined) return "moment";
	return null;
}

/**
 * A link marked to open in its external app even where June would show it herself: the task sheet's own Emacs link,
 * which would otherwise open the sheet it is on.
 */
export const EXTERNAL = "external:";
/**
 * A file: link to edit in June's terminal Emacs (src/editor.ts), shown in the embedded terminal: the task sheet's Emacs
 * link and its e key. GUI Emacs is the step out from that terminal, and what opens without it.
 */
export const EDIT = "edit:";

/**
 * The task a file link names, as a board key, or "" when it names none the boards know: a link to an Org heading
 * (file:~/org/FILE::*Title, or *Path/Title, or ::LINE) opens that task's sheet rather than Emacs. FILE is under ~/org, as the
 * boards name files; the search may carry a TODO keyword, a priority or tags, which Org's own search ignores.
 */
export function taskKeyOfLink(url, tasks) {
	// id:UUID names the task whose ID it is; the boards key such a task by it.
	if (ID_LINK.test(String(url ?? ""))) {
		if (!tasks) return "";
		const id = String(url).slice(3);
		if (tasks[`id:${id}`]) return `id:${id}`;
		for (const key in tasks) if (tasks[key]?.id === id) return key;
		return "";
	}
	const m = /^file:(?:~|\/home\/[^/]+|\/root)\/org\/([^:]+\.org)::(\*.+|[1-9]\d*)$/.exec(String(url ?? ""));
	if (!m || !tasks) return "";
	const file = m[1];
	// FILE::LINE, as board.mjs taskLink writes a task's link: the heading on that line.
	if (!m[2].startsWith("*")) {
		for (const key in tasks) if (tasks[key]?.file === file && tasks[key].line === Number(m[2])) return key;
		return "";
	}
	const words = m[2].slice(1).trim().replace(/\s+:[\w@#%:]+:\s*$/, "").replace(/^[A-Z]{2,}\s+/, "").replace(/^\[#[A-Z0-9]\]\s+/, "").trim();
	for (const key in tasks) {
		const t = tasks[key];
		if (!t || t.file !== file || typeof t.title !== "string") continue;
		if (words === t.title || words === (t.path ?? []).concat([t.title]).join("/")) return key;
	}
	return "";
}

/**
 * The task a clanker's report came from, as an id: link, or "" when the boards have none like it: the one its session worked
 * on, and among those, or with no session left on it, the one by its title.
 */
export function taskOfReport(report, tasks) {
	const { session, title } = report ?? {};
	let best = "", most = 0;
	for (const key in tasks ?? {}) {
		const t = tasks[key];
		if (!t || !key.startsWith("id:")) continue;
		const fits = (session && (t.sessions ?? []).some((link) => link.includes(`:${session}`)) ? 2 : 0) + (title && t.title === title ? 1 : 0);
		if (fits > most) { best = key; most = fits; }
	}
	return best;
}

/** The entry id a june:at/ENTRY link names, or undefined for any other link. */
export function momentOf(url) {
	const match = /^june:at\/([1-9]\d{0,15})$/.exec(url);
	return match ? Number(match[1]) : undefined;
}

/**
 * The call that opens a file link in Emacs at its search: june-open in org/links/june-links.el takes the path and
 * search as strings, so they are quoted as Lisp strings (JSON's escapes are Lisp's) and never read as code, and the
 * form goes to the script as $1, never into its text. -r evaluates it in a graphical frame, made if there is none;
 * june-open then shows the link in June's own frame, titled "June Emacs".
 *
 * On Hyprland the frame should cover June's window when the link came from it (the script's parent is June's
 * process), or else sit centred on the workspace in view. A window placed after it maps is drawn at its old size
 * while it grows, so first a rule gives the frame that place for when it maps; once it has, Hyprland moves a frame
 * that was already shown and focuses it, since Emacs cannot take focus from June and would only be marked urgent. An
 * older Hyprland without Lua only focuses it.
 */
export function emacsCall(url) {
	const [path, ...rest] = url.slice("file:".length).split("::");
	const nm = NOTMUCH_LINK.exec(url);
	const open = nm
		? `(june-open-notmuch ${JSON.stringify(nm[2].trim())} ${nm[1] === "-search" ? "t" : "nil"})`
		: ID_LINK.test(url)
			? `(june-open-id ${JSON.stringify(url.slice(3))})`
			: `(june-open ${JSON.stringify(path)} ${JSON.stringify(rest.join("::"))})`;
	const script = [
		`command -v hyprctl >/dev/null && hyprctl eval '${HYPR_PLACE_EMACS[0]}'"$PPID"'${HYPR_PLACE_EMACS[1]}' >/dev/null 2>&1`,
		'emacsclient -r -n --eval "$1" >/dev/null || exit',
		"command -v hyprctl >/dev/null || exit 0",
		"i=0; while [ $i -lt 40 ] && ! hyprctl clients 2>/dev/null | grep -q 'title: June Emacs$'; do sleep 0.05; i=$((i+1)); done",
		`hyprctl eval '${HYPR_SHOW_EMACS[0]}'"$PPID"'${HYPR_SHOW_EMACS[1]}' >/dev/null 2>&1 || hyprctl dispatch focuswindow 'title:^June Emacs$' >/dev/null 2>&1`,
		"exit 0",
	].join("\n");
	return ["sh", "-c", script, "june-open", open];
}

/** Hyprland Lua that finds June's window from the process id given to the function it opens, as `june`. */
const FIND_JUNE = [
	"local june",
	'for _, x in ipairs(hl.get_windows()) do if x.pid == pid and x.mapped and x.title == "June" then june = x end end',
].join(" ");

/**
 * Hyprland Lua, split around the opener's parent process id, that sets where June's Emacs frame maps: June's window's
 * place and size (a rule's move counts from the monitor), or centred at most of the monitor without it. No single
 * quotes.
 */
const HYPR_PLACE_EMACS = [
	[
		"(function(pid)",
		FIND_JUNE,
		'local rule = { name = "june-emacs-place", match = { class = "^emacs$", title = "^June Emacs$" }, float = true }',
		"if june then",
		"local m = june.monitor",
		"rule.workspace = tostring(june.workspace.id)",
		'rule.size = math.floor(june.size.x) .. " " .. math.floor(june.size.y)',
		'rule.move = math.floor(june.at.x - m.x) .. " " .. math.floor(june.at.y - m.y)',
		"else",
		'rule.size = "(monitor_w*0.6) (monitor_h*0.85)"',
		"rule.center = true",
		"end",
		"hl.window_rule(rule)",
		"end)(",
	].join(" "),
	")",
];

/**
 * Hyprland Lua, split around the opener's parent process id, that brings June's Emacs frame to June once it is mapped:
 * onto June's window, at its place and size, so the two overlap exactly, or else centred on the workspace in view; then
 * focuses it. For a frame that just mapped under the rule this changes nothing. No single quotes.
 */
const HYPR_SHOW_EMACS = [
	[
		"(function(pid)",
		'local w = "title:^June Emacs$"',
		FIND_JUNE,
		"local ws = june and june.workspace and june.workspace.id or hl.get_active_workspace().id",
		"hl.dispatch(hl.dsp.window.move({ workspace = tostring(ws), window = w, follow = false }))",
		"if june then",
		"hl.dispatch(hl.dsp.window.resize({ x = june.size.x, y = june.size.y, window = w }))",
		"hl.dispatch(hl.dsp.window.move({ x = june.at.x, y = june.at.y, window = w }))",
		"end",
		"hl.dispatch(hl.dsp.focus({ window = w }))",
		'if not june then local a = hl.get_active_window(); if a and a.title == "June Emacs" then hl.dispatch(hl.dsp.window.center()) end end',
		"end)(",
	].join(" "),
	")",
];

// Org's emphasis, as src/org.ts reads it: a marker after a space or opening punctuation, no space just inside, and
// closing punctuation after, so /home/alex/ stays a path and snake_case_name a name. Plain strings instead of
// String.raw: QV4::ExecutableCompilationUnit::templateObjectAt lacks a GC write barrier in Qt 6.12, so incremental GC
// can sweep cached template objects and crash in QV4::MarkStack::drain.
const PRE = "(^|[\\s('\"{])";
const POST = "(?=[\\s\\-.,:;!?'\")}\\[]|$)";
const span = (marker, inner) => new RegExp(`${PRE}${marker}(${inner})${marker}${POST}`, "g");
const EMPHASIS = [
	["b", span("\\*", "[^\\s*](?:[^*\\n]*[^\\s*])?")],
	["i", span("/", "[^\\s/](?:[^/\\n]*[^\\s/])?")],
	["u", span("_", "[^\\s_](?:[^_\\n]*[^\\s_])?")],
	["s", span("\\+", "[^\\s+](?:[^+\\n]*[^\\s+])?")],
];
const VERBATIM = new RegExp(`${PRE}([=~])((?!\\2)[^\\s](?:[^\\n]*?[^\\s])??)\\2${POST}`, "g");

/**
 * June's Org as Qt rich text for a balloon. *bold* becomes a `stress` span in the display face, /italic/, _underline_
 * and +strike+ their own faces, =verbatim= and ~code~ a `code` span, a #+begin_src block monospaced lines; links,
 * [[url][label]] or [[url]], become anchors when linkKind opens them and their label otherwise; a heading keeps its
 * words, stressed, without its stars. Markdown's **bold**, `code` and [label](url) still read, since a model slips
 * into them. `link` styles a link's words, which Qt otherwise draws in the palette's blue; `codePad` pads code with a
 * space each side, for a code style with a background. Everything else is escaped, so nothing she writes can inject
 * markup.
 */
export function markup(text, style = {}) {
	const stress = style.stress ?? "font-weight:800";
	const code = style.code ?? "font-family:monospace";
	const pad = style.codePad ? "&nbsp;" : "";
	const codeSpan = (body) => `<span style="${code}">${pad}${escape(body)}${pad}</span>`;
	const words = (label) => (style.link ? `<span style="${style.link}">${escape(label)}</span>` : escape(label));
	const faces = { b: [`<span style="${stress}">`, "</span>"], i: ["<i>", "</i>"], u: ["<u>", "</u>"], s: ["<s>", "</s>"] };
	const inline = (line) => {
		// Links and code wait as numbered marks, escaped already, so no emphasis pass reshapes an address or a command.
		const held = [];
		const hold = (html) => `\u0000${held.push(html) - 1}\u0000`;
		const link = (url, label) => (linkKind(url) === null ? hold(escape(label)) : hold(`<a href="${escape(url)}">${words(label)}</a>`));
		let out = line.replace(/[\u0000-\u0002]/g, "");
		out = out.replace(/\[\[([^\]\n]+)\](?:\[([^\]\n]+)\])?\]/g, (_, url, label) => link(url, label ?? url));
		// A file link's search may name a heading with spaces, which June writes in Markdown's form too.
		out = out.replace(/\[([^\]\n]+)\]\((file:[^)\n]+|[^)\s]+)\)/g, (_, label, url) => link(url, label));
		out = out.replace(VERBATIM, (_, pre, _mark, body) => `${pre}${hold(codeSpan(body))}`);
		out = out.replace(/`([^`\n]+)`/g, (_, body) => hold(codeSpan(body)));
		out = out.replace(/\*\*([^*\n]+)\*\*/g, (_, body) => `\u0001b${body}\u0002b`);
		for (const [face, pattern] of EMPHASIS) out = out.replace(pattern, (_, pre, body) => `${pre}\u0001${face}${body}\u0002${face}`);
		return escape(out)
			.replace(/\u0001([bius])/g, (_, f) => faces[f][0])
			.replace(/\u0002([bius])/g, (_, f) => faces[f][1])
			.replace(/\u0000(\d+)\u0000/g, (_, n) => held[Number(n)]);
	};
	const lines = [];
	let block = false;
	// Missing words read as none: a slot changing kind can ask before its words arrive.
	for (const raw of String(text ?? "").split("\n")) {
		if (!block && /^\s*(#\+begin_(src|example)\b|```)/i.test(raw)) block = true;
		else if (block && /^\s*(#\+end_(src|example)\b|```)/i.test(raw)) block = false;
		else if (block) lines.push(`<span style="${code}">${pad}${escape(raw).replace(/^ +/, (lead) => "&nbsp;".repeat(lead.length))}${pad}</span>`);
		else if (/^\s*#\+\w+(:|\s|$)/.test(raw)) continue;
		else {
			const heading = /^(\*+|#{1,6})\s+(.*)$/.exec(raw);
			lines.push(heading ? `${faces.b[0]}${inline(heading[2])}${faces.b[1]}` : inline(raw.replace(/^\s{0,3}>\s+/, "")));
		}
	}
	return lines.join("<br>");
}

const COMMANDS = new Set(["stop", "compact", "status", "reload", "help"]);

/**
 * What the user's balloon asks for: a message to submit, a command, or a refusal shown in place. The desktop client never
 * offers /new: one conversation, and a fresh context is the terminal's to start.
 */
export function readInput(text) {
	const trimmed = text.trim();
	if (trimmed === "") return { kind: "empty" };
	const match = /^\/([a-z]+)(?:\s+([\s\S]*))?$/.exec(trimmed);
	if (match !== null) {
		const name = match[1];
		if (name === "new") return { kind: "refuse", message: "/new belongs to the terminal; the desktop client keeps the one conversation." };
		if (COMMANDS.has(name)) return { kind: "command", name, args: (match[2] ?? "").trim() };
	}
	return { kind: "submit", text };
}

/** A followed task's last signal (the daemon's state.follows) in plain words. */
export const SIGNALS = { AUTO: "queued", waiting: "waiting on another task", scheduled: "scheduled", stalled: "not launched yet", WORK: "in progress", blocked: "its agent needs you", asks: "asks you", reviewing: "in agent review", HOLD: "on hold, waiting outside" };
/** Signals that wait on the user (june-page.mjs). HOLD waits on something outside, not on them. */
export const NEEDS_YOU = ["blocked", "asks"];

/**
 * What the user's note says: their words, and what came with them, a line each, so a picture sent with a word or with
 * none ("look") still shows. `pictures` false leaves the pictures out, for a client that draws them.
 */
export function noteText(item, pictures = true, files = true) {
	const lines = [];
	const words = brief((item.text ?? "").trim());
	if (words) lines.push(words);
	if (pictures && item.imageCount) lines.push(item.imageCount === 1 ? "+ picture" : `+ ${item.imageCount} pictures`);
	if (files) for (const file of item.files ?? []) lines.push(`+ ${file.name}`);
	return lines.join("\n");
}

/** The id of the newest of ITEMS that somebody said, "" for none. */
export function newestSaid(items) {
	for (let i = (items ?? []).length - 1; i >= 0; i--) if (["user", "assistant", "worker"].includes(items[i].kind) && !items[i].private) return String(items[i].id);
	return "";
}

/** What the user said to June in ITEMS, newest first and each once, for Up in the compose bar (keys.mjs recallStep). */
export function youSaid(items, max = 50) {
	const out = [];
	const list = items || [];
	for (let i = list.length - 1; i >= 0 && out.length < max; i--) {
		const item = list[i];
		if (!item || item.kind !== "user" || item.private === true) continue;
		const text = parse(String(item.text ?? "").trim()).text;
		if (text !== "" && out.indexOf(text) < 0) out.push(text);
	}
	return out;
}

// June's inbox keeps a file this long (INBOX_DAYS in src/inbox.ts); after it the daemon no longer serves it.
const INBOX_MS = 30 * 24 * 60 * 60_000;

/**
 * The files a note brought, each with its place in the message (`n`, for the `file/n` path under the hello's
 * `attached`), its name, its size in words, its type ("" when unknown), and whether the inbox has dropped it, which a
 * card shows greyed and closed.
 */
export function noteFiles(item, now = Date.now()) {
	const gone = typeof item.at === "number" && now - item.at > INBOX_MS;
	return (item.files ?? []).map((file, n) => {
		const type = String(file.mimeType ?? "");
		return { n, name: String(file.name ?? ""), size: fileSize(file.size), type, preview: previewKind(type), expired: gone };
	});
}

/**
 * What June showed, each file with the show it came from and its place there (`id` and `n`, for the `<id>/file/<n>`
 * path under the hello's `attached`), name, size, type and how a preview shows it. Her inbox keeps them as it keeps
 * the user's files.
 */
export function shownFiles(item) {
	return (item.files ?? []).map((file, n) => {
		const type = String(file.mimeType ?? "");
		return { id: item.id, n, name: String(file.name ?? ""), size: fileSize(file.size), type, preview: previewKind(type), expired: false };
	});
}

/**
 * How a preview shows a file of `type`: "picture" fitted to the window, "pdf" a page at a time as the daemon renders
 * them, "video" and "audio" in the client's own player, "html" as its page, closed off from everything else (src/page.ts),
 * "text" as its words, or "file", only its name, for anything else. Every preview also offers the browser.
 */
export function previewKind(type) {
	if (type.startsWith("image/")) return "picture";
	if (type === "application/pdf") return "pdf";
	if (type.startsWith("video/")) return "video";
	if (type.startsWith("audio/")) return "audio";
	if (type === "text/html") return "html";
	if (type.startsWith("text/") || type === "application/json") return "text";
	return "file";
}

/** A file's size for a card: 812 B, 14 KB, 3.2 MB. */
export function fileSize(bytes) {
	if (typeof bytes !== "number" || !(bytes >= 0)) return "";
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** The small badge for June's state, or "" when she is idle. */
export function activity(state, linked) {
	if (!linked) return "offline";
	if (state.compacting) return "tidying up";
	if (state.running) return "thinking";
	if (state.background > 0) return state.background === 1 ? "1 brief running" : `${state.background} briefs running`;
	if ((state.following ?? 0) > 0) return state.following === 1 ? "following 1 task" : `following ${state.following} tasks`;
	return "";
}

// Browsing June's history by day. A day is named "YYYY-MM-DD" by the date its morning falls on, as the daemon names it.

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** A day's name for a header, "Tuesday, November 17", with the year when it is not `today`'s. */
export function dayLabel(date, today) {
	const [y, m, d] = date.split("-").map(Number);
	const day = new Date(y, m - 1, d);
	const year = typeof today === "string" && today.slice(0, 4) === date.slice(0, 4) ? "" : `, ${y}`;
	return `${WEEKDAYS[day.getDay()]}, ${MONTHS[m - 1]} ${d}${year}`;
}

/** A local Date as the "YYYY-MM-DD" a calendar cell stands for. */
export function dateKey(date) {
	const pad = (n) => (n < 10 ? `0${n}` : `${n}`);
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The "YYYY-MM-DD" `n` days from `date`, by the local calendar. */
export function shiftDay(date, n) {
	const [y, m, d] = date.split("-").map(Number);
	return dateKey(new Date(y, m - 1, d + n));
}

/**
 * June's week strip in her days lens (Jon, 2026-12-11), built as the desk's: the seven days ending on `end`, each with
 * its weekday, date and up to five dots. The dots say how much was said that day, from the daemon's `days`, or with
 * `hits` (a search's) how many hits it has. `picked` is the day marked; `open` says whether a tap does anything: a day
 * with conversation and today, or while searching a day with hits.
 */
export function weekStrip(days, end, today, picked, hits) {
	const said = new Map(days.map((d) => [d.date, d.count]));
	const searching = Array.isArray(hits);
	const found = new Map();
	if (searching) for (const h of hits) found.set(h.date, (found.get(h.date) ?? 0) + 1);
	const cells = [];
	for (let i = -6; i <= 0; i++) {
		const date = shiftDay(end, i);
		const [y, m, d] = date.split("-").map(Number);
		const count = said.get(date) ?? 0;
		const hitCount = found.get(date) ?? 0;
		cells.push({
			date,
			weekday: WEEKDAYS[new Date(y, m - 1, d).getDay()].slice(0, 3).toUpperCase(),
			day: d,
			dots: searching ? Math.min(5, hitCount) : count > 0 ? Math.min(5, Math.ceil(Math.log2(count + 1))) : 0,
			today: date === today,
			picked: date === picked,
			open: searching ? hitCount > 0 : count > 0 || date === today,
		});
	}
	return cells;
}

/** The week strip's last day once it must show `date`: `end` while it already does, else `date`'s, never past `today`. */
export function weekEnd(end, date, today) {
	if (date <= end && date > shiftDay(end, -7)) return end;
	const ahead = shiftDay(date, 3);
	return ahead > today ? today : ahead;
}

/** `text` as Qt StyledText with each of `query`'s words bold in `color`, the rest escaped and its line breaks kept. */
export function markWords(text, query, color) {
	const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");
	const words = query.trim().split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
	if (words.length === 0) return esc(text);
	return text
		.split(new RegExp(`(${words.join("|")})`, "gi"))
		.map((part, i) => (i % 2 === 1 ? `<font color="${color}"><b>${esc(part)}</b></font>` : esc(part)))
		.join("");
}

/**
 * The day with conversation before (-1) or after (1) `date`, from the daemon's `days`, or null past either end. Today
 * counts as after every day, said or not, so stepping forward always reaches it.
 */
export function stepDay(days, date, direction, today) {
	const dates = days.map((d) => d.date).filter((d) => d !== today);
	if (typeof today === "string") dates.push(today);
	dates.sort();
	if (direction < 0) {
		for (let i = dates.length - 1; i >= 0; i--) if (dates[i] < date) return dates[i];
		return null;
	}
	for (const d of dates) if (d > date) return d;
	return null;
}

/** The id of the panel that shows view item `id`, from panels(), or "" when none does (a private check, say). */
export function panelOf(list, id) {
	for (const panel of list) {
		for (const e of panel.elements) {
			if (e.id === id || e.replyId === id || (e.item && e.item.id === id)) return panel.id;
			if (e.kind === "tools") for (const tool of e.items) if (tool.id === id) return panel.id;
		}
	}
	return "";
}

// Multiple balloons can carry one reply. Offer a single replay in each panel containing it. With CAST, on a screen that
// can speak as others than June, the reports its clankers bring have one too.
export function speechItems(panel, cast) {
	const result = [];
	for (const e of panel.elements) {
		const id = e.kind === "june" ? e.replyId : e.kind === "thought" || (cast && e.kind === "worker") ? e.id : null;
		if (id && !result.some(r => r.id === id)) result.push({ id, label: e.kind === "thought" ? "aside" : e.kind === "worker" ? "report" : "reply" });
	}
	return result;
}
