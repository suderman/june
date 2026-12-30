package net.suderman.june

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import org.json.JSONObject

/**
 * Workshop Radio's picture over whatever other app is open (Jon, 2026-12-30), as desktop/RadioWindow.qml on the desktop. It is
 * Android's own picture-in-picture: June's full screen goes into it and shows only her picture there, and a tap brings the
 * whole of her back. Android takes the keys for it from the radio's media session (Airing.kt). Swiped away it is only put
 * away, and the radio goes on. GO enters it from where the picture is on the screen, and says whether Android let it.
 */
internal class Afloat(private val go: (Rect) -> Boolean, val leave: () -> Unit) {
    var on by mutableStateOf(false)
    /** Where the picture is, for Android to shrink it from. */
    var from = Rect.Zero
    // On from the press, so that what shrinks is the picture and not June's whole page.
    val enter: () -> Unit = { on = true; if (!go(from)) on = false }
}

/** None where there is no such window: over the lock screen's sheet, in a task's own window, on a phone without it. */
internal val LocalAfloat = staticCompositionLocalOf<Afloat?> { null }

/** The desktop's key in the same corner, in a finger's place. */
@Composable
internal fun FloatKey(modifier: Modifier, press: () -> Unit) = Box(
    modifier.size(48.dp).clickable(role = Role.Button, onClick = press).semantics { contentDescription = "Picture over other apps" }, Alignment.Center,
) { Box(Modifier.size(36.dp, 32.dp).background(Color(0xA01B1820), RoundedCornerShape(5.dp)), Alignment.Center) { Transport("float", Color(0xFFFFFDF6), 19.dp) } }

/** The width in dp under which the picture shrinks whole, as a video does: her words and the cards have no room to be laid out anew. */
private const val Least = 440f

/** JUNE alone, on a stage as large as the window. KEYS are what a new standing is asked for on. */
@Composable
internal fun Picture(keys: List<Any?>, standing: suspend (Float, Float) -> JSONObject?, june: @Composable (JSONObject?, Modifier) -> Unit, modifier: Modifier) {
    val density = LocalDensity.current
    BoxWithConstraints(modifier.fillMaxSize().clipToBounds()) {
        val shrinks = minOf(1f, maxWidth.value / Least)
        val wide = maxWidth.value / shrinks
        val tall = maxHeight.value / shrinks
        val stand by produceState<JSONObject?>(null, wide, tall, keys) { standing(wide, tall)?.let { value = it } }
        CompositionLocalProvider(LocalDensity provides Density(density.density * shrinks, density.fontScale)) { june(stand, Modifier.fillMaxSize()) }
    }
}
