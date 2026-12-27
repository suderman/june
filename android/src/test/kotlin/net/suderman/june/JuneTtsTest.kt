package net.suderman.june

import org.junit.Assert.*
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin

/** What June does to other apps' words and their sound around the voice itself (JuneTts.kt). */
class JuneTtsTest {
    @Test fun wordsAreCutWhereAReaderWouldBreathe() {
        assertEquals(listOf("One." to true, "Two!" to true, "A line" to true, "another" to true), SpokenParts.of("One. Two!\nA line\n\n  another  "))
        assertEquals(emptyList<Any>(), SpokenParts.of(" ... \n— \n🙂"))
        val clause = "word ".repeat(30).trim()
        assertEquals(listOf("$clause," to false, "$clause." to true), SpokenParts.of("$clause, $clause."))
        val long = SpokenParts.of("word ".repeat(200))
        assertTrue(long.all { (words, _) -> words.length <= 200 && words.split(" ").all { it == "word" } })
        assertEquals(200, long.sumOf { (words, _) -> words.split(" ").size })
        assertEquals(listOf(false, true), listOf(long.first().second, long.last().second))
        val sum = "We counted it all again ".repeat(8) + "and got 1,250 dollars at 12:30 in the end of it all, more or less."
        assertTrue(SpokenParts.of(sum).size > 1 && SpokenParts.of(sum).any { "1,250" in it.first } && SpokenParts.of(sum).any { "12:30" in it.first })
        assertTrue(SpokenParts.of("4".repeat(200)).all { it.first.length <= 50 })
        val solid = "é" + "😀é".repeat(150)
        assertEquals(solid, SpokenParts.of(solid).joinToString("") { it.first })
        assertTrue(SpokenParts.of(solid).none { it.first.first().isLowSurrogate() })
    }

    private fun tone(seconds: Double) = ByteBuffer.allocate((seconds * 24000).toInt() * 2).order(ByteOrder.LITTLE_ENDIAN).apply {
        for (i in 0 until capacity() / 2) putShort((sin(2 * PI * 200 * i / 24000) * 10000).toInt().toShort())
    }.array()
    private fun samples(pcm: ByteArray) = ShortArray(pcm.size / 2).also { ByteBuffer.wrap(pcm).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(it) }
    private fun paced(pcm: ByteArray, speed: Float, piece: Int): ShortArray {
        val stretch = Stretch(speed)
        var out = ByteArray(0)
        for (from in pcm.indices step piece) out += stretch.add(pcm.copyOfRange(from, minOf(pcm.size, from + piece)))
        return samples(out + stretch.end())
    }

    @Test fun rateChangesLengthButNotPitchAndLeavesNoClicks() {
        for (speed in listOf(0.5f, 0.8f, 1.5f, 2f, 3.5f)) {
            val out = paced(tone(3.0), speed, 3840)
            assertEquals("length at $speed", 72000 / speed.toDouble(), out.size.toDouble(), 2.0)
            val middle = out.copyOfRange(2000, out.size - 3000)
            val waves = (1 until middle.size).count { middle[it - 1] < 0 && middle[it] >= 0 }
            assertEquals("pitch at $speed", 200.0, waves * 24000.0 / middle.size, 8.0)
            // The tone itself moves at most 524 between samples.
            assertTrue("clicks at $speed", (1 until middle.size).maxOf { abs(middle[it] - middle[it - 1]) } < 1200)
            assertArrayEquals("pieces at $speed", out, paced(tone(3.0), speed, 1234))
        }
    }

    @Test fun normalRateIsUntouchedAndShortSoundsKeepTheirLength() {
        val pcm = tone(0.5)
        assertArrayEquals(samples(pcm), paced(pcm, 1f, 3840))
        assertEquals(480, paced(tone(0.04), 2f, 3840).size)
        assertEquals(0, paced(ByteArray(0), 2f, 3840).size)
    }

    @Test fun aFetchedRecordingBecomesAFileTheVoiceReads() {
        assertArrayEquals(floatArrayOf(0.25f, -0.5f), PocketVoice.reference(VoiceSync.wav(byteArrayOf(0, 32, 0, -64))), 0f)
    }
}
