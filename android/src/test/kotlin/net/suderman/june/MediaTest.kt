package net.suderman.june

import org.junit.Assert.assertEquals
import org.junit.Test

class MediaTest {
    // A wide picture in a tall view: 1000 by 500 of 1000 by 2000.
    private val fitted = 1000f to 500f
    private val view = 1000f to 2000f

    @Test fun aPinchKeepsThePointUnderTheFingers() {
        val z = zoom(Zoomed(), 2f, 200f, 0f, 0f, 0f, fitted, view)
        assertEquals(Zoomed(2f, -200f, 0f), z)
        // The picture's point there, 200 from its middle, is now 400 out and moved back by 200.
        assertEquals(200f, 200f * z.scale + z.x, 0.01f)
    }

    @Test fun aDragStopsAtTheEdgesAndAShortSideStaysInTheMiddle() {
        assertEquals(Zoomed(2f, 500f, 0f), zoom(Zoomed(2f), 1f, 0f, 0f, 9000f, 300f, fitted, view))
        // Eight times 500 is taller than the view by 2000, so 1000 each way.
        assertEquals(-1000f, zoom(Zoomed(8f), 1f, 0f, 0f, 0f, -9000f, fitted, view).y, 0.01f)
    }

    @Test fun itNeverShrinksBelowFittedNorGrowsPastTheMost() {
        assertEquals(Zoomed(), zoom(Zoomed(1.5f, 100f, 0f), 0.1f, 300f, 50f, 0f, 0f, fitted, view))
        assertEquals(8f, zoom(Zoomed(6f), 3f, 0f, 0f, 0f, 0f, fitted, view).scale, 0f)
    }
}
