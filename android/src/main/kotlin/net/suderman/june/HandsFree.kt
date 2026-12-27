package net.suderman.june

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.Uri
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONObject
import java.io.IOException
import kotlin.concurrent.thread

private val main = Handler(Looper.getMainLooper())

private val later = Later { millis, run ->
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
    private var context: Context? = null
    private var link: Buds? = null
    private var talking: Talking? = null
    private val said = ArrayDeque<String>()
    /** How loud he was last in this exchange. */
    private var loudest = 0.0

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
        val phone = Pocketed(app)
        lateinit var exchange: Talking
        val replies = Answering(app, { exchange }) { item -> said += item; if (said.size > SAID) said.removeFirst() }
        exchange = Talking(phone, replies, later) { id, wait -> message(app, id, wait, exchange) }
        phone.exchange = exchange
        talking = exchange
        val awake = app.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "june:hold").apply { setReferenceCounted(false) }
        link = Buds({ Radio.open(app, it) }, later, { main.post(it) }, SystemClock::elapsedRealtime,
            { Assistant.opening(SystemClock.elapsedRealtime(), java.util.TimeZone.getDefault().id) },
            held = {
                // The phone may doze off again before the main thread gets to it.
                awake.acquire(10_000)
                main.post { Log.i(TAG, "hands-free: hold, ${exchange.stage}"); if (exchange.stage == Talking.Stage.Idle) loudest = 0.0; exchange.held() }
            },
            changed = { buds = it; Log.i(TAG, "hands-free: buds $it") })
        manager.registerAudioDeviceCallback(devices, main)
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
            talking?.interrupted("Recording stopped: the headphones went.")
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

    /** A message to be spoken into the headphones and sent under ID. */
    private fun message(app: Context, id: String, wait: Long?, exchange: Talking): Dictating {
        lateinit var made: Dictating
        val microphone = object : Microphone {
            private val headset = PhoneMicrophone(app, Headset(app.getSystemService(AudioManager::class.java)))
            override fun open(into: Recording, started: () -> Unit, stopped: (String) -> Unit) {
                watch(app, into, id, wait, exchange) { made }
                headset.open(into, started, stopped)
            }
            override fun close() = headset.close()
        }
        val alert = object : Alert {
            private val phone = PhoneAlert(app)
            override fun stopped() = phone.stopped()
            override fun unsent(why: String) {
                // That nothing was heard, the tone has said.
                if (made.stage != Dictating.Stage.Kept) return
                Dictation.keep(made)
                phone.unsent(why)
            }
            override fun seen() = phone.seen()
        }
        made = Dictating(microphone, Ear(app), alert, outside = true) { words, done -> Delivery.send(app, "chat", words, emptyList(), voice = true, id = id, done = done) }
        Dictation.begins(made)
        return made
    }

    /** Listens along for his first word and his last in message ID, by its sound: a slow phone only takes longer to know. */
    private fun watch(app: Context, sound: Recording, id: String, wait: Long?, exchange: Talking, message: () -> Dictating) {
        fun tell(what: () -> Unit) { main.post { if (message().recording === sound) what() } }
        val before = loudest
        thread(name = "pauses") {
            try {
                Silero(app.resources.openRawResource(R.raw.silero).use { it.readBytes() }).use { voice ->
                    val pauses = Pauses(before, voice::voice)
                    var from = 0
                    var told = false
                    while (true) {
                        val piece = sound.read(from) ?: break
                        from += piece.size
                        pauses.add(piece)
                        if (!told && pauses.spoke) { told = true; tell { exchange.spoke(id) } }
                        // What came in meanwhile may show that he went on.
                        if (sound.beyond(from)) continue
                        if (pauses.paused) { tell { loudest = pauses.loudest; exchange.paused(id) }; break }
                        if (wait != null && pauses.silent(wait)) { tell { exchange.silent(id) }; break }
                    }
                }
            } catch (_: IOException) {
                // Thrown away.
            } catch (e: Throwable) {
                Log.w(TAG, "hands-free: pauses failed with ${e.javaClass.name}")
                tell { message().stop("Recording stopped: pauses could not be told.") }
            }
        }
    }
}

/** The phone during an exchange, in Jon's pocket. */
private class Pocketed(private val context: Context) : Phone {
    lateinit var exchange: Talking
    private val manager = context.getSystemService(AudioManager::class.java)
    private val headset = Headset(manager)
    private val awake = context.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "june:hands-free").apply { setReferenceCounted(false) }
    // Held through it all, so music does not come back in every pause between him and June.
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT).setAudioAttributes(Route.SOUND).setOnAudioFocusChangeListener({}, main).build()
    private val calls = AudioManager.OnModeChangedListener { if (it != AudioManager.MODE_NORMAL) exchange.interrupted("Recording stopped: a call came.") }

    override fun refuses(): String? = when {
        !Ear.installed(context) -> "speech cannot be recognised on this phone yet"
        HandsFree.PERMISSIONS.take(2).any { context.checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED } -> "a permission is missing"
        manager.mode != AudioManager.MODE_NORMAL -> "a call"
        headset.output() == null && !headset.calling -> "no headphones"
        Dictation.recording -> "a recording on the screen"
        else -> null
    }?.also { Log.i(TAG, "hands-free: not now: $it") }

    override fun begin(ready: (Boolean) -> Unit) {
        awake.acquire(LONGEST)
        manager.addOnModeChangedListener(context.mainExecutor, calls)
        Listening.begin(context, exchange) { up ->
            // Android gives the sound only to a service it already shows.
            if (up) manager.requestAudioFocus(focus)
            ready(up)
        }
    }

    override fun shows(stage: Talking.Stage) {
        Log.i(TAG, "hands-free: $stage")
        if (stage != Talking.Stage.Idle) awake.acquire(LONGEST)
        Listening.shows(stage)
    }

    override fun waits() = PhoneAlert(context).waits()

    override fun end() {
        manager.removeOnModeChangedListener(calls)
        manager.abandonAudioFocusRequest(focus)
        Listening.end()
        // What he sent just before is still being recognised.
        if (Dictation.listening) awake.acquire(60_000) else awake.release()
    }

    override fun play(tone: Tone, done: () -> Unit) {
        Log.i(TAG, "hands-free: tone $tone")
        play(tone, SystemClock.elapsedRealtime(), done)
    }

    private fun play(tone: Tone, asked: Long, done: () -> Unit) {
        // With the microphone open they are in a call. Afterwards they take a moment to come back.
        val calling = Dictation.recording
        val device = if (calling) manager.communicationDevice else headset.output()?.takeIf { !headset.calling }
        if (device == null) {
            if (calling || SystemClock.elapsedRealtime() - asked > PATIENCE) { Log.i(TAG, "hands-free: no headphones for the tone $tone"); return done() }
            main.postDelayed({ play(tone, asked, done) }, 100)
            return
        }
        val lead = if (calling) LEAD else 4 * LEAD
        val pcm = ByteArray(lead) + context.resources.openRawResource(when (tone) { Tone.Listening -> R.raw.listening; Tone.Sent -> R.raw.sent; Tone.Closed -> R.raw.closed }).use { it.readBytes() }.let { it.copyOfRange(44, it.size) }
        val sound = if (calling) AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build() else Route.SOUND
        val track = runCatching {
            AudioTrack.Builder().setAudioAttributes(sound).setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(pcm.size)
                .setAudioFormat(AudioFormat.Builder().setSampleRate(24000).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).setEncoding(AudioFormat.ENCODING_PCM_16BIT).build()).build()
                .apply { write(pcm, 0, pcm.size); setPreferredDevice(device); play() }
        }.getOrNull() ?: return done()
        // It begins with silence, in which the wrong output shows.
        main.postDelayed({ if (track.routedDevice?.id != device.id) { Log.i(TAG, "hands-free: the tone $tone went elsewhere"); runCatching { track.pause() } } }, lead / 48L - 20)
        main.postDelayed({ track.release(); done() }, pcm.size / 48L + 250)
    }

    private companion object {
        /** A recording may take five minutes, and an answer three. */
        const val LONGEST = 10 * 60_000L
        const val PATIENCE = 10_000L
        /** 80 ms of 24 kHz s16. */
        const val LEAD = 3840
    }
}

/** June's end of an exchange. SAID is told the number of each answer read out. */
private class Answering(private val context: Context, private val exchange: () -> Talking, private val said: (String) -> Unit) : Replies {
    private companion object {
        const val PATIENCE = 10_000L
    }

    private val headset = Headset(context.getSystemService(AudioManager::class.java))
    private val wire = Wire(context, ::hear, ::lost) {}
    private var open = false
    private var id = ""
    private var answer: Answer? = null
    private var speech: Speech? = null
    private var saying: (() -> Unit)? = null

    override fun open() {
        open = true
        wire.open()
    }

    override fun expect(id: String) {
        this.id = id
        answer = Answer(id)
        Delivery.taken = { if (it == id) exchange().taken(id) }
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
                val now = answer ?: return
                val items = now.read(reply)
                if (now.taken) exchange().taken(id)
                items.forEach { exchange().answered(it) }
                // Last: with nothing left to say, the microphone opens.
                if (answer === now) exchange().rests(now.rests)
            }
            "speech" -> speech?.receive(reply)
        }
    }

    override fun say(item: String, done: () -> Unit) {
        saying = done
        said(item)
        say(item, SystemClock.elapsedRealtime())
    }

    private fun say(item: String, asked: Long) {
        val now = saying ?: return
        val speech = voice()
        // As the tones, she waits for the headphones to come back from the call.
        if ((headset.output() == null || headset.calling) && SystemClock.elapsedRealtime() - asked < PATIENCE) { main.postDelayed({ if (saying === now) say(item, asked) }, 100); return }
        speech.refresh()
        speech.onRest = { main.post { if (saying === now) rest() } }
        speech.arrive(item, Speech.answering(context))
        if (!speech.busy) rest()
    }

    private fun rest() { saying?.also { saying = null }?.invoke() }

    /** The connection went, perhaps in the middle of a word. What June has shown by the next one is read from its view. */
    private fun lost() {
        quiet()
        rest()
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
        answer = null
        Delivery.taken = null
        wire.close()
    }
}

/** What Android asks for a microphone used without a screen: a service with a notification, which here also stops it. */
class Listening : Service() {
    companion object {
        private const val CHANNEL = "hands-free"
        private const val NOTICE = 0x4a554e48
        private const val STOP = "net.suderman.june.STOP_LISTENING"
        private var alive: Listening? = null
        private var stage = Talking.Stage.Idle
        private var exchange: Talking? = null
        private var ready: ((Boolean) -> Unit)? = null

        internal fun begin(context: Context, exchange: Talking, ready: (Boolean) -> Unit) {
            this.exchange = exchange
            alive?.let { main.post { ready(true) }; return }
            this.ready = ready
            runCatching { context.startForegroundService(Intent(context, Listening::class.java)) }
                .onFailure { Log.w(TAG, "hands-free: not allowed in the background: ${it.javaClass.simpleName}"); this.ready = null; main.post { ready(false) } }
        }

        internal fun shows(stage: Talking.Stage) {
            this.stage = stage
            if (stage != Talking.Stage.Idle) alive?.show()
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
        // A tap on the headphones comes as a media button, to whoever plays: June while she speaks.
        session = MediaSession(this, "June").apply {
            setCallback(object : MediaSession.Callback() {
                override fun onPause() { exchange?.tapped() }
                override fun onPlay() { exchange?.tapped() }
                override fun onStop() { exchange?.tapped() }
            }, main)
            setPlaybackState(PlaybackState.Builder().setActions(PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_STOP)
                .setState(PlaybackState.STATE_PLAYING, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 1f).build())
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == STOP) { exchange?.stop() ?: stopSelf(); return START_NOT_STICKY }
        alive = this
        val up = runCatching { startForeground(NOTICE, notice(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK) }
            .onFailure { Log.w(TAG, "hands-free: no microphone in the background: ${it.javaClass.simpleName}") }.isSuccess
        val told = ready
        ready = null
        if (exchange == null || !up) stopSelf()
        told?.invoke(up)
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        if (alive === this) alive = null
        session.release()
        super.onDestroy()
    }

    private fun show() {
        session.isActive = stage == Talking.Stage.Speaking
        getSystemService(NotificationManager::class.java).notify(NOTICE, notice())
    }

    private fun notice(): Notification {
        val manager = getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(CHANNEL) == null) manager.createNotificationChannel(
            NotificationChannel(CHANNEL, "Hands-free", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Shown while you talk with June through your headphones, to stop it"
                setShowBadge(false)
            })
        val stop = PendingIntent.getService(this, 0, Intent(this, Listening::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
        val open = PendingIntent.getActivity(this, NOTICE, Intent(this, ConversationActivity::class.java).setAction(Intent.ACTION_VIEW)
            .setData(Uri.parse("june://chat")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle(when (stage) {
                Talking.Stage.Sending -> "Sending your message to June"
                Talking.Stage.Waiting -> "June is thinking"
                Talking.Stage.Speaking -> "June is speaking"
                else -> "June is listening"
            }).setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
            .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
            .addAction(Notification.Action.Builder(null, "Stop", stop).build()).build()
    }
}
