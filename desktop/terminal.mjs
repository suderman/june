// The desktop terminal's switcher: the agents the board lists, as the phone's Terminal page offers them
// (android/.../TerminalPage.kt agentsOf and sortAgents). Pure, so node tests it.

/** Herdr numbers terminals in base 36 after a "t" (t8t, then t12z), so their text sorts out of order. */
export function terminalOrder(terminal) {
	const n = parseInt(String(terminal ?? "").replace(/^t/, ""), 36);
	return Number.isNaN(n) ? -1 : n;
}

// Working and blocked first; the rest by when each last did something. "done" only means a turn ended, so an agent
// waiting for a reply says it too, and it is no reason to sink a live session below old runs.
const RANK = { working: 0, blocked: 1 };

/**
 * Every worker on the agents board with a host and terminal: `target` ({host, terminal, link}) to stream it, `name` (its
 * roster name, else its harness, capitalized), `detail` (harness when named, and host/terminal), `status`, `folder` (the
 * last part of its directory), `title` and `changedAt`.
 */
export function terminalAgents(board) {
	// A list-like, not only an Array: in the desktop the board can reach QML as a sequence that Array.isArray refuses.
	const workers = typeof board?.workers?.length === "number" ? Array.from(board.workers) : [];
	const agents = [];
	for (const w of workers) {
		if (!w || typeof w.host !== "string" || typeof w.terminal !== "string" || !w.host || !w.terminal) continue;
		const roster = typeof w.rosterAgent === "string" ? w.rosterAgent : "";
		const harness = typeof w.agent === "string" ? w.agent : "";
		const name = roster || harness;
		agents.push({
			target: { host: w.host, terminal: w.terminal, link: typeof w.herdrLink === "string" && w.herdrLink.startsWith("herdr:") ? w.herdrLink : "" },
			name: name ? name[0].toUpperCase() + name.slice(1) : w.terminal,
			detail: [roster && harness ? harness : "", `${w.host}/${w.terminal}`].filter(Boolean).join(" · "),
			status: typeof w.status === "string" ? w.status : "",
			folder: typeof w.cwd === "string" ? w.cwd.replace(/\/+$/, "").split("/").pop() : "",
			title: typeof w.title === "string" ? w.title : "",
			session: typeof w.session === "string" ? w.session : "",
			task: typeof w.taskKey === "string" ? w.taskKey : "",
			changedAt: Number(w.changedAt) || 0,
		});
	}
	return agents.sort((a, b) =>
		(RANK[a.status] ?? 2) - (RANK[b.status] ?? 2) ||
		b.changedAt - a.changedAt ||
		terminalOrder(b.target.terminal) - terminalOrder(a.target.terminal) ||
		a.target.host.localeCompare(b.target.host));
}

/** Keep the session picker's latest-first order for the heads and task stepping. The floor supplies the badges and task details. */
export function floorAgents(agents, floor) {
	const at = {};
	const put = (key, mood, entry) => { if (key && !(key in at)) at[key] = { mood, entry }; };
	const list = (x) => (typeof x?.length === "number" ? Array.from(x) : []);
	for (const need of list(floor?.needs)) {
		if (need.kind === "blocked") put(String(need.key).replace(/^blocked\|/, ""), "alert", need);
		else if (need.task) put("task:" + need.task, "alert", need);
	}
	for (const w of list(floor?.working)) put(w.key, "work", w);
	for (const w of list(floor?.idle)) put(w.key, "rest", w);
	const placeOf = (a) => at[`${a.target.host}|${a.target.terminal}`] ?? (a.task ? at["task:" + a.task] : undefined);
	return pickAgents(agents, "").map((a) => {
		const p = placeOf(a);
		const e = p?.entry ?? {};
		return Object.assign({}, a, {
			mood: p ? p.mood : a.status === "working" ? "work" : a.status === "blocked" ? "alert" : "rest",
			// Its task has a question open, which the floor has under needs you though the session rests.
			asks: at["task:" + a.task]?.entry.kind === "asks",
			mark: p?.mood === "alert" ? e.mark ?? "!" : a.status === "blocked" ? "!" : "",
			harness: typeof e.harness === "string" && e.harness ? e.harness : "other",
			state: typeof e.state === "string" ? e.state : "",
			taskTitle: a.task ? (typeof e.title === "string" ? e.title : a.title) : "",
			project: typeof e.project === "string" ? e.project : "",
		});
	});
}

/**
 * The terminal page's session picker: AGENTS (floorAgents) whose name, harness and place, folder, terminal title, task
 * or project hold every word of QUERY, ignoring case, the most recently changed first (Jon, 2026-12-10: a light filter
 * over a long list, not a search of each session's scrollback).
 */
export function pickAgents(agents, query) {
	return matching(agents, query).sort((a, b) => (b.changedAt || 0) - (a.changedAt || 0));
}

/** Those of AGENTS that hold every word of QUERY, in the order they came. */
export function matching(agents, query) {
	const words = String(query || "").toLowerCase().split(/\s+/).filter((w) => w !== "");
	const list = typeof agents?.length === "number" ? Array.from(agents) : [];
	return list.filter((a) => {
		const hay = [a.name, a.detail, a.folder, a.title, a.taskTitle, a.project].filter((x) => typeof x === "string").join(" ").toLowerCase();
		return words.every((w) => hay.indexOf(w) >= 0);
	});
}

/** The Emacs BUFFERS whose name or file holds every word of QUERY. */
export function matchingBuffers(buffers, query) {
	const words = String(query || "").toLowerCase().split(/\s+/).filter((w) => w !== "");
	return (buffers ? Array.from(buffers) : []).filter((b) => words.every((w) => (b.name + " " + (b.file ?? "")).toLowerCase().includes(w)));
}

/** The first COUNT of BUFFERS, with the one on show wherever it stands, so none moves as another is chosen. */
export const fewBuffers = (buffers, count) => buffers.filter((b, i) => i < count || b.current);

const GROUPS = [["alert", "Needs you", "needs you"], ["work", "At work", "at work"], ["rest", "Resting", "resting"]];

/** AGENTS (floorAgents) as the terminal page's list has them: those that need the user, those at work, the rest; none empty. */
export function terminalGroups(agents) {
	const list = agents ? Array.from(agents) : [];
	return GROUPS.map(([mood, title, words]) => ({ mood, title, words, agents: list.filter((a) => (a.mark ? "alert" : a.mood) === mood) })).filter((g) => g.agents.length > 0);
}
/** AGENTS in that order. */
export const inGroups = (agents) => [].concat(...terminalGroups(agents).map((g) => g.agents));

/**
 * The few of AGENTS that the terminal's icon lists when held (NavBar.qml, the phone's TabLists.kt): the first COUNT in the
 * list's order, with a TITLE and a DETAIL of what each is on and how it stands.
 */
export function fewSessions(agents, now, count = 5) {
	return inGroups(agents).slice(0, count).map((agent) => ({
		agent,
		title: agent.name,
		detail: [agent.taskTitle || agent.title || agent.folder || "no task", agent.mark === "?" ? "asks" : agent.mark ? "stuck" : ago(agent.changedAt, now)].filter(Boolean).join(" · "),
	}));
}

/** What the list's head says of GROUPS: "1 needs you, 3 at work", or how many rest when that is all. */
export function terminalTally(groups) {
	const live = groups.filter((g) => g.mood !== "rest");
	return (live.length ? live : groups).map((g) => `${g.agents.length} ${g.mood === "alert" && g.agents.length > 1 ? "need you" : g.words}`).join(", ");
}

/**
 * What to say before ending AGENT's session (floorAgents), or "" for one that goes at once: at rest, asking nothing, and
 * with a task to find its conversation by.
 */
export function endWarning(agent) {
	const why = agent?.mark || agent?.asks || agent?.mood === "alert" ? "It is waiting on you." : agent?.mood === "work" ? "It is at work." : "";
	const lost = agent?.task ? "" : "It has no task, so its conversation will be harder to find again.";
	return [why, lost].filter(Boolean).join(" ");
}

/** Whether AGENT is the one TARGET names: by session link when it has one, else by host and terminal. */
export function isTarget(agent, target) {
	if (!agent || !target) return false;
	if (target.link && (agent.target.link === target.link || (agent.session && target.link.includes(":" + agent.session)))) return true;
	return Boolean(target.terminal) && agent.target.host === target.host && agent.target.terminal === target.terminal;
}

/** How long ago, briefly: "now", "5 min", "3 h", "2 d" as the boards say it; "" when unknown. */
export function ago(changedAt, now) {
	if (!(changedAt > 0)) return "";
	const s = Math.max(0, Math.floor((now - changedAt) / 1000));
	return s < 60 ? "now" : s < 3600 ? `${Math.floor(s / 60)} min` : s < 86400 ? `${Math.floor(s / 3600)} h` : `${Math.floor(s / 86400)} d`;
}

/**
 * The link in TEXT, the run of characters Ctrl+click found in the terminal (or an OSC 8 hyperlink's URI), as a link
 * June opens (strip.mjs linkKind): a web page, a herdr: session, a june: moment, or a file, given as file: or as a
 * path from / or ~ (a trailing :LINE or :LINE:COL is dropped). Markdown's [words](url) gives its url. Punctuation that
 * ends a sentence, and a closing bracket the link did not open, are not part of it. Null when TEXT holds none.
 */
export function linkIn(text) {
	const s = String(text ?? "").trim();
	let m = /(?:https?:\/\/|herdr:|june:|file:)[^\s<>"'`]+/.exec(s);
	let link = m ? m[0] : "";
	if (!link) {
		m = /(?:^|[\s(\[{"'`])((?:~\/|\/)[^\s<>"'`]*[^\s<>"'`.,;:!?)\]}])/.exec(s) ?? /^((?:~\/|\/)[^\s<>"'`]+)/.exec(s);
		if (!m || m[1] === "/" || m[1] === "~/") return null;
		link = "file:" + m[1];
	}
	// Sentence punctuation, then closing brackets with no opening one inside.
	for (;;) {
		const before = link;
		link = link.replace(/[.,;:!?]+$/, "");
		for (const [open, close] of [["(", ")"], ["[", "]"], ["{", "}"]]) {
			while (link.endsWith(close) && link.split(close).length > link.split(open).length) link = link.slice(0, -1);
		}
		if (link === before) break;
	}
	if (link.startsWith("file:")) link = link.replace(/:\d+(?::\d+)?$/, "");
	return /^(?:https?:\/\/.+|herdr:.+|june:.+|file:(?:~\/|\/).*)$/.test(link) ? link : null;
}

/**
 * The longest whole length up to LENGTH that is whole in physical pixels too, at RATIO of them to one: at 1.15 a
 * multiple of 20, at a whole ratio LENGTH itself. Where none is near, the one that comes closest.
 */
export function wholeLength(length, ratio) {
	const top = Math.max(0, Math.floor(length));
	let best = top;
	let off = 1;
	for (let n = top; n >= 0 && n > top - 24; n--) {
		const miss = Math.abs(n * ratio - Math.round(n * ratio));
		if (miss < off - 0.01) { best = n; off = miss; }
		if (miss < 0.02) break;
	}
	return best;
}

// OSC 52 for the regular clipboard (c or default), split anywhere across live frames.
// Return null while waiting, an empty array to reject, or the base64 bytes for Qt.atob.
export function clipboardReader() {
	const prefix = "\x1b]52;";
	let matched = 0;
	const body = [];
	return bytes => {
		for (const byte of bytes) {
			if (matched < prefix.length) {
				matched = byte === prefix.charCodeAt(matched) ? matched + 1 : byte === 27 ? 1 : 0;
				continue;
			}
			const c = String.fromCharCode(byte);
			if (c === "\x07" || (c === "\\" && body[body.length - 1] === "\x1b")) {
				if (c === "\\") body.pop();
				const match = /^c?;([A-Za-z0-9+/]+={0,2})$/.exec(body.join(""));
				if (!match || match[1].length % 4 === 1 || (match[1].endsWith("=") && match[1].length % 4 !== 0)) return new Uint8Array();
				return Uint8Array.from(match[1], ch => ch.charCodeAt(0));
			}
			if (body.length >= 1024 * 1024) return new Uint8Array();
			body.push(c);
		}
		return null;
	};
}

// Private OSC 6973 commands from June's terminal Emacs (june-links.el):
//   ESC ] 6973 ; leave BEL
//   ESC ] 6973 ; preview ; [@host:]<percent-encoded-path> BEL
// Accepts BEL or ST (ESC \), handles arbitrary chunk splits, and returns all commands in BYTES.
export function juneOscReader() {
	const prefix = "\x1b]6973;";
	let matched = 0;
	let body = [];
	const decode = raw => {
		try { return decodeURIComponent(raw); } catch (e) { return raw; }
	};
	return bytes => {
		const events = [];
		for (let i = 0; i < bytes.length; i++) {
			const byte = bytes[i];
			if (matched < prefix.length) {
				matched = byte === prefix.charCodeAt(matched) ? matched + 1 : byte === 27 ? 1 : 0;
				continue;
			}
			if (byte === 0x07 || (byte === 0x5c && body.length > 0 && body[body.length - 1] === 0x1b)) {
				if (byte === 0x5c) body.pop();
				const text = String.fromCharCode.apply(null, body);
				matched = 0;
				body = [];
				if (text === "leave") {
					events.push({ kind: "leave" });
				} else if (text.startsWith("preview;")) {
					const payload = text.slice("preview;".length);
					const at = /^@([\w.-]{1,64}):(.+)$/.exec(payload);
					const host = at ? at[1] : "";
					const path = decode(at ? at[2] : payload);
					if (path) events.push({ kind: "preview", host, path });
				} else if (text.startsWith("evidence;")) {
					const m = /^evidence;(\d{1,9});(.+)$/.exec(text);
					if (m) {
						const line = Number(m[1]);
						const path = decode(m[2]);
						if (line > 0 && path) events.push({ kind: "evidence", line, path });
					}
				}
				continue;
			}
			if (body.length >= 4096) { matched = 0; body = []; continue; }
			body.push(byte);
		}
		return events;
	};
}

/**
 * A message's Markdown as the plain words a terminal shows, on the agent's own lines: quote and heading marks, fences
 * and inline marks gone, bullets and numbers kept, code as it is. With URLS a link also keeps its address.
 */
export function plainWords(markdown, urls) {
	const out = [];
	let fence = "";
	for (const raw of String(markdown ?? "").replace(/\r\n?/g, "\n").split("\n")) {
		let line = raw.replace(/^(?: {0,3}>[ \t]?)+/, "");
		const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1] ?? "";
		if (fence ? mark.startsWith(fence) && line.trim() === mark : mark) { fence = fence ? "" : mark; continue; }
		if (!fence) {
			const held = [];
			line = line.replace(/^ {0,3}#{1,6}\s+/, "")
				.replace(/`([^`]+)`/g, (_, code) => `\u0000${held.push(code) - 1}\u0000`)
				.replace(/!?\[([^\]]+)\]\(([^)\s]+)\)/g, urls ? "$1 ($2)" : "$1")
				.replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_, a, b) => a ?? b)
				.replace(/(^|[^\w*])\*([^\s*](?:[^*]*[^\s*])?)\*(?![\w*])/g, "$1$2")
				.replace(/(^|[^\w_])_([^\s_](?:[^_]*[^\s_])?)_(?![\w_])/g, "$1$2")
				.replace(/\u0000(\d+)\u0000/g, (_, n) => held[Number(n)]);
		}
		out.push(line.replace(/\s+$/, ""));
	}
	return out.join("\n");
}

/** The words of the one quote in MARKDOWN, such as a draft to paste, as plainWords reads them; "" with none, or several. */
export function quoteIn(markdown) {
	const quotes = [];
	let fence = false;
	let open = false;
	for (const line of String(markdown ?? "").split(/\r?\n/)) {
		const quoted = !fence && /^ {0,3}>/.test(line);
		if (!quoted && /^\s*(`{3,}|~{3,})/.test(line)) fence = !fence;
		if (quoted && !open) quotes.push([]);
		if (quoted) quotes[quotes.length - 1].push(line);
		else if (open && line.trim() === "") quotes[quotes.length - 1].push("");
		open = quoted || (open && line.trim() === "");
	}
	return quotes.length === 1 ? plainWords(quotes[0].join("\n")).trim() : "";
}

// What a program may draw around words or a harness may restyle: spaces, ASCII marks, and the punctuation, arrow, box
// and shape blocks. The rest is the words themselves.
function isWord(c) {
	return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) ||
		(c >= 0xc0 && !(c >= 0x2000 && c <= 0x2bff) && !(c >= 0x3000 && c <= 0x303f) && !(c >= 0xfe00 && c <= 0xfe0f));
}

/** TEXT's word characters run together, and where each is in it. */
function wordsOf(text) {
	const at = [];
	let words = "";
	for (let i = 0; i < text.length; i++) if (isWord(text.charCodeAt(i))) { words += text[i]; at.push(i); }
	return { words, at };
}

const BULLET = /[-*+•◦▪‣●○]/;
const alike = (a, b) => a === b || (BULLET.test(a) && BULLET.test(b));

/** A selection no message holds, such as a tool's output: the bars and the margin its lines share removed, its line breaks kept. */
function withoutMargin(text) {
	let lines = text.split("\n").map((l) => l.replace(/\s+$/, ""));
	// The first line may start partway along, past its bar.
	const bar = /^\s*[▎▏▍▌▐┃│]( |$)/;
	const rest = lines.slice(1).filter((l) => l !== "");
	if (rest.every((l) => bar.test(l) && !/.[│┃]$/.test(l)) && (rest.length > 0 || bar.test(lines[0]))) lines = lines.map((l) => l.replace(bar, ""));
	const indent = (l) => /^ */.exec(l)[0].length;
	const inner = lines.slice(1).filter((l) => l !== "");
	const margin = inner.length > 0 ? Math.min(...inner.map(indent)) : indent(lines[0]);
	return lines.map((l) => l.slice(Math.min(margin, indent(l)))).join("\n").replace(/^\n+|\n+$/g, "");
}

/**
 * Where WORDS are in SOURCE (both as wordsOf runs them together), as { first, last }, or null. LOOSE takes a stretch of
 * about the same length that starts and ends alike: a harness may show a link's address for its label, or number a list anew.
 */
function stretch(words, source, loose) {
	if (!loose) {
		const first = source.lastIndexOf(words);
		return first < 0 ? null : { first, last: first + words.length - 1 };
	}
	const n = Math.min(24, Math.floor(words.length / 3));
	if (n < 12) return null;
	for (let end = source.lastIndexOf(words.slice(-n)); end >= 0; end = end > 0 ? source.lastIndexOf(words.slice(-n), end - 1) : -1) {
		const first = source.lastIndexOf(words.slice(0, n), end);
		const length = end + n - first;
		if (first >= 0 && length > words.length * 0.6 && length < words.length * 1.7) return { first, last: end + n - 1 };
	}
	return null;
}

/**
 * The words selected on an agent's screen (TEXT) as the agent wrote them. A terminal program wraps its words to the
 * window, pads them and draws quotes as bars, and each harness does so its own way (Jon, 2026-12-18: pasting a draft
 * into Slack). So only the selection's word characters are looked up in MESSAGES, the session's own, newest first, and
 * the same stretch of the message is what is copied. `found` is false when none holds it: then only margins are removed.
 */
export function cleanCopy(text, messages) {
	const shown = String(text ?? "");
	// One row has no breaks to mend, but may start with a bar.
	if (!shown.includes("\n")) return { text: withoutMargin(shown), found: true };
	// Without a panel beside the conversation too, one whose edge is on every row (Codex's).
	const rows = shown.split("\n");
	const edge = /\s[│┃]\s.*$/;
	const asks = rows.every((r) => edge.test(r)) ? [shown, rows.map((r) => r.replace(edge, "")).join("\n")] : [shown];
	const sources = Array.from(messages ?? []).map((m) => [false, true].map((urls) => { const plain = plainWords(m, urls); const { words, at } = wordsOf(plain); return { plain, words, at }; }));
	for (const loose of [false, true]) {
		for (const ask of asks) {
			const { words, at } = wordsOf(ask);
			if (words.length < 4) continue;
			for (const forms of sources) {
				const hits = forms.map((form) => ({ form, hit: stretch(words, form.words, loose) })).filter((h) => h.hit);
				if (hits.length === 0) continue;
				const off = ({ hit }) => Math.abs(hit.last - hit.first + 1 - words.length);
				const { form, hit } = hits.reduce((a, b) => (off(b) < off(a) ? b : a));
				return { text: withEnds(ask, at, form.plain, form.at[hit.first], form.at[hit.last] + 1), found: true };
			}
		}
	}
	return { text: withoutMargin(shown), found: false };
}

/** PLAIN from START to END, with the marks at either end that were selected too: a bullet, a bracket, the full stop. */
function withEnds(shown, at, plain, start, end) {
	for (let i = at[0] - 1, j = start - 1; i >= 0 && j >= 0; j--) {
		while (i >= 0 && /\s/.test(shown[i])) i--;
		if (/\s/.test(plain[j])) continue;
		if (i < 0 || !alike(plain[j], shown[i])) break;
		start = j;
		i--;
	}
	for (let i = at[at.length - 1] + 1, j = end; i < shown.length && j < plain.length; j++) {
		while (i < shown.length && /\s/.test(shown[i])) i++;
		if (/\s/.test(plain[j])) continue;
		if (i >= shown.length || !alike(plain[j], shown[i])) break;
		end = j + 1;
		i++;
	}
	return plain.slice(start, end);
}

/** What the session in TARGET's terminal said and was told, newest first: its last reply from the boards, then its thread once read. */
export function sessionMessages(board, target, thread) {
	const workers = typeof board?.workers?.length === "number" ? Array.from(board.workers) : [];
	const worker = workers.find((w) => w && w.host === target?.host && w.terminal === target?.terminal);
	const items = typeof thread?.items?.length === "number" ? Array.from(thread.items) : [];
	return [worker?.said?.text, ...items.filter((i) => i?.kind === "said" || i?.kind === "you").map((i) => i.text).reverse()]
		.filter((t) => typeof t === "string" && t !== "");
}
