package net.suderman.june

import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.Timeout
import java.util.concurrent.TimeUnit
import kotlin.math.sqrt

/** One opening of the microphone: how its sound is dealt out, what looks after the recorder, and what is borrowed for it. */
class TurnTest {
    @get:Rule val limit: Timeout = Timeout(30, TimeUnit.SECONDS)

    private class Heard : Told {
        val all = ArrayList<String>()
        val messages = ArrayList<Recording>()
        override fun opened() { all += "opened" }
        override fun spoke() { all += "spoke" }
        override fun paused(next: Recording) { all += "paused"; messages += next }
        override fun silent() { all += "silent" }
        override fun full() { all += "full" }
        override fun stopped(why: String) { all += why }
        override fun over() { all += "over" }
    }

    private fun bytes(recording: Recording): ByteArray { var all = ByteArray(0); while (true) all += recording.read(all.size) ?: return all }

    /** SOUND is a list of milliseconds and loudness; louder than 1000 is his voice to the detector. Each sample differs from the next, so a shift would show. */
    private fun deal(vararg sound: Pair<Int, Int>, room: Room = Room(), wait: Long = 8000, live: Boolean = true, held: Boolean = false, leave: List<Int> = emptyList()): Triple<Heard, ByteArray, List<Recording>> {
        val whole = sound.fold(ByteArray(0)) { all, (millis, loud) -> all + pcm(millis, loud) }
        for (i in whole.indices step 64) whole[i] = (i / 64).toByte()
        val heard = Heard()
        val recording = Recording()
        val dealer = Dealer(recording, Pauses { step -> if (step.maxOf { it } > 1000 / 32768f) .9f else 0f }, wait, room, heard, held)
        val worker = Thread { dealer.run() }
        // Live, each piece is dealt before the next comes. Otherwise a slow phone finds it all there.
        if (live) {
            for (at in whole.indices step 1024) { recording.add(whole.copyOfRange(at, minOf(at + 1024, whole.size))); if (at == 0) worker.start(); while (worker.state != Thread.State.WAITING) Thread.onSpinWait(); if (leave.any { it in at / 32 until (at + 1024) / 32 }) dealer.leave() }
            recording.end()
        } else { recording.add(whole); recording.end(); worker.start() }
        worker.join()
        return Triple(heard, whole, listOf(dealer.first) + heard.messages)
    }

    @Test fun nothingIsLostOrRepeatedHoweverLongHePauses() {
        for (pause in 2200..2900 step 50) {
            val (heard, whole, messages) = deal(1000 to 3000, pause to 20, 900 to 3000, 3000 to 20, 300 to 500)
            assertArrayEquals("$pause ms", whole, messages.map(::bytes).reduce(ByteArray::plus))
            val two = heard.all.count { it == "paused" } == 2
            // The detector needs a moment to take his next word for one.
            if (pause < 2400) assertFalse("$pause ms", two) else if (pause > 2600) assertTrue("$pause ms", two)
            assertEquals(List(if (two) 2 else 1) { listOf("spoke", "paused") }.flatten(), heard.all)
            // The word he goes on with is whole in the message it opens, with some of the pause before it.
            if (two) assertTrue("$pause ms", messages[1].millis in pause + 900 - 150L..pause + 900 + 150L)
            assertTrue("each ends soon after its last word", messages[0].millis < 1000 + (if (two) 0 else pause + 900) + 800)
        }
    }

    @Test fun aSlowPhoneHearsTheSame() {
        val (heard, whole, messages) = deal(1000 to 3000, 2700 to 20, 900 to 3000, 1000 to 20, live = false)
        assertArrayEquals(whole, messages.map(::bytes).reduce(ByteArray::plus))
        assertEquals("he went on, as the sound that waits shows", listOf("spoke"), heard.all)
        assertTrue(messages.single().voiced)
    }

    @Test fun theMessageHeSpokeInIsMarked() {
        val (_, _, messages) = deal(1000 to 3000, 4000 to 20)
        assertEquals(listOf(true, false), messages.map { it.voiced })
        assertThrows("the pause behind is silent, and gone", java.io.IOException::class.java) { messages[1].read(0) }
        assertTrue(messages[1].silent)
    }

    @Test fun aSoftWordInThePauseIsNoSilence() {
        // Half a second after his last word it is still his message, and later the next one.
        for ((pause, n) in listOf(300 to 0, 1000 to 1)) {
            val (_, _, messages) = deal(1000 to 3000, pause to 20, 250 to 300, 3000 to 20)
            assertEquals("$pause", n == 0, messages[1].silent)
        }
    }

    @Test fun theRoomIsWhatThePauseHolds() {
        val room = Room()
        val (_, _, messages) = deal(1000 to 3000, 4000 to 500, room = room)
        assertEquals(750f, room.noise, 60f)
        assertEquals(room.noise, messages[1].noise)
        assertTrue("a loud room is silence", messages[1].silent)
        assertEquals("known in the next opening", room.noise, Dealer(Recording(), Pauses { 0f }, 6000, room, Heard()).first.noise)
        val soft = Recording().apply { noise = room.noise; add(pcm(1000, 500)); add(pcm(120, 900)) }
        assertFalse("a word above it is not", soft.silent)
        assertTrue("though short", soft.quiet)
    }

    @Test fun silenceClosesInTime() {
        assertEquals(listOf("silent"), deal(6100 to 20, wait = 6000).first.all)
        assertEquals(emptyList<String>(), deal(5900 to 20, wait = 6000).first.all)
        assertEquals("he is just beginning", listOf("spoke"), deal(5950 to 20, 1000 to 3000, wait = 6000).first.all)
        assertEquals("he spoke, and is silent now", listOf("spoke", "paused"), deal(1000 to 3000, 13_000 to 20).first.all)
        // Somebody who is not loud enough to be him is not cut off, but does not keep it open for longer than twelve seconds.
        val him = Room().apply { his = 9000 / 32768.0 }
        assertEquals(emptyList<String>(), deal(6100 to 2000, wait = 6000, room = him).first.all)
        assertEquals(emptyList<String>(), deal(5000 to 2000, 2300 to 20, wait = 6000, room = him).first.all)
        assertEquals(listOf("silent"), deal(5000 to 2000, 2800 to 20, wait = 6000, room = him).first.all)
        assertEquals(listOf("silent"), deal(12_100 to 2000, wait = 6000, room = him).first.all)
        // What keeps beginning and never becomes speech does, though no longer than twelve seconds.
        fun flicker(seconds: Double) = Array((seconds * 1000 / 360).toInt() * 2) { if (it % 2 == 0) 100 to 3000 else 260 to 20 }
        assertEquals(emptyList<String>(), deal(*flicker(11.9), wait = 6000).first.all)
        assertEquals(listOf("silent"), deal(*flicker(13.0), wait = 6000).first.all)
    }

    @Test fun whoSpeaksQuietlyIsHeardToTheEnd() {
        // Quieter from the middle of a sentence on: his message ends, and the rest is whole in the next one.
        val (heard, whole, messages) = deal(1000 to 9000, 6000 to 1500, 1500 to 20)
        assertEquals(listOf("spoke", "paused"), heard.all)
        assertArrayEquals(whole, messages.map(::bytes).reduce(ByteArray::plus))
        assertTrue(messages[1].voiced)
        assertTrue(messages[1].softer)
    }

    @Test fun whatWouldGoIsNotCutOff() {
        // Between the two loudnesses that once were: it went, and it did not keep the microphone open.
        val him = { Room().apply { his = 9000 / 32768.0 } }
        val (heard, whole, messages) = deal(1000 to 20, 14_000 to 3500, 1000 to 20, 1000 to 3500, 3000 to 20, room = him(), wait = 6000)
        assertEquals("reopened", listOf("spoke", "paused"), heard.all)
        assertFalse(messages[0].softer)
        assertArrayEquals(whole.copyOf(messages[0].millis.toInt() * 32), bytes(messages[0]))
        assertTrue("whole", messages[0].millis > 17_000)
        // After the tone for Sent, with a breath in it.
        val (tail, _, two) = deal(1000 to 9000, 2700 to 20, 1500 to 3500, 900 to 20, 1500 to 3500, 3000 to 20, leave = listOf(4500))
        assertEquals(listOf("spoke", "paused", "spoke", "paused"), tail.all)
        assertFalse(two[1].softer)
        assertTrue(two[1].spoke)
        // And whatever loudness: it goes just when it keeps the microphone open.
        for (loud in 1500..4500 step 250) {
            val (all, _, one) = deal(1000 to 20, 2000 to loud, 3000 to 20, room = him(), wait = 60_000)
            assertEquals("$loud", "spoke" in all.all, !one[0].softer)
        }
    }

    @Test fun oneWordOfHisOutweighsWhatOthersSay() {
        val room = Room().apply { his = 9000 / 32768.0 }
        val yes = deal(500 to 20, 300 to 9000, 300 to 20, 6000 to 1500, 1000 to 20, room = room, wait = 60_000).third[0]
        assertFalse("they talk on after his yes", yes.softer)
        val claps = Array(12) { if (it % 2 == 0) 500 to 1500 else 100 to 30_000 }
        assertTrue("claps are no word of his", deal(500 to 20, *claps, 1000 to 20, room = room, wait = 60_000).third[0].softer)
    }

    @Test fun aQuietVoiceDoesNotGoAlongWithHis() {
        val him = { Room().apply { his = 9000 / 32768.0 } }
        fun first(vararg sound: Pair<Int, Int>) = deal(500 to 20, *sound, 3000 to 20, room = him(), wait = 60_000).third[0]
        // Alone it does not go, and beside his words it is marked: before them, between them, and as short as a word.
        assertTrue(first(3000 to 1500).softer)
        for (gap in 0..2300 step 100) {
            val before = first(3000 to 1500, gap to 20, 1700 to 9000)
            assertTrue("$gap ms before", before.beside)
            assertFalse("he spoke in it", before.softer)
            assertTrue(before.spoke)
        }
        assertTrue(first(1000 to 9000, 700 to 20, 700 to 1500, 700 to 20, 1000 to 9000).beside)
        assertTrue(first(320 to 1500, 1000 to 20, 1000 to 9000).beside)
        // Near a word of his it is his: people drop their voice, at the beginning of a sentence too.
        assertFalse(first(320 to 1500, 200 to 20, 1000 to 9000).beside)
        assertFalse(first(1000 to 9000, 400 to 1500, 1000 to 9000).beside)
        // His own softer words are no other voice, nor is what is no speech.
        assertFalse(first(1000 to 3500, 1000 to 20, 1000 to 9000).beside)
        assertFalse(first(3000 to 900, 1000 to 20, 1000 to 9000).beside)
        assertFalse(first(1700 to 9000).beside)
        // Somebody who talks on after his answer is in the next message, or is marked when a hold cuts that short.
        val (_, _, two) = deal(500 to 20, 1000 to 9000, 300 to 20, 4000 to 1500, 3000 to 20, room = him(), wait = 60_000)
        assertFalse(two[0].beside)
        assertTrue(two[1].softer)
        assertTrue(deal(500 to 20, 1000 to 9000, 300 to 20, 2200 to 1500, room = him(), wait = 60_000).third[0].beside)
        assertTrue("without a breath between", deal(500 to 20, 1000 to 9000, 4000 to 1500, 3000 to 20, room = him(), wait = 60_000).third[0].beside)
        // The message he holds for is his, whatever is in it, and what follows it is judged by it.
        val held = deal(3000 to 1500, 1000 to 20, 1000 to 9000, 3000 to 20, 1500 to 1500, 1000 to 20, 1000 to 9000, 3000 to 20, held = true).third
        assertEquals(listOf(false, true), held.take(2).map { it.beside })
        // The next message is not blamed for it.
        val after = deal(500 to 20, 1000 to 1500, 1000 to 20, 1000 to 9000, 3000 to 20, 1000 to 9000, 3000 to 20, room = him(), wait = 60_000).third
        assertEquals(listOf(true, false), after.take(2).map { it.beside })
        // Nor does his voice in the one before make the beginning of it his.
        assertTrue(deal(100 to 20, 2500 to 9000, 1000 to 20, 700 to 1500, 1300 to 20, 1000 to 9000, 3000 to 20, room = him(), wait = 60_000).third[1].beside)
    }

    @Test fun whoseVoiceItIsShowsBesideHisFirstMessage() {
        fun softer(second: Int, room: Room = Room()) = deal(1000 to 9000, 3000 to 20, 1000 to second, 3000 to 20, room = room).third[1]
        assertFalse("half as loud, he is still himself", softer(4500).softer)
        assertFalse("eleven decibels", softer(2550).softer)
        assertTrue("thirteen", softer(2000).softer)
        assertTrue("and yet somebody spoke", softer(1500).voiced)
        // A later opening knows him, and a loud one in between is no new measure.
        val room = Room()
        softer(20_000, room)
        assertEquals(9000 / 32768.0, room.his, .01)
        assertTrue(deal(1000 to 1500, 3000 to 20, room = room, wait = 6000).third[0].softer)
        assertFalse(deal(1000 to 4500, 3000 to 20, room = room, wait = 6000).third[0].softer)
        // Unless he holds an earbud: that is he, however softly.
        val anew = deal(1000 to 1500, 3000 to 20, 1000 to 1500, 3000 to 20, room = room, held = true).third
        assertEquals(listOf(false, false), anew.take(2).map { it.softer })
        assertEquals(1500 / 32768.0, room.his, .01)
        assertTrue("not all he says after it", deal(1000 to 9000, 3000 to 20, 1000 to 1500, 3000 to 20, held = true).third[1].softer)
        // A door that falls shut among their words does not make them his.
        assertTrue(deal(1000 to 9000, 3000 to 20, 2000 to 1500, 100 to 9000, 1000 to 1500, 3000 to 20).third[1].softer)
        // Somebody talks all through his first message: his own loudness is what counts.
        val among = deal(9000 to 1600, 1000 to 9000, 3000 to 1600, 3000 to 20, 1000 to 1600, 3000 to 20, held = true).third
        assertFalse(among[0].softer)
        assertTrue(among[1].softer)
        // Noise beside his words does not count for either.
        val loud = Room()
        deal(3000 to 800, 1000 to 4000, 3000 to 800, room = loud)
        assertEquals(sqrt(4000.0 * 4000 - 800 * 800) / 32768, loud.his, .001)
        // A word of one kind of loudness has a loud beginning, before the detector is sure of it.
        assertEquals("silence is no measure", 0.0, Room().also { deal(3000 to 20, room = it) }.his, 0.0)
    }

    @Test fun nobodyIsCutOffInAWord() {
        fun left(vararg sound: Pair<Int, Int>, leave: Int) = deal(1000 to 3000, 2700 to 20, *sound, leave = listOf(leave)).first.all.drop(2)
        assertEquals("nobody is speaking", listOf("silent"), left(300 to 20, leave = 3800))
        // A word had begun: it goes on.
        assertEquals(listOf("spoke"), left(100 to 20, 1000 to 3000, leave = 3900))
        // It was a knock.
        assertEquals(emptyList<String>(), left(100 to 20, 100 to 3000, 250 to 20, leave = 3850))
        assertEquals(listOf("silent"), left(100 to 20, 100 to 3000, 600 to 20, leave = 3850))
        // Somebody else: until they pause.
        val him = { Room().apply { his = 9000 / 32768.0 } }
        fun others(rest: Int) = deal(1000 to 9000, 2700 to 20, 2000 to 1500, rest to 20, room = him(), leave = listOf(4500)).first.all.drop(2)
        assertEquals(emptyList<String>(), others(500))
        assertEquals(listOf("silent"), others(800))
        // And no longer than twelve seconds.
        assertEquals(emptyList<String>(), deal(1000 to 9000, 2700 to 20, 11_000 to 1500, room = him(), leave = listOf(3900)).first.all.drop(2))
        assertEquals(listOf("silent"), deal(1000 to 9000, 2700 to 20, 13_000 to 1500, room = him(), leave = listOf(3900)).first.all.drop(2))
        // Noise that keeps beginning is none either.
        val flicker = Array(10) { if (it % 2 == 0) 100 to 3000 else 260 to 20 }
        assertEquals(listOf("silent"), left(*flicker, leave = 3850))
        // He went on, and is given the same time after that.
        val twice = arrayOf(1000 to 3000, 2700 to 20, 1000 to 3000, 2750 to 20, 1000 to 3000)
        assertEquals(listOf("spoke", "paused", "spoke", "paused", "spoke"), deal(*twice, leave = listOf(3750, 7500)).first.all)
        // What he went on to say has a pause of its own.
        assertEquals(listOf("spoke", "paused"), left(100 to 20, 1000 to 3000, 3000 to 20, leave = 3900))
    }

    @Test fun aDetectorThatFailsClosesTheMicrophoneFirst() {
        // The recording goes on, and nobody else would end it.
        val sound = Recording()
        val heard = Heard()
        val closed = java.util.concurrent.CountDownLatch(1)
        val told = object : Told by heard { override fun stopped(why: String) { heard.stopped(why); closed.countDown() } }
        val dealer = Dealer(sound, Pauses { error("broken") }, 8000, Room(), told)
        val worker = Thread { runCatching { dealer.run() } }
        sound.add(pcm(1000, 3000))
        worker.start()
        assertTrue(closed.await(10, TimeUnit.SECONDS))
        assertTrue("it is still open", worker.isAlive)
        sound.add(pcm(500, 3000)); sound.end()
        worker.join()
        assertEquals(1500, dealer.first.millis)
        assertEquals(listOf("Recording stopped: pauses could not be told."), heard.all)
    }

    @Test fun aDetectorThatFailsLosesNothing() {
        val recording = Recording()
        val heard = Heard()
        val dealer = Dealer(recording, Pauses { step -> if (step[1] == 0f) error("broken") else .9f }, 8000, Room(), heard)
        val whole = pcm(1000, 3000) + pcm(1000, 0) + pcm(1000, 3000)
        recording.add(whole); recording.end()
        assertThrows(IllegalStateException::class.java) { dealer.run() }
        assertArrayEquals(whole, bytes(dealer.first))
    }

    @Test fun aRecorderThatStandsStillIsGivenUp() {
        val time = FakeTime()
        var size = 0L
        var hung = 0
        Watch(time, { size }) { hung++ }
        time.pass(5500)
        assertEquals("headphones take a while", 0, hung)
        time.pass(500)
        assertEquals(1, hung)
        assertEquals("once", 0, time.waiting)
        // Once sound comes in, it may not stand still for as long.
        hung = 0
        Watch(time, { size }) { hung++ }
        repeat(60) { size += 500; time.pass(500) }
        // It may stumble again and again.
        repeat(5) { time.pass(2500); size += 500; time.pass(500) }
        assertEquals(0, hung)
        time.pass(3500)
        assertEquals(1, hung)
        hung = 0
        val watch = Watch(time, { size }) { hung++ }
        watch.end()
        time.pass(60_000)
        assertEquals(0, hung)
    }

    @Test fun whatIsBorrowedIsTakenOnceAndGivenBackOnce() {
        val android = FakeLender()
        val borrowed = Borrowed(android)
        val ready = ArrayList<Boolean>()
        borrowed.end()
        borrowed.music()
        assertFalse("not before it began", borrowed.call())
        borrowed.begin { ready += it }
        assertTrue(borrowed.call()); assertTrue(borrowed.call())
        borrowed.begin { ready += it }
        assertTrue("a hold in the last tone finds the call as it was", android.alone)
        borrowed.music(); borrowed.music()
        assertFalse(android.alone)
        borrowed.end(); borrowed.end()
        assertEquals(emptySet<String>(), android.out)
        assertEquals(listOf(true, true), ready)
        // Android answers after it is over, or after another began.
        android.slow = true
        borrowed.begin { ready += it }
        val late = android.ready!!
        borrowed.end()
        late(true)
        assertEquals("no sound is asked for", emptySet<String>(), android.out)
        borrowed.begin { ready += it }
        late(true)
        assertEquals(setOf("awake", "calls", "service"), android.out)
        assertEquals(2, ready.size)
        android.greedy = true
        android.ready!!(true)
        assertEquals(listOf(true, true, false), ready)
        borrowed.end()
        assertEquals(emptySet<String>(), android.out)
    }
}
