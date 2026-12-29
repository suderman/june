// June's slideshow (Jon, 2026-12-29): she talks through the pictures she shows, each filling the living comic's stage
// while she says the words about it. She directs it herself with cues inside her reply, `[[slide:2]]`, so the words, the
// slides and a later replay are all one saved message. The fold (transcript.ts) takes the cues out of what anyone reads
// or hears and hands clients `slides` beside the text; desktop/slides.mjs times and frames them.

/** From the letter AT of the reply's text on, the Nth picture she showed is up, or the last one of that NAME (neither: June herself), whole or with a part of it, in hundredths from its top left, moved in on or ringed. */
export type Slide = { at: number; n?: number; name?: string; how?: "zoom" | "mark"; box?: [number, number, number, number] };

const CUE = /\[\[\s*slide\s*:([^\]\n]*)\]\]/gi;
/** A cue whose end is still to be written. */
const PART = /\[(?:\[(?:\s*(?:s|sl|sli|slid|slide(?:\s*:[^\]\n]*\]?)?))?)?$/i;

function read(cue: string): Omit<Slide, "at"> | undefined {
	const [, which, how, rest] = /^\s*(\S.*?)(?:\s+(zoom|mark)\b(.*))?\s*$/i.exec(cue) ?? [];
	if (which === undefined) return undefined;
	if (/^(0|off|june)$/i.test(which)) return {};
	const picture = /^\d+$/.test(which) ? { n: Number(which) } : { name: which };
	const [x, y, w, h] = (rest ?? "").match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
	if (how === undefined || h === undefined || !(w! > 0) || !(h > 0) || x! >= 100 || y! >= 100) return picture;
	return { ...picture, how: how.toLowerCase() as "zoom" | "mark", box: [x!, y!, Math.min(w!, 100 - x!), Math.min(h, 100 - y!)] };
}

/** RAW, June's reply as she wrote it, without its cues, and the slides they are. STREAMING: a cue half written at its end goes too. */
export function cutSlides(raw: string, streaming = false): { text: string; slides: Slide[] } {
	const slides: Slide[] = [];
	const whole = streaming ? raw.replace(PART, "") : raw;
	if (!/\[\[\s*slide\s*:/i.test(whole)) return { text: whole, slides };
	let text = "", from = 0;
	const add = (chunk: string) => {
		if (from === 0) { text = chunk; return; }
		// The cue's own room goes with it: the words around it close up as if it had not been there.
		text = text.replace(/[ \t]+$/, "");
		let next = chunk.replace(/^[ \t]+/, "");
		if (text === "" || /\n\s*\n$/.test(text)) next = next.replace(/^\s+/, "");
		else if (text.endsWith("\n")) next = next.replace(/^\n+/, "\n");
		else if (next !== "" && !/^[\n.,;:!?)]/.test(next)) text += " ";
		const slide = slides.at(-1);
		if (slide && slide.at < 0) slide.at = text.length;
		text += next;
	};
	for (const m of whole.matchAll(CUE)) {
		add(whole.slice(from, m.index));
		from = m.index + m[0].length;
		const cue = read(m[1]!);
		if (cue) slides.push({ at: -1, ...cue });
	}
	add(whole.slice(from));
	return { text, slides };
}
