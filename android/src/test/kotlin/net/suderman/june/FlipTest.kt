package net.suderman.june

import org.junit.Assert.*
import org.junit.Test

class FlipTest {
    @Test fun arrowsAndSwipesFollowReorderedTicketsAcrossSources() {
        val taskbar = Taskbar(Nav())
        taskbar.open("a", "floorTask")
        assertEquals(0, taskbar.direction)
        assertFalse(taskbar.cycle(1))
        taskbar.open("b", "deskTask")
        taskbar.open("c", "terminalTask")
        taskbar.move(taskbar.current!!, -1)
        assertTrue(taskbar.cycle(1))
        assertEquals("b", taskbar.active)
        assertEquals("deskTask", taskbar.source)
        assertTrue(taskbar.cycle(1))
        assertEquals("a", taskbar.active)
        assertEquals(1, taskbar.direction)
        assertTrue(taskbar.cycle(-1))
        assertEquals(-1, taskbar.direction)
        assertEquals("b", taskbar.active)
    }

    @Test fun shortOrVerticalDragsKeepTheSheetAndHorizontalSwipesKeepTheSplit() {
        val taskbar = Taskbar(Nav())
        taskbar.open("first", "deskTask")
        assertFalse(taskbar.finishSwipe(-80f, 0f, 52f))
        taskbar.open("second", "floorTask")
        taskbar.resize(0.45f)
        assertFalse(taskbar.finishSwipe(-30f, 0f, 52f))
        assertFalse(taskbar.finishSwipe(75f, 90f, 52f))
        assertEquals("second", taskbar.active)
        assertTrue(taskbar.finishSwipe(-80f, 5f, 52f))
        assertEquals("first", taskbar.active)
        assertEquals(1, taskbar.direction)
        assertTrue(taskbar.finishSwipe(80f, 5f, 52f))
        assertEquals("second", taskbar.active)
        assertEquals(-1, taskbar.direction)
        assertEquals(0.45f, taskbar.top, 0.001f)
    }

    @Test fun previewDoesNotNavigateAndMatchesTheReleaseAcrossWraparound() {
        val taskbar = Taskbar(Nav())
        taskbar.open("a", "deskTask")
        assertNull(taskbar.neighbor(1))
        taskbar.open("b", "floorTask")
        taskbar.open("c", "terminalTask")
        val preview = taskbar.neighbor(1)
        assertEquals("a", preview?.key)
        assertEquals("b", taskbar.neighbor(-1)?.key)
        assertEquals("c", taskbar.active)
        assertTrue(taskbar.finishSwipe(-90f, 2f, 52f))
        assertSame(preview, taskbar.current)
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
        val taskbar = Taskbar(Nav()) { saved = it }
        taskbar.open("a", "deskTask")
        taskbar.resize(0.54f)
        taskbar.open("b", "floorTask")
        assertTrue(taskbar.current!!.tabs.fold.startCompact)
        taskbar.cycle(-1)
        assertEquals(0.54f, taskbar.top, 0.001f)
        val restored = Taskbar(Nav(), saved)
        assertEquals(0.54f, restored.top, 0.001f)
        assertTrue(restored.tickets.all { it.tabs.fold.startCompact })
        restored.resize(0f)
        assertTrue(restored.tickets.none { it.tabs.fold.startCompact })
    }
}
