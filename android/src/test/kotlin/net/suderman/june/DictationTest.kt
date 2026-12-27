package net.suderman.june

import org.junit.Assert.*
import org.junit.Test
import java.io.IOException
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlin.math.PI
import kotlin.math.sin
import kotlin.random.Random

/** A spoken message without a phone: its recording, what is made of it, and what becomes of it. The model itself was compared with sherpa-onnx. */
class DictationTest {
    private class FakeMicrophone : Microphone {
        var into: Recording? = null
        var stopped: ((String) -> Unit)? = null
        var opened = 0
        override fun open(into: Recording, stopped: (String) -> Unit) { this.into = into; this.stopped = stopped; opened++ }
        override fun close() { into = null }
        val open get() = into != null
    }

    private class FakeHearing : Hearing {
        var recordings = ArrayList<Recording>()
        var done: ((String?) -> Unit)? = null
        override fun hear(recording: Recording, done: (String?) -> Unit) { recordings += recording; this.done = done }
        override fun cancel() { done = null }
    }

    private val microphone = FakeMicrophone()
    private val hearing = FakeHearing()
    private val outbox = ArrayList<String>()
    private var refusal: Throwable? = null
    private val dictating = Dictating(microphone, hearing) { words, done -> if (refusal == null) outbox += words; done(refusal) }

    private fun speak(seconds: Int = 1) { dictating.start(); microphone.into!!.add(ByteArray(seconds * 32000)) }

    @Test fun aRecordingIsSentOnceItsWordsAreKnown() {
        speak()
        assertEquals(Dictating.Stage.Recording, dictating.stage)
        assertSame("heard while it is still being made", microphone.into, hearing.recordings.single())
        dictating.finish()
        assertFalse(microphone.open)
        assertEquals(Dictating.Stage.Working, dictating.stage)
        assertEquals(emptyList<String>(), outbox)
        hearing.done!!("Call the dentist.")
        assertEquals(listOf("Call the dentist."), outbox)
        assertEquals(Dictating.Stage.Idle, dictating.stage)
        assertEquals(1, dictating.sent)
    }

    @Test fun nothingHeardSendsNothingAndSaysSo() {
        speak()
        dictating.finish()
        hearing.done!!("")
        assertEquals("Nothing was heard, so nothing was sent.", dictating.notice)
        dictating.start()
        assertEquals("", dictating.notice)
        // A second tap at once is a mistake, not a message.
        dictating.finish()
        assertEquals("Nothing was heard, so nothing was sent.", dictating.notice)
        assertEquals(Dictating.Stage.Idle, dictating.stage)
        assertEquals(emptyList<String>(), outbox)
    }

    @Test fun aFailureKeepsTheRecordingToTryAgain() {
        speak()
        dictating.finish()
        hearing.done!!(null)
        assertEquals(Dictating.Stage.Kept, dictating.stage)
        assertEquals("Retry", dictating.again)
        dictating.finish()
        assertEquals("the same recording", hearing.recordings[0], hearing.recordings[1])
        assertEquals(1000L, hearing.recordings[1].millis)
        hearing.done!!("Second time lucky.")
        assertEquals(listOf("Second time lucky."), outbox)
    }

    @Test fun aFailureWhileStillSpeakingIsTriedAgainAtTheEnd() {
        speak()
        hearing.done!!(null)
        assertEquals(Dictating.Stage.Recording, dictating.stage)
        assertTrue(microphone.open)
        dictating.finish()
        assertEquals(2, hearing.recordings.size)
        hearing.done!!("All of it.")
        assertEquals(listOf("All of it."), outbox)
    }

    @Test fun wordsThatCouldNotBeSavedAreKept() {
        speak()
        dictating.finish()
        refusal = IOException("no space")
        hearing.done!!("Keep me.")
        assertEquals(Dictating.Stage.Kept, dictating.stage)
        assertEquals("Not saved, so not sent: no space", dictating.notice)
        refusal = null
        dictating.finish()
        assertEquals("not heard again", 1, hearing.recordings.size)
        assertEquals(listOf("Keep me."), outbox)
    }

    @Test fun leavingEndsTheRecordingAndSendsNothingUntilAsked() {
        speak()
        dictating.left()
        assertFalse(microphone.open)
        assertEquals(Dictating.Stage.Kept, dictating.stage)
        assertEquals("Send", dictating.again)
        hearing.done!!("Half a thought.")
        assertEquals(emptyList<String>(), outbox)
        assertEquals(Dictating.Stage.Kept, dictating.stage)
        dictating.finish()
        assertEquals(listOf("Half a thought."), outbox)
        // Leaving while the words are worked out changes nothing: Jon had sent it.
        speak()
        dictating.finish()
        dictating.left()
        hearing.done!!("Sent.")
        assertEquals("Sent.", outbox.last())
    }

    @Test fun aMicrophoneThatStopsKeepsWhatItHeard() {
        speak()
        microphone.stopped!!("The microphone stopped.")
        assertEquals("The microphone stopped.", dictating.notice)
        assertEquals(Dictating.Stage.Kept, dictating.stage)
        assertEquals(1000L, dictating.recording!!.millis)
    }

    @Test fun throwingItAwayDropsTheSoundAndTheWords() {
        speak()
        val recording = microphone.into!!
        val late = hearing.done!!
        dictating.cancel()
        assertFalse(microphone.open)
        assertThrows(IOException::class.java) { recording.read(0) }
        late("Too late.")
        assertEquals(emptyList<String>(), outbox)
        assertEquals(Dictating.Stage.Idle, dictating.stage)
        speak()
        dictating.finish()
        val later = hearing.done!!
        dictating.cancel()
        later("Too late.")
        assertEquals(emptyList<String>(), outbox)
    }

    @Test fun aRecordingIsReadAsItGrowsAndAgainFromTheStart() {
        val recording = Recording(limit = 10)
        val read = CompletableFuture<List<Byte>>()
        thread {
            val all = ArrayList<Byte>()
            while (true) all += (recording.read(all.size) ?: break).toList()
            read.complete(all)
        }
        assertTrue(recording.add(byteArrayOf(1, 2, 3, 4, 9, 9), 4))
        assertFalse("full", recording.add(ByteArray(8) { (it + 5).toByte() }))
        assertFalse(read.isDone)
        recording.end()
        assertEquals((1..10).map(Int::toByte), read.get(5, TimeUnit.SECONDS))
        assertArrayEquals(ByteArray(10) { (it + 1).toByte() }, recording.read(0))
        assertNull(recording.read(10))
        assertFalse(Recording().apply { end() }.add(ByteArray(2)))
    }

    @Test fun loudnessIsJudgedAsTheEarDoes() {
        fun level(loud: Int) = Recording().apply { add(ByteArray(3200) { i -> (if (i % 4 < 2) loud else -loud).let { if (i % 2 == 0) it.toByte() else (it shr 8).toByte() } }) }.level
        assertEquals(0f, level(0), 0f)
        assertEquals(0f, level(40), 0f)
        assertEquals(0.5f, level(800), 0.05f)
        assertEquals(1f, level(20000), 0f)
        assertEquals(0f, Recording().apply { add(ByteArray(3200) { 60 }); end() }.level, 0f)
    }

    /** SECONDS of noise as loud as LOUD. */
    private fun sound(seconds: Double, loud: Int) = Random(4).let { r -> ShortArray((seconds * 16000).toInt()) { r.nextInt(-loud, loud + 1).toShort() } }

    private fun cut(samples: ShortArray): List<ShortArray> {
        val out = ArrayList<ShortArray>()
        val sections = Sections()
        // In pieces that fit no boundary, as a pipe gives them.
        for (from in samples.indices step 777) sections.add(samples.copyOfRange(from, minOf(samples.size, from + 777))) { out += it }
        out += sections.end()
        assertArrayEquals("nothing lost or repeated", samples, out.reduce { a, b -> a + b })
        return out
    }

    @Test fun longSpeechIsCutInItsPauses() {
        val parts = cut(sound(6.0, 3000) + sound(0.8, 30) + sound(7.0, 3000) + sound(0.8, 30) + sound(3.0, 3000))
        assertEquals("the first pause comes too soon", 2, parts.size)
        assertEquals(14.0, parts[0].size / 16000.0, 0.3)
        // Quiet speech has pauses too.
        assertEquals(2, cut(sound(12.0, 200) + sound(0.8, 2) + sound(3.0, 200)).size)
    }

    @Test fun speechWithoutPausesIsCutWhereItIsQuietest() {
        val parts = cut(sound(17.0, 3000) + sound(0.2, 1500) + sound(30.0, 3000))
        assertEquals(17.1, parts[0].size / 16000.0, 0.1)
        assertTrue(parts.all { it.size <= Sections.LONGEST })
        assertEquals(1, cut(sound(5.0, 3000)).size)
    }

    @Test fun thePictureOfASoundIsNeMos() {
        // A rising tone, against the same recipe over numpy's own transform.
        val (picture, steps) = Mel(80).of(FloatArray(8000) { i -> (0.3 * sin(2 * PI * (200 * (i / 16000.0) + 3000 * (i / 16000.0) * (i / 16000.0)))).toFloat() })
        assertEquals(50, steps)
        val golden = listOf(Triple(0, 0, 5.186f), Triple(5, 1, 3.761f), Triple(20, 10, 3.070f), Triple(40, 25, 2.870f), Triple(60, 40, -0.233f), Triple(79, 49, 3.942f))
        for ((band, step, value) in golden) assertEquals("band $band step $step", value, picture[band * steps + step], 0.01f)
    }

    @Test fun piecesBecomeWords() {
        assertEquals("Call Dad, please.", Parakeet.words(listOf("▁Call", "▁D", "ad", ",", "<unk>", "▁please", ".")))
        assertEquals("One. Two.", Parakeet.join(listOf("One.", "", "Two.")))
    }
}
