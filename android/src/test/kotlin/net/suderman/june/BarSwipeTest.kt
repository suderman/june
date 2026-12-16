package net.suderman.june

import org.junit.Assert.assertEquals
import org.junit.Test

class BarSwipeTest {
    @Test fun lensHighlightTracksUnequalLabelsAcrossRelease() {
        val widths = mapOf(0 to 80, 1 to 50, 2 to 90)
        val drag = 1 - pageShift(-150f, 300f)
        val released = 2 - pageShift(150f, 300f)
        assertEquals(drag, released, 0f)
        assertEquals(105f, lensEdge(widths, drag, 0), 0f)
        assertEquals(175f, lensEdge(widths, drag, 1), 0f)
        assertEquals(220f, lensEdge(widths, 2f, 1), 0f)
    }

    @Test fun aSwipeTurnsWhenFarOrFastEnough() {
        assertEquals("far to the left: the next", 1, barWay(-0.4f, 0f))
        assertEquals("far to the right: the one before", -1, barWay(0.4f, 0f))
        assertEquals("short and slow", 0, barWay(-0.2f, -300f))
        assertEquals("short and fast", 1, barWay(-0.1f, -1500f))
        assertEquals("flicked back the other way", 0, barWay(-0.4f, 1500f))
        assertEquals("never moved", 0, barWay(0f, -1500f))
    }
}
