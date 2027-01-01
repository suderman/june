package net.suderman.june

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.pointer.AwaitPointerEventScope
import androidx.compose.ui.input.pointer.PointerEvent
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerId
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.platform.ViewConfiguration
import androidx.compose.ui.unit.IntSize
import kotlin.coroutines.Continuation
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.coroutines.startCoroutine
import org.junit.Assert.assertEquals
import org.junit.Test

/** The swipe's own code under a finger put down, moved through places and lifted. An event it consumes is one a page below loses. */
class GallerySwipeTest {
    private class Finger(places: List<Offset>) : AwaitPointerEventScope {
        private val at = listOf(Offset.Zero) + places + places.last()
        private val events = at.mapIndexed { i, to ->
            PointerEvent(listOf(PointerInputChange(PointerId(1), i * 8L, to, i < at.lastIndex, (i - 1) * 8L, at[maxOf(0, i - 1)], i > 0, false)))
        }.iterator()
        override lateinit var currentEvent: PointerEvent
        var taken = 0
        override val size = IntSize(400, 800)
        override val extendedTouchPadding = Size.Zero
        override val density = 1f
        override val fontScale = 1f
        override val viewConfiguration = object : ViewConfiguration {
            override val longPressTimeoutMillis = 400L
            override val doubleTapTimeoutMillis = 300L
            override val doubleTapMinTimeMillis = 40L
            override val touchSlop = 8f
        }
        override suspend fun awaitPointerEvent(pass: PointerEventPass): PointerEvent {
            if (pass == PointerEventPass.Main) { count(); currentEvent = events.next() }
            return currentEvent
        }
        fun count() { if (::currentEvent.isInitialized && currentEvent.changes.any { it.isConsumed }) taken++ }
    }

    /** How far the swipe went, and how many of the finger's moves it took. */
    private fun drag(page: Boolean, vararg places: Pair<Int, Int>): Pair<Float, Int> {
        val finger = Finger(places.map { (x, y) -> Offset(x.toFloat(), y.toFloat()) })
        var went: Result<Float>? = null
        val swipe: suspend AwaitPointerEventScope.() -> Float = { sidewaysDrag(page) }
        swipe.startCoroutine(finger, Continuation(EmptyCoroutineContext) { went = it })
        finger.count()
        return went!!.getOrThrow() to finger.taken
    }

    @Test fun aPageKeepsAScrollThatDriftsSideways() {
        val thumb = (1..20).map { it * 4 to it * -15 }.toTypedArray()
        assertEquals("a slanted drag", 0f to 0, drag(true, *thumb))
        assertEquals("a flick past both limits in its first move", 0f to 0, drag(true, 30 to -90, 70 to -200, 90 to -300))
        assertEquals("down the screen, drifting left", 0f to 0, drag(true, -3 to 12, -12 to 60, -90 to 200))
        assertEquals("up, then bending sideways and back", 0f to 0, drag(true, 2 to -30, 12 to -60, 90 to -60, 95 to -5))
    }

    @Test fun aSwipeAcrossAPageStillSteps() {
        assertEquals("level", -92f to 3, drag(true, -20 to 0, -60 to 2, -100 to 4))
        assertEquals("a little slanted", 92f to 3, drag(true, 20 to 8, 60 to 25, 100 to 45))
    }

    @Test fun otherFilesAreSwipedAsBefore() = assertEquals(82f to 3, drag(false, 10 to -60, 50 to -150, 90 to -300))
}
