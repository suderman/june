// Recall evidence as its source shows it (Jon, 2026-12-18): a link June cites into a Recall export, and the rows and
// look of its preview, shared by the desktop (EvidenceView.qml) and the phone (Evidence.kt). The daemon reads the
// message and its neighbours (src/evidence.ts); see "Recall evidence" in docs/interfaces.org.

/** A link into a Recall export's line, file:(~/|/)…/.local/share/recall/…/data/normalized/YYYY/DAY.jsonl::LINE. */
const LINK = /^file:((?:~\/|\/)[^\n<>"]*\.local\/share\/recall\/[^\n<>"]*\/data\/normalized\/\d{4}\/\d{4}-\d{2}-\d{2}\.jsonl)::(\d{1,9})$/;

/** { path, line } for a link June cites into a Recall export, or null for any other. */
export function evidenceOf(url) {
	const m = LINK.exec(String(url ?? ""));
	return m ? { path: m[1], line: Number(m[2]) } : null;
}

/** Where the daemon serves REF ({ path, line }): BASE is the hello's evidence path as a URL; "" without one. */
export function evidenceUrl(base, ref) {
	if (typeof base !== "string" || base === "" || !ref) return "";
	return base + ref.line + "/" + encodeURIComponent(ref.path);
}

/**
 * Each source's look, close to its own app's light theme: the app's name, the chat's ground, the header, the user's
 * bubbles and everyone else's, the small print, the corner radius, and whether it draws bubbles at all (Slack and
 * email lay words on the page). NAMES colours senders in a group, as Telegram and Slack tell people apart.
 */
const LOOKS = {
	telegram: { app: "Telegram", ground: "#c9dab7", header: "#ffffff", headerInk: "#000000", headerMeta: "#8d969c", mine: "#effdde", mineInk: "#000000", mineMeta: "#5fae55", theirs: "#ffffff", theirsInk: "#000000", meta: "#a0acb6", radius: 14, bubbles: true, cite: "#f5e9a9", names: ["#c03d33", "#4fad2d", "#d09306", "#168acd", "#8544d6", "#cd4073", "#2996ad", "#ce671b"] },
	bluebubbles: { app: "iMessage", ground: "#ffffff", header: "#f6f6f6", headerInk: "#000000", headerMeta: "#8e8e93", mine: "#0b84fe", mineInk: "#ffffff", mineMeta: "#8e8e93", theirs: "#e9e9eb", theirsInk: "#000000", meta: "#8e8e93", radius: 18, bubbles: true, cite: "#fff4c2", names: ["#8e8e93"] },
	gmessages: { app: "Messages", ground: "#ffffff", header: "#ffffff", headerInk: "#1f1f1f", headerMeta: "#5e5e5e", mine: "#d3e3fd", mineInk: "#041e49", mineMeta: "#5e5e5e", theirs: "#f0f4f9", theirsInk: "#1f1f1f", meta: "#5e5e5e", radius: 20, bubbles: true, cite: "#fff4c2", names: ["#0b57d0", "#146c2e", "#b3261e", "#7d5260"] },
	slack: { app: "Slack", ground: "#ffffff", header: "#ffffff", headerInk: "#1d1c1d", headerMeta: "#616061", mine: "#ffffff", mineInk: "#1d1c1d", mineMeta: "#616061", theirs: "#ffffff", theirsInk: "#1d1c1d", meta: "#616061", radius: 6, bubbles: false, cite: "#fef7e0", names: ["#e01e5a", "#36c5f0", "#2eb67d", "#ecb22e", "#4a154b"] },
	email: { app: "Email", ground: "#ffffff", header: "#ffffff", headerInk: "#1f1f1f", headerMeta: "#5e5e5e", mine: "#ffffff", mineInk: "#1f1f1f", mineMeta: "#5e5e5e", theirs: "#ffffff", theirsInk: "#1f1f1f", meta: "#5e5e5e", radius: 8, bubbles: false, cite: "#ffffff", names: ["#1a73e8"] },
	calendar: { app: "Calendar", ground: "#ffffff", header: "#ffffff", headerInk: "#1f1f1f", headerMeta: "#5e5e5e", mine: "#ffffff", mineInk: "#1f1f1f", mineMeta: "#5e5e5e", theirs: "#ffffff", theirsInk: "#1f1f1f", meta: "#5e5e5e", radius: 8, bubbles: false, cite: "#ffffff", names: ["#039be5"] },
};

/** The look for a Recall SOURCE ("telegram", "bluebubbles", …), a chat's for one June does not know. */
export function evidenceLook(source) {
	return LOOKS[source] ?? LOOKS.gmessages;
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n) => (n < 10 ? "0" : "") + n;

/** "Friday, December 18", with the year when it is not NOW's. */
export function evidenceDay(at, now) {
	const d = new Date(at);
	if (Number.isNaN(d.getTime())) return "";
	const year = new Date(now ?? Date.now()).getFullYear();
	return `${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}${d.getFullYear() === year ? "" : ", " + d.getFullYear()}`;
}

/** "11:22", local time. */
export function evidenceTime(at) {
	const d = new Date(at);
	return Number.isNaN(d.getTime()) ? "" : `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A sender's initials, for Slack's square. */
function initials(name) {
	const words = String(name ?? "").replace(/^@/, "").split(/[\s._-]+/).filter((w) => w !== "");
	return ((words[0]?.[0] ?? "?") + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase();
}

/**
 * EVIDENCE (src/evidence.ts readEvidence) as rows to draw, oldest first: a day's heading where the day changes, then
 * its messages, { kind: "message", who, me, text, time, photo, cited, first, last, colour, initials }. FIRST and LAST
 * mark a run of one sender's messages within five minutes, as chat apps group them: the name and Slack's square on
 * the first, the bubble's tail on the last. A sender's colour holds through the conversation.
 */
export function evidenceRows(evidence, now) {
	const messages = Array.isArray(evidence?.messages) ? evidence.messages : [];
	const look = evidenceLook(evidence?.source);
	const colours = {};
	let next = 0;
	const out = [];
	let day = "";
	for (let i = 0; i < messages.length; i++) {
		const m = messages[i];
		const d = evidenceDay(m.at, now);
		if (d !== day) {
			out.push({ kind: "day", text: d, key: "day:" + d });
			day = d;
		}
		const prev = messages[i - 1];
		const following = messages[i + 1];
		const near = (a, b) => a && b && a.who === b.who && a.me === b.me && Math.abs(new Date(a.at) - new Date(b.at)) < 300000 && evidenceDay(a.at, now) === evidenceDay(b.at, now);
		if (!(m.who in colours)) colours[m.who] = look.names[next++ % look.names.length];
		out.push({
			kind: "message",
			key: "m:" + i,
			who: m.me ? "You" : m.who,
			me: m.me === true,
			text: String(m.text ?? ""),
			time: evidenceTime(m.at),
			photo: m.photo === true,
			cited: m.cited === true,
			first: !near(prev, m),
			last: !near(m, following),
			colour: colours[m.who],
			initials: initials(m.me ? "You" : m.who),
		});
	}
	return out;
}

/** The header of EVIDENCE's page: its title, and under it the app and, for a chat, who is in it or that it is a group. */
export function evidenceHeader(evidence, now) {
	const look = evidenceLook(evidence?.source);
	if (evidence?.email) return { title: evidence.email.subject || "(no subject)", meta: look.app };
	if (evidence?.event) return { title: evidence.event.title || "(untitled)", meta: [look.app, evidence.event.calendar].filter((x) => x).join(" · ") };
	const cited = (evidence?.messages ?? []).find((m) => m.cited);
	const when = cited ? evidenceDay(cited.at, now) : "";
	const title = evidence?.conversation || (cited && !cited.me ? cited.who : "") || look.app;
	return { title: evidence?.source === "slack" && !/^(#|DM:)/.test(title) ? "#" + title : title.replace(/^DM:/, ""), meta: [look.app, evidence?.group ? "group" : "", when].filter((x) => x).join(" · ") };
}

/** An email's or an event's lines, label and value, as the source's own page shows them. */
export function evidenceFields(evidence) {
	const e = evidence?.email;
	if (e) {
		const out = [["From", e.from], ["To", e.to]];
		if (e.cc) out.push(["Cc", e.cc]);
		out.push(["Date", e.date ? `${evidenceDay(e.date)} ${evidenceTime(e.date)}` : ""]);
		return out.filter(([, v]) => v);
	}
	const v = evidence?.event;
	if (v) {
		const span = v.allDay ? evidenceDay(v.start) + " · all day" : `${evidenceDay(v.start)} · ${evidenceTime(v.start)}${v.end ? "–" + evidenceTime(v.end) : ""}`;
		return [["When", span], ["Where", v.location], ["Calendar", v.calendar]].filter(([, x]) => x);
	}
	return [];
}
