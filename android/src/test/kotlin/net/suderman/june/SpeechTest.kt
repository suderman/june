package net.suderman.june

import android.media.AudioDeviceInfo
import org.junit.Assert.*
import org.junit.Test

class SpeechTest {
    @Test fun heldGestureCannotChangeActionOrOutput() {
        val stop = SpeechGesture("42", true, 1)
        assertTrue(stop.current("42", 1))
        assertFalse(stop.current("", 1))
        assertFalse(stop.current("43", 1))
        assertFalse(stop.current("42", 2))
        val play = SpeechGesture("42", false, 1)
        assertTrue(play.current("", 1))
        assertFalse(play.current("42", 1))
        assertFalse(play.current("", 2))
    }

    @Test fun onlyExplicitEverythingEnablesUnfilteredAutomatic() {
        for (old in listOf(null, false, "manual", "true", "unknown", 1))
            assertEquals(SpeechMode.Manual, SpeechMode.saved(old))
        assertEquals(SpeechMode.Filtered, SpeechMode.saved(true))
        for (choice in SpeechMode.entries) assertEquals(choice, SpeechMode.saved(choice.wire))
        assertEquals("all", SpeechMode.Everything.wire)
    }

    @Test fun playSelectsJustOneIdAndRestoreNeverSelectsHistory() {
        val fixture = org.json.JSONObject().put("id", "42").put("text", "The door code is 0429.")
        for ((choice, wire) in listOf(SpeechMode.Manual to "manual", SpeechMode.Filtered to "auto", SpeechMode.Everything to "all")) {
            val play = choice.request(fixture.getString("id"))
            assertEquals(wire, play.getString("mode"))
            assertEquals("42", play.getString("item"))
            assertFalse(play.has("text"))
            assertFalse(choice.request().has("item"))
            assertFalse(choice.request("42", restore = true).has("item"))
        }
    }

    @Test fun pairedOutputsStaySeparateAndRedactedAddressesStayManual() {
        val type = AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
        val first = outputKey(type, "AA:11:22:33:44:55")!!
        assertEquals(first, outputKey(type, "aa:11:22:33:44:55"))
        assertNotEquals(first, outputKey(type, "AA:11:22:33:44:56"))
        assertNotEquals(first, outputKey(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER, ""))
        assertFalse(first.contains(":"))
        for (address in listOf("", "Headphones", "00:00:00:00:00:00", "02:00:00:00:00:00"))
            assertNull(outputKey(type, address))
        assertNull(outputKey(AudioDeviceInfo.TYPE_USB_HEADSET, "card=2;device=0"))
    }
}
