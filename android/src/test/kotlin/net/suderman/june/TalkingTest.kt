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

/** Android, as strict as it is: it throws at a listener added twice or removed twice, and remembers what is not given back. */
internal class FakeLender : Lender {
    val out = LinkedHashSet<String>()
    var allows = true
    /** Android takes its time to show the service. */
    var slow = false
    var ready: ((Boolean) -> Unit)? = null
    var alone = false
    /** Another app keeps the sound, or the headphones their microphone. */
    var greedy = false
    var stuck = false
    private fun once(what: String, on: Boolean) = check(if (on) out.add(what) else out.remove(what)) { "$what ${if (on) "twice" else "not there"}" }
    override fun awake(on: Boolean) { if (on) out += "awake" else out -= "awake" }
    override fun calls(on: Boolean) = once("calls", on)
    override fun serve(ready: (Boolean) -> Unit) { out += "service"; if (slow) this.ready = ready else ready(allows) }
    override fun unserve() { check("service" in out); out -= "service" }
    override fun focus(alone: Boolean): Boolean { check("service" in out) { "focus without the service" }; if (greedy) return false; out += "focus"; this.alone = alone; return true }
    override fun unfocus() = once("focus", false)
    override fun take(): Boolean { if (stuck) return false; once("call", true); return true }
    override fun give() = once("call", false)
}

/** A whole hands-free exchange, without a phone, headphones or June. */
class TalkingTest {
    private val time = FakeTime()
    private val tones = ArrayList<Tone>()
    private val asked = ArrayList<String>()
    private val alert = DictationTest.FakeAlert()
    private val turns = ArrayList<FakeTurn>()
    private val hearings = ArrayList<DictationTest.FakeHearing>()
    private val made = ArrayList<Dictating>()
    private val ids = ArrayList<String>()
    /** Sent so far. */
    private val outbox = ArrayList<String>()

    /** The microphone, and what it tells. SLOW holds back its last sound until [drained]. */
    private inner class FakeTurn(val wait: Long, val told: Told) : Turn {
        override val first = Recording()
        var now = first
        var open = true
        var slow = false
        override fun close() { if (open) { open = false; if (!slow) drained() } }
        fun drained() { now.end(); told.over() }
        fun hears(loud: Int = 3000, millis: Int = 1000) { now.add(pcm(millis, loud)) }
        fun fails(why: String) { told.stopped(why); open = false; drained() }
        fun fills() { told.full(); open = false; drained() }
    }

    private inner class FakePhone(private val android: FakeLender) : Phone {
        val borrowed = Borrowed(android)
        var refusal: String? = null
        var waits = 0
        var fulls = 0
        val shown = ArrayList<Pair<Stage, Boolean>>()
        override fun refuses() = refusal
        override fun begin(ready: (Boolean) -> Unit) = borrowed.begin(ready)
        override fun shows(stage: Stage, open: Boolean) { shown += stage to open }
        override fun call() = borrowed.call()
        override fun music() = borrowed.music()
        override fun play(tone: Tone, done: () -> Unit) { tones += tone; time.after(400, done) }
        override fun waits() { waits++ }
        override fun full() { fulls++ }
        override fun end() = borrowed.end()
    }

    private inner class FakeReplies : Replies {
        var open = false
        var expects = ""
        var saying: ((Ending) -> Unit)? = null
        var hushed = 0
        override fun open() { open = true }
        override fun expect(id: String) { expects = id }
        override fun say(item: String, done: (Ending) -> Unit) { asked += item; saying = done; assertFalse("in music, not in a call", "call" in android.out); assertFalse("never into an open microphone", turns.any { it.open }) }
        override fun hush() { if (saying != null) hushed++; saying = null }
        override fun close() { open = false; hush() }
        fun said(how: Ending = Ending.Said) { val done = saying!!; saying = null; done(how) }
    }

    private val android = FakeLender()
    private val phone = FakePhone(android)
    private val june = FakeReplies()
    private val talking = Talking(phone, june, time, { wait, told -> FakeTurn(wait, told).also { turns += it } }) { id ->
        ids += id
        val microphone = object : Microphone { override fun open(into: Recording, started: () -> Unit, stopped: (String) -> Unit) = started(); override fun close() {} }
        val hearing = DictationTest.FakeHearing().also { hearings += it }
        Dictating(microphone, hearing, alert, outside = true) { words, done -> outbox += words; done(null) }.also { made += it }
    }

    private val ear get() = turns.last()
    /** Message N, the last by default, is WORDS to the recogniser. */
    private fun words(words: String, n: Int = made.size - 1) = hearings[n].says(words)
    private fun opens(loud: Int = 3000) { ear.hears(loud); ear.told.opened() }
    private fun speaks() { ear.hears(); ear.now.voiced = true; ear.told.spoke() }
    /** He stops for long enough. The number of the message that ends. */
    private fun pauses(): Int { ear.now.end(); ear.now = Recording(); val ended = made.size - 1; ear.told.paused(ear.now); return ended }
    private fun says(words: String): Int { speaks(); return pauses().also { words(words, it) } }
    /** Up to where June has his message and the tone has sounded. */
    private fun asks(words: String = "What is next?") { talking.held(); opens(); val n = says(words); talking.taken(ids[n]); time.pass(400) }
    private fun answer(item: String) = talking.answered(Reply(item, answer = true))
    private fun aside(item: String) = talking.answered(Reply(item, answer = false))
    private fun over() {
        assertEquals(Stage.Idle, talking.stage)
        time.pass(400)
        assertEquals("everything given back", emptySet<String>(), android.out)
        assertFalse(june.open)
        assertEquals(0, time.waiting)
        assertFalse(turns.any { it.open })
        assertEquals(Stage.Idle to false, phone.shown.last())
    }
    private fun kept(n: Int) = made[n].stage == Dictating.Stage.Kept

    @Test fun aWholeConversationNeedsOneHold() {
        talking.held()
        assertEquals(setOf("awake", "calls", "service", "focus", "call"), android.out)
        assertTrue("not even a notification sounds while he speaks", android.alone)
        assertTrue(june.open)
        assertEquals("not before he is heard", emptyList<Tone>(), tones)
        opens()
        assertEquals(listOf(Tone.Listening), tones)
        time.pass(3000)
        says("What is next?")
        assertEquals(listOf("What is next?"), outbox)
        assertEquals("the notification says that the microphone is open", Stage.Sending to true, phone.shown.last())
        assertEquals("not before June has it", listOf(Tone.Listening), tones)
        assertEquals(ids[0], june.expects)
        talking.taken(ids[0])
        assertEquals(listOf(Tone.Listening, Tone.Sent), tones)
        answer("7")
        assertEquals("her words wait for the tone", emptyList<String>(), asked)
        time.pass(400)
        assertEquals(listOf("7"), asked)
        assertEquals(Stage.Speaking, talking.stage)
        assertFalse(android.alone)
        answer("9")
        talking.she(Her.Done)
        assertEquals("one at a time", listOf("7"), asked)
        june.said()
        assertEquals(listOf("7", "9"), asked)
        june.said()
        assertEquals("now he may go on", Stage.Listening, talking.stage)
        opens()
        val n = says("And after that?")
        assertEquals(listOf("What is next?", "And after that?"), outbox)
        assertNotEquals(ids[0], ids[n])
        talking.taken(ids[n])
        time.pass(400)
        answer("12")
        talking.she(Her.Done)
        june.said()
        opens(loud = 20)
        assertEquals(listOf(Talking.FIRST, Talking.AGAIN, Talking.AGAIN), turns.map { it.wait })
        ear.told.silent()
        assertEquals("silence closes it", Tone.Closed, tones.last())
        assertEquals(2, outbox.size)
        assertNull("and is no failure", alert.notice)
        over()
    }

    // When the microphone may open by itself.

    @Test fun onlyAnAnswerHeardToItsEndOpensTheMicrophone() {
        for ((how, tone) in listOf(Ending.Failed to Tone.Closed, Ending.Taken to Tone.Sent)) {
            asks(); answer("7"); talking.she(Her.Done)
            val before = turns.size
            june.said(how)
            assertEquals("$how", before, turns.size)
            assertEquals("a tone only when the sound is hers", tone, tones.last())
            over()
        }
        // The first of two cut short is no answer either, even if the second waits.
        asks(); answer("8"); answer("9"); june.said(Ending.Failed)
        assertFalse("9" in asked)
        over()
    }

    @Test fun whatSheSaysOnTheWayIsNoAnswer() {
        asks()
        aside("7")
        assertEquals("he hears it", listOf("7"), asked)
        june.said()
        talking.she(Her.Done)
        assertEquals("she may show it a moment later", Stage.Waiting, talking.stage)
        time.pass(Talking.DONE)
        assertEquals(1, turns.size)
        assertEquals(Tone.Closed, tones.last())
        over()
    }

    @Test fun sheMayStillBeAtWorkAfterAnAnswer() {
        asks()
        answer("7")
        june.said()
        assertEquals(Stage.Waiting, talking.stage)
        time.pass(60_000)
        assertEquals(Stage.Waiting, talking.stage)
        answer("8")
        june.said()
        talking.she(Her.Done)
        assertEquals(Stage.Listening, talking.stage)
        assertEquals(2, turns.size)
    }

    @Test fun aMessageFromElsewhereEndsIt() {
        asks()
        assertEquals(Stage.Waiting to false, phone.shown.last())
        answer("7"); answer("8")
        talking.she(Her.Elsewhere)
        assertEquals("she finishes", Stage.Speaking, talking.stage)
        june.said()
        assertEquals(listOf("7", "8"), asked)
        june.said()
        assertEquals("the conversation is elsewhere now", 1, turns.size)
        assertEquals(Tone.Closed, tones.last())
        over()
    }

    @Test fun anAnswerThatNeverComesEndsIt() {
        asks()
        time.pass(Talking.ANSWER)
        assertEquals(Tone.Closed, tones.last())
        over()
        // She has it and does nothing.
        asks()
        talking.she(Her.Still)
        time.pass(Talking.NOTHING - 1)
        assertEquals(Stage.Waiting, talking.stage)
        time.pass(1)
        assertEquals("the microphone opens only after an answer", 2, turns.size)
        assertEquals(Tone.Closed, tones.last())
        over()
        answer("9")
        assertEquals(emptyList<String>(), asked)
    }

    @Test fun itMayNoLongerBeAllowedWhenItWouldOpen() {
        asks(); answer("7"); talking.she(Her.Done)
        // It rang and ended while she spoke, he took a permission away, or he opened the screen and speaks there.
        phone.refusal = "a permission is missing"
        june.said()
        assertEquals("the microphone stays shut", 1, turns.size)
        over()
        // Between his hold and the service, too.
        phone.refusal = null
        android.slow = true
        talking.held()
        phone.refusal = "June is not the assistant"
        android.ready!!(true)
        assertEquals(1, turns.size)
        over()
    }

    // What becomes of what he said.

    @Test fun silenceIsToldByTheSoundAndNotTheClock() {
        talking.held()
        opens(loud = 20)
        time.pass(60_000)
        assertEquals("a slow phone may still be listening through it", Stage.Listening, talking.stage)
        ear.told.silent()
        assertFalse(ear.open)
        assertTrue("the headphones stay as they are until the tone is out", "call" in android.out)
        assertEquals(listOf(Tone.Listening, Tone.Closed), tones)
        over()
    }

    @Test fun aHoldDuringTheLastToneBeginsAnew() {
        talking.held(); opens(loud = 20); ear.told.silent()
        assertEquals(Stage.Idle, talking.stage)
        talking.held()
        assertEquals(Stage.Listening, talking.stage)
        time.pass(400)
        assertEquals("the old end does not end the new one", setOf("awake", "calls", "service", "focus", "call"), android.out)
        assertTrue(ear.open)
        opens(loud = 20); ear.told.silent()
        over()
    }

    @Test fun aThoughtThatWasTakenForTheEndLosesNothing() {
        talking.held(); opens()
        speaks(); pauses()
        assertTrue("it stays open", ear.open)
        assertEquals(1, turns.size)
        speaks()
        assertEquals("his own turn again at once", Stage.Listening, talking.stage)
        assertEquals("he is not told to begin", listOf(Tone.Listening), tones)
        words("Remind me to buy bread.", 0)
        talking.taken(ids[0])
        assertEquals("no tone into his words", listOf(Tone.Listening), tones)
        answer("7")
        assertEquals("nor June", emptyList<String>(), asked)
        assertEquals(1, pauses()); words("And milk.", 1)
        assertEquals(listOf("Remind me to buy bread.", "And milk."), outbox)
        assertEquals(ids[1], june.expects)
        talking.taken(ids[1])
        assertEquals(listOf(Tone.Listening, Tone.Sent), tones)
        time.pass(400)
        answer("9")
        assertEquals(listOf("9"), asked)
        talking.stop(); over()
    }

    @Test fun heMayGoOnAtAnyMomentUntilTheToneHasSounded() {
        // Once the first is in the outbox, and June does not have it yet.
        talking.held(); opens(); says("One.")
        speaks()
        assertEquals(Stage.Listening, talking.stage)
        time.pass(Talking.TAKEN)
        assertEquals("the first waits by itself", Stage.Listening, talking.stage)
        talking.stop(); over()
        // Into the tone.
        talking.held(); opens(); val one = says("One.")
        talking.taken(ids[one])
        speaks()
        time.pass(400)
        assertEquals(Stage.Listening, talking.stage)
        assertTrue("the tone's end does not close it", ear.open)
        talking.stop(); over()
        // And all of it, before a slow phone has made out the first.
        talking.held(); opens(); speaks(); val a = pauses(); speaks(); val b = pauses()
        words("One.", a); words("Two.", b)
        assertEquals(listOf("One.", "Two."), outbox.takeLast(2))
        assertEquals(Stage.Sending, talking.stage)
        assertEquals(ids[b], june.expects)
    }

    @Test fun aSoftWordAfterThePauseGoesToo() {
        // The voice detector missed it. It shows once the microphone is closed.
        talking.held(); opens(); val one = says("Move it to four.")
        talking.taken(ids[one])
        ear.hears(loud = 400, millis = 300)
        answer("7")
        time.pass(400)
        assertFalse(ear.open)
        assertEquals("June waits until its words are known", emptyList<String>(), asked)
        words("No, five.")
        assertEquals(listOf("Move it to four.", "No, five."), outbox)
        talking.taken(ids.last()); time.pass(400)
        assertEquals("that was to the first", emptyList<String>(), asked)
        answer("9")
        assertEquals(listOf("9"), asked)
        talking.stop(); over()
        // There were no words in it, so June answers what she has.
        for (loud in listOf(20, 400)) {
            alert.notice = null; asked.clear()
            talking.held(); opens(); val n = says("Move it to four.")
            talking.taken(ids[n]); ear.hears(loud); answer("7"); talking.she(Her.Done)
            time.pass(400)
            if (loud > 20) { assertEquals(emptyList<String>(), asked); words("") }
            assertEquals(listOf("7"), asked)
            assertEquals("kept, unless it was quiet", if (loud > 20) "No words could be made out." else null, alert.notice)
            june.said()
            assertEquals(Stage.Listening, talking.stage)
            talking.stop(); over()
        }
    }

    @Test fun aSoftAnswerInTheReopenedMicrophoneIsSent() {
        asks(); answer("7"); talking.she(Her.Done); june.said()
        ear.hears(loud = 20); ear.told.opened(); ear.hears(loud = 300, millis = 250)
        ear.told.silent()
        assertEquals(Stage.Sending, talking.stage)
        words("No.")
        assertEquals("No.", outbox.last())
        talking.taken(ids.last()); time.pass(400)
        // Noise that gives no words closes it.
        answer("9"); talking.she(Her.Done); june.said()
        opens(); ear.told.silent(); words("")
        assertEquals(Tone.Closed, tones.last())
        assertTrue("never dropped", kept(made.size - 1))
        over()
    }

    @Test fun whatIsNotAllInYetIsWaitedFor() {
        talking.held(); opens(loud = 20); time.pass(Talking.TWICE)
        ear.slow = true
        talking.held()
        // His word was still on its way through the recorder.
        ear.hears(loud = 2000, millis = 300)
        talking.held()
        ear.drained()
        assertEquals(Stage.Sending, talking.stage)
        words("Yes.")
        assertEquals(listOf("Yes."), outbox)
        assertEquals(1, turns.size)
        // June waits for the last of it too.
        talking.stop(); over()
        talking.held(); opens(); ear.slow = true
        talking.taken(ids[says("One.")]); time.pass(400)
        answer("7")
        assertEquals(emptyList<String>(), asked)
        ear.drained()
        assertEquals(listOf("7"), asked)
    }

    @Test fun whatHeSaidAfterAPauseOutlivesAFailure() {
        // The first gave no words: it is kept, and he goes on.
        talking.held(); opens(); speaks(); pauses()
        speaks()
        hearings[0].done!!(null)
        assertTrue(kept(0))
        assertEquals(Stage.Listening, talking.stage)
        words("Two.", pauses())
        assertEquals(listOf("Two."), outbox)
        talking.stop(); over()
        // It failed before he went on: closed, and what he adds softly just then still goes.
        talking.held(); opens(); speaks(); val n = pauses()
        ear.hears(loud = 400)
        hearings[n].done!!(null)
        assertEquals(Tone.Closed, tones.last())
        words("Three.")
        assertEquals("Three.", outbox.last())
        over()
    }

    // Holds.

    @Test fun aSecondHoldAtOnceIsTheFirst() {
        talking.held()
        talking.held()
        opens()
        talking.held()
        time.pass(Talking.TWICE - 1)
        talking.held()
        assertEquals(Stage.Listening, talking.stage)
        assertTrue(ear.open)
        assertEquals(1, turns.size)
        assertEquals(listOf(Tone.Listening), tones)
    }

    @Test fun aLaterHoldSendsOrCloses() {
        talking.held(); opens(); time.pass(Talking.TWICE)
        speaks()
        talking.held()
        assertEquals("no pause needed", Stage.Sending to false, phone.shown.last())
        words("Call the dentist.")
        talking.taken(ids.last())
        answer("7")
        assertEquals("not into the tone", emptyList<String>(), asked)
        time.pass(400)
        assertEquals("she answers with the microphone closed", listOf("7"), asked)
        talking.stop(); over()
        // What the voice detector heard goes, however soft.
        talking.held(); opens(loud = 20); time.pass(Talking.TWICE)
        ear.now.voiced = true; ear.told.spoke()
        talking.held()
        assertEquals(Stage.Sending, talking.stage)
        words("Softly."); outbox -= "Softly."
        talking.stop(); over()
        // Also when he went on after a pause.
        talking.held(); opens(); says("One."); outbox -= "One."; speaks()
        talking.held()
        assertFalse(ear.open)
        talking.stop(); over()
        talking.held(); opens(loud = 20); time.pass(Talking.TWICE)
        talking.held()
        assertEquals(Tone.Closed, tones.last())
        assertEquals(1, outbox.size)
        over()
    }

    @Test fun aHoldWhileItIsSentBeginsAnotherMessage() {
        for (byHold in listOf(false, true)) {
            talking.held(); opens(); time.pass(Talking.TWICE); speaks()
            val one = if (byHold) { talking.held(); made.size - 1 } else pauses()
            assertEquals(Stage.Sending, talking.stage)
            val before = turns.size
            talking.held()
            assertEquals(before + 1, turns.size)
            assertEquals("one microphone at a time", listOf(ear), turns.filter { it.open })
            opens()
            assertEquals("never silence", Tone.Listening, tones.last())
            words("One.", one)
            assertEquals("the first goes by itself", "One.", outbox.last())
            says("Two.")
            assertEquals("Two.", outbox.last())
            talking.stop(); over()
        }
    }

    @Test fun aHoldWhileSheSpeaksOrThinksIsHisTurn() {
        asks()
        talking.held()
        assertEquals(Stage.Listening, talking.stage)
        opens(); talking.taken(ids[says("Wait, tomorrow.")]); time.pass(400)
        answer("7")
        answer("8")
        talking.held()
        assertEquals(1, june.hushed)
        assertEquals(Stage.Listening, talking.stage)
        opens(); talking.taken(ids[says("Shorter.")]); time.pass(400)
        assertEquals("what was left of the old answer is not read", listOf("7"), asked)
        assertTrue("service" in android.out)
    }

    @Test fun aTapWhileSheSpeaksEndsIt() {
        asks()
        talking.tapped()
        assertEquals("nothing to stop yet", Stage.Waiting, talking.stage)
        answer("7"); talking.she(Her.Done)
        val late = june.saying!!
        talking.tapped()
        assertEquals(1, june.hushed)
        assertEquals("he heard it stop", listOf(Tone.Listening, Tone.Sent), tones)
        late(Ending.Said)
        assertEquals("no microphone after it", 1, turns.size)
        over()
    }

    // Ways out.

    @Test fun headphonesThatGoWhileHeSpeaksKeepHisWords() {
        talking.held(); opens(); speaks()
        talking.interrupted("Recording stopped: the headphones went.")
        assertEquals("Recording stopped: the headphones went.", alert.notice)
        assertTrue(kept(0))
        assertEquals("no tone: nothing to hear it with", listOf(Tone.Listening), tones)
        assertEquals(emptyList<String>(), outbox)
        over()
        // With nothing said, nothing is kept.
        alert.notice = null
        talking.held(); opens(loud = 20)
        talking.interrupted("Recording stopped: the headphones went.")
        assertEquals(Dictating.Stage.Idle, made.last().stage)
        assertNull(alert.notice)
        over()
        // In the middle of what he added after a pause: that is kept, and the first is sent.
        talking.held(); opens(); speaks(); val one = pauses(); speaks()
        talking.interrupted("gone")
        assertTrue(kept(one + 1))
        assertEquals("gone", alert.notice)
        words("One.", one)
        assertEquals(listOf("One."), outbox)
        over()
    }

    @Test fun headphonesThatGoLaterStopNothingHeSent() {
        talking.held(); opens(); speaks(); val n = pauses()
        talking.interrupted("gone")
        words("Call the dentist.", n)
        assertEquals(listOf("Call the dentist."), outbox)
        assertNull(alert.notice)
        assertEquals("and it starts nothing new", "", june.expects)
        over()
    }

    @Test fun theHeadphonesMicrophoneMayNotOpen() {
        talking.held()
        ear.fails("The headphones' microphone did not open.")
        assertEquals(listOf(Tone.Closed), tones)
        over()
        android.stuck = true
        talking.held()
        assertEquals("nothing is opened then", 1, turns.size)
        assertEquals(listOf(Tone.Closed, Tone.Closed), tones)
        over()
        android.stuck = false; android.greedy = true
        talking.held()
        assertEquals("another app keeps the sound", 2, tones.size)
        over()
        android.greedy = false
        // Or it closes in the middle.
        talking.held(); opens(); speaks()
        ear.fails("Recording stopped: another app took the microphone.")
        assertTrue(kept(made.size - 1))
        assertEquals("Recording stopped: another app took the microphone.", alert.notice)
        assertEquals(Tone.Closed, tones.last())
        over()
        // Or when the first is on its way, which goes on.
        talking.held(); opens(); val n = says("One.")
        ear.fails("The microphone stopped.")
        talking.taken(ids[n]); time.pass(400); answer("7")
        assertEquals(listOf("7"), asked)
    }

    @Test fun afterFiveMinutesWhatHeSaidGoes() {
        talking.held(); opens(); says("One."); speaks()
        ear.fills()
        assertEquals(Tone.Closed, tones.last())
        assertEquals(1, phone.fulls)
        words("Two.")
        assertEquals(listOf("One.", "Two."), outbox)
        over()
        // Full in the pause after the last message: nothing was cut off.
        talking.held(); opens(); val n = says("Three.")
        ear.fills()
        assertEquals(1, phone.fulls)
        talking.taken(ids[n]); time.pass(400); answer("7")
        assertEquals(listOf("7"), asked)
    }

    @Test fun stopThrowsAwayOnlyWhatHeWasSaying() {
        talking.held(); opens(); speaks()
        talking.stop()
        assertEquals(Dictating.Stage.Idle, made[0].stage)
        assertNull(alert.notice)
        over()
        // What he had finished is his to send later.
        talking.held(); opens(); speaks(); val n = pauses()
        talking.stop()
        assertTrue(kept(n))
        assertEquals("Stopped before it was sent.", alert.notice)
        assertEquals("he stopped it: no tone", listOf(Tone.Listening, Tone.Listening), tones)
        words("Call the dentist.", n)
        assertEquals("not by itself", emptyList<String>(), outbox)
        made[n].finish()
        assertEquals(listOf("Call the dentist."), outbox)
        over()
        // The one before, too, when he has gone on.
        talking.held(); opens(); speaks(); val a = pauses(); speaks()
        talking.stop()
        assertTrue(kept(a))
        assertEquals(Dictating.Stage.Idle, made[a + 1].stage)
        over()
        talking.stop()
        talking.interrupted("gone")
        talking.taken(ids[0]); talking.tapped()
        over()
    }

    @Test fun everyWayOutGivesEverythingBack() {
        val states = linkedMapOf<String, () -> Unit>(
            "starting" to { android.slow = true; talking.held() },
            "opening" to { talking.held() },
            "listening" to { talking.held(); opens(loud = 20); time.pass(Talking.TWICE) },
            "speaking" to { talking.held(); opens(); speaks(); time.pass(Talking.TWICE) },
            "not all in" to { talking.held(); opens(); speaks(); time.pass(Talking.TWICE); ear.slow = true; talking.held() },
            "recognising" to { talking.held(); opens(); speaks(); pauses() },
            "sending" to { talking.held(); opens(); says("One.") },
            "sent by hold" to { talking.held(); opens(); speaks(); time.pass(Talking.TWICE); talking.held(); words("One.") },
            "going on" to { talking.held(); opens(); says("One."); speaks() },
            "tone" to { talking.held(); opens(); talking.taken(ids[says("One.")]) },
            "soft word" to { talking.held(); opens(); val n = says("One."); talking.taken(ids[n]); ear.hears(loud = 400); time.pass(400) },
            "waiting" to { asks() },
            "she speaks" to { asks(); answer("7") },
            "reopened" to { asks(); answer("7"); talking.she(Her.Done); june.said() },
            "closing" to { talking.held(); opens(loud = 20); ear.told.silent() },
        )
        val events = linkedMapOf<String, () -> Unit>(
            "stop" to { talking.stop() },
            "hold" to { talking.held() },
            "headphones" to { talking.interrupted("Recording stopped: the headphones went.") },
            "call" to { talking.interrupted("Recording stopped: a call came.") },
            "microphone" to { turns.lastOrNull()?.takeIf { it.open }?.fails("The microphone stopped.") ?: talking.stop() },
            "sound taken" to { june.saying?.let { june.saying = null; it(Ending.Taken) } ?: talking.interrupted("Recording stopped: another app took the sound.") },
            "her voice fails" to { june.saying?.let { june.saying = null; it(Ending.Failed) } ?: talking.stop() },
        )
        for ((state, reach) in states) for ((event, happen) in events) {
            reach()
            happen()
            // Android shows the service at last, and the recorder hands over the rest.
            android.slow = false
            android.ready?.also { android.ready = null }?.invoke(true)
            turns.filter { it.slow && !it.open }.forEach { it.slow = false; it.drained() }
            // A hold may have begun another: nothing is said in it.
            if (event == "hold") { turns.lastOrNull()?.takeIf { it.open }?.told?.silent() }
            hearings.forEach { it.done?.invoke(Heard("")) }
            time.pass(10 * 60_000)
            assertEquals("$event while $state", emptySet<String>(), android.out)
            assertEquals("$event while $state", Stage.Idle, talking.stage)
            assertFalse("$event while $state", turns.any { it.open } || june.open || made.any { it.open })
            assertEquals("$event while $state", 0, time.waiting)
        }
    }

    @Test fun itDoesNotBeginInACall() {
        phone.refusal = "a call"
        talking.held()
        assertEquals(emptyList<Pair<Stage, Boolean>>(), phone.shown)
        assertEquals(emptyList<Tone>(), tones)
        assertEquals(emptySet<String>(), android.out)
    }

    @Test fun androidMayNotAllowIt() {
        android.allows = false
        talking.held()
        assertEquals(0, turns.size)
        over()
        // Or allow it only once he has thought better of it.
        android.slow = true
        talking.held()
        talking.stop()
        android.ready!!(true)
        assertEquals(0, turns.size)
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
        talking.held(); opens(); speaks(); val n = pauses()
        hearings[n].done!!(null)
        assertTrue(kept(n))
        assertEquals("The words could not be made out.", alert.notice)
        assertEquals(Tone.Closed, tones.last())
        over()
    }

    @Test fun nothingFromAnEarlierExchangeReachesTheNext() {
        talking.held(); opens(); says("One.")
        val old = ear
        talking.stop()
        talking.held(); opens()
        talking.taken(ids[0])
        answer("7")
        old.told.spoke(); old.told.silent(); old.told.opened()
        assertEquals(Stage.Listening, talking.stage)
        assertTrue(ear.open)
        assertEquals(emptyList<String>(), asked)
        // The first message arrives late, while the second is on its way.
        val two = says("Two.")
        talking.taken(ids[0])
        assertEquals("not this one", Stage.Sending, talking.stage)
        old.told.paused(Recording())
        talking.taken(ids[two])
        assertEquals(Stage.Waiting, talking.stage)
    }

    // What June's view says about his message.

    private fun state(running: Boolean, queued: Int = 0, looking: Boolean = false) = """"state":{"running":$running,"queued":$queued${if (looking) ",\"looking\":true" else ""}}"""
    private fun user(id: Int, ref: String) = """{"kind":"user","id":"$id","ref":"$ref","text":"x"}"""
    private fun june(id: Int, text: String = "Yes.", more: String = """"answers":"app","streaming":false,"alert":"app"""") = """{"kind":"assistant","id":"$id","text":"$text",$more}"""
    private fun put(vararg items: String, state: String = "") = JSONObject("""{"type":"view","changes":[${items.joinToString(",") { """{"op":"put","item":$it}""" }}]${if (state.isEmpty()) "" else ",$state"}}""")
    private fun view(vararg items: String, state: String) = JSONObject("""{"type":"view","items":[${items.joinToString(",")}],$state}""")
    private fun Answer.new(frame: JSONObject) = read(frame).map { it.item to it.answer }
    private fun mine() = Answer().apply { about("mine") }

    @Test fun onlyWhatAnswersHimIsRead() {
        val answer = mine()
        assertEquals(emptyList<Any>(), answer.new(view(user(3, "other"), june(4), state = state(false))))
        assertFalse(answer.taken)
        assertEquals("not about his message yet", Her.Working, answer.her)
        assertEquals(emptyList<Any>(), answer.new(put(user(10, "mine"), state = state(false))))
        assertTrue(answer.taken)
        assertEquals(Her.Still, answer.her)
        answer.new(put(state = state(true)))
        assertEquals(Her.Working, answer.her)
        assertEquals(emptyList<Any>(), answer.new(put(june(11, more = """"answers":"app","streaming":true"""))))
        assertEquals(listOf("11" to true), answer.new(put(june(11))))
        assertEquals("once", emptyList<Any>(), answer.new(put(june(11))))
        assertEquals(emptyList<Any>(), answer.new(put(june(12, more = """"answers":"","streaming":false"""), june(13, more = """"answers":"app","private":true"""), june(14, more = """"answers":"app","error":"no""""),
            june(15, "QUIET"), june(16, " "), june(9), june(17, more = """"answers":"gui","streaming":false"""))))
        assertEquals("said on the way", listOf("18" to false, "19" to false), answer.new(put("""{"kind":"patter","id":"18","text":"Still at it."}""", june(19, more = """"answers":"app","streaming":false"""), state = state(false, queued = 1))))
        assertEquals("something is queued", Her.Working, answer.her)
        answer.new(put(state = state(false)))
        assertEquals(Her.Done, answer.her)
        answer.new(put(state = state(true, looking = true)))
        assertEquals("a check of her own", Her.Done, answer.her)
    }

    @Test fun aMessageFromAnybodyElseEndsWhatAnswersHim() {
        val answer = mine()
        assertEquals(listOf("11" to true), answer.new(put(user(10, "mine"), june(11), user(12, "typed"), june(13), state = state(true))))
        assertEquals(Her.Elsewhere, answer.her)
        assertEquals("nor later", emptyList<Any>(), answer.new(put(user(16, "again"), june(14), """{"kind":"patter","id":"15","text":"Hm."}""")))
        // One without a mark of its own, from another client.
        val next = mine()
        next.new(put(user(10, "mine"), """{"kind":"user","id":"11","text":"x"}"""))
        assertEquals(Her.Elsewhere, next.her)
        // One before his does not count, nor one of June's private checks.
        val last = mine()
        last.new(put(user(9, "typed"), user(10, "mine"), """{"kind":"user","id":"11","text":"x","private":true}""", state = state(false)))
        assertEquals(Her.Still, last.her)
    }

    @Test fun aMessageIntoATurnThatRunsIsNotDoneYet() {
        // Her state came when the connection opened, before he had said a word, and is not told again.
        val answer = Answer()
        answer.new(view(user(3, "other"), """{"kind":"user","id":"4","text":"x"}""", state = state(true)))
        assertFalse("nothing is asked for", answer.taken)
        answer.about("mine")
        answer.new(put(user(10, "mine")))
        assertEquals(Her.Working, answer.her)
        answer.new(put(june(11)))
        assertEquals(Her.Working, answer.her)
        answer.new(put(state = state(false)))
        assertEquals(Her.Done, answer.her)
        // So it is for the message after it.
        answer.about("next")
        answer.new(put(user(12, "next")))
        assertEquals("she has not begun with this one", Her.Still, answer.her)
        answer.new(put(user(13, "typed")))
        answer.about("third"); answer.new(put(user(14, "third")))
        assertEquals(Her.Still, answer.her)
    }

    @Test fun aNewConnectionRepeatsNothingAndMissesNothing() {
        val answer = mine()
        answer.new(put(user(10, "mine"), june(11), state = state(true)))
        assertEquals(listOf("12" to true), answer.new(view(june(4), user(10, "mine"), june(11), june(12), state = state(false))))
        assertEquals(Her.Done, answer.her)
    }
}
