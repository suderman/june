package net.suderman.june

import android.content.*
import android.media.*
import android.os.Handler
import android.os.Looper
import android.util.Base64
import androidx.compose.runtime.*
import org.json.JSONObject
import java.util.UUID

// Device ids last only for one connection. Never restore by product name, type alone or a masked address.
internal fun outputKey(type: Int, address: String): String? {
    val identity = when (type) {
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "internal"
        AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLE_HEADSET, AudioDeviceInfo.TYPE_BLE_SPEAKER,
        AudioDeviceInfo.TYPE_HEARING_AID -> address.uppercase().takeIf {
            it.matches(Regex("([0-9A-F]{2}:){5}[0-9A-F]{2}")) &&
                it !in listOf("00:00:00:00:00:00", "02:00:00:00:00:00", "FF:FF:FF:FF:FF:FF")
        } ?: return null
        else -> return null // Wired jacks and USB bus positions cannot distinguish two accessories.
    }
    return java.security.MessageDigest.getInstance("SHA-256").digest("$type/$identity".toByteArray())
        .joinToString("") { "%02x".format(it) }
}

internal enum class SpeechMode(val wire: String, val label: String, val short: String) {
    Manual("manual", "Manual", "Manual"),
    Filtered("auto", "Automatic · filtered", "Filtered"),
    Everything("all", "Automatic · read everything", "Read all");

    fun request(item: String? = null, restore: Boolean = false) =
        JSONObject().put("op", "speech").put("mode", wire).put("restore", restore).put("item", if (restore) null else item)

    companion object {
        fun saved(value: Any?) = when (value) {
            true, "auto" -> Filtered // Earlier versions stored a Boolean.
            "all" -> Everything
            else -> Manual
        }
    }
}

internal data class SpeechGesture(val item: String, val stop: Boolean, val version: Int) {
    fun current(playing: String, outputVersion: Int) = version == outputVersion && stop == (playing == item)
}

class Speech(private val context: Context, private val send: (JSONObject, String) -> Boolean) {
    var supported by mutableStateOf(false)
    internal var mode by mutableStateOf(SpeechMode.Manual)
        private set
    var outputVersion by mutableStateOf(0)
        private set
    var state by mutableStateOf("idle")
        private set
    var playing by mutableStateOf("")
        private set
    var output by mutableStateOf("No output")
        private set
    var canSave by mutableStateOf(false)
        private set
    private val main = Handler(Looper.getMainLooper())
    private val watch = Handler(Looper.getMainLooper())
    private val prefs = context.getSharedPreferences("speech", Context.MODE_PRIVATE)
    private val manager = context.getSystemService(AudioManager::class.java)
    private val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
        .setAllowedCapturePolicy(AudioAttributes.ALLOW_CAPTURE_BY_NONE)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    private var generation = ""
    private var track: AudioTrack? = null
    private var focus: AudioFocusRequest? = null
    private var active = false
    private data class Route(val id: Int, val key: String?, val label: String)
    private var route: Route? = null

    private fun current() = runCatching {
        val device = manager.getAudioDevicesForAttributes(attributes).singleOrNull() ?: return@runCatching null
        val key = outputKey(device.type, device.address)?.takeIf { key ->
            manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).count { outputKey(it.type, it.address) == key } == 1
        }
        val label = when (device.type) {
            AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "Speaker"
            AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> "Wired"
            else -> device.productName.toString().ifBlank { "External" }
        }
        Route(device.id, key, label)
    }.getOrNull()

    private val noisy = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (active) cancel()
        }
    }
    private val devices = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<AudioDeviceInfo>) = refresh()
        override fun onAudioDevicesRemoved(removed: Array<AudioDeviceInfo>) {
            if (active && removed.any { it.id == route?.id }) cancel()
            refresh()
        }
    }
    private val poll = object : Runnable {
        override fun run() {
            if (!active) return
            refresh()
            watch.postDelayed(this, 300)
        }
    }

    fun listen(enabled: Boolean) {
        if (enabled == active) return
        active = enabled
        if (enabled) {
            context.registerReceiver(noisy, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), Context.RECEIVER_NOT_EXPORTED)
            manager.registerAudioDeviceCallback(devices, watch)
            poll.run()
        } else {
            watch.removeCallbacksAndMessages(null)
            manager.unregisterAudioDeviceCallback(devices)
            context.unregisterReceiver(noisy)
            cancel()
            route = null
            canSave = false
            output = "No output"
        }
    }

    private fun refresh() {
        if (!active) return
        val next = current()
        if (next == route) return
        cancel()
        outputVersion++
        route = next
        output = next?.label ?: "No output"
        canSave = next?.key != null
        val saved = SpeechMode.saved(next?.key?.let { prefs.all[it] })
        if (saved != SpeechMode.Manual) choose(saved, restore = true)
    }

    private fun stop() {
        main.removeCallbacksAndMessages(null)
        track?.let { track = null; runCatching { it.setVolume(0f); it.pause(); it.flush() }; it.release() }
        focus?.let { manager.abandonAudioFocusRequest(it); focus = null }
    }

    fun reset() {
        listen(false)
        supported = false
    }

    private fun cancel() {
        val notify = generation.isNotEmpty()
        generation = ""
        stop()
        playing = ""
        state = "idle"
        mode = SpeechMode.Manual
        if (notify) send(JSONObject().put("op", "speech").put("mode", "quiet"), UUID.randomUUID().toString())
    }

    internal fun select(next: SpeechMode, version: Int) {
        if (!active || version != outputVersion) return
        val key = route?.key ?: return
        if (current() != route) return refresh()
        prefs.edit().putString(key, next.wire).apply()
        choose(next)
    }

    internal fun replay(gesture: SpeechGesture) {
        if (gesture.current(playing, outputVersion)) choose(mode, if (gesture.stop) null else gesture.item)
    }

    private fun choose(next: SpeechMode, item: String? = null, restore: Boolean = false) {
        if (!active || route == null || current() != route) { refresh(); return }
        stop()
        playing = item ?: ""
        state = if (item == null) "idle" else "loading"
        mode = next
        generation = UUID.randomUUID().toString()
        if (!send(next.request(item, restore), generation)) cancel()
    }

    fun receive(reply: JSONObject) {
        if (!active || generation.isEmpty() || reply.optString("generation") != generation) return
        val next = reply.optString("state")
        if (next == "ack") return
        if (route != current()) return refresh()
        stop()
        state = next
        if (next != "audio") playing = reply.optString("item")
        if (next == "quiet") { generation = ""; cancel() }
        if (next == "audio") runCatching {
            play(Base64.decode(reply.getString("pcm"), Base64.DEFAULT), reply.getString("ticket"))
        }.onFailure { cancel(); state = "unavailable" }
    }

    private fun play(bytes: ByteArray, ticket: String) {
        val id = route!!.id
        val device = manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).single { it.id == id }
        lateinit var requestFocus: AudioFocusRequest
        val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            .setAudioAttributes(attributes).setWillPauseWhenDucked(true)
            .setOnAudioFocusChangeListener({ change -> if (change < 0 && focus === requestFocus) cancel() }, main).build()
        requestFocus = request
        check(manager.requestAudioFocus(request) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED)
        focus = request
        val player = AudioTrack.Builder().setAudioAttributes(attributes)
            .setAudioFormat(AudioFormat.Builder().setSampleRate(24000).setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
            .setTransferMode(AudioTrack.MODE_STREAM).build()
        track = player
        check(player.setPreferredDevice(device))
        player.addOnRoutingChangedListener(AudioRouting.OnRoutingChangedListener {
            if (track === player && player.routedDevice?.id != id) cancel()
        }, main)
        // Start with silence. Preferred device is advisory. Verify the actual track before feeding any words.
        player.play()
        val silence = ByteArray(1920)
        val lead = player.write(silence, 0, silence.size, AudioTrack.WRITE_NON_BLOCKING)
        check(lead > 0)
        var offset = 0
        var attempts = 0
        val pump = object : Runnable {
            override fun run() {
                if (track !== player) return
                val routed = player.routedDevice
                if (routed == null && offset == 0 && attempts++ < 40) { main.postDelayed(this, 10); return }
                if (routed?.id != id || (offset == 0 && route != current())) { cancel(); refresh(); return }
                if (offset < bytes.size) {
                    val n = player.write(bytes, offset, minOf(960, bytes.size - offset), AudioTrack.WRITE_NON_BLOCKING)
                    if (n < 0) return cancel()
                    offset += n
                }
                main.postDelayed(this, 10)
            }
        }
        player.setPlaybackPositionUpdateListener(object : AudioTrack.OnPlaybackPositionUpdateListener {
            override fun onPeriodicNotification(track: AudioTrack) {}
            override fun onMarkerReached(done: AudioTrack) {
                if (track !== done) return
                stop()
                state = "idle"
                playing = ""
                send(JSONObject().put("op", "speech").put("mode", "ended").put("ticket", ticket), UUID.randomUUID().toString())
            }
        }, main)
        check(player.setNotificationMarkerPosition((bytes.size + lead) / 2) == AudioTrack.SUCCESS)
        main.post(pump)
        main.postDelayed({ if (track === player) cancel() }, 33000)
    }
}
