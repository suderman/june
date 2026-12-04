package net.suderman.june

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class StripTest {
    private fun beat(text: String, streaming: Boolean) = JSONObject().put("kind", "june").put("text", text).put("streaming", streaming)

    @Test fun `only a streaming balloon with no words yet waits with dots`() {
        assertTrue(awaitingWords(beat("", true)))
        assertTrue(awaitingWords(beat(" \n", true)))
        assertFalse(awaitingWords(beat("Hi", true)))
        assertFalse(awaitingWords(beat("", false)))
        assertFalse(awaitingWords(JSONObject().put("kind", "june").put("text", "")))
        assertFalse(awaitingWords(beat("", true).put("artifact", JSONObject().put("text", ""))))
    }

    @Test fun `each dot pulses once a cycle and rests between`() {
        assertEquals(0f, pulse(0f), 1e-6f)
        assertEquals(1f, pulse(0.25f), 1e-6f)
        assertEquals(0f, pulse(0.5f), 1e-6f)
        assertEquals(0f, pulse(0.75f), 1e-6f)
        assertEquals(pulse(0.25f), pulse(-0.75f), 1e-6f)
        assertEquals(pulse(0.1f), pulse(1.1f), 1e-5f)
    }

    @Test fun `note markers show three-letter client codes and hide the phone's own`() {
        val marker = { source: String -> noteMarkerText(JSONObject().put("source", source)) }
        assertEquals("›", marker("app"))
        assertEquals("›", marker("apk"))
        assertEquals("gui ›", marker("gui"))
        assertEquals("tui ›", marker("tui"))
        assertEquals("tui ›", marker("kitty"))
        assertEquals("cli ›", marker("cli"))
        assertEquals("tgm ›", marker("tgm"))
        assertEquals("tgm ›", marker("telegram"))
        assertEquals("web ›", marker("web"))
        assertEquals("›", marker(""))
    }
}
