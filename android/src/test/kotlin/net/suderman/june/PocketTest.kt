package net.suderman.june

import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** The parts of this phone's voice that need no model. The whole was compared with src/pocket.py sample for sample. */
class PocketTest {
    /** A SentencePiece ModelProto of PIECES as (text, score, type), behind a field the reader must skip. */
    private fun model(pieces: List<Triple<String, Float, Int>>): ByteArray {
        val out = ByteArrayOutputStream()
        fun varint(n: Int) { var v = n; while (v > 127) { out.write(v and 127 or 128); v = v ushr 7 }; out.write(v) }
        out.write(byteArrayOf(0x12, 0x02, 0x08, 0x01))
        for ((text, score, type) in pieces) {
            val name = text.toByteArray()
            val body = byteArrayOf(0x0a, name.size.toByte()) + name + byteArrayOf(0x15) +
                ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putFloat(score).array() +
                (if (type == 1) byteArrayOf() else byteArrayOf(0x18, type.toByte()))
            out.write(0x0a); varint(body.size); out.write(body)
        }
        return out.toByteArray()
    }

    private val pieces = Pieces(model(
        (0..255).map { Triple("<0x%02X>".format(it), 0f, 6) } +
            listOf(Triple("</s>", 0f, 3), Triple("▁", -3f, 1), Triple("a", -4f, 1), Triple("b", -4f, 1), Triple("ab", -5f, 1), Triple("▁a", -4.5f, 1), Triple("▁ab", -9f, 1)),
    ))

    @Test fun encodingTakesTheLikeliestPieces() {
        // ▁ + ab (-8) beats ▁a + b (-8.5) and ▁ab (-9).
        assertArrayEquals(longArrayOf(257, 260), pieces.encode("ab"))
        assertArrayEquals(longArrayOf(261, 261), pieces.encode("a a"))
    }

    @Test fun encodingSpellsUnknownCharactersInBytesAndNeverReadsControlNames() {
        assertArrayEquals(longArrayOf(257, 0xF0, 0x9F, 0x98, 0x80, 258), pieces.encode("😀a"))
        assertFalse(pieces.encode("</s>").contains(256))
        assertArrayEquals("<0x41>".map { it.code.toLong() }.toLongArray(), pieces.encode("<0x41>").drop(1).toLongArray())
    }

    @Test fun textIsSpokenBySentence() {
        assertEquals(listOf("At 7:45.", "Done!", "Is it?", "Yes"), PocketVoice.sentences(" At 7:45. Done!  Is it? Yes "))
        assertEquals(emptyList<String>(), PocketVoice.sentences("  "))
    }

    private fun wav(rate: Int = 24000, channels: Int = 1, samples: Int = 4, claimed: Int = samples * 2): ByteArray =
        ByteBuffer.allocate(54 + samples * 2).order(ByteOrder.LITTLE_ENDIAN).apply {
            put("RIFF".toByteArray()); putInt(46 + samples * 2); put("WAVE".toByteArray())
            put("LIST".toByteArray()); putInt(1); putShort(0) // An odd chunk is padded.
            put("fmt ".toByteArray()); putInt(16); putShort(1); putShort(channels.toShort()); putInt(rate)
            putInt(rate * 2 * channels); putShort((2 * channels).toShort()); putShort(16)
            put("data".toByteArray()); putInt(claimed)
            repeat(samples) { putShort((it * -8192).toShort()) }
        }.array()

    @Test fun onlyACleanShortReferenceIsTaken() {
        assertArrayEquals(floatArrayOf(0f, -0.25f, -0.5f, -0.75f), PocketVoice.reference(wav()), 0f)
        for (bad in listOf(wav(rate = 32000), wav(channels = 2), wav(samples = 30 * 24000 + 1), wav(claimed = 4000), wav(claimed = -2), wav().copyOf(20), ByteArray(0)))
            assertThrows(Exception::class.java) { PocketVoice.reference(bad) }
    }

    @Test fun soundIsFedInOrderWhateverTheTrackTakes() {
        val sound = Sound(ByteArray(1000) { 1 }, ended = false)
        val heard = ByteArrayOutputStream()
        var room = 700
        fun feed() = sound.feed { bytes, from, size -> assertTrue(size <= 960); minOf(size, room).also { heard.write(bytes, from, it) } }
        assertEquals(700, feed())
        sound.add(ByteArray(500) { 2 })
        room = 0
        assertEquals(0, feed())
        room = 2000
        assertEquals(300, feed())
        assertEquals(500, feed())
        assertNull(feed())
        assertEquals(1500, sound.total)
        assertArrayEquals(ByteArray(1000) { 1 } + ByteArray(500) { 2 }, heard.toByteArray())
    }

    @Test fun wordsAreAskedForOnlyWhenThisPhoneSpeaks() {
        assertFalse(SpeechMode.Manual.request("42").has("local"))
        assertTrue(SpeechMode.Everything.request("42", local = true).getBoolean("local"))
        assertTrue(SpeechMode.Filtered.request(restore = true, local = true).getBoolean("local"))
    }
}
