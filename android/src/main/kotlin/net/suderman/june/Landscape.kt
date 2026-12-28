package net.suderman.june

import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.unit.dp

/**
 * Compact phone landscape detection and shared sizing: when a phone rotates sideways (wider than tall, under 600 dp
 * tall), the 5-tab bar and taskbar trigger move to a slim left rail and fixed page headers compact so content owns the
 * vertical space. Large tablets in landscape keep the full layout.
 */
internal fun isCompactLandscape(widthDp: Int, heightDp: Int): Boolean =
    widthDp > heightDp && heightDp < 600

/** Width of the Living Comic stage when placed side-by-side in landscape, leaving the majority of width for chat. */
internal fun landscapeStageWidth(totalWidthDp: Float): Float =
    (totalWidthDp * 0.36f).coerceIn(160f, 300f)

/** Whether the current full-screen host is using the compact phone landscape layout. */
internal val LocalLandscape = compositionLocalOf { false }

/** Width of the left vertical navigation rail in compact landscape. */
internal val RailWidth = 52.dp
