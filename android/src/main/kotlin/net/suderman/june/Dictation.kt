package net.suderman.june

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioRecordingConfiguration
import android.media.AudioRouting
import android.media.AudioTimestamp
import android.media.MediaRecorder
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.util.Log
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.io.IOException
import kotlin.concurrent.thread
import kotlin.math.log10
import kotlin.math.sqrt

/**
 * One recording, 16 kHz mono s16, from any source: added to as it is made and read from the start by whoever recognises
 * it, more than once if need be. In memory only.
 */
internal class Recording(private val limit: Int = LIMIT) {
    companion object {
        const val RATE = Sections.RATE
        /** Five minutes. */
        const val LIMIT = 5 * 60 * RATE * 2
        /** A tap by mistake is no message. */
        const val SHORTEST = 300L
    }

    @Suppress("PLATFORM_CLASS_MAPPED_TO_KOTLIN")
    private val more = Object()
    private var kept = ByteArray(0)
    private var size = 0
    private var ended = false
    private var dropped = false
    /** When it ended, by the nanosecond clock. */
    @Volatile var endedAt: Long? = null
        private set
    /** How loud its last piece was to the ear, 0 to 1. */
    @Volatile var level = 0f
        private set
    val millis get() = synchronized(more) { size } * 1000L / 2 / RATE
    /** There is sound after FROM already. */
    fun beyond(from: Int) = synchronized(more) { size > from }
    /** It holds as much as it can. */
    val full get() = synchronized(more) { size >= limit }
    /** The loudness that is only the room's, where that is known ([Loud.room]). */
    @Volatile var noise = 0f
    /** The voice detector heard speech in this message (Turn.kt). */
    @Volatile var voiced = false
    private fun loud() = Loud.of(synchronized(more) { ShortArray(size / 2) { sample(kept, it).toShort() } })
    /** Nothing in it was loud enough, for long enough, to have been speech. */
    val quiet get() = !Loud.speech(loud(), noise)
    /** Not even the shortest word, spoken softly. */
    val silent get() = Loud.nothing(loud(), noise)

    private fun sample(pcm: ByteArray, i: Int) = (pcm[2 * i + 1].toInt() shl 8) or (pcm[2 * i].toInt() and 255)

    /** Keep the first COUNT bytes of PCM. False once it is ended or full. */
    fun add(pcm: ByteArray, count: Int = pcm.size): Boolean = synchronized(more) {
        val room = minOf(count, limit - size) / 2 * 2
        if (ended || room <= 0) return false
        if (size + room > kept.size) kept = kept.copyOf(maxOf(size + room, minOf(limit, kept.size * 2)))
        pcm.copyInto(kept, size, 0, room)
        size += room
        var sum = 0.0
        for (i in 0 until room / 2) sample(pcm, i).let { sum += it.toDouble() * it }
        // From 55 decibels below the loudest there can be, a quiet room, to 10 below it.
        level = ((20 * log10(sqrt(sum / (room / 2).coerceAtLeast(1)) / 32768 + 1e-9) + 55) / 45).coerceIn(0.0, 1.0).toFloat()
        more.notifyAll()
        size < limit
    }

    fun end() = synchronized(more) { stop() }

    private fun stop() {
        if (!ended) endedAt = System.nanoTime()
        ended = true
        level = 0f
        more.notifyAll()
    }

    /** Nobody wants it any more: whoever is reading it is stopped, and its sound goes. */
    fun drop() = synchronized(more) { dropped = true; kept = ByteArray(0); size = 0; stop() }

    /** The next bytes after FROM, waiting for them; null when it has ended and all of it was read. */
    fun read(from: Int): ByteArray? = synchronized(more) {
        while (!ended && size <= from) more.wait()
        if (dropped) throw IOException("dropped")
        if (size <= from) null else kept.copyOfRange(from, minOf(size, from + 32768))
    }
}

/** Where a recording comes from: the phone's microphone here, earbuds' for hands-free. All of it on the main thread. */
internal interface Microphone {
    /** Fill INTO until [close]. STARTED tells that sound is coming in, STOPPED why it closed by itself. */
    fun open(into: Recording, started: () -> Unit, stopped: (String) -> Unit)
    /** Stop, and end the recording once everything said until now is in it, a moment later. */
    fun close()
}

/** What turns a recording into words (HearingService.kt). */
internal interface Hearing {
    /** Hear RECORDING, which may still be growing. DONE gets what was heard, or null when that failed. */
    fun hear(recording: Recording, done: (Heard?) -> Unit)
    fun cancel()
}

/** What reaches Jon when he may not be looking. */
internal interface Alert {
    /** The recording stopped by itself while he was speaking. */
    fun stopped()
    /** What he sent before he left June was not sent after all, for this reason. */
    fun unsent(why: String)
    /** He is back, and sees it there. */
    fun seen()
}

internal typealias SendMessage = (String, (Throwable?) -> Unit) -> Unit

/**
 * A spoken message from the first tap to the outbox, on the main thread. Its recording is dropped only once its words
 * are kept, there was nothing in it to hear, or Jon throws it away.
 */
internal class Dictating(private val microphone: Microphone, private val hearing: Hearing, private val alert: Alert,
    /** Made without a screen (HandsFree.kt), so whatever goes wrong is told outside, until a screen shows it ([back]). */
    private var outside: Boolean = false, private val send: SendMessage) {
    // Only a recording started from the composer can take its attachments. Keep the same selection through retries.
    private var withFiles: SendMessage? = null
    /** Sending is a moment too: the words are the outbox's, and can no longer be taken back here. */
    enum class Stage { Idle, Opening, Recording, Working, Sending, Kept }

    private var now by mutableStateOf(Stage.Idle)
    var stage get() = now
        private set(value) { now = value; changed?.invoke(value); if (!open && !underway && !listening) rested?.invoke() }
    /** Told each new stage. */
    var changed: ((Stage) -> Unit)? = null
    /** Told once recording, recognition and sending have all stopped. */
    var rested: (() -> Unit)? = null
    /** Why the recording is kept, or why nothing was sent. */
    var notice by mutableStateOf("")
    /** What its button does with a kept recording. */
    var again by mutableStateOf("Send")
        private set
    /** Messages sent so far. */
    var sent by mutableStateOf(0)
        private set
    var recording: Recording? = null
        private set
    /** The microphone is open. */
    val open get() = stage == Stage.Opening || stage == Stage.Recording
    /** The recogniser is at work. */
    var listening = false
        private set
    private var heard: Heard? = null
    /** It failed, perhaps while the recording was still being made. */
    private var failed = false
    /** Jon knows that part of it gave no words. */
    private var told = false
    /** He sent it and left June. */
    private var away = false
    /** Why it is not to go by itself, words or not. */
    var doubt: String? = null
    /** Nobody spoke in it: neither the voice detector nor the recogniser heard anything. */
    val noise get() = recording?.voiced == false && heard?.words?.isBlank() == true
    /** It is not in the outbox yet, and may get there. */
    val underway get() = stage == Stage.Working || stage == Stage.Sending

    /** Only a live recording can be sent by holding power. A kept one needs an explicit tap. */
    fun power(record: () -> Unit) {
        when (stage) {
            Stage.Idle -> record()
            Stage.Recording -> finish()
            else -> Unit
        }
    }

    fun start(now: Recording = Recording(), withFiles: SendMessage? = null) {
        if (stage != Stage.Idle) return
        this.withFiles = withFiles
        recording = now
        notice = ""
        told = false
        away = outside
        stage = Stage.Opening
        hear(now)
        microphone.open(now, { if (recording === now && stage == Stage.Opening) stage = Stage.Recording }) { why -> if (recording === now) stop(why) }
    }

    /** It ends for a reason of its own, not his: kept, unless there is nothing in it. */
    fun stop(why: String) {
        val now = recording?.takeIf { open } ?: return
        if (now.millis == 0L) return cancel(why)
        microphone.close()
        keep(why, "Send")
        alert.stopped()
    }

    /** He calls it back while its words are still being made out: it waits for him. */
    fun hold(why: String) { if (stage == Stage.Working) keep(why, "Send") }

    private fun hear(now: Recording) {
        heard = null
        failed = false
        listening = true
        hearing.hear(now) { got ->
            if (recording !== now) return@hear
            listening = false
            heard = got
            failed = got == null
            if (stage == Stage.Working) settle(now)
            if (!open && !underway && !listening) rested?.invoke()
        }
    }

    /** Send it, once its words are known: when it is done, or again after it was kept. */
    fun finish() {
        val now = recording ?: return
        if (stage != Stage.Recording && stage != Stage.Kept) return
        // On June's screen it is he who sends it.
        if (stage == Stage.Recording) microphone.close()
        notice = ""
        away = outside
        stage = Stage.Working
        if (failed) hear(now) else if (heard != null) settle(now)
    }

    private fun settle(now: Recording) {
        val got = heard
        val blank = got?.words.isNullOrBlank()
        when {
            now.millis < Recording.SHORTEST || got != null && blank && now.quiet -> nothing()
            got == null -> keep("The words could not be made out.", "Retry")
            blank -> { failed = true; keep("No words could be made out.", "Retry") }
            // He is told once, also when its words were only found on another try.
            doubt != null -> { val why = doubt!!; doubt = null; keep(why, "Send") }
            got.missed && !told -> { told = true; keep("Part of it was not made out. Send the rest?", "Send") }
            else -> {
                stage = Stage.Sending
                (withFiles ?: send)(got.words) { error ->
                    if (error == null) { clear(); sent++ } else keep("Not saved, so not sent: ${error.message ?: error}", "Retry", "It could not be saved.")
                }
            }
        }
    }

    private fun nothing() {
        notice = "Nothing was heard, so nothing was sent."
        clear()
        if (away) alert.unsent("Nothing was heard.")
    }

    /** Keep it, for WHY; OUTSIDE is as much of that as a notification may show. */
    private fun keep(why: String, next: String, outside: String = why) {
        notice = why
        again = next
        stage = Stage.Kept
        if (away) alert.unsent(outside)
    }

    /** The screen it was made on is gone: stop, and keep what there is. What Jon had sent goes on. */
    fun left() {
        when (stage) {
            Stage.Opening -> cancel()
            Stage.Recording -> { microphone.close(); keep("Recording stopped when you left.", "Send") }
            Stage.Working, Stage.Sending -> away = true
            else -> {}
        }
    }

    /** A screen that shows it is in front again. */
    fun back() {
        outside = false
        away = false
        alert.seen()
    }

    /** Throw it away, until its words are handed over. */
    fun cancel() = cancel("")

    private fun cancel(why: String) {
        if (stage == Stage.Idle || stage == Stage.Sending) return
        if (open) microphone.close()
        hearing.cancel()
        notice = why
        clear()
    }

    private fun clear() {
        recording?.drop()
        withFiles = null
        recording = null
        heard = null
        failed = false
        doubt = null
        listening = false
        stage = Stage.Idle
    }
}

/**
 * Reads a recorder into INTO, on a thread of its own, until told to [end]: then it goes on to the last sample captured
 * by that moment, since the recorder holds back what it has not handed over. READ fills an array up to a count and says
 * how much it did. CAPTURED tells how many samples had come in by a time of the nanosecond clock, null if unknown.
 */
internal class Capture(private val into: Recording, private val read: (ByteArray, Int) -> Int, private val captured: (Long) -> Long?) {
    companion object {
        private const val PIECE = Recording.RATE / 20
        /** For a recorder that cannot tell: about what is on its way. */
        private const val WAY = Recording.RATE / 5
    }

    @Volatile private var ended: Long? = null

    fun end() { if (ended == null) ended = System.nanoTime() }

    /** STARTED once the first sound is in. Why it stopped, or null when it was told to. */
    fun run(started: () -> Unit): String? {
        val piece = ByteArray(PIECE * 2)
        var got = 0L
        var last: Long? = null
        while (true) {
            // Never more than a second, whatever the recorder claims.
            if (last == null) last = ended?.let { (captured(it) ?: (got + WAY)).coerceAtMost(got + Recording.RATE) }
            val room = minOf(PIECE.toLong(), (last ?: Long.MAX_VALUE) - got).toInt() * 2
            if (room <= 0) return null
            val count = read(piece, room)
            if (count <= 0) return if (last == null) "The microphone stopped." else null
            if (!into.add(piece, count)) return if (last == null) "That is as long as one recording can be." else null
            if (got == 0L) started()
            got += count / 2
        }
    }
}

/**
 * Looks after a recorder that may hang in a read, where nothing inside it can help: HUNG once SIZE, what it has given so
 * far, stands still. It counts its own looks and not the time, since a phone that stood still as a whole has lost nothing.
 */
internal class Watch(private val later: Later, private val size: () -> Long, private val hung: () -> Unit) {
    companion object {
        const val LOOK = 500L
        /** Looks before the first sound, six seconds, as headphones take a while to turn from music to a call. */
        const val FIRST = 12
        /** And after it. */
        const val NEXT = 6
    }

    private var seen = 0L
    private var still = 0
    private var stop = later.after(LOOK, ::look)

    private fun look() {
        val now = size()
        if (now != seen) { seen = now; still = 0 } else still++
        if (still >= (if (seen == 0L) FIRST else NEXT)) hung() else stop = later.after(LOOK, ::look)
    }

    fun end() = stop()
}

/**
 * The phone's own microphone, or with HEADSET that of the headphones, over the call channel all of them have. Other
 * sound, June's included, stops while it is open; with HEADSET the exchange has seen to that, and to the call (Turn.kt).
 */
internal class PhoneMicrophone(context: Context, private val headset: Headset? = null,
    /** Whether what is said now is taken down: from the first sound, however it ends. On the main thread. */
    private val live: (Boolean) -> Unit = {}) : Microphone {
    private companion object {
        /** The headphones take about a second to turn from music to a call. */
        const val TURN = 4_000L
    }

    private val manager = context.getSystemService(AudioManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var end: (() -> Unit)? = null

    // Dictating is started only once Jon has allowed the microphone (ComposeBar.kt); without that it does not open.
    @SuppressLint("MissingPermission")
    override fun open(into: Recording, started: () -> Unit, stopped: (String) -> Unit) {
        close()
        // Before the microphone opens, so she is not heard in it.
        Speech.quiet()
        lateinit var mine: () -> Unit
        lateinit var watch: Watch
        fun stop(why: String) { main.post { if (end === mine) { close(); stopped(why) } } }
        val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANT).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
            .setOnAudioFocusChangeListener({ change -> if (change < 0) stop("Recording stopped: another app took the sound.") }, main).build()
        // Android gives an app it has silenced, as for a call, nothing but zeros.
        val silenced = object : AudioManager.AudioRecordingCallback() {
            @Volatile var session = 0
            override fun onRecordingConfigChanged(all: List<AudioRecordingConfiguration>) {
                if (all.any { it.clientAudioSessionId == session && it.isClientSilenced }) stop("Recording stopped: another app took the microphone.")
            }
        }
        val now = object {
            @Volatile var recorder: AudioRecord? = null
            /** What came in before the headphones took over. */
            @Volatile var skipped = 0L
        }
        val stamp = AudioTimestamp()
        val capture = Capture(into, { piece, count -> now.recorder!!.read(piece, 0, count) }) { at ->
            if (now.recorder!!.getTimestamp(stamp, AudioTimestamp.TIMEBASE_MONOTONIC) != AudioRecord.SUCCESS) null
            else stamp.framePosition + (at - stamp.nanoTime) * Recording.RATE / 1_000_000_000 - now.skipped
        }
        mine = {
            capture.end()
            if (headset == null) manager.abandonAudioFocusRequest(focus)
            manager.unregisterAudioRecordingCallback(silenced)
        }
        end = mine
        // From outside, since the thread that reads it may never come back: this ends its read, too.
        watch = Watch(later, { into.millis + now.skipped }, {
            Log.w(TAG, "microphone: the recorder stands still")
            stop("The microphone stopped.")
            into.end()
            now.recorder?.let { runCatching { it.stop() }; it.release() }
        })
        if (headset == null && manager.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) { watch.end(); into.end(); return stop("The microphone is in use.") }
        manager.registerAudioRecordingCallback(silenced, main)
        thread(name = "microphone") {
            try {
                val source = if (headset == null) MediaRecorder.AudioSource.VOICE_RECOGNITION else MediaRecorder.AudioSource.VOICE_COMMUNICATION
                // Not before Android says they carry the call: the phone's own microphone is never to open.
                if (headset != null && !headset.ready(TURN)) return@thread stop("The headphones' microphone did not open.")
                if (end !== mine) return@thread
                // Four seconds, for a phone too busy to fetch the sound at once.
                val room = AudioRecord.getMinBufferSize(Recording.RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT).coerceAtLeast(Recording.RATE * 8)
                val made = AudioRecord(source, Recording.RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, room)
                now.recorder = made
                if (made.state != AudioRecord.STATE_INITIALIZED) return@thread stop("The microphone did not open.")
                silenced.session = made.audioSessionId
                if (end !== mine) return@thread
                made.startRecording()
                if (headset != null) {
                    val began = SystemClock.elapsedRealtime()
                    val piece = ByteArray(Recording.RATE / 50 * 2)
                    while (!headset.speaks(made)) {
                        if (end !== mine) return@thread
                        if (SystemClock.elapsedRealtime() - began > TURN) return@thread stop("The headphones' microphone did not open.")
                        now.skipped += made.read(piece, 0, piece.size).coerceAtLeast(0) / 2
                    }
                    Log.i(TAG, "hands-free: headphones' microphone after ${SystemClock.elapsedRealtime() - began} ms")
                    // They went, or were tapped to hang up: never on with the phone's own microphone.
                    made.addOnRoutingChangedListener(AudioRouting.OnRoutingChangedListener { if (!headset.speaks(made)) stop("Recording stopped: the headphones' microphone closed.") }, main)
                }
                capture.run { main.post { if (end === mine) live(true); started() } }?.let(::stop)
            } catch (_: RuntimeException) {
                stop(if (into.millis == 0L) "The microphone did not open." else "The microphone stopped.")
            } finally {
                into.end()
                now.recorder?.release()
                main.post { watch.end() }
            }
        }
    }

    override fun close() {
        end?.also { end = null; live(false) }?.invoke()
    }
}

/** A buzz, and a notice without his words. */
internal class PhoneAlert(private val context: Context) : Alert {
    private companion object {
        const val CHANNEL = "unsent"
        const val NOTICE = 0x4a554e55
        /** What goes by itself has a notice of its own, and never takes the place of one about what does not. */
        const val GOES = NOTICE + 1
    }

    private val notices = context.getSystemService(NotificationManager::class.java)

    override fun stopped() {
        // Felt whatever the ringer is set to: the phone may be at his ear, or in his hand unwatched.
        context.getSystemService(Vibrator::class.java).vibrate(VibrationEffect.createWaveform(longArrayOf(0, 120, 100, 120), -1),
            VibrationAttributes.createForUsage(VibrationAttributes.USAGE_HARDWARE_FEEDBACK))
    }

    override fun unsent(why: String) = say("Message not sent", why)

    /** The microphone was open for as long as it may. */
    fun full() = say("June stopped listening", "The microphone closes after five minutes. What you said until then goes to June.", GOES)

    /** It is in the outbox, and June could not be reached. */
    fun waits() = say("Message not sent yet", "June could not be reached. It goes by itself once she can be.", GOES)

    private fun say(title: String, why: String, id: Int = NOTICE) {
        if (notices.getNotificationChannel(CHANNEL) == null) notices.createNotificationChannel(
            NotificationChannel(CHANNEL, "Spoken messages", NotificationManager.IMPORTANCE_HIGH).apply { description = "When a message you spoke was not sent after all" })
        val open = PendingIntent.getActivity(context, NOTICE, Intent(context, ConversationActivity::class.java).setAction(Intent.ACTION_VIEW)
            .setData(Uri.parse("june://chat")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
        notices.notify(id, Notification.Builder(context, CHANNEL).setSmallIcon(android.R.drawable.stat_notify_error)
            .setContentTitle(title).setContentText(why).setContentIntent(open).setAutoCancel(true).build())
    }

    override fun seen() { notices.cancel(NOTICE); notices.cancel(GOES) }
}

/**
 * A hold of the power button that called June up over the phone, until her chat is there to record it: at once on her sheet,
 * or once the phone is unlocked. Each is answered once, and one that waits longer than a minute is let go.
 */
internal object PowerHold {
    /** Bumped by each hold, for the chat to look. */
    var held by mutableStateOf(0)
        private set
    private var at: Long? = null
    fun hold(now: Long) { at = now; held++ }
    /** She was put away without it. */
    fun drop() { at = null }
    fun waits(now: Long): Boolean = at?.let { now - it < 60_000 } == true
    /** Whether one waits; it is answered now. */
    fun take(now: Long): Boolean = waits(now).also { at = null }
}

/** The phone's dictations: the one June's screens share as they do the draft (Outbox.kt), and hands-free ones (HandsFree.kt). */
internal object Dictation {
    private var made by mutableStateOf<Dictating?>(null)
    /** Spoken without a screen and not sent: they wait here for Jon to see them. */
    private val kept = mutableStateListOf<Dictating>()
    /** Those being spoken without a screen: one, and what follows it. */
    private val free = mutableStateListOf<Dictating>()

    /** MESSAGE is spoken without a screen. */
    fun begins(message: Dictating) {
        free.removeAll { it.stage == Dictating.Stage.Idle || it.stage == Dictating.Stage.Kept }
        message.rested = { Speech.unquiet() }
        free += message
    }

    fun of(context: Context): Dictating = made ?: context.applicationContext.let { app ->
        Dictating(PhoneMicrophone(app), Ear(app), PhoneAlert(app)) { words, done -> Delivery.send(app, "chat", words, emptyList(), voice = true, done = done) }
    }.also { it.rested = { Speech.unquiet() }; made = it }

    /** One for each clanker's compose bar (Jon, 2026-12-29), apart from June's, so what is said to one can only go to it. */
    private val asides = mutableStateMapOf<String, Dictating>()
    fun aside(context: Context, key: String): Dictating = asides.getOrPut(key) {
        context.applicationContext.let { app -> Dictating(PhoneMicrophone(app), Ear(app), PhoneAlert(app)) { _, done -> done(IllegalStateException("nobody to tell")) } }
            .also { it.rested = { Speech.unquiet() } }
    }

    /** What the bar shows: a message that waits for him, once the screen's own is done with. */
    fun shown(context: Context): Dictating = of(context).let { own -> if (own.stage == Dictating.Stage.Idle) kept.firstOrNull() ?: own else own }

    /** Of noise in which nobody spoke, only the newest: in wind there may be some after every message. */
    fun keep(message: Dictating) {
        if (message in kept) return
        if (message.noise) kept.filter { it.noise && it.stage == Dictating.Stage.Kept }.forEach { it.cancel() }
        kept += message
        message.changed = { if (it == Dictating.Stage.Idle) kept -= message }
    }

    val onScreen get() = made?.open == true || asides.values.any { it.open }
    /** June keeps quiet while Jon speaks (Speech.kt). */
    val recording get() = onScreen || free.any { it.open }
    /** Jon is recording, or June's own compose bar is still transcribing/sending what he just spoke. */
    val capturing get() = recording || made?.underway == true
    /** Something spoken without a screen is still on its way to the outbox. */
    val underway get() = free.any { it.underway }
    /** She waits with making more speech while his is recognised, in the same process. */
    val listening get() = made?.listening == true || asides.values.any { it.listening } || free.any { it.listening } || kept.any { it.listening }

    fun left() { hers(); asides.values.forEach { it.left() } }
    /** June's own bar left the screen; a clanker's may be on it. */
    fun hers() { made?.left(); kept.forEach { it.left() } }
    fun back() { made?.back(); kept.forEach { it.back() } }
}
