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
            val moved = pull.move(sign * 80, 0, true)!!
            assertTrue(sign * moved in 1f..60f)
            assertTrue(pull.stopFling)
            assertNull(pull.move(sign * 48, -40, true))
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

    @Test fun queuedMotionCannotCrossOrHoldBackARegrab() {
        pull.start(false, -24, previousHeld = true)
        assertEquals(0f, pull.move(-200f, -24, true)!!, 0.001f)
        assertEquals(36f, pull.move(36f, -24, true))
        pull.start(false, 0)
        assertNull(pull.move(-120f, 0, true))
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

    @Test fun regrabDuringReboundReversesImmediatelyWithoutCrossing() {
        // Finger returns mid-rebound (gap < 0, previousHeld = false) and immediately drags into history.
        pull.start(false, -14, previousHeld = false)
        assertEquals(50f, pull.move(50f, -14, true)!!, 0.001f)
        // Reversing back toward the end within that same stroke cannot cross to live.
        assertEquals(-60f, pull.move(-400f, 36, true)!!, 0.001f)
        // A separate fresh upward pull from rebound still resists until threshold.
        pull.start(false, -11, previousHeld = false)
        val shortPull = pull.move(-60f, -11, true)!!
        assertTrue(shortPull in -40f..-1f)
        assertNull(pull.move(-70f, -40, true))
    }

    @Test fun elasticStretchGrowsMonotonicallyWithResistance() {
        val give = 24f
        val s0 = stretch(0f, give)
        val s1 = stretch(60f, give)
        val s2 = stretch(180f, give)
        val s3 = stretch(600f, give)
        assertEquals(0f, s0, 0.001f)
        assertTrue(s1 in 25f..36f)
        assertTrue(s2 > s1 && s3 > s2 && s3 < give * 6.5f)
    }

    @Test fun aPageCaughtOnItsWayInFollowsTheFingerBothWays() {
        // Studio was just left: the page is still 600 px past the newest line when a new finger takes it.
        pull.start(false, -600)
        assertEquals(200f, pull.move(200f, -600, true)!!, 0.001f)
        assertEquals(-200f, pull.move(-200f, -400, true)!!, 0.001f)
        // Not further than where it was caught, and one stroke does not go live again.
        assertEquals(0f, pull.move(-300f, -600, true)!!, 0.001f)
    }
}
