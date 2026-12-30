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
    private fun deal(vararg sound: Pair<Int, Int>, room: Room = Room(), wait: Long = 8000, live: Boolean = true, leave: List<Int> = emptyList()): Triple<Heard, ByteArray, List<Recording>> {
        val whole = sound.fold(ByteArray(0)) { all, (millis, loud) -> all + pcm(millis, loud) }
        for (i in whole.indices step 64) whole[i] = (i / 64).toByte()
        val heard = Heard()
        val recording = Recording()
        val dealer = Dealer(recording, Pauses { step -> if (step.maxOf { it } > 1000 / 32768f) .9f else 0f }, wait, room, heard)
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
        // What keeps beginning and never becomes speech does, though no longer than twelve seconds.
        fun flicker(seconds: Double) = Array((seconds * 1000 / 360).toInt() * 2) { if (it % 2 == 0) 100 to 3000 else 260 to 20 }
        assertEquals(emptyList<String>(), deal(*flicker(11.9), wait = 6000).first.all)
        assertEquals(listOf("silent"), deal(*flicker(13.0), wait = 6000).first.all)
    }

    @Test fun whoSpeaksQuietlyIsHeardToTheEnd() {
        val (heard, whole, messages) = deal(1000 to 9000, 6000 to 1500, 1500 to 20, wait = Talking.AGAIN)
        assertEquals(listOf("spoke"), heard.all)
        assertArrayEquals(whole, bytes(messages.single()))
        // A soft word before, between or after louder ones belongs to the same message.
        for (levels in listOf(listOf(1500, 9000, 9000), listOf(9000, 1500, 9000), listOf(9000, 9000, 1500))) {
            val (events, audio, parts) = deal(1000 to levels[0], 900 to 20, 1000 to levels[1], 900 to 20,
                1000 to levels[2], 3000 to 20, wait = Talking.AGAIN)
            assertEquals(listOf("spoke", "paused"), events.all)
            assertTrue(parts.first().millis > 4800)
            assertArrayEquals(audio.copyOf(parts.first().millis.toInt() * 32), bytes(parts.first()))
        }
        val (tail, _, two) = deal(1000 to 9000, 2700 to 20, 1500 to 1500, 900 to 20, 1500 to 1500, 3000 to 20, leave = listOf(4500))
        assertEquals(listOf("spoke", "paused", "spoke", "paused"), tail.all)
        assertTrue(two[1].voiced)
    }

    @Test fun nobodyIsCutOffInAWord() {
        fun left(vararg sound: Pair<Int, Int>, leave: Int) = deal(1000 to 3000, 2700 to 20, *sound, leave = listOf(leave)).first.all.drop(2)
        assertEquals("nobody is speaking", listOf("silent"), left(300 to 20, leave = 3800))
        // A word had begun: it goes on.
        assertEquals(listOf("spoke"), left(100 to 20, 1000 to 3000, leave = 3900))
        // It was a knock.
        assertEquals(emptyList<String>(), left(100 to 20, 100 to 3000, 250 to 20, leave = 3850))
        assertEquals(listOf("silent"), left(100 to 20, 100 to 3000, 600 to 20, leave = 3850))
        assertEquals(listOf("spoke"), left(100 to 20, 13_000 to 1500, leave = 3900))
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

    /** The volume of calls on the phone, a swipe for quieter in it, and how often that was told. */
    private class Swipes(var volume: Int? = 15) {
        val time = FakeTime()
        val set = ArrayList<Int>()
        var told = 0
        val quieter = Quieter(time, 1, { volume }, { volume = it; set += it }) { told++ }
        fun looks(n: Int = 2) = time.pass(n * Quieter.LOOK)
    }

    @Test fun aSwipeForQuieterIsToldOnceAndTheVolumePutBack() = Swipes().run {
        quieter.begin(); looks(50)
        assertEquals(0, told)
        volume = 14; looks()
        assertEquals(1, told)
        assertEquals(15, volume)
        volume = 12; looks(50)
        assertEquals("no more after it", 1, told)
        assertEquals(12, volume)
        assertEquals(0, time.waiting)
        // The next opening of the microphone listens anew, from where the volume is then.
        quieter.begin(); looks(); volume = 11; looks()
        assertEquals(2, told)
        assertEquals(12, volume)
    }

    @Test fun louderIsNoSignAndQuieterFromThereIs() = Swipes(8).run {
        quieter.begin(); volume = 10; looks()
        assertEquals(0, told)
        volume = 9; looks()
        assertEquals(1, told)
        assertEquals(10, volume)
    }

    @Test fun aSwipeWithTheMicrophoneShutIsJustTheVolume() = Swipes().run {
        volume = 14; looks()
        quieter.begin(); looks(); quieter.end()
        volume = 13; looks(50)
        assertEquals(0, told)
        assertEquals(13, volume)
        assertEquals(emptyList<Int>(), set)
        assertEquals(0, time.waiting)
        quieter.end()
    }

    @Test fun theLowestVolumeLeavesRoomForASwipeAndComesBack() = Swipes(1).run {
        quieter.begin(); looks()
        assertEquals(2, volume)
        volume = 1; looks()
        assertEquals(1, told)
        assertEquals(1, volume)
        quieter.begin(); looks(); quieter.end()
        assertEquals("without a swipe too", 1, volume)
        quieter.begin(); looks(); volume = 5; looks(); quieter.end()
        assertEquals("what he chose meanwhile stays", 5, volume)
        assertEquals(1, told)
    }

    @Test fun theVolumeOfOtherHeadphonesOrACallIsNoSign() = Swipes().run {
        quieter.begin(); looks()
        volume = null; looks(); volume = 3; looks(50)
        assertEquals("another's, once this one's is gone", 0, told)
        volume = 15; looks(); volume = 5; looks(1); volume = null; looks()
        assertEquals("a look between two headphones", 0, told)
        volume = 5; looks(1); volume = 15; looks(50)
        assertEquals(0, told)
        assertEquals(emptyList<Int>(), set)
    }
}
