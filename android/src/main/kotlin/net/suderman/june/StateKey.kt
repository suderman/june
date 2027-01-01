package net.suderman.june

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.animation.core.Animatable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** Whether ambient infinite animations should run for the current pager page. */
internal val LocalMotionActive = compositionLocalOf { true }

/** The task states that have a key of their own; anything else is drawn as the asterisk of no state. */
internal val KEY_STATES = listOf("TODO", "AUTO", "WORK", "LOOK", "HOLD", "DONE")

/**
 * A task's Org state as a square transport key, as desktop/StateKey.qml draws it: an asterisk for no state, a hollow
 * record square for TODO, play-from-start for AUTO, play for WORK, play-to-end for LOOK, pause for HOLD and a stop
 * square for DONE. PRESSED sets it in, for the task's own state while its moves are open; LABEL, when given, names it
 * underneath ("" names it by its state, NOTE for no state).
 * WORKING while an agent is at the task right now: a WORK key then flashes until it stops, its triangle and face trading
 * the state's colour (Jon, 2026-12-14); with the system's animations off it stays lit.
 * Paper gives it an ink edge and a hard shadow, neon a raised dark face, the console a flat outline.
 */
@Composable
internal fun StateKey(state: String, size: Dp = 22.dp, modifier: Modifier = Modifier, pressed: Boolean = false, label: String? = null, working: Boolean = false, onClick: (() -> Unit)? = null) {
    val p = LocalPalette.current
    val word = label?.ifEmpty { null } ?: state.ifEmpty { "NOTE" }
    val lit = working && state == "WORK"
    // How far the colour has gone from the triangle to the face, read only as it draws.
    val moving = remember { android.animation.ValueAnimator.areAnimatorsEnabled() } && LocalMotionActive.current
    val glow = if (!lit) null else if (!moving) remember { mutableFloatStateOf(1f) } else rememberInfiniteTransition(label = "working")
        .animateFloat(0f, 1f, infiniteRepeatable(tween(650, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "glow")
    // A change of state presses the key: down under the old symbol, up again under the new one.
    var shown by remember { mutableStateOf(state) }
    var turning by remember { mutableStateOf(false) }
    val pops = remember { Animatable(1f) }
    LaunchedEffect(state) {
        if (shown == state) { turning = false; return@LaunchedEffect }
        if (!moving) { shown = state; return@LaunchedEffect }
        kotlinx.coroutines.delay(60); turning = true
        kotlinx.coroutines.delay(130); shown = state
        kotlinx.coroutines.delay(90); turning = false
        pops.snapTo(1.14f); pops.animateTo(1f, tween(200, easing = OutBack))
    }
    val click = if (onClick != null) Modifier.semantics { role = Role.Button; if (pressed) selected = true }.clickable(onClick = onClick) else Modifier
    Column(modifier.then(click).semantics(mergeDescendants = true) { contentDescription = if (lit) "$word, an agent is working" else word }, horizontalAlignment = Alignment.CenterHorizontally) {
        Canvas(Modifier.size(size + if (p.console) 0.dp else if (size < 28.dp) 1.dp else 2.dp)) { scale(pops.value, pops.value) { drawKey(shown, size.toPx(), pressed || turning, p, if (shown == state) glow?.value ?: 0f else 0f) } }
        if (label != null) Text(word, Modifier.padding(top = 3.dp), style = p.type.label.copy(color = if (pressed) p.surfaceInk else p.surfaceMuted))
    }
}

private fun DrawScope.drawKey(state: String, side: Float, sunk: Boolean, p: Style.Palette, glow: Float = 0f) {
    val tone = p.keyTone(state)
    keyFace(side, sunk, false, p, tone, glow) { glyph(state, if (glow > 0f) lerp(tone, p.surface, glow) else tone) }
}

/** A key's face with SYMBOL on it, drawn on a 24-unit square: raised, SUNK under a finger, or lying FLAT. */
internal fun DrawScope.keyFace(side: Float, sunk: Boolean, flat: Boolean, p: Style.Palette, tone: Color, glow: Float = 0f, symbol: DrawScope.() -> Unit) {
    val small = side < 28.dp.toPx()
    val paper = !p.console && !p.dark
    val lift = if (p.console) 0f else (if (small) 1.dp else 2.dp).toPx()
    val radius = CornerRadius(maxOf(3.dp.toPx(), side * 0.14f))
    // The shadow under a raised key: ink on paper, a dark ledge in neon.
    if (lift > 0f && !sunk && !flat) drawRoundRect(if (paper) p.pageInk else Color(0xFF0A0910), Offset(if (paper) lift else 0f, lift), Size(side, side), radius)
    val at = if (sunk && paper) Offset(lift, lift) else Offset.Zero
    val faceSize = Size(side, side)
    when {
        p.console -> drawRoundRect(if (sunk) tone.copy(alpha = 0.12f) else p.surface, at, faceSize, radius)
        paper -> drawRoundRect(if (sunk) Color(0xFFECE4D4) else p.surface, at, faceSize, radius)
        else -> drawRoundRect(Brush.verticalGradient(if (sunk) listOf(Color(0xFF141119), Color(0xFF211D2B)) else listOf(Color(0xFF2C2836), Color(0xFF1B1822)), at.y, at.y + side), at, faceSize, radius)
    }
    if (glow > 0f) drawRoundRect(tone.copy(alpha = 0.75f * glow), at, faceSize, radius)
    val edge = when {
        paper -> p.pageInk
        p.console -> if (sunk) tone else p.line
        else -> if (sunk) Color(0xFF4A4458) else Color(0xFF3D3849)
    }
    val border = if (paper) (if (small) 1.5.dp else 2.dp).toPx() else 1.dp.toPx()
    drawRoundRect(edge, at + Offset(border / 2, border / 2), Size(side - border, side - border), radius, style = Stroke(border))
    val span = side * (if (small) 0.72f else 0.5f)
    translate(at.x + (side - span) / 2, at.y + (side - span) / 2) {
        scale(span / 24f, span / 24f, Offset.Zero) { symbol() }
    }
}

private fun DrawScope.glyph(state: String, tone: Color) {
    fun bar(x: Float, w: Float) = drawRoundRect(tone, Offset(x, 5f), Size(w, 14f), CornerRadius(0.8f))
    fun play(left: Float, right: Float, top: Float) = drawPath(Path().apply { moveTo(left, top); lineTo(right, 12f); lineTo(left, 24f - top); close() }, tone)
    when (state) {
        "TODO" -> drawRoundRect(tone, Offset(5.5f, 5.5f), Size(13f, 13f), CornerRadius(1f), style = Stroke(2.4f, join = StrokeJoin.Miter))
        "AUTO" -> { bar(3.5f, 3f); play(9f, 20.5f, 5f) }
        "WORK" -> play(7f, 20f, 4.5f)
        "LOOK" -> { play(3.5f, 15f, 5f); bar(16.5f, 3f) }
        "HOLD" -> { bar(6f, 4f); bar(14f, 4f) }
        "DONE" -> drawRoundRect(tone, Offset(5f, 5f), Size(14f, 14f), CornerRadius(1.2f))
        else -> {
            val w = 2.6f
            drawLine(tone, Offset(12f, 4f), Offset(12f, 20f), w, StrokeCap.Round)
            drawLine(tone, Offset(5.1f, 8f), Offset(18.9f, 16f), w, StrokeCap.Round)
            drawLine(tone, Offset(5.1f, 16f), Offset(18.9f, 8f), w, StrokeCap.Round)
        }
    }
}
