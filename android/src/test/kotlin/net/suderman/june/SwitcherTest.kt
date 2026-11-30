package net.suderman.june

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class SwitcherTest {
    private fun agent(name: String, terminal: String, status: String, cwd: String = "", title: String = "") =
        Agent(TerminalTarget("kit", terminal, ""), name, "kit/$terminal", status, cwd.substringAfterLast('/'), JSONObject().put("cwd", cwd).put("title", title))

    @Test fun `herdr terminals count in base 36, so t12z is newer than t8t`() {
        assertTrue(terminalOrder("t12z") > terminalOrder("t8t"))
        assertEquals(-1L, terminalOrder("weird!"))
    }

    @Test fun `running sessions come first, newest first, and finished ones last`() {
        val sorted = sortAgents(listOf(
            agent("Gist", "t8t", "done"), agent("Claude", "t12z", "working"), agent("Biggs", "t125", "idle"),
            agent("Null", "t12q", "done"), agent("Pax", "t110", "working"),
        ))
        assertEquals(listOf("t12z", "t110", "t125", "t12q", "t8t"), sorted.map { it.target.terminal })
    }

    @Test fun `every word must match a name, folder, status or task`() {
        val me = agent("Claude", "t12z", "working", "/home/jon/src/suderman/june", "Unexpected issue with screenshots")
        assertTrue(me.answers(""))
        assertTrue(me.answers("claude june"))
        assertTrue(me.answers("SCREENSHOTS"))
        assertFalse(me.answers("claude canalta"))
    }
}
