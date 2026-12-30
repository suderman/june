package net.suderman.june

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StagePullTest {
    private val pull = StagePull(24f)

    @Test fun bothWaysNeedAFullPullAndOnlyCrossOnce() {
        for (live in listOf(true, false)) {
            val sign = if (live) 1f else -1f
            pull.start(live, 0)
            val moved = pull.move(sign * 120, 0, true)!!
            assertTrue(sign * moved in 1f..60f)
            assertTrue(pull.stopFling)
            assertNull(pull.move(sign * 48, -50, true))
            assertEquals(0f, pull.move(sign * 300, -60, true))
        }
    }

    @Test fun aThrowThroughChatBouncesEvenFromJustAboveTheBottom() {
        for (direct in listOf(true, false)) {
            pull.start(false, 12)
            assertEquals(-36f, pull.move(-900f, 12, direct))
            repeat(20) { assertEquals(0f, pull.move(-40f, -24, direct)!!, 0.001f) }
            pull.start(false, 0)
            assertNull(pull.move(-180f, 0, true))
        }
    }

    @Test fun velocityCannotFinishAShortPull() {
        pull.start(true, 0)
        pull.move(40f, 0, true)
        assertEquals(0f, pull.move(900f, 0, false))
        pull.start(false, 0)
        assertEquals(-24f, pull.move(-900f, 0, false))
    }

    @Test fun reversingIntoHistoryNeedsAnotherStrokeToGoLive() {
        pull.start(false, 0)
        val down = pull.move(-80f, 0, true)!!
        assertEquals(20f, down + pull.move(100f, down.toInt(), true)!!, 0.01f)
        assertEquals(-44f, pull.move(-400f, 20, true))
    }
}
