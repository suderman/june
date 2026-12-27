package net.suderman.june

import org.junit.Assert.*
import org.junit.Test

/** When he starts and stops, told from sound and from how likely each step is speech. The model was measured apart, on speech in noise. */
class PausesTest {
    private var likely = 0f

    /** LENGTH ms at loudness LOUD, which is speech as likely as LIKELY. After how many of them UNTIL held, or null. */
    private fun Pauses.hear(length: Int, loud: Int, likely: Float, until: () -> Boolean = { false }): Int? {
        this@PausesTest.likely = likely
        var first: Int? = null
        repeat(length / 20) { add(pcm(20, loud)); if (first == null && until()) first = it * 20 + 20 }
        return first
    }
    private fun pauses(limit: Double = 0.0) = Pauses { likely }.also { it.limit = limit }

    @Test fun aPauseToThinkIsNoEnd() {
        val pauses = pauses()
        pauses.hear(1000, 20, 0f)
        assertFalse(pauses.spoke)
        assertEquals("nothing to be still after", 0L, pauses.still)
        val known = pauses.hear(1500, 3000, .9f) { pauses.spoke }
        assertTrue("within a third of a second: $known", known!! <= 320)
        assertNull(pauses.hear(2200, 20, 0f) { pauses.paused })
        assertNull(pauses.hear(1000, 3000, .9f) { pauses.paused })
        val end = pauses.hear(3000, 20, 0f) { pauses.paused }
        assertTrue("$end", end!! in 2500..2800)
        // Sound that came in meanwhile takes it back.
        pauses.hear(500, 3000, .9f)
        assertFalse(pauses.paused)
    }

    @Test fun silenceIsCountedInSound() {
        val pauses = pauses()
        pauses.hear(5960, 20, 0f)
        assertFalse(pauses.silent(6000))
        pauses.hear(80, 20, 0f)
        assertTrue(pauses.silent(6000))
        pauses.hear(100, 3000, .9f)
        assertFalse("he is just beginning", pauses.silent(6000))
        pauses.hear(1000, 3000, .9f); pauses.hear(9000, 20, 0f)
        assertFalse("he has spoken", pauses.silent(6000))
    }

    @Test fun noiseIsNoSpeechHoweverLoud() {
        val pauses = pauses()
        pauses.hear(5000, 9000, .2f)
        assertFalse(pauses.spoke)
        // Nor does it keep him from ending.
        pauses.hear(1000, 9000, .9f)
        pauses.hear(3000, 9000, .2f)
        assertTrue(pauses.paused)
    }

    @Test fun heIsHeardAfterALouderNoise() {
        val pauses = pauses()
        pauses.hear(2000, 9000, .2f)
        pauses.hear(1000, 2000, .9f)
        assertTrue(pauses.spoke)
    }

    @Test fun aCoughIsTooShort() {
        val pauses = pauses()
        repeat(5) { pauses.hear(120, 3000, .9f); pauses.hear(600, 20, 0f) }
        assertFalse(pauses.spoke)
    }

    @Test fun aWordOnceBegunMayFade() {
        val pauses = pauses()
        pauses.hear(1000, 3000, .9f)
        pauses.hear(4000, 3000, .4f)
        assertFalse(pauses.paused)
        // The same doubt does not begin one.
        assertNull(pauses().run { hear(4000, 3000, .4f) { spoke } })
    }

    @Test fun aQuieterVoiceIsSomebodyElse() {
        val pauses = pauses()
        pauses.hear(1000, 4000, .9f)
        pauses.hear(3000, 700, .9f)
        assertTrue(pauses.paused)
        // He may go on at half his loudness.
        val again = pauses()
        again.hear(1000, 4000, .9f)
        again.hear(4000, 1600, .9f)
        assertFalse(again.paused)
    }

    @Test fun aFollowUpKnowsHowLoudHeIs() {
        val pauses = pauses(1000 / 32768.0)
        pauses.hear(3000, 900, .9f)
        assertFalse("a voice beside him opens nothing", pauses.spoke)
        pauses.hear(500, 1100, .9f)
        assertTrue(pauses.spoke)
        pauses.hear(4000, 1100, .9f)
        assertFalse("what begins it keeps it open", pauses.paused)
        pauses.hear(3000, 900, .9f)
        assertTrue("nobody else does", pauses.paused)
        // The next message, from a measure taken meanwhile.
        pauses.next(500, 2000 / 32768.0)
        pauses.hear(1000, 1100, .9f)
        assertFalse(pauses.spoke)
    }

    @Test fun oneShortWordIsEnough() {
        val pauses = pauses(1000 / 32768.0)
        pauses.hear(1000, 20, 0f); pauses.hear(200, 4000, .9f); pauses.hear(100, 300, .9f)
        assertTrue(pauses.spoke)
        // The detector calls only the end of it speech.
        val late = pauses(1000 / 32768.0)
        late.hear(1000, 20, 0f); late.hear(260, 4000, 0f); late.hear(260, 300, .9f)
        assertTrue(late.spoke)
        // A clap is over sooner, whoever speaks meanwhile, and nothing counts where nobody does.
        val clap = pauses(1000 / 32768.0)
        repeat(5) { clap.hear(500, 300, .9f); clap.hear(100, 30_000, .9f) }
        assertFalse(clap.spoke)
        assertTrue(clap.heard)
        clap.hear(3000, 30_000, .2f)
        assertFalse(clap.spoke)
        // The room is not part of it.
        val room = pauses(1000 / 32768.0)
        room.hear(3000, 950, 0f); room.hear(1000, 1200, .9f)
        assertFalse(room.spoke)
        room.hear(1000, 1500, .9f)
        assertTrue(room.spoke)
    }

    @Test fun hisOwnLoudnessIsNoClankAndNobodyElses() {
        val pauses = pauses()
        pauses.hear(5000, 1000, .9f)
        repeat(8) { pauses.hear(40, 30_000, .9f); pauses.hear(300, 4000, .9f) }
        pauses.hear(1000, 4000, .9f)
        assertEquals(4000 / 32768.0, pauses.own(), .002)
        assertEquals("one word and nothing else", 4000 / 32768.0, pauses().apply { hear(120, 4000, .9f) }.own(), .002)
        assertEquals("no sound at all", 0.0, pauses().own(), 0.0)
        // Words the detector did not hear, sent by a hold.
        assertEquals(700 / 32768.0, pauses().apply { hear(1000, 700, 0f) }.own(), .002)
        // It calls only the end of a word speech.
        val late = pauses().apply { hear(1000, 100, 0f); hear(200, 4000, 0f); hear(320, 500, .9f); hear(1000, 100, 0f) }
        assertEquals(4000 / 32768.0, late.own(), .004)
        // Another message knows nothing of it, but for the pause it begins with.
        late.next(500, 0.0)
        late.hear(500, 1000, .9f)
        assertEquals(1000 / 32768.0, late.own(), .002)
    }

    @Test fun nobodyIsForgottenForBeingQuiet() {
        val pauses = pauses(2250 / 32768.0)
        pauses.hear(1000, 1500, .9f)
        assertFalse("not him", pauses.spoke)
        assertTrue(pauses.heard)
        assertFalse(pauses.rests(600))
        pauses.hear(1000, 20, 0f)
        assertTrue(pauses.rests(600))
        assertFalse(pauses.rests(2500))
        pauses.next(500, 0.0)
        assertFalse(pauses.heard)
    }

    @Test fun piecesOfAnySizeAreTheSameSound() {
        val steps = ArrayList<Float>()
        val pauses = Pauses { step -> steps += step[0]; 0f }
        val sound = ByteArray(Pauses.STEP * 2 * 3) { if (it % 2 == 0) (it / 1024).toByte() else 1 }
        var from = 0
        for (size in listOf(2, 600, 1000, 1470)) { pauses.add(sound.copyOfRange(from, from + size)); from += size }
        assertEquals(sound.size, from)
        assertEquals(listOf(256 / 32768f, 257 / 32768f, 258 / 32768f), steps)
    }
}
