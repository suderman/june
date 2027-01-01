package net.suderman.june

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import org.json.JSONObject

/** A reply or patter the daemon just notified this phone of (src/push.ts): its id only, since pushes pass through ntfy. */
internal object Arrival {
    private const val LATE = 120_000L

    data class Notice(val item: String, val patter: Boolean)

    /** Parse "reply ID TIME" (including worker reports "ID#wN") or "patter ID TIME", unless sent too long ago. */
    fun parse(push: String, now: Long): Notice? {
        val (kind, id, sent) = Regex("^(reply|patter) (\\d{1,15}(?:#w\\d{1,4})?) (\\d{1,15})$").matchEntire(push.trim())?.destructured ?: return null
        if (kind == "patter" && id.contains("#w")) return null
        return Notice(id, kind == "patter").takeIf { now - sent.toLong() < LATE }
    }

    /** The reply's number from "reply ID TIME", unless it was sent too long ago to be news. */
    fun of(push: String, now: Long): String? = parse(push, now)?.takeUnless { it.patter }?.item
}

/**
 * June speaking while none of her screens is open: she finishes what she was saying when Jon leaves her, and says a reply
 * that arrives while she is closed, on the outputs where he turned that on (the speech menu). Android lets an app play
 * from the background only as a service with a notification, which here also stops her. Everything runs on the main thread.
 */
class Speaking : Service() {
    companion object {
        private const val CHANNEL = "speaking"
        private const val NOTICE = 0x4a554e53
        private const val STOP = "net.suderman.june.STOP_SPEAKING"
        private val main = Handler(Looper.getMainLooper())
        private var alive: Speaking? = null
        /** The link of a screen that closed while she spoke, until she is done. */
        private var held: Link? = null
        private val waiting = ArrayDeque<String>()
        private var awake: PowerManager.WakeLock? = null
        private val announcements = AnnouncementQueue()
        private var owner: ReadCache.Stamp? = null
        private var latest = 0L

        /** Same floor push as the existing notifications, which remain available if Android denies audio. */
        internal fun floor(context: Context, stamp: ReadCache.Stamp, sequence: Long, events: List<Announcement>) {
            main.post {
                if (!ReadCache.valid(stamp) || sequence <= latest) return@post
                latest = sequence
                if (owner != stamp) stopAnnouncements()
                owner = stamp
                val settings = AnnounceSettings.load(context)
                if (!settings.enabled) return@post stopAnnouncements()
                val prefs = AnnounceSettings.prefs(context)
                val now = System.currentTimeMillis()
                // Keep receipts across an empty snapshot, Stop, reconnect and process death until expiry.
                val receipts = prefs.getStringSet("receipts", emptySet()).orEmpty().filterTo(mutableSetOf()) {
                    (it.substringBefore(':').toLongOrNull() ?: 0) > now - 120_000
                }
                val seen = receipts.map { it.substringAfter(':') }.toSet()
                events.filter { it.fresh(now) }.mapTo(receipts) { "${it.at}:${it.id}" }
                prefs.edit().putStringSet("receipts", receipts).apply()
                val current = alive?.event
                if (current != null && current !in events) alive?.dropAnnouncement()
                if (!Workshop.silent) return@post stopAnnouncements()
                announcements.offer(events.filter { playback(context, it) != null }, seen, settings, now, localMinute())
                if (announcements.waiting() && alive == null && !start(context)) announcements.clear()
                else alive?.next()
            }
        }

        internal fun stopAnnouncements() {
            announcements.clear()
            alive?.dropAnnouncement()
        }

        fun holds(link: Link) = held === link

        /** A screen closed: close LINK too, now or once she has finished speaking. */
        fun leave(context: Context, link: Link) {
            if (!link.leave()) {
                if (held === link) held = null
                link.speech.onRest = null
                link.close()
                alive?.next()
                return
            }
            held?.takeIf { it !== link }?.let(::drop)
            held = link
            // Posted, since closing the link from inside its own speech would end it twice.
            link.speech.onRest = { main.post { if (held === link && !link.speech.busy) { drop(link); alive?.next() } } }
            if (!start(context)) drop(link)
        }

        /** LINK's screen is open again: it goes on speaking there. */
        fun back(link: Link) {
            if (held !== link) return
            held = null
            link.speech.onRest = null
            link.back()
            alive?.next()
        }

        /** Reply or patter ITEM arrived while June was closed. */
        fun arrived(context: Context, item: String, patter: Boolean = false) {
            // Hands-free, June answers there (HandsFree.kt), and may just have said this one.
            if (HandsFree.says(item) || (patter && !Speech.patter(context)) || Speech.whileClosed(context) == null) return
            Log.i(TAG, "speaking: queued item=$item patter=$patter")
            waiting += item
            if (!start(context)) waiting -= item
        }

        private fun drop(link: Link) {
            if (held === link) held = null
            link.speech.onRest = null
            link.close()
        }

        private fun start(context: Context): Boolean {
            val app = context.applicationContext
            // The phone may be asleep: awake until the service ends, and never longer than this.
            if (awake == null) awake = app.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "june:speaking").apply { setReferenceCounted(false) }
            awake?.acquire(10 * 60_000L)
            return runCatching { app.startForegroundService(Intent(app, Speaking::class.java)) }
                .onFailure { Log.w(TAG, "speaking: not allowed in the background: ${it.javaClass.simpleName}"); if (alive == null) awake?.release() }.isSuccess
        }
    }

    private var event: Announcement? = null
    private var speaker: Speech? = null

    private fun dropAnnouncement() {
        val voice = speaker ?: return
        speaker = null
        event = null
        voice.onRest = null
        voice.reset()
        main.post { if (alive === this) next() }
    }

    private fun announce(item: Announcement, stamp: ReadCache.Stamp, output: Playback) {
        val voice = Speech(this, background = true, send = { _, _ -> false })
        speaker = voice
        event = item
        voice.onRest = { ending ->
            if (ending != Ending.Said) announcements.clear()
            main.post { if (speaker === voice) dropAnnouncement() }
        }
        runCatching {
            voice.listen(true)
            voice.announce(item, output, stamp)
        }.onFailure {
            Log.w(TAG, "announcement unavailable: ${it.javaClass.simpleName}")
            dropAnnouncement()
        }
        if (!voice.busy) dropAnnouncement()
    }

    private var talk: Talk? = null
    private var started = 0

    override fun onBind(intent: Intent): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        alive = this
        started = startId
        if (intent?.action == STOP) hush()
        else {
            runCatching { startForeground(NOTICE, notice(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK) }
                .onSuccess { next() }.onFailure { hush() }
        }
        return START_NOT_STICKY
    }

    /** Swiped away from the recent apps. */
    override fun onTaskRemoved(rootIntent: Intent?) = hush()

    override fun onDestroy() {
        // Another start may have come since this one ended itself: what it is to say is not this one's to drop.
        if (alive === this) {
            alive = null
            waiting.clear()
            announcements.clear()
            held?.let(::drop)
            awake?.release()
        }
        talk?.end()
        talk = null
        dropAnnouncement()
        super.onDestroy()
    }

    private fun hush() {
        stopAnnouncements()
        waiting.clear()
        held?.let(::drop)
        talk?.end()
        talk = null
        next()
    }

    /** The next reply once nothing is being said, or the end. */
    private fun next() {
        if (held != null || talk != null || speaker != null) return
        while (waiting.isEmpty() && announcements.waiting()) {
            val candidate = announcements.take() ?: break
            val stamp = owner ?: continue
            if (!ReadCache.valid(stamp) || Speech.taken) continue
            val output = playback(this, candidate) ?: continue
            return announce(candidate, stamp, output)
        }
        val item = waiting.removeFirstOrNull()
        if (item == null) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            // Not a start that is still on its way, which then goes on with this one.
            if (stopSelfResult(started)) { alive = null; awake?.release() }
            return
        }
        talk = Talk(this, item) { talk = null; next() }.also { it.open() }
    }

    private fun notice(): Notification {
        val manager = getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(CHANNEL) == null) manager.createNotificationChannel(
            NotificationChannel(CHANNEL, "Speaking", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Shown while June speaks with her app closed, to stop her"
                setShowBadge(false)
            })
        val stop = PendingIntent.getService(this, 0, Intent(this, Speaking::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
        val open = PendingIntent.getActivity(this, NOTICE, Intent(this, ConversationActivity::class.java).setAction(Intent.ACTION_VIEW)
            .setData(Uri.parse("june://chat")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.ic_lock_silent_mode_off)
            .setContentTitle("June is speaking").setContentIntent(open).setOngoing(true).setShowWhen(false)
            .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
            .addAction(Notification.Action.Builder(null, "Stop", stop).build()).build()
    }

    /** One reply, said over a connection of its own ([Wire]), asked for by its number. DONE is told once, however it ends. */
    private class Talk(private val context: Context, private val item: String, private val done: () -> Unit) {
        companion object {
            private const val START = 20_000L
        }

        private val main = Handler(Looper.getMainLooper())
        private val began = SystemClock.elapsedRealtime()
        private var asked = false
        private var over = false
        private val wire = Wire(context, ::hear, ::lost, ::finish)
        private val speech = Speech(context, background = true, wire::send)

        fun open() {
            // The voice loads while the connection is made.
            speech.onRest = { main.post { finish() } }
            speech.listen(true)
            main.postDelayed({ if (!asked) { Log.i(TAG, "speaking: a reply could not be fetched in time"); finish() } }, START)
            wire.open()
        }

        fun end() {
            if (over) return
            over = true
            main.removeCallbacksAndMessages(null)
            speech.onRest = null
            speech.reset()
            wire.close()
        }

        private fun finish() {
            if (over) return
            end()
            done()
        }

        private fun hear(reply: JSONObject) {
            when (reply.optString("type")) {
                "hello" -> {
                    val features = reply.optJSONArray("features")
                    speech.castSupported = features != null && (0 until features.length()).any { features.optString(it) == "cast" }
                }
                "view" -> if (!asked) {
                    asked = true
                    // Asked now, not when the push came: the headphones may be off since, or the phone silenced.
                    val by = Speech.whileClosed(context) ?: return finish()
                    Log.i(TAG, "speaking: asked for item=$item after ${SystemClock.elapsedRealtime() - began} ms")
                    speech.arrive(item, by)
                    // No output to say it on, or the output just changed.
                    if (!speech.busy) finish()
                }
                "speech" -> speech.receive(reply)
            }
        }

        /** The connection went: tried again until the reply is asked for, then given up. */
        private fun lost() {
            if (over) return
            if (asked) finish() else main.postDelayed(wire::open, 2000)
        }
    }
}
