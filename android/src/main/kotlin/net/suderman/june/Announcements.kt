package net.suderman.june

import android.app.NotificationManager
import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import org.json.JSONObject
import java.time.LocalTime

internal enum class Interruption { Off, Interrupt, Duck, Mix }
internal enum class Bulletin(val label: String, val words: String, val urgent: Boolean) {
    blocked("Blocked agents", "An agent is waiting for your decision.", true),
    asks("Questions", "A task needs your answer.", true),
    review("Reviews", "A task is ready for review.", false)
}

internal data class Announcement(val id: String, val kind: Bulletin, val at: Long) {
    // The daemon already rejects future events. Allow small differences between device clocks.
    fun fresh(now: Long) = at > 0 && now - at in -5000L until 120_000L

    companion object {
        /** The daemon selects eligible events. Never speak any text from a push or the board. */
        fun read(reply: JSONObject): List<Announcement> {
            val list = reply.optJSONArray("announcements") ?: return emptyList()
            return (0 until list.length()).mapNotNull { index ->
                val item = list.optJSONObject(index) ?: return@mapNotNull null
                val kind = Bulletin.entries.find { it.name == item.optString("kind") } ?: return@mapNotNull null
                val id = item.optString("id")
                if (id.matches(Regex("[a-f0-9]{64}"))) Announcement(id, kind, item.optLong("at")) else null
            }
        }
    }
}

internal data class AnnounceSettings(
    val enabled: Boolean = false,
    val mode: Interruption = Interruption.Interrupt,
    val overrides: Map<Bulletin, Interruption> = emptyMap(),
    val urgentOnly: Boolean = true,
    val volume: Int = 75,
    val headphones: Boolean = false,
    val quietFrom: Int = 22 * 60,
    val quietUntil: Int = 7 * 60,
    val since: Long = 0,
    val headsetKey: String? = null,
) {
    /** A2DP could be a car or a speaker. Only the headset the listener identified is eligible. */
    fun accepts(type: Int, key: String?) = when (type) {
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> !headphones
        AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_USB_HEADSET,
        AudioDeviceInfo.TYPE_BLE_HEADSET, AudioDeviceInfo.TYPE_HEARING_AID -> true
        AudioDeviceInfo.TYPE_BLUETOOTH_A2DP -> key != null && key == headsetKey
        else -> false
    }

    fun choice(event: Announcement, now: Long, minute: Int): Interruption {
        val quiet = if (quietFrom <= quietUntil) minute in quietFrom until quietUntil else minute >= quietFrom || minute < quietUntil
        if (!enabled || quiet || !event.fresh(now) || event.at < since || (urgentOnly && !event.kind.urgent)) return Interruption.Off
        return overrides[event.kind] ?: mode
    }

    companion object {
        fun prefs(context: Context) = context.getSharedPreferences("announcements", Context.MODE_PRIVATE)
        fun load(context: Context) = with(prefs(context)) {
            fun mode(key: String) = Interruption.entries.find { it.name == getString(key, null) }
            AnnounceSettings(getBoolean("enabled", false), mode("default") ?: Interruption.Interrupt,
                Bulletin.entries.mapNotNull { kind -> mode(kind.name)?.let { kind to it } }.toMap(),
                getBoolean("urgent", true), getInt("volume", 75).coerceIn(0, 100), getBoolean("headphones", false),
                getInt("fromMinutes", 22 * 60), getInt("untilMinutes", 7 * 60), getLong("since", 0), getString("headset", null))
        }
    }

    fun save(context: Context) {
        val edit = prefs(context).edit().putBoolean("enabled", enabled).putString("default", mode.name)
            .putBoolean("urgent", urgentOnly).putInt("volume", volume).putBoolean("headphones", headphones)
            .putInt("fromMinutes", quietFrom).putInt("untilMinutes", quietUntil).putLong("since", since).putString("headset", headsetKey)
        Bulletin.entries.forEach { edit.putString(it.name, overrides[it]?.name) }
        edit.apply()
        Speaking.stopAnnouncements()
    }
}

/** The latest floor replaces pending work. A second delivery or a restarted service cannot replay it. */
internal class AnnouncementQueue {
    private val pending = mutableListOf<Announcement>()
    fun clear() = pending.clear()
    fun offer(events: List<Announcement>, seen: Set<String>, settings: AnnounceSettings, now: Long, minute: Int) {
        pending.retainAll(events.toSet())
        val new = events.filter { it.id !in seen && settings.choice(it, now, minute) != Interruption.Off }
        val next = (pending + new).distinctBy { it.id }.sortedWith(compareByDescending<Announcement> { it.kind.urgent }.thenBy { it.at })
        pending.clear()
        pending.addAll(next.distinctBy { it.kind })
    }
    fun waiting() = pending.isNotEmpty()
    fun take() = pending.removeFirstOrNull()
}

internal fun localMinute() = LocalTime.now().toSecondOfDay() / 60

internal data class Playback(val route: Route, val mode: Interruption, val volume: Float)

/** Check again after synthesis and whenever the audio environment changes. */
internal fun playback(context: Context, event: Announcement): Playback? = runCatching {
    eligibleOutput(context, event)
}.getOrNull()

private fun eligibleOutput(context: Context, event: Announcement): Playback? {
    val settings = AnnounceSettings.load(context)
    val choice = settings.choice(event, System.currentTimeMillis(), localMinute())
    if (choice == Interruption.Off || settings.volume == 0 || !Workshop.silent || Dictation.capturing || Dictation.listening) return null
    val manager = context.getSystemService(AudioManager::class.java)
    val route = Route.now(manager) ?: return null
    val undisturbed = context.getSystemService(NotificationManager::class.java).currentInterruptionFilter == NotificationManager.INTERRUPTION_FILTER_ALL
    if (!Speech.mayInterrupt(route.speaker, manager.ringerMode, manager.mode, undisturbed) || manager.getStreamVolume(AudioManager.STREAM_MUSIC) == 0) return null
    val device = manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).singleOrNull { it.id == route.id } ?: return null
    if (!settings.accepts(device.type, route.key)) return null
    return Playback(route, choice, settings.volume / 100f)
}
