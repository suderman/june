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
        val sound = Recording()
        val dealer = Dealer(sound, Pauses { if (it.max() > 200 / 32768f) .9f else 0f }, wait, Room(), told)
        override val first = dealer.first
        var now = first
        var open = true
        var slow = false
        /** Asked to close once nobody speaks; [rests] when nobody does. BUSY is somebody in the middle of a word. */
        var leaving = false
        var busy = false
        override fun leave() { leaving = true; if (!busy) told.silent() }
        fun rests() { busy = false; if (leaving) told.silent() }
        override fun close() { if (open) { open = false; if (!slow) drained() } }
        fun drained() { now.end(); told.over() }
        fun hears(loud: Int = 3000, millis: Int = 1000) { now.add(pcm(millis, loud)) }
        fun fails(why: String) { told.stopped(why) }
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
        /** How long until it is heard, and her word or two then. Null: this phone has no voice. */
        var word: Pair<Long, Long>? = null
        /** Asked for, heard, and heard to the end. */
        var asked = 0
        var heard = 0
        var whole = 0
        private var stop = {}
        override fun acknowledge(begun: () -> Unit, done: () -> Unit) {
            asked++
            assertFalse("in music, not in a call", "call" in this@TalkingTest.android.out)
            assertFalse("never into an open microphone", turns.any { it.open })
            val (wait, long) = word ?: return done()
            stop = time.after(wait) { heard++; begun(); stop = time.after(long) { stop = {}; whole++; done() } }
        }
        override fun hush() { stop(); stop = {} }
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
    private fun speaks() { ear.hears(); ear.now.voiced = true; ear.leaving = false; ear.told.spoke() }
    /** He stops for long enough. The number of the message that ends. */
    private fun pauses(): Int { ear.now.end(); ear.now = Recording(); val ended = made.size - 1; ear.told.paused(ear.now); return ended }
    private fun says(words: String): Int { speaks(); return pauses().also { words(words, it) } }
    /** Up to where June has his message and the tone has sounded. */
    private fun asks(words: String = "What is next?") { talking.held(); opens(); val n = says(words); talking.taken(ids[n]); time.pass(400) }
    /** June answers his message N, the last by default that is with her. */
    private fun answer(item: String, n: Int = ids.indexOf(june.expects)) = talking.answered(Reply(item, answer = true, ids.getOrElse(n) { "" }))
    private fun aside(item: String, n: Int = ids.indexOf(june.expects)) = talking.answered(Reply(item, answer = false, ids.getOrElse(n) { "" }))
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

    // What fills a wait: that June has it, and patter.

    /** From the end of the sent tone, where [asks] leaves off, until its wait is one. */
    private val soon = Talking.ACKNOWLEDGE - 400
    private fun hm(item: String, spare: Boolean = true) = talking.answered(Reply(item, answer = false, june.expects, patter = true, spare = spare))

    @Test fun aQuickAnswerNeedsNoWordBefore() {
        phone.word = 500L to 600L
        // Her answer, or her first words on the way to it, any time before it is a wait, and then in a quick exchange.
        for (at in listOf(0L, 1000L, soon - 1)) {
            asks(); time.pass(at); answer("7")
            assertEquals("7", asked.last())
            time.pass(9000); june.said(); talking.she(Her.Done)
            opens(); talking.taken(ids[says("And then?")]); time.pass(400); talking.she(Her.Working); time.pass(at); aside("8")
            assertEquals("8", asked.last())
            time.pass(9000)
            assertEquals("$at", 0, phone.asked)
            talking.stop(); over()
        }
        // He asks one thing after another, each before the wait for the last is one.
        asks()
        repeat(4) { time.pass(soon - 1000); talking.held(); opens(); talking.taken(ids[says("And this.")]); time.pass(400) }
        time.pass(soon - 1)
        assertEquals(0, phone.asked)
        time.pass(1)
        assertEquals("the last of them became a wait", 1, phone.asked)
        talking.stop(); over()
        // He goes on for longer than that before the microphone is closed: he waits from the end of it.
        talking.held(); opens(); talking.taken(ids[says("One.")]); speaks(); time.pass(soon + 2000)
        val last = pauses(); words("And two.", last); talking.taken(ids[last]); time.pass(400 + soon - 1)
        assertEquals(1, phone.asked)
        time.pass(1)
        assertEquals(2, phone.asked)
        talking.stop(); over()
    }

    @Test fun inAWaitSheSaysOnceThatSheHasIt() {
        phone.word = 500L to 600L
        asks(); time.pass(soon - 1)
        assertEquals(0, phone.asked)
        time.pass(1)
        assertEquals(1, phone.asked)
        assertEquals("nothing says that she listens", Stage.Waiting to false, phone.shown.last())
        time.pass(500)
        assertEquals(1, phone.heard)
        // Her answer comes in the middle of it, and June may tell again that she has his message.
        answer("7"); talking.taken(ids[0])
        assertEquals("not over it", emptyList<String>(), asked)
        time.pass(600)
        assertEquals("and at once after it", listOf("7"), asked)
        assertEquals(1, turns.size)
        june.said(); time.pass(9000); answer("8"); june.said()
        assertEquals("once", 1, phone.asked)
        talking.she(Her.Done)
        assertEquals("only her answer opens the microphone", 2, turns.size)
        opens(); talking.taken(ids[says("And then?")]); time.pass(400); talking.she(Her.Working); time.pass(soon + 1100)
        assertEquals("and again when his next takes long", 2, phone.whole)
        // What he adds before she has said anything has its tone.
        talking.held(); opens(); talking.taken(ids[says("And milk.")]); time.pass(14_000)
        assertEquals(2, phone.asked)
        talking.stop(); over()
        // The next conversation is another.
        asks(); time.pass(soon + 1100)
        assertEquals(3, phone.whole)
        talking.stop(); over()
    }

    @Test fun herOwnWordsTakeItsPlaceUntilItIsHeard() {
        phone.word = 500L to 600L
        asks(); time.pass(soon + 499); aside("8")
        assertEquals(listOf("8"), asked)
        time.pass(5000)
        assertEquals("nor is it said later", 0, phone.heard)
        talking.stop(); over()
        // Nor is patter that he chose to hear followed by it.
        asks(); hm("9", spare = false); assertEquals("9", asked.last())
        time.pass(3000); june.said(); time.pass(9000)
        assertEquals(0, phone.heard)
        talking.stop(); over()
    }

    @Test fun sheSaysItOnlyWhileSheIsAtIt() {
        phone.word = 500L to 600L
        // She has it and does nothing, which ends it, or somebody else wrote.
        asks(); talking.she(Her.Still); time.pass(Talking.NOTHING); over()
        asks(); talking.she(Her.Still); time.pass(soon); assertEquals(0, phone.asked)
        talking.she(Her.Done); assertEquals("nor once she rests", 0, phone.asked)
        talking.she(Her.Working)
        assertEquals("she begins late", 1, phone.asked)
        talking.stop(); over()
    }

    @Test fun sheSaysItOnlyOfWhatSheHasAndAllOfIt() {
        phone.word = 500L to 600L
        // It never reached her.
        talking.held(); opens(); says("One."); time.pass(Talking.TAKEN); over()
        // Nothing was said, or no words were found.
        talking.held(); opens(loud = 20); ear.told.silent(); over()
        talking.held(); opens(); speaks(); val n = pauses(); hearings[n].done!!(null); ear.told.silent(); time.pass(9000); talking.stop(); over()
        assertEquals(0, phone.asked)
        // One went and what he added did not: the low note says so, and she does not say the contrary.
        talking.held(); opens(); val one = says("One."); talking.taken(ids[one]); speaks(); hearings[pauses()].done!!(null); time.pass(9000)
        assertEquals(Tone.Closed, tones.last())
        assertEquals(0, phone.asked)
        talking.stop(); over()
        // So it is with a sound after his message, until it is known whether there were words in it.
        for (words in listOf("Yeah.", "")) {
            val before = phone.asked
            talking.held(); opens(); val n = says("One."); talking.taken(ids[n]); ear.hears(loud = 400, millis = 300); time.pass(9000)
            assertFalse(ear.open)
            assertEquals("not before that", before, phone.asked)
            words(words); time.pass(2000)
            assertEquals(words, if (words.isEmpty()) before + 1 else before, phone.asked)
            assertEquals(words, if (words.isEmpty()) Tone.Sent else Tone.Closed, tones.last())
            talking.stop(); over()
        }
        phone.asked = 0; phone.whole = 0
        // Nor into his words, however long he goes on.
        talking.held(); opens(); talking.taken(ids[says("One.")]); speaks(); time.pass(9000)
        assertEquals(0, phone.asked)
        talking.taken(ids[says("Two.")]); time.pass(9000)
        assertEquals(1, phone.whole)
        talking.stop(); over()
    }

    @Test fun inALongWaitHeHearsPatterNowAndThen() {
        phone.word = 500L to 600L
        asks()
        // As the daemon writes it: after ten seconds, then every 25.
        time.pass(9600); hm("a")
        assertEquals("too soon after the word that she has it", emptyList<String>(), asked)
        assertEquals(1, phone.whole)
        time.pass(4999)
        assertEquals(emptyList<String>(), asked)
        time.pass(1)
        assertEquals("a", asked.last())
        // Another while it is said, and each 25 seconds.
        hm("b"); june.said()
        for (item in listOf("c", "d", "e", "f")) { time.pass(25_000); hm(item); if (june.saying != null) june.said() }
        assertEquals("not every one, and none that is old", listOf("a", "d", "f"), asked)
        // Her own words, or hers with the answer already, leave no room for one.
        aside("7"); june.said(); hm("g"); time.pass(Talking.COMPANY - 1)
        assertEquals("7", asked.last())
        time.pass(1); hm("h"); assertEquals("h", asked.last()); june.said()
        time.pass(Talking.APART); answer("8"); june.said(); talking.she(Her.Done); hm("i")
        assertEquals("8", asked.last())
        assertEquals(2, turns.size)
        talking.stop(); over()
        time.pass(60_000)
        assertEquals("8", asked.last())
        // She rests without an answer, or somebody else wrote: small talk is over too.
        for (her in listOf(Her.Done, Her.Still)) {
            asks(); time.pass(Talking.COMPANY); talking.she(her); hm("j")
            assertEquals("$her", "8", asked.last())
            talking.stop(); over()
        }
    }

    @Test fun patterNeverKeepsHimFromHerWords() {
        phone.word = 500L to 600L
        for (spare in listOf(true, false)) {
            // Her answer comes in the middle of a line, with another waiting.
            asks(); time.pass(Talking.COMPANY); hm("a", spare); hm("b", spare)
            assertEquals("a", asked.last())
            val old = june.saying!!
            answer("7")
            assertEquals("7", asked.last())
            old(Ending.Said)
            assertEquals("the end of the old one means nothing", Stage.Speaking, talking.stage)
            june.said(); time.pass(1000)
            assertEquals("nor is the other said after her answer", "7", asked.last())
            talking.she(Her.Done)
            assertEquals(Stage.Listening, talking.stage)
            talking.stop(); over()
        }
        // A line that cannot be said ends nothing, and another app's sound does.
        asks(); time.pass(Talking.COMPANY); hm("a"); june.said(Ending.Failed)
        assertEquals(Stage.Waiting, talking.stage)
        answer("7"); assertEquals("7", asked.last()); talking.stop(); over()
        asks(); time.pass(Talking.COMPANY); hm("a"); june.said(Ending.Taken); over()
        // Something he said is kept while a line is said: its tone is not over the line.
        talking.held(); opens(); talking.taken(ids[says("One.")]); ear.hears(loud = 400, millis = 300); time.pass(Talking.COMPANY); hm("a"); assertEquals("a", asked.last())
        words("Yeah."); val hushed = june.hushed; answer("8")
        assertEquals(hushed + 1, june.hushed)
        assertEquals(Tone.Closed, tones.last())
        time.pass(400); assertEquals("8", asked.last())
        talking.stop(); over()
    }

    @Test fun aHoldWithoutAWordBeginsTheWaitAfresh() {
        phone.word = 500L to 600L
        fun nothing() { talking.held(); opens(loud = 20); ear.told.silent(); assertEquals(Stage.Waiting, talking.stage) }
        // Before the word that she has it, or while it is asked for: it comes later. Once he has heard it, it does not.
        for ((at, more) in listOf(3000L to 1, soon + 100 to 1, soon + 800 to 0)) {
            asks(); time.pass(at); nothing()
            val before = phone.heard
            time.pass(Talking.ACKNOWLEDGE - 1); assertEquals("$at", before, phone.heard)
            time.pass(501); assertEquals("$at", before + more, phone.heard)
            time.pass(2000); hm("$at"); time.pass(7000)
            assertEquals("and patter", "$at", asked.last())
            // Cut off by another, the next comes in its time.
            nothing(); time.pass(Talking.COMPANY); hm("$at again"); assertEquals("$at again", asked.last())
            talking.stop(); over()
        }
        // Patter from before the hold is old by then.
        asks(); time.pass(Talking.COMPANY - 2000); hm("old"); nothing(); time.pass(Talking.COMPANY)
        assertFalse("old" in asked)
        talking.stop(); over()
        // June has said something of her own to it already.
        asks(); aside("7"); june.said(); nothing(); val before = phone.asked; time.pass(9000)
        assertEquals(before, phone.asked)
        talking.stop(); over()
    }

    @Test fun everythingHeDoesSilencesBoth() {
        phone.word = 500L to 600L
        // Before the word is heard, in the middle of it, before a line of patter, and in the middle of that.
        for (at in listOf(3000L, soon + 100, soon + 800, 12_000L, 16_000L)) for (end in listOf({ talking.stop() }, { talking.interrupted("The headphones went.") }, { talking.interrupted("A call.", Tone.Closed) }, null)) {
            asks()
            if (at > 10_000) { time.pass(10_000); hm("$at"); time.pass(at - 10_000) } else time.pass(at)
            val whole = phone.whole; val lines = asked.size
            if (end != null) end()
            else {
                // A hold opens his microphone, in which nothing of hers is to be heard, nor after it.
                talking.held()
                assertTrue(ear.open)
                opens(loud = 20)
                time.pass(7000); ear.told.silent(); time.pass(5000)
                assertEquals("$at", lines, asked.size)
                talking.stop()
            }
            time.pass(20_000)
            assertEquals("$at", whole, phone.whole)
            assertEquals("$at", lines, asked.size)
            assertNull(june.saying)
            over()
        }
    }

    @Test fun theWordsAreCutFromTheirSilence() {
        val words = Receipt.words(pcm(900, 0) + pcm(300, 3000) + pcm(100, 0) + pcm(300, 3000) + pcm(700, 0))!!
        // pcm() is at 16 kHz and her voice at 24, so what is 700 ms there is 467 here, with 40 kept on either side.
        assertEquals(700 * 16 + 2 * 960, words.size / 2)
        fun peak(sound: ByteArray) = java.nio.ByteBuffer.wrap(sound).order(java.nio.ByteOrder.LITTLE_ENDIAN).asShortBuffer().let { s -> (0 until s.limit()).maxOf { kotlin.math.abs(s[it].toInt()) } }
        assertEquals("no further than four times", 12000, peak(words))
        assertEquals("as loud as a sentence", 24000, peak(Receipt.words(pcm(300, 12000))!!))
        assertEquals("and never less than it was", 30000, peak(Receipt.words(pcm(300, 30000))!!))
        assertNull("silence is no receipt", Receipt.words(pcm(900, 20)))
        assertNull("nor is a voice that goes on and on", Receipt.words(pcm(3000, 3000)))
        assertNull(Receipt.words(ByteArray(0)))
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

    @Test fun patterKeepsItGoing() {
        asks()
        repeat(3) { time.pass(Talking.ANSWER - 1); hm("$it"); june.said() }
        assertEquals(Stage.Waiting, talking.stage)
        assertEquals("nor does the microphone open", 1, turns.size)
        answer("7")
        hm("8")
        assertEquals("it does not cut in", Stage.Speaking, talking.stage)
        june.said()
        talking.she(Her.Done)
        assertEquals(listOf("0", "1", "2", "7"), asked)
        assertEquals("her answer opens it", 2, turns.size)
    }

    @Test fun anAnswerThatNeverComesEndsIt() {
        asks()
        time.pass(soon + Talking.ANSWER)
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
        assertEquals(Tone.Closed, tones.last())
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
        assertEquals("not into the tone", emptyList<String>(), asked)
        time.pass(400)
        assertEquals("then what she said to the first", listOf("7"), asked)
        answer("9")
        june.said()
        assertEquals(listOf("7", "9"), asked)
        talking.stop(); over()
    }

    @Test fun onlyTheAnswerToTheLastOpensTheMicrophone() {
        fun two() { talking.held(); opens(); says("One."); speaks(); talking.taken(ids[made.size - 2]); answer("7"); talking.she(Her.Done); talking.taken(ids[says("Two.")]); time.pass(400) }
        two()
        assertEquals("7", asked.last())
        june.said()
        talking.she(Her.Done)
        assertEquals("that was to the first", 1, turns.size)
        assertEquals(Stage.Waiting, talking.stage)
        time.pass(Talking.DONE)
        assertEquals("she says nothing to the second", Tone.Closed, tones.last())
        over()
        two(); june.said(); answer("8"); talking.she(Her.Done); june.said()
        assertEquals(Stage.Listening, talking.stage)
        assertEquals(3, turns.size)
        // What she says to the first may still come after he has heard that the second is sent.
        talking.stop(); over()
        talking.held(); opens(); val one = says("One."); speaks(); talking.taken(ids[one]); talking.taken(ids[says("Two.")]); time.pass(400)
        answer("5", one)
        assertEquals("5", asked.last())
        june.said()
        talking.she(Her.Done)
        assertEquals(Stage.Waiting, talking.stage)
        talking.stop(); over()
        // Nothing came of the second: the first is the last again.
        talking.held(); opens(); val first = says("One."); speaks(); talking.taken(ids[first]); answer("6", first); talking.she(Her.Done)
        val n = pauses(); hearings[n].done!!(null)
        assertTrue(kept(n))
        time.pass(800)
        assertEquals("6", asked.last())
        june.said()
        assertEquals(Stage.Listening, talking.stage)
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
        assertFalse(ear.leaving)
        talking.stop(); over()
        // The tone ends in the middle of a word, which the detector has not made up its mind about.
        talking.held(); opens(); val n = says("One.")
        talking.taken(ids[n]); ear.busy = true; answer("7")
        time.pass(400)
        assertTrue("not cut off", ear.open)
        assertTrue(ear.leaving)
        assertEquals("nor spoken over", emptyList<String>(), asked)
        speaks()
        assertEquals(Stage.Listening, talking.stage)
        talking.stop(); over()
        talking.held(); opens(); talking.taken(ids[says("One.")]); ear.busy = true; answer("7"); time.pass(400)
        time.pass(Talking.TAKEN)
        assertEquals("June has it, however long that lasts", Stage.Waiting, talking.stage)
        ear.rests()
        assertFalse("it was none", ear.open)
        assertEquals(listOf("7"), asked)
        talking.stop(); over()
        // And all of it, before a slow phone has made out the first.
        talking.held(); opens(); speaks(); val a = pauses(); speaks(); val b = pauses()
        words("One.", a); words("Two.", b)
        assertEquals(listOf("One.", "Two."), outbox.takeLast(2))
        assertEquals(Stage.Sending, talking.stage)
        assertEquals(ids[b], june.expects)
    }

    @Test fun whatNobodySpokeIsKeptAndNotSent() {
        // Words are found in noise, too.
        for ((words, why) in listOf("Yeah." to "No voice was heard in it, so it was not sent.", "" to "No words could be made out.")) {
            alert.notice = null; asked.clear()
            talking.held(); opens(); val n = says("Move it to four.")
            val sent = outbox.size
            talking.taken(ids[n]); ear.hears(loud = 400, millis = 300); answer("7"); talking.she(Her.Done)
            time.pass(400)
            assertFalse(ear.open)
            assertEquals("June answers what he did send", listOf("7"), asked)
            words(words)
            assertEquals(why, alert.notice)
            assertTrue(kept(made.size - 1))
            assertEquals(words.isEmpty(), made.last().noise)
            june.said()
            time.pass(400)
            talking.stop(); over()
        }
        // After a hold, too, unless he ends it with another.
        for (byHold in listOf(false, true)) {
            val sent = outbox.size
            talking.held(); opens(loud = 400); time.pass(Talking.TWICE)
            if (byHold) talking.held() else ear.told.silent()
            words("No.")
            assertEquals("$byHold", sent + (if (byHold) 1 else 0), outbox.size)
            if (byHold) talking.stop()
            over()
        }
        talking.held(); opens(); says("One."); speaks(); pauses(); ear.told.spoke(); ear.hears(loud = 400)
        val two = outbox.size
        talking.held(); words("No.")
        assertEquals(two, outbox.size)
        talking.stop(); over()
    }

    @Test fun aFollowUpCanBeAsSoftOrBriefAsDirectDictation() {
        for (clip in listOf(pcm(120, 120), pcm(1000, 400), pcm(800, 400) + pcm(1000, 0) + pcm(800, 9000))) {
            val audio = pcm(500, 0) + clip + pcm(6100, 0)
            val manual = ArrayList<String>()
            val mic = DictationTest.FakeMicrophone()
            val hearing = DictationTest.FakeHearing()
            val direct = Dictating(mic, hearing, alert) { text, done -> manual += text; done(null) }
            direct.start(); mic.started!!(); mic.into!!.add(audio); direct.finish(); hearing.says("Yes.")
            assertEquals(listOf("Yes."), manual)

            asks(); answer("7"); talking.she(Her.Done); june.said()
            val before = outbox.size
            val n = made.lastIndex
            ear.told.opened()
            ear.slow = true
            ear.sound.add(audio); ear.sound.end(); ear.dealer.run()
            if (!ear.open) ear.drained()
            words("Yes.", n)
            assertEquals(manual, outbox.drop(before))
            talking.stop(); over()
        }
    }

    @Test fun silenceAndEmptyFollowUpsDoNotGo() {
        for (loud in listOf(0, 400)) {
            asks(); answer("7"); talking.she(Her.Done); june.said()
            val sent = outbox.size
            opens(loud)
            words(if (loud == 0) "Invented." else "  ")
            ear.told.silent()
            assertEquals(sent, outbox.size)
            over()
        }
    }

    @Test fun theMicrophoneOpensOnlyWhereHeSeesIt() {
        // By itself, after an answer: the notification was turned off while she spoke.
        asks(); answer("7"); talking.she(Her.Done)
        android.allows = false
        june.said()
        assertEquals(1, turns.size)
        assertEquals(Tone.Closed, tones.last())
        over()
        // Android takes a moment to show it: nothing opens until then, and a hold meanwhile changes nothing.
        android.allows = true
        asks(); answer("8"); talking.she(Her.Done)
        val open = turns.size
        android.slow = true
        june.said()
        assertEquals(Stage.Listening to false, phone.shown.last())
        val ready = android.ready!!
        val services = android.out.count { it == "service" }
        talking.held()
        assertEquals(services, android.out.count { it == "service" })
        assertEquals(open, turns.size)
        assertEquals("the sound goes on in music", false, "call" in android.out)
        ready(true)
        assertEquals(open + 1, turns.size)
        opens()
        assertEquals(Stage.Listening to true, phone.shown.last())
        android.slow = false
        talking.stop(); over()
        ready(true)
        assertEquals("nothing late opens it", open + 1, turns.size)
        // It goes while he speaks: the microphone closes, he hears it, and his words are kept.
        talking.held(); opens(); speaks()
        talking.interrupted("Recording stopped: its notification was gone.", Tone.Closed)
        assertFalse(ear.open)
        assertTrue(kept(made.size - 1))
        assertEquals(Tone.Closed, tones.last())
        assertEquals("Recording stopped: its notification was gone.", alert.notice)
        over()
    }

    @Test fun whatIsKeptIsHeardToBe() {
        fun tail(add: () -> Unit) { tones.clear(); asked.clear(); talking.held(); opens(); val n = says("One."); ear.busy = true; add(); talking.taken(ids[n]); time.pass(400) }
        val both = listOf(Tone.Listening, Tone.Sent, Tone.Closed)
        // Words where the detector heard nobody, which shows only later: after what she is saying.
        tail { ear.hears(loud = 400, millis = 300) }; answer("7"); ear.rests(); words("Two.")
        assertEquals(both.take(2), tones)
        june.said()
        assertEquals(both, tones)
        talking.she(Her.Done)
        assertEquals("the microphone waits for the tone", Stage.Waiting, talking.stage)
        time.pass(400)
        assertEquals(Stage.Listening, talking.stage)
        talking.stop(); over()
        // At once, if she says nothing yet.
        tail { ear.hears(loud = 400, millis = 300) }; ear.rests(); words("Two.")
        assertEquals(both, tones)
        talking.stop(); over()
        // The recogniser fails at what he added, and at what he said before it.
        tail { ear.busy = false; speaks(); hearings[pauses()].done!!(null) }
        time.pass(400)
        assertEquals(both, tones)
        talking.stop(); over()
        tones.clear(); talking.held(); opens(); speaks(); val n = pauses(); speaks(); hearings[n].done!!(null)
        talking.taken(ids[says("Two.")]); time.pass(400)
        assertEquals(both, tones)
        talking.stop(); over()
        // She has the one before already, and he knows it: the closed tone alone.
        asks(); tones.clear(); talking.held(); opens(loud = 20); speaks(); ear.told.silent()
        assertEquals(both - Tone.Sent, tones)
        talking.stop(); over()
        // Noise is nothing he said, nor does what was kept follow him into the next exchange.
        tail { ear.hears(loud = 400, millis = 300) }; ear.rests(); words("")
        time.pass(400)
        assertEquals(both.take(2), tones)
        talking.stop(); over()
        tail { ear.hears(loud = 400, millis = 300) }; ear.rests(); answer("7"); talking.tapped(); words("Late."); over()
        asks()
        assertEquals(both.take(2), tones.takeLast(2))
        assertEquals(Tone.Sent, tones.last())
        talking.stop(); over()
    }

    @Test fun whatIsCutOffIsNotSentAsIfWhole() {
        // He begins as June closes the microphone, on silence or at the end of the exchange.
        for (end in listOf(false, true)) {
            if (end) { talking.held(); opens(); says("One.") } else { asks(); answer("7"); talking.she(Her.Done); june.said(); opens(loud = 20) }
            val sent = outbox.size
            ear.slow = true
            if (end) time.pass(Talking.TAKEN) else ear.told.silent()
            speaks(); ear.drained()
            words("Remind me to")
            assertEquals("$end", sent, outbox.size)
            assertEquals("It was cut off, so it was not sent.", alert.notice)
            assertEquals(Tone.Closed, tones.last())
            over()
        }
        // His own hold ends it where he wants. And a first message too soft to be sure of goes, since he held for it.
        talking.held(); opens(loud = 20); time.pass(Talking.TWICE); ear.slow = true
        talking.held(); speaks(); ear.told.silent(); ear.drained(); words("Yes.")
        assertEquals("Yes.", outbox.last())
        talking.stop(); over()
        asks(); answer("7"); talking.she(Her.Done); june.said(); opens(loud = 20); time.pass(Talking.TWICE); ear.slow = true
        talking.held(); ear.told.silent(); speaks(); ear.drained(); words("And yes.")
        assertEquals("And yes.", outbox.last())
        talking.stop(); over()
    }

    @Test fun juneTellsAgainAndAgainThatSheHasTheFirst() {
        talking.held(); opens(); val one = says("One."); speaks(); says("Two.")
        // Every change of her view says so, and the second is not with her.
        repeat(6) { time.pass(Talking.TAKEN / 5); talking.taken(ids[one]) }
        assertEquals(1, phone.waits)
        assertEquals(Tone.Closed, tones.last())
        over()
    }

    @Test fun itDoesNotGoOnForever() {
        fun goesOn(): Boolean { answer("7"); talking.she(Her.Done); june.said(); if (talking.stage != Stage.Listening) return false; opens(); talking.taken(ids[says("Go on.")]); time.pass(400); return true }
        asks()
        repeat(Talking.OFTEN) { assertTrue("$it", goesOn()) }
        assertFalse(goesOn())
        assertEquals(Tone.Closed, tones.last())
        over()
        // A hold shows that he is there.
        asks()
        repeat(Talking.OFTEN) { goesOn() }
        talking.held(); opens(); talking.taken(ids[says("Still here.")]); time.pass(400)
        assertTrue(goesOn())
        talking.stop(); over()
        asks(); time.pass(Talking.LONG / 5)
        repeat(4) { assertTrue(goesOn()); time.pass(Talking.LONG / 5) }
        talking.held(); opens(); talking.taken(ids[says("Still here.")]); time.pass(400)
        assertTrue(goesOn())
        talking.stop(); over()
        // The new exchange begins to count anew.
        asks(); time.pass(Talking.LONG / 5 - 400)
        repeat(4) { assertTrue(goesOn()); time.pass(Talking.LONG / 5 - 400) }
        assertFalse(goesOn())
        assertEquals(Tone.Closed, tones.last())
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
        // It failed before he went on: closed, though not on what he is adding just then.
        talking.held(); opens(); speaks(); val n = pauses()
        ear.busy = true
        hearings[n].done!!(null)
        assertTrue(ear.open)
        words("Three.", run { speaks(); pauses() })
        assertEquals("Three.", outbox.last())
        talking.stop(); over()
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
        talking.held(); opens(); time.pass(Talking.TWICE); speaks()
        val one = made.size - 1
        talking.held()
        assertEquals(Stage.Sending, talking.stage)
        talking.held()
        assertEquals(2, turns.size)
        assertEquals("one microphone at a time", listOf(ear), turns.filter { it.open })
        opens()
        assertEquals("never silence", Tone.Listening, tones.last())
        words("One.", one)
        assertEquals("the first goes by itself", "One.", outbox.last())
        val two = says("Two.")
        assertEquals("Two.", outbox.last())
        talking.taken(ids[one]); talking.taken(ids[two]); answer("5", one)
        time.pass(400)
        assertEquals("June answers both", listOf("5"), asked)
        talking.stop(); over()
    }

    @Test fun aHoldInThePauseSends() {
        // He does not know that the pause was long enough already.
        for (told in listOf(false, true)) {
            asked.clear()
            val before = turns.size
            talking.held(); opens(); time.pass(Talking.TWICE); val n = says("One.")
            if (told) talking.taken(ids[n])
            talking.held()
            assertFalse(ear.open)
            if (!told) { assertEquals(Stage.Sending, talking.stage); talking.taken(ids[n]) }
            assertEquals(Tone.Sent, tones.last())
            answer("7")
            assertEquals("the notification says that it is closed", Stage.Waiting to false, phone.shown.last())
            assertEquals("not into the tone", emptyList<String>(), asked)
            time.pass(400)
            assertEquals("nothing is started", before + 1, turns.size)
            assertEquals(listOf("7"), asked)
            talking.stop(); over()
        }
        // Before its words are known, and with the microphone's last sound still to come.
        talking.held(); opens(); speaks(); val n = pauses(); ear.slow = true
        talking.held(); talking.held()
        ear.drained()
        assertEquals(Stage.Sending, talking.stage)
        words("Two.", n)
        assertEquals("Two.", outbox.last())
        assertFalse(turns.any { it.open })
        talking.stop(); over()
    }

    @Test fun aHoldWhileSheThinksAddsAMessage() {
        asks()
        talking.held()
        assertEquals(Stage.Listening, talking.stage)
        opens(); answer("6", 0); val two = says("Wait, tomorrow."); talking.taken(ids[two]); time.pass(400)
        assertEquals("she had answered the first", listOf("6"), asked)
        june.said()
        // He held and said nothing: she answers all the same.
        talking.held(); opens(loud = 20); answer("7"); talking.she(Her.Done); ear.told.silent()
        assertEquals(listOf("6", "7"), asked)
        june.said()
        assertEquals(Stage.Listening, talking.stage)
        assertTrue("service" in android.out)
        talking.stop(); over()
    }

    @Test fun aHoldWhileSheSpeaksSilencesTheAnswer() {
        asks()
        answer("7")
        answer("8")
        val first = made.size - 1
        talking.held()
        assertEquals(1, june.hushed)
        assertEquals(Stage.Listening, talking.stage)
        answer("9", first - 1)
        opens(); talking.taken(ids[says("Shorter.")]); time.pass(400)
        assertEquals("what was left of the old answer is not read", listOf("7"), asked)
        talking.stop(); over()
        asks(); answer("7"); talking.she(Her.Done); talking.held(); opens(loud = 20); ear.told.silent()
        assertEquals("nor when he says nothing", listOf("7", "7"), asked)
        assertEquals(Tone.Closed, tones.last())
        over()
        // Nor in the next exchange.
        asks(); answer("7"); answer("8"); talking.tapped(); over()
        asks()
        assertFalse("8" in asked)
        talking.stop(); over()
        // She had not finished with the first, and does not answer the second.
        asks(); answer("7"); june.said(); talking.held(); opens(); talking.taken(ids[says("Shorter.")]); time.pass(400)
        val before = turns.size
        talking.she(Her.Done)
        time.pass(Talking.DONE)
        assertEquals("no answer, no microphone", before, turns.size)
        over()
        // What she said on the way was not the answer. That comes.
        asks(); aside("8"); talking.held(); opens(); answer("9"); talking.taken(ids[says("Shorter.")]); time.pass(400)
        assertEquals("9", asked.last())
        talking.stop(); over()
    }

    /** She listens again, and closes when he says nothing. */
    private fun again(turns: Int) {
        assertEquals("she listens again", turns, this.turns.size)
        assertEquals(Stage.Listening, talking.stage)
        assertTrue(ear.open)
        opens(loud = 20); ear.told.silent()
        over()
    }

    @Test fun aSwipeSendsEvenAShortFirstWordAndSheListensAgainAfterTheAnswer() {
        talking.held(); opens()
        talking.earbudTap()
        assertFalse(ear.open)
        assertEquals("he hears that at once", listOf(Tone.Listening, Tone.Finished), tones)
        words("Yes.")
        assertEquals(listOf("Yes."), outbox)
        talking.taken(ids.single()); time.pass(400)
        assertEquals(listOf(Tone.Listening, Tone.Finished, Tone.Sent), tones)
        answer("7"); talking.she(Her.Done); june.said()
        again(2)
    }

    @Test fun aSwipeFinishesTheFollowUpOnceEvenIfAPauseArrivesWhileDraining() {
        asks(); answer("7"); talking.she(Her.Done); june.said()
        opens(); speaks()
        ear.slow = true
        talking.earbudTap()
        assertFalse(ear.open)
        talking.earbudTap()
        assertEquals("one note for two swipes", 1, tones.count { it == Tone.Finished })
        val n = pauses()
        ear.drained()
        words("Next.", n)
        assertEquals(listOf("What is next?", "Next."), outbox)
        talking.taken(ids[n]); time.pass(400)
        answer("8"); talking.she(Her.Done); june.said()
        again(3)
    }

    @Test fun aSwipeWithNothingSaidEndsIt() {
        talking.held(); opens(0); talking.earbudTap()
        assertEquals("the closing tone, and no other", listOf(Tone.Listening, Tone.Closed), tones)
        over()
        assertTrue(outbox.isEmpty())
        // In the follow-up too.
        asks(); answer("7"); talking.she(Her.Done); june.said()
        opens(0); talking.earbudTap()
        over()
        assertEquals(1, outbox.size)
    }

    @Test fun aSwipeOverNoiseWithoutWordsEndsIt() {
        talking.held(); opens(); talking.earbudTap(); words("")
        time.pass(400)
        assertTrue(outbox.isEmpty())
        assertEquals(Tone.Closed, tones.last())
        over()
    }

    @Test fun aSwipeWithNothingAddedLetsHerAnswerWhatWasSentAndEndsIt() {
        asks()
        talking.held(); opens(0); talking.earbudTap(); time.pass(400)
        answer("7"); talking.she(Her.Done)
        assertEquals(listOf("7"), asked)
        june.said()
        assertEquals("he was done", 2, turns.size)
        over()
        // A hold begins afresh.
        asks(); answer("8"); talking.she(Her.Done); june.said()
        again(4)
    }

    @Test fun aSwipeJustAfterThePauseThatSentItSendsNothingTwice() {
        talking.held(); opens(); val n = says("Only once.")
        talking.earbudTap()
        assertFalse(ear.open)
        talking.taken(ids[n]); time.pass(400)
        answer("7"); talking.she(Her.Done); june.said()
        assertEquals(listOf("Only once."), outbox)
        again(2)
        // Nor when the words are found only after the swipe.
        talking.held(); opens(); speaks(); val late = pauses()
        talking.earbudTap()
        words("Later.", late)
        talking.taken(ids[late]); time.pass(400)
        answer("9"); talking.she(Her.Done); june.said()
        assertEquals(listOf("Only once.", "Later."), outbox)
        again(4)
    }

    @Test fun swipesDoNotKeepItGoingForEver() {
        talking.held()
        repeat(Talking.OFTEN + 1) { opens(); talking.earbudTap(); words("More."); talking.taken(ids.last()); time.pass(400); answer("$it"); talking.she(Her.Done); june.said(); talking.she(Her.Working) }
        assertEquals(Talking.OFTEN + 1, outbox.size)
        over()
    }

    @Test fun aMediaButtonDiscardsTheAutomaticFollowUpEvenWhileTheMicrophoneDrains() {
        asks()
        answer("7"); talking.she(Her.Done); june.said()
        assertTrue(talking.takesTap)
        opens(); speaks()
        ear.slow = true
        talking.tapped()
        assertFalse(ear.open)
        assertFalse(talking.takesTap)
        assertTrue(android.out.isEmpty())
        talking.tapped()
        pauses(); ear.drained()
        answer("8", 0); talking.she(Her.Done)
        time.pass(Talking.LONG)
        assertEquals(listOf("What is next?"), outbox)
        assertEquals(2, turns.size)
        over()
    }

    @Test fun anEarbudTapBeforeTheMicrophoneOpensPreventsALateStart() {
        android.slow = true
        talking.held()
        talking.earbudTap()
        android.ready!!(true)
        assertTrue(turns.isEmpty())
        over()
    }

    @Test fun aMediaButtonCanCancelBeforeTheAutomaticMicrophoneOpens() {
        asks()
        answer("7"); talking.she(Her.Done)
        android.slow = true
        june.said()
        assertTrue(talking.takesTap)
        talking.tapped()
        android.ready!!(true)
        assertEquals(1, turns.size)
        over()
    }

    @Test fun aMediaButtonLeavesAHoldAndAnAlreadySentMessageAlone() {
        talking.held(); opens()
        assertFalse(talking.takesTap)
        talking.tapped()
        assertTrue(ear.open)
        val n = says("First")
        talking.taken(ids[n]); time.pass(400)
        answer("7"); talking.she(Her.Done); june.said()
        opens(); time.pass(Talking.TWICE); speaks()
        talking.held()
        assertFalse(talking.takesTap)
        talking.tapped()
        words("Second")
        assertEquals(listOf("First", "Second"), outbox)
        talking.stop(); over()
    }

    @Test fun aTapWhileSheSpeaksEndsIt() {
        asks()
        talking.tapped()
        assertEquals("nothing to stop yet", Stage.Waiting, talking.stage)
        answer("7"); talking.she(Her.Done)
        val late = june.saying!!
        talking.earbudTap()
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
        assertEquals("another app keeps the sound", listOf(Tone.Closed, Tone.Closed, Tone.Closed), tones)
        over()
        android.greedy = false
        // Or it closes in the middle.
        talking.held(); opens(); speaks()
        ear.fails("Recording stopped: another app took the microphone.")
        assertTrue(kept(made.size - 1))
        assertEquals("Recording stopped: another app took the microphone.", alert.notice)
        assertEquals(Tone.Closed, tones.last())
        over()
        // Or while he adds to a message: what he added is not sent, and that is what he hears, not that something was.
        talking.held(); opens(); val first = says("One."); speaks(); talking.taken(ids[first])
        ear.fails("The microphone stopped.")
        assertTrue(kept(made.size - 1))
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
            "adding" to { asks(); talking.held(); opens(); speaks(); answer("7") },
            "in a word" to { talking.held(); opens(); val n = says("One."); talking.taken(ids[n]); ear.busy = true; time.pass(400) },
            "she speaks" to { asks(); answer("7") },
            "reopened" to { asks(); answer("7"); talking.she(Her.Done); june.said() },
            "reopening" to { asks(); answer("7"); talking.she(Her.Done); android.slow = true; june.said() },
            "kept" to { talking.held(); opens(); says("One."); ear.busy = true; speaks(); hearings[pauses()].done!!(null) },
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
            turns.filter { it.busy }.forEach { it.rests() }
            // A hold may have begun another: nothing is said in it.
            if (event == "hold") { turns.lastOrNull()?.takeIf { it.open }?.told?.silent() }
            hearings.forEach { it.done?.invoke(Heard("")) }
            time.pass(400)
            june.saying?.let { june.saying = null; it(Ending.Failed) }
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
        assertEquals("he hears that it will not", listOf(Tone.Closed), tones)
        assertEquals(0, turns.size)
        over()
    }

    @Test fun androidMayNotAllowIt() {
        android.allows = false
        talking.held()
        assertEquals(0, turns.size)
        assertEquals("he hears that it will not", listOf(Tone.Closed), tones)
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
    private fun taken(answer: Answer) = "mine" in answer.taken
    private fun Answer.new(frame: JSONObject) = read(frame).map { it.item to it.answer }
    private fun mine() = Answer { true }.apply { about("mine") }

    @Test fun onlyWhatAnswersHimIsRead() {
        val answer = mine()
        assertEquals(emptyList<Any>(), answer.new(view(user(3, "other"), june(4), state = state(false))))
        assertFalse(taken(answer))
        assertEquals("not about his message yet", Her.Working, answer.her)
        assertEquals(emptyList<Any>(), answer.new(put(user(10, "mine"), state = state(false))))
        assertTrue(taken(answer))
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

    @Test fun patterIsReadOnlyWhileHeWantsIt() {
        var patter = false
        val answer = Answer { patter }.apply { about("mine") }
        fun hm(id: Int) = """{"kind":"patter","id":"$id","text":"Hm."}"""
        fun read(frame: JSONObject) = answer.read(frame).map { it.item to it.spare }
        assertEquals(listOf("11" to true, "12" to false), read(put(user(10, "mine"), hm(11), june(12, more = """"answers":"app","streaming":false"""), state = state(true))))
        patter = true
        assertEquals("not what he did not want before", listOf("13" to false), read(view(user(10, "mine"), hm(11), june(12), hm(13), state = state(true))))
        patter = false
        assertEquals(listOf("14" to true, "15" to false), read(put(hm(14), june(15))))
        val back = Answer { false }.apply { about("mine") }
        val whole = view(user(10, "mine"), hm(11), june(12, more = """"answers":"app","streaming":false"""), state = state(true))
        assertEquals("nor an old one, after a new connection", listOf("12", "18"), (back.read(whole) + back.read(put(hm(18)))).map { it.item })
        assertEquals("and it is no word to him", listOf(true, false), answer.read(put(hm(16), june(17))).map { it.patter })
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
        val answer = Answer { true }
        answer.new(view(user(3, "other"), """{"kind":"user","id":"4","text":"x"}""", state = state(true)))
        assertEquals("nothing is asked for", emptyList<String>(), answer.taken)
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

    @Test fun eachAnswerIsToTheMessageBeforeIt() {
        val answer = mine()
        answer.new(put(user(10, "mine"), state = state(true)))
        answer.about("next")
        assertEquals(listOf("mine"), answer.taken)
        assertEquals("she has only the first", Her.Working, answer.her)
        // The daemon gives the second its place once she comes to it.
        assertEquals(listOf("11" to "mine"), answer.read(put(june(11), state = state(true, queued = 1))).map { it.item to it.to })
        assertEquals(listOf("13" to "next"), answer.read(put(user(12, "next"), june(13), state = state(true))).map { it.item to it.to })
        assertEquals(listOf("mine", "next"), answer.taken)
        answer.new(put(state = state(false)))
        assertEquals("his own second is not from elsewhere", Her.Done, answer.her)
        // She was busy before she came to it.
        answer.about("third"); answer.new(put(state = state(true))); answer.new(put(user(20, "third"), state = state(false)))
        assertEquals(Her.Still, answer.her)
        // What somebody else wrote between them is not his.
        val between = mine().apply { about("next") }
        assertEquals(listOf("11", "15"), between.read(put(user(10, "mine"), june(11), user(12, "typed"), june(13), user(14, "next"), june(15), state = state(false))).map { it.item })
        assertEquals(Her.Still, between.her)
    }

    @Test fun aNewConnectionRepeatsNothingAndMissesNothing() {
        val answer = mine()
        answer.new(put(user(10, "mine"), june(11), state = state(true)))
        assertEquals(listOf("12" to true), answer.new(view(june(4), user(10, "mine"), june(11), june(12), state = state(false))))
        assertEquals(Her.Done, answer.her)
    }
}
