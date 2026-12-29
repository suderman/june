package net.suderman.june

import android.content.Context
import android.util.Log
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs

/**
 * What June says in the headphones once she has a hands-free message, in her own voice. This phone makes it once for each
 * voice and keeps it, since loading the voice takes longer than he is to wait. It is no message of hers and is shown nowhere.
 * Without a voice on this phone the sent tone is all there is. On the main thread.
 */
internal class Receipt(private val context: Context) {
    companion object {
        private const val WORDS = "Got it."
        private const val RATE = 24000
        /** 50 decibels below the loudest, as the words of a reply begin (Speech.kt). */
        private const val QUIET = 100
        /** Kept on either side of the words, for a soft beginning and end. */
        private const val EDGE = RATE * 40 / 1000
        /** Longer than this is not those two words. */
        private const val LONGEST = RATE * 3 / 2
        /** The loudest in a sentence of hers. Two words alone come out at about half of that, and are kept as they come. */
        private const val LOUD = 24000

        /** The words in PCM (24 kHz mono s16), as loud as a sentence and without the silence around them, or null when there are none or too many. */
        fun words(pcm: ByteArray): ByteArray? {
            val sound = ShortArray(pcm.size / 2).also { ByteBuffer.wrap(pcm).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(it) }
            val loud = sound.indices.filter { abs(sound[it].toInt()) > QUIET }
            if (loud.isEmpty()) return null
            val from = maxOf(0, loud.first() - EDGE)
            val to = minOf(sound.size, loud.last() + 1 + EDGE)
            if (to - from > LONGEST) return null
            val more = (LOUD.toFloat() / loud.maxOf { abs(sound[it].toInt()) }).coerceIn(1f, 4f)
            return ByteBuffer.allocate((to - from) * 2).order(ByteOrder.LITTLE_ENDIAN).apply { for (i in from until to) putShort((sound[i] * more).toInt().toShort()) }.array()
        }
    }

    private val pocket = Pocket(context)
    private var made: ByteArray? = null
    /** The recording of June's voice it was made with. */
    private var voice = ""
    private var making = false

    private fun current() = File(Pocket.files(context), "reference.wav").let { "${it.lastModified()}-${it.length()}" }
    private fun file(voice: String) = File(context.cacheDir, "receipt-$voice.s16")

    /** It can still come. */
    val coming get() = making
    val pcm get() = made?.takeIf { voice == current() }

    /** Make it, unless it is there. */
    fun prepare() {
        if (making || pcm != null || !pocket.installed) return
        val now = current()
        runCatching { file(now).readBytes() }.getOrNull()?.takeIf { it.isNotEmpty() }?.let { made = it; voice = now; return }
        val all = ByteArrayOutputStream()
        making = true
        pocket.speak(WORDS, null, { piece ->
            if (piece != null) all.write(piece)
            else {
                making = false
                made = words(all.toByteArray())
                voice = now
                made?.let(::keep)
                Log.i(TAG, "hands-free: receipt ${made?.let { "of ${it.size / 48} ms made" } ?: "came out wrong"}")
                pocket.rest()
            }
        }, { making = false; Log.w(TAG, "hands-free: no receipt: the voice failed") })
    }

    /** For the next time June starts. */
    private fun keep(words: ByteArray) {
        runCatching {
            context.cacheDir.listFiles { file -> file.name.startsWith("receipt-") }?.forEach { it.delete() }
            val part = File(context.cacheDir, "receipt-part")
            part.writeBytes(words)
            part.renameTo(file(voice))
        }
    }

    /** Her voice is wanted for something else, which would leave this waiting for good. */
    fun leave() {
        if (!making) return
        making = false
        pocket.cancel()
        pocket.rest()
    }
}
