package net.suderman.june

import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.layout.onSizeChanged
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlin.math.abs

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

    fun pull(dx: Float, can: (Int) -> Boolean) {
        settling?.cancel()
        pulled += dx
        shift = if (can(if (pulled < 0f) 1 else -1)) pulled.coerceIn(-width, width) else (pulled * 0.2f).coerceIn(-width / 20, width / 20)
    }

    fun letGo(velocity: Float, can: (Int) -> Boolean, step: (Int) -> Unit) {
        val way = if (width > 0f) barWay(pulled / width, velocity) else 0
        pulled = 0f
        // What was coming in is now the bar, so its place is counted from there.
        if (way != 0 && can(way)) { step(way); shift += way * width }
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
