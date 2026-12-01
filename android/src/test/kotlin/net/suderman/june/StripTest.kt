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
}
