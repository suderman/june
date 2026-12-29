package net.suderman.june

import org.junit.Assert.assertEquals
import org.junit.Test

class SlidesTest {
    private val cues = listOf("Two sheds.", "The first is dry and tall.", "The second one leaks.")

    @Test fun aSlideComesUpWithItsWordAsOnTheDesktop() {
        val starts = listOf(2, 8)
        assertEquals(listOf(-1, 0, 1), cues.indices.map { slideAt(starts, cues, it, -1) })
        assertEquals(-1, slideAt(starts, cues, 0, 2 - 1))
        assertEquals(0, slideAt(starts, cues, 1, 0))
        // In the middle of a subtitle, as its word begins.
        assertEquals(listOf(-1, -1, 0, 0), List(4) { slideAt(listOf(2), listOf("Two sheds. The first"), 0, it) })
        assertEquals(-1, slideAt(starts, cues, -1, -1))
        assertEquals(-1, slideAt(emptyList(), cues, 1, -1))
    }
}
