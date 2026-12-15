package net.suderman.june

import org.junit.Assert.*
import org.junit.Test

class TaskShelfTest {
    @Test fun previewKeepsATaskHandyAcrossTabsAndRestoresItsHeader() {
        val shelf = TaskShelf(Nav())
        shelf.peek("new", "deskTask")
        val ticket = shelf.current!!
        assertTrue(ticket.tabs.fold.startCompact)
        shelf.leavePage()
        assertSame(ticket, shelf.current)
        ticket.resize(0f)
        assertFalse(ticket.tabs.fold.startCompact)
        shelf.leavePage()
        assertNull(shelf.active)
        assertSame(ticket, shelf.gathered.single())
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
        a.resize(0.27f)
        shelf.open("b", "deskTask")
        assertEquals(listOf(a), shelf.gathered)
        assertEquals(mapOf("deskTask" to "b"), nav.parts.toMap())
        shelf.minimize()
        assertTrue(nav.parts.isEmpty())
        shelf.open("a", "terminalTask")
        assertSame(a, shelf.current)
        assertEquals("task", nav.parts["terminalTaskView"])
        assertEquals("notes", nav.parts["terminalTaskDocs"])
        assertEquals(0.27f, a.top, 0.001f)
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
    }
}
