package net.suderman.june

import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.io.IOException
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlin.math.PI
import kotlin.math.sin
import kotlin.random.Random

/** MILLIS of sound as loud as LOUD. */
internal fun pcm(millis: Int, loud: Int) = ByteArray(millis * 32) { i -> (if (i % 4 < 2) loud else -loud).let { if (i % 2 == 0) it.toByte() else (it shr 8).toByte() } }

/** A spoken message without a phone: its recording, what is made of it, and what becomes of it. The model itself was compared with sherpa-onnx. */
class DictationTest {
    internal class FakeMicrophone : Microphone {
        var into: Recording? = null
        var stopped: ((String) -> Unit)? = null
        var started: (() -> Unit)? = null
        /** The recorder still holds sound when it is closed; the test ends the recording. */
        var holds = false
        override fun open(into: Recording, started: () -> Unit, stopped: (String) -> Unit) { this.into = into; this.started = started; this.stopped = stopped }
        override fun close() { if (!holds) into?.end(); into = null }
        val open get() = into != null
    }

    internal class FakeHearing : Hearing {
        var recordings = ArrayList<Recording>()
        var done: ((Heard?) -> Unit)? = null
        override fun hear(recording: Recording, done: (Heard?) -> Unit) { recordings += recording; this.done = done }
        override fun cancel() { done = null }
        fun says(words: String, missed: Boolean = false) = done!!(Heard(words, missed))
    }

    internal class FakeAlert : Alert {
        var buzzes = 0
        var notice: String? = null
        override fun stopped() { buzzes++ }
        override fun unsent(why: String) { notice = why }
        override fun seen() { notice = null }
    }

    private val microphone = FakeMicrophone()
    private val hearing = FakeHearing()
    private val alert = FakeAlert()
    private val outbox = ArrayList<String>()
    private var refusal: Throwable? = null
    /** The outbox takes its time: the test says when it is done. */
    private var slow: ((Throwable?) -> Unit)? = null
    private var waits = false
    private val dictating = Dictating(microphone, hearing, alert) { words, done -> if (refusal == null) outbox += words; if (waits) slow = done else done(refusal) }

    private fun speak(millis: Int = 1000, loud: Int = 3000) { dictating.start(); microphone.into!!.add(pcm(millis, loud)); microphone.started!!() }

    @Test fun composerFilesFollowOneRecordingThroughRetryOnly() {
        val sent = mutableListOf<String>()
        var fail = true
        val files: SendMessage = { words, done ->
            if (fail) done(IOException("full")) else { sent += words; done(null) }
        }
        fun record() {
            dictating.start(withFiles = files)
            microphone.into!!.add(pcm(1000, 3000))
            microphone.started!!()
            dictating.finish()
        }
        record()
        val late = hearing.done!!
        dictating.cancel()
        record()
        late(Heard("Cancelled", false))
        hearing.done!!(null)
        assertEquals(Dictating.Stage.Kept, dictating.stage)
        assertTrue(sent.isEmpty())
        dictating.finish()
        hearing.says("With files")
        assertEquals(Dictating.Stage.Kept, dictating.stage)
        assertTrue(sent.isEmpty())
        fail = false
        dictating.finish()
        dictating.finish()
        speak()
        dictating.finish()
        hearing.says("Alone")
        assertEquals(listOf("With files"), sent)
        assertEquals(listOf("Alone"), outbox)
    }

    @Test fun powerStartsAndSendsOnlyALiveRecording() {
        fun power() = dictating.power { dictating.start() }
        power()
        power()
        assertEquals(1, hearing.recordings.size)
        assertEquals(Dictating.Stage.Opening, dictating.stage)
        microphone.into!!.add(pcm(1000, 3000))
        microphone.started!!()
        waits = true
        power()
        power()
        hearing.says("Once.")
        power()
        assertEquals(listOf("Once."), outbox)
        slow!!(null)
        assertEquals(Dictating.Stage.Idle, dictating.stage)
    }

    @Test fun aPowerHoldIsAnsweredOnceAndNotLongAfter() {
        assertFalse(PowerHold.take(0))
        PowerHold.hold(1_000)
        assertTrue("over the lock screen it waits for the unlock", PowerHold.take(21_000))
        assertFalse(PowerHold.take(21_001))
        PowerHold.hold(30_000)
        assertFalse("nobody is waited for that long", PowerHold.take(95_000))
        PowerHold.hold(100_000)
        PowerHold.drop()
        assertFalse(PowerHold.take(100_001))
    }

    @Test fun powerCannotSendAnInterruptedRecording() {
        speak()
        microphone.stopped!!("Call")
        hearing.says("Private.")
        dictating.power { fail() }
        assertEquals(Dictating.Stage.Kept, dictating.stage)
        assertTrue(outbox.isEmpty())
        dictating.cancel()
        speak()
        dictating.left()
        dictating.back()
        dictating.power { fail() }
        assertEquals(Dictating.Stage.Kept, dictating.stage)
        assertTrue(outbox.isEmpty())
    }

    @Test fun aRecordingIsSentOnceItsWordsAreKnown() {
        speak()
        assertEquals(Dictating.Stage.Recording, dictating.stage)
        assertSame("heard while it is still being made", microphone.into, hearing.recordings.single())
        dictating.finish()
        assertFalse(microphone.open)
        assertEquals(Dictating.Stage.Working, dictating.stage)
        assertEquals(emptyList<String>(), outbox)
        hearing.says("Call the dentist.")
        assertEquals(listOf("Call the dentist."), outbox)
        assertEquals(Dictating.Stage.Idle, dictating.stage)
        assertEquals(1, dictating.sent)
    }

    @Test fun restedFiresOnlyOnceRecordingAndRecognitionFinish() {
        var rests = 0
        dictating.rested = { rests++ }
        speak()
        assertEquals(0, rests)
        dictating.finish()
        assertEquals(0, rests)
        hearing.says("Meta Muse")
        assertTrue(rests >= 1)
        val afterSend = rests
        speak()
        dictating.cancel()
        assertTrue(rests > afterSend)
        val afterCancel = rests
        speak()
        microphone.stopped!!("Interrupted")
        assertEquals("still recognising", afterCancel, rests)
        hearing.says("Kept words")
        assertTrue(rests > afterCancel)
    }

    @Test fun nothingHeardSendsNothingAndSaysSo() {
        speak(loud = 20)
        dictating.finish()
        hearing.says("")
        assertEquals("Nothing was heard, so nothing was sent.", dictating.notice)
        // A second tap at once is a mistake, not a message, whatever was heard in it.
        for (heard in listOf(Heard(""), Heard("Uh."), null)) {
            speak(millis = 100)
            assertEquals("", dictating.notice)
            dictating.finish()
            hearing.done!!(heard)
            assertEquals("Nothing was heard, so nothing was sent.", dictating.notice)
            assertEquals(Dictating.Stage.Idle, dictating.stage)
        }
        assertEquals(emptyList<String>(), outbox)
    }

    @Test fun speechThatGaveNoWordsIsKeptToTryAgain() {
        speak()
        dictating.finish()
        hearing.says("")
        assertEquals("No words could be made out.", dictating.notice)
        assertEquals("Retry", dictating.again)
        assertEquals(1000L, dictating.recording!!.millis)
        dictating.finish()
        assertEquals("heard again", 2, hearing.recordings.size)
        assertEquals(Dictating.Stage.Working, dictating.stage)
        hearing.says("There it is.")
        assertEquals(listOf("There it is."), outbox)
    }

    @Test fun aMissingPartIsToldBeforeTheRestIsSent() {
        speak()
        dictating.finish()
        hearing.says("Delete the folder.", missed = true)
        assertEquals("Part of it was not made out. Send the rest?", dictating.notice)
        assertEquals(Dictating.Stage.Kept, dictating.stage)
        assertEquals(emptyList<String>(), outbox)
        dictating.finish()
        assertEquals(listOf("Delete the folder."), outbox)
        // The next message is judged afresh.
        speak()
        dictating.finish()
        hearing.says("Again.", missed = true)
        assertEquals(Dictating.Stage.Kept, dictating.stage)
    }

    @Test fun whatIsHandedOverCannotBeThrownAway() {
        waits = true
        speak()
        dictating.finish()
        hearing.says("Call Dad.")
        assertEquals(Dictating.Stage.Sending, dictating.stage)
        dictating.cancel()
        dictating.hold("Stopped.")
        assertEquals("no longer his to cancel", Dictating.Stage.Sending, dictating.stage)
        slow!!(null)
        assertEquals(1, dictating.sent)
        assertEquals(Dictating.Stage.Idle, dictating.stage)
        assertEquals(listOf("Call Dad."), outbox)
    }

    @Test fun theMicrophoneShowsAsOpenOnlyOnceItHears() {
        dictating.start()
        assertEquals(Dictating.Stage.Opening, dictating.stage)
        assertTrue("June is quiet already", dictating.open)
        dictating.finish()
        assertEquals("nothing to send yet", Dictating.Stage.Opening, dictating.stage)
        microphone.started!!()
        assertEquals(Dictating.Stage.Recording, dictating.stage)
        dictating.cancel()
        val late = microphone.started!!
        dictating.start()
        late()
        assertEquals("not the last one's", Dictating.Stage.Opening, dictating.stage)
        microphone.stopped!!("The microphone is in use.")
        assertEquals("nothing to keep", Dictating.Stage.Idle, dictating.stage)
        assertEquals("The microphone is in use.", dictating.notice)
        assertEquals(0, alert.buzzes)
        dictating.start()
        dictating.left()
        assertEquals(Dictating.Stage.Idle, dictating.stage)
    }

    @Test fun theLastWordIsStillOnItsWayWhenHeStops() {
        microphone.holds = true
        for (stop in listOf<() -> Unit>({ dictating.finish() }, { dictating.left() }, { microphone.stopped!!("Another app took the sound.") })) {
            speak()
            val recording = microphone.into!!
            stop()
            assertFalse(microphone.open)
            assertTrue("the microphone ends it, not the tap", recording.add(pcm(200, 3000)))
            recording.end()
            assertEquals(1200L, dictating.recording!!.millis)
            dictating.cancel()
        }
    }

    @Test fun aRecordingThatStopsByItselfIsFelt() {
        speak()
        dictating.finish()
        hearing.says("One.")
        speak()
        dictating.left()
        dictating.cancel()
        assertEquals("he stopped these", 0, alert.buzzes)
        speak()
        microphone.stopped!!("That is as long as one recording can be.")
        assertEquals(1, alert.buzzes)
        microphone.stopped!!("The microphone stopped.")
        assertEquals("once", 1, alert.buzzes)
        assertEquals("That is as long as one recording can be.", dictating.notice)
    }

    @Test fun aMessageThatFailsAfterHeLeftIsToldOutside() {
        fun gone(end: () -> Unit) { speak(); dictating.finish(); dictating.left(); assertNull(alert.notice); end() }
        gone { hearing.done!!(null) }
        assertEquals("The words could not be made out.", alert.notice)
        dictating.back()
        assertNull("he sees it there", alert.notice)
        dictating.finish()
        hearing.done!!(null)
        assertNull("he is looking", alert.notice)
        dictating.cancel()
        gone { hearing.says("Secret plans.", missed = true) }
        assertEquals("Part of it was not made out. Send the rest?", alert.notice)
        dictating.back()
        dictating.cancel()
        refusal = IOException("no space for Secret plans")
        gone { hearing.says("Secret plans.") }
        assertEquals("his words and the phone's own stay inside", "It could not be saved.", alert.notice)
        dictating.back()
        dictating.cancel()
        refusal = null
        gone { hearing.says("Sent.") }
        assertNull(alert.notice)
        assertEquals(listOf("Sent."), outbox)
        gone { dictating.back(); hearing.done!!(null) }
        assertNull("back before it failed", alert.notice)
        dictating.cancel()
        // A recording only stopped by leaving was not sent, and he knows it.
        speak()
        dictating.left()
        hearing.done!!(null)
        assertNull(alert.notice)
    }

    @Test fun juneWaitsWhileHeIsHeard() {
        speak()
        assertTrue(dictating.listening)
        dictating.left()
        assertTrue("still being recognised", dictating.listening)
        hearing.says("One.")
        assertFalse(dictating.listening)
        dictating.cancel()
        speak()
        dictating.cancel()
        assertFalse(dictating.listening)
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
        hearing.says("Second time lucky.")
        assertEquals(listOf("Second time lucky."), outbox)
    }

    @Test fun aFailureWhileStillSpeakingIsTriedAgainAtTheEnd() {
        speak()
        hearing.done!!(null)
        assertEquals(Dictating.Stage.Recording, dictating.stage)
        assertTrue(microphone.open)
        dictating.finish()
        assertEquals(2, hearing.recordings.size)
        hearing.says("All of it.")
        assertEquals(listOf("All of it."), outbox)
    }

    @Test fun whatIsInDoubtIsHisToSend() {
        val message = Dictating(microphone, hearing, alert, outside = true) { words, done -> outbox += words; done(null) }
        fun hears(words: String) { message.start(); microphone.into!!.add(pcm(1000, 400)); microphone.started!!(); message.doubt = "Not his voice."; message.finish(); assertTrue(message.underway); hearing.says(words) }
        hears("Yeah.")
        assertEquals("Not his voice.", message.notice)
        assertEquals(emptyList<String>(), outbox)
        assertFalse("there are words in it", message.noise)
        message.finish()
        assertEquals(listOf("Yeah."), outbox)
        // Nor does it go when its words are only found on another try: he has not been told.
        hears("")
        message.finish(); hearing.says("Yeah.")
        assertEquals("Not his voice.", message.notice)
        assertEquals(1, outbox.size)
        message.finish()
        assertEquals(listOf("Yeah.", "Yeah."), outbox)
        // The next one is not.
        message.start(); microphone.into!!.add(pcm(1000, 3000)); microphone.started!!(); message.finish(); hearing.says("Yes.")
        assertEquals("Yes.", outbox.last())
        hears("Yeah."); message.cancel()
        message.start(); microphone.into!!.add(pcm(1000, 3000)); microphone.started!!(); message.finish(); hearing.says("No.")
        assertEquals("No.", outbox.last())
        // Only what the recogniser found nothing in is noise: not what it failed at.
        hears("")
        assertTrue(message.noise)
        message.recording!!.voiced = true
        assertFalse("somebody spoke", message.noise)
        message.cancel()
        message.start(); microphone.into!!.add(pcm(1000, 400)); microphone.started!!(); message.finish(); hearing.done!!(null)
        assertEquals(Dictating.Stage.Kept, message.stage)
        assertFalse(message.noise)
        assertFalse(message.underway)
    }

    @Test fun wordsThatCouldNotBeSavedAreKept() {
        speak()
        dictating.finish()
        refusal = IOException("no space")
        hearing.says("Keep me.")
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
        hearing.says("Half a thought.")
        assertEquals(emptyList<String>(), outbox)
        assertEquals(Dictating.Stage.Kept, dictating.stage)
        dictating.finish()
        assertEquals(listOf("Half a thought."), outbox)
        // Leaving while the words are worked out changes nothing: Jon had sent it.
        speak()
        dictating.finish()
        dictating.left()
        hearing.says("Sent.")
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
        late(Heard("Too late."))
        assertEquals(emptyList<String>(), outbox)
        assertEquals(Dictating.Stage.Idle, dictating.stage)
        speak()
        dictating.finish()
        val later = hearing.done!!
        dictating.cancel()
        later(Heard("Too late."))
        assertEquals(emptyList<String>(), outbox)
    }

    /** A recorder whose sound is handed over LATE samples behind its capture. */
    private class SlowRecorder(var captured: Long, val tells: Boolean = true) {
        var given = 0L
        var during: (() -> Unit)? = null
        fun read(piece: ByteArray, count: Int): Int {
            during?.also { during = null }?.invoke()
            given += count / 2
            piece.fill(1, 0, count)
            return count
        }
    }

    @Test fun whatWasCapturedByTheTapIsKept() {
        for ((tells, expected) in listOf(true to 7000L, false to 4000L)) {
            val into = Recording()
            val recorder = SlowRecorder(captured = 7000)
            lateinit var capture: Capture
            capture = Capture(into, recorder::read) { if (tells) recorder.captured else null }
            var starts = 0
            // Told to end in the middle of the first read.
            recorder.during = { capture.end() }
            assertNull(capture.run { starts++ })
            assertEquals("neither less nor more", expected, recorder.given)
            assertEquals(expected / 16, into.millis)
            assertEquals(1, starts)
        }
        // A recorder that claims too much, or has nothing left, does not hold the message back.
        val wild = SlowRecorder(captured = Long.MAX_VALUE)
        lateinit var capture: Capture
        capture = Capture(Recording(), wild::read) { wild.captured }
        wild.during = { capture.end() }
        assertNull(capture.run {})
        assertEquals(16800L, wild.given)
        capture = Capture(Recording(), { _, _ -> 0 }) { 7000 }
        assertEquals("The microphone stopped.", capture.run { fail("nothing came") })
        capture.end()
        assertNull(capture.run {})
        assertEquals("That is as long as one recording can be.", Capture(Recording(limit = 3200), SlowRecorder(0)::read) { 0 }.run {})
    }

    @Test fun speechIsToldFromAQuietRoomAndAKnock() {
        fun quiet(vararg parts: Pair<Int, Int>) = Recording().apply { for ((millis, loud) in parts) add(pcm(millis, loud)) }.quiet
        assertTrue(quiet(5000 to 30))
        assertTrue("a knock", quiet(2000 to 30, 100 to 9000, 2000 to 30))
        assertFalse("one quiet word", quiet(2000 to 10, 400 to 150, 2000 to 10))
        assertTrue(quiet())
    }

    @Test fun aLoudSectionWithoutWordsIsMissed() {
        fun heard(vararg sections: Pair<ShortArray, String>) = Transcript().apply { for ((sound, words) in sections) add(sound, words) }.heard()
        val said = sound(10.0, 6000) to "One."
        assertTrue(heard(said, sound(3.0, 5000) to "").missed)
        assertTrue("before the words too", heard(sound(3.0, 5000) to "", said).missed)
        assertEquals("One. Two.", heard(said, sound(3.0, 5000) to "", sound(2.0, 5000) to "Two.").words)
        assertTrue("with silence after it", heard(said, sound(3.0, 5000) to "", sound(3.0, 60) to "").missed)
        assertFalse("the quiet end", heard(said, sound(3.0, 60) to "").missed)
        assertFalse("the car behind him", heard(said, sound(3.0, 900) to "").missed)
        assertFalse("a knock", heard(said, sound(0.1, 9000) to "").missed)
        assertFalse(heard(said, ShortArray(0) to "").missed)
        assertFalse("the recording as a whole is judged instead", heard(sound(3.0, 5000) to "").missed)
    }

    @Test fun aPauseAtTheEndAddsNoWord() {
        fun words(vararg sections: Pair<ShortArray, String>) = Transcript().apply { for ((sound, words) in sections) add(sound, words) }.heard().words
        val said = sound(10.0, 6000) to "One."
        assertEquals("One.", words(said, sound(.8, 20) to "But"))
        assertEquals("nor does the car", "One.", words(said, sound(.8, 900) to "But"))
        assertEquals("a short word is one", "One. No.", words(said, sound(.2, 4000) to "No."))
        assertEquals("a whisper alone is judged as a whole", "But", words(sound(.8, 20) to "But"))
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

    private fun model(vararg files: Pair<String, String>) = java.nio.file.Files.createTempDirectory("model").toFile().apply {
        deleteOnExit()
        for (name in listOf("tokens.txt", "decoder.int8.onnx", "joiner.int8.onnx")) File(this, name).writeText("x")
        for ((name, text) in files) File(this, name).writeText(text)
    }

    @Test fun aModelThatWouldNotLoadIsRefused() {
        // The name lies across two of the pieces it is read in.
        val outside = "x".repeat(65520) + "location" + "encoder.int8.weights" + "x".repeat(100)
        assertNull(Parakeet.lacks(model("encoder.int8.onnx" to outside, "encoder.int8.weights" to "w")))
        assertEquals("encoder.int8.weights", Parakeet.lacks(model("encoder.int8.onnx" to outside)))
        assertNull("a small one keeps them inside", Parakeet.lacks(model("encoder.int8.onnx" to "weights")))
        assertEquals("encoder.int8.onnx", Parakeet.lacks(model()))
        val heavy = model("encoder.int8.onnx" to "weights")
        java.io.RandomAccessFile(File(heavy, "encoder.int8.onnx"), "rw").use { it.setLength(Parakeet.HEAVIEST + 1) }
        assertEquals("an encoder with its weights beside it", Parakeet.lacks(heavy))
    }

    @Test fun refusedFilesLeaveNothingBehind() {
        val root = java.nio.file.Files.createTempDirectory("files").toFile()
        val set = VoiceFiles.Files("hearing", listOf("a", "b"), "b") { File(it, "a").readText() != "unfit" }
        fun sum(text: String) = java.security.MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }
        fun come(vararg files: Pair<String, String>) { set.coming(root).mkdirs(); for ((name, text) in files) File(set.coming(root), name).writeText(text) }
        come("a" to "one")
        assertTrue(set.commit(root, listOf(sum("one"), "")))
        val refused = listOf(
            { come("a" to "two"); listOf(sum("other"), "") }, { come("b" to "two"); listOf("", sum("two")) },
            { come("a" to "unfit"); listOf(sum("unfit"), "") }, { come("a" to "two", "b" to "x"); listOf(sum("two"), "") },
        )
        for (install in refused) {
            assertFalse(set.commit(root, install()))
            assertFalse("no half a gigabyte left", set.coming(root).exists())
            assertEquals("what worked stays", "one", File(set.home(root), "a").readText())
        }
        root.deleteRecursively()
    }

    @Test fun theVoiceAndTheHearingDoNotEndEachOther() {
        var ended = 0
        val process = VoiceProcess { ended++ }
        process.working("voice", true)
        process.working("voice", false)
        assertEquals(0, ended)
        process.stuck()
        assertEquals("nobody else is at work", 1, ended)
        process.working("hearing", true)
        process.working("voice", true)
        process.working("voice", false)
        process.stuck()
        assertEquals("not under the other's work", 1, ended)
        process.working("hearing", false)
        assertEquals("but then", 2, ended)
        process.working("hearing", true)
        process.working("hearing", false)
        assertEquals("once", 2, ended)
    }

    @Test fun piecesBecomeWords() {
        assertEquals("Call Dad, please.", Parakeet.words(listOf("▁Call", "▁D", "ad", ",", "<unk>", "▁please", ".")))
        assertEquals("One. Two.", Parakeet.join(listOf("One.", "", "Two.")))
    }
}
