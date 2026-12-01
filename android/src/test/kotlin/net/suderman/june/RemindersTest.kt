package net.suderman.june

import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class RemindersTest {
    @Test
    fun agendaZoneDeterminesReminderInstant() {
        val agenda = JSONObject("""
            {
              "tasks": { "deadline": { "state": "TODO", "title": "Finish it" } },
              "days": [{
                "date": "2026-12-05",
                "entries": [{ "type": "deadline", "date": "2026-12-05", "task": "deadline" }]
              }],
              "reminders": { "dateOnly": "09:00", "zone": "Asia/Kathmandu" }
            }
        """.trimIndent())
        val localAt = LocalDateTime.parse("2026-12-05T09:00").atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()
        assertEquals(Instant.parse("2026-12-05T03:15:00Z").toEpochMilli(), Reminders.due(agenda, 0).single().at)
        agenda.getJSONObject("reminders").put("zone", "Unknown/Zone")
        assertEquals(localAt, Reminders.due(agenda, 0).single().at)
        agenda.getJSONObject("reminders").remove("zone")
        assertEquals(localAt, Reminders.due(agenda, 0).single().at)
    }

    @Test
    fun timedReminderUsesAgendaInstantInRepeatedHour() {
        val agenda = JSONObject("""
            {
              "tasks": { "overlap": { "state": "TODO", "title": "Repeated hour" } },
              "days": [{
                "date": "2027-10-31",
                "entries": [{ "type": "scheduled", "time": "02:30", "task": "overlap" }]
              }],
              "reminders": { "dateOnly": "09:00", "zone": "Europe/Berlin" }
            }
        """.trimIndent())
        val instant = Instant.parse("2027-10-31T01:30:00Z").toEpochMilli()
        val entry = agenda.getJSONArray("days").getJSONObject(0).getJSONArray("entries").getJSONObject(0)
        entry.put("at", instant)
        assertEquals(instant, Reminders.due(agenda, instant - 1).single().at)
        assertEquals(emptyList<Reminders.Due>(), Reminders.due(agenda, instant))
        val earlier = Instant.parse("2027-10-31T00:30:00Z").toEpochMilli()
        entry.put("at", earlier)
        assertEquals(earlier, Reminders.due(agenda, 0).single().at)
        entry.remove("at")
        assertEquals(instant, Reminders.due(agenda, 0).single().at)

        val day = agenda.getJSONArray("days").getJSONObject(0)
        day.put("date", "2027-03-14")
        agenda.getJSONObject("reminders").put("zone", "America/New_York")
        assertEquals(Instant.parse("2027-03-14T07:30:00Z").toEpochMilli(), Reminders.due(agenda, 0).single().at)
    }
}
