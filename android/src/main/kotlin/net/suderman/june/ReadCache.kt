package net.suderman.june

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import org.json.JSONObject
import java.io.File
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** A read cache belongs to the current pairing. A stamp also fences work started before a privacy reset. */
internal object ReadCache {
    class Session(val pairing: Pairing) {
        val key = OutboxSteps.pairingHash(pairing.url, pairing.token)
    }
    data class Stamp(val session: Session, val epoch: Long)

    private val writer = Executors.newSingleThreadScheduledExecutor()
    private val main = Handler(Looper.getMainLooper())
    private var session: Session? = null
    private var epoch = 0L
    private var refused = false
    private var loaded = false
    private var writePending = false
    private var dirty = false
    private var record = JSONObject()
    private val listeners = mutableSetOf<() -> Unit>()

    @Synchronized
    fun listen(listener: () -> Unit) { listeners.add(listener) }

    @Synchronized
    fun unlisten(listener: () -> Unit) { listeners.remove(listener) }

    private fun notifyBoundary() {
        main.post {
            val interested = synchronized(this) { listeners.toList() }
            interested.forEach { it() }
        }
    }

    private fun file(context: Context, owner: Session) =
        ReadCacheFile(File(context.filesDir, "read-cache/${owner.key}.json"))

    private fun pictures(context: Context, owner: Session) = File(context.cacheDir, "read-cache/${owner.key}/attached")

    private fun currentPictures(context: Context, owner: Session): File? =
        record.optString("pictureSet").takeIf { it.isNotEmpty() }?.let { File(pictures(context, owner), it) }

    private fun checked(action: () -> Unit) {
        runCatching(action).onFailure { Log.w(TAG, "read cache: storage operation failed", it) }
    }

    @Synchronized
    fun stamp(context: Context): Stamp? {
        val pairing = Pairing.load(context)
        if (!loaded || session?.pairing != pairing) {
            if (!loaded) {
                // Old copies had no pairing identity or hidden revision.
                checked {
                    File(context.filesDir, "agenda.json").delete()
                    File(context.filesDir, "agenda.json.tmp").delete()
                    File(context.cacheDir, "attached").deleteRecursively()
                    File(context.cacheDir, "avatar").deleteRecursively()
                }
            }
            session?.let { old ->
                checked { file(context, old).delete() }
                checked { pictures(context, old).parentFile?.deleteRecursively() }
                AgendaStore.changed(context, toTop = true)
            }
            session = pairing?.let(::Session)
            record = session?.let { file(context, it).load() } ?: JSONObject()
            refused = false
            dirty = false
            loaded = true
            epoch++
            notifyBoundary()
        }
        val owner = session ?: return null
        val hadAgenda = record.has("agenda")
        if (ReadCacheFile.expire(record, System.currentTimeMillis())) {
            persist(context)
            if (hadAgenda && !record.has("agenda")) AgendaStore.changed(context, toTop = true)
        }
        return Stamp(owner, epoch)
    }

    @Synchronized
    fun valid(stamp: Stamp): Boolean = stamp.session === session && stamp.epoch == epoch && !refused

    @Synchronized
    fun refused(stamp: Stamp?): Boolean = stamp?.session === session && refused

    /** Reconcile only an attached reset, before the Link exposes it or asks for history. */
    @Synchronized
    fun reconcile(context: Context, ticket: Stamp, hidden: String): Stamp? {
        val current = stamp(context)
        if (current != ticket || refused) return null
        val previous = record.optString("hidden")
        if (previous == hidden) return current
        record.remove("chat")
        record.remove("days")
        record.remove("opened")
        record.put("hidden", hidden)
        // A new directory keeps a failed or interrupted deletion from making an old picture readable.
        record.put("pictureSet", UUID.randomUUID().toString())
        // Commit the sanitized record before publishing the new fold. If replace fails, discard the old file.
        dirty = true
        if (!flush(context)) checked { file(context, ticket.session).delete() }
        checked { pictures(context, ticket.session).deleteRecursively() }
        epoch++
        notifyBoundary()
        return Stamp(ticket.session, epoch)
    }

    /** A frame about this pairing is authoritative even if the hidden revision moved during the call. */
    @Synchronized
    fun refuse(context: Context, owner: Session) {
        stamp(context)
        if (owner !== session || refused) return
        refused = true
        dirty = false
        epoch++
        record = JSONObject()
        checked { file(context, owner).delete() }
        checked { pictures(context, owner).parentFile?.deleteRecursively() }
        notifyBoundary()
        AgendaStore.changed(context, toTop = true)
    }

    /** A new authenticated hello may recover a previously refused pairing. Old in-flight work stays fenced. */
    @Synchronized
    fun accept(ticket: Stamp) {
        if (ticket.session === session && ticket.epoch == epoch) refused = false
    }

    @Synchronized
    fun snapshot(context: Context, ticket: Stamp): JSONObject {
        if (stamp(context) != ticket || !valid(ticket)) return JSONObject()
        // Values are snapshots that callers never modify.
        return JSONObject().apply {
            for (key in record.keys()) put(key, record.get(key))
            record.optJSONObject("opened")?.let { days ->
                put("opened", JSONObject().apply { for (key in days.keys()) put(key, days.get(key)) })
            }
        }
    }

    @Synchronized
    fun keep(context: Context, ticket: Stamp, name: String, value: Any, revision: String, day: String? = null): Boolean {
        if (stamp(context) != ticket || !valid(ticket)) return false
        // A widget job can finish after the app has already received a newer board.
        if (name == "agents" && value is JSONObject) {
            val previous = record.optJSONObject(name)?.optJSONObject("value")
            if (previous != null && previous.optLong("generatedAt") > value.optLong("generatedAt")) return false
        }
        val part = ReadCacheFile.part(value, revision, System.currentTimeMillis())
        if (day == null) record.put(name, part)
        else {
            val days = record.optJSONObject("opened") ?: JSONObject().also { record.put("opened", it) }
            days.put(day, part)
        }
        persist(context)
        return true
    }

    /** Build the cached snapshot off the UI thread on the cache's single worker, then store and schedule persistence. */
    fun keepAsync(context: Context, ticket: Stamp, name: String, revision: String, day: String? = null, build: () -> Any) {
        val app = context.applicationContext
        writer.execute { keep(app, ticket, name, build(), revision, day) }
    }

    /** Serialize and trim on the worker. One write per burst of stream changes. */
    private fun persist(context: Context) {
        dirty = true
        if (writePending) return
        writePending = true
        val app = context.applicationContext
        writer.schedule({
            synchronized(this) {
                writePending = false
                flush(app)
            }
        }, 400, TimeUnit.MILLISECONDS)
    }

    /** Finish the pending write before a view closes or a background refresh releases its job. */
    @Synchronized
    fun flush(context: Context): Boolean {
        val owner = session ?: return true
        if (!dirty || refused) return true
        val hadAgenda = record.has("agenda")
        val saved = runCatching { file(context, owner).save(record) }
            .onFailure { Log.w(TAG, "read cache: storage operation failed", it) }.isSuccess
        dirty = !saved
        if (hadAgenda && !record.has("agenda")) AgendaStore.changed(context, toTop = true)
        return saved
    }

    @Synchronized
    fun withPictureStamp(stamp: Stamp, write: () -> Unit) {
        if (valid(stamp)) checked(write)
    }

    @Synchronized
    fun picture(context: Context, ticket: Stamp, path: String): ByteArray? {
        if (!valid(ticket)) return null
        val folder = currentPictures(context, ticket.session) ?: return null
        val file = File(folder, path)
        if (System.currentTimeMillis() - file.lastModified() !in 0 until ReadCacheFile.MAX_AGE) {
            file.delete()
            return null
        }
        return runCatching { file.readBytes() }.getOrNull()
    }

    @Synchronized
    fun keepPicture(context: Context, ticket: Stamp, path: String, bytes: ByteArray): Boolean {
        if (!valid(ticket)) return false
        val folder = currentPictures(context, ticket.session) ?: return false
        checked {
            val file = File(folder, path)
            if (!file.exists()) ReadCacheFile.writeAtomic(file, bytes)
        }
        return true
    }
}

/** Hands runs in a separate process. Only June can forward its authenticated refusal to the cache owner. */
class CacheRefusalReceiver : android.content.BroadcastReceiver() {
    override fun onReceive(context: Context, intent: android.content.Intent) {
        val current = ReadCache.stamp(context) ?: return
        if (intent.getStringExtra("pairing") == current.session.key) ReadCache.refuse(context, current.session)
    }
}
