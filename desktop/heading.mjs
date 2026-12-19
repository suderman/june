// One Org heading's own text, read for a task's page: its planning, properties drawer, LOGBOOK, body, child sections
// and what its LOGBOOK says, so the Task, Dialog and Properties views draw the same source. Plain JavaScript that QML, the phone's
// QuickJS bundle (android/js/june.mjs) and Node all run. It only reads: edits still go through org-edit (see
// src/board-edit.ts), and Org stays the record. The daemon hands over the subtree's text as org_read_task reads it
// (src/tools/org.ts read), with the revision the boards carry, so a page knows when its copy is stale.

import { TASK_STATES } from "./shared/task-states.mjs";
import { BOARD_EVENT, fromHeadingFile, mediaRefs, stampLabel, stampWords, threadBlocks } from "./board.mjs";

// Kept here too, where the task page's callers have always found it.
export { fromHeadingFile };

const KEYWORDS = TASK_STATES.open.concat(TASK_STATES.closed);
/** The state WORD names: itself, or the one it is another word for, as in old headings and log lines. */
const taskState = (word) => TASK_STATES.aliases[word] ?? word;
const HEAD = /^(\*+)[ \t]+(.*?)[ \t]*$/;
const TAGS = /^(.*?)[ \t]+(:[^ \t]+:)$/;
const PLANNING = /^[ \t]*(?:SCHEDULED|DEADLINE|CLOSED):/;
// An active Org timestamp in running text, as a calendar entry carries its time: <2026-12-15 Tue 08:30-16:30>.
const ACTIVE_STAMP = /^<\d{4}-\d{2}-\d{2}(?: [^\s>\d][^\s>]*)?(?: \d{1,2}:\d{2}(?:-\d{1,2}:\d{2})?)?(?: [^>\n]*)?>/;
const PLAN_ITEM = /(SCHEDULED|DEADLINE|CLOSED):[ \t]*([<[][^>\]\n]+[>\]])/g;
const DRAWER = /^[ \t]*:([A-Za-z0-9_-]+):[ \t]*$/;
const DRAWER_END = /^[ \t]*:END:[ \t]*$/i;
const PROPERTY = /^[ \t]*:([^:\s]+):(?:[ \t]+(.*?))?[ \t]*$/;
// Only at the start of an entry: words in LOGBOOK may quote a state change.
const LOG_STATE = /^[ \t]*-[ \t]+State[ \t]+"([^"]*)"[ \t]+from[ \t]+"([^"]*)"[ \t]+(\[[^\]]+\])/;
// What was said about a task, an entry a line in its LOGBOOK (org-dispatch--say): `- Who [timestamp]: words`.
const LOG_WORD = /^[ \t]*- ([A-Z][\w-]*(?: [A-Z][\w-]*)?) (\[\d{4}-\d{2}-\d{2}[^\]]*\]): (.*)$/;
const ITEM = /^([ \t]*)([-+]|[ \t]+\*|\d+[.)])[ \t]+(?:\[([ Xx-])\][ \t]+)?(.*)$/;
const BLOCK = /^[ \t]*#\+begin_([A-Za-z0-9_-]+)(?:[ \t]+(.*))?$/i;
// A session is a UUID (Claude, Codex, pi, agy) or OpenCode's ses_ and letters and digits (src/said.ts SESSION_ID).
const HERDR = /herdr:[a-z0-9-]+\/[a-z]+:(?:[0-9a-f-]{36}|ses_[0-9A-Za-z]{20,40})(?:@[A-Za-z0-9:]+)?/g;

/** How the Properties view groups a drawer property: shown on the ticket (AGENT, AGENTS, HOST), an identifier that
 * links and replays depend on, one the workflow writes and checks, or an ordinary setting. Unknown names are settings. */
export function propertyGroup(name) {
	const n = String(name ?? "").toUpperCase();
	if (n === "AGENT" || n === "AGENTS" || n === "HOST") return "ticket";
	if (/^(ID|CUSTOM_ID|DEPENDS|JUNE_REQUEST|JUNE_QUEUE_HASH|PLAN_HASH|PLAN_REQUEST|REVIEW_PARENT|REVIEW_TASK|REVIEW_COMMIT)$/.test(n)) return "identifier";
	if (/^(DISPATCH_|HEADLINE|JUNE_|REVIEW_PHASE$|REVIEW_ROUND$|DEV_REVIEW$|ASKED$|REPEAT_TO_STATE$|SCOPED_DEPLOY|LAST_REPEAT$)/.test(n)) return "managed";
	return "setting";
}

/** Whether a property's value should stay hidden until asked for: a password, secret, token or key by its name. */
export function secretProperty(name) {
	return /(PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|PRIVATE_?KEY|CREDENTIAL)/i.test(String(name ?? ""));
}

/** A heading line: its stars, keyword, priority, title and tags; null when LINE is not a heading. */
export function headingLine(line) {
	const m = HEAD.exec(String(line ?? ""));
	if (!m) return null;
	let rest = m[2];
	let tags = [];
	const t = TAGS.exec(rest);
	if (t) { rest = t[1]; tags = t[2].split(":").filter(Boolean); }
	let state = "";
	const k = /^([A-Z]+)(?:[ \t]+(.*))?$/.exec(rest);
	if (k && KEYWORDS.indexOf(taskState(k[1])) >= 0) { state = taskState(k[1]); rest = k[2] ?? ""; }
	let priority = "";
	const p = /^\[#([A-Z0-9])\](?:[ \t]+(.*))?$/.exec(rest);
	if (p) { priority = p[1]; rest = p[2] ?? ""; }
	return { level: m[1].length, state, priority, title: rest, tags };
}

/**
 * Dialog's list items, `- Who [timestamp]: text`, with indented continuation lines joined to the entry above, as
 * src/board.ts parseDialog reads them for the boards.
 */
export function parseDialog(text) {
	const entries = [];
	for (const line of String(text ?? "").split("\n")) {
		const start = /^- ([A-Z][\w-]*(?: [A-Z][\w-]*)?) (\[[^\]]+\])(?:\s*:)?\s?(.*)$/.exec(line);
		if (start) entries.push({ who: start[1], at: start[2], text: start[3].replace(/^:\s*/, "") });
		else if (line.startsWith("- ")) entries.push({ who: "", at: "", text: line.slice(2) });
		else if (entries.length > 0 && line.trim() !== "") entries[entries.length - 1].text += "\n" + line.trim();
	}
	return entries;
}

/**
 * Body lines as blocks to draw, in order: paragraphs, lists (items with their depth and checkbox, and the subtree line
 * each came from, for a later checkbox edit), source and other blocks, tables, drawers, and fixed-width text.
 * LINES are [{ text, n }] where n counts from the heading line (0).
 */
export function readBlocks(lines) {
	const out = [];
	let para = null;
	const flush = () => { if (para) out.push(para); para = null; };
	for (let i = 0; i < lines.length; i++) {
		const { text, n } = lines[i];
		const block = BLOCK.exec(text);
		if (block) {
			flush();
			const name = block[1].toLowerCase();
			const body = [];
			let j = i + 1;
			const end = new RegExp("^[ \\t]*#\\+end_" + block[1].replace(/[^A-Za-z0-9_-]/g, "") + "[ \\t]*$", "i");
			while (j < lines.length && !end.test(lines[j].text)) body.push(lines[j++].text);
			// An unclosed block is Org's paragraph text, not a block.
			if (j >= lines.length) { para = { kind: "para", text: text.trim(), line: n }; continue; }
			out.push({ kind: name === "src" ? "src" : name === "quote" ? "quote" : "example", lang: name === "src" ? (block[2] ?? "").trim().split(/[ \t]+/)[0] : name, text: body.map(unescapeBlockLine).join("\n"), line: n });
			i = j;
			continue;
		}
		const drawer = DRAWER.exec(text);
		if (drawer && !DRAWER_END.test(text)) {
			let j = i + 1;
			const body = [];
			while (j < lines.length && !DRAWER_END.test(lines[j].text) && !HEAD.test(lines[j].text)) body.push(lines[j++].text);
			if (j < lines.length && DRAWER_END.test(lines[j].text)) {
				flush();
				out.push({ kind: "drawer", name: drawer[1], text: body.join("\n").replace(/\s+$/, ""), line: n });
				i = j;
				continue;
			}
		}
		if (/^[ \t]*\|/.test(text)) {
			flush();
			const rows = [];
			while (i < lines.length && /^[ \t]*\|/.test(lines[i].text)) {
				const row = lines[i].text.trim();
				if (!/^\|-/.test(row)) rows.push(row.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim()));
				i++;
			}
			i--;
			out.push({ kind: "table", rows, line: n });
			continue;
		}
		if (/^[ \t]*:( |$)/.test(text)) {
			flush();
			const body = [];
			while (i < lines.length && /^[ \t]*:( |$)/.test(lines[i].text)) body.push(lines[i++].text.replace(/^[ \t]*: ?/, ""));
			i--;
			out.push({ kind: "example", lang: "", text: body.join("\n"), line: n });
			continue;
		}
		if (/^[ \t]*-{5,}[ \t]*$/.test(text)) { flush(); out.push({ kind: "rule", line: n }); continue; }
		if (/^[ \t]*#\+/.test(text)) { flush(); out.push({ kind: "keyword", text: text.trim(), line: n }); continue; }
		// A comment is Emacs's to show.
		if (/^[ \t]*#( |$)/.test(text)) { flush(); continue; }
		const item = ITEM.exec(text);
		// A star bullet must be indented, or it is a heading.
		if (item && !(item[2].trim() === "*" && item[1] === "")) {
			flush();
			const indent = item[1].replace(/\t/g, "        ").length + (item[2].trim() === "*" ? item[2].length - 1 : 0);
			const check = item[3] === undefined ? null : item[3] === " " ? false : item[3] === "-" ? "partial" : true;
			const entry = { text: item[4], check, depth: 0, indent, ordered: /\d/.test(item[2]), mark: item[2].trim(), line: n };
			const last = out[out.length - 1];
			if (last && last.kind === "list" && last.open) {
				// Depth by indentation against the items already in the list.
				const above = last.items.filter((x) => x.indent < indent);
				entry.depth = above.length ? above[above.length - 1].depth + 1 : 0;
				const same = last.items.filter((x) => x.indent === indent);
				if (same.length) entry.depth = same[same.length - 1].depth;
				last.items.push(entry);
			} else out.push({ kind: "list", ordered: entry.ordered, items: [entry], open: true, line: n });
			continue;
		}
		const last = out[out.length - 1];
		if (text.trim() === "") {
			flush();
			// A list survives one blank line when an item follows; two end it, as in Org.
			if (last && last.kind === "list" && last.open) {
				const next = lines[i + 1];
				if (!next || next.text.trim() === "" || !ITEM.exec(next.text)) last.open = false;
			}
			continue;
		}
		// An indented line under a list item continues it.
		if (!para && last && last.kind === "list" && last.open) {
			const indent = /^[ \t]*/.exec(text)[0].replace(/\t/g, "        ").length;
			const item = last.items[last.items.length - 1];
			if (indent > item.indent) { item.text += "\n" + text.trim(); continue; }
			last.open = false;
		}
		if (para) para.text += "\n" + text.trim();
		else para = { kind: "para", text: text.trim(), line: n };
	}
	flush();
	for (const b of out) if (b.kind === "list") delete b.open;
	return out;
}

/** Org's comma escape in a block: ",*" and ",#+" lines read as "*" and "#+". */
function unescapeBlockLine(line) {
	return line.replace(/^([ \t]*),(\*|#\+)/, "$1$2");
}

/**
 * The heading in TEXT (its subtree, heading line first), read for its page. Child headings nest by level; the properties
 * drawer, LOGBOOK and :SESSIONS: (sessionDrawer, its lines) are their own fields, so none shows in the body. What LOGBOOK records as said is
 * `dialog`, oldest first (null when nothing was), unless WHOLE, as a linked document's reader has it.
 */
export function readHeading(text, whole) {
	const lines = String(text ?? "").replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n");
	const head = headingLine(lines[0]);
	if (!head) return null;
	const result = { level: head.level, state: head.state, priority: head.priority, title: head.title, tags: head.tags, planning: {}, properties: [], logbook: [], body: [], sections: [], dialog: null, sessions: [], sessionDrawer: null };
	let i = 1;
	let words = [];
	let logbookSeen = false;
	if (i < lines.length && PLANNING.test(lines[i])) {
		PLAN_ITEM.lastIndex = 0;
		let m;
		while ((m = PLAN_ITEM.exec(lines[i])) !== null) result.planning[m[1].toLowerCase()] = m[2];
		i++;
	}
	if (i < lines.length && /^[ \t]*:PROPERTIES:[ \t]*$/i.test(lines[i])) {
		let j = i + 1;
		const props = [];
		while (j < lines.length && !DRAWER_END.test(lines[j]) && !HEAD.test(lines[j])) {
			const p = PROPERTY.exec(lines[j]);
			if (p) props.push({ name: p[1], value: p[2] ?? "", group: propertyGroup(p[1]), secret: secretProperty(p[1]) });
			j++;
		}
		if (j < lines.length && DRAWER_END.test(lines[j])) { result.properties = props; i = j + 1; }
	}
	// Then LOGBOOK, the state changes Org logged, newest first as Org writes them, and :SESSIONS:, the agent sessions
	// the dispatcher and org-edit session link (org-dispatch--add-session), each a list item. Org keeps them in that
	// order; either may be missing.
	for (let more = true; more && i < lines.length;) {
		more = false;
		const name = /^[ \t]*:(LOGBOOK|SESSIONS):[ \t]*$/i.exec(lines[i])?.[1].toUpperCase();
		if (!name) break;
		let j = i + 1;
		while (j < lines.length && !DRAWER_END.test(lines[j]) && !HEAD.test(lines[j])) j++;
		if (j >= lines.length || !DRAWER_END.test(lines[j])) break;
		if (name === "LOGBOOK" && !logbookSeen) {
			const log = [];
			const said = [];
			for (let k = i + 1; k < j; k++) {
				const s = LOG_STATE.exec(lines[k]);
				const w = s ? null : LOG_WORD.exec(lines[k]);
				if (s) log.push({ to: taskState(s[1]), from: taskState(s[2]), at: s[3] });
				else if (w) said.unshift({ who: w[1], at: w[2], text: w[3] });
			}
			result.logbook = log;
			words = said;
			logbookSeen = more = true;
		} else if (name === "SESSIONS" && !result.sessionDrawer) {
			result.sessionDrawer = { line: i, lines: [] };
			for (let k = i + 1; k < j; k++) result.sessionDrawer.lines.push({ text: lines[k], n: k });
			more = true;
		}
		if (more) i = j + 1;
	}
	const root = { level: head.level, lines: [], children: [] };
	const stack = [root];
	for (; i < lines.length; i++) {
		const h = headingLine(lines[i]);
		if (h && h.level > head.level) {
			const section = { level: h.level, state: h.state, title: h.title, tags: h.tags, line: i, lines: [], children: [] };
			while (stack.length > 1 && stack[stack.length - 1].level >= h.level) stack.pop();
			stack[stack.length - 1].children.push(section);
			stack.push(section);
		} else stack[stack.length - 1].lines.push({ text: lines[i], n: i });
	}
	const shape = (s) => ({ level: s.level, state: s.state, title: s.title, tags: s.tags, line: s.line, blocks: readBlocks(s.lines), children: s.children.map(shape) });
	result.body = readBlocks(root.lines);
	for (const child of root.children) result.sections.push(shape(child));
	if (!whole && words.length > 0) result.dialog = words;
	const seen = {};
	const links = String(text ?? "").match(HERDR) ?? [];
	for (const link of links) if (!seen[link]) { seen[link] = true; result.sessions.push(sessionOf(link, text)); }
	return result;
}

/** A Herdr session link: its host and harness, and the label an Org link gives it (agent@host/YYYY-MM-DDTHHMM). */
function sessionOf(link, text) {
	const m = /^herdr:([a-z0-9-]+)\/([a-z]+):/.exec(link);
	const escaped = link.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
	const label = new RegExp("\\[\\[" + escaped + "\\]\\[([^\\]]+)\\]\\]").exec(text);
	const when = label ? /(\d{4})-(\d{2})-(\d{2})T(\d{2})(\d{2})/.exec(label[1]) : null;
	return { link, host: m ? m[1] : "", harness: m ? m[2] : "", label: label ? label[1] : "", started: when ? `${when[1]}-${when[2]}-${when[3]} ${when[4]}:${when[5]}` : "" };
}

/** Inline runs (inlineRuns) as Qt's styled text: links as anchors, markup as its tags, newlines as breaks. */
export function runsHtml(runs) {
	const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\n/g, "<br>");
	return (runs ?? []).map((r) => r.kind === "link" ? "<a href=\"" + esc(r.target) + "\">" + esc(r.text) + "</a>"
		: r.kind === "verbatim" || r.kind === "code" ? "<tt>" + esc(r.text) + "</tt>"
		: r.kind === "bold" ? "<b>" + esc(r.text) + "</b>" : r.kind === "italic" ? "<i>" + esc(r.text) + "</i>"
		: r.kind === "strike" ? "<s>" + esc(r.text) + "</s>" : r.kind === "underline" ? "<u>" + esc(r.text) + "</u>"
		: r.kind === "stamp" ? "<b>" + esc(r.text) + "</b>" : esc(r.text)).join("");
}

/**
 * An Org body that is not a task's (a clanker's directives), as rows to draw: each heading in it with its level, then
 * its blocks (readBlocks, with their runs as a task's page has them), in reading order.
 */
export function orgRows(text) {
	const read = readHeading("* body\n" + String(text ?? "").replace(/^(\*+) /gm, "*$1 "));
	if (!read) return [];
	const out = withRuns(read.body).map((block) => ({ kind: "block", block }));
	const walk = (s) => {
		out.push({ kind: "heading", level: s.level - 1, title: s.title });
		for (const block of withRuns(s.blocks)) out.push({ kind: "block", block });
		for (const c of s.children) walk(c);
	};
	for (const s of read.sections) walk(s);
	return out;
}

/** Emphasis of KIND over RUNS, the markup in it, through PUSH: one run of its plain words, or where it holds links, those links as they are with the words around them emphasized. */
function emphasized(kind, runs, push) {
	if (!runs.some((r) => r.kind === "link")) return push(kind, runs.map((r) => r.text).join(""));
	for (const r of runs) if (r.kind === "link") push("link", r.text, r.target); else push(kind, r.text);
}

/**
 * Org inline markup as runs to draw: plain text, links ([[target][label]], [[target]] and bare http(s) URLs),
 * =verbatim=, ~code~, *bold*, /italic/, +strike+ and _underline_ by Org's rules for where a marker may sit, and active
 * timestamps as stamps: their words (stampWords) as text and the Org timestamp as target (Jon, 2026-12-15: a calendar
 * entry showed <2026-12-15 Tue 08:30-16:30> as written).
 */
export function inlineRuns(text) {
	const s = String(text ?? "");
	const runs = [];
	const push = (kind, t, target) => {
		if (t === "") return;
		const last = runs[runs.length - 1];
		if (kind === "text" && last && last.kind === "text") last.text += t;
		else runs.push(target === undefined ? { kind, text: t } : { kind, text: t, target });
	};
	const MARK = { "=": "verbatim", "~": "code", "*": "bold", "/": "italic", "+": "strike", _: "underline" };
	const pre = (c) => c === undefined || /[\s\-('"{]/.test(c);
	const post = (c) => c === undefined || /[\s\-.,;:!?')}"\\]/.test(c);
	let i = 0;
	let plain = "";
	const flushPlain = () => { push("text", plain); plain = ""; };
	while (i < s.length) {
		if (s[i] === "[" && s[i + 1] === "[") {
			const close = s.indexOf("]]", i + 2);
			const body = close > 0 ? s.slice(i + 2, close) : "";
			if (close > 0 && body.indexOf("\n") < 0) {
				const split = body.indexOf("][");
				const target = split >= 0 ? body.slice(0, split) : body;
				const label = split >= 0 ? body.slice(split + 2) : body;
				if (target !== "") { flushPlain(); push("link", label, target); i = close + 2; continue; }
			}
		}
		if ((s.startsWith("http://", i) || s.startsWith("https://", i)) && pre(s[i - 1])) {
			let j = i;
			while (j < s.length && !/[\s<>"\]]/.test(s[j])) j++;
			while (j > i && /[.,;:!?)]/.test(s[j - 1])) j--;
			flushPlain();
			push("link", s.slice(i, j), s.slice(i, j));
			i = j;
			continue;
		}
		if (s[i] === "<") {
			const stamp = ACTIVE_STAMP.exec(s.slice(i, i + 80));
			if (stamp) { flushPlain(); push("stamp", stampWords(stamp[0]), stamp[0]); i += stamp[0].length; continue; }
		}
		const kind = MARK[s[i]];
		if (kind && pre(s[i - 1]) && s[i + 1] !== undefined && !/\s/.test(s[i + 1])) {
			let j = s.indexOf(s[i], i + 2);
			while (j > 0 && (/\s/.test(s[j - 1]) || !post(s[j + 1]))) j = s.indexOf(s[i], j + 1);
			if (j > 0 && s.slice(i + 1, j).indexOf("\n") < 0) {
				flushPlain();
				const inner = s.slice(i + 1, j);
				if (kind === "verbatim" || kind === "code") push(kind, inner);
				else emphasized(kind, inlineRuns(inner), push);
				i = j + 1;
				continue;
			}
		}
		plain += s[i];
		i++;
	}
	flushPlain();
	return runs;
}

/** Checked and checkable items under BLOCKS and CHILDREN, for a section's progress. Only a list's top items count, as
 * Org's own [n/m] cookie counts them; a nested item is part of its parent's progress. */
export function checkStats(blocks, children) {
	let done = 0;
	let all = 0;
	for (const b of blocks ?? []) if (b.kind === "list") for (const item of b.items) if (item.check !== null && item.depth === 0) { all++; if (item.check === true) done++; }
	for (const c of children ?? []) { const s = checkStats(c.blocks, c.children); done += s.done; all += s.all; }
	return { done, all };
}

/**
 * Who wrote a Dialog entry, for drawing it: the user's own words; a workflow notice (a handoff or resume the boards
 * wrote in the user's name, or the dispatcher's); June; or an agent. An agent is a roster clanker when the entry is
 * signed with its name (the dispatcher signs finish notes so), else the harness it names (Pi, Claude), else unnamed:
 * an entry signed "Agent" is never pinned on whoever has the task now. ROSTER is [{ slug, name, harness }].
 */
export function participant(entry, user, roster) {
	const who = String(entry?.who ?? "");
	const text = String(entry?.text ?? "");
	if (who !== "" && who === user) {
		const m = BOARD_EVENT.exec(text.trim());
		if (m) return { kind: "event", event: m[1] === "Handed to" ? "handoff" : "resume", agent: m[2], host: m[3] };
		return { kind: "user", name: who };
	}
	if (who === "Dispatcher") return { kind: "event", event: "dispatcher", name: who };
	if (who === "June") return { kind: "june", name: who };
	const lower = who.toLowerCase();
	const card = (roster ?? []).find((r) => String(r.slug ?? "").toLowerCase() === lower || String(r.name ?? "").toLowerCase() === lower);
	if (card) return { kind: "agent", name: card.name || who, slug: card.slug, harness: card.harness || "other" };
	if (lower === "pi" || lower === "claude" || lower === "codex" || lower === "opencode" || lower === "agy") return { kind: "agent", name: who, slug: "", harness: lower };
	return { kind: "agent", name: who || "Note", slug: "", harness: "other" };
}

/** An Org timestamp's date and time as numbers for ordering, or null. */
function stampParts(stamp) {
	const m = /(\d{4})-(\d{2})-(\d{2})(?: [^\d\]>\s]+)?(?: (\d{1,2}):(\d{2}))?/.exec(String(stamp ?? ""));
	if (!m) return null;
	return { day: `${m[1]}-${m[2]}-${m[3]}`, minute: Number(m[1]) * 535680 + Number(m[2]) * 44640 + Number(m[3]) * 1440 + Number(m[4] ?? 0) * 60 + Number(m[5] ?? 0) };
}

/**
 * Dialog as a thread: date separators, workflow notices, and messages grouped by who wrote them, oldest first. With
 * LOGBOOK, Org's own record of state changes joins as notices at their times; nothing is added that the heading does
 * not already hold. Each message keeps its entry's index (KEY) for folding and its place in the group (FIRST, LAST).
 */
export function dialogThread(entries, logbook, user, roster) {
	const items = (entries ?? []).map((e, index) => ({ e, index, at: stampParts(e.at) }));
	(logbook ?? []).forEach((l, index) => items.push({ log: l, index, at: stampParts(l.at) }));
	// Entries keep their written order; a logged change goes before the first entry written after it.
	const sorted = [];
	const logs = items.filter((x) => x.log).sort((a, b) => (a.at?.minute ?? 0) - (b.at?.minute ?? 0));
	for (const x of items) {
		if (x.log) continue;
		while (logs.length && x.at && logs[0].at && logs[0].at.minute <= x.at.minute) sorted.push(logs.shift());
		sorted.push(x);
	}
	for (const l of logs) sorted.push(l);
	const out = [];
	let day = "";
	let group = null;
	const seen = Object.create(null);
	for (const x of sorted) {
		if (x.at && x.at.day !== day) {
			day = x.at.day;
			// Entries out of written order can come back to a day; each return is its own separator.
			seen[day] = (seen[day] ?? 0) + 1;
			out.push({ kind: "day", day, key: "day:" + day + (seen[day] > 1 ? "#" + seen[day] : "") });
			group = null;
		}
		if (x.log) {
			// Keyed by its place in LOGBOOK: the same change twice in a minute (a move and its undo) is two notices.
			out.push({ kind: "event", event: "state", from: x.log.from, to: x.log.to, at: x.log.at, key: "log:" + x.index });
			group = null;
			continue;
		}
		const who = participant(x.e, user, roster);
		if (who.kind === "event") {
			out.push(Object.assign({ kind: "event", at: x.e.at, text: x.e.text, key: String(x.index) }, who, { kind: "event" }));
			group = null;
			continue;
		}
		const id = who.kind + ":" + (who.slug || who.name);
		const message = { kind: "message", key: String(x.index), who, at: x.e.at, text: x.e.text, first: group === null || group !== id, last: true };
		if (group === id) {
			for (let k = out.length - 1; k >= 0; k--) if (out[k].kind === "message") { out[k].last = false; break; }
		}
		out.push(message);
		group = id;
	}
	return out;
}

/**
 * Which view a task's page opens on: Dialog from an agent's reply or a "needs you" item about a conversation, else
 * Task. A heading without Dialog always opens on Task. LAST is the view the user left this task on, kept for an
 * explicit reopen, which wins only where nothing more meaningful asks.
 */
export function initialView(from, hasDialog, asked, last) {
	if (!hasDialog) return "task";
	if (from === "reply") return "dialog";
	if (from === "needs") return asked ? "dialog" : "task";
	if (from === "reopen" && (last === "task" || last === "dialog" || last === "properties")) return last;
	return "task";
}

/**
 * Blocks with their text as runs to draw, list items' and table cells' too, all through the blocks of sections and
 * their children. READ turns text into runs (a document's, documentPage); without it, Org's, links starting from DIR.
 */
function withRuns(blocks, dir, read) {
	const runs = read ?? ((text) => {
		const r = inlineRuns(text);
		if (dir) for (const run of r) if (run.kind === "link") run.target = fromHeadingFile(run.target, dir);
		return r;
	});
	for (const b of blocks) {
		if (b.kind === "para") { b.runs = runs(b.text); b.media = mediaRefs(b.text, dir); }
		if (b.kind === "quote") b.runs = runs(b.text);
		if (b.kind === "list") for (const item of b.items) { item.runs = runs(item.text); item.media = mediaRefs(item.text, dir); }
		if (b.kind === "table") b.cells = b.rows.map((row) => row.map((cell) => runs(cell)));
	}
	return blocks;
}

/** The links in BLOCKS, in order: paragraphs, list items and table cells alike (plain loops: the desktop's engine lacks flat and flatMap). */
function blockLinks(blocks) {
	const links = [];
	const take = (runs) => { for (const r of runs ?? []) if (r.kind === "link") links.push(r); };
	for (const b of blocks ?? []) {
		if (b.kind === "list") for (const i of b.items) take(i.runs);
		else if (b.kind === "table") for (const row of b.cells ?? []) for (const cell of row) take(cell);
		else take(b.runs);
	}
	return links;
}

/** The first link in a BLOCK, or "". */
export function firstLink(block) {
	return block ? blockLinks([block])[0]?.target ?? "" : "";
}

// Org's own progress cookie, [2/4] or [50%].
const COOKIE = /[ \t]*\[(?:\d+\/\d+|\d+%)\][ \t]*/g;

/**
 * Each of SECTIONS' key under PATH: its titles from the top, a line each, without progress cookies, and a number after a
 * repeated one. By title and not by place, so what the user left open stays so when a worker adds a section above it.
 */
function sectionKeys(sections, path) {
	const seen = {};
	return sections.map((s) => {
		const title = path + s.title.replace(COOKIE, " ").replace(/\s+/g, " ").trim();
		seen[title] = (seen[title] ?? 0) + 1;
		return seen[title] > 1 ? title + "\t" + seen[title] : title;
	});
}

const plain = (runs) => runs.map((r) => r.text).join("");

function sectionRuns(section, key, dir, read) {
	section.key = key;
	// The cookie is drawn from the items themselves, and the title as its words, a link's by its label.
	section.label = plain((read ?? inlineRuns)(section.title.replace(COOKIE, " ").trim()));
	withRuns(section.blocks, dir, read);
	const stats = checkStats(section.blocks, section.children);
	section.done = stats.done;
	section.all = stats.all;
	const keys = sectionKeys(section.children, key + "\n");
	section.children.forEach((child, i) => sectionRuns(child, keys[i], dir, read));
	return section;
}

/**
 * Everything a task's page draws from its heading TEXT, in one call for the phone's QuickJS: readHeading's parts with
 * inline runs on every paragraph, list item and table cell, each section's key (sectionKeys, for keeping what
 * is open) and checklist progress, Dialog as dialogThread's thread with each message's text read into blocks, and
 * planningLabels, each planning stamp in words relative to TODAY (YYYY-MM-DD). USER is the user's name and ROSTER the
 * clankers [{ slug, name, harness }]. DIR, the heading's Org file's folder, is where its relative file: links start
 * (fromHeadingFile). Null when TEXT is not a heading.
 */
export function taskPage(text, user, roster, today, dir) {
	const h = readHeading(text);
	if (!h) return null;
	// Each planning stamp in words beside its Org text, which copying and editing keep using.
	h.planningLabels = {};
	for (const k of Object.keys(h.planning)) h.planningLabels[k] = stampLabel(h.planning[k], today, k) || h.planning[k];
	withRuns(h.body, dir);
	// The first active timestamp in its own text, a calendar entry's time, in words relative to TODAY for under the
	// title: { stamp, label }, or null.
	h.when = null;
	for (const b of h.body) {
		const run = b.kind === "para" ? (b.runs ?? []).find((r) => r.kind === "stamp") : undefined;
		if (run) { h.when = { stamp: run.target, label: stampLabel(run.target, today, "timestamp") }; break; }
	}
	// The :SESSIONS: drawer belongs with what was said in the sessions view, not among the Task view's sections:
	// sessionSection, drawn as Org as a section titled Sessions, and sessionLinks, its links ({ kind: "link", text,
	// target }) in order.
	const drawer = h.sessionDrawer;
	h.sessionSection = drawer ? sectionRuns({ level: h.level + 1, state: "", title: "Sessions", tags: [], line: drawer.line, blocks: readBlocks(drawer.lines), children: [] }, "sessions", dir) : null;
	delete h.sessionDrawer;
	h.sessionLinks = h.sessionSection ? blockLinks(h.sessionSection.blocks) : [];
	const keys = sectionKeys(h.sections, "");
	h.sections.forEach((s, i) => sectionRuns(s, keys[i], dir));
	const all = checkStats(h.body, h.sections);
	h.done = all.done;
	h.all = all.all;
	h.thread = h.dialog === null ? [] : dialogThread(h.dialog, h.logbook, user, roster);
	for (const item of h.thread) {
		if (item.kind !== "message") continue;
		item.blocks = withRuns(readBlocks(String(item.text).split("\n").map((t, n) => ({ text: t, n }))), dir);
		item.words = String(item.text).split(/\s+/).filter(Boolean).length;
		item.links = blockLinks(item.blocks);
	}
	return h;
}

/**
 * The link to read on the sheet when TARGET names an Org or Markdown document (Jon, 2026-12-14: while reviewing he
 * stays on the sheet): file:PATH.org or .md, with what to find in it after ::, or an Org heading's id:. "" for any
 * other link, which goes where it always has.
 */
export function documentLink(target) {
	const t = String(target ?? "").replace(/^file:\/\/(?=\/)/, "file:");
	if (/^id:[0-9A-Za-z][0-9A-Za-z-]{7,63}$/.test(t)) return t;
	return /^file:(?:~\/|\/)[^\n]*?\.(?:org|md|markdown)(?:::.*)?$/i.test(t) ? t : "";
}

/** A document link's file name, for the trail before it is read; "" for an id:. */
export function documentName(link) {
	const path = String(link ?? "").replace(/^file:/, "").replace(/::.*$/, "");
	return /^id:/.test(path) ? "" : path.slice(path.lastIndexOf("/") + 1);
}

/**
 * Where a link in the document at PATH (its folder DIR) goes, as a link the sheet follows: a relative file, Org's
 * *Heading and #id in the same file, and Markdown's path#anchor and #anchor.
 */
function documentTarget(target, path, dir, md) {
	let t = String(target ?? "");
	if (md) {
		if (/^#/.test(t)) return "file:" + path + "::" + t;
		if (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^file:/i.test(t)) return t;
		t = t.replace(/^file:(\/\/(?=\/))?/i, "");
		try { t = decodeURIComponent(t); } catch (e) {}
		const at = t.indexOf("#");
		return fromHeadingFile("file:" + (at > 0 ? t.slice(0, at) + "::" + t.slice(at) : t), dir);
	}
	if (/^[*#]/.test(t)) return "file:" + path + "::" + t;
	if (/^(\.\.?\/|~\/|\/)/.test(t)) t = "file:" + t;
	return fromHeadingFile(t, dir);
}

const MD_INLINE = new RegExp([
	"(`+)([\\s\\S]*?[^`])\\1(?!`)", // 1, 2: code
	"!?\\[((?:[^\\[\\]]|\\[[^\\]]*\\](?:\\([^)]*\\))?)*)\\]\\(\\s*<?([^\\s)>]+)>?(?:\\s+[\"'][^\"']*[\"'])?\\s*\\)", // 3, 4: a link or picture
	"\\*\\*([^\\s*](?:[\\s\\S]*?[^\\s])?)\\*\\*(?!\\*)", // 5: bold
	"__([^\\s_](?:[\\s\\S]*?[^\\s])?)__", // 6
	"~~([^\\s~](?:[\\s\\S]*?[^\\s])?)~~", // 7: struck
	"\\*([^\\s*](?:[^*]*[^\\s*])?)\\*", // 8: italic
	"_([^\\s_](?:[^_]*[^\\s_])?)_", // 9
	"\\\\([\\\\`*_{}\\[\\]()#+.!|<>~-])", // 10: an escape
].join("|"), "gi");

const HTML_TAG = /<\/?(?:p|div|img|a|b|i|strong|em|sub|sup|kbd|details|summary|span|center|picture|source|h[1-6])(?:\s[^>]*)?\/?>/gi;

/** Markdown's inline markup as the runs inlineRuns gives Org's. */
export function markdownRuns(text) {
	const s = String(text ?? "");
	const runs = [];
	const push = (kind, t, target) => {
		if (t === "") return;
		const last = runs[runs.length - 1];
		if (kind === "text" && last && last.kind === "text") last.text += t;
		else runs.push(target === undefined ? { kind, text: t } : { kind, text: t, target });
	};
	// Plain words, their bare URLs made links, a <br> a break and other tags left out: on their own, since in one pattern
	// with the rest Qt's engine misses them.
	const words = (raw) => {
		const t = raw.replace(/<br\s*\/?>/gi, "\n").replace(HTML_TAG, "");
		const url = /<(https?:[^>\s]+)>|https?:\/\/[^\s<>"\]]+/g;
		let from = 0;
		let m;
		while ((m = url.exec(t)) !== null) {
			const found = m[1] ?? m[0].replace(/[.,;:!?)]+$/, "");
			push("text", t.slice(from, m.index));
			push("link", found, found);
			from = url.lastIndex = m.index + (m[1] === undefined ? found.length : m[0].length);
		}
		push("text", t.slice(from));
	};
	const re = new RegExp(MD_INLINE.source, "gi");
	let from = 0;
	let m;
	while ((m = re.exec(s)) !== null) {
		const at = m.index;
		// snake_case and 2*3*4 are words, not emphasis.
		const word = (c) => c !== undefined && /[\w]/.test(c);
		if ((m[6] ?? m[8] ?? m[9]) !== undefined && (word(s[at - 1]) || word(s[at + m[0].length]))) { re.lastIndex = at + 1; continue; }
		words(s.slice(from, at));
		if (m[2] !== undefined) push("code", m[2].replace(/^ (.*) $/, "$1"));
		else if (m[4] !== undefined) push("link", plain(markdownRuns(m[3])) || m[4], m[4]);
		else if ((m[5] ?? m[6]) !== undefined) emphasized("bold", markdownRuns(m[5] ?? m[6]), push);
		else if (m[7] !== undefined) emphasized("strike", markdownRuns(m[7]), push);
		else if ((m[8] ?? m[9]) !== undefined) emphasized("italic", markdownRuns(m[8] ?? m[9]), push);
		else if (m[10] !== undefined) push("text", m[10]);
		from = re.lastIndex = at + m[0].length;
	}
	words(s.slice(from));
	return runs;
}

/** A Markdown TEXT as readHeading reads Org's: { title, body, sections }, in the same blocks; title "" when it has none. */
function readMarkdown(text) {
	let lines = String(text ?? "").split("\n");
	const body = [];
	// Front matter, as skills have it, folds away as a drawer does.
	if (lines[0]?.trim() === "---") {
		const end = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(l));
		if (end > 0) { body.push({ kind: "drawer", name: "front matter", text: lines.slice(1, end).join("\n"), line: 0 }); lines = lines.slice(end + 1); }
	}
	const refs = {};
	let fence = "";
	const out = [];
	for (const line of lines) {
		const mark = /^\s*(```|~~~)/.exec(line);
		if (mark) { if (fence === "") fence = mark[1]; else if (fence === mark[1]) fence = ""; out.push(line); continue; }
		if (fence !== "") { out.push(line); continue; }
		const ref = /^\s{0,3}\[([^\]^]+)\]:\s+<?(\S+?)>?(?:\s+["'(].*)?$/.exec(line);
		if (ref) { refs[ref[1].toLowerCase()] = ref[2]; continue; }
		// A heading underlined with === or ---.
		const under = /^\s{0,3}(=+|-{2,})\s*$/.exec(line);
		const above = out[out.length - 1] ?? "";
		if (under && above.trim() !== "" && !/^\s*([-+*>|#]|\d+[.)]\s)/.test(above)) { out[out.length - 1] = (under[1][0] === "=" ? "# " : "## ") + above.trim(); continue; }
		out.push(line);
	}
	const named = (t) => Object.keys(refs).length === 0 ? t : t.replace(/\[([^\]\n]+)\](?:\[([^\]\n]*)\])?(?![(:\[])/g, (all, label, ref) => {
		const url = refs[(ref || label).toLowerCase()];
		return url === undefined ? all : "[" + label + "](" + url + ")";
	});
	const root = { level: 0, blocks: body, children: [] };
	const stack = [root];
	for (const b of threadBlocks(out.join("\n").replace(/<!--[\s\S]*?-->/g, ""), false)) {
		if (b.kind === "heading") {
			const section = { level: b.level, state: "", title: named(b.text), tags: [], line: 0, blocks: [], children: [] };
			while (stack.length > 1 && stack[stack.length - 1].level >= b.level) stack.pop();
			stack[stack.length - 1].children.push(section);
			stack.push(section);
			continue;
		}
		const to = stack[stack.length - 1].blocks;
		if (b.kind === "list") to.push({ kind: "list", ordered: b.items.some((x) => x.ordered), line: 0, items: b.items.map((x) => ({ text: named(x.text), check: x.check === "" ? null : x.check === "part" ? "partial" : x.check === "done", depth: x.depth - 1, indent: x.indent, ordered: x.ordered, mark: x.ordered ? x.mark : "•", line: 0 })) });
		else if (b.kind === "table") to.push({ kind: "table", rows: b.head.concat(b.rows).map((r) => r.map(named)), line: 0 });
		else if (b.kind === "code") to.push({ kind: "src", lang: b.lang, text: b.text, line: 0 });
		// A document is hard-wrapped more often than it quotes a draft, so its quotes are joined as paragraphs are.
		else to.push(b.kind === "rule" ? { kind: "rule", line: 0 } : { kind: b.kind, text: named(b.kind === "quote" ? b.text.replace(/\n+/g, " ") : b.text), line: 0 });
	}
	// One heading over everything is the document's title, not a section to open.
	if (root.children.length === 1 && root.blocks.every((b) => b.kind === "drawer")) {
		const top = root.children[0];
		return { title: top.title, body: root.blocks.concat(top.blocks), sections: top.children };
	}
	return { title: "", body: root.blocks, sections: root.children };
}

/** Longer than this, a document opens with its sections folded, as its own contents page. */
const DOCUMENT_OPEN = 24000;

/**
 * A linked document for the sheet's desk, from the daemon's `document` REPLY: { title, state, name, path, note, done,
 * all, body, sections, start }, the body and sections as a task's page has them (taskPage), and START the keys of the
 * sections it opens with. Its links start from its own folder, and the ones to its own headings name its file. What
 * Org keeps for itself (settings lines, property and log drawers) is left out; Emacs shows it.
 */
export function documentPage(reply) {
	const md = reply?.format === "md";
	const path = String(reply?.path ?? "");
	const dir = String(reply?.dir ?? "");
	const text = String(reply?.text ?? "");
	const name = documentName("file:" + path);
	const inline = md ? markdownRuns : inlineRuns;
	const runs = (t) => {
		const r = inline(t);
		for (const run of r) if (run.kind === "link") run.target = documentTarget(run.target, path, dir, md);
		return r;
	};
	let title = "";
	let state = "";
	let read;
	if (md) { read = readMarkdown(text); title = read.title; }
	else {
		const heading = reply?.line !== undefined && reply?.line !== null;
		// A whole file reads as one heading over its own, each a level down.
		read = readHeading(heading ? text : "* file\n" + text.replace(/^(\*+) /gm, "*$1 "), true) ?? { body: [], sections: [] };
		if (heading) { title = read.title ?? ""; state = read.state ?? ""; }
		else title = (/^[ \t]*#\+title:[ \t]*(.+?)[ \t]*$/im.exec(text) ?? [])[1] ?? "";
		const kept = (b) => !(b.kind === "keyword" && !/^#\+caption:/i.test(b.text)) && !(b.kind === "drawer" && /^(properties|logbook)$/i.test(b.name));
		const tidy = (s) => { s.blocks = s.blocks.filter(kept); s.children.forEach(tidy); };
		read.body = read.body.filter(kept);
		read.sections.forEach(tidy);
	}
	withRuns(read.body, dir, runs);
	const keys = sectionKeys(read.sections, "");
	read.sections.forEach((s, i) => sectionRuns(s, keys[i], dir, runs));
	const start = [];
	const open = (s) => { start.push(s.key); s.children.forEach(open); };
	if (text.length <= DOCUMENT_OPEN) read.sections.forEach(open);
	else if (read.sections.length === 1) start.push(read.sections[0].key);
	const all = checkStats(read.body, read.sections);
	const missing = reply?.missing ? "“" + String(reply.missing).replace(/^[*#]/, "") + "” is not in " + name + " now; this is all of it." : "";
	return {
		title: plain(inline(title.replace(COOKIE, " ").trim())) || name, state, name, path, done: all.done, all: all.all,
		note: [missing, reply?.outlined ? "Too long to show whole: pick a heading." : ""].filter(Boolean).join(" "),
		body: read.body, sections: read.sections, start,
	};
}

/** Where a link goes, in a few words: the heading it names, else its file, for the trail and the history menus. */
export function linkName(link) {
	const heading = /::\*(.+)$/.exec(String(link ?? ""));
	if (heading) return heading[1].split("/").pop().trim();
	return documentName(link) || "a linked heading";
}

/**
 * The documents read on a sheet's desk, one inside another (Jon, 2026-12-14: "multiple levels of linked org documents"),
 * kept as one string so a window's place and the phone's saved state hold it as they are: "" when the desk shows its
 * task, else { from, docs } with the tab the first link was followed from and each { link, host }, the newest last.
 */
export function trailOf(trail) {
	try {
		const t = JSON.parse(String(trail || "{}"));
		return { from: t.from === "dialog" ? "dialog" : "task", docs: Array.isArray(t.docs) ? t.docs.filter((d) => d && typeof d.link === "string") : [] };
	} catch (e) {
		return { from: "task", docs: [] };
	}
}

/** TRAIL a level deeper, at LINK, looked for first on HOST; FROM is the tab it was followed from. The same link again is the same level. */
export function trailInto(trail, link, host, from) {
	const t = trailOf(trail);
	const last = t.docs[t.docs.length - 1];
	if (last && last.link === link) return String(trail);
	return JSON.stringify({ from: t.docs.length > 0 ? t.from : from, docs: t.docs.concat([{ link, host: host || "" }]) });
}

/** TRAIL one level back; "" once that is the task. */
export function trailBack(trail) {
	const t = trailOf(trail);
	return t.docs.length < 2 ? "" : JSON.stringify({ from: t.from, docs: t.docs.slice(0, -1) });
}

/** A table block's CELLS (withRuns) as rich text, its lines in EDGE and its links in LINK (#rrggbb colours): its first row bold, cells wrapping. */
export function tableHtml(cells, edge, link) {
	const hex = (c) => /^#[0-9a-f]{6}$/i.test(String(c ?? ""));
	const colour = hex(edge) ? "; border-color:" + edge : "";
	const inked = (html) => hex(link) ? html.replace(/<a href=/g, "<a style=\"color:" + link + "\" href=") : html;
	const row = (r, tag) => "<tr>" + r.map((c) => "<" + tag + " align=\"left\" valign=\"top\">" + inked(runsHtml(c)) + "</" + tag + ">").join("") + "</tr>";
	return "<table border=\"1\" cellspacing=\"0\" cellpadding=\"5\" style=\"border-collapse:collapse; border-style:solid" + colour + "\">" + (cells ?? []).map((r, i) => row(r, i === 0 ? "th" : "td")).join("") + "</table>";
}
