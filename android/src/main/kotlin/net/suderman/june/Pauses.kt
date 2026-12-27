package net.suderman.june

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import java.nio.FloatBuffer
import java.nio.LongBuffer
import kotlin.math.sqrt

/**
 * Finds where Jon starts and stops speaking, so that he needs no button. VOICE says how likely it is that a step of
 * sound holds speech, by its sound and not its loudness: loudness alone took wind and music for him, and cut him off in a
 * car (measured 2026-12-27). Loudness then tells him from others: on his own headset he is the loudest, so a voice
 * much quieter than his is somebody else's. LOUDEST is how loud he was in an earlier message, 0 if unknown.
 */
internal class Pauses(loudest: Double = 0.0, private val voice: (FloatArray) -> Float) {
    companion object {
        /** 32 ms, what the model takes. */
        const val STEP = 512
        /** A pause to think is shorter than this. */
        const val PAUSE = 2500L
        private const val ON = 0.5f
        private const val OFF = 0.35f
        /** Speech is 7 of the last 12 steps: a cough or a door is over sooner. */
        private const val OF = 12
        private const val LEAST = 7
        /** Steps over which loudness is judged. */
        private const val LEVELS = 6
        /** How loud speech must be beside the loudest: to go on, and to begin where he has not spoken yet. */
        private const val GOES_ON = 0.25
        private const val BEGINS = 0.5
        /** The detector is late: this many steps before those it calls speech are the word's beginning. */
        private const val BEFORE = 8
    }

    /** How loud he has been at most, for the next message. */
    var loudest = loudest
        private set
    private var known = loudest == 0.0
    private var speaking = false
    private val held = FloatArray(STEP)
    private var count = 0
    private val levels = ArrayDeque<Double>()
    private val lately = ArrayDeque<Boolean>()
    /** Steps so far, and the last one that was speech. */
    private var at = 0L
    private var last = -1L
    /** Steps of speech without a gap, up to now. */
    private var row = 0
    // The same without regard to loudness, for whoever it is that speaks.
    private val any = ArrayDeque<Boolean>()
    private var lastAny = -1L
    /** How loud each step of this message is, and which of them are speech. */
    private var all = ArrayList<Double>()
    private var speech = ArrayList<Boolean>()

    /** He has said something. */
    val spoke get() = last >= 0
    /** He has, and stopped: true until he goes on. */
    val paused get() = spoke && millis(at - last) >= PAUSE
    /** How long ago he last spoke, in milliseconds of sound; 0 before he has. */
    val still get() = if (spoke) millis(at - last) else 0

    /** Somebody has said something, however quietly. */
    val heard get() = lastAny >= 0
    /** Nobody is speaking or beginning to, and nobody has for MILLIS. */
    fun rests(millis: Long) = if (heard) millis(at - lastAny) >= millis else any.none { it }

    /** Another message begins, with the last MILLIS of what was heard in it. */
    fun next(millis: Long) {
        last = -1
        lastAny = -1
        known = false
        val steps = (millis * Recording.RATE / 1000 / STEP).toInt()
        all = ArrayList(all.takeLast(steps))
        speech = ArrayList(speech.takeLast(steps))
    }

    /** He has said nothing in the first MILLIS, is not beginning to, and nobody is in the middle of something. */
    fun silent(millis: Long) = !spoke && millis(at) >= millis && rests(PAUSE)

    /**
     * How loud the words of this message are, without the room's own sound. As his OWN, only the loud part of them counts:
     * others may talk all through it, and a clank is louder than he is, but over at once.
     */
    fun level(own: Boolean = false): Double {
        var words = all.indices.filter { i -> (i..minOf(i + BEFORE, speech.size - 1)).any { speech[it] } }.toSet()
        if (words.isEmpty()) words = all.indices.toSet()
        val room = all.filterIndexed { i, _ -> i !in words }.sorted()
        val noise = if (room.size < OF) 0.0 else room[room.size * 3 / 4]
        var loud = words.map { all[it] }.sorted()
        if (own) {
            val most = all.indices.map { if (it in words) all[it] else 0.0 }.windowed(LEVELS) { median(it) }.maxOrNull() ?: 0.0
            loud = loud.filter { it >= most / 2 }
        }
        return (loud.getOrNull(if (own) loud.size * 3 / 4 else loud.size * 9 / 10) ?: 0.0).let { sqrt(maxOf(it * it - noise * noise, 0.0)) }
    }

    private fun median(of: List<Double>) = of.sorted().let { (it[(it.size - 1) / 2] + it[it.size / 2]) / 2 }

    private fun millis(steps: Long) = steps * STEP * 1000 / Recording.RATE

    /** The sound goes on with s16 in PCM. */
    fun add(pcm: ByteArray) {
        for (i in 0 until pcm.size / 2) {
            held[count++] = ((pcm[2 * i + 1].toInt() shl 8) or (pcm[2 * i].toInt() and 255)) / 32768f
            if (count == STEP) { count = 0; step() }
        }
    }

    private fun step() {
        at++
        speaking = voice(held) > (if (speaking) OFF else ON)
        row = if (speaking) row + 1 else 0
        any += speaking
        if (any.size > OF) any.removeFirst()
        if (any.count { it } >= LEAST) lastAny = at
        speech += speaking
        all += sqrt(held.sumOf { it.toDouble() * it } / STEP)
        levels += all.last()
        if (levels.size > LEVELS) levels.removeFirst()
        val usual = median(levels)
        // Not from the noise just before a word.
        if (row >= LEVELS && usual > loudest) loudest = usual
        val his = speaking && levels.max() > loudest * (if (known) GOES_ON else BEGINS)
        lately += his
        if (lately.size > OF) lately.removeFirst()
        if (lately.count { it } < LEAST) return
        known = true
        last = at
    }
}

/** Silero VAD (res/raw/silero.onnx): how likely each step of 512 samples in a row is speech. Not thread safe. */
internal class Silero(model: ByteArray) : AutoCloseable {
    private companion object {
        /** The end of the step before goes in front of each. */
        const val BEFORE = 64
    }

    private val env = OrtEnvironment.getEnvironment()
    private val session = OrtSession.SessionOptions().use { options ->
        options.setIntraOpNumThreads(1)
        options.setInterOpNumThreads(1)
        env.createSession(model, options)
    }
    private val rate = OnnxTensor.createTensor(env, LongBuffer.wrap(longArrayOf(Recording.RATE.toLong())), longArrayOf())
    private var state = FloatArray(2 * 128)
    private val sound = FloatArray(BEFORE + Pauses.STEP)

    fun voice(step: FloatArray): Float {
        sound.copyInto(sound, 0, Pauses.STEP)
        step.copyInto(sound, BEFORE)
        OnnxTensor.createTensor(env, FloatBuffer.wrap(sound), longArrayOf(1, sound.size.toLong())).use { input ->
            OnnxTensor.createTensor(env, FloatBuffer.wrap(state), longArrayOf(2, 1, 128)).use { before ->
                session.run(mapOf("input" to input, "state" to before, "sr" to rate)).use { out ->
                    val after = FloatArray(state.size)
                    (out.get(1) as OnnxTensor).floatBuffer.get(after)
                    state = after
                    return (out.get(0) as OnnxTensor).floatBuffer.get(0)
                }
            }
        }
    }

    override fun close() {
        rate.close()
        session.close()
    }
}
