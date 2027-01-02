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
        assertEquals("a", taskbar.active)
        assertEquals("floorTask", taskbar.current!!.source)
        assertTrue(taskbar.cycle(1))
        assertEquals("b", taskbar.active)
        assertEquals(1, taskbar.direction)
        assertTrue(taskbar.cycle(-1))
        assertEquals(-1, taskbar.direction)
        assertEquals("a", taskbar.active)
    }

    @Test fun shortOrVerticalDragsKeepTheTaskAndHorizontalSwipesTurnIt() {
        val taskbar = Taskbar(Nav())
        taskbar.open("first", "deskTask")
        assertFalse(taskbar.finishSwipe(-80f, 0f, 52f))
        taskbar.open("second", "floorTask")
        assertFalse(taskbar.finishSwipe(-30f, 0f, 52f))
        assertFalse(taskbar.finishSwipe(75f, 90f, 52f))
        assertEquals("second", taskbar.active)
        assertTrue(taskbar.finishSwipe(-80f, 5f, 52f))
        assertEquals("first", taskbar.active)
        assertEquals(1, taskbar.direction)
        assertTrue(taskbar.finishSwipe(80f, 5f, 52f))
        assertEquals("second", taskbar.active)
        assertEquals(-1, taskbar.direction)
    }

    @Test fun aTapAndBackGoThroughTheLensesFromEndToEndAndTurnThere() {
        fun walk(lenses: List<String>, from: String, vararg ways: Int): List<String> {
            var at = from to 1
            return ways.map { at = bounce(lenses, at.first, at.second, it); at.first }
        }
        assertEquals(listOf("tasks", "agenda", "projects", "agenda", "tasks"), walk(ProjectsSections, "agenda", 1, 1, 1, 1, 1))
        assertEquals(listOf("projects", "agenda", "tasks", "agenda"), walk(ProjectsSections, "agenda", -1, -1, -1, -1))
        assertEquals(listOf("clankers", "activity", "capacity", "activity"), walk(FloorLenses, "activity", 1, 1, 1, 1))
        val june = listOf("chat", "studio", "radio")
        assertEquals(listOf("radio", "studio", "chat", "studio"), walk(june, "studio", 1, 1, 1, 1))
        assertEquals("back undoes a tap, at an end too", listOf("radio", "studio", "radio", "studio", "radio"), walk(june, "studio", 1, -1, 1, 1, -1))
        assertEquals("without a radio", listOf("chat", "studio", "chat"), walk(june.take(2), "studio", 1, 1, 1))
    }

    @Test fun previewDoesNotNavigateAndMatchesTheReleaseAcrossWraparound() {
        val taskbar = Taskbar(Nav())
        taskbar.open("a", "deskTask")
        assertNull(taskbar.neighbor(1))
        taskbar.open("b", "floorTask")
        taskbar.open("c", "terminalTask")
        val preview = taskbar.neighbor(1)
        assertEquals("down the list, which has the newest on top", "b", preview?.key)
        assertEquals("a", taskbar.neighbor(-1)?.key)
        assertEquals("c", taskbar.active)
        assertTrue(taskbar.finishSwipe(-90f, 2f, 52f))
        assertSame(preview, taskbar.current)
    }

}
