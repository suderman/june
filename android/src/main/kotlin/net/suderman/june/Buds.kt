package net.suderman.june

import android.view.KeyEvent
import java.io.DataInputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.util.UUID

/** Runs something on the main thread after so many milliseconds, unless what it returns is called first. */
internal fun interface Later {
    fun after(millis: Long, run: () -> Unit): () -> Unit
}

/**
 * What Pixel Buds say to the phone's assistant and what it answers, seen on Pixel Buds Pro 2 (2026-12-27). There are two
 * Bluetooth serial channels. Control carries messages: two bytes of kind, two of length, then the body. The other
 * carries the buds' microphone after a hold, which June does not use: Android has no decoder for it.
 */
internal object Assistant {
    val CONTROL: UUID = UUID.fromString("f8d1fbe4-7966-4334-8024-ff96c9330e15")
    val VOICE: UUID = UUID.fromString("81c2e72a-0591-443e-a1ff-05f988593351")

    private const val GESTURE = 0x0109
    private val HELD = bytes("0a0101")

    /**
     * What one tap (12 while nothing plays, 13 while something does), two and three ask for. A swipe tells nothing. With
     * the channel open the buds tell only it, and no longer press the button themselves.
     */
    private val KEYS = mapOf(
        "0a030b0612" to KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
        "0a030b0613" to KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
        "0a030b0616" to KeyEvent.KEYCODE_MEDIA_NEXT,
        "0a030b0615" to KeyEvent.KEYCODE_MEDIA_PREVIOUS,
    )

    /** The hold is taken, and the buds' own microphone stream is not wanted. */
    val ANSWER = message(0x0811) + message(0x0806, bytes("08001001"))

    class Message(val kind: Int, val body: ByteArray) {
        /** A finger rested on an earbud long enough. A mere touch comes before it, and before every tap. */
        val held get() = kind == GESTURE && body.contentEquals(HELD)

        /** The media button that a tap stands for, if this is one. */
        val key get() = if (kind == GESTURE) KEYS[body.joinToString("") { "%02x".format(it) }] else null
    }

    fun bytes(hex: String) = hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()

    fun message(kind: Int, body: ByteArray = ByteArray(0)) =
        byteArrayOf((kind shr 8).toByte(), kind.toByte(), (body.size shr 8).toByte(), body.size.toByte()) + body

    private fun number(value: Long): ByteArray {
        var left = value
        val out = ArrayList<Byte>()
        while (left > 127) { out += ((left and 127) or 128).toByte(); left = left shr 7 }
        return (out + left.toByte()).toByteArray()
    }

    /** What the buds expect before they report a hold, each with the milliseconds to wait after it. UP is the time since the phone started. */
    fun opening(up: Long, zone: String): List<Pair<ByteArray, Long>> = listOf(0x050c, 0x0402, 0x0404, 0x0411, 0x0413, 0x0415).map { message(it) to 0L } + listOf(
        message(0x0e04) to 30L,
        message(0x0301, bytes("08") + number(418) + bytes("10") + number(up) + bytes("1a") + number(zone.length.toLong()) + zone.toByteArray()) to 0L,
        message(0x0903) to 250L,
        message(0x0107, bytes("08807d103018b009200228023002")) to 60L,
        message(0x0205, bytes("0800")) to 100L,
        message(0x0205, bytes("0801")) to 100L,
        message(0x020b, bytes("080112043530306f")) to 60L,
        message(0x0902, bytes("3800")) to 0L,
        message(0x0108) to 0L,
        message(0x0411) to 0L,
    )

    /** The next message, waiting for it. */
    fun read(input: DataInputStream): Message {
        val kind = input.readUnsignedShort()
        return Message(kind, ByteArray(input.readUnsignedShort()).also(input::readFully))
    }
}

/** One Bluetooth serial channel, open. */
internal interface Channel {
    val input: InputStream
    val output: OutputStream
    fun close()
}

/**
 * The assistant channels of the headphones that are on, kept open to hear a hold. Nothing here asks again and again: a
 * thread sleeps in a read until the buds speak. A lost connection is tried again a few times, less and less often, and
 * then only once the headphones connect anew. OPEN connects to an address or throws, off the main thread; POST runs on the
 * main thread, where everything else here is called. HELD, and PRESSED with the media button a tap stands for, come from
 * the reading thread, before the phone can doze off.
 */
internal class Buds(
    private val open: (String) -> List<Channel>,
    private val later: Later,
    private val post: (() -> Unit) -> Unit,
    private val clock: () -> Long,
    private val opening: () -> List<Pair<ByteArray, Long>>,
    private val held: () -> Unit,
    private val pressed: (Int) -> Unit,
    private val changed: (State) -> Unit = {},
) {
    enum class State { Off, Connecting, Ready, Lost }

    companion object {
        /** After each failure in a row. Another app may hold the channel, or the buds may be going into their case. */
        val WAITS = listOf(5_000L, 20_000L, 60_000L, 300_000L, 900_000L)
        /** Up this long, a connection counts as good, and its loss as the first. */
        const val GOOD = 60_000L
    }

    var state = State.Off
        private set(value) { field = value; changed(value) }
    var address: String? = null
        private set
    private var turn = 0
    private var tries = 0
    private var channels = emptyList<Channel>()
    private var since = 0L
    private var waiting: (() -> Unit)? = null

    /** The headphones at ADDRESS are on, and offer the channels. */
    fun on(address: String) {
        if (this.address == address && state != State.Lost) return
        off()
        this.address = address
        connect()
    }

    fun off() {
        turn++
        waiting?.invoke()
        waiting = null
        tries = 0
        address = null
        // Closing wakes the thread that reads. It may wait for the radio, so not here.
        channels.takeIf { it.isNotEmpty() }?.let { old -> run("buds closing") { old.forEach { runCatching { it.close() } } } }
        channels = emptyList()
        if (state != State.Off) state = State.Off
    }

    private fun run(name: String, what: () -> Unit) = Thread(what, name).apply { isDaemon = true }.start()

    private fun connect() {
        val to = address ?: return
        val mine = ++turn
        state = State.Connecting
        run("buds") {
            var mineOpen = emptyList<Channel>()
            try {
                mineOpen = open(to)
                post { if (turn == mine) { channels = mineOpen; since = clock(); state = State.Ready } else mineOpen.forEach { runCatching { it.close() } } }
                listen(mineOpen)
            } catch (_: IOException) {
            } catch (_: SecurityException) {
                // The permission was taken away.
            } finally {
                mineOpen.forEach { runCatching { it.close() } }
                post { if (turn == mine) lost() }
            }
        }
    }

    private fun listen(all: List<Channel>) {
        val (control, voice) = all
        val out = control.output
        fun say(message: ByteArray) = synchronized(out) { out.write(message); out.flush() }
        // Whatever still comes of a microphone stream is let through, unread and unkept, so it holds nothing up.
        run("buds voice") { runCatching { val piece = ByteArray(4096); while (voice.input.read(piece) >= 0) Unit } }
        run("buds opening") { runCatching { for ((message, wait) in opening()) { say(message); Thread.sleep(wait) } } }
        val input = DataInputStream(control.input)
        while (true) {
            val message = Assistant.read(input)
            if (message.held) { held(); say(Assistant.ANSWER) } else message.key?.let(pressed)
        }
    }

    private fun lost() {
        if (state == State.Ready && clock() - since >= GOOD) tries = 0
        channels = emptyList()
        turn++
        state = State.Lost
        val wait = WAITS.getOrNull(tries++) ?: return
        waiting = later.after(wait) { waiting = null; connect() }
    }
}
