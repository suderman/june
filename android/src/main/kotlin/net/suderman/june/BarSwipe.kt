package net.suderman.june

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Text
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import kotlin.math.abs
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

/** The one of LENSES that is WAY from AT, round past either end. */
internal fun lensAfter(lenses: List<String>, at: String, way: Int): String = lenses[(lenses.indexOf(at) + way).mod(lenses.size)]

/** How far a page is pulled down before letting go turns it to its next lens. */
private val LensPull = 64.dp

/**
 * A page's list, which pulled down from its very top turns to NEXT, as pull to refresh feels (Jon, 2027-01-01); the back
 * gesture goes round the other way (Conversation.kt). Its name comes into the gap, solid with a tick once letting go turns.
 * A scroll that only ends at the top does not pull. None while NEXT is empty.
 */
@Composable
internal fun PullToLens(next: String, onPick: (String) -> Unit, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    val haptic = androidx.compose.ui.platform.LocalHapticFeedback.current
    val far = with(androidx.compose.ui.platform.LocalDensity.current) { LensPull.toPx() }
    val to by rememberUpdatedState(next)
    val pick by rememberUpdatedState(onPick)
    var pulled by remember { mutableFloatStateOf(0f) }
    // Said once a touch, at its first scroll: whether it began at the top, going down.
    var pulls by remember { mutableStateOf<Boolean?>(null) }
    val ready by remember(far) { derivedStateOf { pulled >= far } }
    LaunchedEffect(ready) { if (ready) haptic.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.GestureThresholdActivate) }
    val scroll = remember(far) {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (pulled <= 0f || available.y >= 0f || source != NestedScrollSource.UserInput) return Offset.Zero
                val used = maxOf(available.y, -pulled * 2)
                pulled += used / 2
                return Offset(0f, used)
            }

            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                if (source != NestedScrollSource.UserInput) return Offset.Zero
                if (pulls == null && (consumed.y != 0f || available.y != 0f)) pulls = to.isNotEmpty() && consumed.y == 0f && available.y > 0f
                if (pulls != true || available.y <= 0f) return Offset.Zero
                pulled = (pulled + available.y / 2).coerceAtMost(far * 1.5f)
                return Offset(0f, available.y)
            }

            override suspend fun onPreFling(available: Velocity): Velocity {
                if (pulled <= 0f) return Velocity.Zero
                if (pulled >= far && to.isNotEmpty()) pick(to)
                scope.launch { animate(pulled, 0f, animationSpec = tween(220)) { v, _ -> pulled = v } }
                return available
            }
        }
    }
    Box(modifier.clipToBounds().pointerInput(Unit) {
        awaitEachGesture { awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial); pulls = null }
    }.nestedScroll(scroll)) {
        // The name it would turn to, which stays as it was while the page springs back.
        var named by remember { mutableStateOf(next) }
        LaunchedEffect(next, pulled == 0f) { if (pulled == 0f) named = next }
        if (pulled > 0f) Text(
            named, Modifier.align(Alignment.TopCenter).graphicsLayer { alpha = (pulled / far).coerceIn(0f, 1f); translationY = (pulled - size.height) / 2 },
            style = p.type.button.copy(color = if (ready) p.accent else p.muted, fontWeight = if (ready) FontWeight.Bold else FontWeight.Medium),
        )
        Box(Modifier.fillMaxSize().graphicsLayer { translationY = pulled }) { content() }
    }
}
