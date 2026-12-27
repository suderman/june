package net.suderman.june

import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.AudioRecord

/**
 * Bluetooth headphones with a microphone, as the phone's sound sees them. They play music one way and carry a call
 * another, and the microphone comes only with the call. Hands-free speech uses them and nothing else: never the phone's
 * own speaker or microphone, which may be in a pocket or among people.
 */
internal class Headset(private val manager: AudioManager) {
    companion object {
        private val PLAYS = setOf(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLE_HEADSET)
        private val CALLS = setOf(AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLE_HEADSET)

        /** Who asked last, so that a recording still closing does not take the microphone from the next. */
        @Volatile private var taker: Headset? = null

        /** One that June could be heard on alone, among what is connected. */
        fun plays(device: AudioDeviceInfo) = device.isSink && device.type in PLAYS
    }

    /** Where June is heard now, if that is headphones. */
    fun output(): AudioDeviceInfo? = runCatching { manager.getAudioDevicesForAttributes(Route.SOUND).singleOrNull() }.getOrNull()?.takeIf { it.type in PLAYS }

    /** They carry a call, or are about to stop, and so cannot be heard as music. */
    val calling get() = taker != null || manager.communicationDevice?.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO

    /** Ask them for their microphone. */
    fun take(): Boolean {
        taker = this
        val on = output()?.address
        val all = manager.availableCommunicationDevices.filter { it.type in CALLS }
        return (all.firstOrNull { it.address == on } ?: all.singleOrNull())?.let(manager::setCommunicationDevice) == true
    }

    /** RECORDER hears through them, not through the phone. */
    fun speaks(recorder: AudioRecord) = recorder.routedDevice?.type in CALLS

    /** Back to music. */
    fun give() {
        if (taker !== this) return
        taker = null
        manager.clearCommunicationDevice()
    }
}
