package net.suderman.june

import android.view.KeyEvent

/** One physical press in the foreground conversation. Android repeats a held volume key. Wait for that
 * confirmation before opening the microphone, so a delayed or missing key-up alone cannot start it. */
internal class VolumeTalk(
    private val message: Dictating,
    private val allowed: () -> Boolean,
    private val ready: () -> Boolean,
    private val show: () -> Unit,
) {
    private var device: Int? = null
    private var downTime = 0L
    private var repeated = false
    private var mine: Recording? = null

    val pressed get() = device != null
    private fun available() = allowed() && message.stage == Dictating.Stage.Idle && ready()

    private var replaying = false

    fun dispatch(event: KeyEvent, replay: (KeyEvent) -> Unit): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_VOLUME_DOWN) interrupt()
        if (replaying || event.keyCode != KeyEvent.KEYCODE_VOLUME_UP || event.device?.isExternal == true) return false
        return when (event.action) {
            KeyEvent.ACTION_DOWN -> down(event.deviceId, event.downTime, event.repeatCount)
            KeyEvent.ACTION_UP -> up(event.deviceId, event.downTime, event.isCanceled) {
                // PhoneWindow handles volume after Activity dispatch returns false. Re-enter through DecorView.
                replaying = true
                try {
                    replay(KeyEvent.changeAction(event, KeyEvent.ACTION_DOWN))
                    replay(event)
                } finally {
                    replaying = false
                }
            }
            else -> false
        }
    }

    fun down(id: Int, time: Long, repeat: Int): Boolean {
        if (repeat == 0) {
            if (pressed && device == id && downTime == time) return true
            interrupt()
            if (!available()) return false
            device = id
            downTime = time
            repeated = false
        } else {
            if (device != id || time != downTime) return false
            if (!repeated) {
                repeated = true
                if (repeat == 1 && available()) {
                    show()
                    val recording = Recording()
                    mine = recording
                    message.start(recording)
                }
            }
        }
        return true
    }

    fun up(id: Int, time: Long, cancelled: Boolean, tap: () -> Unit): Boolean {
        if (device != id || time != downTime) return false
        val recording = mine
        device = null
        mine = null
        if (!cancelled && allowed()) {
            if (!repeated) tap()
            if (recording != null && recording === message.recording && recording.endedAt == null &&
                message.stage == Dictating.Stage.Recording) {
                message.finish()
                return true
            }
        }
        // Opening, interrupted, or replaced via touch. Never retry a kept recording on release.
        if (recording != null && recording === message.recording && message.open) message.cancel()
        return true
    }

    fun interrupt() {
        device?.let { up(it, downTime, true) {} }
    }
}
