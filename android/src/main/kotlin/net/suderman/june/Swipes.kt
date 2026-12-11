package net.suderman.june

import android.content.Context
import android.content.Intent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.abs

/**
 * Swipes up and down on June's header, in the assistant sheet and the full screen. What each does is set in June's
 * settings (MainActivity) and kept in the app's preferences, so both screens agree. Sideways swipes opened the Terminal
 * and Editor apps until Jon let them go (2026-12-11), so the week strip in her header can page by week instead.
 */
object Swipes {
    /** Which way the finger moves. */
    enum class Direction(val key: String, val label: String) {
        UP("up", "Swipe up"),
        DOWN("down", "Swipe down"),
    }

    /** Companion apps June opens from her tab bar and agenda widget. */
    enum class AppSlot(val key: String, val name_: String, val settingLabel: String, val defaultPkg: String, val legacySwipeKey: String) {
        Terminal("terminal", "Terminal", "Terminal app", "dev.herdr.app", "right"),
        Editor("editor", "Editor", "Editor app", "org.gnu.emacs", "left"),
    }

    /** What a swipe does: nothing, June full screen, or close June. */
    sealed interface Action {
        data object None : Action
        data object Full : Action
        data object Close : Action
    }

    private val defaults = mapOf(Direction.UP to Action.Full, Direction.DOWN to Action.Close)

    private fun prefs(context: Context) = context.getSharedPreferences("swipes", Context.MODE_PRIVATE)

    /** The package chosen for Terminal or Editor, falling back to the app an old sideways swipe opened, then the default. */
    fun app(context: Context, slot: AppSlot): String {
        val p = prefs(context)
        p.getString("slot:${slot.key}", null)?.let { return it }
        val legacy = p.getString(slot.legacySwipeKey, null)
        if (legacy != null && legacy.startsWith("app:")) return legacy.removePrefix("app:")
        return slot.defaultPkg
    }

    fun setApp(context: Context, slot: AppSlot, pkg: String) {
        prefs(context).edit().putString("slot:${slot.key}", pkg).apply()
        AgendaWidget.updateAll(context)
    }

    fun appLabel(context: Context, pkg: String): String = runCatching {
        context.packageManager.getApplicationLabel(context.packageManager.getApplicationInfo(pkg, 0)).toString()
    }.getOrDefault("$pkg (not installed)")

    fun get(context: Context, direction: Direction): Action = when (val saved = prefs(context).getString(direction.key, null)) {
        "none" -> Action.None
        "full" -> Action.Full
        "close" -> Action.Close
        else -> defaults.getValue(direction)
    }

    fun set(context: Context, direction: Direction, action: Action) {
        val value = when (action) {
            Action.None -> "none"
            Action.Full -> "full"
            Action.Close -> "close"
        }
        prefs(context).edit().putString(direction.key, value).apply()
    }

    /** Whether `action` does anything on a screen: June full screen does nothing on the full screen itself. */
    fun does(action: Action, fullScreen: Boolean): Boolean = action != Action.None && !(fullScreen && action == Action.Full)

    /** The action's name, as a swipe's hint shows it. */
    fun label(context: Context, action: Action): String = when (action) {
        Action.None -> "nothing"
        Action.Full -> "June full screen"
        Action.Close -> "close June"
    }

    /** Open the app chosen for Terminal or Editor; returns why it could not be, or null. */
    fun openSlot(context: Context, slot: AppSlot): String? =
        // With terminals in June, Terminal is June's own page on the last terminal shown (june://terminal).
        if (slot == AppSlot.Terminal && Terminals.embedded(context)) runCatching {
            context.startActivity(
                Intent(Intent.ACTION_VIEW, android.net.Uri.parse("june://terminal")).setClass(context, ConversationActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            )
        }.exceptionOrNull()?.let { "June could not open it" }
        else open(context, app(context, slot))

    /** Open an app at its launcher entry; returns why it could not be, or null. */
    fun open(context: Context, pkg: String): String? {
        val intent = context.packageManager.getLaunchIntentForPackage(pkg) ?: return "$pkg is not installed"
        return runCatching {
            context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED))
        }.exceptionOrNull()?.let { "Could not open $pkg: ${it.message}" }
    }

    /** The launcher's apps other than June, one per package, as (package, label) by label: what settings offers. */
    fun apps(context: Context): List<Pair<String, String>> {
        val pm = context.packageManager
        return pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
            .map { it.activityInfo.packageName to it.loadLabel(pm).toString() }
            .filter { it.first != context.packageName }
            .distinctBy { it.first }
            .sortedBy { it.second.lowercase() }
    }
}

/** A swipe on June's header as it happens: how far the page has followed the finger. */
class Swipe {
    val offset = Animatable(Offset.Zero, Offset.VectorConverter)

    /** The moving page's size, for the thresholds; its screen sets it. */
    var size = IntSize.Zero
}

/**
 * Where a swipe goes on release: past 25% of the page's height, or flung that way faster than `fling` pixels a second
 * once past 8%. Null springs back; a zero velocity asks only whether it has gone far enough.
 */
internal fun swipeDirection(drag: Float, velocity: Float, size: IntSize, fling: Float): Swipes.Direction? {
    val span = size.height.toFloat()
    if (span <= 0f || drag == 0f) return null
    val far = abs(drag) > span * 0.25f
    val flung = abs(drag) > span * 0.08f && abs(velocity) > fling && (velocity > 0) == (drag > 0)
    return if (far || flung) way(drag) else null
}

private fun way(along: Float) = if (along > 0) Swipes.Direction.DOWN else Swipes.Direction.UP

/**
 * Make this the handle of a swipe up or down. The page follows the finger; a direction that does nothing here only
 * gives a little. Crossing the threshold ticks, and letting go past it slides the page out and does `act`, or the page
 * springs back. Sideways drags pass through, to the week strip in June's header. Positions are read in root
 * coordinates: the handle moves with the page, so its own would cancel the drag.
 */
@Composable
fun Modifier.swipeHandle(swipe: Swipe, allowed: (Swipes.Direction) -> Boolean, act: (Swipes.Direction) -> Unit): Modifier {
    val allow by rememberUpdatedState(allowed)
    val go by rememberUpdatedState(act)
    val haptic = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    val fling = with(LocalDensity.current) { 1000.dp.toPx() }
    var coords by remember { mutableStateOf<LayoutCoordinates?>(null) }
    return onGloballyPositioned { coords = it }.pointerInput(swipe) {
        val tracker = VelocityTracker()
        var start = Offset.Zero
        var drag = 0f
        var pending: Swipes.Direction? = null
        detectVerticalDragGestures(
            onDragStart = { at ->
                start = coords?.localToRoot(at) ?: at
                drag = 0f
                pending = null
                tracker.resetTracking()
                scope.launch { swipe.offset.snapTo(Offset.Zero) }
            },
            onDragEnd = {
                val to = swipeDirection(drag, tracker.calculateVelocity().y, swipe.size, fling)?.takeIf { allow(it) }
                scope.launch {
                    if (to == null) {
                        swipe.offset.animateTo(Offset.Zero)
                        return@launch
                    }
                    val h = swipe.size.height.toFloat()
                    swipe.offset.animateTo(Offset(0f, if (to == Swipes.Direction.UP) -h else h), tween(150))
                    go(to)
                    // The screen has gone: back in place once out of sight.
                    delay(400)
                    swipe.offset.snapTo(Offset.Zero)
                }
            },
            onDragCancel = { scope.launch { swipe.offset.animateTo(Offset.Zero) } },
        ) { change, _ ->
            val root = coords?.localToRoot(change.position) ?: change.position
            change.consume()
            drag = (root - start).y
            tracker.addPosition(change.uptimeMillis, root)
            if (drag == 0f) return@detectVerticalDragGestures
            val give = if (allow(way(drag))) drag else drag * 0.15f
            val now = swipeDirection(drag, 0f, swipe.size, fling)?.takeIf { allow(it) }
            if (now != null && now != pending) haptic.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate)
            pending = now
            scope.launch { swipe.offset.snapTo(Offset(0f, give)) }
        }
    }
}
