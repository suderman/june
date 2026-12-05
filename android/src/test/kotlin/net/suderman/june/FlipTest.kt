package net.suderman.june

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FlipTest {
    private val order = listOf("id:a", "", "id:b", "id:a", "id:gone", "id:c")
    private val has = { k: String -> k != "id:gone" }

    @Test fun flipsToTheNextAndPreviousTaskInTheOrderDrawn() {
        assertEquals("id:b", flipTarget(order, "id:a", 1, has))
        assertEquals("id:c", flipTarget(order, "id:b", 1, has))
        assertEquals("id:a", flipTarget(order, "id:b", -1, has))
    }

    @Test fun stopsAtEitherEndAndForAPageOpenedElsewhere() {
        assertNull(flipTarget(order, "id:a", -1, has))
        assertNull(flipTarget(order, "id:c", 1, has))
        assertNull(flipTarget(order, "id:elsewhere", 1, has))
        assertNull(flipTarget(order, "", 1, has))
    }
}
