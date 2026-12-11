// One Org heading's own text, read for a task's page: its planning, properties drawer, LOGBOOK, body, child sections
// and Dialog, so the Task, Dialog and Properties views draw the same source. Plain JavaScript that QML, the phone's
// QuickJS bundle (android/js/june.mjs) and Node all run. It only reads: edits still go through org-edit (see
// src/board-edit.ts), and Org stays the record. The daemon hands over the subtree's text as org_read_task reads it
// (src/tools/org.ts read), with the revision the boards carry, so a page knows when its copy is stale.

import { TASK_STATES } from "./shared/task-states.mjs";
import { stampLabel } from "./board.mjs";

const KEYWORDS = TASK_STATES.open.concat(TASK_STATES.closed);
const HEAD = /^(\*+)[ \t]+(.*?)[ \t]*$/;
const TAGS = /^(.*?)[ \t]+(:[^ \t]+:)$/;
const PLANNING = /^[ \t]*(?:SCHEDULED|DEADLINE|CLOSED):/;
const PLAN_ITEM = /(SCHEDULED|DEADLINE|CLOSED):[ \t]*([<[][^>\]\n]+[>\]])/g;
const DRAWER = /^[ \t]*:([A-Za-z0-9_-]+):[ \t]*$/;
const DRAWER_END = /^[ \t]*:END:[ \t]*$/i;
const PROPERTY = /^[ \t]*:([^:\s]+):(?:[ \t]+(.*?))?[ \t]*$/;
const LOG_STATE = /State[ \t]+"([^"]*)"[ \t]+from[ \t]+"([^"]*)"[ \t]+(\[[^\]]+\])/;
const ITEM = /^([ \t]*)([-+]|[ \t]+\*|\d+[.)])[ \t]+(?:\[([ Xx-])\][ \t]+)?(.*)$/;
const BLOCK = /^[ \t]*#\+begin_([A-Za-z0-9_-]+)(?:[ \t]+(.*))?$/i;
const HERDR = /herdr:[a-z0-9-]+\/[a-z]+:[0-9a-f-]{36}(?:@[A-Za-z0-9:]+)?/g;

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
	if (k && KEYWORDS.indexOf(k[1]) >= 0) { state = k[1]; rest = k[2] ?? ""; }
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
 * The heading in TEXT (its subtree, heading line first), read for its page. Child headings nest by level; the direct
 * child named Dialog is split out as `dialog` (null when there is none), and the properties drawer and LOGBOOK as their
 * own fields, so neither shows again among the sections.
 */
export function readHeading(text) {
	const lines = String(text ?? "").replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n");
	const head = headingLine(lines[0]);
	if (!head) return null;
	const result = { level: head.level, state: head.state, priority: head.priority, title: head.title, tags: head.tags, planning: {}, properties: [], logbook: [], body: [], sections: [], dialog: null, sessions: [] };
	let i = 1;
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
	// LOGBOOK straight after the drawer: the state changes Org logged, newest first as Org writes them.
	if (i < lines.length && /^[ \t]*:LOGBOOK:[ \t]*$/i.test(lines[i])) {
		let j = i + 1;
		const log = [];
		while (j < lines.length && !DRAWER_END.test(lines[j]) && !HEAD.test(lines[j])) {
			const s = LOG_STATE.exec(lines[j]);
			if (s) log.push({ to: s[1], from: s[2], at: s[3] });
			j++;
		}
		if (j < lines.length && DRAWER_END.test(lines[j])) { result.logbook = log; i = j + 1; }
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
	for (const child of root.children) {
		if (result.dialog === null && child.level === head.level + 1 && child.title === "Dialog" && !child.state) {
			result.dialog = parseDialog(dialogText(child));
			result.dialogLine = child.line;
		} else result.sections.push(shape(child));
	}
	const seen = {};
	const links = String(text ?? "").match(HERDR) ?? [];
	for (const link of links) if (!seen[link]) { seen[link] = true; result.sessions.push(sessionOf(link, text)); }
	return result;
}

/** The Dialog section's own text, its children's too, without its heading line. */
function dialogText(section) {
	const out = section.lines.map((l) => l.text);
	for (const c of section.children) out.push("*".repeat(c.level) + " " + c.title, dialogText(c));
	return out.join("\n");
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
		: r.kind === "strike" ? "<s>" + esc(r.text) + "</s>" : r.kind === "underline" ? "<u>" + esc(r.text) + "</u>" : esc(r.text)).join("");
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

/**
 * Org inline markup as runs to draw: plain text, links ([[target][label]], [[target]] and bare http(s) URLs), and
 * =verbatim=, ~code~, *bold*, /italic/, +strike+ and _underline_ by Org's rules for where a marker may sit.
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
		const kind = MARK[s[i]];
		if (kind && pre(s[i - 1]) && s[i + 1] !== undefined && !/\s/.test(s[i + 1])) {
			let j = s.indexOf(s[i], i + 2);
			while (j > 0 && (/\s/.test(s[j - 1]) || !post(s[j + 1]))) j = s.indexOf(s[i], j + 1);
			if (j > 0 && s.slice(i + 1, j).indexOf("\n") < 0) {
				flushPlain();
				const inner = s.slice(i + 1, j);
				if (kind === "verbatim" || kind === "code") push(kind, inner);
				// Emphasis may hold links and other markup; it is drawn as one run of its plain words.
				else push(kind, inlineRuns(inner).map((r) => r.text).join(""));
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

const BOARD_EVENT = /^(Handed to|Resumed with) (\S+) on (\S+) from June's board\.$/;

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

/** A block's text as runs to draw, and its list items' too, all through the blocks of sections and their children. */
/**
 * A link TARGET as the heading's file would follow it: a file: link relative to that file (file:data/..., file:./x,
 * file:../x) starts from DIR, the Org file's folder (the heading read's `dir`), so it opens as any other file link
 * does. Other links, absolute file links, and any link without a DIR are left as they are.
 */
export function fromHeadingFile(target, dir) {
	const t = String(target ?? "");
	const d = String(dir ?? "").replace(/\/+$/, "");
	if (d === "" || !t.startsWith("file:")) return t;
	const path = t.slice("file:".length);
	if (path === "" || path.startsWith("/") || path.startsWith("~")) return t;
	const parts = d.split("/");
	let rest = path;
	for (;;) {
		if (rest.startsWith("./")) rest = rest.slice(2);
		else if (rest.startsWith("../") && parts.length > 1 && parts[parts.length - 1] !== "~" && parts[parts.length - 1] !== "") { parts.pop(); rest = rest.slice(3); }
		else break;
	}
	return "file:" + parts.join("/") + "/" + rest;
}

function withRuns(blocks, dir) {
	const runs = (text) => {
		const r = inlineRuns(text);
		if (dir) for (const run of r) if (run.kind === "link") run.target = fromHeadingFile(run.target, dir);
		return r;
	};
	for (const b of blocks) {
		if (b.kind === "para") b.runs = runs(b.text);
		if (b.kind === "list") for (const item of b.items) item.runs = runs(item.text);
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

function sectionRuns(section, path, dir) {
	section.key = path;
	// Org's own progress cookie, [2/4] or [50%], is drawn from the items themselves.
	section.label = section.title.replace(/[ \t]*\[(?:\d+\/\d+|\d+%)\][ \t]*/g, " ").trim();
	withRuns(section.blocks, dir);
	const stats = checkStats(section.blocks, section.children);
	section.done = stats.done;
	section.all = stats.all;
	section.children.forEach((child, i) => sectionRuns(child, path + "/" + i, dir));
	return section;
}

/**
 * Everything a task's page draws from its heading TEXT, in one call for the phone's QuickJS: readHeading's parts with
 * inline runs on every paragraph, list item and table cell, each section's key (its path of indexes, for keeping what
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
	// The direct child Sessions (with no state) belongs with Dialog in the sessions view, not among the Task view's
	// sections: sessionSection, drawn as Org, and sessionLinks, its links ({ kind: "link", text, target }) in order.
	const at = h.sections.findIndex((s) => s.level === h.level + 1 && s.title === "Sessions" && !s.state);
	h.sessionSection = at >= 0 ? sectionRuns(h.sections.splice(at, 1)[0], "sessions", dir) : null;
	h.sessionLinks = h.sessionSection ? blockLinks(h.sessionSection.blocks) : [];
	h.sections.forEach((s, i) => sectionRuns(s, String(i), dir));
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
