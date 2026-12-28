package net.suderman.june

import org.junit.Assert.*
import org.junit.Test
import kotlin.math.PI
import kotlin.math.sin

class LinesTest {
    private fun tone(seconds: Double, level: Double, frequency: Int = 200): ByteArray {
        val pcm = ByteArray(Math.round(seconds * 24000).toInt() * 2)
        for (i in 0 until pcm.size / 2) {
            val v = Math.round(sin(i * frequency * 2 * PI / 24000) * level * 32767).toInt()
            pcm[2 * i] = v.toByte(); pcm[2 * i + 1] = (v shr 8).toByte()
        }
        return pcm
    }

    /** As test/mouth.test.ts, so both devices draw the same mouth. */
    @Test fun aMouthOpensWithLoudnessAndShutsInARestHoweverTheSoundIsCut() {
        val sound = tone(0.25, 0.3) + tone(0.25, 0.0) + tone(0.25, 0.05) + tone(0.25, 0.1, 5000) + tone(0.1, 0.3)
        val whole = MouthTrack().run { push(sound) + end() }
        assertEquals("444000111222" + "44", whole)
        val track = MouthTrack()
        val cut = StringBuilder()
        for (i in sound.indices step 3840) cut.append(track.push(sound.copyOfRange(i, minOf(i + 3840, sound.size))))
        assertEquals(whole, cut.toString() + track.end())
        assertEquals("", track.end())
    }

    @Test fun thePlaceInHerWordsLeavesOutWhatAnnouncesHerAndTheQuietPassedOver() {
        assertEquals(0.5f, Sound(tone(1.0, 0.3), ended = true).place(12000), 0.001f)
        // A second of quiet before her words, of which 40 ms stay, behind half a second of notes.
        val sound = Sound(tone(1.0, 0.0) + tone(1.0, 0.3), ended = true)
        sound.lead(tone(0.5, 0.2))
        assertEquals(0.96f, sound.place(12000), 0.002f)
        assertEquals(1.46f, sound.place(24000), 0.002f)
        assertEquals(sound.total / 48000f, 1.54f, 0.002f)
    }

    @Test fun linesAreAskedForInOrderAndOnlyByWhoeverWantsThem() {
        val lines = SpeechMode.Manual.request(local = true, cast = true, items = listOf("1", "2#1"), own = true)
        assertEquals(listOf("1", "2#1"), List(lines.getJSONArray("items").length()) { lines.getJSONArray("items").getString(it) })
        assertTrue(lines.getBoolean("own"))
        val plain = SpeechMode.Manual.request("1", local = true)
        assertFalse(plain.has("items") || plain.has("own"))
    }
}
