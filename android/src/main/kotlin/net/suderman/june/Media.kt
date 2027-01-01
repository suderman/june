package net.suderman.june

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
import androidx.compose.runtime.MutableState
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
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.isSpecified
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asAndroidBitmap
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
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import org.json.JSONArray
import org.json.JSONObject

private val MEDIA_KINDS = mapOf(
    "png" to "picture", "jpg" to "picture", "jpeg" to "picture", "gif" to "picture", "webp" to "picture", "svg" to "picture",
    "mp4" to "video", "m4v" to "video", "webm" to "video", "mov" to "video", "mkv" to "video",
    "mp3" to "audio", "m4a" to "audio", "ogg" to "audio", "opus" to "audio", "wav" to "audio", "flac" to "audio",
    "pdf" to "pdf",
)

/** What a file path's extension says it is ("picture", "video", "audio", "pdf"), or "" for anything else. */
internal fun mediaKind(path: String): String {
    val dot = path.lastIndexOf('.')
    if (dot < 0 || dot == path.lastIndex) return ""
    return MEDIA_KINDS[path.substring(dot + 1).lowercase()].orEmpty()
}

/**
 * The media a task's page may show (board.mjs mediaRefs; Jon, 2026-12-14): where it is read from (the hello's `media`,
 * src/media.ts), the host the task runs on, and the overlay that opens one of a message's set. One per open page, so
 * its thumbnails are kept while the page is, and a result made again shows the next time.
 */
internal class TaskMedia(val attachments: Attachments, private val host: String, val show: (List<Previewing>, Int) -> Unit) {
    private val thumbs = android.util.LruCache<String, ImageBitmap>(24)

    fun previewing(ref: JSONObject): Previewing =
        Previewing(ref.optString("kind"), "media/${host.ifEmpty { "any" }}/${Uri.encode(ref.optString("path"))}", ref.optString("name"))

    /** Use only the strip's decoded pictures. A terminal must never supply a filename to resolve its own pixels. */
    suspend fun originals(tiles: List<Previewing>, refs: List<JSONObject>, decisions: Decisions): List<Previewing> {
        val strip = refs.filter { it.optString("kind") == "picture" }.map(::previewing)
        if (strip.isEmpty()) return tiles
        val images = strip.map { thumbs[it.path] ?: return tiles }
        return withContext(Dispatchers.Default) {
            val result = decisions.callOrNull("board.terminalOriginals",
                JSONArray(tiles.map { samplePicture(it.inlineImage!!) }), JSONArray(images.map(::samplePicture)))
                ?: return@withContext tiles
            val matches = JSONArray(result)
            tiles.mapIndexed { i, tile ->
                val original = strip.getOrNull(matches.optInt(i, -1))
                if (original == null) tile else tile.copy(name = original.name, originalPath = original.path)
            }
        }
    }

    /**
     * Where the originals of TILES are, by their place, among the pictures of their session's THREAD (board.mjs
     * threadPictures), the newest eight first and then eight more at a time.
     */
    suspend fun sessionOriginals(tiles: List<Previewing>, thread: JSONObject, dir: String, decisions: Decisions): Map<Int, String> {
        val refs = JSONArray(decisions.callOrNull("board.threadPictures", thread, dir) ?: return emptyMap()).let { l -> List(minOf(l.length(), 32)) { previewing(l.getJSONObject(it)) } }
        val found = mutableMapOf<Int, String>()
        val shown = withContext(Dispatchers.Default) { JSONArray(tiles.map { samplePicture(it.inlineImage!!) }) }
        val samples = mutableListOf<Any>()
        for (some in refs.chunked(8)) {
            val images = kotlinx.coroutines.coroutineScope { some.map { async { runCatching { thumb(it) }.getOrNull() } }.awaitAll() }
            withContext(Dispatchers.Default) { samples.addAll(images.map { if (it == null) JSONObject.NULL else samplePicture(it) }) }
            val at = JSONArray(decisions.callOrNull("board.sessionOriginals", shown, JSONArray(samples), samples.size < refs.size) ?: return found)
            for (i in tiles.indices) if (i !in found) refs.getOrNull(at.optInt(i, -1))?.let { found[i] = it.path }
            if (tiles.indices.all { tiles[it].originalPath != null || it in found }) break
        }
        return found
    }

    /** A picture, or a PDF's first page, small; null when it cannot be had. */
    suspend fun thumb(of: Previewing): ImageBitmap? = thumbs[of.path]
        ?: attachments.bytes(if (of.kind == "pdf") "${of.path}/page/1" else of.path)
            ?.let { withContext(Dispatchers.Default) { sampled(it, 480) } }?.also { thumbs.put(of.path, it) }
}

// Android's bilinear filter samples just four pixels. Start on a power-of-two grid so every halving averages
// complete 2 × 2 blocks. Rounding odd dimensions at each step drops enough text to miss the same screenshot.
private fun samplePicture(image: ImageBitmap): JSONObject {
    fun grid(n: Int) = (Integer.highestOneBit(n - 1) * 2).coerceIn(32, 1024)
    var bitmap = android.graphics.Bitmap.createScaledBitmap(image.asAndroidBitmap(), grid(image.width), grid(image.height), true)
    while (bitmap.width > 32 || bitmap.height > 32) {
        bitmap = android.graphics.Bitmap.createScaledBitmap(bitmap, maxOf(32, bitmap.width / 2), maxOf(32, bitmap.height / 2), true)
    }
    val pixels = IntArray(32 * 32)
    bitmap.getPixels(pixels, 0, 32, 0, 0, 32, 32)
    return JSONObject().put("aspect", image.width.toDouble() / image.height).put("pixels", JSONArray(pixels))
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

/** Everything the daemon serves for LINK's session: what messages brought, tasks' media and Recall's evidence. */
@Composable
internal fun rememberAttachments(link: Link): Attachments? {
    val context = LocalContext.current
    return remember(context, link.pictureStamp, link.attachedPath, link.mediaPath, link.evidencePath, link.keepPictures) {
        link.pictureStamp?.let { Attachments(context, mediaClient, it, link.attachedPath, link.keepPictures, media = link.mediaPath, evidence = link.evidencePath) }
    }
}

/**
 * The message preview (Strip.kt Preview) in a window of its own, over the sheet and the taskbar; back closes it. FLOAT,
 * where there is a taskbar, keeps what is on show as a sheet of its own.
 */
@Composable
internal fun MediaOverlay(set: List<Previewing>, at: Int, attachments: Attachments?, decisions: Decisions? = null, float: ((MediaWindow) -> Unit)? = null, close: () -> Unit) {
    Dialog(close, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        // Leave the terminal's keyboard in place behind its pictures. Losing it would resize the PTY.
        if (set[at].inlineImage != null) {
            val owner = androidx.compose.ui.platform.LocalView.current.parent as? androidx.compose.ui.window.DialogWindowProvider
            androidx.compose.runtime.SideEffect { owner?.window?.addFlags(android.view.WindowManager.LayoutParams.FLAG_ALT_FOCUSABLE_IM) }
        }
        Preview(set, at, attachments, Modifier.safeDrawingPadding(), decisions, float, close)
    }
}

/**
 * Media floated from the preview onto the upper taskbar, alongside task sheets: draggable header bar for split-height
 * resizing and minimize/expand, zoomable pictures and PDF pages, native video/audio playback, and set stepping. In a
 * FrameActivity it is that window's whole page.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun MediaSheet(
    window: MediaWindow,
    attachments: Attachments?,
    taskbar: Taskbar,
    decisions: Decisions? = null,
    onDismiss: () -> Unit,
) {
    val p = LocalPalette.current
    val t = p.type
    val context = LocalContext.current
    val leave = LocalLeave.current
    val sheetPull = LocalSheetPull.current
    val show = rememberPageShow(window.current, attachments, asSource = window.asSource)
    androidx.compose.runtime.SideEffect { window.asSource = show.asSource }
    val sourced = window.current.kind == "html"
    val shown = remember(window.current, show.source) { if (sourced && show.source) window.current.copy(kind = "text") else window.current }
    val stepping = window.set.size > 1

    val pages by produceState(if (shown.kind == "pdf") -1 else 0, shown, attachments) {
        value = if (shown.kind != "pdf") 0
        else attachments?.bytes("${shown.path}/pages")?.let { runCatching { JSONObject(String(it)).optInt("pages") }.getOrNull() } ?: 0
    }
    val got by produceState<List<ImageBitmap>?>(null, shown, window.page, pages, attachments) {
        value = null
        val bytes = when {
            shown.kind == "picture" -> {
                shown.inlineImage?.let { value = listOf(it) }
                value = listOfNotNull(shown.picture(attachments))
                return@produceState
            }
            shown.kind == "pdf" && pages > 0 -> attachments?.bytes("${shown.path}/page/${window.page}")
            else -> return@produceState
        }
        value = listOfNotNull(bytes?.let { runCatching { BitmapFactory.decodeByteArray(it, 0, it.size)?.asImageBitmap() }.getOrNull() })
    }
    val picture = got?.firstOrNull()
    // Words wait for June's address, and what was read stays through a dropped connection.
    val address = attachments?.url(shown.path)
    val lit by key(shown) {
        produceState<JSONArray?>(shown.lines.takeIf { shown.kind == "artifact" }, address) {
            if (shown.kind == "text" && address != null) value = attachments.bytes("${shown.path}/highlight")?.let { runCatching { JSONObject(String(it)).optJSONArray("lines") }.getOrNull() } ?: value
        }
    }
    val words by key(shown) {
        produceState<String?>(shown.text.takeIf { shown.kind == "artifact" }, address) {
            if (shown.kind == "text" && address != null) value = attachments.bytes(shown.path)?.let {
                val s = String(it, Charsets.UTF_8)
                if (s.length > 200_000) s.take(200_000) + "\n…" else s
            } ?: value ?: ""
        }
    }

    // A PDF's pages first, then the set.
    val step = { by: Int -> if (shown.kind == "pdf" && window.page + by in 1..pages) window.page += by else window.step(by) }
    val stepName = { by: Int -> if (shown.kind == "pdf" && window.page + by in 1..pages) "page" else "item" }
    val headerPull = if (sheetPull == null) Modifier else Modifier.draggable(
        rememberDraggableState { dy -> sheetPull.drag(dy) },
        Orientation.Vertical,
        onDragStopped = { v -> sheetPull.release(v) },
    )
    val expand: (() -> Unit)? = if (taskbar.top > 0f) ({ taskbar.resize(0f) }) else null
    val headerTap = if (expand == null) Modifier else Modifier.pointerInput(taskbar) {
        detectTapGestures(onDoubleTap = { expand() })
    }
    val kindLabel = when (shown.kind) {
        "evidence" -> window.sourceOverride.ifEmpty { "recall" }
        "picture" -> "image"
        "pdf" -> "pdf"
        "video" -> "video"
        "audio" -> "audio"
        "html" -> "page"
        "text" -> if (sourced) "source" else "text"
        else -> "file"
    }
    val displayTitle = if (shown.kind == "evidence") window.titleOverride.ifEmpty { shown.name } else shown.name

    Column(Modifier.fillMaxSize()) {
        // Window band: drag vertically to resize or close, swipe horizontally to switch taskbar items.
        Column(Modifier.fillMaxWidth().background(p.surface).then(headerPull).then(headerTap)) {
            androidx.compose.foundation.layout.BoxWithConstraints(Modifier.fillMaxWidth()) {
            val wide = maxWidth
            Row(
                Modifier.fillMaxWidth().screentone(androidx.compose.ui.graphics.RectangleShape, 0.13f).heightIn(min = 48.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(Modifier.weight(1f).padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    val label = "$kindLabel · $displayTitle"
                    Text(
                        if (p.console) "┌─ ${label.lowercase()}" else label.uppercase(),
                        style = t.label.copy(color = p.surfaceInk.copy(alpha = 0.85f)),
                        maxLines = 1,
                        overflow = TextOverflow.MiddleEllipsis,
                    )
                }
                // A task's header (TaskSheet.kt): the bar puts the sheet aside, × is last and closes its tab, or its window.
                if (context !is FrameActivity) Grabber({ taskbar.minimize() }, Modifier.size((wide - 144.dp * 2).coerceIn(24.dp, 52.dp), 48.dp), "Minimize")
                Row(Modifier.weight(1f), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
                    if (sourced) TaskbarButton(show.label, if (show.source) SheetIcon else SourceIcon, show::flip)
                    if (context is FrameActivity) TaskbarButton("Move back to June", HomeIcon) { context.goHome(GoingHome("", media = window.moved())) }
                    else if (shown.inlineImage == null && shown.path.isNotEmpty()) MediaWindowButton(window, taskbar.canonicalMediaKey(window.current), sheetPull) {
                        window.playing.take()
                        val opened = address != null && runCatching {
                            context.startActivity(
                                android.content.Intent(android.content.Intent.ACTION_VIEW, Uri.parse(address))
                                    .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK),
                            )
                        }.isSuccess
                        if (opened) leave()
                        else android.widget.Toast.makeText(context, "No browser on this phone opens it", android.widget.Toast.LENGTH_LONG).show()
                    }
                    TaskbarButton(if (context is FrameActivity) "Close window" else "Close", CloseIcon) {
                        if (context is FrameActivity) onDismiss() else sheetPull?.dismiss?.invoke()
                    }
                }
            }
            }
            Box(Modifier.fillMaxWidth().height(if (p.neon || p.console) 1.dp else 1.5.dp).background(if (p.neon) p.line.copy(alpha = 0.6f) else p.line))
        }

        if (show.pageless) Text(
            "The page could not be loaded, so this is its source.",
            Modifier.fillMaxWidth().background(Color(0xFF14151C)).padding(start = 12.dp, end = 12.dp, top = 8.dp),
            style = t.meta.copy(color = Color(0xFFD7DBE3)),
        )

        // Media stage.
        Box(Modifier.weight(1f).fillMaxWidth().background(Color(0xFF14151C)).gallerySwipe(window.set, shown.kind == "html", step)) {
            Box(
                Modifier.fillMaxSize().padding(
                    top = if (shown.kind == "evidence") 0.dp else 8.dp,
                    bottom = if (shown.kind == "evidence") 0.dp else if (stepping || (shown.kind == "pdf" && pages > 0)) 56.dp else 8.dp,
                    start = if (shown.kind == "evidence") 0.dp else 8.dp,
                    end = if (shown.kind == "evidence") 0.dp else 8.dp,
                ),
                contentAlignment = Alignment.Center,
            ) {
                when {
                    shown.kind == "evidence" && attachments != null && decisions != null -> EvidenceSheetBody(
                        shown.path,
                        attachments,
                        decisions,
                        Modifier.fillMaxSize(),
                    ) { title, src ->
                        if (title.isNotEmpty()) window.titleOverride = title
                        if (src.isNotEmpty()) window.sourceOverride = src
                    }
                    picture != null -> key(shown.path, window.page) {
                        Box(Modifier.fillMaxSize().then(if (shown.kind == "pdf") Modifier.background(Color.White) else Modifier)) {
                            ZoomPicture(picture, shown.name) {}
                        }
                    }
                    shown.kind in setOf("text", "artifact") && lit != null -> Box(
                        Modifier.fillMaxSize().background(Style.cardFill, RoundedCornerShape(6.dp)).padding(14.dp)
                            .verticalScroll(rememberScrollState()).horizontalScroll(rememberScrollState()),
                    ) {
                        androidx.compose.foundation.text.selection.SelectionContainer {
                            Text(codeText(lit!!), style = t.meta.copy(fontFamily = FontFamily.Monospace, fontSize = 12.sp, color = Style.cardInk), softWrap = false)
                        }
                    }
                    (shown.kind == "text" && !words.isNullOrEmpty()) || shown.kind == "artifact" -> Box(
                        Modifier.fillMaxSize().background(Color(0xFFFBF8F1), RoundedCornerShape(6.dp)).padding(14.dp)
                            .verticalScroll(rememberScrollState()),
                    ) {
                        androidx.compose.foundation.text.selection.SelectionContainer {
                            Text(words.orEmpty(), style = t.meta.copy(fontFamily = FontFamily.Monospace, fontSize = 13.sp, color = Style.ink))
                        }
                    }
                    shown.kind == "html" -> WebPage(shown.path, attachments, { Text(it, style = t.meta.copy(color = Color(0xFFD7DBE3))) }) { show.pageless = true }
                    shown.kind == "video" || shown.kind == "audio" -> address?.let { address ->
                        Player(address, shown.kind == "audio", window.playing) {}
                    }
                    else -> Text(
                        when {
                            shown.path.startsWith("media/") && (got != null || (shown.kind == "pdf" && pages == 0)) -> "It could not be loaded. The file may be gone or outside June's media folders."
                            shown.kind == "file" -> "No preview for this kind of file."
                            shown.kind == "pdf" && pages == 0 -> "Its pages could not be read here. Open it in the browser instead."
                            shown.kind == "text" && words == "" -> "It could not be loaded."
                            (shown.kind == "picture" || (shown.kind == "pdf" && pages > 0)) && got != null -> "It could not be loaded."
                            shown.kind == "text" -> loadingWords(address)
                            else -> "loading…"
                        },
                        color = Color(0xFFD7DBE3),
                        style = t.meta.copy(color = Color(0xFFD7DBE3)),
                        modifier = Modifier.padding(16.dp),
                    )
                }
            }

            if (stepping || (shown.kind == "pdf" && pages > 0)) {
                Row(
                    Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Color.Black.copy(alpha = 0.55f))
                        .padding(horizontal = 8.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    val turning = pages > 1
                    if (stepping || turning) {
                        PreviewButton("Previous ${stepName(-1)}", ToolPrevious, enabled = stepping || window.page > 1) { step(-1) }
                    } else Spacer(Modifier.width(8.dp))
                    Text(
                        buildString {
                            if (stepping) append("${window.at + 1} of ${window.set.size}  ·  ")
                            append(shown.name)
                            if (shown.kind == "pdf" && pages > 0) append("  ·  page ${window.page} of $pages")
                        },
                        color = Color.White,
                        fontSize = 13.sp,
                        maxLines = 1,
                        overflow = TextOverflow.MiddleEllipsis,
                        modifier = Modifier.weight(1f).padding(horizontal = 6.dp),
                    )
                    if (stepping || turning) {
                        PreviewButton("Next ${stepName(1)}", ToolNext, enabled = stepping || window.page < pages) { step(1) }
                    } else Spacer(Modifier.width(8.dp))
                }
            }
        }
    }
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

/** A preview's picture, fitted, to look at closely as [zooming] says; a tap beside it closes it, as one on the ground does. */
@Composable
internal fun ZoomPicture(picture: ImageBitmap, name: String, close: () -> Unit) {
    val at = remember { mutableStateOf(Zoomed()) }
    var view by remember { mutableStateOf(IntSize.Zero) }
    val fit = minOf(view.width.toFloat() / picture.width, view.height.toFloat() / picture.height)
    Image(
        picture, name,
        Modifier.fillMaxSize().onSizeChanged { view = it }
            .zooming(at, view, picture.width * fit to picture.height * fit) { beside -> if (beside) close() }
            .graphicsLayer { scaleX = at.value.scale; scaleY = at.value.scale; translationX = at.value.x; translationY = at.value.y },
        contentScale = ContentScale.Fit,
    )
}

/**
 * Pinch and drag what fits FITTED of VIEW (width to height), its place kept in PLACE, a double tap going in and back out.
 * A drag let go while moving carries on and slows as a list does, each way until its edge, and the next touch catches it.
 * Fitted, a drag is left to the preview, which steps to the next thing. TAP hears a single tap, and whether it was beside
 * the fitted thing.
 */
@Composable
private fun Modifier.zooming(place: MutableState<Zoomed>, view: IntSize, fitted: Pair<Float, Float>, tap: (beside: Boolean) -> Unit): Modifier {
    var at by place
    val fitted by rememberUpdatedState(fitted)
    val window by rememberUpdatedState(view.width.toFloat() to view.height.toFloat())
    val tapped by rememberUpdatedState(tap)
    val scope = rememberCoroutineScope()
    val decay = rememberSplineBasedDecay<Offset>()
    val slowest = LocalViewConfiguration.current.minimumFlingVelocity
    return this
        .pointerInput(Unit) {
            detectTapGestures(
                onDoubleTap = { p -> at = if (at.scale > 1f) Zoomed() else zoom(at, TapZoom, p.x - window.first / 2, p.y - window.second / 2, 0f, 0f, fitted, window) },
                onTap = { p ->
                    val (w, h) = fitted
                    tapped(at.scale == 1f && (abs(p.x - window.first / 2) > w / 2 || abs(p.y - window.second / 2) > h / 2))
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
}

/**
 * A video at ADDRESS, as large as fits, to look at closely as [zooming] says, playing or paused; or a recording, when it is
 * only SOUND. A tap shows or hides the transport, and one beside it closes the preview.
 */
@Composable
internal fun Player(address: String, sound: Boolean, playing: Playing, close: () -> Unit) = key(address, playing) {
    val at = remember { mutableStateOf(Zoomed()) }
    var view by remember { mutableStateOf(IntSize.Zero) }
    var fitted by remember { mutableStateOf(0f to 0f) }
    var failed by remember { mutableStateOf(false) }
    var ready by remember { mutableStateOf(false) }
    var controls by remember { mutableStateOf(false) }
    if (failed) Text("It could not be played here. Open it in the browser instead.", color = Color.White)
    else Box((if (sound) Modifier.fillMaxWidth().height(160.dp).background(Color.Black) else Modifier.fillMaxSize()).onSizeChanged { view = it }.clipToBounds()) {
        AndroidView(
            factory = {
                val player = PlayerView(it, address, playing, { ready = true; controls = true }) { failed = true }
                player.addOnLayoutChangeListener { _, l, t, r, b, _, _, _, _ -> fitted = (r - l).toFloat() to (b - t).toFloat() }
                android.widget.FrameLayout(it).apply {
                    addView(player, android.widget.FrameLayout.LayoutParams(-1, -1, android.view.Gravity.CENTER))
                }
            },
            modifier = Modifier.matchParentSize(),
            update = { it.getChildAt(0).apply { scaleX = at.value.scale; scaleY = at.value.scale; translationX = at.value.x; translationY = at.value.y } },
            onRelease = { (it.getChildAt(0) as PlayerView).release() },
        )
        Box(Modifier.matchParentSize().zooming(at, view, fitted) { beside ->
            if (beside) close() else if (ready) controls = !controls
        })

        if (controls) playing.view?.let { player ->
            Transport(player, Modifier.align(Alignment.BottomCenter)) { controls = false }
        }
    }
}

private val Rewind by lazy { strokeIcon("Rewind", "M11 6L3 12l8 6z M21 6l-8 6 8 6z") }
private val Forward by lazy { strokeIcon("Forward", "M3 6l8 6-8 6z M13 6l8 6-8 6z") }

@Composable
private fun Transport(player: PlayerView, modifier: Modifier, hide: () -> Unit) {
    val p = LocalPalette.current
    var position by remember { mutableStateOf(player.currentPosition) }
    var running by remember { mutableStateOf(player.isPlaying) }
    var touched by remember { mutableStateOf(0) }
    var seeking by remember { mutableStateOf(false) }
    val duration = player.duration.coerceAtLeast(1)
    LaunchedEffect(player) {
        while (true) {
            running = player.isPlaying
            if (!seeking) position = player.currentPosition
            kotlinx.coroutines.delay(200)
        }
    }
    LaunchedEffect(touched, running, seeking) {
        if (running && !seeking) { kotlinx.coroutines.delay(3000); hide() }
    }
    fun seek(ms: Int) {
        position = ms.coerceIn(0, duration)
        player.seekTo(position)
        touched++
    }
    fun time(ms: Int) = "%d:%02d".format(ms / 60000, ms / 1000 % 60)
    Column(modifier.background(p.surface, p.corner(10.dp)).padding(horizontal = 8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(time(position), style = p.type.meta.copy(color = p.surfaceInk))
            androidx.compose.material3.Slider(
                value = position.toFloat(), valueRange = 0f..duration.toFloat(),
                onValueChange = { seeking = true; position = it.toInt() },
                onValueChangeFinished = { seeking = false; seek(position) },
                colors = androidx.compose.material3.SliderDefaults.colors(thumbColor = p.surfaceInk, activeTrackColor = p.surfaceInk, inactiveTrackColor = p.rule),
                modifier = Modifier.weight(1f).semantics { contentDescription = "Seek" },
            )
            Text(time(duration), style = p.type.meta.copy(color = p.surfaceInk))
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
            PreviewButton("Rewind 5 seconds", Rewind) { seek(position - 5000) }
            PreviewButton(if (running) "Pause" else "Play", if (running) PauseIcon else PlayIcon) {
                if (player.isPlaying) player.pause() else player.start()
                running = player.isPlaying
                touched++
            }
            PreviewButton("Forward 15 seconds", Forward) { seek(position + 15000) }
        }
    }
}
