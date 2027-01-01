package net.suderman.june

import android.media.AudioDeviceInfo
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class AnnouncementTest {
    private val now = 300_000L
    private val question = Announcement("a".repeat(64), Bulletin.asks, now)
    private val review = Announcement("b".repeat(64), Bulletin.review, now - 100)
    private val settings = AnnounceSettings(enabled = true)

    @Test fun defaultsExpiryAndQuietHours() {
        assertEquals(Interruption.Off, AnnounceSettings().choice(question, now, 12 * 60))
        assertEquals(Interruption.Off, settings.choice(review, now, 12 * 60))
        assertEquals(Interruption.Interrupt, settings.choice(question, now, 7 * 60))
        assertEquals(Interruption.Off, settings.choice(question, now, 22 * 60))
        assertEquals(Interruption.Off, settings.choice(question, now, 6 * 60))
        assertEquals(Interruption.Off, settings.choice(question, now - 5001, 7 * 60))
        assertEquals(Interruption.Off, settings.choice(question, now + 120000, 7 * 60))
        assertEquals(Interruption.Off, settings.copy(since = now + 1).choice(question, now, 7 * 60))
        assertEquals(Interruption.Duck, settings.copy(quietUntil = 22 * 60, mode = Interruption.Duck).choice(question, now, 23 * 60))
        assertEquals(Interruption.Mix, settings.copy(overrides = mapOf(Bulletin.asks to Interruption.Mix)).choice(question, now, 12 * 60))
        assertEquals(Interruption.Off, settings.copy(overrides = mapOf(Bulletin.asks to Interruption.Off)).choice(question, now, 12 * 60))
    }

    @Test fun simultaneousUpdatesAreOrderedMergedAndWithdrawn() {
        val queue = AnnouncementQueue()
        val all = settings.copy(urgentOnly = false)
        val more = question.copy(id = "c".repeat(64))
        val events = listOf(review, question, question, more)
        queue.offer(events, emptySet(), all, now, 12 * 60)
        assertEquals(question, queue.take())
        val seen = events.map { it.id }.toSet()
        queue.offer(events, seen, all, now, 12 * 60)
        assertEquals(review, queue.take())
        assertNull(queue.take())
        queue.offer(events, seen, all, now, 12 * 60)
        assertFalse(queue.waiting())
        queue.offer(events, emptySet(), all, now, 12 * 60)
        queue.offer(emptyList(), seen, all, now, 12 * 60)
        assertFalse(queue.waiting())
    }

    @Test fun headphonesExcludeSpeakersCarsAndUnidentifiedBluetooth() {
        val only = settings.copy(headphones = true, headsetKey = "buds")
        assertFalse(only.accepts(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER, null))
        assertFalse(only.accepts(AudioDeviceInfo.TYPE_BLE_SPEAKER, "buds"))
        assertFalse(only.accepts(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, "car"))
        assertFalse(settings.accepts(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, null))
        assertTrue(only.accepts(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, "buds"))
        assertTrue(only.accepts(AudioDeviceInfo.TYPE_WIRED_HEADPHONES, null))
    }

    @Test fun noWordsFromOutside() {
        val reply = JSONObject("""{"announcements":[{"id":"${question.id}","kind":"asks","at":300000,"words":"private"},{"kind":"unknown"},{"id":"bad","kind":"asks"}]}""")
        assertEquals(listOf(question), Announcement.read(reply))
        assertEquals(emptyList<Announcement>(), Announcement.read(JSONObject()))
    }
}
