package net.suderman.june

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import java.nio.FloatBuffer
import java.nio.LongBuffer

/** Finds pauses in speech. A change in volume cannot tell us who is speaking. */
internal class Pauses(private val voice: (FloatArray) -> Float) {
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
    }

    private var speaking = false
    private val held = FloatArray(STEP)
    private var count = 0
    private val lately = ArrayDeque<Boolean>()
    /** Steps so far, and the last one that was speech. */
    private var at = 0L
    private var last = -1L
    /** He has said something. */
    val spoke get() = last >= 0
    /** He has, and stopped: true until he goes on. */
    val paused get() = spoke && millis(at - last) >= PAUSE
    /** How long ago he last spoke, in milliseconds of sound; 0 before he has. */
    val still get() = if (spoke) millis(at - last) else 0

    /** Nobody is speaking or beginning to, and nobody has for MILLIS. */
    fun rests(millis: Long) = if (spoke) still >= millis else lately.none { it }

    /** The next message begins in the pause after the last word. */
    fun next() { last = -1 }

    /** He has said nothing in the first MILLIS, is not beginning to, and nobody is in the middle of something. */
    fun silent(millis: Long) = !spoke && millis(at) >= millis && rests(PAUSE)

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
        lately += speaking
        if (lately.size > OF) lately.removeFirst()
        if (lately.count { it } >= LEAST) last = at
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
