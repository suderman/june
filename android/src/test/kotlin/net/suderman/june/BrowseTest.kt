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

    @Test fun `the search's words are marked whatever their case, and the hits fall under their days`() {
        val marked = markWords("June filed the Boat task", "boat june", androidx.compose.ui.graphics.Color.Red)
        assertEquals("June filed the Boat task", marked.text)
        assertEquals(listOf("June", "Boat"), marked.spanStyles.map { marked.text.substring(it.start, it.end) })
        val a = SearchHit(1, 0, "2026-11-17", "june", "a")
        val b = SearchHit(2, 0, "2026-11-17", "user", "b")
        val c = SearchHit(3, 0, "2026-11-10", "june", "c")
        assertEquals(listOf("2026-11-17", "", "", "2026-11-10", ""), hitRows(listOf(a, b, c)).map { it.day })
        assertEquals(listOf(c), keptHits(listOf(a, b, c), "2026-11-10"))
        assertEquals("2026-12-01", shiftDay("2026-11-28", 3))
    }
}
