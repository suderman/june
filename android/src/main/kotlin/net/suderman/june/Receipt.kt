package net.suderman.june

import android.content.Context
import android.util.Log
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs

/**
 * What June says in the headphones when he waits for her answer to a hands-free message, in her own voice: that she has it,
 * in a few words that take turns. This phone makes each once for each voice and keeps it, since loading the voice takes
 * longer than he is to wait. They are no messages of hers and are shown nowhere. Without a voice on this phone the sent
 * tone is all there is. On the main thread.
 */
internal class Receipt(private val context: Context) {
    companion object {
        /** They answer a question as well as a task, and promise nothing. Each keeps its place: its number names what is kept. */
        private val WORDS = listOf("Got it.", "On it.", "Righto.", "Okay.", "One sec.")
        private const val RATE = 24000
        /** 50 decibels below the loudest, as the words of a reply begin (Speech.kt). */
        private const val QUIET = 100
        /** Kept on either side of the words, for a soft beginning and end. */
        private const val EDGE = RATE * 40 / 1000
        /** Longer than this is none of those. */
        private const val LONGEST = RATE * 3 / 2
        /** The loudest in a sentence of hers. A word or two alone comes out at about half of that, and is kept as it comes. */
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
    private val prefs = context.getSharedPreferences("receipt", Context.MODE_PRIVATE)

    /** Another can still come. */
    var coming = false
        private set

    /** Ends the wait for his words to be recognised. */
    private var held: (() -> Unit)? = null

    /** By the recording of June's voice they are made with. */
    private fun name() = File(Pocket.files(context), "reference.wav").let { "receipt-${it.lastModified()}-${it.length()}-" }
    private fun file(name: String, number: Int) = File(context.cacheDir, "$name$number.s16")

    /** The one whose turn it is, of those that are made, by its number and its sound. */
    fun next(): Pair<Int, ByteArray>? {
        val name = name()
        val turn = prefs.getInt("turn", 0)
        return WORDS.indices.firstNotNullOfOrNull { i ->
            val number = (turn + i) % WORDS.size
            runCatching { file(name, number).readBytes() }.getOrNull()?.takeIf { it.isNotEmpty() }?.let { number to it }
        }
    }

    /** He heard NUMBER: another is next, also once June has been closed. */
    fun said(number: Int) = prefs.edit().putInt("turn", (number + 1) % WORDS.size).apply()

    /** Make those that are not there. */
    fun prepare() { if (!coming && pocket.installed) make(0) }

    private fun make(from: Int) {
        // As with her replies (Speech.kt): what he said is being recognised in the voice's own process.
        if (Dictation.listening) { coming = true; held = later.after(200) { make(from) }; return }
        val name = name()
        val number = (from until WORDS.size).find { !file(name, it).exists() }
        coming = number != null
        if (number == null) return
        val all = ByteArrayOutputStream()
        pocket.speak(WORDS[number], null, { piece ->
            if (piece != null) all.write(piece)
            else {
                val made = words(all.toByteArray())
                made?.let { keep(it, name, number) }
                Log.i(TAG, "hands-free: receipt $number ${made?.let { "of ${it.size / 48} ms made" } ?: "came out wrong"}")
                make(number + 1)
                if (!coming) pocket.rest()
            }
        }, { coming = false; Log.w(TAG, "hands-free: no receipt: the voice failed") })
    }

    private fun keep(words: ByteArray, name: String, number: Int) {
        runCatching {
            context.cacheDir.listFiles { file -> file.name.startsWith("receipt-") && !file.name.startsWith(name) }?.forEach { it.delete() }
            val part = File(context.cacheDir, "receipt-part")
            part.writeBytes(words)
            part.renameTo(file(name, number))
        }
    }

    /** Her voice is wanted for something else, which would leave this waiting for good. */
    fun leave() {
        if (!coming) return
        coming = false
        held?.invoke()
        pocket.cancel()
        pocket.rest()
    }
}
