package net.suderman.june

import android.Manifest
import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRouting
import android.media.AudioTrack
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.service.voice.VoiceInteractionService
import android.util.Log
import android.view.KeyEvent
import android.widget.RemoteViews
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONObject
import kotlin.concurrent.thread

private val main = Handler(Looper.getMainLooper())

internal val later = Later { millis, run ->
    val task = Runnable { run() }
    main.postDelayed(task, millis)
    return@Later { main.removeCallbacks(task) }
}

/**
 * Talking to June with the phone in a pocket: a touch and hold on an earbud (Buds.kt) starts an exchange (Talking.kt)
 * in the headphones. June's assistant service owns it, which Android keeps running and lets use the microphone while the
 * phone is locked. Off until Jon turns it on in June's settings. All of it on the main thread.
 */
internal object HandsFree {
    private const val ON = "on"
    /** The last answers said, whose notification may still be on its way. */
    private const val SAID = 20

    var on by mutableStateOf(false)
        private set
    /** Whether the buds can be heard. */
    var buds by mutableStateOf(Buds.State.Off)
        private set
    /** The headphones' microphone takes down what is said, for June's screens. Not that it may, or will. */
    var hears by mutableStateOf(false)
        private set
    private var context: Context? = null
    private var link: Buds? = null
    private var talking: Talking? = null
    private val said = ArrayDeque<String>()
    /** The headphones the hold came from. Others may be connected, or connect meanwhile. */
    private var held: String? = null
    private var room = Room()

    private fun prefs(context: Context) = context.getSharedPreferences("handsfree", Context.MODE_PRIVATE)

    fun wanted(context: Context) = prefs(context).getBoolean(ON, false)

    /** Every permission it needs; the headphones cannot be told apart or spoken to without them. */
    val PERMISSIONS = arrayOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.POST_NOTIFICATIONS)

    fun switch(context: Context, to: Boolean) {
        prefs(context).edit().putBoolean(ON, to).apply()
        if (to) start() else stop()
        on = to
    }

    /** June is the phone's assistant, and her service runs. */
    fun ready(context: Context) {
        this.context = context.applicationContext
        on = wanted(context)
        if (on) start()
    }

    /** She no longer is. */
    fun gone() {
        stop()
        context = null
    }

    /** Reply ITEM is, or was just, a matter for the headphones, so it is not read out a second time. */
    fun says(item: String) = item in said || talking.let { it != null && it.stage != Talking.Stage.Idle }

    private fun start() {
        val app = context ?: return
        if (link != null) return
        val manager = app.getSystemService(AudioManager::class.java)
        val headset = Headset(manager) { held }
        val receipt = Receipt(app)
        val phone = Pocketed(app, headset, receipt)
        lateinit var exchange: Talking
        val replies = Answering(app, headset, receipt, { exchange }) { item -> said += item; if (said.size > SAID) said.removeFirst() }
        exchange = Talking(phone, replies, later, { wait, told -> receipt.prepare(); turn(app, headset, wait, told) { exchange.earbudTap() } }) { id -> message(app, id) }
        phone.exchange = exchange
        talking = exchange
        val awake = app.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "june:hold").apply { setReferenceCounted(false) }
        link = Buds({ Radio.open(app, it) }, later, { main.post(it) }, SystemClock::elapsedRealtime,
            { Assistant.opening(SystemClock.elapsedRealtime(), java.util.TimeZone.getDefault().id) },
            held = {
                // The phone may doze off again before the main thread gets to it.
                awake.acquire(10_000)
                main.post {
                    Log.i(TAG, "hands-free: hold, ${exchange.stage}")
                    if (exchange.stage == Talking.Stage.Idle) { room = Room(); held = link?.address }
                    exchange.held()
                }
            },
            pressed = { key ->
                awake.acquire(10_000)
                main.post { press(manager, exchange, key) }
            },
            changed = { buds = it; Log.i(TAG, "hands-free: buds $it") })
        manager.registerAudioDeviceCallback(devices, main)
    }

    /** A tap, passed on as the button the buds would press without June. In an exchange it is hers, on the radio three ask for more, and in a call it is nobody's: there it could hang up. */
    private fun press(manager: AudioManager, exchange: Talking, key: Int) {
        Log.i(TAG, "hands-free: ${KeyEvent.keyCodeToString(key)}, ${exchange.stage}")
        if (exchange.stage != Talking.Stage.Idle) { if (key == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE) exchange.earbudTap(); return }
        if (manager.mode != AudioManager.MODE_NORMAL || Workshop.tapped(key)) return
        for (action in listOf(KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP)) manager.dispatchMediaKeyEvent(KeyEvent(action, key))
    }

    private fun stop() {
        val app = context ?: return
        app.getSystemService(AudioManager::class.java).unregisterAudioDeviceCallback(devices)
        talking?.interrupted("Recording stopped: hands-free was turned off.")
        talking = null
        link?.off()
        link = null
    }

    /** Which headphones are on. Android tells it at once on registering, and at each change. */
    private val devices = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<AudioDeviceInfo>) = added.filter(Headset::plays).forEach { look(it.address, again = true) }

        override fun onAudioDevicesRemoved(removed: Array<AudioDeviceInfo>) {
            val gone = removed.filter(Headset::plays)
            if (gone.isEmpty()) return
            if (gone.any { it.address == link?.address }) link?.off()
            if (gone.any { it.address == held }) talking?.interrupted("Recording stopped: the headphones went.")
        }
    }

    private fun look(address: String, again: Boolean) {
        val app = context ?: return
        when (Radio.offers(app, address)) {
            true -> link?.on(address)
            // Just paired, the phone may still be asking them.
            null -> if (again) later.after(10_000) { if (app.getSystemService(AudioManager::class.java).getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { it.address == address }) look(address, again = false) }
            false -> {}
        }
    }

    /** A message he speaks in a turn, sent under ID. The microphone is the turn's. */
    private fun message(app: Context, id: String): Dictating {
        lateinit var made: Dictating
        val microphone = object : Microphone {
            override fun open(into: Recording, started: () -> Unit, stopped: (String) -> Unit) = started()
            override fun close() {}
        }
        val alert = object : Alert {
            private val phone = PhoneAlert(app)
            override fun stopped() = phone.stopped()
            override fun unsent(why: String) {
                // That nothing was heard, the tone has said.
                if (made.stage != Dictating.Stage.Kept) return
                Dictation.keep(made)
                // Noise nobody spoke in waits in June's bar without a notification.
                if (made.noise) Log.i(TAG, "hands-free: kept a sound without words") else phone.unsent(why)
            }
            override fun seen() = phone.seen()
        }
        made = Dictating(microphone, Ear(app), alert, outside = true) { words, done -> Delivery.send(app, "chat", words, emptyList(), voice = true, id = id, done = done) }
        Dictation.begins(made)
        return made
    }

    /** The headphones' microphone, open until it is closed, and what listens along in it for when he speaks and stops. FINISH is his swipe. */
    private fun turn(app: Context, headset: Headset, wait: Long, told: Told, finish: () -> Unit): Turn {
        val sound = Recording()
        val manager = app.getSystemService(AudioManager::class.java)
        val calls = AudioManager.STREAM_VOICE_CALL
        val swipe = Quieter(later, manager.getStreamMinVolume(calls), { manager.getStreamVolume(calls).takeIf { headset.mine(manager.communicationDevice) && manager.mode == AudioManager.MODE_NORMAL } }, { manager.setStreamVolume(calls, it, 0) }) {
            Log.i(TAG, "hands-free: swiped for quieter")
            finish()
        }
        val microphone = PhoneMicrophone(app, headset) {
            hears = it
            Log.i(TAG, "hands-free: ${if (it) "hears" else "no longer hears"}")
            if (it) swipe.begin() else swipe.end()
        }
        val posted = object : Told {
            override fun opened() { main.post { told.opened() } }
            override fun spoke() { main.post { told.spoke() } }
            override fun paused(next: Recording) { main.post { told.paused(next) } }
            override fun silent() { main.post { told.silent() } }
            override fun full() { main.post { told.full() } }
            override fun stopped(why: String) { main.post { told.stopped(why) } }
            override fun over() { main.post { told.over() } }
        }
        // The model is read on the thread that uses it. Its file is small.
        var voice: Silero? = null
        val pauses = Pauses { step -> (voice ?: Silero(app.resources.openRawResource(R.raw.silero).use { it.readBytes() }).also { voice = it }).voice(step) }
        val dealer = Dealer(sound, pauses, wait, room, posted)
        microphone.open(sound, posted::opened) { why -> if (sound.full) told.full() else told.stopped(why) }
        thread(name = "turn") {
            try {
                dealer.run()
            } catch (e: Throwable) {
                Log.w(TAG, "hands-free: pauses failed with ${e.javaClass.name}")
            } finally {
                voice?.close()
                posted.over()
            }
        }
        return object : Turn {
            override val first = dealer.first
            override fun close() = microphone.close()
            override fun leave() = dealer.leave()
        }
    }
}

/** The phone during an exchange, in Jon's pocket. */
private class Pocketed(private val context: Context, private val headset: Headset, private val receipt: Receipt) : Phone {
    lateinit var exchange: Talking
    private val manager = context.getSystemService(AudioManager::class.java)
    private val awake = context.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "june:hands-free").apply { setReferenceCounted(false) }
    private val calls = AudioManager.OnModeChangedListener { if (it != AudioManager.MODE_NORMAL) exchange.interrupted("Recording stopped: a call came.") }
    // While she speaks the sound is Speech's, which tells itself when another app takes it.
    private val taken = AudioManager.OnAudioFocusChangeListener { change ->
        if (change < 0 && change != AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK && exchange.stage != Talking.Stage.Speaking) exchange.interrupted("Recording stopped: another app took the sound.")
    }

    private var up = false

    /** Once what he said just before is in the outbox, whose job sees to the rest, or kept. */
    private fun sleep() {
        if (up) return
        if (Dictation.listening || Dictation.underway) later.after(500, ::sleep) else awake.release()
    }

    private fun sound(gain: Int) = AudioFocusRequest.Builder(gain).setAudioAttributes(Route.SOUND).setOnAudioFocusChangeListener(taken, main).build()

    /**
     * Plays for as long as the headphones carry a call for her. Once nothing of June's sounds or records, Android drops
     * their link, and the tone that follows a closed microphone is over before it is back (gem, 2026-12-29).
     */
    private var silence: AudioTrack? = null

    private fun silent() = runCatching {
        AudioTrack.Builder().setAudioAttributes(CALL).setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(4 * LEAD)
            .setAudioFormat(AudioFormat.Builder().setSampleRate(24000).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).setEncoding(AudioFormat.ENCODING_PCM_16BIT).build()).build()
            .apply { write(ByteArray(4 * LEAD), 0, 4 * LEAD); setLoopPoints(0, 2 * LEAD, -1); play() }
    }.onFailure { Log.w(TAG, "hands-free: no silence: ${it.javaClass.name}") }.getOrNull()

    private val borrowed = Borrowed(object : Lender {
        override fun awake(on: Boolean) { up = on; if (on) awake.acquire(LONGEST) else sleep() }
        override fun calls(on: Boolean) = if (on) manager.addOnModeChangedListener(context.mainExecutor, calls) else manager.removeOnModeChangedListener(calls)
        override fun serve(ready: (Boolean) -> Unit) = Listening.begin(context, exchange, ready)
        override fun unserve() = Listening.end()
        // Held through it all, so music does not come back in every pause between him and June.
        override fun focus(alone: Boolean) = (manager.requestAudioFocus(sound(if (alone) AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE else AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED)
            .also { if (!it) Log.i(TAG, "hands-free: another app keeps the sound") }
        override fun unfocus() { manager.abandonAudioFocusRequest(sound(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)) }
        override fun take() = headset.take().also { if (it) silence = silent() else Log.i(TAG, "hands-free: the headphones keep their microphone") }
        override fun give() { silence?.release(); silence = null; headset.give() }
    })

    override fun refuses(): String? = when {
        !HandsFree.wanted(context) -> "it is turned off"
        !VoiceInteractionService.isActiveService(context, ComponentName(context, JuneInteractionService::class.java)) -> "June is not the assistant"
        !Ear.installed(context) -> "speech cannot be recognised on this phone yet"
        HandsFree.PERMISSIONS.any { context.checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED } -> "a permission is missing"
        !Listening.allowed(context) -> "its notification would not show"
        manager.mode != AudioManager.MODE_NORMAL -> "a call"
        headset.output() == null && !borrowed.calling && !headset.calling -> "no headphones"
        Dictation.onScreen -> "a recording on the screen"
        else -> null
    }?.also { Log.i(TAG, "hands-free: not now: $it") }

    override fun begin(ready: (Boolean) -> Unit) = borrowed.begin(ready)
    override fun call() = borrowed.call()
    override fun music() = borrowed.music()
    override fun end() = borrowed.end()

    override fun shows(stage: Talking.Stage, open: Boolean) {
        Log.i(TAG, "hands-free: $stage${if (open) ", microphone open" else ""}")
        if (stage != Talking.Stage.Idle) awake.acquire(LONGEST)
        Listening.shows(stage, open)
    }

    override fun waits() = PhoneAlert(context).waits()
    override fun full() = PhoneAlert(context).full()

    override fun play(tone: Tone, done: () -> Unit) {
        Log.i(TAG, "hands-free: tone $tone")
        play(tone, SystemClock.elapsedRealtime(), done)
    }

    /** The receipt that is to be heard, or is, and what plays it. */
    private var word: Any? = null
    private var speaker: AudioTrack? = null

    override fun acknowledge(begun: () -> Unit, done: () -> Unit) {
        hush()
        acknowledge(Any().also { word = it }, SystemClock.elapsedRealtime(), receipt.next(), begun) { word = null; done() }
    }

    private fun acknowledge(mine: Any, asked: Long, next: Pair<Int, ByteArray>?, begun: () -> Unit, done: () -> Unit) {
        if (word !== mine) return
        val pcm = next?.second
        // The headphones come back from the call first: as a call it could go into his microphone.
        val device = headset.output()?.takeIf { !headset.calling && !borrowed.calling && manager.mode == AudioManager.MODE_NORMAL }
        if (pcm == null && !receipt.coming || (pcm == null || device == null) && SystemClock.elapsedRealtime() - asked > PATIENCE) {
            Log.i(TAG, "hands-free: no receipt: ${if (pcm == null) "it is not made" else "no headphones"}")
            return done()
        }
        if (pcm == null || device == null) { main.postDelayed({ acknowledge(mine, asked, next ?: receipt.next(), begun, done) }, 50); return }
        val lead = ByteArray(4 * LEAD)
        val track = runCatching { track(Route.SOUND, device, lead, pcm.size) }.getOrNull() ?: return done()
        speaker = track
        val from = SystemClock.elapsedRealtime()
        var ahead = lead.size / 48L
        fun over() { if (word === mine) { speaker = null; track.release(); done() } }
        // They went while she says it: it is for nobody else.
        track.addOnRoutingChangedListener(AudioRouting.OnRoutingChangedListener { if (word === mine && track.routedDevice.let { it != null && it.id != device.id }) { track.setVolume(0f); over() } }, main)
        fun follow(looks: Int) {
            if (word !== mine) return
            val to = track.routedDevice
            if (to == null && looks < ROUTE) { track.write(lead, 0, LEAD / 4); ahead += LEAD / 4 / 48; main.postDelayed({ follow(looks + 1) }, 20); return }
            if (to?.id != device.id) { Log.i(TAG, "hands-free: no receipt: it would go elsewhere"); return over() }
            track.write(pcm, 0, pcm.size)
            // Until the silence is over it can still give way.
            val wait = maxOf(0, from + ahead - SystemClock.elapsedRealtime())
            main.postDelayed({ if (word === mine) { receipt.said(next.first); Log.i(TAG, "hands-free: receipt ${next.first} after ${SystemClock.elapsedRealtime() - asked} ms"); begun() } }, wait)
            main.postDelayed(::over, wait + pcm.size / 48 + 250)
        }
        main.postDelayed({ follow(0) }, 20)
    }

    override fun hush() {
        word = null
        speaker?.let { speaker = null; runCatching { it.setVolume(0f); it.pause(); it.flush() }; it.release() }
    }

    /** Plays to DEVICE from now on, LEAD first, with room for SIZE more bytes. */
    private fun track(sound: AudioAttributes, device: AudioDeviceInfo, lead: ByteArray, size: Int) =
        AudioTrack.Builder().setAudioAttributes(sound).setTransferMode(AudioTrack.MODE_STREAM).setBufferSizeInBytes(lead.size + size + ROUTE * LEAD)
            .setAudioFormat(AudioFormat.Builder().setSampleRate(24000).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).setEncoding(AudioFormat.ENCODING_PCM_16BIT).build()).build()
            .apply { setPreferredDevice(device); setStartThresholdInFrames(240); play(); write(lead, 0, lead.size) }

    private fun play(tone: Tone, asked: Long, done: () -> Unit) {
        // They take a moment to turn to a call, and to come back. In somebody else's call they stay in it.
        val calling = borrowed.calling || manager.mode != AudioManager.MODE_NORMAL
        val device = if (calling) manager.communicationDevice?.takeIf(headset::mine) else headset.output()?.takeIf { !headset.calling }
        if (device == null) {
            if (SystemClock.elapsedRealtime() - asked > PATIENCE) { Log.i(TAG, "hands-free: no headphones for the tone $tone"); return done() }
            main.postDelayed({ play(tone, asked, done) }, 100)
            return
        }
        val pcm = context.resources.openRawResource(when (tone) { Tone.Listening -> R.raw.listening; Tone.Finished -> R.raw.finished; Tone.Sent -> R.raw.sent; Tone.Closed -> R.raw.closed }).use { it.readBytes() }.let { it.copyOfRange(44, it.size) }
        val lead = ByteArray(if (calling) LEAD else 4 * LEAD)
        val sound = if (calling) CALL else Route.SOUND
        val track = runCatching { track(sound, device, lead, pcm.size) }.getOrNull() ?: return done()
        // Silence first, in which Android decides where it goes, and may take a moment to say so.
        fun follow(looks: Int) {
            val to = track.routedDevice
            if (to == null && looks < ROUTE) { track.write(lead, 0, LEAD / 4); main.postDelayed({ follow(looks + 1) }, 20); return }
            if (to?.id != device.id) { Log.i(TAG, "hands-free: the tone $tone ${if (to == null) "went nowhere" else "would go elsewhere"}"); track.release(); return done() }
            track.write(pcm, 0, pcm.size)
            main.postDelayed({ track.release(); done() }, (lead.size + pcm.size) / 48L + 250)
        }
        main.postDelayed({ follow(0) }, 20)
    }

    private companion object {
        /** A recording may take five minutes, and an answer three. */
        const val LONGEST = 10 * 60_000L
        const val PATIENCE = 3_000L
        val CALL: AudioAttributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
        /** 80 ms of 24 kHz s16. */
        const val LEAD = 3840
        /** Looks for where a tone goes, 20 ms apart. */
        const val ROUTE = 40
    }
}

/** June's end of an exchange. SAID is told the number of each answer read out. */
private class Answering(private val context: Context, private val headset: Headset, private val receipt: Receipt, private val exchange: () -> Talking, private val said: (String) -> Unit) : Replies {
    private companion object {
        const val PATIENCE = 10_000L
    }

    private val wire = Wire(context, ::hear, ::lost) {}
    private var open = false
    private var answer = answers()
    private var speech: Speech? = null
    private var saying: ((Ending) -> Unit)? = null

    private fun answers() = Answer { Speech.patter(context) }

    override fun open() {
        open = true
        answer = answers()
        wire.open()
    }

    override fun expect(id: String) {
        answer.about(id)
        Delivery.taken = { exchange().taken(it) }
        // Her voice loads while she thinks.
        voice()
    }

    private fun voice() = speech ?: Speech(context, background = true, wire::send).also {
        speech = it
        Speech.only = it
        it.listen(true)
    }

    private fun hear(reply: JSONObject) {
        when (reply.optString("type")) {
            "view" -> {
                val now = answer
                val said = now.read(reply)
                now.taken.forEach { exchange().taken(it) }
                said.forEach { exchange().answered(it) }
                // Last: with nothing left to say, the microphone opens.
                if (open && answer === now) exchange().she(now.her)
            }
            "speech" -> speech?.receive(reply)
        }
    }

    override fun say(item: String, done: (Ending) -> Unit) {
        saying = done
        said(item)
        receipt.leave()
        say(item, SystemClock.elapsedRealtime())
    }

    private fun say(item: String, asked: Long) {
        val now = saying ?: return
        val speech = voice()
        // As the tones, she waits for the headphones to come back from the call, and speaks in no others.
        if (headset.output() == null || headset.calling) {
            if (SystemClock.elapsedRealtime() - asked < PATIENCE) main.postDelayed({ if (saying === now) say(item, asked) }, 100) else rest(Ending.Failed)
            return
        }
        speech.refresh()
        speech.onRest = { how -> main.post { if (saying === now) rest(how) } }
        speech.arrive(item, Speech.answering(context))
        if (!speech.busy) rest(Ending.Failed)
    }

    private fun rest(how: Ending) { saying?.also { saying = null; Log.i(TAG, "hands-free: she ended: $how") }?.invoke(how) }

    /** The connection went. In the middle of a word that is the end; otherwise what June has shown by the next one is read from its view. */
    private fun lost() {
        quiet()
        rest(Ending.Failed)
        main.postDelayed({ if (open) wire.open() }, 2000)
    }

    private fun quiet() {
        speech?.let { it.onRest = null; it.reset() }
        speech = null
        Speech.only = null
    }

    override fun hush() {
        saying = null
        quiet()
    }

    override fun close() {
        open = false
        hush()
        receipt.leave()
        Delivery.taken = null
        wire.close()
    }
}

/** What Android asks for a microphone used without a screen: a service with a notification, which here also stops it. */
class Listening : Service() {
    companion object {
        private const val CHANNEL = "listening"
        private const val NOTICE = 0x4b000000
        private const val STOP = "net.suderman.june.STOP_LISTENING"
        private const val SWIPED = "net.suderman.june.LISTENING_SWIPED"
        private var alive: Listening? = null
        private var stage = Talking.Stage.Idle
        private var hears = false
        private var exchange: Talking? = null
        private var ready: ((Boolean) -> Unit)? = null
        private var looking: (() -> Unit)? = null
        private var watch = 0
        /** How often its notification is looked for, and how long Android has to show it. */
        private const val LOOK = 50L
        private const val PATIENCE = 2_000L
        /** While the microphone is open: how long after one look the next begins, and how long Android has then. */
        private const val GUARD = 300L
        private const val PROOF = 700L
        /** Android drops updates that come too fast: when to ask again. */
        private const val AGAIN = 300L
        private const val ASKED = "june.asked"
        /** This exchange's notification. Each has its own, so that one he snoozed does not hide the next. */
        private var shown = NOTICE + (System.currentTimeMillis() / 1000 and 0xffffff).toInt()
        /** Which showing of it was asked for last. */
        private var asked = 0

        /** Nothing in Android's settings hides it: neither June's notifications nor this kind of them is off, and LOCKED, it shows there. */
        internal fun allowed(context: Context, locked: Boolean = context.getSystemService(KeyguardManager::class.java).isKeyguardLocked): Boolean {
            val manager = context.getSystemService(NotificationManager::class.java)
            val channel = channel(manager)
            // A silent one is not on the lock screen.
            if (!manager.areNotificationsEnabled() || channel.importance < (if (locked) NotificationManager.IMPORTANCE_DEFAULT else NotificationManager.IMPORTANCE_LOW)) return false
            return !locked || channel.lockscreenVisibility != Notification.VISIBILITY_SECRET &&
                runCatching { Settings.Secure.getInt(context.contentResolver, "lock_screen_show_notifications", 1) }.getOrDefault(1) != 0
        }

        private fun listed(context: Context) = context.getSystemService(NotificationManager::class.java).activeNotifications.find { it.id == shown }?.notification

        private val Notification.asking get() = extras.getInt(ASKED)

        /**
         * Jon can see it, and with it Stop, as it was asked for with number SINCE or later. Android runs the service without
         * it too, says nothing, and lets him swipe it away. It lists a snoozed one as if it showed, and what is posted anew
         * under its ID is snoozed as well. But only what it really shows of a service gets NO_CLEAR.
         */
        private fun seen(context: Context, since: Int) = allowed(context) && listed(context)?.let { it.asking >= since && it.flags and Notification.FLAG_NO_CLEAR != 0 } == true

        private fun channel(manager: NotificationManager) = manager.getNotificationChannel(CHANNEL) ?: NotificationChannel(CHANNEL, "Hands-free", NotificationManager.IMPORTANCE_DEFAULT).apply {
            description = "Shown while you talk with June through your headphones, to stop it. It makes no sound. Without it on the lock screen hands-free does not listen there."
            setShowBadge(false)
            // It may not be silent for Android, which leaves those out of the lock screen.
            setSound(null, null)
            enableVibration(false)
        }.also(manager::createNotificationChannel)

        internal fun begin(context: Context, exchange: Talking, ready: (Boolean) -> Unit) {
            this.exchange = exchange
            alive?.let { it.show(); it.await(PATIENCE, ready = ready); return }
            this.ready = ready
            runCatching { context.startForegroundService(Intent(context, Listening::class.java)) }
                .onFailure { Log.w(TAG, "hands-free: not allowed in the background: ${it.javaClass.simpleName}"); this.ready = null; main.post { ready(false) } }
        }

        internal fun shows(stage: Talking.Stage, open: Boolean) {
            this.stage = stage
            hears = open
            if (stage != Talking.Stage.Idle) alive?.show() else alive?.session?.isActive = false
            // A look under way goes on: starting it again at every stage would put it off.
            if (!open) { looking?.invoke(); looking = null; watch++ } else if (looking == null) guard()
        }

        /** The microphone is never open for longer than about a second without the notification. */
        private fun guard() {
            val mine = watch
            looking = later.after(GUARD) {
                alive?.run { show(); await(PROOF, { watch == mine }) { shown -> if (shown) guard() else gone() } } ?: gone()
            }
        }

        private fun gone() {
            Log.w(TAG, "hands-free: the notification is gone")
            exchange?.interrupted("Recording stopped: its notification was gone.", Tone.Closed)
        }

        /** Android takes it badly when a service it was asked for never shows itself: one still starting ends itself then. */
        internal fun end() {
            exchange = null
            ready = null
            // The next exchange asks for a new one: this one is on its way out.
            alive?.also { alive = null }?.stopSelf()
        }
    }

    private lateinit var session: MediaSession

    override fun onBind(intent: Intent): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        // Other media controllers can stop June. The buds report their own taps through the assistant channel.
        session = MediaSession(this, "June").apply {
            setCallback(object : MediaSession.Callback() {
                private fun tap() {
                    if (alive === this@Listening && session.isActive) exchange?.tapped()
                }

                // The default callback waits for a possible second tap. The message could go meanwhile.
                override fun onMediaButtonEvent(mediaButtonIntent: Intent): Boolean {
                    val key = mediaButtonIntent.getParcelableExtra(Intent.EXTRA_KEY_EVENT, KeyEvent::class.java)
                    if (key?.keyCode != KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE) return super.onMediaButtonEvent(mediaButtonIntent)
                    if (key.action == KeyEvent.ACTION_DOWN && key.repeatCount == 0) tap()
                    return true
                }

                override fun onPause() = tap()
                override fun onPlay() = tap()
                override fun onStop() = tap()
            }, main)
            setPlaybackState(PlaybackState.Builder().setActions(PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_STOP)
                .setState(PlaybackState.STATE_PLAYING, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 1f).build())
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == STOP) { exchange?.stop() ?: stopSelf(); return START_NOT_STICKY }
        // The next look would only bring it back.
        if (intent?.action == SWIPED) { if (exchange == null) stopSelf() else if (hears) gone(); return START_NOT_STICKY }
        // One nobody waits for is on its way out.
        if (exchange != null) alive = this
        shown++
        val up = runCatching { startForeground(shown, notice(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK) }
            .onFailure { Log.w(TAG, "hands-free: no microphone in the background: ${it.javaClass.simpleName}") }.isSuccess
        val told = ready
        ready = null
        if (exchange == null || !up) stopSelf()
        if (up) told?.let { await(PATIENCE, ready = it) } else told?.invoke(false)
        return START_NOT_STICKY
    }

    /** READY once the notification shows as it was just asked for, or has not within LIMIT. It takes Android a moment. */
    private fun await(limit: Long, wanted: () -> Boolean = { true }, ready: (Boolean) -> Unit) {
        val began = SystemClock.elapsedRealtime()
        val since = asked
        var again = began + AGAIN
        fun look() {
            if (!wanted()) return
            val now = SystemClock.elapsedRealtime()
            when {
                seen(this, since) -> ready(true)
                now - began > limit -> {
                    Log.w(TAG, "hands-free: the notification does not show")
                    // He may have snoozed it: a hold from now on gets another.
                    if (alive === this) { alive = null; stopSelf() }
                    ready(false)
                }
                else -> {
                    // One still on its way needs no other.
                    if (now >= again && alive === this && listed(this)?.asking != asked) { again = now + AGAIN; show() }
                    main.postDelayed(::look, LOOK)
                }
            }
        }
        main.post(::look)
    }

    override fun onDestroy() {
        if (alive === this) alive = null
        session.release()
        super.onDestroy()
    }

    private fun show() {
        session.isActive = exchange?.takesTap == true
        getSystemService(NotificationManager::class.java).notify(shown, notice())
    }

    private fun notice(): Notification {
        channel(getSystemService(NotificationManager::class.java))
        asked++
        val stop = PendingIntent.getService(this, 0, Intent(this, Listening::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
        val swiped = PendingIntent.getService(this, 0, Intent(this, Listening::class.java).setAction(SWIPED), PendingIntent.FLAG_IMMUTABLE)
        val open = PendingIntent.getActivity(this, NOTICE, Intent(this, ConversationActivity::class.java).setAction(Intent.ACTION_VIEW)
            .setData(Uri.parse("june://chat")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
        val title = when (if (hears) null else stage) {
            null -> if (stage == Talking.Stage.Listening) "June is listening" else "Sending, and still listening"
            Talking.Stage.Sending -> "Sending your message to June"
            Talking.Stage.Waiting -> "June is thinking"
            Talking.Stage.Speaking -> "June is speaking"
            else -> "June is listening"
        }
        val view = RemoteViews(packageName, R.layout.listening).apply { setTextViewText(R.id.title, title); setOnClickPendingIntent(R.id.stop, stop) }
        fun built() = Notification.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle(title).setContentIntent(open).setDeleteIntent(swiped).setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
            .addExtras(Bundle().apply { putInt(ASKED, asked) })
            // On the lock screen too, with Stop. It holds none of his words.
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
            // For where Android leaves out its own view. An action shows only unfolded.
            .addAction(Notification.Action.Builder(Icon.createWithResource(this, R.drawable.listening_stop), "Stop", stop).build())
            // Its own view, with Stop always in sight. MediaStyle would do, but gets NO_CLEAR when it does not show (see seen).
            .setStyle(Notification.DecoratedCustomViewStyle()).setCustomContentView(view)
            // Android folds it together with June's other notifications otherwise, and Stop is gone. Only a coloured one is left alone.
            .setGroup(CHANNEL).setColor(getColor(R.color.agenda_accent)).setColorized(true)
        // Where the lock screen hides what notifications say, Android shows the public one, and without that nothing but June's name.
        return built().setPublicVersion(built().build()).build()
    }
}
