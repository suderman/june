package net.suderman.june

import org.junit.Assert.*
import org.junit.Test

class LeaveTest {
    private fun bytes(s: String) = s.toByteArray()

    @Test fun `q in June's terminal Emacs is found in a frame, whole or split across two`() {
        val mark = TerminalStream.LEAVE
        assertEquals("\u001b]6973;leave\u0007", String(mark))
        assertTrue(TerminalStream.leaveIn(ByteArray(0), bytes("x") + mark + bytes("y")).first)
        val (first, tail) = TerminalStream.leaveIn(ByteArray(0), bytes("text") + mark.copyOfRange(0, 6))
        assertFalse(first)
        assertTrue(TerminalStream.leaveIn(tail, mark.copyOfRange(6, mark.size) + bytes("more")).first)
    }

    @Test fun `other escapes and a near miss are not it, and the tail stays short`() {
        val (found, tail) = TerminalStream.leaveIn(ByteArray(0), bytes("\u001b]6973;leaf\u0007\u001b]0;title\u0007") + ByteArray(500) { 'a'.code.toByte() })
        assertFalse(found)
        assertEquals(TerminalStream.LEAVE.size - 1, tail.size)
        assertFalse(TerminalStream.leaveIn(ByteArray(0), ByteArray(0)).first)
    }

    @Test fun `osc scanner parses leave and preview across split frames`() {
        val scanner = TerminalStream.OscScanner()
        assertEquals(listOf(TerminalStream.OscEvent.Leave), scanner.feed(bytes("ok\u001b]6973;leave\u0007")))
        val seq = "\u001b]6973;preview;%2Ftmp%2Fmy%20shot.png\u0007"
        assertTrue(scanner.feed(bytes(seq.substring(0, 14))).isEmpty())
        assertEquals(
            listOf(TerminalStream.OscEvent.Preview("/tmp/my shot.png", "")),
            scanner.feed(bytes(seq.substring(14))),
        )
        assertEquals(
            listOf(TerminalStream.OscEvent.Preview("/home/jon/Pictures/a.jpg", "kit")),
            scanner.feed(bytes("\u001b]6973;preview;@kit:%2Fhome%2Fjon%2FPictures%2Fa.jpg\u001b\\")),
        )
        assertEquals(
            listOf(TerminalStream.OscEvent.Evidence(42, "/home/jon/.local/share/recall/telegram/data/normalized/2026/2026-12-18.jsonl")),
            scanner.feed(bytes("\u001b]6973;evidence;42;%2Fhome%2Fjon%2F.local%2Fshare%2Frecall%2Ftelegram%2Fdata%2Fnormalized%2F2026%2F2026-12-18.jsonl\u0007")),
        )
    }
}
