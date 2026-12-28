package net.suderman.june

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.file.Files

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

    @Test fun clankersAreHeardOnlyWhereThisPhoneSpeaks() {
        assertTrue(SpeechMode.Filtered.request(local = true, cast = true).getBoolean("cast"))
        assertFalse(SpeechMode.Filtered.request(local = true).has("cast"))
        assertFalse(SpeechMode.Filtered.request(cast = true).has("cast"))
    }

    private val low = "1".repeat(64)
    private val own = "2".repeat(64)
    private fun voice(id: String, name: String) = JSONObject().put("id", id).put("name", name)

    @Test fun aClankerSpeaksAsItselfThenItsHarnessThenTheDefault() {
        val cast = JSONObject().put("clanker", voice(low, "low.wav"))
        fun used() = VoiceSync.of(cast, "ada", "codex")?.let { it.first.getString("name") to it.second }
        assertEquals("low.wav" to "From the default clanker.", used())
        cast.put("harness:codex", voice(own, "hum.wav")).put("harness:claude", voice(own, "no.wav")).put("user", voice(own, "me.wav"))
        assertEquals("hum.wav" to "From codex.", used())
        cast.put("clanker:ada", voice(own, "ada.wav"))
        assertEquals("ada.wav" to "", used())
        assertNull(VoiceSync.of(JSONObject().put("user", voice(own, "me.wav")), "ada", "codex"))
    }

    @Test fun recordingsAreWantedOnceAndNeverByAnythingButTheirDigest() {
        val cast = JSONObject().put("clanker", voice(low, "a")).put("harness:pi", voice(low, "a")).put("user", voice(own, "b")).put("clanker:eve", voice("../../reference", "c"))
        assertEquals(setOf(low, own), VoiceSync.wanted(cast).toSet())
        assertEquals(2, VoiceSync.wanted(cast).size)
    }

    @Test fun aRecordingHasTheNameTheDaemonGivesIt() {
        // identify({ words: "", pcm: Buffer.from([1, 2, 3, 4]) }) in src/voice.ts.
        assertEquals("08bb5e5d6eaac1049ede0893d30ed022b1a4d9b5b48db414871f51c9cb35283d", VoiceSync.id(byteArrayOf(1, 2, 3, 4)))
    }

    @Test fun aRecordingIsEncodedOnlyWhileItLacksItsOwn() {
        val dir = Files.createTempDirectory("voice").toFile()
        try {
            assertEquals(emptyList<String>(), Encoder.missing(dir))
            val held = PocketVoice.held(dir).also { it.mkdirs() }
            for (id in listOf(low, own)) File(held, "$id.wav").writeBytes(byteArrayOf(1))
            PocketVoice.keep(PocketVoice.latents(dir, own), floatArrayOf(1f))
            assertEquals(listOf(low), Encoder.missing(dir))
            File(held, "a-longer-one.wav").writeBytes(ByteArray(9))
            assertEquals(listOf(low, "a-longer-one"), Encoder.missing(dir))
            File(held, "a-longer-one.wav").delete()
            assertEquals(setOf("$low.wav", "$own.wav", "$own.latents"), held.list()!!.toSet())
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test fun aLongRecordingIsCutWhereItIsQuiet() {
        val short = FloatArray(PocketVoice.RATE * 8) { 0.5f }
        assertSame(short, PocketVoice.beginning(short))
        val quiet = PocketVoice.RATE * 7
        val cut = PocketVoice.beginning(FloatArray(PocketVoice.RATE * 15) { if (it in quiet until quiet + 4800) 0f else 0.5f })
        assertTrue("${cut.size}", cut.size in quiet until quiet + 4800)
        assertTrue(PocketVoice.beginning(FloatArray(PocketVoice.RATE * 15) { 0.5f }).size in PocketVoice.RATE * 6..PocketVoice.RATE * 8)
    }
}
