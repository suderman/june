package net.suderman.june

import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.Timeout
import java.util.concurrent.TimeUnit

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
    private fun deal(vararg sound: Pair<Int, Int>, room: Room = Room(), wait: Long = 8000, live: Boolean = true): Triple<Heard, ByteArray, List<Recording>> {
        val whole = sound.fold(ByteArray(0)) { all, (millis, loud) -> all + pcm(millis, loud) }
        for (i in whole.indices step 64) whole[i] = (i / 64).toByte()
        val heard = Heard()
        val recording = Recording()
        val dealer = Dealer(recording, Pauses(room.loudest) { step -> if (step.maxOf { it } > 1000 / 32768f) .9f else 0f }, wait, room, heard)
        val worker = Thread { dealer.run() }
        // Live, each piece is dealt before the next comes. Otherwise a slow phone finds it all there.
        if (live) {
            for (at in whole.indices step 1024) { recording.add(whole.copyOfRange(at, minOf(at + 1024, whole.size))); if (at == 0) worker.start(); while (worker.state != Thread.State.WAITING) Thread.onSpinWait() }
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
        // Somebody who is never loud enough to be him does not keep it open.
        assertEquals(listOf("silent"), deal(6100 to 2000, wait = 6000, room = Room().apply { loudest = 9000 / 32768.0 }).first.all)
        // What keeps beginning and never becomes speech does, though no longer than twelve seconds.
        fun flicker(seconds: Double) = Array((seconds * 1000 / 360).toInt() * 2) { if (it % 2 == 0) 100 to 3000 else 260 to 20 }
        assertEquals(emptyList<String>(), deal(*flicker(11.9), wait = 6000).first.all)
        assertEquals(listOf("silent"), deal(*flicker(13.0), wait = 6000).first.all)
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
