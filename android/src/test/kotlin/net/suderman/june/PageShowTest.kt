package net.suderman.june

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PageShowTest {
    @Test
    fun `a failed page shows its source and goes back to the page`() {
        val show = PageShow()
        show.pageless = true
        assertTrue(show.source)
        assertEquals("Try the page again", show.label)
        show.flip()
        assertFalse(show.source)
        assertEquals("Show its source", show.label)
    }

    @Test
    fun `a chosen source is not one that fell back`() {
        val show = PageShow()
        show.flip()
        // What a new connection clears (rememberPageShow).
        show.pageless = false
        assertTrue(show.source)
        assertEquals("Show the page", show.label)
        show.flip()
        assertFalse(show.source)
    }

    @Test
    fun `nothing is loading before June has an address`() {
        assertEquals("waiting for June…", loadingWords(null))
        assertEquals("loading…", loadingWords("https://june.invalid/x/html"))
    }
}
