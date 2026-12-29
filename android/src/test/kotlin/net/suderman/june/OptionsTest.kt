package net.suderman.june

import org.junit.Assert.assertEquals
import org.junit.Test

/** Where the strip of a held message's options floats: over it, else under it, always within what shows. */
class OptionsTest {
    @Test fun overTheMessage() = assertEquals(792, beside(top = 1000, bottom = 1100, high = 200, from = 300, to = 1700, gap = 8))
    @Test fun underOneAtTheTop() = assertEquals(408, beside(top = 320, bottom = 400, high = 200, from = 300, to = 1700, gap = 8))
    @Test fun overTheNewestAtTheFoot() = assertEquals(1392, beside(top = 1600, bottom = 1700, high = 200, from = 300, to = 1700, gap = 8))
    @Test fun insideOneTallerThanThePage() = assertEquals(1492, beside(top = 100, bottom = 1900, high = 200, from = 300, to = 1700, gap = 8))
    @Test fun aboveTheBarsWhenTheMessageIsHalfUnderThem() = assertEquals(1492, beside(top = 1750, bottom = 1900, high = 200, from = 300, to = 1700, gap = 8))
}
