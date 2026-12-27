package net.suderman.june

import android.app.Activity
import android.content.Intent
import android.media.AudioFormat
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.speech.tts.SynthesisCallback
import android.speech.tts.SynthesisRequest
import android.speech.tts.TextToSpeech
import android.speech.tts.TextToSpeechService
import android.speech.tts.Voice
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Locale
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * June as Android's text-to-speech engine, for the user's other apps once she is chosen in Android's settings: the
 * phone's own voice (Pocket.kt) with June's recipe, and Android's speech rate. What those apps say stays in this process's
 * memory. It never reaches June's conversation, the daemon or the log.
 */
class JuneTts : TextToSpeechService() {
    companion object {
        /** Read and written on the main thread. */
        var alive: JuneTts? = null
            private set
        private const val NAME = "june"
        private const val REST = 120_000L
        /** Pieces made before they are wanted: ten seconds of sound. */
        private const val AHEAD = 125
        private val PAUSE = ByteArray(PocketVoice.RATE * 15 / 100 * 2)
    }

    private val main = Handler(Looper.getMainLooper())
    private val rested = Runnable { if (!PocketService.alive && speaking == null) thread { VoiceRoom.close() } }
    @Volatile private var speaking: Thread? = null
    @Volatile private var halted = false

    override fun onCreate() {
        alive = this
        super.onCreate()
    }

    override fun onDestroy() {
        alive = null
        super.onDestroy()
        main.removeCallbacksAndMessages(null)
        // As PocketService.kt: the process holds half a gigabyte, and Android would keep it cached.
        if (PocketService.alive) return
        if (HearingService.alive) thread { VoiceRoom.close() } else Process.killProcess(Process.myPid())
    }

    /** Let the voice's memory go after a while without words. */
    fun rest() {
        main.removeCallbacks(rested)
        main.postDelayed(rested, REST)
    }

    private val installed get() = Pocket.files(this).isDirectory
    private fun english(language: String?) = language.equals("eng", true) || language.equals("en", true)

    override fun onIsLanguageAvailable(language: String?, country: String?, variant: String?) = when {
        !english(language) -> TextToSpeech.LANG_NOT_SUPPORTED
        !installed -> TextToSpeech.LANG_MISSING_DATA
        country.equals("USA", true) || country.equals("US", true) -> TextToSpeech.LANG_COUNTRY_AVAILABLE
        else -> TextToSpeech.LANG_AVAILABLE
    }

    override fun onLoadLanguage(language: String?, country: String?, variant: String?) = onIsLanguageAvailable(language, country, variant)
    override fun onGetLanguage() = arrayOf("eng", "USA", "")
    override fun onGetVoices() = if (installed) listOf(Voice(NAME, Locale.US, Voice.QUALITY_VERY_HIGH, Voice.LATENCY_NORMAL, false, emptySet())) else emptyList()
    override fun onGetDefaultVoiceNameFor(language: String?, country: String?, variant: String?) = if (english(language)) NAME else null
    override fun onIsValidVoiceName(name: String?) = if (name == NAME) TextToSpeech.SUCCESS else TextToSpeech.ERROR
    override fun onLoadVoice(name: String?) = if (name == NAME && installed) TextToSpeech.SUCCESS else TextToSpeech.ERROR

    override fun onStop() {
        halted = true
        speaking?.interrupt()
    }

    /** Android calls this on one thread, a request at a time, and expects it to last as long as the words do. */
    override fun onSynthesizeText(request: SynthesisRequest, callback: SynthesisCallback) {
        // Android tells the app of an error only once the engine is also done.
        fun refuse(error: Int) { callback.error(error); callback.done() }
        if (!installed) return refuse(TextToSpeech.ERROR_NOT_INSTALLED_YET)
        if (!english(request.language)) return refuse(TextToSpeech.ERROR_INVALID_REQUEST)
        main.removeCallbacks(rested)
        halted = false
        val sound = LinkedBlockingQueue<ByteArray>()
        val end = ByteArray(0)
        var failed = false
        // Made ahead of its playing, so the pause while June makes a reply is seldom heard. One while Jon speaks to her is meant.
        val maker = thread(name = "tts") {
            try {
                for ((words, pause) in SpokenParts.of(request.charSequenceText?.toString().orEmpty())) {
                    while (sound.size > AHEAD) Thread.sleep(100)
                    VoiceRoom.giveWay()
                    val whole = VoiceRoom.use(this) { voice -> voice.speak(words) { piece -> sound += piece; VoiceRoom.giveWay(); !Thread.currentThread().isInterrupted } }
                    if (!whole) return@thread
                    if (pause) sound += PAUSE
                }
            } catch (_: InterruptedException) {
            } catch (_: Throwable) {
                // Unnamed, since it could carry the words.
                failed = true
            } finally {
                sound += end
            }
        }
        speaking = maker
        val stretch = Stretch(request.speechRate / 100f)
        fun give(pcm: ByteArray): Boolean {
            var from = 0
            while (from < pcm.size) {
                val size = minOf(callback.maxBufferSize and 1.inv(), pcm.size - from)
                if (callback.audioAvailable(pcm, from, size) != TextToSpeech.SUCCESS) return false
                from += size
            }
            return true
        }
        try {
            if (callback.start(PocketVoice.RATE, AudioFormat.ENCODING_PCM_16BIT, 1) != TextToSpeech.SUCCESS) return
            var quiet = 0
            while (true) {
                val piece = sound.poll(1, TimeUnit.SECONDS)
                if (piece == null) {
                    // A voice this slow is stuck, unless it waits for June.
                    if (VoiceRoom.taken) quiet = 0 else if (++quiet == 20) return refuse(TextToSpeech.ERROR_SYNTHESIS)
                    continue
                }
                quiet = 0
                if (piece === end) break
                // Never aloud into Jon's own recording.
                while (HearingService.busy && !halted) Thread.sleep(20)
                if (!give(stretch.add(piece))) return
            }
            if (failed) return refuse(TextToSpeech.ERROR_SYNTHESIS)
            if (give(stretch.end())) callback.done()
        } finally {
            maker.interrupt()
            speaking = null
            rest()
        }
    }
}

/** What Android asks an engine by activity: whether its voice is here, where to get it, and a sentence to try it with. */
class TtsData : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        when (intent.action) {
            TextToSpeech.Engine.ACTION_CHECK_TTS_DATA -> {
                val here = Pocket.files(this).isDirectory
                val (have, lack) = arrayListOf("eng-USA") to arrayListOf<String>()
                setResult(
                    if (here) TextToSpeech.Engine.CHECK_VOICE_DATA_PASS else TextToSpeech.Engine.CHECK_VOICE_DATA_FAIL,
                    Intent().putStringArrayListExtra(TextToSpeech.Engine.EXTRA_AVAILABLE_VOICES, if (here) have else lack)
                        .putStringArrayListExtra(TextToSpeech.Engine.EXTRA_UNAVAILABLE_VOICES, if (here) lack else have),
                )
            }
            TextToSpeech.Engine.ACTION_GET_SAMPLE_TEXT ->
                setResult(TextToSpeech.LANG_AVAILABLE, Intent().putExtra(TextToSpeech.Engine.EXTRA_SAMPLE_TEXT, "Hi, it's June. This is how I read to you from your other apps."))
            // The voice comes from a computer; June's settings say how.
            TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA -> startActivity(Intent(this, MainActivity::class.java))
        }
        finish()
    }
}

/** A text as the voice takes it: sentences and lines, the long ones cut where a reader would breathe. */
internal object SpokenParts {
    private const val LONG = 200
    /** A digit takes about as long to say as this many letters. */
    private const val DIGIT = 4

    /** Each part, and whether a pause follows it. Marks with nothing to say are left out. */
    fun of(text: String): List<Pair<String, Boolean>> = text.lines().flatMap { PocketVoice.sentences(it) }.flatMap(::cut)
        .filter { (words, _) -> words.any(Char::isLetterOrDigit) }

    private fun cut(sentence: String): List<Pair<String, Boolean>> {
        val out = ArrayList<Pair<String, Boolean>>()
        var rest = sentence
        while (true) {
            var length = 0
            val reach = rest.indices.firstOrNull { length += if (rest[it].isDigit()) DIGIT else 1; length > LONG } ?: break
            val head = rest.substring(0, reach)
            // After a comma or the like when there is one late enough, else between words, else anywhere but inside a pair.
            var at = head.indices.lastOrNull { head[it] in "—–" || head[it] in ",;:)" && rest[it + 1].isWhitespace() }?.plus(1) ?: 0
            if (at < reach / 3) at = head.lastIndexOf(' ') + 1
            if (at <= 0) at = if (head.last().isHighSurrogate()) reach - 1 else reach
            out += rest.substring(0, at).trim() to false
            rest = rest.substring(at).trim()
        }
        if (rest.isNotEmpty()) out += rest to true
        return out
    }
}

/**
 * Speech made faster or slower without changing its pitch: stretches of 40 ms laid over each other where they match best
 * (WSOLA). Mono s16 in and out, in any pieces.
 */
internal class Stretch(speed: Float) {
    private companion object {
        const val PART = 960
        const val LAP = 192
        const val SEEK = 360
    }

    private val speed = speed.coerceIn(0.3f, 4f).toDouble()
    private val plain = speed in 0.99f..1.01f
    private var waiting = ShortArray(0)
    private var tail: ShortArray? = null
    private var owed = 0.0
    private var taken = 0L
    private var given = 0L

    fun add(pcm: ByteArray): ByteArray {
        if (plain) return pcm
        val samples = ShortArray(pcm.size / 2).also { ByteBuffer.wrap(pcm).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(it) }
        taken += samples.size
        waiting += samples
        return run()
    }

    /** The rest, once everything is in: exactly as long as the whole should be. */
    fun end(): ByteArray {
        if (plain || taken == 0L) return ByteArray(0)
        val left = ((taken / speed).toLong() - given).toInt()
        if (left <= 0) return ByteArray(0)
        waiting += ShortArray((left * speed).toInt() + 2 * (PART + SEEK))
        return run().copyOf(left * 2)
    }

    private fun run(): ByteArray {
        val out = ByteBuffer.allocate(((waiting.size / speed).toInt() + 2 * PART) * 2).order(ByteOrder.LITTLE_ENDIAN)
        var at = 0
        while (true) {
            val step = owed + speed * (PART - LAP)
            if (waiting.size - at < maxOf(step.toInt(), PART) + SEEK) break
            val last = tail
            val from = at + if (last == null) 0 else match(last, at)
            for (i in 0 until LAP) out.putShort(if (last == null) waiting[from + i] else ((last[i] * (LAP - i) + waiting[from + i] * i) / LAP).toShort())
            for (i in LAP until PART - LAP) out.putShort(waiting[from + i])
            tail = waiting.copyOfRange(from + PART - LAP, from + PART)
            at += step.toInt()
            owed = step - step.toInt()
        }
        waiting = waiting.copyOfRange(at, waiting.size)
        given += out.position() / 2
        return out.array().copyOf(out.position())
    }

    /** How far past AT the sound goes on most like LAST. */
    private fun match(last: ShortArray, at: Int): Int {
        var best = 0
        var most = Double.NEGATIVE_INFINITY
        for (shift in 0 until SEEK step 2) {
            var alike = 0.0
            var power = 1.0
            for (i in 0 until LAP step 2) {
                val x = waiting[at + shift + i].toDouble()
                alike += last[i] * x
                power += x * x
            }
            val score = alike / kotlin.math.sqrt(power)
            if (score > most) { most = score; best = shift }
        }
        return best
    }
}
