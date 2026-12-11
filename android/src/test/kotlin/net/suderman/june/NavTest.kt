package net.suderman.june

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The phone's back and forward (Nav.kt) by the rules desktop/history.mjs keeps, as test/nav-history.test.mjs states them. */
class NavTest {
    private fun at(page: String, vararg more: Pair<String, String>) = mapOf("page" to page) + more
    private fun walk(vararg places: Map<String, String>) = Nav().also { n -> places.forEach { n.take(it) } }

    @Test fun keepsEachNewPlaceAfterTheCurrentOne() {
        val n = walk(at("chat"), at("agents"), at("projects"))
        assertEquals(2, n.at)
        assertTrue(n.canBack)
        assertFalse(n.canForward)
    }

    @Test fun theSamePlaceAgainAddsNothingAndEmptyPartsAreNone() {
        val n = walk(at("chat"), at("chat", "floorTask" to ""))
        assertEquals(0, n.at)
        assertFalse(n.canBack)
    }

    @Test fun backAndForwardGoThroughThePlacesAndPutThePartsBack() {
        val n = walk(at("projects", "desk" to "tasks"), at("projects", "desk" to "tasks", "deskTask" to "id:a"))
        n.parts["desk"] = "tasks"; n.parts["deskTask"] = "id:a"
        assertTrue(n.back())
        assertEquals("projects", n.target["page"])
        assertEquals(null, n.parts["deskTask"])
        assertEquals("tasks", n.parts["desk"])
        assertTrue(n.canForward)
        assertTrue(n.forward())
        assertEquals("id:a", n.parts["deskTask"])
        assertFalse(n.forward())
    }

    @Test fun puttingASheetAwayIsAStepBackSoForwardOpensItAgain() {
        val n = walk(at("agents"), at("agents", "floorTask" to "id:a"))
        n.take(at("agents"))
        assertEquals(0, n.at)
        assertTrue(n.canForward)
    }

    @Test fun aNewPlaceAfterGoingBackDropsWhatWasForward() {
        val n = walk(at("chat"), at("agents"), at("projects"))
        n.back()
        n.take(at("agents"))
        n.back()
        n.take(at("chat"))
        n.take(at("terminal"))
        assertEquals(1, n.at)
        assertFalse(n.canForward)
    }

    @Test fun whatShowsWhileAStepLandsSettlesIntoItsEntry() {
        val n = walk(at("chat"), at("projects", "deskTask" to "id:gone"))
        n.back()
        n.forward()
        // The page shows without the task, which has gone: that entry, not another.
        n.take(at("projects"))
        assertEquals(1, n.at)
        assertFalse(n.canForward)
    }

    @Test fun keepsAtMostLimitPlaces() {
        val n = Nav()
        repeat(Nav.LIMIT + 5) { n.take(at("chat", "day" to "d$it")) }
        assertEquals(Nav.LIMIT - 1, n.at)
    }
}
