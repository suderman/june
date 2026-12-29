// June's own conversation as the living comic reads it: the items her daemon sends (src/transcript.ts ViewItem) become the
// scroll's lines ("beats", see stage-talk.mjs). It keeps what was said and the files that came with it. Tool calls and
// patter stay out, as they do in the design, and private items are never shown. Plain JavaScript for QML and Node alike.
import { dateKey, noteFiles, shownFiles } from "./strip.mjs";
import { harnessName } from "./clankers.mjs";
import { parse } from "./flags.mjs";

// The faces worth a panel of their own among the words: she reacted, rather than answered.
const REACTIONS = ["bashful", "cheering", "confused", "delighted", "exasperated", "indignant", "laughing", "pout", "skeptical", "smug", "surprised"];
const REACTION_LETTERS = 160;
// Between two panels there are at least this many lines, so they stay something to steer by.
const REACTION_GAP = 6;
// Her big faces are rare, so a short dry line gets one too, though never as soon after another: most of what she says stays words.
const QUIP_LETTERS = 120;
const QUIP_GAP = 12;
/** Whether TEXT, said with the face EXPRESSION, gets a panel when the last one was SINCE lines ago. */
const panelled = (expression, text, since) => !text.includes("\n") && (REACTIONS.includes(expression) ? text.length <= REACTION_LETTERS && since >= REACTION_GAP
	: expression === "wry" && text.length <= QUIP_LETTERS && since >= QUIP_GAP);

/** The items of DAY, whole, with the live view's over its end: the daemon's view holds only its newest entries. */
export function joined(dayItems, viewItems) {
	if (viewItems.length === 0) return dayItems;
	const at = dayItems.findIndex((item) => item.id === viewItems[0].id);
	if (at >= 0) return dayItems.slice(0, at).concat(viewItems);
	// The view begins before this day or after what was fetched of it: only what it does not have goes in front.
	const have = {};
	for (const item of viewItems) have[item.id] = true;
	return have[dayItems.length > 0 ? dayItems[0].id : ""] ? viewItems : dayItems.filter((item) => !have[item.id]).concat(viewItems);
}

/**
 * The lines of DAYS, oldest first: each { date, items }, where `date` is the day June files them under, or "" to go by
 * their own time. `today` caps those, since her day ends when she sleeps and not at midnight. `attached` is where the
 * daemon serves the conversation's files ("" for nowhere), and `pose(item)` names the drawing for a reply.
 */
export function beatsOf(days, { attached = "", today = "", now = Date.now(), pose = () => "" } = {}) {
	const out = [];
	let still = -QUIP_GAP;
	for (const { date, items } of days) {
		const first = items.find((item) => typeof item.at === "number");
		let at = first ? first.at : now;
		// Files she showed go with what she says next.
		let shown = [];
		const add = (beat) => {
			const d = new Date(at), key = date || dateKey(d);
			out.push(Object.assign({ day: !date && today !== "" && key > today ? today : key, time: `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}` }, beat));
		};
		const flush = () => {
			if (shown.length > 0) add({ id: `${shown[0].from}:shown`, who: "june", text: "", files: shown });
			shown = [];
		};
		for (const item of items) {
			if (item.private === true) continue;
			if (item.kind === "user" || item.kind === "worker") flush();
			if (typeof item.at === "number") at = item.at;
			if (item.kind === "user") {
				const files = [];
				for (let n = 0; n < (item.imageCount ?? 0); n++) files.push({ name: "", preview: "picture", url: attached ? `${attached}${item.id}/${n}` : "" });
				for (const file of noteFiles(item, now)) files.push(Object.assign(file, { url: attached && !file.expired ? `${attached}${item.id}/file/${file.n}` : "" }));
				// An answer to marked messages: his own words, with what they answer apart (flags.mjs).
				const said = parse(String(item.text ?? "").trim());
				add(Object.assign({ id: item.id, who: "user", text: said.text }, said.flags.length > 0 ? { re: said.flags } : {}, files.length > 0 ? { files } : {}));
			} else if (item.kind === "worker") {
				add({ id: item.id, who: "clanker", text: item.text, name: item.clanker || harnessName(item.harness), harness: harnessName(item.harness), signal: item.signal, report: { session: item.session ?? "", title: item.title ?? "" } });
			} else if (item.kind === "shown") {
				for (const file of shownFiles(item)) shown.push(Object.assign(file, { from: item.id, url: attached ? `${attached}${file.id}/file/${file.n}` : "" }));
			} else if (item.kind === "note") {
				add({ id: item.id, who: "note", text: item.text });
			} else if (item.kind === "assistant") {
				if (item.error) { add({ id: item.id, who: "note", text: item.error, failed: true }); continue; }
				const parts = (item.parts ?? [{ text: item.text }]).filter((part) => String(part.text ?? "").trim() !== "");
				parts.forEach((part, n) => {
					const beat = { id: n === 0 ? item.id : `${item.id}#${n}`, who: "june", text: part.text.trim(), pose: pose(item) };
					if (part.artifact) { beat.artifact = { text: part.text, language: part.language ?? "text", lines: part.lines ?? null }; beat.text = `\`\`\`\n${part.text}\n\`\`\``; }
					if (item.streaming && n === parts.length - 1) beat.writing = true;
					if (n === 0 && shown.length > 0) { beat.files = shown; shown = []; }
					// Which of her pictures her words bring up, and when (slides.mjs).
					if (parts.length === 1 && item.slides) beat.slides = item.slides;
					if (parts.length === 1 && !beat.files && !item.streaming && panelled(item.expression, part.text, out.length - still)) { beat.still = true; still = out.length; }
					add(beat);
				});
			}
		}
		flush();
	}
	return out;
}

/** NEXT with every line that is as it was in WAS kept as the same object, so only what changed is drawn again. */
export function kept(was, next) {
	const old = {};
	for (const b of was) old[b.id] = b;
	return next.map((b) => (old[b.id] && JSON.stringify(old[b.id]) === JSON.stringify(b) ? old[b.id] : b));
}

/**
 * What June is at work on before her words come: her latest patter since the last thing said, else that she is thinking.
 * Where she will say them once they are written (`aloud`), she is writing until then.
 */
export function atWork(state, items, aloud = false) {
	if (!state || (!state.running && !state.compacting) || state.looking) return "";
	if (state.compacting) return "tidying up";
	for (let i = items.length - 1; i >= 0; i--) {
		const item = items[i];
		if (item.kind === "patter") return item.text;
		if (item.kind === "assistant" && item.streaming && item.text.trim() !== "") return aloud ? "writing" : "";
		if (item.kind === "user" || item.kind === "worker") break;
	}
	return "thinking";
}

/** The daemon's poses (compose.mjs readPoses) as the stage takes them, with the cels made for some, by name. */
export function stagePoses(poses, cels, base) {
	const out = {};
	for (const p of poses) {
		const cel = cels[p.id];
		// Cels are cut for one drawing; a still drawn again at another size has none until they are made again.
		const fits = cel !== undefined && cel.size[0] === p.width && cel.size[1] === p.height;
		out[p.id] = { id: p.id, url: p.url, size: [p.width, p.height], face: [p.face.x, p.face.y, p.face.w, p.face.h], cels: fits ? `${base}${p.id}/` : "", eyes: fits ? cel.eyes : null, mouth: fits ? cel.mouth ?? null : null, expression: p.expression ?? "", figure: p.figure ? [p.figure.x, p.figure.y, p.figure.w, p.figure.h] : null, tall: (p.framings ?? []).includes("full") };
	}
	return out;
}
