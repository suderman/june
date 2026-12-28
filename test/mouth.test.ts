import assert from "node:assert/strict";
import { test } from "node:test";
import { mouthTrack } from "../src/mouth.ts";

/** SECONDS of a tone at FREQUENCY, as loud as LEVEL. */
const tone = (seconds: number, level: number, frequency = 200) => {
	const pcm = Buffer.alloc(Math.round(seconds * 24000) * 2);
	for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(Math.round(Math.sin((i * frequency * 2 * Math.PI) / 24000) * level * 32767), i * 2);
	return pcm;
};

test("a mouth opens with loudness, narrows for a hiss and shuts in a rest, however the sound is cut", () => {
	const sound = Buffer.concat([tone(0.25, 0.3), tone(0.25, 0), tone(0.25, 0.05), tone(0.25, 0.1, 5000), tone(0.1, 0.3)]);
	const whole = mouthTrack();
	const levels = whole.push(sound) + whole.end();
	assert.equal(levels, "444000111222" + "44");
	const track = mouthTrack();
	let out = "";
	for (let i = 0; i < sound.length; i += 3840) out += track.push(sound.subarray(i, i + 3840));
	assert.equal(out + track.end(), levels);
	assert.equal(track.end(), "");
});
