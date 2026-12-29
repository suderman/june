package net.suderman.june

import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.io.ByteArrayOutputStream

/**
 * A picture or file waiting to go with the next message: pictures as base64 JPEG, files as they are. [key] names its
 * bytes in the draft folder (DraftStore). [sha1] is a picture's original file's checksum, taken from the bytes it was
 * shrunk from, for June's read-only Immich lookup; null when there was no original file to read (camera, screen).
 */
class Attachment(
    val name: String, val mimeType: String, val data: String, val thumb: Bitmap?, val mediaId: Long? = null,
    val key: String = java.util.UUID.randomUUID().toString(), val sha1: String? = null,
) {
    val picture get() = thumb != null
}

/**
 * The next message as it is being written: the words and what goes with them. Kept in the app's process rather than one
 * screen, so it survives the assistant sheet hiding while a picker or the camera shows, and the full screen shares it.
 * Limits are the daemon's (src/images.ts, src/inbox.ts), checked here so an attachment it would refuse never leaves.
 *
 * It is also the draft on disk (DraftStore, in filesDir/draft/), so an unsent message outlasts the process and a
 * reboot; it is never sent by itself, only by Send. Every screen that reads or adds to it calls [open] first, which
 * loads the saved draft once per process, so a share into a cold app adds to the saved draft rather than replacing it.
 * Changes are saved half a second after they stop, at once when Send empties it, and [flush] saves on leaving a screen.
 * The assistant sheet's screen offer is not part of it until Jon adds it.
 */
object Outbox {
    const val MAX_PICTURES = 10
    const val MAX_FILES = 10
    const val MAX_FILE_BYTES = 20L * 1024 * 1024
    const val MAX_BASE64 = 30L * 1024 * 1024
    /** Pictures go at most this long on their long side, as the screen offer does; the daemon fits them to the model. */
    private const val LONG_SIDE = 1568
    /** The largest original read whole to take its checksum; a bigger one is shrunk from its Uri without one. */
    private const val MAX_SOURCE_BYTES = 64L * 1024 * 1024
    private const val SAVE_DELAY_MS = 500L

    private var words by mutableStateOf("")
    var draft: String
        get() = words
        set(value) {
            if (value == words) return
            words = value
            changed()
        }
    var items by mutableStateOf(emptyList<Attachment>())
        private set
    /** Why something was not attached, until the next change. */
    var notice by mutableStateOf("")

    val pictures get() = items.filter { it.picture }
    val files get() = items.filterNot { it.picture }

    fun add(item: Attachment) {
        items = items + item
        // The bytes go once, before any index that names them: the writer runs one task at a time, in order.
        store?.let { s -> writer.execute { runCatching { s.put(item.key, Base64.decode(item.data, Base64.NO_WRAP)) }.onFailure { Log.w(TAG, "draft attachment not saved: $it") } } }
        changed()
    }

    fun remove(item: Attachment) {
        items = items - item
        notice = ""
        changed()
    }

    fun clear() {
        words = ""
        items = emptyList()
        notice = ""
        // Sent: gone from disk now, waiting a moment for it, so a restart cannot bring back what already went.
        flush()
    }

    private var gone = ""
    private var goneAt = 0L
    /**
     * Whether WORDS are only what was just sent, handed back: a field that loses the keyboard as it is cleared reports what
     * the keyboard still held. They would stand in the bar to be sent twice.
     */
    fun echo(words: String) = draft.isEmpty() && words.isNotEmpty() && words == gone && android.os.SystemClock.uptimeMillis() - goneAt < 1500

    /**
     * The outbox kept what Send took (TEXT and the attachments named by KEYS): those leave the draft, and anything typed
     * or added while it was being kept stays.
     */
    fun clearSent(text: String, keys: Set<String>) {
        gone = text; goneAt = android.os.SystemClock.uptimeMillis()
        val rest = when {
            words == text -> ""
            text.isNotEmpty() && words.startsWith(text) -> words.removePrefix(text).trimStart()
            else -> words
        }
        if (rest.isEmpty() && items.all { it.key in keys }) return clear()
        words = rest
        items = items.filterNot { it.key in keys }
        notice = ""
        changed()
    }

    /** Edit on a queued or failed message: its words and attachments come back into the draft, after what is there. */
    fun restore(text: String, attachments: List<Pair<QueuedFile, ByteArray>>) {
        for ((f, bytes) in attachments) add(Attachment(f.name, f.mimeType, Base64.encodeToString(bytes, Base64.NO_WRAP), if (f.picture) thumb(bytes) else null, sha1 = if (f.picture) f.sha1 else null))
        if (text.isNotEmpty()) draft = if (draft.isBlank()) text else "$draft\n$text"
    }

    /** Take only what was selected at the tap, even if another share arrives while June makes out the words. */
    internal fun chat(context: Context, screen: Screen?, voice: Boolean, used: () -> Unit): SendMessage {
        val app = context.applicationContext
        val selected = items
        val flags = Flags.list
        return { text, done ->
            val attachments = queued(selected)
            val shot = screen?.let { listOf(QueuedFile(java.util.UUID.randomUUID().toString(), "screen from ${it.app}", "image/jpeg", true) to Base64.decode(it.jpeg(), Base64.NO_WRAP)) }.orEmpty()
            // Pictures first, as the daemon numbers them, the screen after the ones Jon added.
            Delivery.send(app, "chat", answer(flags, text), attachments.filter { it.first.picture } + shot + attachments.filterNot { it.first.picture }, voice = voice) { error ->
                if (error == null) {
                    clearSent(if (voice) "" else text, selected.map { it.key }.toSet())
                    Flags.done(flags)
                    if (screen != null) used()
                }
                done(error)
            }
        }
    }

    private fun queued(selected: List<Attachment>): List<Pair<QueuedFile, ByteArray>> = selected.map { QueuedFile(it.key, it.name, it.mimeType, it.picture, if (it.picture) it.sha1 else null) to Base64.decode(it.data, Base64.NO_WRAP) }

    private var store: DraftStore? = null
    private val writer = java.util.concurrent.Executors.newSingleThreadExecutor()
    private val main = android.os.Handler(android.os.Looper.getMainLooper())
    private val later = Runnable { save() }

    /**
     * Loads the saved draft, once per process; call it on the main thread before reading or adding. Anything already
     * here (there should be nothing) goes after what was saved.
     */
    fun open(context: Context) {
        if (store != null) return
        val s = DraftStore(java.io.File(context.applicationContext.filesDir, "draft"))
        val saved = runCatching { s.load() }.onFailure { Log.w(TAG, "draft unreadable: $it") }.getOrNull() ?: DraftStore.Saved("", emptyList())
        store = s
        val restored = saved.files.mapNotNull { f ->
            runCatching {
                val bytes = s.bytes(f.key)
                Attachment(f.name, f.mimeType, Base64.encodeToString(bytes, Base64.NO_WRAP), if (f.picture) thumb(bytes) else null, f.mediaId, f.key, f.sha1)
            }.onFailure { Log.w(TAG, "draft attachment unreadable: $it") }.getOrNull()
        }
        val typed = words
        words = when {
            typed.isEmpty() -> saved.text
            saved.text.isEmpty() -> typed
            else -> "${saved.text}\n$typed"
        }
        val before = items
        items = restored + before
        before.forEach { item -> writer.execute { runCatching { s.put(item.key, Base64.decode(item.data, Base64.NO_WRAP)) } } }
        if (before.isNotEmpty() || typed.isNotEmpty()) changed()
        if (saved.text.isNotEmpty() || restored.isNotEmpty()) Log.i(TAG, "draft restored: ${saved.text.length} characters, ${restored.size} attachments")
    }

    /** Saves what is pending now, waiting a moment for it: on leaving a screen, when the process may not come back. */
    fun flush() {
        if (store == null) return
        main.removeCallbacks(later)
        val done = save() ?: return
        runCatching { done.get(2, java.util.concurrent.TimeUnit.SECONDS) }.onFailure { Log.w(TAG, "draft flush slow or failed: $it") }
    }

    private fun changed() {
        if (store == null) return
        main.removeCallbacks(later)
        main.postDelayed(later, SAVE_DELAY_MS)
    }

    /** Hands the draft as it is now to the writer, in order after any attachment being kept. */
    private fun save(): java.util.concurrent.Future<*>? {
        val s = store ?: return null
        main.removeCallbacks(later)
        val text = words
        val attached = items.map { DraftFile(it.key, it.name, it.mimeType, it.picture, it.mediaId, it.sha1) }
        return writer.submit { runCatching { s.save(text, attached) }.onFailure { Log.w(TAG, "draft not saved: $it") } }
    }

    /** The strip's small picture for a saved JPEG, as [picture] makes it. */
    private fun thumb(jpeg: ByteArray): Bitmap? {
        val full = android.graphics.BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size) ?: return null
        val t = 120f / maxOf(full.width, full.height)
        return Bitmap.createScaledBitmap(full, maxOf(1, (full.width * t).toInt()), maxOf(1, (full.height * t).toInt()), true)
    }

    /**
     * Read what a picker or the camera chose: pictures (any image Android can decode) as JPEG, everything else as a
     * file. Slow for big files, so call it off the main thread; returns the attachments and why any were refused.
     */
    fun read(context: Context, uris: List<Uri>, alreadyPictures: Int, alreadyFiles: Int, alreadyBase64: Long): Pair<List<Attachment>, List<String>> {
        val added = mutableListOf<Attachment>()
        val refused = mutableListOf<String>()
        var pictures = alreadyPictures
        var files = alreadyFiles
        var base64 = alreadyBase64
        for (uri in uris) {
            val (name, size) = describe(context, uri)
            val type = context.contentResolver.getType(uri) ?: "application/octet-stream"
            val isPicture = type.startsWith("image/")
            val why = when {
                isPicture && pictures >= MAX_PICTURES -> "at most $MAX_PICTURES pictures a message"
                !isPicture && files >= MAX_FILES -> "at most $MAX_FILES files a message"
                !isPicture && size != null && size > MAX_FILE_BYTES -> "over 20 MiB"
                else -> null
            }
            if (why != null) {
                refused.add("$name: $why")
                continue
            }
            val item = runCatching {
                if (isPicture) picture(context, uri, name)
                else context.contentResolver.openInputStream(uri)!!.use { it.readBytes() }
                    .takeIf { it.size <= MAX_FILE_BYTES }
                    ?.let { Attachment(name, type, Base64.encodeToString(it, Base64.NO_WRAP), null) }
            }.getOrNull()
            when {
                item == null -> refused.add(if (isPicture) "$name: could not be read" else "$name: over 20 MiB or unreadable")
                base64 + item.data.length > MAX_BASE64 -> refused.add("$name: one message carries at most 30 MiB of attachments")
                else -> {
                    base64 += item.data.length
                    if (isPicture) pictures++ else files++
                    added.add(item)
                }
            }
        }
        return added to refused
    }

    /** The base64 the attachments already waiting carry. */
    fun base64(): Long = items.sumOf { it.data.length.toLong() }

    /** A picture as JPEG at most LONG_SIDE on its long side, with a small thumbnail for the strip above the input. */
    fun picture(context: Context, uri: Uri, name: String, mediaId: Long? = null): Attachment {
        // The checksum and the picture come from one read of the original, so June's Immich lookup asks about exactly
        // the bytes that were shrunk (src/immich.ts). An original too big to hold is shrunk from its Uri, without one.
        val original = context.contentResolver.openInputStream(uri)?.use { DraftStore.readAtMost(it, MAX_SOURCE_BYTES) }
        val source = original?.let { ImageDecoder.createSource(java.nio.ByteBuffer.wrap(it)) } ?: ImageDecoder.createSource(context.contentResolver, uri)
        val bitmap = ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            val scale = minOf(1f, LONG_SIDE.toFloat() / maxOf(info.size.width, info.size.height))
            if (scale < 1f) decoder.setTargetSize((info.size.width * scale).toInt(), (info.size.height * scale).toInt())
        }
        return picture(bitmap, name, mediaId, original?.let { DraftStore.sha1(it) })
    }

    fun picture(bitmap: Bitmap, name: String, mediaId: Long? = null, sha1: String? = null): Attachment {
        val soft = if (bitmap.config == Bitmap.Config.HARDWARE) bitmap.copy(Bitmap.Config.ARGB_8888, false) else bitmap
        val scale = minOf(1f, LONG_SIDE.toFloat() / maxOf(soft.width, soft.height))
        val sized = if (scale < 1f) Bitmap.createScaledBitmap(soft, (soft.width * scale).toInt(), (soft.height * scale).toInt(), true) else soft
        val out = ByteArrayOutputStream()
        sized.compress(Bitmap.CompressFormat.JPEG, 82, out)
        val t = 120f / maxOf(sized.width, sized.height)
        val thumb = Bitmap.createScaledBitmap(sized, maxOf(1, (sized.width * t).toInt()), maxOf(1, (sized.height * t).toInt()), true)
        return Attachment(name, "image/jpeg", Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP), thumb, mediaId, sha1 = sha1)
    }

    private fun describe(context: Context, uri: Uri): Pair<String, Long?> {
        var name = uri.lastPathSegment ?: "file"
        var size: Long? = null
        runCatching {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    c.getString(0)?.let { name = it }
                    if (!c.isNull(1)) size = c.getLong(1)
                }
            }
        }
        return name to size
    }
}

/**
 * The share sheet's "June": shared images, files, or text go into [Outbox] and June opens on the chat tab ready to
 * review and send.
 */
class ChatShareActivity : androidx.activity.ComponentActivity() {
    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null) return finish()
        val uris = when (intent.action) {
            android.content.Intent.ACTION_SEND -> listOfNotNull(intent.getParcelableExtra(android.content.Intent.EXTRA_STREAM, Uri::class.java))
            android.content.Intent.ACTION_SEND_MULTIPLE -> intent.getParcelableArrayListExtra(android.content.Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
            else -> emptyList()
        }
        val text = intent.getStringExtra(android.content.Intent.EXTRA_TEXT)?.takeIf { it.isNotBlank() }
        if (uris.isEmpty() && text == null) return finish()
        // A share can start the app cold: the saved draft loads first, so what is shared is added to it.
        Outbox.open(this)
        val alreadyPictures = Outbox.pictures.size
        val alreadyFiles = Outbox.files.size
        val alreadyBase64 = Outbox.base64()
        Thread {
            val (added, refused) = if (uris.isNotEmpty()) Outbox.read(this, uris, alreadyPictures, alreadyFiles, alreadyBase64) else emptyList<Attachment>() to emptyList()
            runOnUiThread {
                for (item in added) Outbox.add(item)
                if (refused.isNotEmpty()) Outbox.notice = refused.joinToString("; ")
                if (text != null) Outbox.draft = if (Outbox.draft.isBlank()) text else "${Outbox.draft}\n$text"
                startActivity(
                    android.content.Intent(android.content.Intent.ACTION_VIEW, Uri.parse("june://chat")).setClass(this, ConversationActivity::class.java)
                        .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK or android.content.Intent.FLAG_ACTIVITY_SINGLE_TOP or android.content.Intent.FLAG_ACTIVITY_CLEAR_TOP),
                )
                finish()
            }
        }.start()
    }
}
