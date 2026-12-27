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

    /** He has said something. */
    val spoke get() = last >= 0
    /** He has, and stopped: true until he goes on. */
    val paused get() = spoke && millis(at - last) >= PAUSE
    /** How long ago he last spoke, in milliseconds of sound; 0 before he has. */
    val still get() = if (spoke) millis(at - last) else 0

    /** Another message begins: what he said until now is not in it, and what he began just now is. */
    fun next() {
        last = -1
        known = false
    }

    /** He has said nothing in the first MILLIS, and is not beginning to. */
    fun silent(millis: Long) = !spoke && millis(at) >= millis && lately.none { it }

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
        levels += sqrt(held.sumOf { it.toDouble() * it } / STEP)
        if (levels.size > LEVELS) levels.removeFirst()
        val usual = levels.sorted().let { (it[(it.size - 1) / 2] + it[it.size / 2]) / 2 }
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
