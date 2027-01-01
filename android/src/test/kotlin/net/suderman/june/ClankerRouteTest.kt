package net.suderman.june

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** How a small clanker gets from one pose to another, as test/desktop.test.mjs states it for clankers.mjs clankerRoute. */
class ClankerRouteTest {
    private fun go(arms: Boolean, from: String, to: String, more: Int = 13) = clankerRoute("pi/simple", listOf(17, 11), more, arms, null, from, to)

    @Test fun posesAreTheOnesDrawn() {
        assertEquals("alert:0", clankerPose("alert", 1))
        assertEquals("rest:-1", clankerPose("rest", 1))
        assertEquals("work:1", clankerPose("", 1))
    }

    @Test fun turnsInItsOwnDrawingsAndBackwards() {
        assertEquals(listOf(Reel("pi/simple-work-turn.webp", 17, 560, "work:-1", "work:1", 0f, 1f)), go(false, "work:-1", "work:1"))
        assertEquals(listOf(Reel("pi/simple-work-arms-turn.webp", 17, 560, "work:1", "work:-1", 1f, 0f)), go(true, "work:1", "work:-1"))
        assertEquals("pi/simple-nod-arms.webp", go(true, "work:-1", "rest:-1")!!.single().file)
    }

    @Test fun everyPoseIsReachedFromEveryOther() {
        val poses = listOf("work:-1", "work:0", "work:1", "rest:-1", "rest:0", "alert:0")
        for (arms in listOf(false, true)) for (from in poses) for (to in poses) {
            val route = go(arms, from, to)
            assertNotNull("$from to $to", route)
            assertEquals(from == to, route!!.isEmpty())
            var here = from
            for (r in route) { assertEquals(here, r.start); here = r.end }
            assertEquals(to, here)
        }
    }

    @Test fun calledBackHalfwayItGoesBackFromThere() {
        val half = go(false, "work:-1", "work:1")!!.single()
        val back = clankerRoute("pi/simple", listOf(17, 11), 13, false, half to 0.4f, "work:-1", "work:-1")!!.single()
        assertEquals(half.file, back.file)
        assertTrue(back.from == 0.4f && back.to == 0f)
    }

    @Test fun aSetWithoutTheMovesStillTurnsAndDrawsNoOther() {
        assertEquals(1, go(false, "work:-1", "work:1", 0)!!.size)
        assertNull(go(false, "work:-1", "alert:0", 0))
    }
}
