package net.suderman.june

import android.view.KeyEvent
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.Timeout
import java.io.ByteArrayInputStream
import java.io.DataInputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.io.PipedInputStream
import java.io.PipedOutputStream
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/** The earbuds' channels, played by pipes. What the buds say and expect was seen on Pixel Buds Pro 2. */
class BudsTest {
    /** A full pipe waits for ever. */
    @get:Rule val limit: Timeout = Timeout.seconds(30)

    private class Pipe : Channel {
        val fromBuds = PipedOutputStream()
        private val written = LinkedBlockingQueue<Int>()
        /** What was written to the buds, whichever thread wrote it: a piped stream fails once the last one to write has ended. */
        val toBuds = object : InputStream() { override fun read() = written.poll(5, TimeUnit.SECONDS) ?: -1 }
        override val input = PipedInputStream(fromBuds, 65536)
        override val output = object : OutputStream() { override fun write(b: Int) { written += b and 0xff } }
        @Volatile var closed = false
        override fun close() { closed = true; fromBuds.close(); input.close(); output.close() }
    }

    private val time = FakeTime()
    private val posted = LinkedBlockingQueue<() -> Unit>()
    private val holds = LinkedBlockingQueue<Int>()
    private val keys = LinkedBlockingQueue<Int>()
    private val opened = ArrayList<List<Pipe>>()
    private val asked = LinkedBlockingQueue<String>()
    @Volatile private var fails = false
    private val states = ArrayList<Buds.State>()
    private val buds = Buds({ address -> asked += address; if (fails) throw IOException("no") else listOf(Pipe(), Pipe()).also { synchronized(opened) { opened += it } } },
        time, { posted += it }, { time.now }, { listOf(Assistant.message(0x0411) to 0L) }, { holds += 1 }, { keys += it }, { states += it })

    /** What reached the main thread, waiting for the first of it. */
    private fun settle() { posted.poll(5, TimeUnit.SECONDS)?.invoke() ?: fail("nothing happened"); while (true) (posted.poll(50, TimeUnit.MILLISECONDS) ?: break)() }
    private fun hex(all: ByteArray) = all.joinToString("") { "%02x".format(it) }
    private val control get() = opened.last()[0]

    @After fun close() = buds.off()

    @Test fun messagesAreWrittenAsTheBudsExpect() {
        assertEquals("08110000", hex(Assistant.message(0x0811)))
        assertEquals("08110000" + "0806000408001001", hex(Assistant.ANSWER))
        val opening = Assistant.opening(300, "America/Edmonton")
        assertEquals(listOf("050c0000", "04020000", "04040000", "04110000", "04130000", "04150000", "0e040000",
            "0301001808a20310ac021a10416d65726963612f45646d6f6e746f6e", "09030000", "0107000e08807d103018b009200228023002", "020500020800", "020500020801",
            "020b0008080112043530306f", "090200023800", "01080000", "04110000"), opening.map { hex(it.first) })
        assertEquals(listOf(0L, 0, 0, 0, 0, 0, 30, 0, 250, 60, 100, 100, 60, 0, 0, 0), opening.map { it.second })
    }

    @Test fun onlyAHoldIsAHold() {
        fun read(hex: String) = Assistant.read(DataInputStream(ByteArrayInputStream(Assistant.bytes(hex))))
        assertTrue(read("010900030a0101").held)
        assertFalse("a touch comes before every tap", read("010900030a0103").held)
        assertFalse(read("010700030a0101").held)
        assertEquals(300, read("0402012c" + "00".repeat(300)).body.size)
    }

    @Test fun aHoldIsToldAndAnswered() {
        buds.on("A"); settle()
        assertEquals(Buds.State.Ready, buds.state)
        control.fromBuds.run { write(Assistant.bytes("04020001" + "05" + "010900030a0103")); flush() }
        assertNull(holds.poll(200, TimeUnit.MILLISECONDS))
        control.fromBuds.run { write(Assistant.bytes("010900030a0101")); flush() }
        assertNotNull(holds.poll(5, TimeUnit.SECONDS))
        val said = DataInputStream(control.toBuds)
        val kinds = (1..3).map { Assistant.read(said).kind }
        assertEquals("opening, then the answer", setOf(0x0411, 0x0811, 0x0806), kinds.toSet())
        // The microphone stream it starts holds nothing up.
        opened.last()[1].fromBuds.run { repeat(100) { write(ByteArray(4096)) }; flush() }
        control.fromBuds.run { write(Assistant.bytes("010900030a0101")); flush() }
        assertNotNull(holds.poll(5, TimeUnit.SECONDS))
    }

    /** As the buds told taps, a swipe and a hold on gem, 2026-12-28. */
    @Test fun tapsArePassedOnAndAHoldIsNot() {
        fun say(vararg gestures: String) = control.fromBuds.run { gestures.forEach { write(Assistant.message(0x0109, Assistant.bytes(it))) }; flush() }
        buds.on("A"); settle()
        for (tap in listOf("0a030b0613", "0a030b0612", "0a030b0613")) {
            say("0a0103", "0a0105"); assertNull("not told yet", keys.poll(100, TimeUnit.MILLISECONDS))
            say(tap); assertEquals(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, keys.poll(5, TimeUnit.SECONDS))
        }
        say("0a0103", "0a0105", "0a0103", "0a0105", "0a030b0616"); assertEquals(KeyEvent.KEYCODE_MEDIA_NEXT, keys.poll(5, TimeUnit.SECONDS))
        say("0a0103", "0a0105", "0a0103", "0a0105", "0a0103", "0a0105", "0a030b0615"); assertEquals(KeyEvent.KEYCODE_MEDIA_PREVIOUS, keys.poll(5, TimeUnit.SECONDS))
        say("0a0103", "0a0105"); assertNull("a swipe", keys.poll(200, TimeUnit.MILLISECONDS))
        assertTrue(holds.isEmpty())
        say("0a0103", "0a0101", "0a0121")
        assertNotNull(holds.poll(5, TimeUnit.SECONDS))
        assertNull(keys.poll(200, TimeUnit.MILLISECONDS))
        assertNull("another message with that body", Assistant.Message(0x0107, Assistant.bytes("0a030b0613")).key)
    }

    @Test fun aLostConnectionIsTriedAgainLessAndLess() {
        fails = true
        buds.on("A"); settle()
        assertEquals(Buds.State.Lost, buds.state)
        assertEquals(1, asked.size)
        for ((i, wait) in Buds.WAITS.withIndex()) {
            time.pass(wait - 1)
            assertEquals(i + 1, asked.size)
            time.pass(1); settle()
            assertEquals(i + 2, asked.size)
        }
        assertEquals("then it rests", 0, time.waiting)
        // Until they connect anew.
        fails = false
        buds.on("A"); settle()
        assertEquals(Buds.State.Ready, buds.state)
    }

    @Test fun aGoodConnectionStartsTheCountAnew() {
        fails = true
        buds.on("A"); settle()
        time.pass(Buds.WAITS[0]); settle()
        fails = false
        time.pass(Buds.WAITS[1]); settle()
        assertEquals(Buds.State.Ready, buds.state)
        // Lost at once, it counts as one more failure.
        control.fromBuds.close(); settle()
        assertEquals(Buds.State.Lost, buds.state)
        time.pass(Buds.WAITS[1]); assertEquals(3, asked.size)
        time.pass(Buds.WAITS[2] - Buds.WAITS[1]); settle()
        assertEquals(4, asked.size)
        time.pass(Buds.GOOD)
        control.fromBuds.close(); settle()
        time.pass(Buds.WAITS[0]); settle()
        assertEquals(5, asked.size)
        assertEquals(Buds.State.Ready, buds.state)
    }

    @Test fun offLetsGoOfEverything() {
        buds.on("A"); settle()
        buds.on("A")
        assertEquals("already on", 1, asked.size)
        val pipes = opened.last()
        buds.off()
        assertEquals(Buds.State.Off, buds.state)
        val until = System.nanoTime() + 5_000_000_000
        while (pipes.any { !it.closed } && System.nanoTime() < until) Thread.sleep(10)
        assertTrue(pipes.all { it.closed })
        while (true) (posted.poll(200, TimeUnit.MILLISECONDS) ?: break)()
        assertEquals("closing it is no loss", Buds.State.Off, buds.state)
        assertEquals(0, time.waiting)
        // Off while it waits, or while it connects.
        fails = true
        buds.on("A"); settle(); buds.off()
        assertEquals(0, time.waiting)
        fails = false
        val before = opened.size
        buds.on("A"); buds.off(); settle()
        assertEquals(Buds.State.Off, buds.state)
        assertEquals(before + 1, opened.size)
        assertTrue("what opened too late is closed", opened.last().all { it.closed })
        assertNull(buds.address)
    }

    @Test fun otherHeadphonesTakeOver() {
        buds.on("A"); settle()
        val old = opened.last()
        buds.on("B"); settle()
        assertEquals(listOf("A", "B"), asked.toList())
        assertEquals("B", buds.address)
        val until = System.nanoTime() + 5_000_000_000
        while (old.any { !it.closed } && System.nanoTime() < until) Thread.sleep(10)
        assertTrue(old.all { it.closed })
        assertEquals(Buds.State.Ready, buds.state)
    }

    @Test fun `three taps ask the radio for more only while it is heard here`() {
        val heard = mapOf("on" to true, "mine" to true, "paused" to false, "held" to false)
        fun asks(key: Int, vararg but: Pair<String, Boolean>) = OnAir(org.json.JSONObject(heard + but)).asks(key)
        val three = Assistant.Message(0x0109, Assistant.bytes("0a030b0615")).key!!
        assertTrue(asks(three))
        assertFalse("one tap still holds it", asks(Assistant.Message(0x0109, Assistant.bytes("0a030b0613")).key!!))
        assertFalse("and two skip", asks(Assistant.Message(0x0109, Assistant.bytes("0a030b0616")).key!!))
        for (off in listOf("on" to false, "mine" to false, "paused" to true, "held" to true)) assertFalse("$off", asks(three, off))
        assertFalse(OnAir(org.json.JSONObject()).asks(three))
    }
}
