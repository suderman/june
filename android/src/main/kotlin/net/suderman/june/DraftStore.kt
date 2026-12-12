package net.suderman.june

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * An attachment as the draft folder describes it; its bytes are in their own file, named by [key]. [sha1] is a picture's
 * original file's checksum, read before it was shrunk, for June's Immich lookup (submit's `imageSources`).
 */
class DraftFile(val key: String, val name: String, val mimeType: String, val picture: Boolean, val mediaId: Long?, val sha1: String? = null)

/**
 * The unsent draft on disk, in the app's private files (filesDir/draft/): the words and each attachment's description in
 * draft.json, and each attachment's bytes in files/KEY, written once when it is attached rather than with every word.
 * Every write goes to a temporary file renamed into place, so a crash leaves the old draft or the new one. Plain JVM
 * (no Android types), so it is tested off the phone; [Outbox] decides when to call it, from one thread at a time.
 */
class DraftStore(private val dir: File) {
    class Saved(val text: String, val files: List<DraftFile>)

    private val index get() = File(dir, "draft.json")
    private val files get() = File(dir, "files")

    /** The saved draft, keeping only attachments whose bytes are there; an unreadable index is no draft. */
    fun load(): Saved {
        val saved = runCatching { parse(index.readText()) }.getOrNull() ?: return Saved("", emptyList())
        return Saved(saved.text, saved.files.filter { file(it.key).isFile })
    }

    fun bytes(key: String): ByteArray = file(key).readBytes()

    /** Keeps an attachment's bytes before the index names it. */
    fun put(key: String, bytes: ByteArray) {
        require(valid(key)) { "bad key" }
        files.mkdirs()
        write(file(key), bytes)
    }

    /**
     * Records the draft, then removes attachment files it no longer names and any temporary file a crash left. An empty
     * draft removes everything.
     */
    fun save(text: String, attached: List<DraftFile>) {
        dir.mkdirs()
        if (text.isEmpty() && attached.isEmpty()) index.delete() else write(index, json(text, attached).toByteArray())
        val keep = attached.map { it.key }.toSet()
        files.listFiles()?.forEach { if (it.name !in keep) it.delete() }
        dir.listFiles()?.forEach { if (it.name.startsWith(".tmp")) it.delete() }
    }

    private fun file(key: String) = File(files, key)

    private fun write(target: File, bytes: ByteArray) {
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
        private val KEY = Regex("^[A-Za-z0-9_-]{1,64}$")

        fun valid(key: String) = KEY.matches(key)

        private val SHA1 = Regex("^[0-9a-f]{40}$")

        /** A picture's source checksum as kept and sent: 40 lowercase hex digits, or null for anything else. */
        fun sha1(value: String?): String? = value?.takeIf { SHA1.matches(it) }

        /** The SHA-1 of [bytes] as 40 lowercase hex digits, as Immich keeps a managed upload's checksum (in base64). */
        fun sha1(bytes: ByteArray): String = java.security.MessageDigest.getInstance("SHA-1").digest(bytes).joinToString("") { "%02x".format(it) }

        /** All of [input] when it is at most [max] bytes, else null. */
        fun readAtMost(input: java.io.InputStream, max: Long): ByteArray? {
            val out = java.io.ByteArrayOutputStream()
            val buffer = ByteArray(64 * 1024)
            var total = 0L
            while (true) {
                val n = input.read(buffer)
                if (n < 0) return out.toByteArray()
                total += n
                if (total > max) return null
                out.write(buffer, 0, n)
            }
        }

        fun json(text: String, attached: List<DraftFile>): String = JSONObject()
            .put("v", VERSION)
            .put("text", text)
            .put("items", JSONArray(attached.map { a ->
                JSONObject().put("key", a.key).put("name", a.name).put("mimeType", a.mimeType).put("picture", a.picture)
                    .apply { if (a.mediaId != null) put("mediaId", a.mediaId) }
                    .apply { if (a.picture) sha1(a.sha1)?.let { put("sha1", it) } }
            }))
            .toString()

        fun parse(json: String): Saved? {
            val o = JSONObject(json)
            if (o.optInt("v") != VERSION) return null
            val items = o.optJSONArray("items") ?: JSONArray()
            val attached = (0 until items.length()).mapNotNull { i ->
                val a = items.optJSONObject(i) ?: return@mapNotNull null
                val key = a.optString("key")
                if (!valid(key)) return@mapNotNull null
                val picture = a.optBoolean("picture")
                DraftFile(key, a.optString("name", "file"), a.optString("mimeType", "application/octet-stream"), picture,
                    if (a.has("mediaId")) a.optLong("mediaId") else null, if (picture) sha1(a.optString("sha1")) else null)
            }
            return Saved(o.optString("text"), attached)
        }
    }
}
