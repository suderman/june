package net.suderman.june

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioRecordingConfiguration
import android.media.MediaRecorder
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean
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

    /** Keep the first COUNT bytes of PCM. False once it is ended or full. */
    fun add(pcm: ByteArray, count: Int = pcm.size): Boolean = synchronized(more) {
        val room = minOf(count, limit - size) / 2 * 2
        if (ended || room <= 0) return false
        if (size + room > kept.size) kept = kept.copyOf(maxOf(size + room, minOf(limit, kept.size * 2)))
        pcm.copyInto(kept, size, 0, room)
        size += room
        var sum = 0.0
        for (i in 0 until room / 2) ((pcm[2 * i + 1].toInt() shl 8) or (pcm[2 * i].toInt() and 255)).let { sum += it.toDouble() * it }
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
    fun drop() = synchronized(more) { dropped = true; kept = ByteArray(0); stop() }

    /** The next bytes after FROM, waiting for them; null when it has ended and all of it was read. */
    fun read(from: Int): ByteArray? = synchronized(more) {
        while (!ended && size <= from) more.wait()
        if (dropped) throw IOException("dropped")
        if (size <= from) null else kept.copyOfRange(from, minOf(size, from + 32768))
    }
}

/** Where a recording comes from: the phone's microphone here, earbuds' for hands-free. */
internal interface Microphone {
    /** Fill INTO until [close]. STOPPED, on the main thread, tells why it ended by itself. */
    fun open(into: Recording, stopped: (String) -> Unit)
    fun close()
}

/** What turns a recording into words (HearingService.kt). */
internal interface Hearing {
    /** Hear RECORDING, which may still be growing. DONE gets its words, empty for none, or null when it failed. */
    fun hear(recording: Recording, done: (String?) -> Unit)
    fun cancel()
}

/**
 * A spoken message from the first tap to the outbox, on the main thread. Its recording is dropped only once its words
 * are kept, nothing was heard in it, or Jon throws it away.
 */
internal class Dictating(private val microphone: Microphone, private val hearing: Hearing, private val send: (String, (Throwable?) -> Unit) -> Unit) {
    enum class Stage { Idle, Recording, Working, Kept }

    var stage by mutableStateOf(Stage.Idle)
        private set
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
    private var words: String? = null
    /** It failed while the recording was still being made. */
    private var failed = false

    fun start() {
        if (stage != Stage.Idle) return
        val now = Recording()
        recording = now
        notice = ""
        stage = Stage.Recording
        hear(now)
        microphone.open(now) { why -> if (recording === now) keep(why, "Send") }
    }

    private fun hear(now: Recording) {
        words = null
        failed = false
        hearing.hear(now) { heard ->
            if (recording !== now) return@hear
            words = heard
            failed = heard == null
            if (stage == Stage.Working) settle(now)
        }
    }

    /** Send it, once its words are known: when it is done, or again after it was kept. */
    fun finish() {
        val now = recording ?: return
        if (stage != Stage.Recording && stage != Stage.Kept) return
        val first = stage == Stage.Recording
        if (first) { microphone.close(); now.end() }
        notice = ""
        stage = Stage.Working
        when {
            now.millis < Recording.SHORTEST -> { hearing.cancel(); nothing() }
            failed -> hear(now)
            words != null -> settle(now)
        }
    }

    private fun settle(now: Recording) {
        val said = words ?: return keep("The words could not be made out.", "Retry")
        if (said.isBlank()) return nothing()
        send(said) { error ->
            if (recording !== now) return@send
            if (error == null) { clear(); sent++ } else keep("Not saved, so not sent: ${error.message ?: error}", "Retry")
        }
    }

    private fun nothing() {
        clear()
        notice = "Nothing was heard, so nothing was sent."
    }

    private fun keep(why: String, next: String) {
        if (stage == Stage.Recording) { microphone.close(); recording?.end() }
        notice = why
        again = next
        stage = Stage.Kept
    }

    /** The screen it was made on is gone: stop, and keep what there is. */
    fun left() {
        if (stage == Stage.Recording) keep("Recording stopped when you left.", "Send")
    }

    /** Throw it away. */
    fun cancel() {
        if (stage == Stage.Idle) return
        if (stage == Stage.Recording) microphone.close()
        hearing.cancel()
        clear()
        notice = ""
    }

    private fun clear() {
        recording?.drop()
        recording = null
        words = null
        stage = Stage.Idle
    }
}

/** The phone's own microphone. Other sound, June's included, stops while it is open. */
internal class PhoneMicrophone(context: Context) : Microphone {
    private val manager = context.getSystemService(AudioManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private var end: (() -> Unit)? = null

    // Dictating is started only once Jon has allowed the microphone (ComposeBar.kt); without that it does not open.
    @SuppressLint("MissingPermission")
    override fun open(into: Recording, stopped: (String) -> Unit) {
        close()
        val open = AtomicBoolean(true)
        fun stop(why: String) { main.post { if (open.get()) { close(); stopped(why) } } }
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
        end = { open.set(false); manager.abandonAudioFocusRequest(focus); manager.unregisterAudioRecordingCallback(silenced) }
        if (manager.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) return stop("The microphone is in use.")
        manager.registerAudioRecordingCallback(silenced, main)
        thread(name = "microphone") {
            val room = AudioRecord.getMinBufferSize(Recording.RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT).coerceAtLeast(Recording.RATE)
            val recorder = runCatching {
                AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, Recording.RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, room)
            }.getOrNull()
            try {
                if (recorder?.state != AudioRecord.STATE_INITIALIZED) return@thread stop("The microphone did not open.")
                silenced.session = recorder.audioSessionId
                recorder.startRecording()
                val piece = ByteArray(Recording.RATE / 20 * 2)
                while (open.get()) {
                    val got = recorder.read(piece, 0, piece.size)
                    if (got <= 0) return@thread stop("The microphone stopped.")
                    if (!into.add(piece, got)) return@thread stop("That is as long as one recording can be.")
                }
            } catch (_: RuntimeException) {
                stop("The microphone stopped.")
            } finally {
                recorder?.release()
            }
        }
    }

    override fun close() {
        end?.invoke()
        end = null
    }
}

/** The phone's one dictation, shared by June's screens as the draft is (Outbox.kt). */
internal object Dictation {
    private var made: Dictating? = null

    fun of(context: Context): Dictating = made ?: context.applicationContext.let { app ->
        Dictating(PhoneMicrophone(app), Ear(app)) { words, done -> Delivery.send(app, "chat", words, emptyList(), voice = true, done = done) }
    }.also { made = it }

    /** June keeps quiet while Jon speaks (Speech.kt). */
    val recording get() = made?.stage == Dictating.Stage.Recording

    fun left() { made?.left() }
}
