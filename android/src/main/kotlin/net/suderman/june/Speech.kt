package net.suderman.june

import android.content.*
import android.media.*
import android.os.Handler
import android.os.Looper
import android.util.Base64
import androidx.compose.runtime.*
import org.json.JSONObject
import java.util.UUID

/** One foreground sheet. Never persist the mode, pending choices or audio. */
class Speech(private val context: Context, private val send: (JSONObject, String) -> Boolean) {
    var supported by mutableStateOf(false)
    var mode by mutableStateOf("quiet")
        private set
    var state by mutableStateOf("idle")
        private set
    private val main = Handler(Looper.getMainLooper())
    private val manager = context.getSystemService(AudioManager::class.java)
    private val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    private var generation = ""
    private var track: AudioTrack? = null
    private var focus: AudioFocusRequest? = null
    private val noisy = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) { choose("quiet") }
    }

    private fun stop() {
        main.removeCallbacksAndMessages(null)
        track?.let { track = null; runCatching { it.pause(); it.flush() }; it.release() }
        focus?.let { manager.abandonAudioFocusRequest(it); focus = null }
    }

    fun reset() {
        stop()
        if (mode != "quiet") runCatching { context.unregisterReceiver(noisy) }
        mode = "quiet"
        state = "idle"
        generation = ""
    }

    fun choose(next: String, item: String? = null) {
        reset()
        if (next != "quiet") {
            context.registerReceiver(noisy, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), Context.RECEIVER_NOT_EXPORTED)
        }
        mode = next
        generation = UUID.randomUUID().toString()
        if (item != null) state = "loading"
        if (!send(JSONObject().put("op", "speech").put("mode", next).put("item", item), generation)) reset()
    }

    fun receive(reply: JSONObject) {
        if (mode == "quiet" || reply.optString("generation") != generation) return
        val next = reply.optString("state")
        if (next == "ack") return
        stop()
        state = next
        if (next == "quiet") reset()
        if (next == "audio") runCatching {
            play(Base64.decode(reply.getString("pcm"), Base64.DEFAULT), reply.getString("ticket"))
        }.onFailure { choose("quiet"); state = "unavailable" }
    }

    private fun play(bytes: ByteArray, ticket: String) {
        val current = generation
        val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            .setAudioAttributes(attributes).setWillPauseWhenDucked(true)
            .setOnAudioFocusChangeListener({ change ->
                if (change < 0 && generation == current) choose("quiet")
            }, main).build()
        check(manager.requestAudioFocus(request) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED)
        focus = request
        val player = AudioTrack.Builder().setAudioAttributes(attributes)
            .setAudioFormat(AudioFormat.Builder().setSampleRate(24000).setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
            .setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(bytes.size).build()
        track = player
        check(player.write(bytes, 0, bytes.size) == bytes.size)
        player.setPlaybackPositionUpdateListener(object : AudioTrack.OnPlaybackPositionUpdateListener {
            override fun onPeriodicNotification(track: AudioTrack) {}
            override fun onMarkerReached(done: AudioTrack) {
                if (track !== done) return
                stop()
                state = "idle"
                send(JSONObject().put("op", "speech").put("mode", "ended").put("ticket", ticket), UUID.randomUUID().toString())
            }
        }, main)
        check(player.setNotificationMarkerPosition(bytes.size / 2) == AudioTrack.SUCCESS)
        player.play()
        main.postDelayed({ if (track === player) choose("quiet") }, 33000)
    }
}
