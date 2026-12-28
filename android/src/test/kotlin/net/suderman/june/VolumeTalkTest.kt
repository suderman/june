package net.suderman.june

import org.junit.Assert.*
import org.junit.Test

class VolumeTalkTest {
    private val mic = DictationTest.FakeMicrophone()
    private val hearing = DictationTest.FakeHearing()
    private val sent = mutableListOf<String>()
    private val message = Dictating(mic, hearing, DictationTest.FakeAlert()) { words, done -> sent += words; done(null) }
    private var allowed = true
    private var ready = true
    private var shown = 0
    private var taps = 0
    private val key = VolumeTalk(message, { allowed }, { ready }, { shown++ })

    private fun down(repeat: Int = 0, time: Long = 10) = key.down(1, time, repeat)
    private fun up(cancel: Boolean = false, time: Long = 10) = key.up(1, time, cancel) { taps++ }
    private fun speak() {
        mic.into!!.add(pcm(1000, 3000))
        mic.started!!()
    }

    @Test fun aTapGoesBackOnceAndNeverOpensTheMic() {
        assertTrue(down())
        assertTrue(up())
        assertFalse(up())
        down()
        up(cancel = true)
        assertEquals(1, taps)
        assertEquals(0, shown)
        assertTrue(hearing.recordings.isEmpty())
    }

    @Test fun aHoldSendsOnceOnItsOwnRelease() {
        down()
        down(1)
        speak()
        down(1)
        down(2)
        assertFalse(key.up(2, 10, false) { fail() })
        assertFalse(up(time = 9))
        assertTrue(mic.open)
        assertTrue(up())
        assertFalse(mic.open)
        assertFalse(up())
        assertFalse(down())
        hearing.says("Once")
        assertEquals(listOf("Once"), sent)
        assertEquals(1, shown)
        assertEquals(0, taps)
    }

    @Test fun noLateStartAfterPermissionDraftOrEarlyRelease() {
        allowed = false
        assertFalse(down())
        allowed = true
        assertFalse(down(1))
        assertFalse(up())
        down()
        ready = false
        down(1)
        ready = true
        down(2)
        up()
        assertEquals(0, shown)
        down()
        down(1)
        val late = mic.started!!
        val words = hearing.done!!
        up()
        late()
        words(Heard("Late"))
        assertFalse(mic.open)
        assertEquals(Dictating.Stage.Idle, message.stage)
        assertTrue(sent.isEmpty())
    }

    @Test fun lossOfFocusLockOrCancellationStopsWithoutSending() {
        for (reason in 1..3) {
            allowed = true
            down()
            down(1)
            speak()
            hearing.says("Private")
            when (reason) {
                1 -> key.interrupt()
                2 -> allowed = false
            }
            up(cancel = reason == 3)
            assertFalse(mic.open)
            assertEquals(Dictating.Stage.Idle, message.stage)
            assertTrue(sent.isEmpty())
        }
    }

    @Test fun aRecorderThatAlreadyEndedCannotSendBeforeItsStopCallback() {
        down()
        down(1)
        speak()
        mic.into!!.end()
        hearing.says("Interrupted")
        up()
        assertTrue(sent.isEmpty())
        assertFalse(mic.open)
    }

    @Test fun aCallOrTouchCanEndOrReplaceTheRecording() {
        down()
        down(1)
        speak()
        mic.stopped!!("Call")
        hearing.says("Interrupted")
        up()
        assertEquals(Dictating.Stage.Kept, message.stage)
        assertFalse(down())
        message.cancel()
        down()
        down(1)
        message.cancel()
        message.start()
        speak()
        up()
        assertTrue(mic.open)
        assertFalse(down())
        assertTrue(sent.isEmpty())
        message.finish()
        hearing.says("By touch")
        assertEquals(listOf("By touch"), sent)
    }
}
