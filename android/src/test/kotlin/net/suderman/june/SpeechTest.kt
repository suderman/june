package net.suderman.june

import android.media.AudioDeviceInfo
import org.junit.Assert.*
import org.junit.Test

class SpeechTest {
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
