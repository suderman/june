package net.suderman.june

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class SwitcherTest {
    private fun agent(name: String, terminal: String, status: String, cwd: String = "", title: String = "", changedAt: Long = 0L) =
        Agent(TerminalTarget("kit", terminal, ""), name, "kit/$terminal", status, cwd.substringAfterLast('/'), JSONObject().put("cwd", cwd).put("title", title), changedAt)

    @Test fun `herdr terminals count in base 36, so t12z is newer than t8t`() {
        assertTrue(terminalOrder("t12z") > terminalOrder("t8t"))
        assertEquals(-1L, terminalOrder("weird!"))
    }

    @Test fun `running sessions come first, then whatever last did something, a turn just ended included`() {
        val sorted = sortAgents(listOf(
            agent("Gist", "t8t", "done", changedAt = 1_000),
            // Claude between turns reports done, and is the most recent thing Jon touched.
            agent("Claude", "t12z", "done", changedAt = 9_000),
            agent("Biggs", "t125", "idle", changedAt = 5_000),
            agent("Null", "t139", "done", changedAt = 2_000),
            agent("Pax", "t13b", "working", changedAt = 3_000),
        ))
        assertEquals(listOf("t13b", "t12z", "t125", "t139", "t8t"), sorted.map { it.target.terminal })
    }

    @Test fun `ages read briefly`() {
        assertEquals("", ago(0, 100_000))
        assertEquals("now", ago(100_000, 130_000))
        assertEquals("5 min", ago(0 + 1, 300_001))
        assertEquals("3 h", ago(1, 3 * 3_600_000L + 1))
        assertEquals("2 d", ago(1, 2 * 86_400_000L + 1))
    }

    @Test fun `every word must match a name, folder, status or task`() {
        val me = agent("Claude", "t12z", "working", "/home/jon/src/suderman/june", "Unexpected issue with screenshots")
        assertTrue(me.answers(""))
        assertTrue(me.answers("claude june"))
        assertTrue(me.answers("SCREENSHOTS"))
        assertFalse(me.answers("claude canalta"))
    }
}
