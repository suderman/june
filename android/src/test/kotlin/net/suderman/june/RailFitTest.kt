package net.suderman.june

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The phone's crew rail by board.mjs railFit's rules, as test/board-view.test.mjs states them. */
class RailFitTest {
    @Test fun roomForAllStepsAHeadAndAGap() {
        val f = railFit(700f, 46f, 4f, 8f, 2, 2, 2)
        assertEquals(50f, f.step)
        assertTrue(f.named && f.pace && f.walkNamed)
    }

    @Test fun crowdedSidesFanSoWalkersKeepALane() {
        val f = railFit(360f, 46f, 4f, 8f, 3, 2, 3)
        assertTrue(f.step < 50f && f.step >= 46f * 0.45f)
        assertFalse(f.named)
        assertTrue(f.pace)
    }

    @Test fun walkersWithoutALaneStandSideBySide() {
        val f = railFit(340f, 46f, 4f, 8f, 4, 3, 4)
        assertFalse(f.pace)
        assertTrue(f.walkStart >= f.laneStart && f.walkStart + 46f + 2 * f.walkStep <= f.laneEnd + 1f)
    }
}
