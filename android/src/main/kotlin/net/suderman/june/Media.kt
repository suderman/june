package net.suderman.june

import android.content.Context
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.compose.animation.core.AnimationState
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.animateDecay
import androidx.compose.animation.rememberSplineBasedDecay
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.isSpecified
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.abs
import org.json.JSONObject

/**
 * The media a task's page may show (board.mjs mediaRefs; Jon, 2026-12-14): where it is read from (the hello's `media`,
 * src/media.ts), the host the task runs on, and the overlay that opens one of a message's set. One per open page, so
 * its thumbnails are kept while the page is, and a result made again shows the next time.
 */
internal class TaskMedia(val attachments: Attachments, private val host: String, val show: (List<Previewing>, Int) -> Unit) {
    private val thumbs = android.util.LruCache<String, ImageBitmap>(24)

    fun previewing(ref: JSONObject): Previewing =
        Previewing(ref.optString("kind"), "media/${host.ifEmpty { "any" }}/${Uri.encode(ref.optString("path"))}", ref.optString("name"))

    /** A picture, or a PDF's first page, small; null when it cannot be had. */
    suspend fun thumb(of: Previewing): ImageBitmap? = thumbs[of.path]
        ?: attachments.bytes(if (of.kind == "pdf") "${of.path}/page/1" else of.path)
            ?.let { withContext(Dispatchers.Default) { sampled(it, 480) } }?.also { thumbs.put(of.path, it) }
}

internal val LocalTaskMedia = staticCompositionLocalOf<TaskMedia?> { null }

/** BYTES as a picture no more than about twice MOST pixels on its longer side, so a camera's does not fill memory. */
internal fun sampled(bytes: ByteArray, most: Int): ImageBitmap? = runCatching {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    var sample = 1
    while (maxOf(options.outWidth, options.outHeight) / (sample * 2) >= most) sample *= 2
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })?.asImageBitmap()
}.getOrNull()

/**
 * The media REFS names as thumbnails under its words, as the desktop's MediaThumbs.qml: a picture, a PDF's first page,
 * or a card marked for a video or a recording, each with its name. A tap opens it over the page, the others beside it.
 * A picture or PDF that cannot be had shows nothing.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun MediaThumbs(refs: List<JSONObject>, modifier: Modifier = Modifier, compact: Boolean = false) {
    val media = LocalTaskMedia.current ?: return
    if (refs.isEmpty()) return
    val set = remember(media, refs.joinToString("\n") { it.optString("path") }) { refs.map(media::previewing) }
    // Compact, for the terminal page: smaller, in one row that scrolls sideways, so it takes as few of its lines as can be.
    if (compact) androidx.compose.foundation.layout.Row(
        modifier.horizontalScroll(androidx.compose.foundation.rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) { set.forEachIndexed { i, m -> Thumb(media, m, compact = true) { media.show(set, i) } } }
    else FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        set.forEachIndexed { i, m -> Thumb(media, m) { media.show(set, i) } }
    }
}

@Composable
private fun Thumb(media: TaskMedia, m: Previewing, compact: Boolean = false, onClick: () -> Unit) {
    val p = LocalPalette.current
    val still = m.kind == "picture" || m.kind == "pdf"
    // Null while asking, then the picture, or none.
    val got by produceState<List<ImageBitmap>?>(null, media, m.path) { if (still) value = listOfNotNull(media.thumb(m)) }
    if (got?.isEmpty() == true) return
    val shape = p.corner(6.dp)
    val wide = if (compact) 80.dp else 112.dp
    Column(Modifier.width(wide).semantics { role = Role.Button; contentDescription = "${m.kind} ${m.name}" }.clickable(onClick = onClick)) {
        Box(
            Modifier.width(wide).height(if (compact) 52.dp else 84.dp).clip(shape).background(if (m.kind == "pdf") Color.White else p.muted.copy(alpha = 0.15f)).border(1.dp, p.muted.copy(alpha = 0.5f), shape),
            contentAlignment = Alignment.Center,
        ) {
            val picture = got?.firstOrNull()
            if (picture != null) Image(picture, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            else Text(if (still) "…" else if (m.kind == "audio") "♪" else "▶", style = p.type.title.copy(color = p.muted, fontSize = if (still) 14.sp else 28.sp))
        }
        Text(m.name, Modifier.padding(top = 2.dp), style = p.type.meta.copy(color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** The message preview (Strip.kt Preview) in a window of its own, over the sheet; back closes it. */
@Composable
internal fun MediaOverlay(set: List<Previewing>, at: Int, attachments: Attachments, close: () -> Unit) {
    Dialog(close, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) { Preview(set, at, attachments, Modifier.safeDrawingPadding(), close) }
}

/** The most a picture is enlarged, and how far a double tap goes. */
private const val MostZoom = 8f
private const val TapZoom = 2.5f

/** A picture's place: SCALE times its fitted size, its middle moved by X and Y pixels from the view's. */
internal data class Zoomed(val scale: Float = 1f, val x: Float = 0f, val y: Float = 0f)

/**
 * IT after a pinch by BY about a point (ATX, ATY from the view's middle) and a drag of DX and DY: that point stays
 * under the fingers, and a side larger than the view covers it while a smaller one stays in its middle. The picture
 * fits FITTED of VIEW (width to height) at scale 1.
 */
internal fun zoom(it: Zoomed, by: Float, atX: Float, atY: Float, dx: Float, dy: Float, fitted: Pair<Float, Float>, view: Pair<Float, Float>): Zoomed {
    val scale = (it.scale * by).coerceIn(1f, MostZoom)
    val ratio = scale / it.scale
    val roomX = maxOf(0f, (fitted.first * scale - view.first) / 2)
    val roomY = maxOf(0f, (fitted.second * scale - view.second) / 2)
    return Zoomed(scale, (atX + (it.x - atX) * ratio + dx).coerceIn(-roomX, roomX), (atY + (it.y - atY) * ratio + dy).coerceIn(-roomY, roomY))
}

/**
 * A preview's picture, fitted, to pinch and drag, a double tap going in and back out. A drag let go while moving
 * carries on and slows as a list does, each way until its edge, and the next touch catches it. Fitted, a drag is left to the
 * preview, which steps to the next thing; a tap beside the picture closes it, as one on the ground does.
 */
@Composable
internal fun ZoomPicture(picture: ImageBitmap, name: String, close: () -> Unit) {
    var at by remember { mutableStateOf(Zoomed()) }
    var view by remember { mutableStateOf(IntSize.Zero) }
    val size = view.width.toFloat() to view.height.toFloat()
    val fit = minOf(size.first / picture.width, size.second / picture.height)
    val fitted by rememberUpdatedState(picture.width * fit to picture.height * fit)
    val window by rememberUpdatedState(size)
    val shut by rememberUpdatedState(close)
    val scope = rememberCoroutineScope()
    val decay = rememberSplineBasedDecay<Offset>()
    val slowest = LocalViewConfiguration.current.minimumFlingVelocity
    Image(
        picture, name,
        Modifier.fillMaxSize().onSizeChanged { view = it }
            .pointerInput(Unit) {
                detectTapGestures(
                    onDoubleTap = { p -> at = if (at.scale > 1f) Zoomed() else zoom(at, TapZoom, p.x - window.first / 2, p.y - window.second / 2, 0f, 0f, fitted, window) },
                    onTap = { p ->
                        val (w, h) = fitted
                        if (at.scale == 1f && (abs(p.x - window.first / 2) > w / 2 || abs(p.y - window.second / 2) > h / 2)) shut()
                    },
                )
            }
            .pointerInput(Unit) {
                var gliding: Job? = null
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    gliding?.cancel()
                    // How far one finger has dragged it and when it last moved, for its speed when let go; a second
                    // finger starts that over, so a pinch does not throw the picture.
                    val speed = VelocityTracker()
                    var dragged = Offset.Zero
                    var moved = 0L
                    var before = 1
                    do {
                        val event = awaitPointerEvent()
                        val fingers = event.changes.count { it.pressed }
                        val now = event.changes.first().uptimeMillis
                        if (fingers > 0 && fingers != before) { speed.resetTracking(); before = fingers }
                        if (fingers > 1 || at.scale > 1f) {
                            val c = event.calculateCentroid()
                            val pan = event.calculatePan()
                            val by = event.calculateZoom()
                            if (c.isSpecified && (by != 1f || pan != Offset.Zero)) {
                                at = zoom(at, by, c.x - window.first / 2, c.y - window.second / 2, pan.x, pan.y, fitted, window)
                                event.changes.forEach { if (it.positionChanged()) it.consume() }
                                dragged += pan
                                moved = now
                                speed.addPosition(now, dragged)
                            }
                        }
                        // Let go: a finger that had stopped first leaves it where it is.
                        if (fingers == 0 && before == 1 && at.scale > 1f && now - moved < 50) {
                            val v = speed.calculateVelocity().let { Offset(it.x, it.y) }
                            if (v.getDistance() > slowest) gliding = scope.launch {
                                var last = Offset.Zero
                                AnimationState(Offset.VectorConverter, Offset.Zero, v).animateDecay(decay) {
                                    val by = value - last
                                    last = value
                                    val was = at
                                    at = zoom(at, 1f, 0f, 0f, by.x, by.y, fitted, window)
                                    if (at == was && by != Offset.Zero) cancelAnimation()
                                }
                            }
                        }
                    } while (event.changes.any { it.pressed })
                }
            }
            .graphicsLayer { scaleX = at.scale; scaleY = at.scale; translationX = at.x; translationY = at.y },
        contentScale = ContentScale.Fit,
    )
}

/** A video or a recording at ADDRESS, played with the phone's own player and controls. */
@Composable
internal fun Player(address: String, modifier: Modifier = Modifier) {
    var failed by remember(address) { mutableStateOf(false) }
    if (failed) {
        Text("It could not be played here. Open it in the browser instead.", color = Color.White)
        return
    }
    AndroidView(
        factory = { context: Context ->
            android.widget.VideoView(context).apply {
                val controls = android.widget.MediaController(context)
                controls.setAnchorView(this)
                setMediaController(controls)
                setOnPreparedListener { start(); controls.show(3_000) }
                setOnErrorListener { _, _, _ -> failed = true; true }
                setVideoURI(Uri.parse(address))
            }
        },
        modifier = modifier,
        onRelease = { it.stopPlayback() },
    )
}
