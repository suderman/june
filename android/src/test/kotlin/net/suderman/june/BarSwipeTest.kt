package net.suderman.june

import org.junit.Assert.assertEquals
import org.junit.Test

class BarSwipeTest {
    @Test fun aSwipeTurnsWhenFarOrFastEnough() {
        assertEquals("far to the left: the next", 1, barWay(-0.4f, 0f))
        assertEquals("far to the right: the one before", -1, barWay(0.4f, 0f))
        assertEquals("short and slow", 0, barWay(-0.2f, -300f))
        assertEquals("short and fast", 1, barWay(-0.1f, -1500f))
        assertEquals("flicked back the other way", 0, barWay(-0.4f, 1500f))
        assertEquals("never moved", 0, barWay(0f, -1500f))
    }
}
