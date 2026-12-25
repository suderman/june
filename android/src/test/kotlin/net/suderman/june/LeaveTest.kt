package net.suderman.june

import org.junit.Assert.*
import org.junit.Test

class LeaveTest {
    private fun bytes(s: String) = s.toByteArray()

    @Test fun `a near miss of leave and other escapes are not it`() {
        val scanner = TerminalStream.OscScanner()
        assertTrue(scanner.feed(bytes("\u001b]6973;leaf\u0007\u001b]0;title\u0007" + "a".repeat(500))).isEmpty())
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
