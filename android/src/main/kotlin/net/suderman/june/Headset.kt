package net.suderman.june

import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.AudioRecord
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Bluetooth headphones with a microphone, as the phone's sound sees them. They play music one way and carry a call
 * another, and the microphone comes only with the call. Hands-free speech uses them and nothing else: never the phone's
 * own speaker or microphone, which may be in a pocket or among people. And only the ones HELD, by their address: a car or
 * another speaker may be connected too.
 */
internal class Headset(private val manager: AudioManager, private val held: () -> String?) {
    companion object {
        private val PLAYS = setOf(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLE_HEADSET)
        private val CALLS = setOf(AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLE_HEADSET)

        /** One that June could be heard on alone, among what is connected. */
        fun plays(device: AudioDeviceInfo) = device.isSink && device.type in PLAYS
    }

    /** Where June is heard now, if that is headphones. */
    fun output(): AudioDeviceInfo? = runCatching { manager.getAudioDevicesForAttributes(Route.SOUND).singleOrNull() }.getOrNull()?.takeIf { it.type in PLAYS && it.address == held() }

    /** They carry a call, or are about to stop, and so cannot be heard as music. */
    val calling get() = manager.communicationDevice?.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO

    /** Ask them for their microphone. */
    fun take() = manager.availableCommunicationDevices.firstOrNull(::mine)?.let(manager::setCommunicationDevice) == true

    fun mine(device: AudioDeviceInfo?) = device != null && device.type in CALLS && device.address == held()

    /** They carry the call: a moment after [take], or not within MILLIS. Not on the main thread. */
    fun ready(millis: Long): Boolean {
        val changed = CountDownLatch(1)
        val listener = AudioManager.OnCommunicationDeviceChangedListener { if (mine(it)) changed.countDown() }
        manager.addOnCommunicationDeviceChangedListener({ it.run() }, listener)
        try {
            return mine(manager.communicationDevice) || changed.await(millis, TimeUnit.MILLISECONDS)
        } finally {
            manager.removeOnCommunicationDeviceChangedListener(listener)
        }
    }

    /** RECORDER hears through them, not through the phone. */
    fun speaks(recorder: AudioRecord) = mine(recorder.routedDevice)

    /** Back to music. */
    fun give() = manager.clearCommunicationDevice()
}
