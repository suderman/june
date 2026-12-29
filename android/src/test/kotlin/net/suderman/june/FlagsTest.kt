package net.suderman.june

import org.junit.Assert.assertEquals
import org.junit.Test

/** Marked messages and the answer to them, as the desktop makes them (test/flags.test.mjs). */
class FlagsTest {
    private val june = Flag("1", "June", "2026-05-02 09:05", "The oven is on, and the door is open.")
    private val clanker = Flag("2", "claude", "2026-05-02 14:20", "Shelf plans are done.")

    @Test fun marksInTheOrderSaid() {
        val both = toggled(toggled(emptyList(), clanker), june)
        assertEquals(listOf("1", "2"), both.map { it.id })
        assertEquals(listOf("2"), toggled(both, june).map { it.id })
    }

    @Test fun answersThemTogether() {
        val sent = answer(listOf(june, clanker), "Close it.\n\nThen order the wood.")
        assertEquals("> June, 2026-05-02 09:05: The oven is on, and the door is open.\n> claude, 2026-05-02 14:20: Shelf plans are done.\n\nClose it.\n\nThen order the wood.", sent)
        assertEquals("↩ June, claude · Close it.\n\nThen order the wood.", glance(sent))
        assertEquals("Plain.", answer(emptyList(), "Plain."))
        assertEquals("> to be or not", glance("> to be or not"))
    }
}
