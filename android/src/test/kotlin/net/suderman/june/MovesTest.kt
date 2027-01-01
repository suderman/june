package net.suderman.june

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MovesTest {
    @Test
    fun `a task comes back open at the view and documents it was left on`() {
        val nav = Nav()
        val bar = Taskbar(nav)
        bar.open("a", "floorTask")
        bar.dismiss(bar.current!!)
        assertTrue(bar.tickets.isEmpty())
        bar.comeBack("a", "dialog", "docs")
        assertEquals("a", bar.current?.key)
        assertEquals("dialog", nav.parts["deskTaskView"])
        assertEquals("docs", nav.parts["deskTaskDocs"])
    }

    @Test
    fun `one open in June already turns to where the window was`() {
        val nav = Nav()
        val bar = Taskbar(nav)
        bar.open("b", "deskTask")
        bar.open("a", "floorTask")
        nav.parts["floorTaskView"] = "dialog"
        bar.comeBack("a", "task", "")
        assertEquals(listOf("b", "a"), bar.tickets.map { it.key })
        assertEquals("a", bar.current?.key)
        assertEquals("task", nav.parts["floorTaskView"])
    }

    @Test
    fun `media goes along as it was left`() {
        val set = listOf(Previewing("html", "media/kit/a.html", "a.html"), Previewing("pdf", "media/kit/b.pdf", "b.pdf"))
        val window = MediaWindow(set, 1)
        window.page = 3
        window.playing = Playing(4200, false)
        val moved = window.moved()
        assertEquals(listOf(1, 3, 4200), listOf(moved.at, moved.page, moved.playing.at))
        window.asSource = true
        assertTrue(window.moved().asSource)
        window.step(1)
        assertTrue(!window.asSource)
    }

    @Test
    fun `nothing waits before anything moved`() {
        assertNull(Moves.home)
        Moves.out["a"] = GoingHome("a", words = "half a reply")
        assertNotNull(Moves.out.remove("a"))
        assertNull(Moves.out["a"])
    }
}
