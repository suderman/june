package net.suderman.june

import android.content.Context
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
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
internal fun MediaThumbs(refs: List<JSONObject>, modifier: Modifier = Modifier) {
    val media = LocalTaskMedia.current ?: return
    if (refs.isEmpty()) return
    val set = remember(media, refs.joinToString("\n") { it.optString("path") }) { refs.map(media::previewing) }
    FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        set.forEachIndexed { i, m -> Thumb(media, m) { media.show(set, i) } }
    }
}

@Composable
private fun Thumb(media: TaskMedia, m: Previewing, onClick: () -> Unit) {
    val p = LocalPalette.current
    val still = m.kind == "picture" || m.kind == "pdf"
    // Null while asking, then the picture, or none.
    val got by produceState<List<ImageBitmap>?>(null, media, m.path) { if (still) value = listOfNotNull(media.thumb(m)) }
    if (got?.isEmpty() == true) return
    val shape = p.corner(6.dp)
    Column(Modifier.width(112.dp).semantics { role = Role.Button; contentDescription = "${m.kind} ${m.name}" }.clickable(onClick = onClick)) {
        Box(
            Modifier.width(112.dp).height(84.dp).clip(shape).background(if (m.kind == "pdf") Color.White else p.muted.copy(alpha = 0.15f)).border(1.dp, p.muted.copy(alpha = 0.5f), shape),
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
    Dialog(close, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) { Preview(set, at, attachments, close) }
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
