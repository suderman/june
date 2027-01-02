package net.suderman.june

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.semantics.clearAndSetSemantics
import kotlin.math.sign
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** How fast a swipe on a bar turns its page however short, px a second. */
internal const val BarFling = 900f

/**
 * Which way a swipe let go goes: 1 to the next (the finger went left), -1 to the one before, 0 back where it was. MOVED
 * is how far it went as a share of the bar, and VELOCITY px a second, both positive to the right. A flick back the
 * other way calls it off.
 */
internal fun barWay(moved: Float, velocity: Float): Int = when {
    moved < 0f && (velocity < -BarFling || (velocity <= BarFling && moved < -0.3f)) -> 1
    moved > 0f && (velocity > BarFling || (velocity >= -BarFling && moved > 0.3f)) -> -1
    else -> 0
}

/**
 * A sideways swipe on a page's bottom bar (Jon, 2026-12-14), as desktop/BarSwipe.qml: between its lenses, its sessions
 * or its buffers. It is kept apart from the bar, which a step may remake (a session's bar is its own), so the bar still
 * settles after it.
 */
internal class BarSwipe(private val scope: CoroutineScope) {
    /** How far the bar has moved, px; the finger's own pull may be more where there is nothing that way. */
    var shift by mutableFloatStateOf(0f)
        private set
    var width = 0f
    private var pulled = 0f
    private var settling: Job? = null

    var turned = false

    fun dragTo(dx: Float, pixels: Float) {
        settling?.cancel()
        width = pixels
        shift = dx.coerceIn(-width, width)
    }

    fun turn(way: Int) {
        turned = true
        shift += way * width
    }

    fun pull(dx: Float, can: (Int) -> Boolean) {
        settling?.cancel()
        pulled += dx
        shift = if (can(if (pulled < 0f) 1 else -1)) pulled.coerceIn(-width, width) else (pulled * 0.2f).coerceIn(-width / 20, width / 20)
    }

    fun letGo(velocity: Float, can: (Int) -> Boolean, step: (Int) -> Unit) {
        val way = if (width > 0f) barWay(pulled / width, velocity) else 0
        pulled = 0f
        // What was coming in is now the bar, so its place is counted from there.
        if (way != 0 && can(way)) { step(way); turn(way) }
        settle()
    }

    fun settle() {
        settling?.cancel()
        pulled = 0f
        if (shift != 0f) settling = scope.launch { animate(shift, 0f, animationSpec = tween(220)) { v, _ -> shift = v } }
    }
}

@Composable
internal fun rememberBarSwipe(): BarSwipe {
    val scope = rememberCoroutineScope()
    return remember(scope) { BarSwipe(scope) }
}

/**
 * The bar following a sideways finger, its next self coming in behind it. ENABLED only while it has no words: a finger
 * on those is for them. CAN says whether there is one to STEP to, 1 the next and -1 the one before.
 */
@Composable
internal fun Modifier.barSwipe(swipe: BarSwipe, enabled: Boolean, can: (Int) -> Boolean, step: (Int) -> Unit): Modifier {
    val canNow by rememberUpdatedState(can)
    val stepNow by rememberUpdatedState(step)
    // A bar taken away under the finger never hears it lift.
    DisposableEffect(swipe) { onDispose { swipe.settle() } }
    return this
        .draggable(
            rememberDraggableState { swipe.pull(it, canNow) }, Orientation.Horizontal, enabled = enabled,
            onDragStopped = { v -> swipe.letGo(v, canNow, stepNow) },
        )
        .onSizeChanged { swipe.width = it.width.toFloat() }
        .drawWithContent {
            val x = swipe.shift
            if (x == 0f) drawContent()
            else {
                translate(left = x) { this@drawWithContent.drawContent() }
                translate(left = if (x < 0f) x + size.width else x - size.width) { this@drawWithContent.drawContent() }
            }
        }
}

/** [barSwipe] between LENSES, stopping at either end. */
@Composable
internal fun Modifier.lensSwipe(swipe: BarSwipe, enabled: Boolean, lenses: List<String>, at: String, pick: (String) -> Unit): Modifier {
    val i = lenses.indexOf(at)
    return barSwipe(swipe, enabled, { way -> i + way in lenses.indices }) { way -> lenses.getOrNull(i + way)?.let(pick) }
}

// A drag and its release share the same coordinate system. At a switch the
// incoming page becomes the origin, leaving both pages exactly where they were.
internal fun pageShift(shift: Float, width: Float): Float =
    if (width > 0f) (shift / width).coerceIn(-1f, 1f) else 0f

@Composable
internal fun <T : Any> SlidingPages(
    current: T, swipe: BarSwipe, modifier: Modifier,
    direction: (T) -> Int, neighbor: (Int) -> T?,
    content: @Composable (T, Modifier) -> Unit,
) {
    var previous by remember { mutableStateOf(current) }
    val from = remember(current) { previous }
    val step = remember(current) { if (from == current) 0 else direction(from) }
    // Buttons have no preceding drag. Start the new page just outside the viewport.
    val enter = remember(current) { Animatable(if (swipe.shift == 0f && !swipe.turned) step.toFloat() else 0f) }
    LaunchedEffect(current) {
        previous = current
        swipe.turned = false
        if (enter.value != 0f) enter.animateTo(0f, tween(220))
    }
    fun offset() = if (swipe.shift != 0f) pageShift(swipe.shift, swipe.width) else enter.value
    val side by remember(current, swipe) { derivedStateOf { -offset().sign.toInt() } }
    val entering by remember(enter) { derivedStateOf { enter.value != 0f && swipe.shift == 0f } }
    val other = when {
        side == 0 -> null
        side == -step && entering -> from
        else -> neighbor(side)
    }
    Box(modifier.clipToBounds()) {
        for (page in listOfNotNull(current, other)) key(page) {
            val here = page == current
            val layer = Modifier.graphicsLayer {
                translationX = ((if (other == null) 0f else offset()) + if (here) 0 else side) * size.width
            }
            content(page, if (here) layer else layer.clearAndSetSemantics { })
        }
    }
}

@Composable
internal fun LensPages(lenses: List<String>, lens: String, swipe: BarSwipe, modifier: Modifier, content: @Composable (String, Modifier) -> Unit) {
    val at = lenses.indexOf(lens)
    SlidingPages(lens, swipe, modifier, { at.compareTo(lenses.indexOf(it)) }, { lenses.getOrNull(at + it) }, content)
}

/**
 * The next of LENSES from AT, and the way a tap is then HEADING: a tap (WAY 1) goes on that way and the back gesture (-1)
 * the other, each turning at either end rather than going round (Jon, 2027-01-02; desktop/keys.mjs bounceSection).
 */
internal fun bounce(lenses: List<String>, at: String, heading: Int, way: Int): Pair<String, Int> {
    val i = lenses.indexOf(at)
    val now = if (i + heading * way in lenses.indices) heading else -heading
    return (lenses.getOrNull(i + now * way) ?: at) to now
}
