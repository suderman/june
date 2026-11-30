package net.suderman.june

import org.junit.Assert.*
import org.junit.Test

class BrowseTest {
    private val said = setOf("2026-11-27", "2026-11-28", "2026-11-29")
    private val kept = listOf("2026-11-29")

    @Test fun `online, every day with conversation opens`() {
        assertTrue(dayOpens("2026-11-27", "2026-11-30", true, said, kept))
        assertTrue(dayOpens("2026-11-30", "2026-11-30", true, said, kept))
        assertFalse(dayOpens("2026-11-26", "2026-11-30", true, said, kept))
    }

    @Test fun `offline, only today and the kept days open, as the arrows step`() {
        assertTrue(dayOpens("2026-11-30", "2026-11-30", false, said, kept))
        assertTrue(dayOpens("2026-11-29", "2026-11-30", false, said, kept))
        assertFalse(dayOpens("2026-11-28", "2026-11-30", false, said, kept))
        assertFalse(dayOpens("2026-11-26", "2026-11-30", false, said, kept))
        assertEquals("2026-11-29", stepDay(kept, "2026-11-30", -1, "2026-11-30"))
    }
}
