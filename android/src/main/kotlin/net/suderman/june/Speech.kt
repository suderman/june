package net.suderman.june

import android.content.*
import android.media.*
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.util.Log
import androidx.compose.runtime.*
import org.json.JSONObject
import java.util.UUID
import kotlin.math.abs

private val BLUETOOTH = setOf(
    AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLE_HEADSET, AudioDeviceInfo.TYPE_BLE_SPEAKER, AudioDeviceInfo.TYPE_HEARING_AID,
)

// Device ids last only for one connection. Never restore by product name, type alone or a masked address.
internal fun outputKey(type: Int, address: String): String? {
    val identity = when (type) {
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "internal"
        in BLUETOOTH -> address.uppercase().takeIf {
            it.matches(Regex("([0-9A-F]{2}:){5}[0-9A-F]{2}")) &&
                it !in listOf("00:00:00:00:00:00", "02:00:00:00:00:00", "FF:FF:FF:FF:FF:FF")
        } ?: return null
        else -> return null // Wired jacks and USB bus positions cannot distinguish two accessories.
    }
    return java.security.MessageDigest.getInstance("SHA-256").digest("$type/$identity".toByteArray())
        .joinToString("") { "%02x".format(it) }
}

internal enum class SpeechMode(val wire: String, val label: String) {
    Manual("manual", "Manual"),
    Filtered("auto", "Automatic · filtered"),
    Everything("all", "Automatic · read everything");

    /**
     * `local` asks for the words, to speak on this phone, instead of kit's audio, and `cast` for clankers' reports too, each
     * in its own voice. Without `patter`, Automatic leaves it out.
     */
    fun request(item: String? = null, restore: Boolean = false, local: Boolean = false, arrived: Boolean = false, patter: Boolean = false, cast: Boolean = false) =
        JSONObject().put("op", "speech").put("mode", wire).put("restore", restore).put("item", if (restore) null else item)
            .put("local", if (local) true else null).put("cast", if (local && cast) true else null).put("arrived", if (arrived) true else null).put("patter", patter)

    companion object {
        fun saved(value: Any?) = when (value) {
            true, "auto" -> Filtered // Earlier versions stored a Boolean.
            "all" -> Everything
            else -> Manual
        }
    }
}

internal data class SpeechGesture(val item: String, val active: Boolean, val version: Int,
                                 val ticket: String = "", val paused: Boolean = false) {
    val action get() = when {
        !active -> "Play"
        ticket.isEmpty() -> "Stop"
        paused -> "Resume"
        else -> "Pause"
    }
    fun current(playing: String, outputVersion: Int) = version == outputVersion && active == (playing == item)
}

/** Sound on its way to the guarded track. Kit's comes whole; this phone's voice adds pieces until it has `ended`. */
internal class Sound(first: ByteArray, var ended: Boolean) {
    private val pieces = ArrayDeque(listOf(first))
    private var offset = 0
    var total = first.size
        private set

    /** The end of the quiet passed over since [lead], until her words begin. */
    private var hush: ByteArray? = null

    fun add(piece: ByteArray) {
        val sound = hush?.let { before ->
            val all = before + piece
            val at = (0 until all.size / 2).firstOrNull { abs((all[2 * it + 1].toInt() shl 8) or (all[2 * it].toInt() and 255)) > QUIET }
            if (at == null) { hush = all.takeLast(ONSET * 2).toByteArray(); return }
            hush = null
            all.copyOfRange(maxOf(0, at - ONSET) * 2, all.size)
        } ?: piece
        pieces += sound
        total += sound.size
    }

    /**
     * Put PIECE before everything else, while none of it has been fed. Her words then follow at once: the voice begins
     * with up to a second of near-silence, which would be a long wait after a sound that announces her.
     */
    fun lead(piece: ByteArray) {
        val held = pieces.toList()
        pieces.clear()
        total = 0
        add(piece)
        hush = ByteArray(0)
        held.forEach(::add)
    }

    private companion object {
        /** 50 decibels below the loudest. */
        const val QUIET = 100
        /** Kept before the first louder sample, in samples: a soft consonant may begin 40 ms earlier. */
        const val ONSET = 960
    }

    /** Offer up to 20 ms to WRITE(bytes, offset, size), which answers how much it took. Null when nothing is waiting. */
    fun feed(write: (ByteArray, Int, Int) -> Int): Int? {
        val piece = pieces.firstOrNull() ?: return null
        val took = write(piece, offset, minOf(960, piece.size - offset))
        if (took > 0) offset += took
        if (offset == piece.size) { pieces.removeFirst(); offset = 0 }
        return took
    }
}

/**
 * What Jon hears just before June speaks, so that the first sound is not her first word: WAV (res/raw/attention.wav, 24 kHz
 * mono s16, two soft notes, A4 and E5), then a moment of quiet. Part of the reply's own sound, so it goes only where that
 * goes and stops when that stops.
 */
internal class Attention(wav: ByteArray) {
    private val pcm = wav.copyOfRange(44, wav.size) + ByteArray(24000 * 18 / 100 * 2)
    private var last = ""

    /** Put it before SOUND where reply ITEM begins. A long reply comes in several, under one GENERATION. */
    fun open(sound: Sound, generation: String, item: String) {
        val reply = "$generation $item"
        if (reply != last) sound.lead(pcm)
        last = reply
    }
}

/** Where June would be heard: KEY names the output from one connection to the next, and is null when nothing can. */
internal data class Route(val id: Int, val key: String?, val label: String, val masked: Boolean, val speaker: Boolean) {
    companion object {
        val SOUND: AudioAttributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
            .setAllowedCapturePolicy(AudioAttributes.ALLOW_CAPTURE_BY_NONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()

        fun now(manager: AudioManager) = runCatching {
            val device = manager.getAudioDevicesForAttributes(SOUND).singleOrNull() ?: return@runCatching null
            val key = outputKey(device.type, device.address)?.takeIf { key ->
                manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).count { outputKey(it.type, it.address) == key } == 1
            }
            val label = when (device.type) {
                AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "Speaker"
                AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> "Wired"
                else -> device.productName.toString().ifBlank { "External" }
            }
            Route(device.id, key, label, device.type in BLUETOOTH && outputKey(device.type, device.address) == null,
                device.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER)
        }.getOrNull()
    }
}

/** How it ended when June was speaking: to the last word, cut short or not at all, or because another app has the sound now. */
internal enum class Ending { Said, Failed, Taken }

/** Speaks June's replies on the current output. IN BACKGROUND it speaks only what it is asked to (Speaking.kt). */
class Speech(context: Context, private val background: Boolean = false, private val send: (JSONObject, String) -> Boolean) {
    companion object {
        private val listeners = LinkedHashSet<Speech>()

        /** Jon starts to speak: whatever June is saying or about to, on any screen or none, is dropped. */
        internal fun quiet() = listeners.toList().forEach { if (it.busy) it.hush() }

        /** While this one is set, nothing else of June speaks (HandsFree.kt). */
        internal var only: Speech? = null

        /** How to read an answer to words he spoke into his headphones: as he chose for them, and all of it unless he chose the filter. */
        internal fun answering(context: Context): SpeechMode {
            val key = Route.now(context.getSystemService(AudioManager::class.java))?.key
            return if (key != null && SpeechMode.saved(prefs(context).all[key]) == SpeechMode.Filtered) SpeechMode.Filtered else SpeechMode.Everything
        }

        private fun prefs(context: Context) = context.getSharedPreferences("speech", Context.MODE_PRIVATE)

        /** Whether her patter is read out unasked, on a screen and in the headphones alike. Off until he chooses it. */
        internal fun patter(context: Context) = prefs(context).getBoolean("patter", false)

        /** How to speak a reply that arrives while June is closed: null where that is off, or now is no time for it. */
        internal fun whileClosed(context: Context): SpeechMode? {
            val manager = context.getSystemService(AudioManager::class.java)
            val route = Route.now(manager) ?: return null
            val key = route.key ?: return null
            val saved = prefs(context)
            if (!saved.getBoolean("closed:$key", false)) return null
            val undisturbed = context.getSystemService(android.app.NotificationManager::class.java)
                .currentInterruptionFilter == android.app.NotificationManager.INTERRUPTION_FILTER_ALL
            if (!mayInterrupt(route.speaker, manager.ringerMode, manager.mode, undisturbed)) return null
            return SpeechMode.saved(saved.all[key]).takeIf { it != SpeechMode.Manual }
        }

        /** Never in a call or Do Not Disturb, nor aloud from a phone that is not to ring. */
        internal fun mayInterrupt(speaker: Boolean, ringer: Int, audio: Int, undisturbed: Boolean) =
            undisturbed && audio == AudioManager.MODE_NORMAL && (!speaker || ringer == AudioManager.RINGER_MODE_NORMAL)
    }

    var supported by mutableStateOf(false)
    /** June sends who else speaks (the daemon's `cast`). */
    var castSupported by mutableStateOf(false)
    /** This phone speaks as others than June too. For replies that come while the app is closed, only she does. */
    val casting get() = castSupported && local && !background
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
    /** That output is this phone's own speaker, which others can hear. */
    var aloud by mutableStateOf(true)
        private set
    var canSave by mutableStateOf(false)
        private set
    /** Bluetooth headphones Android will not name to June, so Automatic cannot be remembered for them. */
    var masked by mutableStateOf(false)
        private set
    /** This phone's own voice speaks, not kit's. One choice for every output; kit until it is made. */
    var local by mutableStateOf(false)
        private set
    /** Patter is spoken too, not only shown. One choice for every output. */
    var patter by mutableStateOf(false)
        private set
    /** The voice menu shows once this phone has a voice, or while it is chosen. */
    var localReady by mutableStateOf(false)
        private set
    /** Replies are spoken on this output while June is closed too, as its Automatic setting says. */
    var whenClosed by mutableStateOf(false)
        private set
    /** She is speaking, or about to, until everything asked for or queued is said. */
    var busy = false
        private set
    /** Told once she is no longer busy, and how that came about. */
    internal var onRest: ((Ending) -> Unit)? = null
    /** The last piece she was given has been heard to its end. */
    private var whole = false
    private val main = Handler(Looper.getMainLooper())
    private val watch = Handler(Looper.getMainLooper())
    // Not the screen's own: she may outlast the screen, and Android drops a destroyed screen's receivers.
    private val context = context.applicationContext
    private val prefs = prefs(context)
    private val manager = context.getSystemService(AudioManager::class.java)
    private val pocket = Pocket(context)
    private val attention by lazy { Attention(context.resources.openRawResource(R.raw.attention).use { it.readBytes() }) }
    private var generation = ""
    private var pauseTicket by mutableStateOf("")
    private var pauseTrack: ((Boolean) -> Unit)? = null
    private var track: AudioTrack? = null
    private var focus: AudioFocusRequest? = null
    private var active = false
    private var route: Route? = null

    private fun current() = Route.now(manager)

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
            listeners += this
            context.registerReceiver(noisy, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), Context.RECEIVER_NOT_EXPORTED)
            manager.registerAudioDeviceCallback(devices, watch)
            local = prefs.getBoolean("local", false)
            localReady = local || pocket.installed
            patter = patter(context)
            if (local) pocket.warm()
            poll.run()
        } else {
            watch.removeCallbacksAndMessages(null)
            manager.unregisterAudioDeviceCallback(devices)
            context.unregisterReceiver(noisy)
            cancel()
            listeners -= this
            pocket.rest()
            route = null
            canSave = false
            masked = false
            whenClosed = false
            output = "No output"
            aloud = true
        }
    }

    internal fun refresh() {
        if (!active) return
        val next = current()
        if (next == route) return
        cancel()
        outputVersion++
        route = next
        output = next?.label ?: "No output"
        aloud = next?.speaker != false
        canSave = next?.key != null
        masked = next?.masked == true
        whenClosed = next?.key?.let { prefs.getBoolean("closed:$it", false) } == true
        if (background) return
        val saved = SpeechMode.saved(next?.key?.let { prefs.all[it] })
        if (saved != SpeechMode.Manual) choose(saved, restore = true)
    }

    private fun stop() {
        pauseTrack = null
        pauseTicket = ""
        pocket.cancel()
        main.removeCallbacksAndMessages(null)
        track?.let { track = null; runCatching { it.setVolume(0f); it.pause(); it.flush() }; it.release() }
        focus?.let { manager.abandonAudioFocusRequest(it); focus = null }
    }

    fun reset() {
        listen(false)
        supported = false
        castSupported = false
    }

    private fun cancel() {
        val notify = generation.isNotEmpty()
        generation = ""
        stop()
        playing = ""
        state = "idle"
        mode = SpeechMode.Manual
        rest()
        if (notify) send(JSONObject().put("op", "speech").put("mode", "quiet"), UUID.randomUUID().toString())
    }

    internal fun select(next: SpeechMode, version: Int) {
        if (!active || version != outputVersion) return
        val key = route?.key ?: return
        if (current() != route) return refresh()
        prefs.edit().putString(key, next.wire).apply()
        choose(next)
    }

    private fun rest(how: Ending = Ending.Failed) {
        if (!busy) return
        busy = false
        onRest?.invoke(how)
    }

    /** Say reply ITEM, which arrived while June was closed. */
    internal fun arrive(item: String, by: SpeechMode) = choose(by, item, arrived = true)

    internal fun speakWhenClosed(on: Boolean, version: Int) {
        if (!active || version != outputVersion) return
        val key = route?.key ?: return
        prefs.edit().putBoolean("closed:$key", on).apply()
        whenClosed = on
    }

    internal fun speakHere(here: Boolean, version: Int) {
        if (!active || version != outputVersion || here == local) return
        prefs.edit().putBoolean("local", here).apply()
        local = here
        choose(mode, restore = true)
        if (here) pocket.warm() else pocket.close()
    }

    internal fun speakPatter(on: Boolean, version: Int) {
        if (!active || version != outputVersion || on == patter) return
        prefs.edit().putBoolean("patter", on).apply()
        patter = on
        // On Manual nothing speaks unasked, so what he plays may go on.
        if (mode != SpeechMode.Manual) choose(mode, restore = true)
    }

    internal fun gesture(item: String, bubble: Boolean): SpeechGesture {
        val active = playing == item
        val ticket = if (active && bubble && (state == "audio" || state == "paused")) pauseTicket else ""
        return SpeechGesture(item, active, outputVersion, ticket, ticket.isNotEmpty() && state == "paused")
    }

    internal fun replay(gesture: SpeechGesture) {
        if (!gesture.current(playing, outputVersion)) return
        if (gesture.ticket.isEmpty()) return choose(mode, if (gesture.active) null else gesture.item)
        if (gesture != this.gesture(gesture.item, true)) return
        if (current() != route) return refresh()
        if (barred) return hush()
        val pause = state == "audio"
        runCatching {
            pauseTrack?.invoke(pause) ?: return
            state = if (pause) "paused" else "audio"
            if (!send(JSONObject().put("op", "speech").put("mode", if (pause) "pause" else "resume")
                    .put("ticket", gesture.ticket), UUID.randomUUID().toString())) cancel()
        }.onFailure { cancel() }
    }

    private fun choose(next: SpeechMode, item: String? = null, restore: Boolean = false, arrived: Boolean = false, how: Ending = Ending.Failed) {
        if (!active || route == null || current() != route) { refresh(); return }
        stop()
        playing = item ?: ""
        state = if (item == null) "idle" else "loading"
        mode = next
        generation = UUID.randomUUID().toString()
        whole = false
        if (item != null) busy = true
        if (!send(next.request(item, restore, local, arrived, patter, casting), generation)) cancel()
        else if (item == null) rest(how)
    }

    /** Another app has the sound: drop what was being said, and go on listening for new replies. */
    internal fun hush() = choose(mode, restore = true, how = Ending.Taken)

    /** This phone's voice failed, not the output: drop what was queued and keep the mode. Never try kit's instead. */
    private fun broken() {
        choose(mode, restore = true)
        if (active) state = "unavailable"
    }

    fun receive(reply: JSONObject) {
        if (!active || generation.isEmpty() || reply.optString("generation") != generation) return
        val next = reply.optString("state")
        if (next == "ack") return
        if (route != current()) return refresh()
        stop()
        state = next
        val sound = next == "audio" || next == "text"
        if (sound || next == "loading") busy = true
        // A part that is announced and never comes was dropped: the voice is stuck, and she has not said it all.
        if (next == "loading") whole = false
        if (!sound) playing = reply.optString("item")
        if (next == "quiet") { generation = ""; cancel() }
        // The daemon also rests when it had to drop what was left.
        if (next == "idle" || next == "unavailable") rest(if (next == "idle" && whole) Ending.Said else Ending.Failed)
        if (!sound) return
        whole = false
        if ((next == "text") != local) return broken()
        // Never into Jon's own recording: the words are on the screen, and he can play them.
        if (barred) return hush()
        val ticket = reply.optString("ticket")
        if (reply.optBoolean("pausable")) pauseTicket = ticket
        if (local) speak(reply.optString("text"), ticket, reply.optJSONArray("voices")?.let { ids -> (0 until ids.length()).map(ids::optString) })
        else start(ticket) { Sound(Base64.decode(reply.getString("pcm"), Base64.DEFAULT), ended = true) }
    }

    private val barred get() = Dictation.recording || only.let { it != null && it !== this }

    private fun start(ticket: String, sound: () -> Sound) {
        if (barred) return hush()
        runCatching { play(sound().also { attention.open(it, generation, playing) }, ticket) }.onFailure { cancel(); state = "unavailable" }
    }

    /** Say WORDS on this phone, playing from the first piece on: June's, or with the first of VOICES that is here. */
    private fun speak(words: String, ticket: String, voices: List<String>? = null) {
        state = "loading"
        // What he said is being recognised in the voice's own process: a moment later, then.
        if (Dictation.listening) { main.postDelayed({ speak(words, ticket, voices) }, 100); return }
        val asked = SystemClock.elapsedRealtime()
        // Without a recording of theirs nobody says it, never June in their place. That, or a voice of theirs that fails, does
        // not take June's reply behind it along: Automatic goes on to that.
        val voice = voices?.let { Pocket.holds(context, it) }
        val failed: () -> Unit = if (voices == null || mode == SpeechMode.Manual) ::broken else ({ said(ticket) })
        if (voices != null && voice == null) return failed()
        var sound: Sound? = null
        pocket.speak(words, voice, { pcm ->
            val started = sound
            when {
                pcm == null -> if (started == null) failed() else started.ended = true
                started != null -> started.add(pcm)
                route != current() -> refresh()
                else -> {
                    Log.i(TAG, "voice: first piece after ${SystemClock.elapsedRealtime() - asked} ms")
                    state = "audio"
                    sound = Sound(pcm, ended = false).also { start(ticket) { it } }
                }
            }
        }, failed)
    }

    /** On to whatever comes after TICKET. */
    private fun said(ticket: String) {
        stop()
        state = "idle"
        playing = ""
        send(JSONObject().put("op", "speech").put("mode", "ended").put("ticket", ticket), UUID.randomUUID().toString())
    }

    private fun play(sound: Sound, ticket: String) {
        val id = route!!.id
        val device = manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).single { it.id == id }
        lateinit var requestFocus: AudioFocusRequest
        val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            .setAudioAttributes(Route.SOUND).setWillPauseWhenDucked(true)
            .setOnAudioFocusChangeListener({ change ->
                // A notification's sound, her own replies' included, only lowers her for its moment.
                if (focus === requestFocus) when (change) {
                    AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> track?.setVolume(0.3f)
                    AudioManager.AUDIOFOCUS_GAIN -> track?.setVolume(1f)
                    else -> if (change < 0) hush()
                }
            }, main).build()
        requestFocus = request
        check(manager.requestAudioFocus(request) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED)
        focus = request
        val player = AudioTrack.Builder().setAudioAttributes(Route.SOUND)
            .setAudioFormat(AudioFormat.Builder().setSampleRate(24000).setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
            .setTransferMode(AudioTrack.MODE_STREAM).build()
        track = player
        check(player.setPreferredDevice(device))
        player.addOnRoutingChangedListener(AudioRouting.OnRoutingChangedListener {
            if (track === player && state != "paused" && player.routedDevice?.id != id) cancel()
        }, main)
        // Pieces may come slower than they play. By default a track that ran dry waits for a full buffer, which the last never fills.
        if (!sound.ended) player.setStartThresholdInFrames(240)
        // Start with silence. Preferred device is advisory. Verify the actual track before feeding any words.
        player.play()
        val silence = ByteArray(1920)
        val lead = player.write(silence, 0, silence.size, AudioTrack.WRITE_NON_BLOCKING)
        check(lead > 0)
        var fed = 0
        var began = 0L
        var marked = false
        var attempts = 0
        val pump = object : Runnable {
            override fun run() {
                if (track !== player) return
                val routed = player.routedDevice
                if (routed == null && fed == 0 && attempts++ < 40) { main.postDelayed(this, 10); return }
                if (routed?.id != id || (fed == 0 && route != current())) { cancel(); refresh(); return }
                val n = sound.feed { bytes, from, size -> player.write(bytes, from, size, AudioTrack.WRITE_NON_BLOCKING) } ?: 0
                if (n < 0) return cancel()
                if (fed == 0) began = SystemClock.elapsedRealtime()
                fed += n
                if (sound.ended && !marked) {
                    marked = true
                    if (player.setNotificationMarkerPosition((sound.total + lead) / 2) != AudioTrack.SUCCESS) return cancel()
                }
                main.postDelayed(this, 10)
            }
        }
        // A marker already posted when Pause wins must not start the next section.
        var finished = false
        val marker = object : AudioTrack.OnPlaybackPositionUpdateListener {
            override fun onPeriodicNotification(track: AudioTrack) {}
            override fun onMarkerReached(done: AudioTrack) {
                if (track !== done) return
                if (state == "paused") { finished = true; return }
                // Much more time than sound means the voice could not keep up, or something held this thread.
                if (local) Log.i(TAG, "voice: ${sound.total / 48} ms of sound took ${SystemClock.elapsedRealtime() - began} ms")
                whole = true
                said(ticket)
            }
        }
        player.setPlaybackPositionUpdateListener(marker, main)
        val timeout = Runnable { if (track === player) cancel() }
        pauseTrack = { pause ->
            main.removeCallbacks(timeout)
            if (pause) {
                player.pause()
                main.removeCallbacks(pump)
                main.postDelayed(timeout, 300000)
            } else if (finished) {
                main.post { marker.onMarkerReached(player) }
            } else {
                player.play()
                main.post(pump)
                main.postDelayed(timeout, 33000)
            }
        }
        main.post(pump)
        main.postDelayed(timeout, 33000)
    }
}
