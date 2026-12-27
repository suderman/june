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
 * much quieter than his is somebody else's. In his first message that is told from the loudest he has been in it, and
 * after that from [limit].
 */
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
        /** Steps over which loudness is judged. */
        private const val LEVELS = 6
        /** How loud speech must be beside the loudest, to go on. */
        private const val GOES_ON = 0.25
        /** About as long as a short word. Only what fills more than half of it counts, so no clap and no dish does. */
        private const val WORD = 8
        /** The detector is late: this many steps before those it calls speech are the word's beginning. */
        private const val BEFORE = 8
        /** What is this near to a word of his belongs to it, however quiet: people drop their voice within a sentence. */
        private const val NEAR = (Dealer.AFTER * Recording.RATE / 1000 / STEP).toInt()
    }

    /** A word this loud is his. 0 in the first message, which is all his. */
    var limit = 0.0
    /** How loud he has been at most. */
    private var loudest = 0.0
    private var speaking = false
    private val held = FloatArray(STEP)
    private var count = 0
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
    /** And which are as loud as he is, where [limit] tells that. */
    private var loud = ArrayList<Boolean>()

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

    /** Another message begins, with the last MILLIS of what was heard in it. LIMIT is known now. */
    fun next(millis: Long, limit: Double) {
        this.limit = limit
        last = -1
        lastAny = -1
        val steps = (millis * Recording.RATE / 1000 / STEP).toInt()
        all = ArrayList(all.takeLast(steps))
        speech = ArrayList(speech.takeLast(steps))
        loud = ArrayList(loud.takeLast(steps))
    }

    /**
     * In the first MILLIS of this message, which he spoke in, somebody also said something much more quietly, apart from
     * his words. Alone it would not go, so it must not go along with them either.
     */
    fun beside(millis: Long): Boolean {
        if (limit <= 0 || !spoke) return false
        val apart = (0 until minOf(all.size, (millis * Recording.RATE / 1000 / STEP).toInt())).map { i ->
            speech[i] && (maxOf(0, i - NEAR)..minOf(i + NEAR, loud.size - 1)).none { loud[it] }
        }
        return apart.windowed(OF, partialWindows = true).any { it.count { quiet -> quiet } >= LEAST }
    }

    /** He has said nothing in the first MILLIS, is not beginning to, and nobody is in the middle of something. */
    fun silent(millis: Long) = !spoke && millis(at) >= millis && rests(PAUSE)

    /**
     * How loud he is in this message, without the room's own sound. Only the loud part of the words counts: others may
     * talk all through it, and a clank is louder than he is, but over at once.
     */
    fun own(): Double {
        val words = all.indices.filter(::word).ifEmpty { all.indices.toList() }.toSet()
        if (words.isEmpty()) return 0.0
        val most = all.indices.map { if (it in words) all[it] else 0.0 }.windowed(LEVELS) { median(it) }.maxOrNull() ?: 0.0
        val loud = words.map { all[it] }.filter { it >= most / 2 }.sorted()
        return without(loud[loud.size * 3 / 4])
    }

    /** Step I is part of a word. */
    private fun word(i: Int) = (i..minOf(i + BEFORE, speech.size - 1)).any { speech[it] }

    private fun without(level: Double, noise: Double = room()) = sqrt(maxOf(level * level - noise * noise, 0.0))

    private fun room(): Double {
        val room = all.filterIndexed { i, _ -> !word(i) }.sorted()
        return if (room.size < OF || room.size == all.size) 0.0 else room[room.size * 3 / 4]
    }

    /** What was just said was as loud as he is, for as long as a short word. */
    private fun his(): Boolean {
        val from = maxOf(0, all.size - OF - BEFORE)
        val stretches = (from until all.size).map { if (word(it)) all[it] else 0.0 }.windowed(WORD) { it.sorted()[WORD / 2 - 1] }
        // The room only takes from it.
        if (stretches.none { it >= limit }) return false
        val noise = room()
        val his = stretches.indices.filter { stretches[it] >= limit && without(stretches[it], noise) >= limit }
        for (i in his) for (step in from + i until from + i + WORD) loud[step] = true
        return his.isNotEmpty()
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
        val heard = any.count { it } >= LEAST
        if (heard) lastAny = at
        speech += speaking
        loud += false
        all += sqrt(held.sumOf { it.toDouble() * it } / STEP)
        if (limit > 0) { if (heard && his()) last = at; return }
        val levels = all.takeLast(LEVELS)
        // Not from the noise just before a word.
        if (row >= LEVELS) loudest = maxOf(loudest, median(levels))
        lately += speaking && levels.max() > loudest * GOES_ON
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
