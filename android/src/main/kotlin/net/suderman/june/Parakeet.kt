package net.suderman.june

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtLoggingLevel
import ai.onnxruntime.OrtSession
import java.io.File
import java.nio.FloatBuffer
import java.nio.IntBuffer
import java.nio.LongBuffer
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.sin
import kotlin.math.sqrt

// Speech to words on this phone: NVIDIA's Parakeet TDT over the ONNX Runtime the voice already uses (Pocket.kt), from
// 16 kHz mono samples of any source. Plain JVM code, so it can be compared with sherpa-onnx off the phone.
// HearingService.kt runs it and VoiceFiles.kt puts its files in place.
// Parakeet TDT 0.6B v2 is by NVIDIA, CC BY 4.0; its ONNX export is the sherpa-onnx project's.

/** What the model listens to: NeMo's log-mel picture of the sound, BANDS values every 10 ms, each band evened out. */
internal class Mel(private val bands: Int) {
    private companion object {
        const val SIZE = 512
        const val WINDOW = 400
        const val STEP = 160
        const val BINS = SIZE / 2 + 1

        /** Slaney's mel scale: even up to 1 kHz, logarithmic above. */
        fun hertz(mel: Double) = if (mel < 15) mel * 200 / 3 else 1000 * exp((mel - 15) * ln(6.4) / 27)
        val TOP = 15 + ln(8.0) * 27 / ln(6.4)
    }

    // Hann, in the middle of the transform.
    private val window = DoubleArray(SIZE) { i -> (i - (SIZE - WINDOW) / 2).let { if (it in 0 until WINDOW) 0.5 - 0.5 * cos(2 * PI * it / (WINDOW - 1)) else 0.0 } }
    private val cosines = DoubleArray(SIZE / 2) { cos(2 * PI * it / SIZE) }
    private val sines = DoubleArray(SIZE / 2) { -sin(2 * PI * it / SIZE) }
    /** Each band's first bin and its weights from there. */
    private val filters = (0 until bands).map { band ->
        val (low, mid, high) = (0..2).map { hertz(TOP * (band + it) / (bands + 1)) }
        val weights = DoubleArray(BINS) { bin ->
            val at = bin * 16000.0 / SIZE
            minOf((at - low) / (mid - low), (high - at) / (high - mid)).coerceAtLeast(0.0) * 2 / (high - low)
        }
        val first = weights.indexOfFirst { it > 0 }.coerceAtLeast(0)
        first to weights.copyOfRange(first, weights.indexOfLast { it > 0 } + 1)
    }

    /** The picture band by band, and how many steps it has. */
    fun of(samples: FloatArray): Pair<FloatArray, Int> {
        val steps = samples.size / STEP
        val out = FloatArray(bands * steps)
        val re = DoubleArray(SIZE)
        val im = DoubleArray(SIZE)
        for (step in 0 until steps) {
            for (i in 0 until SIZE) {
                val at = step * STEP - SIZE / 2 + i
                // Pre-emphasis: each sample less most of the one before it.
                val sample = if (at in samples.indices) samples[at] - (if (at > 0) 0.97 * samples[at - 1] else 0.0) else 0.0
                val to = Integer.reverse(i) ushr 23
                re[to] = sample * window[i]
                im[to] = 0.0
            }
            transform(re, im)
            for ((band, filter) in filters.withIndex()) {
                var sum = 0.0
                for ((i, weight) in filter.second.withIndex()) (filter.first + i).let { sum += weight * (re[it] * re[it] + im[it] * im[it]) }
                out[band * steps + step] = ln(sum + 1.0 / (1 shl 24)).toFloat()
            }
        }
        for (band in 0 until bands) {
            val from = band * steps
            var mean = 0.0
            for (i in from until from + steps) mean += out[i] / steps
            var spread = 0.0
            for (i in from until from + steps) spread += (out[i] - mean) * (out[i] - mean)
            val by = sqrt(spread / (steps - 1).coerceAtLeast(1)) + 1e-5
            for (i in from until from + steps) out[i] = ((out[i] - mean) / by).toFloat()
        }
        return out to steps
    }

    /** The Fourier transform in place, its input already in bit-reversed order. */
    private fun transform(re: DoubleArray, im: DoubleArray) {
        var half = 1
        while (half < SIZE) {
            for (start in 0 until SIZE step half * 2) for (i in 0 until half) {
                val c = cosines[i * (SIZE / 2 / half)]
                val s = sines[i * (SIZE / 2 / half)]
                val a = start + i
                val b = a + half
                val x = re[b] * c - im[b] * s
                val y = re[b] * s + im[b] * c
                re[b] = re[a] - x; im[b] = im[a] - y
                re[a] += x; im[a] += y
            }
            half *= 2
        }
    }
}

/**
 * Cuts speech into the sections the model hears one at a time, so a long recording needs no more memory than a short one
 * and is mostly recognised by the time it ends. A cut falls in a pause, or failing that at the quietest moment.
 */
internal class Sections {
    companion object {
        const val RATE = 16000
        /** Quiet is judged over 20 ms. */
        const val STEP = RATE / 50
        /** Quiet is this small a part of how loud the speech is, whatever the room and the microphone. */
        const val QUIET = 5
        private const val PAUSE = 20
        /** A pause this far in ends a section. */
        private const val ENOUGH = 10 * RATE
        /** No section is longer. */
        const val LONGEST = 24 * RATE
    }

    private val held = ShortArray(LONGEST)
    private var size = 0
    private val loud = FloatArray(LONGEST / STEP)

    /** Take the first COUNT of SAMPLES, handing each section to FULL as it is complete. */
    fun add(samples: ShortArray, count: Int = samples.size, full: (ShortArray) -> Unit) {
        for (n in 0 until count) {
            held[size++] = samples[n]
            if (size % STEP != 0) continue
            var sum = 0f
            for (i in size - STEP until size) sum += abs(held[i].toInt())
            loud[size / STEP - 1] = sum / STEP
            val cut = cut() ?: continue
            full(held.copyOf(cut))
            held.copyInto(held, 0, cut, size)
            loud.copyInto(loud, 0, cut / STEP, size / STEP)
            size -= cut
        }
    }

    /** What is left, once the recording has ended. */
    fun end(): ShortArray = held.copyOf(size).also { size = 0 }

    private fun cut(): Int? {
        val steps = size / STEP
        if (size >= ENOUGH + PAUSE * STEP) {
            var mean = 0f
            for (i in 0 until steps) mean += loud[i] / steps
            if ((steps - PAUSE until steps).all { loud[it] < mean / QUIET }) return size - PAUSE / 2 * STEP
        }
        if (size < LONGEST) return null
        fun around(i: Int) = (i - 5 until i + 5).sumOf { loud[it].toDouble() }
        return (ENOUGH / STEP until steps - 5).minBy(::around) * STEP
    }
}

/** How loud sound is, by the mean size of its samples over each 20 ms, and whether speech could be in it. */
internal object Loud {
    /** A quiet room: 50 decibels below the loudest there can be. */
    private const val LEAST = 80f
    /** As long as a short word, in steps. A knock or a tap on the phone is shorter. */
    private const val WORD = 15
    /** The least there is of any word. */
    private const val SOUND = 5

    fun of(samples: ShortArray) = FloatArray(samples.size / Sections.STEP) { step -> (step * Sections.STEP until (step + 1) * Sections.STEP).sumOf { abs(samples[it].toInt()) } / Sections.STEP.toFloat() }

    fun speech(loud: FloatArray, over: Float = 0f) = loud.count { it > maxOf(LEAST, over) } >= WORD

    /** The loudness that sound has to pass to be more than the room, by the room's own in a pause, PCM: well above what most of it stays below. */
    fun room(pcm: List<ByteArray>): Float {
        val all = pcm.sumOf { it.size }.let(::ByteArray)
        var at = 0
        pcm.forEach { it.copyInto(all, at); at += it.size }
        val loud = of(ShortArray(all.size / 2) { ((all[2 * it + 1].toInt() shl 8) or (all[2 * it].toInt() and 255)).toShort() }).sorted()
        return if (loud.isEmpty()) 0f else 1.5f * loud[loud.size * 3 / 4]
    }

    fun nothing(loud: FloatArray, over: Float) = loud.count { it > maxOf(LEAST, over) } < SOUND
}

/** What was made of a recording. MISSED when part of it held speech, by its loudness, and gave no words. */
internal class Heard(val words: String, val missed: Boolean = false)

/** Gathers the sections' words, and what those without any sounded like. */
internal class Transcript {
    private val words = ArrayList<String>()
    private val silent = ArrayList<FloatArray>()
    private var speech = 0f

    fun add(section: ShortArray, said: String) {
        val loud = Loud.of(section)
        // The pause he ends with can be a section of its own, and the model makes up a word for it.
        if (said.isBlank() || words.isNotEmpty() && Loud.nothing(loud, speech / Sections.QUIET)) { silent += loud; return }
        words += said
        if (loud.isNotEmpty()) speech = maxOf(speech, loud.average().toFloat())
    }

    // The room behind the speech is no speech, judged as Sections judges a pause.
    fun heard() = Heard(Parakeet.join(words), words.isNotEmpty() && silent.any { Loud.speech(it, speech / Sections.QUIET) })
}

/** The loaded model. One thread at a time. The sound and the words stay in memory. */
internal class Parakeet(dir: File, threads: Int = THREADS, prepack: Boolean = false) : AutoCloseable {
    companion object {
        /** What it needs, in the order VoiceFiles.kt takes their digests. A small model keeps its weights in its encoder ([lacks]). */
        val FILES = listOf("tokens.txt", "decoder.int8.onnx", "joiner.int8.onnx", "encoder.int8.onnx", WEIGHTS)
        const val WEIGHTS = "encoder.int8.weights"
        /**
         * One is fastest on gem, a Pixel 10 Pro, whose processors are unlike each other: 10 s of speech took 1.1 s with
         * one, 1.5 with two, 1.9 with four and 2.5 with six (2026-12-27). It also leaves the most to the rest of the phone.
         */
        const val THREADS = 1
        /** A twentieth of a second is no word, and the model makes one up. */
        private const val SHORTEST = Sections.RATE / 5
        /** The most pieces of words in one 80 ms step. */
        private const val MOST = 5

        /** More than this inside the encoder would all be read into memory, where weights beside it stay in their file. */
        const val HEAVIEST = 200_000_000L

        /** What keeps the model in DIR from being used, or null. android/hearing.sh asks the same before it copies anything. */
        fun lacks(dir: File): String? {
            FILES.firstOrNull { it != WEIGHTS && !File(dir, it).isFile }?.let { return it }
            val encoder = File(dir, "encoder.int8.onnx")
            if (!File(dir, WEIGHTS).isFile && names(encoder, WEIGHTS)) return WEIGHTS
            return if (encoder.length() > HEAVIEST) "an encoder with its weights beside it" else null
        }

        /** Whether NAME is written anywhere in FILE. */
        private fun names(file: File, name: String): Boolean {
            file.inputStream().use { input ->
                val piece = ByteArray(1 shl 16)
                var before = ""
                var count = input.read(piece)
                while (count >= 0) {
                    val text = before + String(piece, 0, count, Charsets.ISO_8859_1)
                    if (name in text) return true
                    before = text.takeLast(name.length - 1)
                    count = input.read(piece)
                }
            }
            return false
        }

        /** WORDS from pieces, where ▁ starts a word. */
        fun words(pieces: List<String>) = pieces.filterNot { it.startsWith("<") && it.endsWith(">") }.joinToString("").replace('▁', ' ').trim()

        /** Sections' words as one text. */
        fun join(sections: List<String>) = sections.filter { it.isNotEmpty() }.joinToString(" ")
    }

    private val env = OrtEnvironment.getEnvironment()
    private val tokens = File(dir, "tokens.txt").readLines().filter { it.isNotEmpty() }.map { it.substringBeforeLast(' ') }
    private val blank = tokens.indexOf("<blk>").also { require(it == tokens.size - 1) { "tokens" } }
    private val sessions = ArrayList<OrtSession>()
    private val encoder: OrtSession
    private val decoder: OrtSession
    private val joiner: OrtSession
    private val mel: Mel
    private val layers: Long

    init {
        try {
            encoder = session(dir, "encoder", threads, prepack)
            // These take a fraction of a millisecond each, too little to share.
            decoder = session(dir, "decoder", 1, true)
            joiner = session(dir, "joiner", 1, true)
            mel = Mel(shape(encoder, "audio_signal")[1].toInt())
            layers = shape(decoder, "states.1")[0]
        } catch (error: Throwable) {
            close()
            throw error
        }
    }

    override fun close() = sessions.forEach(OrtSession::close)

    private fun session(dir: File, name: String, threads: Int, prepack: Boolean) = OrtSession.SessionOptions().use {
        it.setIntraOpNumThreads(threads)
        it.setInterOpNumThreads(1)
        it.setSessionLogLevel(OrtLoggingLevel.ORT_LOGGING_LEVEL_FATAL)
        it.addConfigEntry("session.intra_op.allow_spinning", "0")
        // The weights stay in their file, mapped, so Android can take their memory back; a packed copy of them could not
        // go. The arena would keep the most any section ever needed.
        it.setCPUArenaAllocator(false)
        if (!prepack) it.addConfigEntry("session.disable_prepacking", "1")
        env.createSession(File(dir, "$name.int8.onnx").path, it)
    }.also(sessions::add)

    private fun shape(session: OrtSession, input: String) = (session.inputInfo.getValue(input).info as ai.onnxruntime.TensorInfo).shape
    private fun floats(values: FloatArray, vararg shape: Long) = OnnxTensor.createTensor(env, FloatBuffer.wrap(values), shape)

    /** The words in one section of speech, empty when there are none. */
    fun hear(samples: ShortArray): String {
        if (samples.size < SHORTEST) return ""
        val (picture, steps) = mel.of(FloatArray(samples.size) { samples[it] / 32768f })
        val bands = picture.size.toLong() / steps
        return floats(picture, 1, bands, steps.toLong()).use { signal ->
            OnnxTensor.createTensor(env, LongBuffer.wrap(longArrayOf(steps.toLong())), longArrayOf(1)).use { length ->
                encoder.run(mapOf("audio_signal" to signal, "length" to length)).use { out ->
                    val heard = out[0] as OnnxTensor
                    words(search(heard.floatBuffer, heard.info.shape[1].toInt(), heard.info.shape[2].toInt(), (out[1] as OnnxTensor).longBuffer[0].toInt()).map(tokens::get))
                }
            }
        }
    }

    /** Greedy search: the likeliest piece at each step of HEARD (WIDTH values for each of ACROSS steps), and how far to go on. */
    private fun search(heard: FloatBuffer, width: Int, across: Int, steps: Int): List<Int> {
        val found = ArrayList<Int>()
        var said = say(blank, null)
        try {
            var step = 0
            var here = 0
            while (step < steps) {
                val (piece, skip) = floats(FloatArray(width) { heard[it * across + step] }, 1, width.toLong(), 1).use { now ->
                    joiner.run(mapOf("encoder_outputs" to now, "decoder_outputs" to said[0] as OnnxTensor)).use { out ->
                        val scores = (out[0] as OnnxTensor).floatBuffer
                        fun best(from: Int, to: Int) = (from until to).maxBy { scores[it] } - from
                        best(0, blank + 1) to best(blank + 1, scores.capacity())
                    }
                }
                if (piece != blank) {
                    found += piece
                    here++
                    said = said.let { before -> say(piece, before).also { before.close() } }
                }
                if (skip > 0 || piece == blank || here >= MOST) { step += maxOf(skip, 1); here = 0 }
            }
        } finally {
            said.close()
        }
        return found
    }

    /** What the model expects after PIECE, given what it expected BEFORE. */
    private fun say(piece: Int, before: OrtSession.Result?): OrtSession.Result {
        val (state, cell) = decoder.inputNames.filter { "target" !in it }
        val fresh = if (before == null) floats(FloatArray((layers * 640).toInt()), layers, 1, 640) else null
        return fresh.use {
            OnnxTensor.createTensor(env, IntBuffer.wrap(intArrayOf(piece)), longArrayOf(1, 1)).use { target ->
                OnnxTensor.createTensor(env, IntBuffer.wrap(intArrayOf(1)), longArrayOf(1)).use { one ->
                    decoder.run(mapOf("targets" to target, "target_length" to one,
                        state to (fresh ?: before!![2] as OnnxTensor), cell to (fresh ?: before!![3] as OnnxTensor)))
                }
            }
        }
    }
}
