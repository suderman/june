package net.suderman.june

import org.junit.Assert.*
import org.junit.Test

class TaskShelfTest {
    @Test fun reopenInSavedOrderWithoutTakingFocusOrReopeningClosedTickets() {
        var saved = ""
        fun restart() = TaskShelf(Nav(), saved) { saved = it }
        val shelf = restart()
        shelf.open("a", "floorTask")
        shelf.minimize()
        shelf.open("b", "deskTask")
        shelf.move(shelf.current!!, -1)
        shelf.moved("a", "id:a")
        shelf.open("id:a", "terminalTask")
        val restored = restart()
        assertNull(restored.active)
        assertEquals(listOf("b", "id:a"), restored.tickets.map { it.key })
        assertEquals(listOf("deskTask", "terminalTask"), restored.tickets.map { it.source })
        restored.dismiss(restored.tickets.first())
        assertEquals("id:a", restart().tickets.single().key)
        restored.dismiss(restored.tickets.single())
        assertTrue(restart().tickets.isEmpty())
    }

    @Test fun skipDamagedAndDuplicateSavedTickets() {
        assertTrue(TaskShelf(Nav(), "broken").tickets.isEmpty())
        val saved = """[null,["","deskTask"],["a","invalid"],["a","deskTask"],["a","floorTask"]]"""
        assertEquals("deskTask", TaskShelf(Nav(), saved).tickets.single().source)
    }

    @Test fun addMinimizedKeepsFocusSplitAndOrder() {
        var saved = ""
        val shelf = TaskShelf(Nav()) { saved = it }
        shelf.addMinimized("first", "floorTask")
        assertNull(shelf.active)
        assertEquals(0f, shelf.top)
        shelf.open("first", "floorTask")
        shelf.resize(0.6f)
        val current = shelf.current
        shelf.addMinimized("second", "deskTask")
        shelf.addMinimized("first", "deskTask")
        assertSame(current, shelf.current)
        assertEquals("floorTask", shelf.source)
        assertEquals(0.6f, shelf.top)
        assertEquals(listOf("first", "second"), TaskShelf(Nav(), saved).tickets.map { it.key })
    }

    @Test fun partialSheetStaysAcrossTabsAndRestoresItsHeader() {
        val shelf = TaskShelf(Nav())
        shelf.resize(0.5f)
        shelf.open("new", "deskTask")
        val ticket = shelf.current!!
        assertTrue(ticket.tabs.fold.startCompact)
        shelf.leavePage()
        assertSame(ticket, shelf.current)
        shelf.resize(0f)
        assertFalse(ticket.tabs.fold.startCompact)
        shelf.leavePage()
        assertNull(shelf.active)
        assertSame(ticket, shelf.tickets.single())
        shelf.open("new", "floorTask")
        assertSame(ticket, shelf.current)
    }

    @Test fun gatheringAndReturningFromOtherTabs() {
        val nav = Nav()
        val shelf = TaskShelf(nav)
        shelf.open("a", "floorTask")
        val a = shelf.current!!
        nav.parts["floorTaskView"] = "task"
        nav.parts["floorTaskDocs"] = "notes"
        shelf.resize(0.27f)
        shelf.open("b", "deskTask")
        assertEquals(listOf("a", "b"), shelf.tickets.map { it.key })
        val b = shelf.current!!
        assertEquals(mapOf("deskTask" to "b"), nav.parts.toMap())
        shelf.minimize()
        assertTrue(nav.parts.isEmpty())
        assertSame(b, shelf.returning)
        assertEquals(listOf(a, b), shelf.tickets.toList())
        shelf.open("a", "terminalTask")
        shelf.returned(b)
        assertNull(shelf.returning)
        assertSame(a, shelf.current)
        assertEquals("task", nav.parts["terminalTaskView"])
        assertEquals("notes", nav.parts["terminalTaskDocs"])
        assertEquals(0.27f, shelf.top, 0.001f)
        shelf.move(a, 1)
        assertSame(a, shelf.tickets.last())
        assertTrue(shelf.cycle(1))
        assertEquals("b", shelf.active)
        shelf.dismiss(a)
        assertEquals("b", shelf.active)
        shelf.moved("b", "id:b")
        assertEquals("id:b", shelf.active)
        shelf.dismiss(shelf.current!!)
        assertTrue(shelf.tickets.isEmpty())
        assertTrue(nav.parts.isEmpty())
        assertNull(shelf.returning)
    }

    @Test fun reorderPreservesActiveTicketAndMinimizingKeepsItsSlot() {
        val shelf = TaskShelf(Nav())
        for (key in listOf("a", "b", "c")) shelf.open(key, "deskTask")
        val active = shelf.current!!
        shelf.move(active, -2)
        assertSame(active, shelf.current)
        shelf.minimize()
        assertEquals(listOf("c", "a", "b"), shelf.tickets.map { it.key })
        shelf.returned(active)
        assertNull(shelf.returning)
        shelf.open("c", "deskTask")
        assertSame(active, shelf.tickets.first())
    }
}
