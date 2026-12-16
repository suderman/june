package net.suderman.june

import org.junit.Assert.*
import org.junit.Test

class FlipTest {
    @Test fun arrowsAndSwipesFollowReorderedTicketsAcrossSources() {
        val shelf = TaskShelf(Nav())
        shelf.open("a", "floorTask")
        assertEquals(0, shelf.direction)
        assertFalse(shelf.cycle(1))
        shelf.open("b", "deskTask")
        shelf.open("c", "terminalTask")
        shelf.move(shelf.current!!, -1)
        assertTrue(shelf.cycle(1))
        assertEquals("b", shelf.active)
        assertEquals("deskTask", shelf.source)
        assertTrue(shelf.cycle(1))
        assertEquals("a", shelf.active)
        assertEquals(1, shelf.direction)
        assertTrue(shelf.cycle(-1))
        assertEquals(-1, shelf.direction)
        assertEquals("b", shelf.active)
    }

    @Test fun shortOrVerticalDragsKeepTheSheetAndHorizontalSwipesKeepTheSplit() {
        val shelf = TaskShelf(Nav())
        shelf.open("first", "deskTask")
        assertFalse(shelf.finishSwipe(-80f, 0f, 52f))
        shelf.open("second", "floorTask")
        shelf.resize(0.45f)
        assertFalse(shelf.finishSwipe(-30f, 0f, 52f))
        assertFalse(shelf.finishSwipe(75f, 90f, 52f))
        assertEquals("second", shelf.active)
        assertTrue(shelf.finishSwipe(-80f, 5f, 52f))
        assertEquals("first", shelf.active)
        assertEquals(1, shelf.direction)
        assertTrue(shelf.finishSwipe(80f, 5f, 52f))
        assertEquals("second", shelf.active)
        assertEquals(-1, shelf.direction)
        assertEquals(0.45f, shelf.top, 0.001f)
    }

    @Test fun previewDoesNotNavigateAndMatchesTheReleaseAcrossWraparound() {
        val shelf = TaskShelf(Nav())
        shelf.open("a", "deskTask")
        assertNull(shelf.neighbor(1))
        shelf.open("b", "floorTask")
        shelf.open("c", "terminalTask")
        val preview = shelf.neighbor(1)
        assertEquals("a", preview?.key)
        assertEquals("b", shelf.neighbor(-1)?.key)
        assertEquals("c", shelf.active)
        assertTrue(shelf.finishSwipe(-90f, 2f, 52f))
        assertSame(preview, shelf.current)
    }

    @Test fun stripFollowsTheSheetsWithoutJumpingOnRelease() {
        fun position(index: Int, shift: Float) = stripPosition(index, 3, shift, 206, 200, 320)
        assertEquals(0f, position(0, 0f), 0.001f)
        assertEquals(73f, position(0, -0.5f), 0.001f)
        assertEquals(146f, position(1, 0f), 0.001f)
        for (index in 0..2) for (step in listOf(-1, 1)) {
            val dx = -step * 360f
            val before = pageShift(dx, 900f)
            val after = pageShift(dx + step * 900f, 900f)
            assertEquals(position(index, before), position((index + step + 3) % 3, after), 0.001f)
        }
    }

    @Test fun splitAppliesToExistingNewAndRestoredTickets() {
        var saved = ""
        val shelf = TaskShelf(Nav()) { saved = it }
        shelf.open("a", "deskTask")
        shelf.resize(0.54f)
        shelf.open("b", "floorTask")
        assertTrue(shelf.current!!.tabs.fold.startCompact)
        shelf.cycle(-1)
        assertEquals(0.54f, shelf.top, 0.001f)
        val restored = TaskShelf(Nav(), saved)
        assertEquals(0.54f, restored.top, 0.001f)
        assertTrue(restored.tickets.all { it.tabs.fold.startCompact })
        restored.resize(0f)
        assertTrue(restored.tickets.none { it.tabs.fold.startCompact })
    }
}
