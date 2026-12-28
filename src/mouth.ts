// What a voice looks like as it is made: one mouth level for each twelfth of a second of 24 kHz mono s16 sound, for the
// living comic's drawn mouths (desktop/stage.mjs lips). 0 is shut, 1 a little open, 2 the narrow mouth of a hiss, 3 open
// and 4 wide. It goes by loudness beside the loudest lately, and by how bright the sound is.

/** Samples in a twelfth of a second. */
const FRAME = 2000;
/** How loud a voice usually gets, until this one has shown it. Recordings are brought to about one loudness. */
const USUAL = 0.15;

export function mouthTrack() {
	let top = USUAL, held: Buffer = Buffer.alloc(0);
	function level(pcm: Buffer): string {
		let sum = 0, slope = 0, was = 0;
		const n = pcm.length >> 1;
		for (let i = 0; i < n; i++) {
			const v = pcm.readInt16LE(i * 2) / 32768;
			sum += v * v;
			if (i > 0) slope += (v - was) ** 2;
			was = v;
		}
		const loud = Math.sqrt(sum / Math.max(1, n));
		if (loud > 0.02) top = Math.max(loud, top * 0.995);
		const share = loud / (top * 0.86);
		return share < 0.09 ? "0" : Math.sqrt(slope / sum) > 0.66 ? "2" : share < 0.32 ? "1" : share < 0.8 ? "3" : "4";
	}
	return {
		/** The levels that PCM completes. */
		push(pcm: Buffer): string {
			held = Buffer.concat([held, pcm]);
			let out = "";
			for (; held.length >= FRAME * 2; held = held.subarray(FRAME * 2)) out += level(held.subarray(0, FRAME * 2));
			return out;
		},
		/** The level of what is left over, if anything is. */
		end(): string {
			const out = held.length > 1 ? level(held) : "";
			held = Buffer.alloc(0);
			return out;
		},
	};
}
