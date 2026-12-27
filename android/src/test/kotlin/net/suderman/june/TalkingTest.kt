package net.suderman.june

import net.suderman.june.Talking.Stage
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** Time that passes when a test says so. */
internal class FakeTime : Later {
    private class Task(val at: Long, val run: () -> Unit)
    private val tasks = ArrayList<Task>()
    var now = 0L
        private set
    override fun after(millis: Long, run: () -> Unit): () -> Unit { val task = Task(now + millis, run); tasks += task; return { tasks -= task } }
    fun pass(millis: Long) {
        val to = now + millis
        while (true) {
            val next = tasks.filter { it.at <= to }.minByOrNull { it.at } ?: break
            tasks -= next
            now = next.at
            next.run()
        }
        now = to
    }
    val waiting get() = tasks.size
}

/** A whole hands-free exchange, without a phone, headphones or June. */
class TalkingTest {
    private val time = FakeTime()
    private val tones = ArrayList<Tone>()
    private val asked = ArrayList<String>()
    private val alert = DictationTest.FakeAlert()
    private val microphones = ArrayList<DictationTest.FakeMicrophone>()
    private val hearings = ArrayList<DictationTest.FakeHearing>()
    private val made = ArrayList<Dictating>()
    private val ids = ArrayList<String>()
    /** How long each may stay silent: not at all limited after a pause, when he may only be thinking. */
    private val limits = ArrayList<Long?>()
    /** The newest message he was asked for, by a tone. */
    private val last get() = limits.indexOfLast { it != null }
    private val begun get() = limits.count { it != null }
    /** Sent so far. */
    private val outbox = ArrayList<String>()

    private inner class FakePhone : Phone {
        var refusal: String? = null
        var allows = true
        /** Android takes its time to show the service. */
        var ready: ((Boolean) -> Unit)? = null
        var slow = false
        var up = false
        var waits = 0
        val shown = ArrayList<Stage>()
        override fun refuses() = refusal
        override fun begin(ready: (Boolean) -> Unit) { up = true; if (slow) this.ready = ready else ready(allows) }
        override fun shows(stage: Stage) { shown += stage }
        override fun play(tone: Tone, done: () -> Unit) { tones += tone; time.after(400, done) }
        override fun waits() { waits++ }
        override fun end() { up = false }
    }

    private inner class FakeReplies : Replies {
        var open = false
        var expects = ""
        var saying: (() -> Unit)? = null
        var hushed = 0
        override fun open() { open = true }
        override fun expect(id: String) { expects = id }
        override fun say(item: String, done: () -> Unit) { asked += item; saying = done }
        override fun hush() { if (saying != null) hushed++; saying = null }
        override fun close() { open = false; saying = null }
        fun said() { val done = saying!!; saying = null; done() }
    }

    private val phone = FakePhone()
    private val june = FakeReplies()
    private val talking = Talking(phone, june, time) { id, wait ->
        ids += id
        limits += wait
        val microphone = DictationTest.FakeMicrophone().also { microphones += it }
        val hearing = DictationTest.FakeHearing().also { hearings += it }
        Dictating(microphone, hearing, alert, outside = true) { words, done -> outbox += words; done(null) }.also { made += it }
    }

    /** The microphone gives sound, loud or not. */
    private fun opens(loud: Int = 3000, which: Int = last) { microphones[which].let { it.into!!.add(pcm(1000, loud)); it.started!!() } }
    private fun speaks() = talking.spoke(ids[last])
    private fun says(words: String) { val now = last; speaks(); talking.paused(ids[now]); hearings[now].says(words) }
    /** Up to where June has his message and the tone has sounded. */
    private fun asks(words: String = "What is next?") { talking.held(); opens(); says(words); talking.taken(ids[last]); time.pass(400) }
    private fun over() { assertEquals(Stage.Idle, talking.stage); time.pass(400); assertFalse(phone.up); assertFalse(june.open); assertEquals(0, time.waiting); assertFalse(microphones.any { it.open }) }

    @Test fun aWholeConversationNeedsOneHold() {
        talking.held()
        assertTrue(phone.up)
        assertTrue(june.open)
        assertEquals("not before he is heard", emptyList<Tone>(), tones)
        opens()
        assertEquals(listOf(Tone.Listening), tones)
        time.pass(3000)
        says("What is next?")
        assertEquals(listOf("What is next?"), outbox)
        assertEquals(Stage.Sending, talking.stage)
        assertEquals("not before June has it", listOf(Tone.Listening), tones)
        assertEquals(ids[0], june.expects)
        talking.taken(ids[0])
        assertEquals(listOf(Tone.Listening, Tone.Sent), tones)
        talking.answered("7")
        assertEquals("her words wait for the tone", emptyList<String>(), asked)
        time.pass(400)
        assertEquals(listOf("7"), asked)
        assertEquals(Stage.Speaking, talking.stage)
        talking.answered("9")
        talking.rests(true)
        assertEquals("one at a time", listOf("7"), asked)
        june.said()
        assertEquals(listOf("7", "9"), asked)
        june.said()
        assertEquals("now he may go on", Stage.Listening, talking.stage)
        opens()
        says("And after that?")
        assertEquals(listOf("What is next?", "And after that?"), outbox)
        assertNotEquals(ids[0], ids[last])
        talking.taken(ids[last])
        time.pass(400)
        talking.answered("12")
        talking.rests(true)
        june.said()
        opens(loud = 20)
        assertEquals(Talking.AGAIN, limits.last())
        talking.silent(ids.last())
        assertEquals("silence closes it", Tone.Closed, tones.last())
        assertEquals(2, outbox.size)
        assertNull("and is no failure", alert.notice)
        over()
    }

    @Test fun sheMayStillBeAtWorkAfterAnAnswer() {
        asks()
        talking.rests(false)
        talking.answered("7")
        june.said()
        assertEquals(Stage.Waiting, talking.stage)
        time.pass(60_000)
        assertEquals(Stage.Waiting, talking.stage)
        talking.answered("8")
        june.said()
        talking.rests(true)
        assertEquals(Stage.Listening, talking.stage)
        assertEquals(2, begun)
    }

    @Test fun silenceIsToldByTheSoundAndNotTheClock() {
        talking.held()
        assertEquals(Talking.FIRST, limits.single())
        opens()
        time.pass(60_000)
        assertEquals("a slow phone may still be listening through it", Stage.Listening, talking.stage)
        talking.silent(ids[0])
        assertEquals(listOf(Tone.Listening, Tone.Closed), tones)
        assertTrue("the headphones stay as they are until the tone is out", microphones[0].open)
        over()
        // A hold meanwhile begins anew.
        talking.held(); opens(); talking.silent(ids[last])
        val old = last
        talking.held()
        assertFalse(microphones[old].open)
        time.pass(400)
        assertEquals(Stage.Listening, talking.stage)
        assertTrue(microphones[last].open)
        talking.silent(ids[last]); over()
        talking.held(); opens(); speaks()
        talking.silent(ids[last])
        assertEquals("he is speaking", Stage.Listening, talking.stage)
    }

    @Test fun aThoughtThatWasTakenForTheEndLosesNothing() {
        talking.held(); opens()
        speaks(); talking.paused(ids[0])
        assertEquals("the first ends as the next begins", listOf(false, true), microphones.map { it.open })
        assertNull("however long he thinks", limits[1])
        opens(which = 1)
        assertEquals("he is not told to begin", listOf(Tone.Listening), tones)
        talking.spoke(ids[1])
        assertEquals("not before the first is safe", Stage.Sending, talking.stage)
        hearings[0].says("Remind me to buy bread.")
        assertEquals(Stage.Listening, talking.stage)
        talking.taken(ids[0])
        assertEquals("no tone into his words", listOf(Tone.Listening), tones)
        talking.answered("7")
        assertEquals("nor June", emptyList<String>(), asked)
        talking.paused(ids[1]); hearings[1].says("And milk.")
        assertEquals(listOf("Remind me to buy bread.", "And milk."), outbox)
        talking.taken(ids[1])
        assertEquals(listOf(Tone.Listening, Tone.Sent), tones)
        time.pass(400)
        talking.answered("9")
        assertEquals(listOf("9"), asked)
        assertFalse("nothing listens while she speaks", microphones.any { it.open })
        talking.stop(); over()
    }

    @Test fun heMayGoOnAtAnyMomentUntilTheToneHasSounded() {
        // Once the first is in the outbox, and June does not have it yet.
        talking.held(); opens(); says("One.")
        opens(which = 1); talking.spoke(ids[1])
        assertEquals(Stage.Listening, talking.stage)
        time.pass(Talking.TAKEN)
        assertEquals("the first waits by itself", Stage.Listening, talking.stage)
        talking.stop()
        time.pass(400)
        // Into the tone.
        talking.held(); opens(); says("One.")
        val tail = ids.size - 1
        opens(which = tail)
        talking.taken(ids[last])
        assertTrue(microphones[tail].open)
        talking.spoke(ids[tail])
        time.pass(400)
        assertEquals(Stage.Listening, talking.stage)
        assertTrue("the tone's end does not close it", microphones[tail].open)
        // And all of it, before a slow phone has made out the first.
        talking.stop(); time.pass(400)
        talking.held(); opens(); speaks(); talking.paused(ids[last])
        val next = ids.size - 1
        opens(which = next); talking.spoke(ids[next]); talking.paused(ids[next])
        hearings[last].says("One.")
        hearings[next].says("Two.")
        assertEquals(listOf("One.", "Two."), outbox.takeLast(2))
        assertEquals(Stage.Sending, talking.stage)
    }

    @Test fun whatHeSaidAfterAPauseOutlivesAFailure() {
        // The first gave no words: it is kept, and he goes on.
        talking.held(); opens(); speaks(); talking.paused(ids[0])
        opens(which = 1); talking.spoke(ids[1])
        hearings[0].done!!(null)
        assertEquals(Dictating.Stage.Kept, made[0].stage)
        assertEquals(Stage.Listening, talking.stage)
        talking.paused(ids[1]); hearings[1].says("Two.")
        assertEquals(listOf("Two."), outbox)
        talking.stop(); time.pass(400)
        // The headphones go in the middle of the second.
        alert.notice = null
        talking.held(); opens(); speaks(); talking.paused(ids[last])
        val next = ids.size - 1
        opens(which = next); talking.spoke(ids[next])
        talking.interrupted("gone")
        assertEquals(Dictating.Stage.Kept, made[next].stage)
        assertEquals("gone", alert.notice)
        hearings[last].says("One.")
        assertEquals("One.", outbox.last())
        over()
        // Nothing said there: nothing kept, whatever the noise.
        alert.notice = null
        talking.held(); opens(); speaks(); talking.paused(ids[last])
        opens(which = ids.size - 1)
        talking.interrupted("gone")
        assertNull(alert.notice)
        over()
    }

    @Test fun aSecondHoldAtOnceIsTheFirst() {
        talking.held()
        talking.held()
        opens()
        talking.held()
        time.pass(Talking.TWICE - 1)
        talking.held()
        assertEquals(Stage.Listening, talking.stage)
        assertEquals(1, begun)
        assertEquals(listOf(Tone.Listening), tones)
    }

    @Test fun aLaterHoldSendsOrCloses() {
        talking.held(); opens(); time.pass(Talking.TWICE)
        speaks()
        talking.held()
        assertEquals("no pause needed", Stage.Sending, talking.stage)
        talking.held()
        hearings[last].says("Call the dentist.")
        assertEquals(listOf("Call the dentist."), outbox)
        assertEquals(1, begun)
        talking.stop(); over()
        talking.held(); opens(); time.pass(Talking.TWICE)
        talking.held()
        assertEquals(Tone.Closed, tones.last())
        assertEquals(1, outbox.size)
        over()
    }

    @Test fun aHoldWhileSheSpeaksOrThinksIsHisTurn() {
        asks()
        talking.held()
        assertEquals(Stage.Listening, talking.stage)
        opens(); says("Wait, tomorrow.")
        talking.taken(ids[last]); time.pass(400)
        talking.answered("7")
        talking.answered("8")
        talking.held()
        assertEquals(1, june.hushed)
        assertEquals(Stage.Listening, talking.stage)
        opens(); says("Shorter.")
        talking.taken(ids[last]); time.pass(400)
        assertEquals("what was left of the old answer is not read", listOf("7"), asked)
        assertTrue(phone.up)
    }

    @Test fun aTapWhileSheSpeaksEndsIt() {
        asks()
        talking.tapped()
        assertEquals("nothing to stop yet", Stage.Waiting, talking.stage)
        talking.answered("7"); talking.rests(true)
        val late = june.saying!!
        talking.tapped()
        assertEquals(1, june.hushed)
        assertEquals("he heard it stop", listOf(Tone.Listening, Tone.Sent), tones)
        late()
        assertEquals("no microphone after it", 1, begun)
        over()
    }

    @Test fun headphonesThatGoWhileHeSpeaksKeepHisWords() {
        talking.held(); opens(); speaks()
        talking.interrupted("Recording stopped: the headphones went.")
        assertEquals("Recording stopped: the headphones went.", alert.notice)
        assertEquals(Dictating.Stage.Kept, made[0].stage)
        assertEquals("no tone: nothing to hear it with", listOf(Tone.Listening), tones)
        assertEquals(emptyList<String>(), outbox)
        over()
        // With nothing said, nothing is kept.
        alert.notice = null
        talking.held(); opens(loud = 20)
        talking.interrupted("Recording stopped: the headphones went.")
        assertEquals(Dictating.Stage.Idle, made[last].stage)
        assertNull(alert.notice)
        over()
    }

    @Test fun headphonesThatGoLaterStopNothingHeSent() {
        talking.held(); opens(); speaks(); talking.paused(ids[last])
        talking.interrupted("gone")
        hearings[last].says("Call the dentist.")
        assertEquals(listOf("Call the dentist."), outbox)
        assertNull(alert.notice)
        assertEquals("and it starts nothing new", "", june.expects)
        over()
        asks(); talking.answered("7"); talking.rests(true)
        val late = june.saying!!
        talking.interrupted("gone")
        late()
        assertEquals(2, begun)
        over()
    }

    @Test fun theHeadphonesMicrophoneMayNotOpen() {
        talking.held()
        microphones[last].stopped!!("The headphones' microphone did not open.")
        assertEquals(listOf(Tone.Closed), tones)
        over()
        // Or it closes in the middle.
        talking.held(); opens(); speaks()
        microphones[last].stopped!!("Recording stopped: another app took the microphone.")
        assertEquals(Dictating.Stage.Kept, made[last].stage)
        assertEquals("Recording stopped: another app took the microphone.", alert.notice)
        assertEquals(Tone.Closed, tones.last())
        over()
    }

    @Test fun itDoesNotBeginInACallAndEndsIfOneComes() {
        phone.refusal = "a call"
        talking.held()
        assertEquals(emptyList<Stage>(), phone.shown)
        assertEquals(emptyList<Tone>(), tones)
        assertFalse(phone.up)
        phone.refusal = null
        asks(); talking.answered("7"); talking.rests(true)
        // It rang and ended while she spoke, or he opened the screen and speaks there.
        phone.refusal = "a call"
        june.said()
        assertEquals("the microphone stays shut", 1, begun)
        over()
    }

    @Test fun androidMayNotAllowIt() {
        phone.allows = false
        talking.held()
        assertEquals(0, begun)
        over()
        // Or allow it only once he has thought better of it.
        phone.slow = true
        talking.held()
        talking.stop()
        phone.ready!!(true)
        assertEquals(0, begun)
        over()
    }

    @Test fun withoutTheNetworkItWaitsInTheOutboxAndSaysSo() {
        talking.held(); opens(); says("Call the dentist.")
        time.pass(Talking.TAKEN - 1)
        assertEquals(Stage.Sending, talking.stage)
        time.pass(1)
        assertEquals(1, phone.waits)
        assertEquals("not the tone for sent", listOf(Tone.Listening, Tone.Closed), tones)
        over()
        talking.taken(ids[0])
        assertEquals("too late to begin again", Stage.Idle, talking.stage)
    }

    @Test fun wordsThatCouldNotBeMadeOutAreKept() {
        talking.held(); opens(); speaks(); talking.paused(ids[last])
        hearings[last].done!!(null)
        assertEquals(Dictating.Stage.Kept, made[0].stage)
        assertEquals("The words could not be made out.", alert.notice)
        assertEquals(Tone.Closed, tones.last())
        over()
    }

    @Test fun anAnswerThatNeverComesEndsIt() {
        asks()
        talking.rests(false)
        time.pass(Talking.ANSWER)
        assertEquals(Tone.Closed, tones.last())
        over()
        // She has it and does nothing.
        asks()
        talking.rests(false)
        talking.rests(true)
        time.pass(Talking.NOTHING)
        assertEquals("the microphone opens only after an answer", 2, begun)
        assertEquals(Tone.Closed, tones.last())
        over()
        talking.answered("9")
        assertEquals(emptyList<String>(), asked)
    }

    @Test fun nothingFromAnEarlierExchangeReachesTheNext() {
        talking.held(); opens(); says("One.")
        talking.stop()
        talking.held(); opens()
        talking.taken(ids[0])
        talking.answered("7")
        assertEquals(Stage.Listening, talking.stage)
        assertEquals(emptyList<String>(), asked)
        // The first message arrives late, while the second is on its way.
        says("Two.")
        talking.taken(ids[0])
        assertEquals("not this one", Stage.Sending, talking.stage)
        talking.taken(ids[last]); time.pass(400)
        talking.held(); opens()
        // A hold while the last tone still sounds.
        time.pass(Talking.TWICE); talking.held()
        assertEquals(Stage.Idle, talking.stage)
        talking.held()
        time.pass(400)
        assertTrue("the old end does not end the new one", phone.up)
        assertEquals(Stage.Listening, talking.stage)
    }

    @Test fun stopThrowsAwayWhatHeWasSaying() {
        talking.held(); opens(); speaks()
        talking.stop()
        assertEquals(Dictating.Stage.Idle, made[0].stage)
        assertNull(alert.notice)
        assertEquals(emptyList<String>(), outbox)
        over()
        // Also when he has finished, and his words are not known yet.
        talking.held(); opens(); speaks(); talking.paused(ids[last])
        talking.stop()
        assertEquals(Dictating.Stage.Idle, made[last].stage)
        assertNull("nobody waits for them", hearings[last].done)
        over()
        talking.stop()
        talking.interrupted("gone")
        talking.spoke(ids[0]); talking.paused(ids[0]); talking.silent(ids[0]); talking.tapped()
        assertEquals("nothing is on", Stage.Idle, phone.shown.last())
    }

    // What June's view says about his message.

    private fun state(running: Boolean, queued: Int = 0, looking: Boolean = false) = """"state":{"running":$running,"queued":$queued${if (looking) ",\"looking\":true" else ""}}"""
    private fun user(id: Int, ref: String) = """{"kind":"user","id":"$id","ref":"$ref","text":"x"}"""
    private fun june(id: Int, text: String = "Yes.", more: String = """"answers":"app","streaming":false""") = """{"kind":"assistant","id":"$id","text":"$text",$more}"""
    private fun put(vararg items: String, state: String = "") = JSONObject("""{"type":"view","changes":[${items.joinToString(",") { """{"op":"put","item":$it}""" }}]${if (state.isEmpty()) "" else ",$state"}}""")
    private fun view(vararg items: String, state: String) = JSONObject("""{"type":"view","items":[${items.joinToString(",")}],$state}""")

    @Test fun onlyWhatAnswersHimIsRead() {
        val answer = Answer("mine")
        assertEquals(emptyList<String>(), answer.read(view(user(3, "other"), june(4), state = state(false))))
        assertFalse(answer.taken)
        assertFalse("not about his message yet", answer.rests)
        assertEquals(emptyList<String>(), answer.read(put(user(10, "mine"), state = state(true))))
        assertTrue(answer.taken)
        assertFalse(answer.rests)
        assertEquals(emptyList<String>(), answer.read(put(june(11, more = """"answers":"app","streaming":true"""))))
        assertEquals(listOf("11"), answer.read(put(june(11))))
        assertEquals("once", emptyList<String>(), answer.read(put(june(11))))
        assertEquals(emptyList<String>(), answer.read(put(june(12, more = """"answers":"","streaming":false"""), june(13, more = """"answers":"app","private":true"""), june(14, more = """"answers":"app","error":"no""""),
            june(15, "QUIET"), june(16, " "), june(9), june(17, more = """"answers":"gui","streaming":false"""))))
        assertEquals(listOf("18", "19"), answer.read(put("""{"kind":"patter","id":"18","text":"Still at it."}""", june(19), state = state(false, queued = 1))))
        assertFalse(answer.rests)
        answer.read(put(state = state(false)))
        assertTrue(answer.rests)
        answer.read(put(state = state(true, looking = true)))
        assertTrue("a check of her own", answer.rests)
    }

    @Test fun aNewConnectionRepeatsNothingAndMissesNothing() {
        val answer = Answer("mine")
        answer.read(put(user(10, "mine"), june(11), state = state(true)))
        assertEquals(listOf("12"), answer.read(view(june(4), user(10, "mine"), june(11), june(12), state = state(false))))
        assertTrue(answer.rests)
    }
}
