package net.suderman.june

import kotlin.math.max
import kotlin.math.sqrt

/**
 * What a voice looks like as it is made, as src/mouth.ts: one mouth level from 0, shut, to 4, wide, for each twelfth of a
 * second of 24 kHz mono s16 sound, by its loudness beside the loudest lately and by how bright it is.
 */
internal class MouthTrack {
    private var top = 0.15
    private var held = ByteArray(0)

    private fun level(pcm: ByteArray, from: Int, size: Int): Char {
        var sum = 0.0
        var slope = 0.0
        var was = 0.0
        val n = size / 2
        for (i in 0 until n) {
            val at = from + i * 2
            val v = ((pcm[at + 1].toInt() shl 8) or (pcm[at].toInt() and 255)) / 32768.0
            sum += v * v
            if (i > 0) slope += (v - was) * (v - was)
            was = v
        }
        val loud = sqrt(sum / max(1, n))
        if (loud > 0.02) top = max(loud, top * 0.995)
        val share = loud / (top * 0.86)
        return if (share < 0.09) '0' else if (sqrt(slope / sum) > 0.66) '2' else if (share < 0.32) '1' else if (share < 0.8) '3' else '4'
    }

    /** The levels that PCM completes. */
    fun push(pcm: ByteArray): String {
        val all = held + pcm
        val whole = all.size / FRAME
        held = all.copyOfRange(whole * FRAME, all.size)
        return String(CharArray(whole) { level(all, it * FRAME, FRAME) })
    }

    /** The level of what is left over, if anything is. */
    fun end(): String = (if (held.size > 1) level(held, 0, held.size).toString() else "").also { held = ByteArray(0) }

    private companion object { const val FRAME = 4000 }
}
