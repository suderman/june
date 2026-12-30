// Workshop Radio on the phone (Workshop.kt): the desktop's rules (radio.mjs), whose state stays in the engine between calls.
// Each step answers with what has to be done and all the phone shows of it; the lines heard only when they changed.
import * as rules from "../../desktop/radio.mjs";

const steps = {
	tick: rules.tick, tune: (s) => rules.tune(s), off: rules.off, linked: rules.linked, ended: rules.ended, pass: rules.pass,
	unsaid: (s, now, ms) => rules.unsaid(s, ms), dropped: (s, now, why) => rules.dropped(s, why, now), hold: (s, now, why, on) => rules.hold(s, why, on, now),
	pause: (s, now, why) => rules.pause(s, true, now, why), give: rules.give, press: rules.press, skip: rules.skip, more: (s, now, seen) => rules.more(s, now, seen === true), back: rules.back, replay: (s, now, id) => rules.replay(s, id, now),
	/** Today's first story again; DATE is today's, and MIDNIGHT when it began. */
	first: (s, now, midnight) => { const i = s.heard.find((l) => (l.at ?? 0) >= midnight); return i ? rules.replay(s, i.id, now) : Object.assign({}, s, { todo: [] }); },
};

export function radio() {
	let s = rules.start(), told = null;
	return {
		step(what, now, more) {
			s = what === "take" ? rules.take(s, more, now) : steps[what](s, now, ...[].concat(more ?? []));
			const line = s.line, heard = s.heard === told ? undefined : s.heard;
			told = s.heard;
			return {
				todo: s.todo, on: s.on, mine: s.mine, wanted: s.wanted, paused: s.paused, phase: s.phase, line: line ? line.id : "", letters: line ? line.text.length : 0, story: line ? line.radio.story : 0,
				about: rules.about(s), reason: rules.reason(s), stands: rules.stands(s), again: rules.replaying(s), any: s.heard.length > 0, mute: s.mute, held: rules.holding(s), heard,
				// What is drawn over it: the story announced, the headlines, a word as a line ends, and the colours of it all.
				bumper: s.bumper ? { name: s.bumper.name, ms: s.bumper.ms, at: s.bumper.at, tone: rules.TONES[s.bumper.tone] } : null, headlines: s.headlines, pop: s.pop, tone: line ? rules.toneOf(line.radio) : rules.TONES.sun,
			};
		},
	};
}
