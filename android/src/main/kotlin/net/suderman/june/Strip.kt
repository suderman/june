package net.suderman.june

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitHorizontalTouchSlopOrCancellation
import androidx.compose.foundation.gestures.horizontalDrag
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.input.pointer.AwaitPointerEventScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.animation.core.animateFloat
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.ui.platform.LocalContext
import android.text.format.DateUtils
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.zIndex
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.toRect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.withSaveLayer
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.Alignment
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/**
 * June's art: the base set in the app's assets (built by Nix from templates/avatar), and the daemon's set when it has
 * one (Jon's real art, served on the listener's port under the path the hello gives this device). Pictures decode on
 * demand; the daemon's are kept on disk and revalidated with their ETag, so the strip draws offline from what it saw.
 */
class Avatar internal constructor(private val context: Context, private val ticket: ReadCache.Stamp?) {
    val manifest: JSONObject = JSONObject(context.assets.open("avatar/manifest.json").bufferedReader().use { it.readText() })
    private val cache = LruCache<String, ImageBitmap>(12)
    private val poses = object : LruCache<String, PoseBitmap>(3 * POSE_BITMAP_BYTES) {
        override fun sizeOf(key: String, value: PoseBitmap) = value.image.asAndroidBitmap().allocationByteCount
    }
    private val poseRequests = mutableMapOf<String, PoseRequest>()
    private val client = okhttp3.OkHttpClient()
    private val disk = ticket?.let { java.io.File(context.cacheDir, "read-cache/${it.session.key}/avatar") }
    @Volatile private var remote: String? = null

    /** The daemon's manifest, at the hello's `path` on the paired host; null without a set (404) or out of reach with none kept. */
    suspend fun daemonManifest(path: String?): JSONObject? = withContext(Dispatchers.IO) {
        remote = path?.let { attachmentUrl(ticket?.session?.pairing, it, "") }
        fetch("manifest.json")?.let { runCatching { JSONObject(String(it)) }.getOrNull() }
    }

    /** A file of the daemon's set: fresh, unchanged from the copy kept (304), or the kept copy when the daemon is out of reach. */
    private fun fetch(file: String): ByteArray? {
        if (!Regex("^[\\w./-]+$").matches(file) || file.split('/').any { it == ".." || it == "." || it.isEmpty() }) return null
        val folder = disk ?: return null
        val stamp = ticket ?: return null
        val kept = java.io.File(folder, file)
        val tag = java.io.File(folder, "$file.etag")
        if (!ReadCache.valid(stamp)) return null
        val base = remote ?: return kept.takeIf { it.exists() }?.readBytes()
        val request = okhttp3.Request.Builder().url(base + file).apply { if (kept.exists() && tag.exists()) header("If-None-Match", tag.readText()) }.build()
        return runCatching {
            client.newCall(request).execute().use { response ->
                when {
                    response.code == 304 -> kept.readBytes()
                    response.isSuccessful -> response.body.bytes().also { bytes ->
                        ReadCache.withPictureStamp(stamp) {
                            kept.parentFile?.mkdirs()
                            kept.writeBytes(bytes)
                            response.header("ETag")?.let { tag.writeText(it) } ?: tag.delete()
                        }
                    }
                    response.code == 404 -> null.also { ReadCache.withPictureStamp(stamp) { kept.delete(); tag.delete() } }
                    else -> kept.takeIf { it.exists() }?.readBytes()
                }
            }
        }.getOrElse { runCatching { kept.readBytes() }.getOrNull() }?.takeIf { ReadCache.valid(stamp) }
    }

    /** A picture by its url as the decisions name it: `daemon:` and a path in the daemon's set, else a path in the assets. */
    suspend fun image(url: String): ImageBitmap? = cache.get(url) ?: withContext(Dispatchers.IO) {
        runCatching {
            // Other art keeps its existing half-size decode.
            val half = BitmapFactory.Options().apply { inSampleSize = 2 }
            if (url.startsWith(DAEMON)) fetch(url.removePrefix(DAEMON))?.let { BitmapFactory.decodeByteArray(it, 0, it.size, half) }
            else context.assets.open("avatar/$url").use { BitmapFactory.decodeStream(it, null, half) }
        }.getOrNull()?.asImageBitmap()
    }?.also { cache.put(url, it) }

    /** June's moving drawings in the daemon's set (cels/cels.json), or null without any. */
    suspend fun cels(): JSONObject? = withContext(Dispatchers.IO) { fetch("cels/cels.json")?.let { runCatching { JSONObject(String(it)) }.getOrNull() } }

    /** The clips of her wordless sounds that CELS lists, by the sound. Each is named for what is in it, so the copy kept is good at once. */
    internal suspend fun voices(cels: JSONObject): Map<String, List<java.io.File>> = withContext(Dispatchers.IO) {
        val all = cels.optJSONObject("voice") ?: return@withContext emptyMap()
        all.keys().asSequence().associateWith { name ->
            val files = all.getJSONArray(name)
            List(files.length()) { "cels/voice/${files.getString(it)}" }.mapNotNull { file -> disk?.let { java.io.File(it, file) }?.takeIf { it.exists() && ticket != null && ReadCache.valid(ticket) || fetch(file) != null && it.exists() } }
        }
    }

    /** The living comic's chime for news that waits, beside those, or null without one. */
    internal suspend fun chime(): ByteArray? = withContext(Dispatchers.IO) { fetch("cels/chime.wav") }

    /** A small picture of the daemon's at its own size: a cel laid over a pose has to be as sharp as it is. */
    internal suspend fun whole(url: String): ImageBitmap? = withContext(Dispatchers.IO) {
        runCatching { fetch(url.removePrefix(DAEMON))?.let { BitmapFactory.decodeByteArray(it, 0, it.size) } }.getOrNull()?.asImageBitmap()
    }

    /** A sheet of June moving between two poses. Each is named for what is in it, so the copy kept is good at once. */
    internal suspend fun sheet(url: String): ImageBitmap? = withContext(Dispatchers.IO) {
        val file = url.removePrefix(DAEMON)
        val at = disk?.let { java.io.File(it, file) }?.takeIf { it.exists() && ticket != null && ReadCache.valid(ticket) }
        // In the graphics card's own memory, so the first drawing of it is not late.
        runCatching { (at?.readBytes() ?: fetch(file))?.let { BitmapFactory.decodeByteArray(it, 0, it.size, BitmapFactory.Options().apply { inPreferredConfig = Bitmap.Config.HARDWARE }) } }.getOrNull()?.asImageBitmap()
    }

    /** As WHOLE, but the copy kept is good at once, without asking the daemon: for the clankers a page draws as it opens. */
    internal suspend fun kept(file: String): ImageBitmap? = withContext(Dispatchers.IO) {
        val at = disk?.let { java.io.File(it, file) }?.takeIf { it.exists() && ticket != null && ReadCache.valid(ticket) } ?: return@withContext null
        runCatching { at.readBytes().let { BitmapFactory.decodeByteArray(it, 0, it.size) } }.getOrNull()?.asImageBitmap()
    }

    /** A panel pose may need the full source when its half-size decode would be enlarged about 2× or more. */
    internal suspend fun pose(url: String, destination: IntSize): ImageBitmap? {
        poses.get(url)?.forSize(destination)?.let { return it }
        val request = synchronized(poseRequests) {
            poseRequests.getOrPut(url, ::PoseRequest).also { it.users++ }
        }
        try {
            // Panels asking for the same URL share the completed bitmap. Other URLs can download independently.
            return request.lock.withLock {
                poses.get(url)?.forSize(destination) ?: withContext(Dispatchers.IO) {
                    suspend fun decodeAndCache(decode: (BitmapFactory.Options) -> Bitmap?): ImageBitmap? =
                        poseDecode.withLock {
                            ensureActive()
                            runCatching { decodePose(destination, decode) }.getOrNull()
                                ?.also { poses.put(url, it) }?.image
                        }

                    if (url.startsWith(DAEMON)) {
                        // Hold a slot through decode so at most two compressed responses can wait for the decoder.
                        poseDownloads.withPermit {
                            ensureActive()
                            val bytes = runCatching { fetch(url.removePrefix(DAEMON)) }.getOrNull() ?: return@withPermit null
                            decodeAndCache { BitmapFactory.decodeByteArray(bytes, 0, bytes.size, it) }
                        }
                    } else {
                        decodeAndCache { options ->
                            context.assets.open("avatar/$url").use { BitmapFactory.decodeStream(it, null, options) }
                        }
                    }
                }
            }
        } finally {
            synchronized(poseRequests) {
                if (--request.users == 0) poseRequests.remove(url)
            }
        }
    }

    private class PoseRequest {
        val lock = Mutex()
        var users = 0
    }

    private class PoseBitmap(val image: ImageBitmap, val enlargeAt: IntSize?) {
        // A full-size decode also serves smaller panels. Keep one bitmap per pose URL.
        fun forSize(destination: IntSize) = image.takeUnless { enlargeAt?.let { destination.enlarges(it) } == true }
    }

    private fun decodePose(destination: IntSize, decode: (BitmapFactory.Options) -> Bitmap?): PoseBitmap? {
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        decode(options)
        val source = IntSize(options.outWidth, options.outHeight)
        if (source.width <= 0 || source.height <= 0) return null
        val bytesPerPixel = if (options.outConfig == Bitmap.Config.RGBA_F16) 8 else 4
        fun fits(sample: Int): Boolean {
            val width = (source.width.toLong() + sample - 1) / sample
            val height = (source.height.toLong() + sample - 1) / sample
            return width * height <= POSE_BITMAP_BYTES / bytesPerPixel
        }

        val fullFits = fits(1)
        var sample = if (fullFits && destination.enlarges(source)) 1 else 2
        while (!fits(sample)) sample *= 2
        options.inJustDecodeBounds = false
        options.inSampleSize = sample
        val bitmap = decode(options) ?: return null
        if (bitmap.allocationByteCount > POSE_BITMAP_BYTES) {
            bitmap.recycle()
            return null
        }
        return PoseBitmap(bitmap.asImageBitmap(), source.takeIf { sample > 1 && fullFits })
    }

    internal fun attachments(stamp: ReadCache.Stamp, base: String?, kept: Boolean, media: String? = null) =
        Attachments(context, client, stamp, base, kept, media)

    companion object {
        /** The prefix the decisions give the daemon's pictures (june.mjs setArt). */
        const val DAEMON = "daemon:"
        // Fits a full 1024×2048 ARGB pose. Budget three such bitmaps in the LRU and one decode in flight.
        private const val POSE_BITMAP_BYTES = 8 * 1024 * 1024
        private val poseDecode = Mutex()
        private val poseDownloads = Semaphore(2)

        private fun IntSize.enlarges(source: IntSize) = width >= source.width || height >= source.height
    }
}

private fun attachmentUrl(pairing: Pairing?, base: String, path: String): String? {
    val origin = pairing?.url?.let { Regex("^(wss?)://([^/]+)").find(it) } ?: return null
    return (if (origin.groupValues[1] == "wss") "https://" else "http://") + origin.groupValues[2] + base + path
}

internal class Attachments(
    private val context: Context, private val client: okhttp3.OkHttpClient,
    internal val ticket: ReadCache.Stamp, private val base: String?, private val kept: Boolean,
    // The hello's `media`: a path "media/HOST/PATH" (PATH encoded as one segment) is a task's file there (Media.kt).
    private val media: String? = null,
    // The hello's `evidence`: a path "evidence/LINE/PATH" is Recall evidence June cited, as JSON (Evidence.kt).
    private val evidence: String? = null,
) {
    val linked: Boolean get() = base != null

    fun url(path: String): String? = (if (path.startsWith("media/")) media else if (path.startsWith("evidence/")) evidence else base)?.takeIf { ReadCache.valid(ticket) }
        ?.let { attachmentUrl(ticket.session.pairing, it, path.removePrefix("media/").removePrefix("evidence/")) }

    suspend fun image(path: String): ImageBitmap? = withContext(Dispatchers.IO) {
        // A task's media is never kept on the phone.
        if (path.startsWith("media/")) return@withContext bytes(path)?.let { sampled(it, 2048) }
        if (!Regex("^\\d+/(file/)?\\d$").matches(path)) return@withContext null
        val bytes = (if (kept) ReadCache.picture(context, ticket, path) else null) ?: bytes(path) ?: return@withContext null
        val image = runCatching { BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap() }.getOrNull()
        if (image != null && kept && !ReadCache.keepPicture(context, ticket, path, bytes)) return@withContext null
        image.takeIf { ReadCache.valid(ticket) }
    }

    suspend fun bytes(path: String): ByteArray? = withContext(Dispatchers.IO) {
        if (!Regex("^(\\d+/(\\d|file/\\d(/pages|/page/\\d{1,5}|/highlight|/html)?)|media/[\\w.-]+/[^/]+(/pages|/page/\\d{1,5})?|evidence/\\d{1,9}/[^/]+)$").matches(path)) return@withContext null
        val address = url(path) ?: return@withContext null
        runCatching {
            client.newCall(okhttp3.Request.Builder().url(address).build()).execute().use { if (it.isSuccessful) it.body.bytes() else null }
        }.getOrNull()?.takeIf { ReadCache.valid(ticket) }
    }
}

/**
 * The conversation as a comic strip, drawn from the decisions the phone shares with the desktop (Decisions.kt): the
 * view's items become composed panels, each panel's elements are measured here with the desktop client's faces and padding,
 * and the layout engine places them. See "What the phone shares with the desktop" in docs/interfaces.org.
 */
@Composable
fun Strip(link: Link, decisions: Decisions, avatar: Avatar, palette: Style.Palette = Style.palette(console = false, dark = false), modifier: Modifier = Modifier) {
    val stamp = link.pictureStamp
    val base = link.attachedPath
    val attachments = remember(avatar, stamp, base, link.keepPictures) {
        stamp?.let { avatar.attachments(it, base, link.keepPictures) }
    }
    val art = rememberArt(link, decisions, avatar)
    val ready = art > 0
    val panels by produceState(JSONArray(), art, link.shownItems, link.shownState) {
        // On a failure the panels already drawn stay.
        if (ready) decisions.callOrNull("panels", JSONArray(link.shownItems.map { it.raw }), link.shownState.raw, false)?.let { value = JSONArray(it) }
    }
    // The clock, for panels lit by the hour now (a reply still streaming), ticking each minute; the daemon's sky.
    val now by produceState(System.currentTimeMillis()) { while (true) { kotlinx.coroutines.delay(60_000); value = System.currentTimeMillis() } }
    val sky = link.state.raw.optJSONObject("sky")
    BoxWithConstraints(modifier) {
        val width = maxWidth
        val metrics by produceState<JSONObject?>(null, width) { decisions.callOrNull("compose.metrics", width.value.toDouble())?.let { value = JSONObject(it) } }
        val m = metrics ?: return@BoxWithConstraints
        // One snapshot for the list: `panels` is state, and read inside the list's lambdas it could be newer than the
        // count, which crashed the app (and June's hands with it) when the view changed under the lock screen.
        val shown = panels
        val count = shown.length()
        // Built from the bottom, newest first, as the desktop client's list is: the newest panel stays in view as it settles
        // its height, with no scrolling after it.
        // A picture or file the user sent, previewed over the strip while open.
        var viewing by remember { mutableStateOf<Pair<List<Previewing>, Int>?>(null) }
        val openMedia = LocalOpenMedia.current
        androidx.compose.runtime.CompositionLocalProvider(
            LocalPictures provides Pictures(attachments) { set, at ->
                val item = set.getOrNull(at)
                if (openMedia != null && item != null && item.note == null && item.kind != "artifact") openMedia(set, at)
                else viewing = set to at
            },
            LocalArtifactPreview provides { viewing = listOf(it) to 0 },
        ) {
            val list = followNewest(if (count > 0) shown.getJSONObject(count - 1).getString("id") else null)
            val marked = landOn(link, shown, decisions, list)
            var revealed by remember { mutableStateOf<String?>(null) }
            LaunchedEffect(list.isScrollInProgress) { if (list.isScrollInProgress) revealed = null }
            // Observe taps after the children handle them, including taps outside the balloon.
            val dismiss = Modifier.pointerInput(Unit) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                    val previous = revealed
                    do {
                        val event = awaitPointerEvent(PointerEventPass.Final)
                    } while (event.changes.any { it.pressed })
                    if (revealed == previous) revealed = null
                }
            }
            LazyColumn(Modifier.fillMaxSize().then(dismiss), state = list, reverseLayout = true, verticalArrangement = Arrangement.spacedBy(14.dp)) {
                items(count, key = { shown.getJSONObject(count - 1 - it).getString("id") }) { i ->
                    val panel = shown.getJSONObject(count - 1 - i)
                    Column(if (panel.getString("id") == marked) Modifier.border(4.dp, palette.accent) else Modifier) {
                        PanelView(panel, newest = i == 0, width.value, m, decisions, avatar, art, now, sky, link, palette, revealed) { revealed = it }
                    }
                }
            }
            ToNewest(list, palette, Modifier.align(Alignment.BottomEnd))
        }
        viewing?.let { (set, at) -> Preview(set, at, attachments) { viewing = null } }
    }
}

/**
 * The pictures the user's messages brought: where they are served (the hello's `attached`), and how to open one of a
 * message's set of things to step through.
 */
internal class Pictures(val attachments: Attachments?, val open: (List<Previewing>, Int) -> Unit)

/**
 * What a preview shows: `kind` as Strip.previewKind names it ("picture", "pdf", "video", "audio", "html", "text", "file"), at
 * `path` under the hello's `attached`; or a task's media (board.mjs mediaRefs), at a "media/" path.
 */
data class Previewing(
    val kind: String, val path: String, val name: String, val text: String? = null, val lines: JSONArray? = null,
    // The user's own message (a long note's Show all), drawn as their note in the strip with this palette's colours.
    val note: Style.Palette? = null,
    // Terminal pixels stay in memory. Their key is only for stepping and floating on this device.
    val inlineImage: ImageBitmap? = null,
    val originalPath: String? = null,
    /** Where the original is, once found in the session (TaskMedia.sessionOriginals); the small copy shows until then. */
    val finding: kotlinx.coroutines.Deferred<String?>? = null,
) {
    internal suspend fun picture(attachments: Attachments?): ImageBitmap? =
        if (inlineImage == null) attachments?.image(path)
        else (originalPath ?: runCatching { finding?.await() }.getOrNull())?.let { attachments?.image(it) } ?: inlineImage
}

/** Everything a note's message brought, every picture (not only the three drawn) then every file, as the preview steps through them. */
private fun brought(item: JSONObject, el: JSONObject): List<Previewing> {
    val id = item.optString("id")
    val count = el.optInt("pictures")
    val files = el.optJSONArray("files") ?: org.json.JSONArray()
    return (0 until count).map { Previewing("picture", "$id/$it", if (count > 1) "picture ${it + 1} of $count" else "picture") } +
        (0 until files.length()).map { files.getJSONObject(it).let { f -> Previewing(f.optString("preview", "file"), "$id/file/${f.optInt("n")}", f.optString("name")) } }
}

internal val LocalPictures = androidx.compose.runtime.staticCompositionLocalOf<Pictures?> { null }
internal val LocalArtifactPreview = androidx.compose.runtime.staticCompositionLocalOf<(Previewing) -> Unit> { {} }

/** What to do once another app is opening over June: the assistant sheet hides, so the app is not behind it. */
val LocalLeave = androidx.compose.runtime.staticCompositionLocalOf<() -> Unit> { {} }

/**
 * INSET keeps what it shows clear of the system bars when it has a window of its own (Media.kt MediaOverlay).
 *
 * A picture or file the user's message brought, over the strip on a dark ground: a picture fitted to the screen, a PDF a
 * page at a time as the daemon renders them (‹ ›), an HTML file's page or its source (WebPage.kt), a text file's words,
 * or only the name of any other file. "open in browser" hands its address to the phone's browser; ✕ or a tap on the ground closes it. The desktop client's Preview.qml
 * does the same on the desktop.
 */
@Composable
internal fun Preview(set: List<Previewing>, start: Int, attachments: Attachments?, close: () -> Unit) = Preview(remember(set, start) { MediaWindow(set, start) }, attachments, close = close)

/** WINDOW over the screen; POP gives it a window of its own. */
@Composable
internal fun Preview(window: MediaWindow, attachments: Attachments?, inset: Modifier = Modifier, decisions: Decisions? = null, pop: ((MediaWindow) -> Unit)? = null, close: () -> Unit) {
    val set = window.set
    val context = androidx.compose.ui.platform.LocalContext.current
    val leave = LocalLeave.current
    val at = window.at
    // An HTML file shown as its source is a text file like any other.
    val show = rememberPageShow(set[at], attachments, set, at, asSource = window.asSource)
    val sourced = set[at].kind == "html"
    val shown = remember(set, at, show.source) { if (sourced && show.source) set[at].copy(kind = "text") else set[at] }
    androidx.compose.runtime.SideEffect { window.asSource = show.asSource }
    val stepping = set.size > 1
    val page = window.page
    val playing = window.playing
    // What is read waits for June's address, as when a window of its own brings a file home, and stays through a dropped connection.
    val address = attachments?.url(shown.path)
    // A PDF's page count: -1 while asking, 0 when it cannot be read.
    val pages by androidx.compose.runtime.key(shown) {
        produceState(if (shown.kind == "pdf") -1 else 0, address) {
            if (shown.kind == "pdf" && address != null && value < 1) value = attachments.bytes("${shown.path}/pages")?.let { runCatching { JSONObject(String(it)).optInt("pages") }.getOrNull() } ?: 0
        }
    }
    // The picture shown, a picture file or a PDF's current page: a list while loading, then one bitmap, or none when it
    // cannot be had.
    val got by androidx.compose.runtime.key(shown, page) {
        produceState<List<ImageBitmap>?>(null, pages, address) {
            if (!value.isNullOrEmpty()) return@produceState
            value = when {
                shown.kind == "picture" && (address != null || shown.path.isEmpty() || shown.inlineImage != null) -> listOfNotNull(shown.inlineImage ?: shown.picture(attachments))
                shown.kind == "pdf" && pages > 0 && address != null ->
                    listOfNotNull(attachments.bytes("${shown.path}/page/$page")?.let { runCatching { BitmapFactory.decodeByteArray(it, 0, it.size)?.asImageBitmap() }.getOrNull() })
                else -> value
            }
        }
    }
    val picture = got?.firstOrNull()
    // Code's highlighted lines from the daemon (src/highlight.ts), drawn on the tool card's dark ground; null for words.
    val lit by androidx.compose.runtime.key(shown) {
        produceState<JSONArray?>(shown.lines.takeIf { shown.kind == "artifact" }, address) {
            if (shown.kind == "text" && address != null) value = attachments.bytes("${shown.path}/highlight")?.let { runCatching { JSONObject(String(it)).optJSONArray("lines") }.getOrNull() } ?: value
        }
    }
    val words by androidx.compose.runtime.key(shown) {
        produceState<String?>(shown.text.takeIf { shown.kind == "artifact" }, address) {
            if (shown.kind == "text" && address != null) value = attachments.bytes(shown.path)?.let { val t = String(it, Charsets.UTF_8); if (t.length > 200_000) t.take(200_000) + "\n…" else t } ?: value ?: ""
        }
    }
    // A swipe, or ‹ › at the sides: a PDF's pages first, then on to the next thing the message brought, wrapping round.
    val step = { by: Int ->
        if (shown.kind == "pdf" && page + by in 1..pages) window.page += by
        else window.step(by)
    }
    val ground = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
    Box(
        Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.92f)).clickable(ground, null, onClick = close)
.gallerySwipe(set, shown.kind == "html", step).clipToBounds().then(inset),
    ) {
        Box(Modifier.fillMaxSize().padding(top = 64.dp, bottom = 48.dp, start = 12.dp, end = 12.dp), contentAlignment = androidx.compose.ui.Alignment.Center) {
            val inner = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
            val still = Modifier.clickable(inner, null) {}
            when {
                // The user's message as their note: its fill, line, ink and type, as tall as its words or the screen.
                shown.note != null -> {
                    val note = shown.note
                    Row(
                        still.fillMaxWidth().background(note.noteFill, RoundedCornerShape(14.dp)).border(2.dp, note.noteLine, RoundedCornerShape(14.dp))
                            .padding(14.dp).verticalScroll(androidx.compose.foundation.rememberScrollState()),
                    ) {
                        Text("›", style = noteMarker.copy(color = note.noteLine))
                        Spacer(Modifier.width(8.dp))
                        androidx.compose.foundation.text.selection.SelectionContainer { Text(words.orEmpty(), style = noteBody.copy(color = note.noteInk)) }
                    }
                }
                picture != null -> androidx.compose.runtime.key(shown, page) { ZoomPicture(picture, shown.name, close) }
                shown.kind in setOf("text", "artifact") && lit != null -> Box(still.fillMaxSize().background(Style.cardFill, RoundedCornerShape(6.dp)).padding(14.dp).verticalScroll(androidx.compose.foundation.rememberScrollState()).horizontalScroll(androidx.compose.foundation.rememberScrollState())) {
                    androidx.compose.foundation.text.selection.SelectionContainer { Text(codeText(lit!!), style = noteBody.copy(fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace, fontSize = 12.sp, color = Style.cardInk), softWrap = false) }
                }
                (shown.kind == "text" && !words.isNullOrEmpty() || shown.kind == "artifact") -> Box(still.fillMaxSize().background(Color(0xFFFBF8F1), RoundedCornerShape(6.dp)).padding(14.dp).verticalScroll(androidx.compose.foundation.rememberScrollState())) {
                    androidx.compose.foundation.text.selection.SelectionContainer { Text(words.orEmpty(), style = noteBody.copy(fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace, fontSize = 13.sp, color = Style.ink)) }
                }
                shown.kind == "video" || shown.kind == "audio" -> attachments?.url(shown.path)?.let { address ->
                    Player(address, shown.kind == "audio", playing, close)
                }
                shown.kind == "html" -> Box(still.fillMaxSize(), contentAlignment = androidx.compose.ui.Alignment.Center) {
                    WebPage(shown.path, attachments, { Text(it, style = noteBody.copy(color = Color.White)) }) { show.pageless = true }
                }
                shown.kind == "evidence" && attachments != null && decisions != null -> EvidenceSheetBody(shown.path, attachments, decisions, full = false)
                else -> Text(
                    when {
                        shown.path.startsWith("media/") && (got != null || shown.kind == "pdf" && pages == 0) -> "It could not be loaded. The file may be gone, or its host asleep."
                        shown.kind == "file" -> "No preview for this kind of file."
                        shown.kind == "pdf" && pages == 0 -> "Its pages could not be read here. Open it in the browser instead."
                        shown.kind == "text" && words == "" -> "It could not be loaded. June's inbox may have dropped it."
                        (shown.kind == "picture" || shown.kind == "pdf" && pages > 0) && got != null -> "It could not be loaded. June's inbox may have dropped it."
                        shown.kind == "text" -> loadingWords(address)
                        else -> "loading…"
                    },
                    color = Color.White, style = noteBody.copy(color = Color.White),
                )
            }
        }
        // On a narrow phone the last of them go under the first.
        @OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
        androidx.compose.foundation.layout.FlowRow(Modifier.align(androidx.compose.ui.Alignment.TopEnd).padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp, androidx.compose.ui.Alignment.End), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (shown.kind == "pdf" && pages > 1) {
                PreviewButton("Previous page", ToolPrevious, enabled = page > 1) { window.page-- }
                PreviewButton("Next page", ToolNext, enabled = page < pages) { window.page++ }
            }
            if (sourced) PreviewButton(show.label, if (show.source) SheetIcon else SourceIcon, onClick = show::flip)
            if (pop != null && shown.inlineImage == null && shown.kind != "artifact" && shown.path.isNotEmpty()) PreviewButton("Move to its own window", WindowIcon) {
                pop(window.moved())
                close()
            }
            if (shown.kind == "artifact") CopyArtifact(shown.text.orEmpty())
            else if (shown.inlineImage == null && shown.kind != "evidence") PreviewButton("Open in browser", GlobeIcon) {
                val opened = address != null && runCatching {
                    context.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(address)).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
                }.isSuccess
                if (opened) { close(); leave() } else android.widget.Toast.makeText(context, "No browser on this phone opens it", android.widget.Toast.LENGTH_LONG).show()
            }
            PreviewButton("Close preview", CloseIcon, onClick = close)
        }
        if (stepping) {
            Box(Modifier.align(androidx.compose.ui.Alignment.CenterStart).padding(start = 6.dp)) { PreviewButton("Previous item", ToolPrevious) { step(-1) } }
            Box(Modifier.align(androidx.compose.ui.Alignment.CenterEnd).padding(end = 6.dp)) { PreviewButton("Next item", ToolNext) { step(1) } }
        }
        Text(
            (if (stepping && shown.kind != "picture") "${at + 1} of ${set.size}  ·  " else "") + shown.name + if (shown.kind == "pdf" && pages > 0) "  ·  page $page of $pages" else if (show.pageless) "  ·  page unavailable, source shown" else if (show.asSource) "  ·  source" else "",
            style = noteBody.copy(color = Color.White, fontSize = 14.sp), maxLines = 1, overflow = TextOverflow.MiddleEllipsis,
            modifier = Modifier.align(androidx.compose.ui.Alignment.BottomCenter).padding(bottom = 16.dp, start = 24.dp, end = 24.dp),
        )
    }
}

private fun artifactWords(artifact: JSONObject): AnnotatedString = artifact.optJSONArray("lines")?.let { codeText(it) } ?: AnnotatedString(artifact.optString("text"))

@Composable
private fun CopyArtifact(text: String, icon: Boolean = false) {
    val context = androidx.compose.ui.platform.LocalContext.current
    var copied by remember(text) { mutableStateOf(0) }
    LaunchedEffect(copied) { if (copied > 0) { kotlinx.coroutines.delay(1600); copied = 0 } }
    val copy = {
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
        clipboard.setPrimaryClip(android.content.ClipData.newPlainText("June artifact", text))
        copied++
    }
    if (icon) androidx.compose.material3.IconButton(onClick = { copy() }, modifier = Modifier.size(48.dp).semantics {
        contentDescription = "Copy full text"
        stateDescription = if (copied > 0) "Copied" else ""
    }) { ArtifactIcon(if (copied > 0) "check" else "copy", if (copied > 0) Color(0xFFC3E88D) else Style.cardInk) }
    else Box(Modifier.size(48.dp).background(LocalPalette.current.surface, RoundedCornerShape(10.dp))) {
        androidx.compose.material3.IconButton(onClick = { copy() }, modifier = Modifier.semantics {
            contentDescription = if (copied > 0) "Copied" else "Copy full text"
        }) { ArtifactIcon(if (copied > 0) "check" else "copy", LocalPalette.current.surfaceInk) }
    }
}

private val artifactFill = Color(0xFF252836)
private val artifactAccent = Color(0xFFCFB9F0)
private val artifactRule = Color(0xFF685C7B)
private val artifactBody = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 14.sp, color = Style.cardInk)

@Composable
private fun ArtifactIcon(name: String, ink: Color = Style.cardInk) {
    val outline = remember(name) { path(when (name) {
        "preview" -> "M 2 12 Q 12 -1 22 12 Q 12 25 2 12 Z M 15.5 12 A 3.5 3.5 0 1 1 8.5 12 A 3.5 3.5 0 1 1 15.5 12 Z"
        "copy" -> "M 8 8 H 20 V 21 H 8 Z M 16 8 V 3 H 4 V 16 H 8"
        "check" -> "M 4 12 L 9 17 L 20 6"
        "envelope" -> "M 3 5 H 21 V 19 H 3 Z M 3 6 L 12 13 L 21 6"
        else -> "M 9 6 L 15 12 L 9 18"
    }) }
    Canvas(Modifier.size(24.dp)) {
        scale(density, density, pivot = Offset.Zero) {
            drawPath(outline, ink, style = Stroke(1.7f, cap = androidx.compose.ui.graphics.StrokeCap.Round, join = androidx.compose.ui.graphics.StrokeJoin.Round))
        }
    }
}

/** The same bounded card in comic and console looks; the modal reuses the attachment preview. */
@Composable
internal fun ArtifactBalloon(artifact: JSONObject, modifier: Modifier = Modifier, edge: Color? = null) {
    val source = artifact.optString("text")
    val language = artifact.optString("language", "text")
    val excerpt = artifact.getJSONObject("excerpt")
    val open = LocalArtifactPreview.current
    val preview = { open(Previewing("artifact", "", if (language == "text") "Copy text" else language, source, artifact.optJSONArray("lines"))) }
    var overflow by remember(source) { mutableStateOf(false) }
    val hiddenLines = source.count { it == '\n' } - excerpt.optString("text").count { it == '\n' }
    Box(modifier.background(artifactFill, RoundedCornerShape(15.dp)).border(if (edge != null) 2.5.dp else 1.dp, edge ?: Color(0xFFB9A4D8), RoundedCornerShape(15.dp)).padding(3.dp)) {
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).border(1.5.dp, Color(0xFFE8DFD5), RoundedCornerShape(12.dp))) {
            Row(Modifier.fillMaxWidth().height(52.dp).padding(start = 12.dp, end = 2.dp), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                if (language == "text") {
                    ArtifactIcon("envelope", artifactAccent)
                    Spacer(Modifier.width(8.dp))
                }
                Box(Modifier.weight(1f)) {
                    Text(if (language == "text") "Copy text" else language, color = if (language == "text") Style.cardInk else Color(0xFFE3CEF9),
                        style = noteBody.copy(fontSize = 14.sp, fontWeight = FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis,
                        modifier = if (language == "text") Modifier else Modifier.background(Color(0xFF49405C), RoundedCornerShape(14.dp)).padding(horizontal = 10.dp, vertical = 4.dp))
                }
                androidx.compose.material3.IconButton(onClick = preview, modifier = Modifier.size(48.dp).semantics { contentDescription = "Preview full text" }) { ArtifactIcon("preview") }
                Box(Modifier.width(1.dp).height(20.dp).background(artifactRule))
                CopyArtifact(source, icon = true)
            }
            Box(Modifier.fillMaxWidth().height(1.dp).background(artifactRule))
            Text(artifactWords(excerpt), style = artifactBody,
                onTextLayout = { overflow = it.hasVisualOverflow }, modifier = Modifier.fillMaxWidth().clickable(onClickLabel = "Preview full text", onClick = preview).padding(12.dp).heightIn(max = 144.dp).clipToBounds())
            if (excerpt.optBoolean("truncated") || overflow) {
                Row(Modifier.fillMaxWidth().height(48.dp).background(Color(0xFF383346)).clickable(onClickLabel = "Preview full text", onClick = preview), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                    Box(Modifier.fillMaxSize()) {
                        Box(Modifier.fillMaxWidth().height(1.dp).background(artifactRule))
                        Row(Modifier.align(androidx.compose.ui.Alignment.CenterStart).padding(horizontal = 12.dp), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                            ArtifactIcon("chevron", artifactAccent)
                            Spacer(Modifier.width(6.dp))
                            Text("Show more" + if (hiddenLines > 0 && !overflow) " ($hiddenLines ${if (hiddenLines == 1) "line" else "lines"})" else "", color = artifactAccent, style = noteBody.copy(fontSize = 14.sp))
                        }
                    }
                }
            }
        }
    }
}

/** Colours for code's tokens on the dark ground, as the desktop's Preview.qml paints them. */
private val CODE = mapOf(
    "comment" to 0xFF9AA3B8, "quote" to 0xFF9AA3B8, "doctag" to 0xFF9AA3B8,
    "keyword" to 0xFFC792EA, "selector-tag" to 0xFFC792EA, "operator" to 0xFF89DDFF, "punctuation" to 0xFF89DDFF,
    "string" to 0xFFC3E88D, "regexp" to 0xFFC3E88D, "addition" to 0xFFC3E88D, "char" to 0xFFC3E88D,
    "number" to 0xFFF78C6C, "literal" to 0xFFF78C6C, "symbol" to 0xFFF78C6C, "bullet" to 0xFFF78C6C,
    "title" to 0xFF82AAFF, "section" to 0xFF82AAFF, "name" to 0xFF82AAFF, "function" to 0xFF82AAFF,
    "type" to 0xFFFFCB6B, "built_in" to 0xFFFFCB6B, "class" to 0xFFFFCB6B, "params" to 0xFFFFCB6B,
    "attr" to 0xFF89DDFF, "attribute" to 0xFF89DDFF, "variable" to 0xFF89DDFF, "property" to 0xFF89DDFF, "template-variable" to 0xFF89DDFF, "tag" to 0xFF89DDFF,
    "meta" to 0xFF9AA3B8, "deletion" to 0xFFFF8F80,
).mapValues { Color(it.value) }

internal fun codeText(lines: JSONArray): AnnotatedString = buildAnnotatedString {
    for (i in 0 until lines.length()) {
        if (i > 0) append('\n')
        val tokens = lines.getJSONArray(i)
        for (j in 0 until tokens.length()) {
            val token = tokens.getJSONArray(j)
            val colour = CODE[token.optString(0)]
            if (colour == null) append(token.optString(1))
            else withStyle(SpanStyle(color = colour, fontStyle = if (token.optString(0) == "comment") androidx.compose.ui.text.font.FontStyle.Italic else null)) { append(token.optString(1)) }
        }
    }
}

internal val SourceIcon by lazy { strokeIcon("Source", "M8 6l-6 6 6 6M16 6l6 6-6 6") }
/** "Open in browser", everywhere; the arrow is for a window of June's. The desktop's is TaskTool.qml's globe. */
private val GlobeIcon by lazy { strokeIcon("Globe", "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M3 12h18M12 3c3 2.6 4.2 5.6 4.2 9s-1.2 6.4-4.2 9c-3-2.6-4.2-5.6-4.2-9s1.2-6.4 4.2-9") }
internal val SheetIcon by lazy { strokeIcon("Page", "M5 3h14v18H5z M8.5 8h7 M8.5 12h7 M8.5 16h4") }

@Composable
internal fun PreviewButton(label: String, icon: androidx.compose.ui.graphics.vector.ImageVector, enabled: Boolean = true, onClick: () -> Unit) {
    val p = LocalPalette.current
    val primary = icon == WindowIcon || icon == PlayIcon || icon == PauseIcon
    val shape = p.corner(10.dp)
    androidx.compose.material3.IconButton(onClick = onClick, enabled = enabled,
        modifier = Modifier.size(48.dp).background(if (primary) p.chipFill else p.surface, shape)
            .border(1.dp, if (primary) p.chipLine else p.rule, shape),
    ) {
        androidx.compose.material3.Icon(icon, label, Modifier.size(22.dp), tint = (if (primary) p.chipInk else p.surfaceInk).copy(alpha = if (enabled) 1f else 0.4f))
    }
}

/**
 * A swipe to the next or last of SET. Over an HTML PAGE it leaves a drag up or down alone: the page is an Android view,
 * so a swipe that took the finger once it drifted sideways would stop its scroll short and end its glide.
 */
@Composable
internal fun Modifier.gallerySwipe(set: List<Previewing>, page: Boolean, step: (Int) -> Unit): Modifier {
    val stepNow by androidx.compose.runtime.rememberUpdatedState(step)
    return pointerInput(set, page) {
        val swipe = 64.dp.toPx()
        awaitEachGesture {
            val dragged = sidewaysDrag(page)
            if (dragged <= -swipe) stepNow(1) else if (dragged >= swipe) stepNow(-1)
        }
    }
}

/** How far one finger went sideways, taken from whatever is below once it has clearly gone that way; 0 when it did not. */
internal suspend fun AwaitPointerEventScope.sidewaysDrag(page: Boolean): Float {
    val down = awaitFirstDown(requireUnconsumed = false)
    var dragged = 0f
    var upright = false
    val start = awaitHorizontalTouchSlopOrCancellation(down.id) { change, over ->
        val gone = change.position - down.position
        if (page && abs(gone.y) > abs(gone.x)) upright = true
        if (!upright) { change.consume(); dragged = over }
    } ?: return 0f
    return if (horizontalDrag(start.id) { dragged += it.positionChange().x; it.consume() }) dragged else 0f
}

/**
 * The files a note brought, as document cards below its words, a row each: a page with its corner folded, the name and
 * size. A tap opens its preview while June's inbox keeps it; an expired card is greyed and closed. `top` is where the
 * first card sits, as the note's measure left room for them.
 */
@Composable
private fun FileCards(item: JSONObject, el: JSONObject, files: org.json.JSONArray, noteW: Float, top: Float, palette: Style.Palette) {
    val pictures = LocalPictures.current
    for (i in 0 until files.length()) {
        val file = files.getJSONObject(i)
        val expired = file.optBoolean("expired")
        val name = file.optString("name")
        val path = pictures?.attachments?.let { "${item.optString("id")}/file/${file.optInt("n")}" }
        Box(
            Modifier.offset(14.dp, (top + i * 32).dp).size((noteW - 28).dp, 26.dp).rotate(if (file.optInt("n") % 2 == 0) -1f else 1f)
                .alpha(if (expired) 0.5f else 1f)
                .clickable(enabled = !expired && path != null && pictures?.attachments?.linked == true) { pictures?.open(brought(item, el), el.optInt("pictures") + i) },
        ) {
            Box(Modifier.fillMaxSize().background(palette.fileCardLine.copy(alpha = 0.13f), RoundedCornerShape(6.dp)))
            PageMark(palette.fileCardLine, Modifier.offset(8.dp, 4.dp))
            Row(Modifier.fillMaxSize().padding(start = 28.dp, end = 8.dp), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                Text(name, style = noteBody.copy(fontSize = 14.sp, color = palette.noteInk), maxLines = 1, overflow = TextOverflow.MiddleEllipsis, modifier = Modifier.weight(1f))
                Spacer(Modifier.width(8.dp))
                Text(if (expired) "expired" else file.optString("size"), style = noteBody.copy(fontSize = 12.sp, color = palette.noteLine), maxLines = 1)
            }
        }
    }
}

/**
 * What June showed: every file served at `<result id>/file/<n>`, pictures as polaroids fanned across the top and the
 * rest as document cards below, loose with no container, each opening the preview over all of them, as the desktop client does.
 */
@Composable
private fun Shown(el: JSONObject, w: Float, palette: Style.Palette) {
    val pictures = LocalPictures.current
    val files = el.optJSONArray("files") ?: JSONArray()
    val all = (0 until files.length()).map { files.getJSONObject(it) }
    val set = all.map { f -> Previewing(f.optString("preview", "file"), "${f.optString("id")}/file/${f.optInt("n")}", f.optString("name")) }
    val shots = all.indices.filter { all[it].optString("preview") == "picture" }.take(3)
    val documents = all.indices.filter { all[it].optString("preview") != "picture" }
    for ((i, at) in shots.withIndex()) {
        val path = pictures?.attachments?.let { set[at].path }
        val image by produceState<ImageBitmap?>(null, path, pictures?.attachments) { value = path?.let { pictures?.attachments?.image(it) } }
        Box(
            Modifier.offset((14 + i * 16).dp, (12 + i * 3).dp).zIndex((shots.size - i).toFloat()).size(62.dp, 74.dp).rotate(listOf(-4f, 5f, -2f)[i])
                .clickable(enabled = path != null) { pictures?.open(set, at) },
        ) {
            Box(Modifier.fillMaxSize().background(Color(0xFFFBF8F1), RoundedCornerShape(2.dp)).border(1.5.dp, Style.ink, RoundedCornerShape(2.dp)))
            Box(Modifier.offset(5.dp, 5.dp).size(52.dp).background(Color(0xFFCFD6E3)).clipToBounds()) {
                image?.let { androidx.compose.foundation.Image(it, null, Modifier.fillMaxSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop) }
            }
        }
    }
    val pictureCount = all.count { it.optString("preview") == "picture" }
    if (pictureCount > 3) Text(
        "+${pictureCount - 3}", style = noteBody.copy(fontSize = 15.sp, fontWeight = androidx.compose.ui.text.font.FontWeight.Bold, color = palette.noteInk),
        modifier = Modifier.offset((14 + 62 + 2 * 16 + 10).dp, 40.dp).clickable { pictures?.open(set, all.indices.filter { all[it].optString("preview") == "picture" }[3]) },
    )
    val top = if (shots.isNotEmpty()) 96f else 12f
    for ((row, at) in documents.withIndex()) {
        val file = all[at]
        Box(
            Modifier.offset(14.dp, (top + row * 32).dp).size((w - 28).dp, 26.dp).rotate(if (file.optInt("n") % 2 == 0) -1f else 1f)
                .clickable(enabled = pictures?.attachments?.linked == true) { pictures?.open(set, at) },
        ) {
            Box(Modifier.fillMaxSize().background(palette.fileCardLine.copy(alpha = 0.13f), RoundedCornerShape(6.dp)))
            PageMark(palette.fileCardLine, Modifier.offset(8.dp, 4.dp))
            Row(Modifier.fillMaxSize().padding(start = 28.dp, end = 8.dp), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                Text(file.optString("name"), style = noteBody.copy(fontSize = 14.sp, color = palette.noteInk), maxLines = 1, overflow = TextOverflow.MiddleEllipsis, modifier = Modifier.weight(1f))
                Spacer(Modifier.width(8.dp))
                Text(file.optString("size"), style = noteBody.copy(fontSize = 12.sp, color = palette.noteLine), maxLines = 1)
            }
        }
    }
}

/** The polaroids clipped to a note: its pictures after the words, fanned when there are several, the front one clipped on. */
@Composable
private fun Polaroids(item: JSONObject, el: JSONObject, count: Int, noteW: Float) {
    val pictures = LocalPictures.current
    for (index in 0 until count) {
        val path = pictures?.attachments?.let { "${item.optString("id")}/$index" }
        val image by produceState<ImageBitmap?>(null, path, pictures?.attachments) { value = path?.let { pictures?.attachments?.image(it) } }
        Box(
            Modifier.offset((noteW - 14 - 62 - (count - 1 - index) * 16).dp, (12 + index * 3).dp).zIndex((count - index).toFloat())
                .size(62.dp, 74.dp).rotate(listOf(-6f, 5f, -2f)[index])
                .clickable(enabled = path != null) { pictures?.open(brought(item, el), index) },
        ) {
            Box(Modifier.fillMaxSize().background(Color(0xFFFBF8F1), RoundedCornerShape(2.dp)).border(1.5.dp, Style.ink, RoundedCornerShape(2.dp)))
            Box(Modifier.offset(5.dp, 5.dp).size(52.dp).background(Color(0xFFCFD6E3)).clipToBounds()) {
                image?.let { androidx.compose.foundation.Image(it, null, Modifier.fillMaxSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop) }
            }
            if (index == 0) Canvas(Modifier.offset(34.dp, (-12).dp).size(14.dp, 38.dp)) {
                scale(density, density, pivot = Offset.Zero) {
                    drawPath(path("M 4 26 L 4 6 A 4 4 0 0 1 12 6 L 12 30 A 6 6 0 0 1 0 30 L 0 10"), Color(0xFF8D929C), style = Stroke(2.5f, cap = androidx.compose.ui.graphics.StrokeCap.Round))
                }
            }
        }
    }
}

/** Native long-press menus use the shared action list. combinedClickable cancels a long press when scrolling wins. */
@Composable
private fun PanelActions(panel: JSONObject, link: Link, modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    val raw = panel.optJSONArray("takeMenu")
    val actions = if (raw == null) emptyList() else List(raw.length()) { raw.getJSONObject(it) }
    var open by remember(panel.optString("id")) { mutableStateOf(false) }
    Box(modifier) {
        // Leave long presses on words to native selection. The surrounding art still opens takes.
        if (actions.isNotEmpty()) Box(Modifier.matchParentSize().combinedClickable(
            onClick = {}, onLongClickLabel = "Change June's take", onLongClick = { open = true },
        ))
        content()
        DropdownMenu(expanded = open && actions.isNotEmpty(), onDismissRequest = { open = false }) {
            for (action in actions) DropdownMenuItem(
                text = { Text(action.getString("label")) },
                enabled = action.optBoolean("enabled") && link.status is LinkStatus.Linked && action.optString("reply") !in link.taking,
                onClick = { open = false; link.take(action) },
            )
        }
    }
}

/** An element as measured: its size for the layout engine, and what drawing it needs. */
private class Measured(
    val kind: String, val w: Float, val h: Float, val element: JSONObject,
    val textW: Float = 0f, val markerW: Float = 0f, val labelTop: Float = 0f,
    // A user's note whose words run past NOTE_CAP: they show cut, faded, with "Show all".
    val capped: Boolean = false,
    // A clanker's lines apart, for the stripes of its printout (compose.mjs clankerPaper).
    val line: Float = 0f,
    // A clanker's balloon as wide as it may go, over June's head when there is room (compose.mjs workerWide, plan).
    val wideW: Float = 0f, val wideH: Float = 0f,
)

/**
 * The most of a user's note's words a panel shows, about ten lines: a long message (a pasted prompt) is cut there and
 * "Show all" opens the whole of it in the preview, as a code card does, so the panel keeps a reasonable size. As the
 * desktop client's Panel.qml note.
 */
private const val NOTE_CAP = 220f

private val SOURCE_ALIASES = mapOf("kitty" to "tui", "apk" to "app", "telegram" to "tgm")

/** A clanker's lettering: VT323, a pixel terminal face, set larger since it runs small. */
private fun robotStyle(newest: Boolean, color: Color = Style.ink) = TextStyle(fontFamily = Style.robot, fontSize = (if (newest) 24 else 22).sp, color = color)

private fun balloonStyle(newest: Boolean, color: Color = Style.ink) = TextStyle(fontFamily = Style.lettering, fontWeight = FontWeight.Medium, fontSize = (if (newest) 19 else 17).sp, color = color)
private val noteMarker = TextStyle(fontFamily = Style.caption, fontWeight = FontWeight.Bold, fontSize = 16.sp, color = Style.noteLine)
private val noteBody = TextStyle(fontFamily = Style.caption, fontWeight = FontWeight.Medium, fontSize = 16.sp, color = Style.noteInk)
private val noteLabel = noteBody.copy(fontSize = 13.sp)
private val chipStyle = TextStyle(fontFamily = Style.caption, fontWeight = FontWeight.Bold, fontSize = 13.sp, color = Style.chipInk)
private val cardMark = TextStyle(fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, fontSize = 13.sp)
private val cardLine = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 12.sp, color = Style.cardInk)
private val thoughtStyle = TextStyle(fontFamily = Style.lettering, fontStyle = FontStyle.Italic, fontSize = 14.sp, color = Style.thoughtInk)
private val burstStyle = TextStyle(fontFamily = Style.lettering, fontWeight = FontWeight.Bold, fontSize = 15.sp, color = Style.ink)

private fun kindOf(e: JSONObject) = if (e.optString("kind") == "tools") (if (e.getJSONArray("items").length() > 1) "card" else "chip") else e.optString("kind")

internal fun juneText(e: JSONObject, palette: Style.Palette = Style.palette(console = false, dark = false)): AnnotatedString = buildAnnotatedString {
    // Paths and commands read as a terminal, as the tool card does: smaller, light on dark.
    append(orgText(e.optString("text"), code = palette.chipInk, stress = SpanStyle(fontWeight = androidx.compose.ui.text.font.FontWeight.ExtraBold, background = palette.balloonHighlight), link = palette.noteLine, terminal = SpanStyle(fontFamily = FontFamily.Monospace, fontSize = 0.8.em, color = Style.cardInk, background = palette.codeFill)))
    if (e.optBoolean("streaming") && !awaitingWords(e)) withStyle(SpanStyle(color = palette.accent)) { append(" ▍") }
}

/** A reply balloon open before her first words: it shows typing dots instead of a lone cursor. */
internal fun awaitingWords(e: JSONObject) = e.optBoolean("streaming") && e.optJSONObject("artifact") == null && e.optString("text").isBlank()

// The dots' row: three dots and the gaps between, wide enough to read, fixed so the balloon keeps its size.
private const val DOTS_W = 36f

/**
 * Three dots pulsing in turn, gently, until her words arrive and this leaves the balloon. Only the drawing reads the
 * animation, so the balloon neither lays out nor recomposes each frame. With animations removed in the system settings
 * (or battery saver) the dots stand still. One label for accessibility, never a per-frame announcement.
 */
@Composable
private fun TypingDots(ink: Color, modifier: Modifier) {
    val moving = remember { android.animation.ValueAnimator.areAnimatorsEnabled() }
    val phase = if (moving) androidx.compose.animation.core.rememberInfiniteTransition(label = "typing").animateFloat(
        0f, 1f, androidx.compose.animation.core.infiniteRepeatable(androidx.compose.animation.core.tween(1200, easing = androidx.compose.animation.core.LinearEasing)), label = "typing",
    ) else null
    Canvas(modifier.clearAndSetSemantics { contentDescription = "Working on a reply" }) {
        val r = 3.5f * density
        val gap = (size.width - 6 * r) / 2
        for (i in 0..2) {
            // Each dot brightens in its third of the cycle and fades back; still dots sit at a middle tone.
            val alpha = phase?.let { 0.3f + 0.7f * pulse(it.value - i / 3f) } ?: 0.6f
            drawCircle(ink.copy(alpha = ink.alpha * alpha), r, Offset(r + i * (2 * r + gap), size.height / 2))
        }
    }
}

/** 0..1..0 over the first half of a cycle, 0 for the rest, for any phase. */
internal fun pulse(t: Float): Float {
    val x = ((t % 1f) + 1f) % 1f
    return if (x < 0.5f) (1 - kotlin.math.cos(x * 4 * Math.PI.toFloat())) / 2 else 0f
}

internal fun noteMarkerText(item: JSONObject): String {
    val raw = item.optString("source")
    val source = SOURCE_ALIASES[raw] ?: raw
    // A capture is marked + (as the desk's capture row), a message ›.
    return (if (source.isNotEmpty() && source != "app") "$source " else "") + if (item.optString("captureLabel").isNotEmpty()) "+" else "›"
}

/** Under a note's words: a capture's "TODO capture · where", then a late message's written and arrived times. */
internal fun noteLabelText(item: JSONObject): String =
    listOf(item.optString("captureLabel"), item.optString("writtenLabel")).filter { it.isNotEmpty() }.joinToString("\n")

private fun calls(e: JSONObject): List<JSONObject> = (0 until e.getJSONArray("items").length()).map { e.getJSONArray("items").getJSONObject(it) }

private fun callMark(call: JSONObject) = when (call.optString("status")) {
    "error" -> "✗" to Style.cardFail
    "running" -> "…" to Style.cardBusy
    else -> "✓" to Style.cardOk
}

/** Measure one element as the desktop client's Panel.qml sizes it, in dp: the width its words take, padding, and minimums. */
private fun measure(e: JSONObject, newest: Boolean, textWidth: Float, measurer: TextMeasurer, density: Density, workerWidth: Float = textWidth, workerWide: Float = workerWidth): Measured {
    fun natural(text: AnnotatedString, style: TextStyle) = measurer.measure(text, style).size.width / density.density
    fun height(text: AnnotatedString, style: TextStyle, width: Float, lines: Int = Int.MAX_VALUE) =
        measurer.measure(text, style, maxLines = lines, overflow = TextOverflow.Ellipsis, constraints = Constraints(maxWidth = max(1, (width * density.density).toInt()))).size.height / density.density
    val kind = kindOf(e)
    return when (kind) {
        "june" -> {
            val artifact = e.optJSONObject("artifact")
            if (artifact != null) {
                val words = min(textWidth, 460f) - 30
                val excerpt = artifact.getJSONObject("excerpt")
                val bodyH = height(artifactWords(excerpt), artifactBody, words)
                val footer = if (excerpt.optBoolean("truncated") || bodyH > 144f) 48 else 0
                return Measured(kind, words + 30, 83 + min(bodyH, 144f) + footer, e, words)
            }
            val text = juneText(e)
            val style = balloonStyle(newest)
            val words = if (awaitingWords(e)) DOTS_W else min(natural(text, style) + 2, textWidth - 44)
            Measured(kind, ceil(max(words + 44, 120f)), ceil(max(height(text, style, words) + 28, 58f)), e, words)
        }
        "worker" -> {
            // A worker's headline in its clanker's own balloon and pixel lettering (compose.mjs workerWidth).
            val text = AnnotatedString(e.optString("text"))
            val style = robotStyle(newest)
            val words = min(natural(text, style) + 2, workerWidth - 48)
            val wide = min(natural(text, style) + 2, workerWide - 48)
            Measured(
                kind, ceil(max(words + 48, 120f)), ceil(max(height(text, style, words) + 30, 58f)), e, words, line = height(AnnotatedString("X"), style, 1000f),
                wideW = ceil(max(wide + 48, 120f)), wideH = ceil(max(height(text, style, wide) + 30, 58f)),
            )
        }
        "user" -> {
            val item = e.getJSONObject("item")
            val marker = natural(AnnotatedString(noteMarkerText(item)), noteMarker)
            val body = AnnotatedString(e.optString("text", item.optString("text")))
            // Room for the polaroids after the words, as the desktop client's note keeps it.
            val pictures = min(e.optInt("pictures"), 3)
            val said = body.isNotEmpty()
            val photos = if (pictures > 0) 62f + (pictures - 1) * 16f + (if (said) 12f else 0f) else 0f
            val bodyW = min(natural(body, noteBody) + 2, textWidth - 28 - marker - 8 - photos)
            val full = height(body, noteBody, bodyW)
            val capped = full > NOTE_CAP + 22
            val h = max(max(if (capped) NOTE_CAP + 30 else full, height(AnnotatedString("›"), noteMarker, marker)), if (pictures > 0) 78f else 0f)
            // And for its files' cards below, a row each, as the desktop client's note keeps them.
            val files = e.optJSONArray("files")?.length() ?: 0
            val cardW = min(260f, textWidth - 28)
            val contentW = max(marker + 8 + (if (said || (pictures == 0 && files == 0)) bodyW else 0f) + photos, if (files > 0) cardW else 0f)
            val label = AnnotatedString(noteLabelText(item))
            val labelW = if (label.isEmpty()) 0f else natural(label, noteLabel) + 2
            val w = ceil(min(max(contentW, labelW) + 28, textWidth))
            val labelTop = h + 16
            val labelSpace = if (label.isEmpty()) 0f else height(label, noteLabel, w - 28) + 6
            Measured(kind, w, ceil(h + 20 + labelSpace + files * 32), e, bodyW, marker, labelTop, capped)
        }
        "shown" -> {
            // As the desktop client's shown card: polaroids fanned across the top, document cards below, a row each.
            val files = e.optJSONArray("files") ?: JSONArray()
            val pictures = (0 until files.length()).count { files.getJSONObject(it).optString("preview") == "picture" }
            val drawn = min(pictures, 3)
            val documents = files.length() - pictures
            val photos = if (drawn > 0) 62f + (drawn - 1) * 16f + (if (pictures > 3) 34f else 0f) else 0f
            val top = if (drawn > 0) 96f else 12f
            Measured(kind, ceil(min(max(photos, if (documents > 0) min(260f, textWidth - 28) else 0f) + 28, textWidth)), ceil(top + documents * 32 + if (documents > 0) 4 else 0), e)
        }
        "chip" -> {
            val call = calls(e)[0]
            val label = AnnotatedString("∴ " + call.optString("caption") + if (call.optString("status") == "running") " …" else "")
            val w = min(natural(label, chipStyle), textWidth - 24)
            Measured(kind, ceil(min(w + 24, textWidth)), ceil(height(label, chipStyle, w, 1) + 10), e, w)
        }
        "card" -> {
            val all = calls(e)
            val limit = min(460f, textWidth)
            val shown = all.takeLast(5)
            var widest = 0f
            var total = 0f
            for (call in shown) {
                val mark = natural(AnnotatedString(callMark(call).first), cardMark)
                widest = max(widest, mark + 8 + natural(AnnotatedString(call.optString("caption")), cardLine))
                total += max(height(AnnotatedString(call.optString("caption")), cardLine, limit, 1), height(AnnotatedString("✓"), cardMark, 40f)) + 5
            }
            if (all.size > 5) total += height(AnnotatedString("+"), cardLine, limit) + 5
            Measured(kind, ceil(min(max(widest + 28, 180f), limit)), ceil(total - 5 + 24), e, limit)
        }
        "thought" -> {
            val text = AnnotatedString(e.getJSONObject("item").optString("text"))
            val words = min(natural(text, thoughtStyle), textWidth - 46)
            Measured(kind, ceil(words + 46), ceil(height(text, thoughtStyle, words) + 34), e, words)
        }
        "burst" -> {
            val item = e.getJSONObject("item")
            val text = AnnotatedString(item.optString("error").ifEmpty { item.optString("text") })
            val words = min(natural(text, burstStyle), textWidth - 46)
            Measured(kind, ceil(words + 46), ceil(height(text, burstStyle, words) + 46), e, words)
        }
        else -> Measured(kind, 0f, 0f, e)
    }
}

private fun path(d: String): Path = PathParser().parsePathString(d).toPath()

/** One panel: its ground, June framed into her clip, the words where the layout put them, and the frame over all. */
@Composable
private fun PanelView(panel: JSONObject, newest: Boolean, width: Float, m: JSONObject, decisions: Decisions, avatar: Avatar, artVersion: Int, now: Long, sky: JSONObject?, link: Link, palette: Style.Palette,
    revealed: String?, reveal: (String?) -> Unit,
) {
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val textWidth = m.getDouble("textWidth").toFloat()
    val workerWidth = m.optDouble("workerWidth", textWidth.toDouble()).toFloat()
    val workerWide = m.optDouble("workerWide", workerWidth.toDouble()).toFloat()
    val key = panel.toString()
    val measured = remember(key, width, newest, density) {
        val elements = panel.getJSONArray("elements")
        List(elements.length()) { measure(elements.getJSONObject(it), newest, textWidth, measurer, density, workerWidth, workerWide) }
    }
    val sizes = JSONArray(measured.map { JSONObject().put("kind", it.kind).put("w", it.w.toDouble()).put("h", it.h.toDouble()).apply {
        if (it.line > 0f) put("line", it.line.toDouble())
        if (it.wideW > 0f) put("wide", JSONObject().put("w", it.wideW.toDouble()).put("h", it.wideH.toDouble()))
    } })
    val skyText = sky?.toString()
    val layout by produceState<JSONObject?>(null, key, width, sizes.toString(), artVersion, now / 60_000, skyText, palette.neon) {
        value = runCatching { JSONObject(decisions.call("layout", panel, width.toDouble(), sizes, now.toDouble(), -1, sky, palette.neon)) }
            .onFailure { android.util.Log.w(TAG, "layout failed: $it") }.getOrNull()
    }
    val l = layout
    if (l == null) {
        Spacer(Modifier.height(m.optDouble("minHeight", 140.0).dp))
        return
    }
    val pose = l.optJSONObject("pose")
    val poseUrl = pose?.optString("url")?.takeIf { it.isNotEmpty() }
    val art = l.optJSONObject("art")
    val poseSize = art?.let {
        IntSize((it.getDouble("w").toFloat() * density.density).toInt(), (it.getDouble("h").toFloat() * density.density).toInt())
    }
    val image by produceState<Pair<String, ImageBitmap>?>(null, avatar, poseUrl, poseSize) {
        value = if (poseUrl != null && poseSize != null) avatar.pose(poseUrl, poseSize)?.let { poseUrl to it } else null
    }
    val scene = l.optJSONObject("scene")
    val height = l.getDouble("height")
    val border = 3.dp
    PanelActions(panel, link, Modifier.width(width.dp).height(height.dp).clipToBounds().background(Style.color(scene?.optString("ground") ?: l.optString("tint")))) {
        if (scene != null) SceneView(scene, avatar, artVersion)
        scene?.optJSONObject("cutaway")?.let { CutawayView(it, avatar) }
        val clip = l.getJSONObject("clip")
        val loaded = image
        if (art != null && poseSize != null && loaded != null) {
            val (pictureUrl, picture) = loaded
            // A pose swap can retain the previous bitmap while loading. Its bounds may differ from the new pose's.
            val roomFigureBottom = if (pictureUrl == poseUrl) scene?.optDouble("roomFigureBottom") ?: Double.NaN else Double.NaN
            val mirror = l.optBoolean("mirror")
            val figure = scene?.optJSONObject("figure")
            val grade = Style.color(scene?.optString("grade") ?: "#ffffff")
            val key = scene?.optJSONObject("key")
            // She takes the room's grade more gently, and the key light from the open side falls on her alone.
            val filter = remember(grade, figure?.toString()) {
                figure?.let {
                    comicGrade(
                        grade,
                        it.optDouble("grade", 0.0).toFloat(),
                        it.optDouble("brightness", 1.0).toFloat() - 1f,
                        it.optDouble("saturation", 1.0).toFloat()
                    )
                }
            }
            val side = panel.optString("side")
            Canvas(Modifier.fillMaxSize().graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen)) {
                val d = density.density
                val x = art.getDouble("x").toFloat() * d
                val y = art.getDouble("y").toFloat() * d
                val w = art.getDouble("w").toFloat() * d
                val h = art.getDouble("h").toFloat() * d
                val offset = IntOffset(x.toInt(), y.toInt())
                // Use the same integer destination as drawImage and the inner edge of Compose's rounded-up stroke.
                val reachesBorder = offset.y + poseSize.height * roomFigureBottom >= size.height - ceil(border.toPx())
                val bottom = if (reachesBorder) size.height else (clip.getDouble("y") + clip.getDouble("h")).toFloat() * d
                clipRect(clip.getDouble("x").toFloat() * d, clip.getDouble("y").toFloat() * d, (clip.getDouble("x") + clip.getDouble("w")).toFloat() * d, bottom) {
                    scale(if (mirror) -1f else 1f, 1f, pivot = Offset(x + w / 2, y + h / 2)) {
                        drawImage(picture, dstOffset = offset, dstSize = poseSize, colorFilter = filter)
                    }
                    if (key != null) {
                        val glow = Style.color(key.optString("colour"))
                        val clear = glow.copy(alpha = 0f)
                        val strength = (key.optDouble("strength", 0.0) * 0.4).toFloat().coerceIn(0f, 1f)
                        drawRect(Brush.horizontalGradient(if (side == "left") listOf(clear, glow) else listOf(glow, clear)), alpha = strength, blendMode = BlendMode.SrcAtop)
                    }
                }
            }
        }
        if (clip.optBoolean("inset")) Box(Modifier.offset(clip.getDouble("x").dp, clip.getDouble("y").dp).size(clip.getDouble("w").dp, clip.getDouble("h").dp).border(2.dp, Style.ink))
        scene?.optJSONObject("desk")?.let { DeskView(it, avatar, Style.color(scene.getString("grade")), scene.getDouble("gradeAmount").toFloat()) }
        // A worker's clanker, come to say its headline itself: beside the words, facing June, in the panel's light.
        l.optJSONObject("companion")?.let { CompanionView(it, avatar, scene) }
        // Marks that reinforce her pose, beside her face, under the words (compose.mjs MARK_SHAPES).
        val marks = l.optJSONArray("marks")
        if (marks != null && marks.length() > 0) MarksView(marks, l.optJSONObject("markShapes"), pose?.optJSONObject("faceMarks"), avatar)
        l.optJSONObject("companion")?.optJSONArray("marks")?.takeIf { it.length() > 0 }?.let { MarksView(it, l.optJSONObject("markShapes"), null, avatar) }
        val boxes = l.getJSONArray("elements")
        for (i in measured.indices) {
            val box = boxes.optJSONObject(i) ?: continue
            val e = measured[i]
            val x = box.getDouble("x").dp
            val y = box.getDouble("y").dp
            val id = when (e.kind) {
                "june" -> e.element.optString("replyId")
                "thought" -> e.element.optString("id")
                "worker" -> if (link.speech.casting) e.element.optString("id") else ""
                else -> ""
            }
            val gesture = if (id.isEmpty()) null else speechGesture(link, id)
            val balloon = e.element.optString("id")
            val label = when (e.kind) { "thought" -> "aside"; "worker" -> "report"; else -> "reply" }
            val hold = if (gesture == null || gesture.active) Modifier else Modifier.revealSpeech(balloon, label) { reveal(balloon) }
            Box(Modifier.offset(x, y).size(e.w.dp, e.h.dp).then(hold)) {
                ElementView(e, box, newest, palette)
            }
            if (gesture != null && (gesture.active || revealed == balloon)) {
                // A sibling so the whole 48 dp target works, even beyond the outline.
                val left = panel.optString("side") == "right"
                val start = if (left) x - 12.dp else x + e.w.dp - 36.dp
                SpeechIcon(gesture, label, link, palette, Modifier.offset(start, y + e.h.dp - 36.dp)) { reveal(null) }
            }
        }
        Box(Modifier.matchParentSize().border(border, Style.ink))
    }
}

/** A worker's clanker where the layout put it (compose.mjs `companion`), mirrored to face June, graded as she is. */
@Composable
private fun CompanionView(at: JSONObject, avatar: Avatar, scene: JSONObject?) {
    val density = LocalDensity.current.density
    val url = at.optString("url")
    val side = at.getDouble("size").toFloat()
    val target = IntSize((side * density).toInt(), (side * density).toInt())
    val image by produceState<ImageBitmap?>(null, avatar, url, target) {
        value = if (url.isNotEmpty()) avatar.pose(url, target) else null
    }
    val picture = image ?: return
    // Its sound effect by its head, in its robotic face, outlined like comic lettering.
    at.optJSONObject("sound")?.let { sound ->
        val size = sound.getDouble("size").toFloat()
        val colour = Style.color(at.optJSONObject("look")?.optString("sound") ?: "#555555")
        val style = TextStyle(fontFamily = Style.robot, fontSize = size.sp, fontWeight = FontWeight.Bold, color = colour, shadow = androidx.compose.ui.graphics.Shadow(Color(0xFFFFFCF5), blurRadius = 3f))
        Text(sound.optString("text"), style = style, maxLines = 1, softWrap = false, modifier = Modifier.layout { measurable, constraints ->
            val placeable = measurable.measure(constraints.copy(minWidth = 0, maxWidth = Constraints.Infinity))
            layout(0, 0) { placeable.place(((sound.getDouble("x").toFloat() * density) - placeable.width / 2f).toInt(), ((sound.getDouble("y").toFloat() * density) - placeable.height / 2f).toInt()) }
        }.graphicsLayer(rotationZ = sound.getDouble("angle").toFloat()))
    }
    val figure = scene?.optJSONObject("figure")
    val grade = Style.color(scene?.optString("grade") ?: "#ffffff")
    val filter = remember(grade, figure?.toString()) {
        figure?.let { comicGrade(grade, it.optDouble("grade", 0.0).toFloat(), it.optDouble("brightness", 1.0).toFloat() - 1f, it.optDouble("saturation", 1.0).toFloat()) }
    }
    Canvas(Modifier.fillMaxSize()) {
        val x = at.getDouble("x").toFloat() * density
        val y = at.getDouble("y").toFloat() * density
        val w = side * density
        scale(if (at.optBoolean("mirror")) -1f else 1f, 1f, pivot = Offset(x + w / 2, y + w / 2)) {
            drawImage(picture, dstOffset = IntOffset(x.toInt(), y.toInt()), dstSize = target, colorFilter = filter)
        }
    }
}

/** How the hour lights her in a scene (the glue's `scene`), for anything drawn standing in it. */
internal fun figureFilter(scene: JSONObject): ColorFilter {
    val figure = scene.getJSONObject("figure")
    return comicGrade(Style.color(scene.getString("grade")), figure.optDouble("grade", 0.0).toFloat(), figure.optDouble("brightness", 1.0).toFloat() - 1f, figure.optDouble("saturation", 1.0).toFloat())
}

/** Qt MultiEffect's brightness offset, luminance tint and saturation, in that order. */
private fun comicGrade(grade: Color, amount: Float, brightness: Float = 0f, saturation: Float = 1f): ColorFilter {
    val tint = floatArrayOf(grade.red, grade.green, grade.blue)
    val luma = floatArrayOf(0.299f, 0.587f, 0.114f)
    val matrix = ColorMatrix()
    val original = saturation * (1f - amount)
    for (row in tint.indices) {
        val grey = 1f - saturation + saturation * amount * tint[row]
        for (column in luma.indices) matrix[row, column] = grey * luma[column]
        matrix[row, row] += original
        // The matrix works on straight RGB in 0..255 and leaves alpha intact.
        matrix[row, 4] = brightness * 255f * (original + grey)
    }
    return ColorFilter.colorMatrix(matrix)
}

/** The desk or counter she stands behind on a long panel, as Panel.qml draws it. */
@Composable
private fun DeskView(desk: JSONObject, avatar: Avatar, grade: Color, amount: Float) {
    val url = desk.getString("url")
    val image by key(avatar, url) {
        produceState<ImageBitmap?>(null) {
            value = url.takeIf { it.isNotEmpty() }?.let { avatar.image(it) }
        }
    }
    val picture = image
    val paint = remember(grade, amount) {
        val matrix = android.graphics.ColorMatrix().apply {
            setScale(1 - amount + amount * grade.red, 1 - amount + amount * grade.green, 1 - amount + amount * grade.blue, 1f)
        }
        android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG).apply {
            colorFilter = android.graphics.ColorMatrixColorFilter(matrix)
        }
    }
    Canvas(Modifier.fillMaxSize()) {
        val y = desk.getDouble("y").toFloat() * density
        val h = desk.getDouble("h").toFloat() * density
        if (picture != null) {
            // The loader may halve the bitmap. Map the 16 clear rows to its decoded height.
            val crop = android.graphics.Rect(0, picture.height * 16 / 208, picture.width, picture.height)
            val bounds = android.graphics.RectF(0f, y, size.width, y + h)
            drawIntoCanvas { it.nativeCanvas.drawBitmap(picture.asAndroidBitmap(), crop, bounds, paint) }
            return@Canvas
        }
        val lip = 12f * density
        val line = 2f * density
        drawRect(Style.color(desk.getString("front")), Offset(0f, y), Size(size.width, h))
        drawRect(Style.color(desk.getString("top")), Offset(0f, y), Size(size.width, lip))
        drawRect(Style.ink, Offset(0f, y), Size(size.width, line))
        drawRect(Style.ink, Offset(0f, y + lip), Size(size.width, line))
    }
}

/** Stars in the window's sky, at fractions of it, as Scenery.qml places them. */
private val STARS = listOf(0.12f to 0.2f, 0.44f to 0.1f, 0.7f to 0.26f, 0.3f to 0.36f, 0.86f to 0.12f, 0.58f to 0.4f)

/**
 * What stands behind her (the glue's `scene`): an abstract pattern on the ground, or her room with its window's sky,
 * sun or moon, stars, view, and weather, the room cut around it, and the props, graded by the hour as one print and out
 * of focus behind a close framing; then the mounted lights and the lamp's warm pool after dark.
 */
@Composable
internal fun SceneView(scene: JSONObject, avatar: Avatar, artVersion: Int, life: RoomLife? = null) {
    val density = LocalDensity.current.density
    val backdrop = scene.optJSONObject("backdropArt")
    val backdropUrl = backdrop?.getString("url")
    val backdropImage by key(avatar, backdropUrl) {
        produceState<ImageBitmap?>(null, artVersion) {
            value = backdropUrl?.let { avatar.image(it) }
        }
    }
    val picture = backdropImage
    if (picture != null && backdrop != null) {
        val box = backdrop.getJSONObject("box")
        val grade = Style.color(scene.getString("grade"))
        val amount = scene.getDouble("gradeAmount").toFloat()
        val paint = remember(grade, amount) {
            val matrix = android.graphics.ColorMatrix().apply {
                setScale(1 - amount + amount * grade.red, 1 - amount + amount * grade.green, 1 - amount + amount * grade.blue, 1f)
            }
            android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG).apply {
                colorFilter = android.graphics.ColorMatrixColorFilter(matrix)
            }
        }
        Canvas(Modifier.fillMaxSize()) {
            val x = box.getDouble("x")
            val y = box.getDouble("y")
            val bounds = android.graphics.RectF(
                (x * density).toFloat(), (y * density).toFloat(),
                ((x + box.getDouble("w")) * density).toFloat(), ((y + box.getDouble("h")) * density).toFloat()
            )
            clipRect {
                drawIntoCanvas { it.nativeCanvas.drawBitmap(picture.asAndroidBitmap(), null, bounds, paint) }
            }
        }
    }
    val pattern = scene.optJSONObject("pattern")
    if (picture == null && pattern != null) {
        val shape = remember(pattern.optString("path")) { path(pattern.optString("path")) }
        Canvas(Modifier.fillMaxSize()) {
            scale(density, density, pivot = Offset.Zero) {
                val alpha = pattern.optDouble("opacity", 1.0).toFloat()
                if (pattern.optString("fill") != "transparent") drawPath(shape, Style.color(pattern.optString("fill")), alpha = alpha)
                if (pattern.optString("stroke") != "transparent") drawPath(shape, Style.color(pattern.optString("stroke")), alpha = alpha, style = Stroke(pattern.optDouble("width", 1.0).toFloat(), cap = androidx.compose.ui.graphics.StrokeCap.Round))
            }
        }
    }
    val room = scene.optJSONObject("room")
    if (room != null) {
        // An inset has its own room, in the inset's coordinates.
        val inset = scene.optJSONObject("inset")
        Box(if (inset != null) Modifier.offset(inset.getDouble("x").dp, inset.getDouble("y").dp).size(inset.getDouble("w").dp, inset.getDouble("h").dp).clipToBounds() else Modifier.fillMaxSize()) {
        val place = room.getJSONObject("place")
        val win = scene.optJSONObject("window")
        val sky = scene.getJSONObject("sky")
        val plate = scene.optJSONObject("plate")
        val props = scene.optJSONArray("props") ?: JSONArray()
        val roomUrl = room.getString("url")
        val roomImage by key(roomUrl) { produceState<ImageBitmap?>(null) { value = avatar.image(roomUrl) } }
        val plateImage by produceState<ImageBitmap?>(null, plate?.optString("url")) { value = plate?.optString("url")?.let { avatar.image(it) } }
        val propImages by produceState(emptyMap<String, ImageBitmap>(), props.toString()) {
            value = (0 until props.length()).mapNotNull { i -> props.getJSONObject(i).optString("url").let { url -> avatar.image(url)?.let { url to it } } }.toMap()
        }
        val falling = remember(scene.optString("falling")) { scene.optString("falling").takeIf { it.isNotEmpty() }?.let { path(it) } }
        val grade = Style.color(scene.optString("grade"))
        val amount = scene.optDouble("gradeAmount", 0.0).toFloat().coerceIn(0f, 1f)
        val blur = scene.optDouble("blur", 0.0).toFloat()
        val gradePaint = remember(grade, amount) {
            if (amount > 0f) Paint().apply { colorFilter = comicGrade(grade, amount) } else null
        }
        Canvas(Modifier.fillMaxSize().then(if (blur > 0) Modifier.blur((blur * 3).dp) else Modifier)
            .drawWithContent {
                val paint = gradePaint
                if (paint == null) drawContent()
                else drawContext.canvas.withSaveLayer(size.toRect(), paint) { drawContent() }
            }) {
            val d = density
            if (win != null) {
                val wx = win.getDouble("x").toFloat() * d
                val wy = win.getDouble("y").toFloat() * d
                val ww = win.getDouble("w").toFloat() * d
                val wh = win.getDouble("h").toFloat() * d
                clipRect(wx, wy, wx + ww, wy + wh) {
                    drawRect(Brush.verticalGradient(listOf(Style.color(sky.optString("top")), Style.color(sky.optString("bottom"))), startY = wy, endY = wy + wh), topLeft = Offset(wx, wy), size = androidx.compose.ui.geometry.Size(ww, wh))
                    val stars = sky.optDouble("stars", 0.0).toFloat()
                    if (stars > 0) for ((fx, fy) in STARS) drawCircle(Color.White.copy(alpha = stars.coerceIn(0f, 1f)), 1.5f * d, Offset(wx + fx * ww, wy + fy * wh))
                    val sunOpacity = sky.optDouble("sunOpacity", 0.0).toFloat()
                    if (sunOpacity > 0) drawCircle(Style.color(sky.optString("sun")).copy(alpha = sunOpacity.coerceIn(0f, 1f)), max(8f * d, min(ww, wh) * 0.09f), Offset(wx + sky.optDouble("sunX", 0.5).toFloat() * ww, wy + sky.optDouble("sunY", 0.3).toFloat() * wh))
                    plateImage?.let { img ->
                        val ph = max(wh * 0.5f, ww * plate!!.getDouble("height").toFloat() / plate.getDouble("width").toFloat())
                        drawImage(img, dstOffset = IntOffset(wx.toInt(), (wy + wh - ph).toInt()), dstSize = IntSize(ww.toInt(), ph.toInt()))
                    }
                    if (falling != null) translate(wx, wy) {
                        scale(d, d, pivot = Offset.Zero) {
                            if (sky.optString("falling") == "snow") drawPath(falling, Color.White) else drawPath(falling, Color(0xFFC9D6E8), style = Stroke(2f, cap = androidx.compose.ui.graphics.StrokeCap.Round))
                        }
                    }
                    life?.run { visitor(wx, wy, d) }
                }
            }
            roomImage?.let { img ->
                val x = place.getDouble("x").toFloat() * d
                val y = place.getDouble("y").toFloat() * d
                val w = place.getDouble("w").toFloat() * d
                val h = place.getDouble("h").toFloat() * d
                scale(if (place.optBoolean("mirror")) -1f else 1f, 1f, pivot = Offset(x + w / 2, y + h / 2)) {
                    drawImage(img, dstOffset = IntOffset(x.toInt(), y.toInt()), dstSize = IntSize(w.toInt(), h.toInt()))
                    life?.run { things(androidx.compose.ui.geometry.Rect(x, y, x + w, y + h)) }
                }
            }
            for (i in 0 until props.length()) {
                val prop = props.getJSONObject(i)
                val img = propImages[prop.optString("url")] ?: continue
                drawImage(img, dstOffset = IntOffset((prop.getDouble("x") * d).toInt(), (prop.getDouble("y") * d).toInt()), dstSize = IntSize((prop.getDouble("w") * d).toInt(), (prop.getDouble("h") * d).toInt()))
            }
        }
        // A screen or an eye that is lit is as bright by night (rooms.mjs glowOf).
        if (life?.shines == true && amount > 0) Canvas(Modifier.fillMaxSize()) {
            val box = androidx.compose.ui.geometry.Rect(Offset(place.getDouble("x").toFloat() * density, place.getDouble("y").toFloat() * density), androidx.compose.ui.geometry.Size(place.getDouble("w").toFloat() * density, place.getDouble("h").toFloat() * density))
            scale(if (place.optBoolean("mirror")) -1f else 1f, 1f, pivot = box.center) { life.run { things(box, (amount * 1.6f).coerceAtMost(0.85f)) } }
        }
        // So is one at the window, less what of the frame and the sill is before them.
        if (life?.beams == true && amount > 0 && win != null) Canvas(Modifier.fillMaxSize().graphicsLayer(compositingStrategy = androidx.compose.ui.graphics.CompositingStrategy.Offscreen)) {
            val d = density
            val glass = androidx.compose.ui.geometry.Rect(Offset(win.getDouble("x").toFloat() * d, win.getDouble("y").toFloat() * d), androidx.compose.ui.geometry.Size(win.getDouble("w").toFloat() * d, win.getDouble("h").toFloat() * d))
            clipRect(glass.left, glass.top, glass.right, glass.bottom) {
                life.run { visitor(glass.left, glass.top, d, (amount * 1.6f).coerceAtMost(0.85f)) }
                fun cut(img: ImageBitmap, at: JSONObject) = drawImage(img, dstOffset = IntOffset((at.getDouble("x") * d).toInt(), (at.getDouble("y") * d).toInt()), dstSize = IntSize((at.getDouble("w") * d).toInt(), (at.getDouble("h") * d).toInt()), blendMode = androidx.compose.ui.graphics.BlendMode.DstOut)
                val x = place.getDouble("x").toFloat() * d; val y = place.getDouble("y").toFloat() * d
                scale(if (place.optBoolean("mirror")) -1f else 1f, 1f, pivot = Offset(x + place.getDouble("w").toFloat() * d / 2, y + place.getDouble("h").toFloat() * d / 2)) { roomImage?.let { cut(it, place) } }
                for (i in 0 until props.length()) propImages[props.getJSONObject(i).optString("url")]?.let { cut(it, props.getJSONObject(i)) }
            }
        }
        val lights = scene.optJSONObject("windowLights")
        if (lights != null && win != null && roomImage != null) WindowLights(lights, win.getDouble("y"), avatar, grade)
        }
    }
    val lamp = scene.optDouble("lamp", 0.0).toFloat()
    val face = scene.optJSONObject("faceCentre")
    if (lamp > 0 && face != null) Canvas(Modifier.fillMaxSize()) {
        val centre = Offset(face.getDouble("x").toFloat() * density, (face.getDouble("y").toFloat() + 40) * density)
        val r = max(size.width, size.height) * 0.45f
        drawRect(Brush.radialGradient(listOf(Color(0x8CFFC478), Color(0x00FFC478)), center = centre, radius = r), alpha = lamp.coerceIn(0f, 1f))
    }
}

@Composable
private fun WindowLights(mount: JSONObject, headerHeight: Double, avatar: Avatar, grade: Color) {
    val url = mount.getString("url")
    val image by key(avatar, url) { produceState<ImageBitmap?>(null) { value = avatar.image(url) } }
    val strand = image ?: return
    val blur = mount.getDouble("blur").toFloat()
    val amount = mount.getDouble("gradeAmount").toFloat()
    val filter = remember(grade, amount) { if (amount > 0f) comicGrade(grade, amount) else null }
    // Keep the strand's blur above the glass even when its canvas just meets the opening.
    Box(Modifier.fillMaxWidth().height(headerHeight.dp).clipToBounds()) {
        Canvas(Modifier.fillMaxSize().then(if (blur > 0) Modifier.blur((blur * 12).dp) else Modifier)) {
            val d = density
            val x = (mount.getDouble("x") * d).toInt()
            val y = (mount.getDouble("y") * d).toInt()
            val w = (mount.getDouble("w") * d).toInt()
            val h = (mount.getDouble("h") * d).toInt()
            val mirror = if (mount.optBoolean("mirror")) -1f else 1f
            scale(mirror, 1f, pivot = Offset(x + w / 2f, y.toFloat())) {
                drawImage(strand, dstOffset = IntOffset(x, y), dstSize = IntSize(w, h), colorFilter = filter)
            }
        }
    }
}

@Composable
private fun MarksView(marks: JSONArray, shapes: JSONObject?, faceMarks: JSONObject?, avatar: Avatar) {
    val images = List(marks.length()) { i ->
        val url = faceMarks?.optString(marks.getJSONObject(i).getString("kind")).orEmpty()
        if (url.isEmpty()) null else key(avatar, url) {
            produceState<ImageBitmap?>(null) { value = avatar.image(url) }
        }
    }
    val paint = remember { android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG) }
    val paths = remember(shapes) { mutableMapOf<String, Path>() }
    Canvas(Modifier.fillMaxSize()) {
        for (i in 0 until marks.length()) {
            val mark = marks.getJSONObject(i)
            val x = mark.getDouble("x").toFloat() * density
            val y = mark.getDouble("y").toFloat() * density
            val markSize = mark.getDouble("size").toFloat()
            val picture = images[i]?.value
            if (picture != null) {
                val extent = markSize * density
                val bounds = android.graphics.RectF(x, y, x + extent, y + extent)
                drawIntoCanvas { it.nativeCanvas.drawBitmap(picture.asAndroidBitmap(), null, bounds, paint) }
                continue
            }
            val shape = shapes?.optJSONObject(mark.optString("kind")) ?: continue
            val d = shape.optString("path")
            if (d.isEmpty()) continue
            val outline = paths.getOrPut(d) { path(d) }
            val stroke = shape.optString("stroke").let { if (it == "ink") Style.ink else Style.color(it) }
            val fill = shape.optString("fill")
            val unit = markSize / 100f * density
            translate(x, y) {
                scale(unit, unit, pivot = Offset.Zero) {
                    if (fill != "transparent" && fill.isNotEmpty()) drawPath(outline, Style.color(fill))
                    drawPath(outline, stroke, style = Stroke(width = 7f, cap = androidx.compose.ui.graphics.StrokeCap.Round, join = androidx.compose.ui.graphics.StrokeJoin.Round))
                }
            }
        }
    }
}

@Composable
internal fun Outline(d: String, fill: Color, stroke: Float, line: Color = Style.ink) {
    val shape = remember(d) { path(d) }
    Canvas(Modifier.fillMaxSize()) {
        scale(density, density, pivot = Offset.Zero) {
            drawPath(shape, fill)
            drawPath(shape, line, style = Stroke(width = stroke))
        }
    }
}

/** A clanker's printout in the light look: green-bar stripes, dashed perforations and tractor-feed holes (compose.mjs clankerPaper). */
@Composable
internal fun Printout(paper: JSONObject, look: JSONObject) {
    val stripe = Style.color(look.optString("stripe"))
    val hole = Style.color(look.optString("hole"))
    val ring = Style.color(look.optString("ring"))
    val perforation = Style.color(look.optString("perforation"))
    val perforations = remember(paper.optString("perforations")) { path(paper.optString("perforations")) }
    Canvas(Modifier.fillMaxSize()) {
        scale(density, density, pivot = Offset.Zero) {
            val stripes = paper.optJSONArray("stripes") ?: JSONArray()
            for (i in 0 until stripes.length()) {
                val s = stripes.getJSONObject(i)
                drawRect(stripe, Offset(s.getDouble("x").toFloat(), s.getDouble("y").toFloat()), Size(s.getDouble("w").toFloat(), s.getDouble("h").toFloat()))
            }
            drawPath(perforations, perforation, style = Stroke(width = 1f, pathEffect = androidx.compose.ui.graphics.PathEffect.dashPathEffect(floatArrayOf(2f, 3f))))
            val r = paper.optDouble("hole", 3.2).toFloat()
            val holes = paper.optJSONArray("holes") ?: JSONArray()
            for (i in 0 until holes.length()) {
                val h = holes.getJSONObject(i)
                val at = Offset(h.getDouble("x").toFloat(), h.getDouble("y").toFloat())
                drawCircle(hole, r, at)
                drawCircle(ring, r, at, style = Stroke(width = 1f))
            }
        }
    }
}

// A tap reveals the local send time without adding a line to the measured balloon.
@Composable
private fun MessageWords(at: Long, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val context = LocalContext.current
    var showing by remember(at) { mutableStateOf(false) }
    val tap = if (at <= 0) Modifier else Modifier.clickable(onClickLabel = "Show sent time") { showing = !showing }
    Box(modifier.then(tap)) {
        SelectionContainer { content() }
        if (showing) {
            LaunchedEffect(at) {
                kotlinx.coroutines.delay(2400)
                showing = false
            }
            androidx.compose.ui.window.Popup(alignment = Alignment.TopCenter) {
                Text(
                    DateUtils.formatDateTime(context, at, DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_SHOW_YEAR or DateUtils.FORMAT_SHOW_TIME),
                    Modifier.background(Color(0xEE181523), RoundedCornerShape(8.dp)).padding(horizontal = 12.dp, vertical = 6.dp),
                    color = Color.White, fontSize = 14.sp,
                )
            }
        }
    }
}

@Composable
private fun ElementView(e: Measured, box: JSONObject, newest: Boolean, palette: Style.Palette) {
    val el = e.element
    when (e.kind) {
        "june" -> {
            val artifact = el.optJSONObject("artifact")
            if (artifact != null) ArtifactBalloon(artifact, Modifier.fillMaxSize())
            else {
                Outline(box.optString("path"), palette.balloon, if (newest) 3f else 2.5f, palette.balloonLine)
                val at = Modifier.offset(max((e.w - e.textW) / 2, 22f).dp, 14.dp).width(e.textW.dp)
                if (awaitingWords(el)) TypingDots(palette.balloonInk, at.height((e.h - 28).dp))
                else MessageWords(el.optLong("at"), at) { Text(juneText(el, palette), style = balloonStyle(newest, palette.balloonInk)) }
            }
        }
        "worker" -> {
            val look = box.optJSONObject("look")
            Outline(box.optString("path"), Style.color(look?.optString("fill") ?: "#e8f4f2"), 2.5f, Style.color(look?.optString("line") ?: "#1b1a1f"))
            box.optJSONObject("paper")?.let { paper -> if (look != null) Printout(paper, look) }
            // At the width the layout chose: its own, or wider over June's head.
            val words = max(e.textW, box.optDouble("w", e.w.toDouble()).toFloat() - 48)
            MessageWords(el.optJSONObject("item")?.optLong("at") ?: 0L, Modifier.offset(24.dp, 15.dp).width(words.dp)) {
                Text(el.optString("text"), style = robotStyle(newest, Style.color(look?.optString("ink") ?: "#15171c")))
            }
        }
        "user" -> {
            val item = el.getJSONObject("item")
            Box(Modifier.fillMaxSize().background(palette.noteFill, RoundedCornerShape(14.dp)).border(2.dp, palette.noteLine, RoundedCornerShape(14.dp)))
            Text(noteMarkerText(item), style = noteMarker.copy(color = palette.noteLine), modifier = Modifier.offset(14.dp, 10.dp))
            val said = el.optString("text", item.optString("text"))
            val at = Modifier.offset((14 + e.markerW + 8).dp, 10.dp).width(e.textW.dp)
            if (!e.capped) MessageWords(item.optLong("at"), at) { Text(said, style = noteBody.copy(color = palette.noteInk)) }
            else {
                val open = LocalArtifactPreview.current
                val showAll = { open(Previewing("artifact", "", "Your message", said, null, note = palette)) }
                var lines by remember(said) { mutableStateOf(0) }
                Box(at.height(NOTE_CAP.dp).clipToBounds()) {
                    MessageWords(item.optLong("at")) { Text(said, style = noteBody.copy(color = palette.noteInk), onTextLayout = { lines = it.lineCount }) }
                    // The cut fades into the note.
                    Box(Modifier.align(androidx.compose.ui.Alignment.BottomCenter).fillMaxWidth().height(44.dp).background(androidx.compose.ui.graphics.Brush.verticalGradient(listOf(palette.noteFill.copy(alpha = 0f), palette.noteFill))))
                }
                Text(
                    "Show all" + if (lines > 0) " · $lines lines" else "",
                    style = noteBody.copy(color = palette.noteLine, fontSize = 14.sp, fontWeight = FontWeight.Bold),
                    // A 48 dp target, its words just under the cut.
                    modifier = Modifier.offset((14 + e.markerW + 8 - 8).dp, (10 + NOTE_CAP - 10).dp)
                        .clickable(onClickLabel = "Show all of your message", onClick = showAll).padding(horizontal = 8.dp, vertical = 14.dp),
                )
            }
            Polaroids(item, el, min(el.optInt("pictures"), 3), e.w)
            val label = noteLabelText(item)
            if (label.isNotEmpty()) {
                Text(label, style = noteLabel.copy(color = palette.noteInk), modifier = Modifier.offset(14.dp, e.labelTop.dp).width((e.w - 28).dp))
            }
            el.optJSONArray("files")?.takeIf { it.length() > 0 }?.let { files -> FileCards(item, el, files, e.w, e.h - 4 - files.length() * 32, palette) }
        }
        // Loose on her side, with no container: it says nothing itself.
        "shown" -> Shown(el, e.w, palette)
        "chip" -> {
            val call = calls(el)[0]
            val failed = call.optString("status") == "error"
            Box(Modifier.fillMaxSize().background(if (failed) palette.burstFill else palette.chipFill, RoundedCornerShape(50)).border(1.5.dp, if (failed) palette.burstLine else palette.chipLine, RoundedCornerShape(50)))
            Text("∴ " + call.optString("caption") + if (call.optString("status") == "running") " …" else "", style = chipStyle.copy(color = if (failed) palette.burstInk else palette.chipInk), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.offset(12.dp, 5.dp).width(e.textW.dp))
        }
        "card" -> {
            val all = calls(el)
            Box(Modifier.fillMaxSize().background(Style.cardFill, RoundedCornerShape(10.dp)).border(2.dp, Style.cardLine, RoundedCornerShape(10.dp)))
            Column(Modifier.offset(14.dp, 12.dp).width((e.w - 28).dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                for (call in all.takeLast(5)) {
                    val (mark, color) = callMark(call)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(mark, style = cardMark.copy(color = color))
                        Text(call.optString("caption"), style = cardLine, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                if (all.size > 5) Text("+${all.size - 5} earlier", style = cardLine.copy(color = Color(0xFF9AA3B8), fontSize = 11.sp))
            }
        }
        "thought" -> {
            Outline(box.optString("path"), palette.balloon, 2f, palette.balloonLine)
            Text(el.getJSONObject("item").optString("text"), style = thoughtStyle.copy(color = palette.thoughtInk), modifier = Modifier.offset(23.dp, 17.dp).width(e.textW.dp))
            val trail = box.optJSONObject("trail")
            val dots = box.optJSONArray("trailDots")
            if (trail != null && dots != null) Canvas(Modifier.fillMaxSize()) {
                for (i in 0 until dots.length()) {
                    val dot = dots.getJSONObject(i)
                    val at = dot.getDouble("at").toFloat()
                    val size = dot.getDouble("size").toFloat()
                    val c = Offset((trail.getDouble("x").toFloat() + trail.getDouble("dx").toFloat() * at) * density, (trail.getDouble("y").toFloat() + trail.getDouble("dy").toFloat() * at) * density)
                    drawCircle(palette.balloon, size / 2 * density, c)
                    drawCircle(palette.balloonLine, size / 2 * density, c, style = Stroke(2f * density))
                }
            }
        }
        "burst" -> {
            Outline(box.optString("path"), palette.burstFill, 2.5f, palette.burstLine)
            val item = el.getJSONObject("item")
            Text(item.optString("error").ifEmpty { item.optString("text") }, style = burstStyle.copy(color = palette.burstInk), modifier = Modifier.offset(23.dp, 23.dp).width(e.textW.dp))
        }
    }
}

/**
 * The strip in the console style (console.mjs and ConsolePanel.qml on the desktop): each panel's lines in monospace, a
 * prefix in its colour and the words after it, her face as an emoticon after her name, tool lines marked by status,
 * and a quiet status line while she works. Newest at the bottom, as the comic strip.
 */
@Composable
fun ConsoleStrip(link: Link, decisions: Decisions, palette: Style.Palette, modifier: Modifier = Modifier) {
    val strip by produceState(JSONArray(), link.shownItems, link.shownState) {
        value = runCatching { JSONArray(decisions.call("consoleStrip", JSONArray(link.shownItems.map { it.raw }), link.shownState.raw, false)) }
            .onFailure { android.util.Log.w(TAG, "console strip failed: $it") }.getOrDefault(value)
    }
    // One snapshot for the list, as in Strip.
    val shown = strip
    val count = shown.length()
    Box(modifier) {
        var viewing by remember { mutableStateOf<Previewing?>(null) }
        androidx.compose.runtime.CompositionLocalProvider(LocalArtifactPreview provides { viewing = it }) {
            val list = followNewest(if (count > 0) shown.getJSONObject(count - 1).getString("id") else null)
            val marked = landOn(link, shown, decisions, list)
            LazyColumn(Modifier.fillMaxSize(), state = list, reverseLayout = true, verticalArrangement = Arrangement.spacedBy(14.dp)) {
                items(count, key = { shown.getJSONObject(count - 1 - it).getString("id") }) { i ->
                    val panel = shown.getJSONObject(count - 1 - i)
                    val lines = panel.getJSONArray("lines")
                    PanelActions(panel, link, Modifier.fillMaxWidth().then(if (panel.getString("id") == marked) Modifier.border(2.dp, palette.accent).padding(6.dp) else Modifier)) {
                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            for (j in 0 until lines.length()) ConsoleLine(lines.getJSONObject(j), palette)
                            SpeechButtons(panel, link, palette)
                            if (panel.optBoolean("live") && link.shownState.activity.isNotEmpty()) Text("… " + link.shownState.activity, color = palette.busy, fontFamily = FontFamily.Monospace, fontSize = 13.sp)
                        }
                    }
                }
            }
            ToNewest(list, palette, Modifier.align(Alignment.BottomEnd))
        }
        viewing?.let { Preview(listOf(it), 0, null) { viewing = null } }
    }
}

@Composable
private fun ConsoleLine(line: JSONObject, palette: Style.Palette) {
    line.optJSONObject("artifact")?.let { ArtifactBalloon(it, Modifier.fillMaxWidth()); return }
    val kind = line.optString("kind")
    val quiet = kind == "tool" || kind == "thought"
    val prefixColour = when (kind) {
        "user" -> palette.user
        "june" -> palette.june
        "tool" -> when (line.optString("status")) { "error" -> palette.fail; "running" -> palette.busy; else -> palette.ok }
        "burst" -> palette.accent
        "worker" -> line.optString("colour").let { if (it.isNotEmpty()) Color(android.graphics.Color.parseColor(it)) else palette.muted }
        else -> palette.muted
    }
    val text = buildAnnotatedString {
        val prefix = line.optString("prefix")
        if (prefix.isNotEmpty()) {
            withStyle(SpanStyle(color = prefixColour, fontWeight = FontWeight.Bold)) { append(prefix) }
            append(" ")
        }
        if (kind == "june") append(orgText(line.optString("text"), code = palette.june))
        else withStyle(SpanStyle(color = if (quiet) palette.muted else palette.ink)) { append(line.optString("text")) }
        val label = line.optString("writtenLabel")
        if (label.isNotEmpty()) {
            append('\n')
            withStyle(SpanStyle(color = palette.muted, fontSize = 13.sp)) { append(label) }
        }
        if (line.optBoolean("streaming")) withStyle(SpanStyle(color = palette.accent)) { append(" ▍") }
    }
    if (kind == "june" || kind == "user" || kind == "worker") {
        MessageWords(line.optLong("at")) { Text(text, color = palette.ink, fontFamily = FontFamily.Monospace, fontSize = 15.sp) }
    } else Text(text, color = palette.ink, fontFamily = FontFamily.Monospace, fontSize = if (quiet) 13.sp else 15.sp)
}

/**
 * A cutaway to the work while she does it (light.mjs `cutaway`, Backdrop.qml on the desktop): delegating, a pane per
 * brief named by its narration with the run's calls as a chain coloured by status; digging, the places her calls
 * looked as labelled drawers on archive shelves, or as the avatar set's painted folders on its walnut shelving, each
 * piece falling back to its painter while missing, loading, failed, or uncached offline. Never graded: it is the work,
 * lit by its own screens.
 */
@Composable
private fun CutawayView(cut: JSONObject, avatar: Avatar) {
    val label = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = Color(0xFFE4E8F2))
    if (cut.optString("scene") == "delegating") {
        val panes = cut.optJSONArray("panes") ?: JSONArray()
        for (i in 0 until panes.length()) {
            val pane = panes.getJSONObject(i)
            val w = pane.getDouble("w").toFloat()
            Box(
                Modifier.offset(pane.getDouble("x").dp, pane.getDouble("y").dp).size(w.dp, 69.dp).rotate(pane.getDouble("r").toFloat())
                    .background(Color(0xFF2B3247), RoundedCornerShape(8.dp)).border(2.dp, Color(0xFF5B6683), RoundedCornerShape(8.dp)),
            ) {
                Row(Modifier.offset(2.dp, 2.dp).size((w - 4).dp, 22.dp).background(Color(0xFF353D56)), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                    Spacer(Modifier.width(8.dp))
                    Box(Modifier.size(8.dp).background(Style.color(pane.optString("dot")), RoundedCornerShape(50)))
                    Spacer(Modifier.width(6.dp))
                    Text(pane.optString("name"), style = label, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                val lines = pane.optJSONArray("lines") ?: JSONArray()
                Column(Modifier.offset(10.dp, 32.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    for (k in 0 until lines.length()) Box(Modifier.size(((w - 20) * lines.getDouble(k).toFloat() / 100).dp, 6.dp).background(Color(0xFF7C8AA8).copy(alpha = 0.7f), RoundedCornerShape(3.dp)))
                }
            }
        }
        val chain = cut.optString("path")
        val nodes = cut.optJSONArray("nodes") ?: JSONArray()
        val outline = remember(chain) { chain.takeIf { it.isNotEmpty() }?.let { path(it) } }
        Canvas(Modifier.fillMaxSize()) {
            scale(density, density, pivot = Offset.Zero) {
                outline?.let { drawPath(it, Color(0xFF86E08F), style = Stroke(3f)) }
                for (i in 0 until nodes.length()) {
                    val node = nodes.getJSONObject(i)
                    val c = Offset(node.getDouble("x").toFloat(), node.getDouble("y").toFloat())
                    drawCircle(Style.color(node.optString("fill")), 14f, c)
                    drawCircle(Style.ink, 14f, c, style = Stroke(2.5f))
                }
            }
        }
    } else {
        // The set's painted pieces by name (scenery.mjs CUTAWAY_PIECES), through the avatar cache.
        val art = cut.optJSONObject("art")
        val pictures by produceState(emptyMap<String, ImageBitmap>(), art?.toString()) {
            value = art?.keys()?.asSequence()?.toList().orEmpty().mapNotNull { piece ->
                art?.optString(piece)?.takeIf { it.isNotEmpty() }?.let { url -> avatar.image(url)?.let { piece to it } }
            }.toMap()
        }
        val ground = pictures["digging-ground"]
        Canvas(Modifier.fillMaxSize()) {
            if (ground != null) drawImage(ground, dstSize = IntSize(size.width.toInt(), size.height.toInt()))
            else for (i in 1..3) drawRect(Color(0xFFCBBDA6), topLeft = Offset(0f, size.height * i / 4), size = androidx.compose.ui.geometry.Size(size.width, 3f * density))
        }
        val drawers = cut.optJSONArray("drawers") ?: JSONArray()
        for (i in 0 until drawers.length()) {
            val drawer = drawers.getJSONObject(i)
            val w = drawer.getDouble("w").toFloat()
            val fill = Style.color(drawer.optString("fill"))
            val folder = pictures["digging-folder-" + drawer.optString("skin")]
            val paper = drawer.optJSONObject("paper")
            Box(Modifier.offset(drawer.getDouble("x").dp, drawer.getDouble("y").dp).size(w.dp, (w * 0.69f).dp).rotate(drawer.getDouble("r").toFloat())) {
                if (folder != null && paper != null) {
                    // The painted folder, tab and all, stands 14 dp above the drawer's box, so draw it unconstrained.
                    Canvas(Modifier.fillMaxSize()) {
                        val tab = Math.round(14f * density)
                        drawImage(folder, dstOffset = IntOffset(0, -tab), dstSize = IntSize(size.width.toInt(), size.height.toInt() + tab))
                    }
                    Text(drawer.optString("label"), style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Style.ink), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.offset(paper.getDouble("x").dp, paper.getDouble("y").dp).width(paper.getDouble("w").dp))
                } else {
                    Box(Modifier.offset(14.dp, (-14).dp).size(60.dp, 18.dp).background(fill, RoundedCornerShape(6.dp)).border(2.5.dp, Style.ink, RoundedCornerShape(6.dp)))
                    Box(Modifier.fillMaxSize().background(fill, RoundedCornerShape(6.dp)).border(2.5.dp, Style.ink, RoundedCornerShape(6.dp)))
                    Text(drawer.optString("label"), style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Style.ink), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.offset(12.dp, 14.dp).width((w - 24).dp))
                    Box(Modifier.offset(12.dp, (w * 0.69f * 0.42f).dp).size((w - 26).dp, 6.dp).background(Style.ink.copy(alpha = 0.25f), RoundedCornerShape(3.dp)))
                    Box(Modifier.offset(12.dp, (w * 0.69f * 0.56f).dp).size((w - 52).dp, 6.dp).background(Style.ink.copy(alpha = 0.25f), RoundedCornerShape(3.dp)))
                }
            }
        }
    }
}

/**
 * Land once on each day the link opens (its `landing`): on the newest panel, or for a moment, with the moment's panel at
 * the foot of the view and what led to it above. Returns the moment's panel id, outlined while its day shows, or "".
 */
@Composable
private fun landOn(link: Link, shown: JSONArray, decisions: Decisions, list: androidx.compose.foundation.lazy.LazyListState): String {
    val at = link.past?.at.orEmpty()
    val marked by produceState("", link.past) { value = if (at.isEmpty()) "" else runCatching { org.json.JSONTokener(decisions.call("momentPanel", JSONArray(link.shownItems.map { it.raw }), at)).nextValue() as String }.getOrDefault("") }
    var landed by remember { mutableStateOf(-1) }
    LaunchedEffect(link.landing, marked, shown.length()) {
        if (landed == link.landing) return@LaunchedEffect
        if (at.isEmpty()) {
            landed = link.landing
            list.scrollToItem(0)
            return@LaunchedEffect
        }
        val index = (0 until shown.length()).firstOrNull { shown.getJSONObject(shown.length() - 1 - it).getString("id") == marked } ?: return@LaunchedEffect
        landed = link.landing
        list.scrollToItem(index)
    }
    return marked
}

/**
 * Back to the newest panel in one tap, whenever the strip is scrolled up at all, as on the desktop. The list is built
 * from the bottom, so the newest panel is item 0. A short way scrolls there; a long way jumps, as a day can hold hundreds.
 */
@Composable
private fun ToNewest(list: androidx.compose.foundation.lazy.LazyListState, palette: Style.Palette, modifier: Modifier = Modifier) {
    val wanted by androidx.compose.runtime.remember(list) {
        androidx.compose.runtime.derivedStateOf { list.firstVisibleItemIndex > 0 || list.firstVisibleItemScrollOffset > 0 }
    }
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    androidx.compose.animation.AnimatedVisibility(wanted, modifier.padding(end = 14.dp, bottom = 12.dp), enter = androidx.compose.animation.fadeIn(), exit = androidx.compose.animation.fadeOut()) {
        Box(
            Modifier.size(44.dp)
                .background(palette.surface, if (palette.console) RoundedCornerShape(4.dp) else androidx.compose.foundation.shape.CircleShape)
                .border(1.dp, palette.rule, if (palette.console) RoundedCornerShape(4.dp) else androidx.compose.foundation.shape.CircleShape)
                .clickable { scope.launch { if (list.firstVisibleItemIndex > 12) list.scrollToItem(0) else list.animateScrollToItem(0) } }
                .semantics { contentDescription = "Back to the newest panel" },
            contentAlignment = Alignment.Center,
        ) {
            Text("▼", fontSize = 14.sp, color = palette.surfaceInk)
        }
    }
}

/**
 * A strip's scroll state that follows a new panel. A list keyed by panel holds the panel in view where it is when a
 * newer one arrives beneath it, so the new one would land out of sight; it scrolls to the new one when the reader was
 * at the newest, and leaves a reader looking further back where they are. A panel arriving after the first glides in,
 * as on the desktop (the system's animator scale makes it instant when animations are off); the first lands at once.
 */
@Composable
private fun followNewest(newest: String?): androidx.compose.foundation.lazy.LazyListState {
    val list = rememberLazyListState()
    var seen by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(newest) {
        val arrived = seen != null
        seen = newest
        if (newest != null && list.firstVisibleItemIndex <= 1) {
            if (arrived) list.animateScrollToItem(0) else list.scrollToItem(0)
        }
    }
    return list
}

/**
 * Give the decisions June's art, and say which load they hold (0 until the first): the daemon's set over the base set
 * once the hello names where it is, the base set alone until then or without one.
 */
@Composable
internal fun rememberArt(link: Link, decisions: Decisions, avatar: Avatar): Int {
    var art by remember { mutableStateOf(0) }
    LaunchedEffect(decisions, avatar, link.avatarPath) {
        val daemon = avatar.daemonManifest(link.avatarPath)
        // Counted even when it fails, so her words still show.
        decisions.callOrNull("setArt", avatar.manifest, daemon)
        art++
    }
    return art
}

/** An agent's last reply read aloud: what its button does now, and doing it. */
internal class Aloud(val gesture: SpeechGesture, val press: () -> Unit)

/** Whose speech reads the agents' replies on a task's page. */
internal val LocalReader = androidx.compose.runtime.staticCompositionLocalOf<Link?> { null }

/** For TEXT, from the session KEY of CLANKER, "" without one. Null where nobody here can say it: June never does. */
internal fun aloud(link: Link?, key: String, text: String, harness: String, clanker: String): Aloud? {
    val voice = link?.speech ?: return null
    if (!voice.reads || text.isBlank() || link.voice.cast?.let { VoiceSync.of(it, clanker, harness) } == null) return null
    val gesture = voice.gesture("said:$key:${text.hashCode()}", true)
    return Aloud(gesture) { voice.read(gesture, text, harness, clanker) }
}

internal fun speechGesture(link: Link, id: String, bubble: Boolean = true): SpeechGesture? {
    val voice = link.speech
    if (!voice.supported || link.status !is LinkStatus.Linked) return null
    val item = link.shownItems.firstOrNull { it.id == id } ?: return null
    if (item.private || item.streaming || item.error.isNotEmpty() || item.text.isBlank()) return null
    return voice.gesture(id, bubble)
}

// Observe without consuming. Selection and links keep the entire pointer stream.
private fun Modifier.revealSpeech(balloon: String, label: String, reveal: () -> Unit) =
    semantics { onLongClick("Show Play $label") { reveal(); true } }.pointerInput(balloon) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            val cancelled = withTimeoutOrNull(viewConfiguration.longPressTimeoutMillis) {
                while (true) {
                    val change = awaitPointerEvent(PointerEventPass.Initial).changes.singleOrNull() ?: break
                    if (!change.pressed || (change.position - down.position).getDistance() > viewConfiguration.touchSlop) break
                }
                true
            }
            if (cancelled == null) reveal()
        }
    }

@Composable
private fun SpeechIcon(gesture: SpeechGesture, label: String, link: Link, palette: Style.Palette, modifier: Modifier, dismiss: () -> Unit) {
    // A held Stop must never turn into Play on completion or a change of output.
    key(gesture) {
        val action = gesture.action
        Canvas(modifier.size(48.dp).semantics { contentDescription = "$action $label" }
            .clickable(role = androidx.compose.ui.semantics.Role.Button, onClickLabel = "$action on " + link.speech.output) {
                dismiss()
                link.speech.replay(gesture)
            }) {
            drawCircle(palette.balloonLine, 13.dp.toPx())
            drawCircle(palette.balloon, 11.dp.toPx())
            val r = 5.dp.toPx()
            if (action == "Pause") {
                for (x in listOf(-r, r * .4f)) drawRect(palette.balloonInk, center + Offset(x, -r), Size(.6f * r, 2 * r))
            } else if (action == "Stop") drawRect(palette.balloonInk, center - Offset(r, r), Size(2 * r, 2 * r))
            else drawPath(Path().apply {
                moveTo(center.x - r * .7f, center.y - r * 1.2f)
                lineTo(center.x + r * 1.3f, center.y)
                lineTo(center.x - r * .7f, center.y + r * 1.2f)
                close()
            }, palette.balloonInk)
        }
    }
}

@Composable
private fun SpeechButtons(panel: JSONObject, link: Link, palette: Style.Palette) {
    val voice = link.speech
    if (!voice.supported || link.status !is LinkStatus.Linked) return
    val entries = panel.optJSONArray("speech") ?: return
    Row {
        for (i in 0 until entries.length()) {
            val entry = entries.getJSONObject(i)
            val id = entry.getString("id")
            // A clanker's, which only a phone that has voices of its own can say.
            if (entry.getString("label") == "report" && !voice.casting) continue
            val gesture = speechGesture(link, id, bubble = false) ?: continue
            // Replace the clickable when its meaning changes, cancelling any press still in progress.
            androidx.compose.runtime.key(gesture) {
                val action = gesture.action
                Text("$action " + entry.getString("label"), fontSize = 14.sp, color = palette.pageInk,
                    modifier = Modifier.clickable(role = androidx.compose.ui.semantics.Role.Button,
                        onClickLabel = "$action on " + voice.output) {
                        voice.replay(gesture)
                    }.padding(horizontal = 12.dp, vertical = 14.dp))
            }
        }
    }
}

/** A file's own sign: a solid page with its corner folded, and no box around it (desktop/FileCard.qml). */
@Composable
internal fun PageMark(tone: Color, modifier: Modifier = Modifier) = Canvas(modifier.size(14.dp, 18.dp)) {
    scale(density, density, pivot = Offset.Zero) {
        drawPath(path("M 1.5 0 L 7.5 0 L 7.5 6.5 L 14 6.5 L 14 16.5 L 12.5 18 L 1.5 18 L 0 16.5 L 0 1.5 Z"), tone)
        drawPath(path("M 9 0 L 14 5 L 9 5 Z"), tone)
    }
}
