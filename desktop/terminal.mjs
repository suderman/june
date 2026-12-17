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
	const words = String(query || "").toLowerCase().split(/\s+/).filter((w) => w !== "");
	const list = typeof agents?.length === "number" ? Array.from(agents) : [];
	return list
		.filter((a) => {
			const hay = [a.name, a.detail, a.folder, a.title, a.taskTitle, a.project].filter((x) => typeof x === "string").join(" ").toLowerCase();
			return words.every((w) => hay.indexOf(w) >= 0);
		})
		.sort((a, b) => (b.changedAt || 0) - (a.changedAt || 0));
}

/** Whether AGENT is the one TARGET names: by session link when it has one, else by host and terminal. */
export function isTarget(agent, target) {
	if (!agent || !target) return false;
	if (target.link && (agent.target.link === target.link || (agent.session && target.link.includes(":" + agent.session)))) return true;
	return Boolean(target.terminal) && agent.target.host === target.host && agent.target.terminal === target.terminal;
}

/** How long ago, briefly: "now", "5m", "3h", "2d"; "" when unknown. */
export function ago(changedAt, now) {
	if (!(changedAt > 0)) return "";
	const s = Math.max(0, Math.floor((now - changedAt) / 1000));
	return s < 60 ? "now" : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`;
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
