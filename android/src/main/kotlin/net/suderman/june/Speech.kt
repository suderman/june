package net.suderman.june

import android.content.*
import android.media.*
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.util.Log
import androidx.compose.runtime.*
import org.json.JSONArray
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
     * in its own voice. Without `patter`, Automatic leaves it out. `items` are the living comic's lines, in order, in place of
     * one item, and with `own` it asks for what arrives itself.
     */
    fun request(item: String? = null, restore: Boolean = false, local: Boolean = false, arrived: Boolean = false, patter: Boolean = false, cast: Boolean = false,
                items: List<String>? = null, own: Boolean = false) =
        JSONObject().put("op", "speech").put("mode", wire).put("restore", restore).put("item", if (restore) null else item)
            .put("local", if (local) true else null).put("cast", if (local && cast) true else null).put("arrived", if (arrived) true else null).put("patter", patter)
            .put("items", items?.let(::JSONArray)).put("own", if (own) true else null)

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
    private var led = 0
    private var given = 0

    /** Where in her words FRAMES of the whole are, in seconds: less than 0 while she is only announced. */
    fun place(frames: Long) = (frames * 2 - if (led == 0) 0 else if (hush != null) led else total - given) / 48000f

    fun add(piece: ByteArray) {
        given += piece.size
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
        led = piece.size
        given = 0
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

/**
 * What the living comic hears of the lines it asked for (Telling.kt), on the main thread, as src/listen.ts tells the
 * desktop's. The daemon hands a line over in parts, one after another.
 */
internal interface Lines {
    /** Of the lines asked for, those that will be said. */
    fun said(items: List<String>)
    /** The next part of ITEM, spelled as on screen. */
    fun words(item: String, text: String)
    /**
     * More of that part's sound is made: its MOUTH levels (Mouth.kt) and the seconds at which its sentences begin. Once it all
     * is, how long it takes, and whether the line ends there.
     */
    fun made(item: String, mouth: String, starts: List<Float>, seconds: Float?, last: Boolean)
    /** ITEM has been heard to its end, or cannot be said here. */
    fun over(item: String, unsaid: Boolean)
    /** The rest is cut off, or the voice FAILED. */
    fun dropped(failed: Boolean)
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

/** Whoever says the living comic's lines: June's voice, or a programme that goes on by itself and is only followed. */
internal interface Teller {
    val state: String
    fun stage(lines: Lines?, news: Boolean)
    fun say(items: List<String>, arrived: Boolean): Boolean
    fun go(item: String)
    fun skip(item: String, at: Float?)
    fun hold()
    fun hush()
    fun along(): Float?
    fun ring(wav: ByteArray)
}

/** How it ended when June was speaking: to the last word, cut short or not at all, or because another app has the sound now. */
internal enum class Ending { Said, Failed, Taken }

/** One piece of this phone's voice, 80 ms, and the rest a new sentence has in front, in bytes (Pocket.kt). */
private const val PIECE = 3840
private const val REST = 7200

/** Replies that arrived while Jon was recording in classic Strip mode, kept in order until recording ends. */
internal class DeferredReplies(private val limit: Int = 12) {
    private val items = ArrayDeque<String>()
    val isEmpty get() = items.isEmpty()

    fun add(item: String) {
        if (item.isEmpty() || item in items) return
        while (items.size >= limit) items.removeFirst()
        items.addLast(item)
    }

    fun takeAll(): List<String> = items.toList().also { items.clear() }
    fun clear() = items.clear()
}

/**
 * Speaks June's replies on the current output. IN BACKGROUND it speaks only what it is asked to (Speaking.kt). For the
 * PROGRAMME, Radio June (Workshop.kt), it says that one's lines alone: Automatic is nothing to it, the sound is asked for
 * by the programme as a whole, and it makes nothing while anyone else here has the voice.
 */
class Speech(context: Context, private val background: Boolean = false, private val send: (JSONObject, String) -> Boolean, private val programme: Boolean = false) {
    companion object {
        private val listeners = LinkedHashSet<Speech>()

        /** Jon starts to speak: whatever June is saying or about to, on any screen or none, is dropped. */
        internal fun quiet() {
            Speaking.stopAnnouncements()
            Workshop.give()
            Recital.giveWay()
            listeners.toList().forEach { if (it.busy) it.quietForRecording() }
        }

        /** Jon finished recording and recognition: speak any replies deferred meanwhile on classic Strip screens. */
        internal fun unquiet() {
            if (Dictation.capturing || Dictation.listening) return
            listeners.toList().forEach { it.releaseDeferred() }
        }

        /** June speaks here, or is about to, other than on the radio. */
        internal val taken get() = only != null || Recital.busy || listeners.any { !it.programme && it.busy }

        /** While this one is set, nothing else of June speaks (HandsFree.kt). */
        internal var only: Speech? = null
            set(value) { field = value; if (value != null) Speaking.stopAnnouncements(); Workshop.floor() }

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
    /** The daemon says several lines in order (its `lines`). */
    var linesSupported by mutableStateOf(false)
    /** The daemon says an agent's reply it is sent (its `read`). */
    var readSupported by mutableStateOf(false)
    /** An agent's last reply can be read aloud here, in its clanker's voice, which is always this phone's own. */
    val reads get() = readSupported && castSupported && localReady && !background && !programme
    /** The living comic can have its lines said, always by this phone's own voice. */
    val stages get() = linesSupported && castSupported && localReady && !background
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
        private set(value) {
            if (field == value) return
            field = value
            if (value && bulletin == null && !programme) Speaking.stopAnnouncements()
            if (!programme) Workshop.floor()
        }
    /** Told of a new output, or of null once the one in use has gone, and what it was. */
    internal var onRoute: ((Route?, Route?) -> Unit)? = null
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
    /** The agent's reply last asked for: its item, and its words and whose they are. */
    private var reading: Pair<String, JSONObject>? = null
    /** The living comic while it is in sight, and whether what arrives is its own to ask for. */
    private var stage: Lines? = null
    private var own = false
    /** What was asked for is said by this phone, and its lines are the living comic's. */
    private var words = false
    private var staged = false
    /** The first of them was not asked for by the user, and is still to be announced. */
    private var news = false
    /** The line the daemon is at. The next begins once the living comic lets it (`turn`). */
    private var line = ""
    private var turn = ""
    private var freed: (() -> Unit)? = null
    private var ahead: Made? = null
    /** The part in hand goes on so many seconds into it, or is over with -1, or without any is silent until then. */
    private var jump: ((Float?) -> Unit)? = null
    /** Told when a part has been heard, and asked how far along it is. */
    private var heard: (() -> Unit)? = null
    private var along: (() -> Float)? = null
    private var pauseTicket by mutableStateOf("")
    private var pauseTrack: ((Boolean) -> Unit)? = null
    private var track: AudioTrack? = null
    private var focus: AudioFocusRequest? = null
    private var bulletin: Playback? = null
    private var active = false
    private var route: Route? = null
    private val deferred = DeferredReplies()

    private fun current() = Route.now(manager)

    private val noisy = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (!active) return
            val was = route
            cancel()
            onRoute?.invoke(was, null)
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
        val was = route
        cancel()
        outputVersion++
        route = next
        output = next?.label ?: "No output"
        aloud = next?.speaker != false
        canSave = next?.key != null
        masked = next?.masked == true
        whenClosed = next?.key?.let { prefs.getBoolean("closed:$it", false) } == true
        onRoute?.invoke(was, next)
        if (background || programme) return
        val saved = SpeechMode.saved(next?.key?.let { prefs.all[it] })
        if (saved != SpeechMode.Manual) choose(saved, restore = true)
    }

    /** KEEP what is being made for later. */
    private fun stop(keep: Boolean = false) {
        pauseTrack = null
        pauseTicket = ""
        freed = null
        jump = null
        heard = null
        along = null
        if (!keep) { ahead = null; pocket.cancel() }
        main.removeCallbacksAndMessages(null)
        track?.let { track = null; runCatching { it.setVolume(0f); it.pause(); it.flush() }; runCatching { it.release() } }
        focus?.let { focus = null; runCatching { manager.abandonAudioFocusRequest(it) } }
        bulletin = null
    }

    fun reset() {
        listen(false)
        supported = false
        castSupported = false
        linesSupported = false
        readSupported = false
    }

    private fun cancel() {
        val notify = generation.isNotEmpty()
        generation = ""
        deferred.clear()
        stop()
        playing = ""
        state = "idle"
        mode = SpeechMode.Manual
        if (staged) drop()
        rest()
        if (notify) send(JSONObject().put("op", "speech").put("mode", "quiet"), UUID.randomUUID().toString())
    }

    internal fun select(next: SpeechMode, version: Int) {
        if (!active || version != outputVersion) return
        val key = route?.key ?: return
        if (current() != route) return refresh()
        if (next == SpeechMode.Manual) deferred.clear()
        prefs.edit().putString(key, next.wire).apply()
        choose(next)
    }

    private fun rest(how: Ending = Ending.Failed) {
        if (!busy) return
        busy = false
        // The living comic borrowed the voice, which nobody else here uses.
        if (!local) pocket.rest()
        onRest?.invoke(how)
    }

    /** Say reply ITEM, which arrived while June was closed. */
    internal fun arrive(item: String, by: SpeechMode) = choose(by, item, arrived = true)

    /** Re-take speech ownership if Automatic is saved for the current output and another device took it meanwhile. */
    internal fun reclaim() {
        if (background || !active || mode != SpeechMode.Manual) return
        val next = current() ?: return
        if (next != route) { refresh(); return }
        val saved = SpeechMode.saved(next.key?.let { prefs.all[it] })
        if (saved != SpeechMode.Manual) choose(saved, restore = true)
    }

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
        deferred.clear()
        if (gesture.ticket.isEmpty()) return choose(mode, if (gesture.active) null else gesture.item)
        if (gesture != this.gesture(gesture.item, true)) return
        hold()
    }

    /** Read agent reply ITEM, TEXT, in CLANKER's voice or its HARNESS's, or do to it what GESTURE, its button's, says. */
    internal fun read(gesture: SpeechGesture, text: String, harness: String, clanker: String) {
        if (!gesture.active) reading = gesture.item to JSONObject().put("text", text).put("harness", harness).put("clanker", clanker)
        replay(gesture)
    }

    /** Pause what is heard, or go on with it. */
    internal fun hold() {
        val ticket = pauseTicket
        if (ticket.isEmpty() || state != "audio" && state != "paused") return
        if (current() != route) return refresh()
        if (barred) return hush()
        val pause = state == "audio"
        runCatching {
            pauseTrack?.invoke(pause) ?: return
            state = if (pause) "paused" else "audio"
            if (!send(JSONObject().put("op", "speech").put("mode", if (pause) "pause" else "resume")
                    .put("ticket", ticket), UUID.randomUUID().toString())) cancel()
        }.onFailure { cancel() }
    }

    /** LINES is in sight, or no longer: what it had begun goes on by itself. NEWS is its own to ask for. */
    internal fun stage(lines: Lines?, news: Boolean) {
        stage = lines
        if (lines == null && staged) if (state == "paused") hush() else freed?.let { freed = null; it() }
        val mine = lines != null && news && stages
        if (mine == own) return
        own = mine
        if (generation.isNotEmpty()) send(JSONObject().put("op", "speech").put("mode", "own").put("own", own), UUID.randomUUID().toString())
    }

    /** Say these lines in order, each once it is let go. ARRIVED: they are news, read as the mode filters it. False: nobody can. */
    internal fun say(items: List<String>, arrived: Boolean): Boolean {
        if (stage == null || !stages || !active || route == null) return false
        choose(mode, arrived = arrived, lines = items)
        return staged
    }

    /** Whoever says ITEM is ready to: let it be heard. "" holds what has not begun. */
    internal fun go(item: String) {
        turn = item
        if (item.isNotEmpty() && item == line) freed?.let { freed = null; it() }
    }

    /** The reader skips on within ITEM: AT seconds into the part of it in hand, past it with -1, or silent until told with null. */
    internal fun skip(item: String, at: Float?) { if (item == line) jump?.invoke(at) }

    /** Seconds into the part being heard, or null while none is. */
    internal fun along() = if (state == "audio" || state == "paused") along?.invoke() else null

    private fun drop(failed: Boolean = false) {
        staged = false
        stage?.dropped(failed)
    }

    private fun choose(next: SpeechMode, item: String? = null, restore: Boolean = false, arrived: Boolean = false, how: Ending = Ending.Failed, lines: List<String>? = null, stageLines: Boolean = lines != null) {
        if (!active || route == null || current() != route) { refresh(); return }
        stop()
        if (staged && !stageLines) drop()
        staged = stageLines
        news = staged && arrived
        line = ""
        turn = ""
        words = local || stage != null && stages || (background && localReady && item?.contains("#w") == true) || item != null && item == reading?.first
        val cast = words && castSupported
        playing = item ?: ""
        state = if (item == null && lines == null) "idle" else "loading"
        mode = next
        generation = UUID.randomUUID().toString()
        whole = false
        val asked = item != null || lines != null
        if (asked) busy = true
        Log.i(TAG, "speech: choose mode=${next.wire} item=${item ?: "-"} lines=${lines?.size ?: 0} restore=$restore arrived=$arrived local=$words cast=$cast own=$own bg=$background")
        if (!send(next.request(item, restore, words, arrived, patter, cast, lines, own).put("read", reading?.takeIf { it.first == item }?.second), generation)) cancel()
        else if (!asked) rest(how)
    }

    /** Another app has the sound: drop what was being said, and go on listening for new replies. */
    internal fun hush() = choose(mode, restore = true, how = Ending.Taken)

    private fun quietForRecording() {
        if (!staged && !programme && !background && mode != SpeechMode.Manual && state == "loading" && playing.isNotEmpty()) deferred.add(playing)
        hush()
    }

    private fun releaseDeferred() {
        if (staged || programme || background || !active || barred || busy || mode == SpeechMode.Manual || deferred.isEmpty) return
        val batch = deferred.takeAll()
        Log.i(TAG, "speech: resuming ${batch.size} deferred reply(s)")
        choose(mode, item = batch.singleOrNull(), arrived = true, lines = batch.takeIf { it.size > 1 }, stageLines = false)
    }

    /** This phone's voice failed, not the output: drop what was queued and keep the mode. Never try kit's instead. */
    private fun broken() {
        if (staged) drop(failed = true)
        choose(mode, restore = true)
        if (active) state = "unavailable"
    }

    fun receive(reply: JSONObject) {
        if (!active || generation.isEmpty() || reply.optString("generation") != generation) return
        val next = reply.optString("state")
        if (next == "ack") {
            if (staged) reply.strings("said")?.let { Log.i(TAG, "speech: ack said=${it.size}"); stage?.said(it) }
            return
        }
        if (route != current()) return refresh()
        // A line's own voice may be in the making already.
        stop(keep = staged && (next == "loading" || next == "text"))
        state = next
        val sound = next == "audio" || next == "text"
        if (sound || next == "loading") busy = true
        // A part that is announced and never comes was dropped: the voice is stuck, and she has not said it all.
        if (next == "loading") { whole = false; line = reply.optString("item") }
        if (staged && !sound && next != "loading") drop(failed = next == "unavailable")
        if (!sound) playing = reply.optString("item")
        if (next == "quiet" || next == "unavailable") Log.i(TAG, "speech: state=$next item=${reply.optString("item").ifEmpty { "-" }} bg=$background")
        if (next == "quiet") { generation = ""; cancel() }
        // The daemon also rests when it had to drop what was left.
        if (next == "idle" || next == "unavailable") rest(if (next == "idle" && whole) Ending.Said else Ending.Failed)
        if (!sound) return
        whole = false
        if ((next == "text") != words) return broken()
        // Never into Jon's own recording: defer arrived Strip replies until recording ends; Living Comic holds its own.
        if (barred) {
            if (!staged && !programme && !background && Dictation.recording && mode != SpeechMode.Manual && playing.isNotEmpty()) deferred.add(playing)
            Log.i(TAG, "speech: barred item=${reply.optString("item").ifEmpty { "-" }}")
            return hush()
        }
        val ticket = reply.optString("ticket")
        if (reply.optBoolean("pausable")) pauseTicket = ticket
        if (staged) tell(reply, ticket)
        else if (words) speak(reply.optString("text"), ticket, reply.strings("voices"))
        else start(ticket) { Sound(Base64.decode(reply.getString("pcm"), Base64.DEFAULT), ended = true) }
    }

    private fun JSONObject.strings(key: String) = optJSONArray(key)?.let { all -> (0 until all.length()).map(all::optString) }

    private val barred get() = Dictation.recording || only.let { it != null && it !== this }

    private fun start(ticket: String, sound: () -> Sound) {
        if (barred) {
            if (!staged && !programme && !background && Dictation.recording && mode != SpeechMode.Manual && playing.isNotEmpty()) deferred.add(playing)
            return hush()
        }
        runCatching { play(sound().also { if (!staged || news) attention.open(it, generation, playing); news = false }, ticket) }.onFailure { cancel(); state = "unavailable" }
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
        if (voices != null && voice == null) { Log.i(TAG, "speech: no local voice for item=$playing"); return failed() }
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

    /** Words being made or made, to be heard when their turn comes. */
    private class Made(val text: String, val voice: String?) {
        val pieces = ArrayList<ByteArray>()
        var done = false
        var failed = false
        var changed: () -> Unit = {}
    }

    private fun make(text: String, voice: String?) = Made(text, voice).also { made ->
        pocket.speak(text, voice, { pcm -> if (pcm == null) made.done = true else made.pieces += pcm; made.changed() }, { made.failed = true; made.changed() })
    }

    /** Say the next part of a line of the living comic's, once it is let go, and make what follows it meanwhile. As src/listen.ts. */
    private fun tell(reply: JSONObject, ticket: String) {
        state = "loading"
        if (Dictation.listening) { main.postDelayed({ tell(reply, ticket) }, 100); return }
        val item = line
        val text = reply.optString("text")
        val voices = reply.strings("voices")
        val voice = voices?.let { Pocket.holds(context, it) }
        val failed: () -> Unit = if (voices == null) ::broken else ({ stage?.over(item, unsaid = true); said(ticket) })
        if (voices != null && voice == null) return failed()
        stage?.words(item, reply.optString("shown").ifEmpty { text })
        val made = ahead?.takeIf { it.text == text && it.voice == voice } ?: make(text, voice)
        ahead = null
        val last = !reply.optBoolean("more")
        val mouth = MouthTrack()
        var levels = ""
        var starts = listOf(0f)
        var length = 0
        var read = 0
        var told = false
        fun follow() {
            while (read < made.pieces.size) {
                val piece = made.pieces[read]
                // A sentence after the first opens with its rest in the same piece.
                if (read > 0 && piece.size > PIECE) starts = starts + (length + REST) / 48000f
                length += piece.size
                levels += mouth.push(piece)
                read++
            }
            if (told || !made.done && levels.length < 6) return
            told = made.done
            if (told) levels += mouth.end()
            stage?.made(item, levels, starts, if (told) length / 48000f else null, told && last)
            levels = ""
            starts = emptyList()
        }
        var sound: Sound? = null
        var fed = 0
        // After a skip the sound begins FROM bytes in.
        var from = 0
        var silent = false
        fun open() {
            if (route != current()) return refresh()
            state = "audio"
            fed = made.pieces.size
            val whole = java.io.ByteArrayOutputStream().also { out -> made.pieces.forEach(out::write) }.toByteArray()
            val all = Sound(whole.copyOfRange(from, whole.size), ended = made.done)
            sound = all
            heard = { if (last) stage?.over(item, unsaid = false) }
            start(ticket) { all }
            if (from > 0) along?.let { place -> val before = from / 48000f; along = { before + place() } }
        }
        made.changed = changed@{
            if (made.failed || made.done && made.pieces.isEmpty()) return@changed failed()
            follow()
            if (made.done && ahead == null && !Dictation.listening && !(programme && taken)) reply.optJSONObject("next")?.let { next ->
                val theirs = next.strings("voices")
                val whose = theirs?.let { Pocket.holds(context, it) }
                if (theirs == null || whose != null) ahead = make(next.optString("text"), whose)
            }
            val playing = sound
            if (playing != null) {
                while (fed < made.pieces.size) playing.add(made.pieces[fed++])
                playing.ended = made.done
            } else if (silent || !made.done && made.pieces.sumOf { it.size } <= from) return@changed
            else if (stage == null || turn == item) open()
            else freed = ::open
        }
        jump = { at ->
            // The daemon has the line held as well.
            if (state == "paused") send(JSONObject().put("op", "speech").put("mode", "resume").put("ticket", ticket), UUID.randomUUID().toString())
            quieten()
            state = "loading"
            sound = null
            freed = null
            pauseTicket = ticket.takeIf { reply.optBoolean("pausable") }.orEmpty()
            val size = made.pieces.sumOf { it.size }
            val to = at?.let { (it * 24000).toInt() * 2 }
            if (at != null && (at < 0 || made.done && to!! >= size)) {
                made.changed = {}
                if (!made.done) pocket.cancel()
                if (last) stage?.over(item, unsaid = false)
                said(ticket)
            } else {
                silent = at == null
                if (to != null) from = to
                made.changed()
            }
        }
        if (made.pieces.isNotEmpty() || made.done || made.failed) made.changed()
    }

    /** Ring WAV (mono s16) once, for news that waits. Never into the user's own words, nor over hands-free talk. */
    internal fun ring(wav: ByteArray) {
        if (!active || route == null || barred || wav.size <= 44) return
        runCatching {
            val head = java.nio.ByteBuffer.wrap(wav).order(java.nio.ByteOrder.LITTLE_ENDIAN)
            val player = AudioTrack.Builder().setAudioAttributes(Route.SOUND)
                .setAudioFormat(AudioFormat.Builder().setSampleRate(head.getInt(24)).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
                .setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(wav.size - 44).build()
            player.write(wav, 44, wav.size - 44)
            player.notificationMarkerPosition = (wav.size - 44) / 2
            player.setPlaybackPositionUpdateListener(object : AudioTrack.OnPlaybackPositionUpdateListener {
                override fun onPeriodicNotification(track: AudioTrack) {}
                override fun onMarkerReached(track: AudioTrack) = track.release()
            }, watch)
            player.play()
        }
    }

    /** Lower it for another app's moment, or no longer. */
    internal fun lower(on: Boolean) { low = on; track?.setVolume(if (on) 0.3f else 1f) }
    private var low = false

    /** Its voice as the living comic asks for it (Telling.kt). */
    internal val teller = object : Teller {
        override val state get() = this@Speech.state
        override fun stage(lines: Lines?, news: Boolean) = this@Speech.stage(lines, news)
        override fun say(items: List<String>, arrived: Boolean) = this@Speech.say(items, arrived)
        override fun go(item: String) = this@Speech.go(item)
        override fun skip(item: String, at: Float?) = this@Speech.skip(item, at)
        override fun hold() = this@Speech.hold()
        override fun hush() = this@Speech.hush()
        override fun along() = this@Speech.along()
        override fun ring(wav: ByteArray) = this@Speech.ring(wav)
    }

    /** What is heard stops, and the sound stays June's for what comes next. */
    private fun quieten() {
        pauseTrack = null
        heard = null
        along = null
        main.removeCallbacksAndMessages(null)
        track?.let { track = null; runCatching { it.setVolume(0f); it.pause(); it.flush() }; it.release() }
    }

    /** On to whatever comes after TICKET. */
    private fun said(ticket: String) {
        stop(keep = staged)
        state = "idle"
        playing = ""
        send(JSONObject().put("op", "speech").put("mode", "ended").put("ticket", ticket), UUID.randomUUID().toString())
    }

    /** A one-use background speaker. Render and check the floor before taking even transient focus. */
    internal fun announce(event: Announcement, output: Playback, owner: ReadCache.Stamp) {
        if (barred || taken || route != output.route || !pocket.free) return
        bulletin = output
        busy = true
        val guard = object : Runnable {
            override fun run() {
                if (!busy) return
                if (barred || Recital.busy || !ReadCache.valid(owner) || playback(context, event) != output) return cancel()
                main.postDelayed(this, 150)
            }
        }
        main.post(guard)
        main.postDelayed({ cancel() }, 30_000)
        fun ready(sound: Sound) {
            Thread {
                val valid = runCatching {
                    val reply = DaemonCall.request(context, JSONObject().put("op", "agents").put("announcements", true), 5000)
                    reply != null && event in Announcement.read(reply)
                }.getOrDefault(false)
                main.post {
                    if (!busy || !active) return@post
                    if (!valid || barred || !ReadCache.valid(owner) || playback(context, event) != output) return@post cancel()
                    state = "audio"
                    runCatching { play(sound, event.id) }.onFailure { cancel() }
                }
            }.start()
        }
        if (output.mode == Interruption.Mix || !pocket.installed) {
            val cue = context.resources.openRawResource(R.raw.attention).use { it.readBytes() }
            ready(Sound(cue.copyOfRange(44, cue.size), true))
            return
        }
        val sound = Sound(ByteArray(0), false)
        pocket.speak(event.kind.words, null, { pcm ->
            when {
                pcm == null && sound.total > 0 -> { sound.ended = true; ready(sound) }
                pcm == null || sound.total + pcm.size > 480_000 -> cancel()
                else -> sound.add(pcm)
            }
        }, ::cancel)
    }

    private fun play(sound: Sound, ticket: String) {
        val id = route!!.id
        val device = manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).single { it.id == id }
        // The programme has asked for it as a whole.
        val announcement = bulletin
        if (!programme && announcement?.mode != Interruption.Mix) {
            val gain = if (announcement?.mode == Interruption.Duck) AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK else AudioManager.AUDIOFOCUS_GAIN_TRANSIENT
            lateinit var requestFocus: AudioFocusRequest
            // From a skip within the line, the sound is hers already.
            val request = focus?.also { requestFocus = it } ?: AudioFocusRequest.Builder(gain)
                .setAudioAttributes(Route.SOUND).setWillPauseWhenDucked(true)
                .setOnAudioFocusChangeListener({ change ->
                    // A notification's sound, her own replies' included, only lowers her for its moment.
                    if (focus === requestFocus && announcement != null) {
                        if (change < 0) cancel()
                    } else if (focus === requestFocus) when (change) {
                        AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> track?.setVolume(0.3f)
                        AudioManager.AUDIOFOCUS_GAIN -> track?.setVolume(1f)
                        else -> if (change < 0) hush()
                    }
                }, main).build()
            requestFocus = request
            if (focus == null) check(manager.requestAudioFocus(request) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED)
            focus = request
        }
        val player = AudioTrack.Builder().setAudioAttributes(Route.SOUND)
            .setAudioFormat(AudioFormat.Builder().setSampleRate(24000).setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
            .setTransferMode(AudioTrack.MODE_STREAM).build()
        track = player
        if (programme && low) player.setVolume(0.3f)
        if (announcement != null) check(player.setVolume(announcement.volume) == AudioTrack.SUCCESS)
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
                runCatching { feed() }.onFailure { cancel() }
            }
            private fun feed() {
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
        // What is heard lags what the track has taken by its way to the ear, which is long over Bluetooth.
        val stamp = AudioTimestamp()
        var lag = 0L
        along = {
            val at = player.playbackHeadPosition.toLong()
            val now = System.nanoTime()
            if (player.playState == AudioTrack.PLAYSTATE_PLAYING && player.getTimestamp(stamp) && now - stamp.nanoTime < 1_000_000_000)
                lag = (at - stamp.framePosition - (now - stamp.nanoTime) * 24 / 1_000_000).coerceIn(0, 24000)
            sound.place(at - lag - lead / 2)
        }
        // A marker already posted when Pause wins must not start the next section.
        var finished = false
        val marker = object : AudioTrack.OnPlaybackPositionUpdateListener {
            override fun onPeriodicNotification(track: AudioTrack) {}
            override fun onMarkerReached(done: AudioTrack) {
                if (track !== done) return
                if (state == "paused") { finished = true; return }
                // Much more time than sound means the voice could not keep up, or something held this thread.
                if (words) Log.i(TAG, "voice: ${sound.total / 48} ms of sound took ${SystemClock.elapsedRealtime() - began} ms")
                whole = true
                heard?.invoke()
                if (announcement != null) { stop(); rest(Ending.Said) } else said(ticket)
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
