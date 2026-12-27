package net.suderman.june

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.concurrent.ConcurrentHashMap

/**
 * An attachment of a queued message: its bytes are in the entry's own folder, named by [key]. [sha1] is a picture's
 * original file's checksum (DraftFile), sent as `imageSources` to a daemon that lists `image-sources`.
 */
data class QueuedFile(val key: String, val name: String, val mimeType: String, val picture: Boolean, val sha1: String? = null)

/**
 * One message or widget capture waiting for June, or delivered (see "Offline clients" in docs/interfaces.org). [id] is
 * the submit's requestId on every attempt, made once. [writtenAt] and [writtenZone] are when and where Jon pressed Send
 * or Add; [boot] and [elapsed] are the phone's boot count and monotonic clock then, so a later attempt in the same boot
 * can say how long ago that was without trusting the wall clock. [state] is queued, sending, accepted (delivered, words
 * kept until the conversation shows them), failed (refused, with [error]) or done (a tombstone without words). A
 * capture from the desk carries [where], what the desk showed ("the desk, open lens: WORK"), for June to place it. [voice] is
 * a message Jon spoke (Dictation.kt), which June may answer in words made to be heard.
 */
data class QueuedEntry(
    val id: String,
    val kind: String,
    val text: String,
    val files: List<QueuedFile> = emptyList(),
    val writtenAt: Long,
    val writtenZone: String = "",
    val boot: Int = -1,
    val elapsed: Long = -1,
    val whenBusy: String = "steer",
    val state: String = QUEUED,
    val attempts: Int = 0,
    val error: String = "",
    val deliveredAt: Long = 0,
    val submissionId: Long = 0,
    val doneAt: Long = 0,
    val where: String = "",
    val voice: Boolean = false,
) {
    val waiting get() = state == QUEUED || state == SENDING

    companion object {
        const val QUEUED = "queued"
        const val SENDING = "sending"
        const val ACCEPTED = "accepted"
        const val FAILED = "failed"
        const val DONE = "done"
    }
}

/** When a message was written, by the phone's clocks at Send. */
data class WrittenClock(val at: Long, val zone: String, val boot: Int, val elapsed: Long)

/** The phone's clocks as an attempt goes. */
data class SendingClock(val now: Long, val boot: Int, val elapsed: Long)

/** How one attempt ended (see [Exchange]). */
sealed interface Outcome {
    /** June admitted it: the daemon's submission. */
    data class Accepted(val submissionId: Long) : Outcome
    /** The daemon refused this message, and says why; it waits for Jon. */
    data class Failed(val reason: String) : Outcome
    /** The daemon refused this phone's pairing: delivery pauses until the pairing changes. Nothing is lost. */
    data class Refused(val reason: String) : Outcome
    /** No answer: out of reach, dropped or out of time. It goes again with the same id. */
    data class Unreachable(val reason: String) : Outcome
}

/**
 * The phone's outbox on disk (filesDir/outbox/): what Jon sent or captured and June has not yet shown, in the order he
 * sent it. queue.json lists the entries; each entry's attachment bytes are in a folder named by its id, written before
 * the list names them. Every write goes to a temporary file renamed into place, so a crash leaves the old list or the
 * new one. Each change to the list is a short step under a lock (this process's, and a file lock beside the list), never
 * held across a network call; the send itself is single-flight elsewhere (Delivery.kt). Plain JVM, so it is tested off
 * the phone against the shared fixtures in src/test/resources/outbox-contract.json.
 */
class SendQueue(private val dir: File) {
    private val index get() = File(dir, "queue.json")
    private val key = dir.absoluteFile.normalize().path
    private val lock: Any = LOCKS.computeIfAbsent(key) { Any() }
    /** Ids this process has handed out by [next] and not yet settled: a sending entry not among them was left by a crash. */
    private val flying: MutableSet<String> = FLYING.computeIfAbsent(key) { ConcurrentHashMap.newKeySet() }

    private class Saved(val entries: List<QueuedEntry>, val refused: String)

    /** Every entry, oldest first, tombstones included. */
    fun entries(): List<QueuedEntry> = locked { read().entries }

    /** The token hash the daemon refused, or "" while delivery may go on. */
    fun refused(): String = locked { read().refused }

    /**
     * Keeps a new message before anything else happens to it: its attachments' bytes into its own folder, then the list.
     * Throws when it could not be kept, leaving nothing behind, so the caller keeps the draft.
     */
    fun add(id: String, kind: String, text: String, attachments: List<Pair<QueuedFile, ByteArray>>, written: WrittenClock, whenBusy: String = if (kind == "capture") "followUp" else "steer", where: String = "", voice: Boolean = false): QueuedEntry {
        require(valid(id)) { "bad id" }
        require(kind == "chat" || kind == "capture") { "bad kind" }
        require(kind == "chat" || attachments.isEmpty()) { "a capture is text only" }
        val folder = File(dir, id)
        // Checked before any byte is written, so a repeated id can never overwrite what the first entry keeps.
        check(!folder.exists() && locked { read().entries.none { it.id == id } }) { "id already queued" }
        try {
            if (attachments.isNotEmpty()) {
                folder.mkdirs()
                for ((file, bytes) in attachments) {
                    require(DraftStore.valid(file.key)) { "bad key" }
                    write(File(folder, file.key), bytes)
                }
            }
            val entry = QueuedEntry(id, kind, text, attachments.map { it.first }, written.at, written.zone, written.boot, written.elapsed, whenBusy, where = if (kind == "capture") where.take(WHERE_MAX) else "", voice = voice)
            change { entries -> if (entries.any { it.id == id }) error("id already queued") else entries + entry }
            return entry
        } catch (e: Throwable) {
            if (runCatching { locked { read().entries.none { it.id == id } } }.getOrDefault(true)) folder.deleteRecursively()
            throw e
        }
    }

    /**
     * The next entry to send, marked sending: the oldest queued one, or one a crash or a killed process left sending.
     * Failed and delivered entries are passed over, so one refused picture never holds up what was sent after it, and so
     * is one this process already has on its way. Null when nothing waits or the pairing was refused.
     */
    fun next(): QueuedEntry? = locked {
        val saved = read()
        if (saved.refused.isNotEmpty()) return@locked null
        val i = saved.entries.indexOfFirst { it.waiting && it.id !in flying }
        if (i < 0) return@locked null
        val entry = saved.entries[i].copy(state = QueuedEntry.SENDING, attempts = saved.entries[i].attempts + 1)
        save(Saved(saved.entries.toMutableList().apply { set(i, entry) }, saved.refused))
        flying += entry.id
        entry
    }

    /** For tests: this process forgets what it had on its way, as a new process would. */
    internal fun crashed() = flying.clear()

    /**
     * Sends what waits, oldest first, through SEND (one attempt, blocking), until nothing waits, June is out of reach
     * (the next would fail too, so the pass ends and backs off) or the pairing was refused.
     */
    fun deliver(now: () -> Long, tokenHash: String = "", send: (QueuedEntry) -> Outcome) {
        while (true) {
            val entry = next() ?: return
            // A send that threw went nowhere certain: it goes again, under the same id.
            val outcome = try { send(entry) } catch (e: Exception) { Outcome.Unreachable("not sent: $e") }
            settle(entry.id, outcome, now(), tokenHash)
            if (outcome is Outcome.Unreachable || outcome is Outcome.Refused) return
        }
    }

    /** What an attempt came to, for the entry that went. */
    fun settle(id: String, outcome: Outcome, now: Long, tokenHash: String = "") = locked {
        flying -= id
        val saved = read()
        val entries = saved.entries.map { e ->
            if (e.id != id || e.state != QueuedEntry.SENDING) e
            else when (outcome) {
                is Outcome.Accepted -> e.copy(state = QueuedEntry.ACCEPTED, deliveredAt = now, submissionId = outcome.submissionId, error = "")
                is Outcome.Failed -> e.copy(state = QueuedEntry.FAILED, error = outcome.reason)
                is Outcome.Refused -> e.copy(state = QueuedEntry.QUEUED, error = outcome.reason)
                is Outcome.Unreachable -> e.copy(state = QueuedEntry.QUEUED, error = outcome.reason)
            }
        }
        save(Saved(entries, if (outcome is Outcome.Refused) tokenHash.ifEmpty { "refused" } else saved.refused))
    }

    /** The pairing changed or the daemon said hello again: delivery may go on. */
    fun resume() = locked {
        val saved = read()
        if (saved.refused.isNotEmpty()) save(Saved(saved.entries, ""))
    }

    /**
     * The conversation shows these request ids (the folded user items' `ref`): June has them, so their entries lose
     * their words and attachments and stay as tombstones. That holds for one delivered, one whose answer has not come
     * back yet (its settle then finds it done and leaves it), and one waiting to go again after a lost answer. A
     * refused one never reached the conversation. True when anything changed.
     */
    fun folded(refs: Set<String>, now: Long): Boolean = locked {
        val saved = read()
        var moved = false
        val entries = saved.entries.map { e ->
            if (e.id in refs && (e.state == QueuedEntry.ACCEPTED || e.waiting)) {
                moved = true
                tombstone(e, now).let { if (it.deliveredAt == 0L) it.copy(deliveredAt = now) else it }
            } else e
        }
        if (moved) save(Saved(entries, saved.refused))
        moved
    }

    /** A failed entry goes again with the same id, after what already waits. False when it is not failed. */
    fun retry(id: String): Boolean = locked {
        val saved = read()
        val e = saved.entries.find { it.id == id }?.takeIf { it.state == QueuedEntry.FAILED } ?: return@locked false
        save(Saved(saved.entries.filter { it.id != id } + e.copy(state = QueuedEntry.QUEUED, error = ""), saved.refused))
        true
    }

    /**
     * Takes a queued or failed entry out of the queue with its attachments' bytes, for Edit (back to the draft, to go
     * later with a new id) or Delete. Null for one on its way or delivered, which can no longer be called back.
     */
    fun take(id: String): Pair<QueuedEntry, List<Pair<QueuedFile, ByteArray>>>? {
        val (entry, bytes) = locked {
            val saved = read()
            val e = saved.entries.find { it.id == id }?.takeIf { it.state == QueuedEntry.QUEUED || it.state == QueuedEntry.FAILED } ?: return@locked null
            val bytes = e.files.mapNotNull { f -> runCatching { f to bytes(e, f) }.getOrNull() }
            save(Saved(saved.entries.filter { it.id != id }, saved.refused))
            e to bytes
        } ?: return null
        File(dir, id).deleteRecursively()
        return entry to bytes
    }

    fun bytes(entry: QueuedEntry, file: QueuedFile): ByteArray = File(File(dir, entry.id), file.key).readBytes()

    /**
     * Housekeeping: a delivered entry the conversation never showed here (sent from the widget, read on another day)
     * loses its words a day after delivery; tombstones go after a week; folders no entry names, and temporary files a
     * crash left, are removed once old enough that no [add] can still be writing them.
     */
    fun tidy(now: Long) {
        val names = locked {
            val saved = read()
            val entries = saved.entries.mapNotNull { e ->
                when {
                    e.state == QueuedEntry.DONE && now - e.doneAt > TOMBSTONE_MS -> null
                    e.state == QueuedEntry.ACCEPTED && now - e.deliveredAt > DELIVERED_MS -> tombstone(e, now)
                    else -> e
                }
            }
            if (entries != saved.entries) save(Saved(entries, saved.refused))
            entries.filter { it.state != QueuedEntry.DONE && it.files.isNotEmpty() }.map { it.id }.toSet()
        }
        dir.listFiles()?.forEach { f ->
            val stale = now - f.lastModified() > ORPHAN_MS
            when {
                f.name.startsWith(".tmp") && stale -> f.delete()
                f.isDirectory && f.name !in names && stale -> f.deleteRecursively()
            }
        }
    }

    private fun tombstone(e: QueuedEntry, now: Long): QueuedEntry {
        File(dir, e.id).deleteRecursively()
        return e.copy(state = QueuedEntry.DONE, text = "", files = emptyList(), error = "", doneAt = now)
    }

    private fun change(edit: (List<QueuedEntry>) -> List<QueuedEntry>) = locked {
        val saved = read()
        save(Saved(edit(saved.entries), saved.refused))
    }

    /** Runs a short step under this process's lock and the file lock beside the list. */
    private fun <T> locked(step: () -> T): T = synchronized(lock) {
        dir.mkdirs()
        RandomAccessFile(File(dir, ".lock"), "rw").use { raf -> raf.channel.lock().use { step() } }
    }

    /**
     * The list as it is on disk; none yet, or a damaged one, is empty. A list a newer app wrote throws, so nothing here
     * overwrites it: after a downgrade its entries wait for that app to come back rather than being lost.
     */
    private fun read(): Saved {
        val o = runCatching { JSONObject(index.readText()) }.getOrNull() ?: return Saved(emptyList(), "")
        if (o.optInt("v") > VERSION) throw IllegalStateException("the outbox was written by a newer June")
        return parse(o)
    }

    private fun save(saved: Saved) {
        if (saved.entries.isEmpty() && saved.refused.isEmpty()) index.delete()
        else write(index, json(saved.entries, saved.refused).toByteArray())
    }

    private fun write(target: File, bytes: ByteArray) {
        target.parentFile?.mkdirs()
        val tmp = File.createTempFile(".tmp", null, target.parentFile)
        try {
            java.io.FileOutputStream(tmp).use { out ->
                out.write(bytes)
                out.fd.sync()
            }
            Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
        } finally {
            tmp.delete()
        }
    }

    companion object {
        const val VERSION = 1
        /** A message received more than this after it was written is late (src/written.ts LATE_MS). */
        const val LATE_MS = 2 * 60_000L
        const val DELIVERED_MS = 24 * 3_600_000L
        const val TOMBSTONE_MS = 7 * 24 * 3_600_000L
        private const val ORPHAN_MS = 10 * 60_000L
        private val ID = Regex("^out-[A-Za-z0-9-]{1,64}$")
        private val ZONE = Regex("^[A-Za-z0-9_+\\-/]{1,64}$")
        private val LOCKS = ConcurrentHashMap<String, Any>()
        private val FLYING = ConcurrentHashMap<String, MutableSet<String>>()

        fun valid(id: String) = ID.matches(id)

        fun newId() = "out-${java.util.UUID.randomUUID()}"

        /** The longest "where" a capture keeps, as desktop/outbox.mjs WHERE_MAX. */
        const val WHERE_MAX = 120

        private fun json(entries: List<QueuedEntry>, refused: String): String = JSONObject()
            .put("v", VERSION)
            .apply { if (refused.isNotEmpty()) put("refused", refused) }
            .put("entries", JSONArray(entries.map(::entryJson)))
            .toString()

        fun entryJson(e: QueuedEntry): JSONObject = JSONObject()
            .put("v", VERSION).put("id", e.id).put("kind", e.kind).put("text", e.text)
            .put("files", JSONArray(e.files.map { f ->
                JSONObject().put("key", f.key).put("name", f.name).put("mimeType", f.mimeType).put("picture", f.picture)
                    .apply { if (f.picture) DraftStore.sha1(f.sha1)?.let { put("sha1", it) } }
            }))
            .put("writtenAt", e.writtenAt).put("writtenZone", e.writtenZone).put("boot", e.boot).put("elapsed", e.elapsed)
            .put("whenBusy", e.whenBusy).put("state", e.state).put("attempts", e.attempts).put("error", e.error)
            .put("deliveredAt", e.deliveredAt).put("submissionId", e.submissionId).put("doneAt", e.doneAt)
            .apply { if (e.kind == "capture" && e.where.isNotEmpty()) put("where", e.where) }
            .apply { if (e.voice) put("voice", true) }

        fun entryOf(o: JSONObject): QueuedEntry? {
            val id = o.optString("id")
            val kind = o.optString("kind")
            if (!valid(id) || (kind != "chat" && kind != "capture")) return null
            val state = o.optString("state", QueuedEntry.QUEUED).takeIf { it in STATES } ?: return null
            val files = o.optJSONArray("files") ?: JSONArray()
            return QueuedEntry(
                id, kind, o.optString("text"),
                (0 until files.length()).mapNotNull { i ->
                    val f = files.optJSONObject(i) ?: return@mapNotNull null
                    val key = f.optString("key")
                    val picture = f.optBoolean("picture")
                    if (!DraftStore.valid(key)) null else QueuedFile(key, f.optString("name", "file"), f.optString("mimeType", "application/octet-stream"), picture,
                        if (picture) DraftStore.sha1(f.optString("sha1")) else null)
                },
                o.optLong("writtenAt"), o.optString("writtenZone"), o.optInt("boot", -1), o.optLong("elapsed", -1),
                o.optString("whenBusy", "steer").takeIf { it == "steer" || it == "followUp" } ?: "followUp",
                state, o.optInt("attempts"), o.optString("error"), o.optLong("deliveredAt"), o.optLong("submissionId"), o.optLong("doneAt"),
                if (kind == "capture") o.optString("where").take(WHERE_MAX) else "",
                o.optBoolean("voice"),
            )
        }

        private val STATES = setOf(QueuedEntry.QUEUED, QueuedEntry.SENDING, QueuedEntry.ACCEPTED, QueuedEntry.FAILED, QueuedEntry.DONE)

        private fun parse(o: JSONObject): Saved {
            val list = o.optJSONArray("entries") ?: JSONArray()
            return Saved((0 until list.length()).mapNotNull { list.optJSONObject(it)?.let(::entryOf) }, o.optString("refused"))
        }

        /** How long ago the message was written, by the monotonic clock when the phone has not restarted since; else null. */
        fun age(entry: QueuedEntry, clock: SendingClock): Long? =
            if (entry.boot >= 0 && entry.boot == clock.boot && entry.elapsed >= 0 && clock.elapsed >= entry.elapsed) clock.elapsed - entry.elapsed else null

        /**
         * The submit for an attempt (src/protocol.ts Request): the same requestId every time; a capture in its own form
         * when the daemon's hello lists `capture`, else in today's words so an older daemon still files a TODO; the
         * written time, the sending time and, within one boot, the age when it lists `written`. A message that waited
         * past [LATE_MS] queues behind a busy June rather than steering her. [data] reads an attachment's bytes.
         */
        fun frame(entry: QueuedEntry, features: Set<String>, clock: SendingClock, data: (QueuedFile) -> ByteArray): JSONObject {
            val capture = entry.kind == "capture"
            val clean = capture && "capture" in features
            val age = age(entry, clock)
            val late = (age ?: (clock.now - entry.writtenAt)) > LATE_MS
            val request = JSONObject()
                .put("op", "submit").put("requestId", entry.id).put("source", "app")
                .put("text", if (capture && !clean) "Add a TODO for me: ${entry.text}" else entry.text)
                .put("whenBusy", if (capture || late) "followUp" else entry.whenBusy)
            if (entry.voice) request.put("voice", true)
            if (clean) {
                request.put("kind", "capture")
                if (entry.where.isNotEmpty()) request.put("where", entry.where)
            }
            if ("written" in features) {
                request.put("writtenAt", entry.writtenAt).put("sendingAt", clock.now)
                if (ZONE.matches(entry.writtenZone)) request.put("writtenZone", entry.writtenZone)
                if (age != null) request.put("age", age)
            }
            val b64 = java.util.Base64.getEncoder()
            val pictures = entry.files.filter { it.picture }
            val files = entry.files.filterNot { it.picture }
            if (pictures.isNotEmpty()) request.put("images", JSONArray(pictures.map { JSONObject().put("type", "image").put("data", b64.encodeToString(data(it))).put("mimeType", it.mimeType) }))
            // Each picture's original checksum, in the same order, only to a daemon that reads it and only when one is known.
            val sources = pictures.map { DraftStore.sha1(it.sha1) }
            if ("image-sources" in features && sources.any { it != null }) request.put("imageSources", JSONArray(sources.map { s -> s?.let { JSONObject().put("sha1", it) } ?: JSONObject.NULL }))
            if (files.isNotEmpty()) request.put("files", JSONArray(files.map { JSONObject().put("name", it.name).put("mimeType", it.mimeType).put("data", b64.encodeToString(data(it))) }))
            return request
        }
    }
}

/**
 * One short exchange with the daemon, as frames come in (DaemonCall.kt drives it over a WebSocket): hello, then the
 * request [build] makes from the hello's features, then its answer. Plain JVM, so the shared fixtures can feed it frames.
 * Only an error frame with `code: "unauthorized"` is a refused pairing; a close (4401 included, which the daemon also
 * uses for a slow hello or an unreadable device file), a failure or no answer is out of reach.
 */
class Exchange(
    private val requestId: String,
    private val helloId: String,
    /** The largest frame the connection takes, in UTF-8 bytes: OkHttp refuses more than 16 MiB queued at once. */
    private val maxFrame: Long = MAX_FRAME,
    private val build: (Set<String>) -> JSONObject?,
) {
    /** The hello's features, once it came. */
    var features: Set<String> = emptySet()
        private set
    /** The outcome, once there is one; the answer frame itself in [answer]. */
    var outcome: Outcome? = null
        private set
    var answer: JSONObject? = null
        private set

    /**
     * A frame from the daemon; returns the text of a frame to send, if any. A submit too big for the connection fails
     * here for good, so it is passed over and offered for Edit or Delete instead of holding up everything after it.
     */
    fun receive(reply: JSONObject): String? {
        if (outcome != null) return null
        val type = reply.optString("type")
        val id = reply.optString("requestId")
        return when {
            type == "error" && reply.optString("code") == "unauthorized" -> { outcome = Outcome.Refused(reply.optString("message", "not paired")); null }
            type == "hello" -> {
                val list = reply.optJSONArray("features") ?: JSONArray()
                features = (0 until list.length()).map { list.optString(it) }.toSet()
                // An attachment gone from the phone fails here for good, rather than being tried again and again.
                val request = try { build(features) } catch (e: Exception) { outcome = Outcome.Failed("not readable on this phone: ${e.message ?: e}"); return null }
                if (request == null) {
                    outcome = Outcome.Unreachable("nothing to send")
                    return null
                }
                val text = request.put("requestId", requestId).toString()
                val size = utf8(text)
                if (size > maxFrame) {
                    outcome = Outcome.Failed("too big to send: %.1f MiB with its attachments, over the %.0f MiB a message can be".format(size / MIB, maxFrame / MIB))
                    return null
                }
                text
            }
            id == requestId && type == "error" -> { answer = reply; outcome = Outcome.Failed(reply.optString("message", "refused")); null }
            id == requestId && type == "accepted" -> { answer = reply; outcome = Outcome.Accepted(reply.optLong("submissionId")); null }
            // Any other answer, to a request that is not a submit (the agenda, a task edit).
            id == requestId && type != "settled" -> { answer = reply; outcome = Outcome.Accepted(0); null }
            type == "error" && id == helloId -> { outcome = Outcome.Unreachable(reply.optString("message", "hello refused")); null }
            else -> null
        }
    }

    /** The connection closed or failed before an answer. */
    fun ended(reason: String) {
        if (outcome == null) outcome = Outcome.Unreachable(reason)
    }

    companion object {
        private const val MIB = 1024.0 * 1024.0
        /** OkHttp's RealWebSocket.MAX_QUEUE_SIZE (16 MiB), less room for the hello still queued and the frame's header. */
        const val MAX_FRAME = 16L * 1024 * 1024 - 64 * 1024

        /** The length of TEXT in UTF-8, as it goes on the wire, without encoding a copy of it. */
        fun utf8(text: String): Long {
            var n = 0L
            var i = 0
            while (i < text.length) {
                val c = text[i]
                n += when {
                    c.code < 0x80 -> 1
                    c.code < 0x800 -> 2
                    Character.isHighSurrogate(c) && i + 1 < text.length && Character.isLowSurrogate(text[i + 1]) -> { i++; 4 }
                    else -> 3
                }
                i++
            }
            return n
        }
    }
}

/**
 * What Jon's words in the chat ask for, as desktop/strip.mjs readInput reads them: nothing, a command (/stop, /compact,
 * /status, /reload, /help), a refusal shown in place (/new), or a message. Commands never queue: one delivered hours
 * late could stop an unrelated run, so offline they need a connection. Checked against the desktop by the shared fixtures.
 */
sealed interface ChatInput {
    data object Empty : ChatInput
    data class Command(val name: String, val args: String) : ChatInput
    data class Refuse(val message: String) : ChatInput
    data class Submit(val text: String) : ChatInput

    companion object {
        private val COMMANDS = setOf("stop", "compact", "status", "reload", "help")

        /**
         * JavaScript's white space and line terminators, which its `\s` and `trim()` mean, so the phone splits words as
         * the desktop does. Written out, not as a regular expression: Android's ICU refuses Java's Unicode character class flag at
         * run time, which crashed Send, and its plain `\s` is not JavaScript's.
         */
        private fun space(c: Char) = when (c) {
            '\t', '\n', '\u000B', '\u000C', '\r', ' ', '\u00A0', '\u1680', '\u2028', '\u2029', '\u202F', '\u205F', '\u3000', '\uFEFF' -> true
            else -> c in '\u2000'..'\u200A'
        }

        fun read(text: String): ChatInput {
            val trimmed = text.trim(::space)
            if (trimmed.isEmpty()) return Empty
            // /name, then the end or white space and the arguments (desktop/strip.mjs: /^\/([a-z]+)(?:\s+([\s\S]*))?$/).
            if (trimmed[0] == '/') {
                var end = 1
                while (end < trimmed.length && trimmed[end] in 'a'..'z') end++
                val name = trimmed.substring(1, end)
                if (name.isNotEmpty() && (end == trimmed.length || space(trimmed[end]))) {
                    if (name == "new") return Refuse("/new belongs to the terminal; the desktop client keeps the one conversation.")
                    if (name in COMMANDS) return Command(name, trimmed.substring(end).trim(::space))
                }
            }
            return Submit(text)
        }
    }
}

/**
 * The order of the steps around a change to the outbox, kept apart from Android so it is tested: the change; then, if
 * it changed anything, the steps that tell background delivery and the widget (each may fail, logged, without
 * stopping the rest); then the caller's callback, whatever happened; then the pass. So the job is set before a screen
 * can close on the callback, and a failing scheduler or widget never leaves the caller waiting or the message unsent.
 */
object OutboxSteps {
    fun run(change: () -> Boolean, arrange: List<() -> Unit>, done: (Result<Boolean>) -> Unit, after: () -> Unit, log: (String) -> Unit) {
        val result = runCatching(change)
        val changed = result.getOrDefault(false)
        if (changed) for (step in arrange) runCatching(step).onFailure { log("outbox: not arranged: $it") }
        runCatching { done(result) }.onFailure { log("outbox: callback failed: $it") }
        if (changed) runCatching(after).onFailure { log("outbox: pass not started: $it") }
    }

    /**
     * Which pairing a refusal was for: the address and the token together, so a corrected address or the same token
     * saved again is a new chance. Not the token itself.
     */
    fun pairingHash(url: String, token: String): String =
        java.security.MessageDigest.getInstance("SHA-256").digest("${url.trim()}\n${token.trim()}".toByteArray()).take(12).joinToString("") { "%02x".format(it) }
}

/** How a command on the live link ended: the daemon's reply, its refusal, or the link gone before either. */
sealed interface CommandResult {
    data class Done(val text: String) : CommandResult
    data class Refused(val message: String) : CommandResult
    /** The link ended first: the command may or may not have reached June. */
    data object Dropped : CommandResult
    /** The phone lost its network while the command waited: it needs a connection, and is not sent again. */
    data object NoNetwork : CommandResult
}

/**
 * A command (/status, /stop and the like) on the live link, from Send to the daemon's answer. A command never queues,
 * and a link the phone still calls linked is not proof the command left: a socket can outlive its network, and
 * WebSocket.send only puts the frame in a local buffer. So a command goes only while the link is up and the phone has
 * a usable network, one at a time, and Send keeps the words until the daemon's reply or error for that request id;
 * the link ending first (Link's own ping notices a dead socket) says it may not have arrived. Plain JVM, so it is
 * tested off the phone.
 */
class CommandGate {
    enum class Start { SENT, NO_CONNECTION, BUSY }

    private var pending: Pair<String, (CommandResult) -> Unit>? = null
    val busy get() = pending != null

    /** Sends through SEND (the frame with ID) when it may go; DONE gets how it ended. Nothing is sent otherwise. */
    fun send(id: String, linked: Boolean, network: Boolean, send: () -> Boolean, done: (CommandResult) -> Unit): Start {
        if (pending != null) return Start.BUSY
        if (!linked || !network) return Start.NO_CONNECTION
        pending = id to done
        if (!send()) {
            pending = null
            return Start.NO_CONNECTION
        }
        return Start.SENT
    }

    /** A frame on the link: true when it answered the waiting command. */
    fun receive(reply: JSONObject): Boolean {
        val (id, done) = pending ?: return false
        if (reply.optString("requestId") != id) return false
        val result = when (reply.optString("type")) {
            "reply" -> CommandResult.Done(reply.optString("text"))
            "error" -> CommandResult.Refused(reply.optString("message", "refused"))
            else -> return false
        }
        pending = null
        done(result)
        return true
    }

    /** The link ended or closed with a command waiting. */
    fun ended() = settle(CommandResult.Dropped)

    /**
     * The phone's default network went away (Link's network callback), which a socket learns only much later: a
     * command still waiting is settled now as needing a connection, never left saying it waits for June.
     */
    fun networkLost() = settle(CommandResult.NoNetwork)

    private fun settle(result: CommandResult) {
        val (_, done) = pending ?: return
        pending = null
        done(result)
    }

    companion object {
        /** What the chat says while /NAME waits: nothing claims it was sent, since only the daemon's answer shows that. */
        fun waiting(name: String) = "/$name: waiting for June to answer"

        /** What the chat says when /NAME could not start, or how it ended; null when the answer itself is the news. */
        fun notice(name: String, start: Start): String? = when (start) {
            Start.SENT -> waiting(name)
            Start.BUSY -> "wait for the last command's answer"
            Start.NO_CONNECTION -> "/$name needs a connection"
        }

        fun notice(name: String, result: CommandResult): String? = when (result) {
            is CommandResult.Done -> null
            is CommandResult.Refused -> result.message
            CommandResult.NoNetwork -> "/$name needs a connection: the network went away before June answered. Send it again once connected."
            CommandResult.Dropped -> "/$name may not have reached June: the connection dropped. Send it again once connected."
        }
    }
}

/**
 * The phone's own networks (Wi-Fi, mobile; never a VPN) as one registration of Android's callback reports them
 * (Link.kt), on the main looper. A VPN such as Tailscale is every app's default network and stays up when Wi-Fi and
 * mobile data go, so the default network says nothing about reaching June; what the VPN runs over does. The phone is
 * offline when the last of its own networks is lost, so a handoff in either order, with another network up, is no
 * loss. Each registration is a TOKEN: anything a closed or replaced registration still delivers is ignored. Without a
 * working registration (none, failed, or no ConnectivityManager), the live check alone decides. Plain JVM, so the
 * orders Android may deliver are tested off the phone.
 */
class NetworkWatch<N : Any> {
    private var token: Any? = null
    private val networks = mutableSetOf<N>()

    /** Whether the phone has a network of its own: the callback's word while registered, else LIVE. */
    fun up(live: Boolean): Boolean = if (token == null) live else networks.isNotEmpty()

    /** A registration starts, seeded with the networks a live look finds now. */
    fun start(token: Any, seed: Collection<N>) {
        this.token = token
        networks.clear()
        networks.addAll(seed)
    }

    /** No registration: failed, absent, or closed. The live check decides again. */
    fun stop() {
        token = null
        networks.clear()
    }

    fun available(token: Any, network: N) {
        if (token === this.token) networks.add(network)
    }

    /** True when this loss leaves the phone with no network of its own, which the caller acts on; false otherwise. */
    fun lost(token: Any, network: N): Boolean = token === this.token && networks.remove(network) && networks.isEmpty()
}
