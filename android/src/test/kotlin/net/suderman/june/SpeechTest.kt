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

    @Test fun anArrivedReplyIsAskedForByNumberWhileItIsNews() {
        val asked = SpeechMode.Filtered.request("42", local = true, arrived = true)
        assertEquals("auto 42 true", "${asked.getString("mode")} ${asked.getString("item")} ${asked.getBoolean("arrived")}")
        assertFalse(SpeechMode.Filtered.request("42").has("arrived"))
        assertEquals("42", Arrival.of("reply 42 1000000", 1_005_000))
        assertNull("late", Arrival.of("reply 42 1000000", 1_120_000))
        for (push in listOf("agenda", "floor", "reply 42", "reply x 1000000", "reply 42 1000000 more")) assertNull(push, Arrival.of(push, 1_005_000))
    }

    @Test fun aClosedJuneNeverInterruptsACallOrQuiet() {
        val normal = android.media.AudioManager.RINGER_MODE_NORMAL
        val silent = android.media.AudioManager.RINGER_MODE_SILENT
        val vibrate = android.media.AudioManager.RINGER_MODE_VIBRATE
        val idle = android.media.AudioManager.MODE_NORMAL
        val call = android.media.AudioManager.MODE_IN_COMMUNICATION
        assertTrue(Speech.mayInterrupt(speaker = true, normal, idle, undisturbed = true))
        for (ringer in listOf(silent, vibrate)) {
            assertFalse(Speech.mayInterrupt(speaker = true, ringer, idle, undisturbed = true))
            assertTrue("headphones", Speech.mayInterrupt(speaker = false, ringer, idle, undisturbed = true))
        }
        for (speaker in listOf(true, false)) {
            assertFalse(Speech.mayInterrupt(speaker, normal, call, undisturbed = true))
            assertFalse(Speech.mayInterrupt(speaker, normal, idle, undisturbed = false))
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
