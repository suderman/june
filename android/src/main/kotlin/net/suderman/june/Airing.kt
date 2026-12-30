package net.suderman.june

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.Uri
import android.os.IBinder
import android.util.Log
import android.view.KeyEvent

/**
 * Keeps Workshop Radio (Workshop.kt) going with June's screens closed, and is its face there: a media notification and session,
 * so the lock screen, headphones and a car hold it, skip and stop it as they do a podcast. They say who is speaking and not
 * what about: what the workshop works on is nobody else's to read off a locked phone.
 */
class Airing : Service() {
    companion object {
        private const val CHANNEL = "radio"
        private const val NOTICE = 0x4a554e52
        private var alive: Airing? = null
        /** Asked for and not yet ended: a start on its way may find that nobody wants it any more. */
        private var wanted = false

        fun start(context: Context): Boolean {
            wanted = true
            return runCatching { context.startForegroundService(Intent(context, Airing::class.java)) }
                .onFailure { wanted = false; Log.w(TAG, "radio: not allowed in the background: ${it.javaClass.simpleName}") }.isSuccess
        }
        fun show() { alive?.show() }
        fun stop() { wanted = false; alive?.end() }
    }

    private lateinit var session: MediaSession
    private var shown = ""

    override fun onBind(intent: Intent): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        session = MediaSession(this, "Workshop Radio").apply {
            setCallback(object : MediaSession.Callback() {
                // A headset's own button, and no key on a screen: those come as what they ask for, and the next story stays theirs.
                override fun onMediaButtonEvent(intent: Intent): Boolean {
                    val key = intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT, KeyEvent::class.java) ?: return super.onMediaButtonEvent(intent)
                    if (!Workshop.tells || !Workshop.now.asks(key.keyCode)) return super.onMediaButtonEvent(intent)
                    if (key.action == KeyEvent.ACTION_DOWN && key.repeatCount == 0) Workshop.tapped(key.keyCode)
                    return true
                }
                override fun onPlay() = Workshop.play()
                override fun onPause() = Workshop.pause()
                override fun onSkipToNext() = Workshop.skip()
                override fun onSkipToPrevious() = Workshop.back()
                override fun onStop() = Workshop.off()
                override fun onCustomAction(action: String, extras: android.os.Bundle?) { when (action) { "more" -> Workshop.more(); "off" -> Workshop.off() } }
            })
            setSessionActivity(open())
            isActive = true
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        alive = this
        // What was started for the foreground has to show itself, wanted or not.
        startForeground(NOTICE, notice(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        when (intent?.action) {
            "press" -> Workshop.press()
            "skip" -> Workshop.skip()
            "back" -> Workshop.back()
            "more" -> Workshop.more()
            "off" -> Workshop.off()
        }
        if (!wanted) end()
        return START_NOT_STICKY
    }

    private fun end() {
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        if (alive === this) alive = null
        session.isActive = false
        session.release()
        super.onDestroy()
    }

    private fun line() = Workshop.now.let { now ->
        when {
            now.reason.isNotEmpty() -> now.reason
            now.paused -> "Paused"
            now.who.isNotEmpty() && now.phase == "saying" -> "With ${now.who}"
            else -> "With June"
        }
    }

    private fun show() {
        val now = Workshop.now
        // Holding for June's own words or a call is no pause: a press then would mean nothing.
        val playing = !now.paused
        val next = "$playing ${Workshop.tells} ${line()}"
        if (next == shown) return
        shown = next
        session.setMetadata(MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, "Workshop Radio").putString(MediaMetadata.METADATA_KEY_ARTIST, line()).putLong(MediaMetadata.METADATA_KEY_DURATION, -1).build())
        session.setPlaybackState(PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_STOP)
            .apply { if (Workshop.tells) addCustomAction(PlaybackState.CustomAction.Builder("more", "Tell me more", R.drawable.radio_more).build()) }
            .addCustomAction(PlaybackState.CustomAction.Builder("off", "Turn off", android.R.drawable.ic_menu_close_clear_cancel).build())
            .setState(if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, PlaybackState.PLAYBACK_POSITION_UNKNOWN, if (playing) 1f else 0f).build())
        getSystemService(NotificationManager::class.java).notify(NOTICE, notice())
    }

    private fun open() = PendingIntent.getActivity(this, NOTICE, Intent(this, ConversationActivity::class.java).setAction(Intent.ACTION_VIEW).setData(Uri.parse("june://chat"))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)

    private fun key(what: String, label: String, icon: Int) = Notification.Action.Builder(Icon.createWithResource(this, icon), label,
        PendingIntent.getService(this, 0, Intent(this, Airing::class.java).setAction(what), PendingIntent.FLAG_IMMUTABLE)).build()

    private fun notice(): Notification {
        val manager = getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(CHANNEL) == null) manager.createNotificationChannel(
            NotificationChannel(CHANNEL, "Workshop Radio", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Its controls while it plays"
                setShowBadge(false)
            })
        val paused = Workshop.now.paused
        return Notification.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.ic_lock_silent_mode_off)
            .setContentTitle("Workshop Radio").setContentText(line()).setContentIntent(open()).setOngoing(!paused).setShowWhen(false)
            .setVisibility(Notification.VISIBILITY_PUBLIC).setCategory(Notification.CATEGORY_TRANSPORT)
            .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
            .addAction(key("back", "Again", android.R.drawable.ic_media_previous))
            .addAction(if (paused) key("press", "Play", android.R.drawable.ic_media_play) else key("press", "Pause", android.R.drawable.ic_media_pause))
            .addAction(key("skip", "Next story", android.R.drawable.ic_media_next))
            .apply { if (Workshop.tells) addAction(key("more", "Tell me more", R.drawable.radio_more)) }
            .addAction(key("off", "Turn off", android.R.drawable.ic_menu_close_clear_cancel))
            .setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0, 1, 2)).build()
    }
}
