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
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.TimeUnit

/** A reply the daemon just notified this phone of (src/push.ts): its number only, since pushes pass through ntfy. */
internal object Arrival {
    private const val LATE = 120_000L

    /** The reply's number from "reply ID TIME", unless it was sent too long ago to be news. */
    fun of(push: String, now: Long): String? {
        val (id, sent) = Regex("^reply (\\d{1,15}) (\\d{1,15})$").matchEntire(push.trim())?.destructured ?: return null
        return id.takeIf { now - sent.toLong() < LATE }
    }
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

        /** Reply ITEM arrived while June was closed. */
        fun arrived(context: Context, item: String) {
            if (Speech.whileClosed(context) == null) return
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

    private var talk: Talk? = null
    private var started = 0

    override fun onBind(intent: Intent): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        alive = this
        started = startId
        if (intent?.action == STOP) hush()
        else {
            startForeground(NOTICE, notice(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
            next()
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
            held?.let(::drop)
            awake?.release()
        }
        talk?.end()
        talk = null
        super.onDestroy()
    }

    private fun hush() {
        waiting.clear()
        held?.let(::drop)
        talk?.end()
        talk = null
        next()
    }

    /** The next reply once nothing is being said, or the end. */
    private fun next() {
        if (held != null || talk != null) return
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

    /**
     * One reply, said over a connection of its own: hello, the view, then the reply by its number. It does not call itself
     * the app, so the daemon goes on notifying. DONE is told once, however it ends.
     */
    private class Talk(private val context: Context, private val item: String, private val done: () -> Unit) {
        companion object {
            private const val START = 20_000L
            private val client = OkHttpClient.Builder().connectTimeout(10, TimeUnit.SECONDS).pingInterval(15, TimeUnit.SECONDS).build()
        }

        private val main = Handler(Looper.getMainLooper())
        private val began = SystemClock.elapsedRealtime()
        private var socket: WebSocket? = null
        private var asked = false
        private var over = false
        private val speech = Speech(context, background = true) { request, id ->
            socket?.send(request.put("requestId", id).toString()) == true
        }

        fun open() {
            // The voice loads while the connection is made.
            speech.onRest = { main.post { finish() } }
            speech.listen(true)
            main.postDelayed({ if (!asked) { Log.i(TAG, "speaking: a reply could not be fetched in time"); finish() } }, START)
            connect()
        }

        fun end() {
            if (over) return
            over = true
            main.removeCallbacksAndMessages(null)
            speech.onRest = null
            speech.reset()
            socket?.close(1000, "done")
            socket = null
        }

        private fun finish() {
            if (over) return
            end()
            done()
        }

        private fun connect() {
            val ticket = ReadCache.stamp(context) ?: run { main.post { finish() }; return }
            val pairing = ticket.session.pairing
            socket = client.newWebSocket(Request.Builder().url(pairing.url).build(), object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    webSocket.send(JSONObject().put("op", "hello").put("requestId", id()).put("token", pairing.token).put("protocol", 1).toString())
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    val reply = runCatching { JSONObject(text) }.getOrNull() ?: return
                    main.post { if (webSocket === socket) hear(webSocket, reply, ticket) }
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = lost(webSocket)
                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null); lost(webSocket) }
                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = lost(webSocket)
            })
        }

        private fun hear(webSocket: WebSocket, reply: JSONObject, ticket: ReadCache.Stamp) {
            when (reply.optString("type")) {
                "hello" -> webSocket.send(JSONObject().put("op", "attach").put("requestId", id()).put("client", "speaker").toString())
                "view" -> if (!asked) {
                    asked = true
                    // Asked now, not when the push came: the headphones may be off since, or the phone silenced.
                    val by = Speech.whileClosed(context) ?: return finish()
                    Log.i(TAG, "speaking: asked for a reply after ${SystemClock.elapsedRealtime() - began} ms")
                    speech.arrive(item, by)
                    // No output to say it on, or the output just changed.
                    if (!speech.busy) finish()
                }
                "speech" -> speech.receive(reply)
                "error" -> {
                    if (reply.optString("code") == "unauthorized") ReadCache.refuse(context, ticket.session)
                    finish()
                }
            }
        }

        /** The connection went: tried again until the reply is asked for, then given up. */
        private fun lost(webSocket: WebSocket) {
            main.post {
                if (webSocket !== socket || over) return@post
                socket = null
                if (asked) finish() else main.postDelayed(::connect, 2000)
            }
        }

        private fun id() = "say-${UUID.randomUUID()}"
    }
}
