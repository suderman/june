package net.suderman.june

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.Future

/**
 * The last agenda the daemon sent (src/board.ts Agenda), kept on the phone for the home-screen widget and the
 * reminders, which run while June is closed or offline. They draw a projection of the paired read cache: overdue,
 * days and their entries, and open tasks for the widget's lists. Saving redraws the widget and sets reminders.
 */
internal object AgendaStore {
    data class Stored(val agenda: JSONObject, val fetchedAt: Long, val revision: String)

    private val writer = Executors.newSingleThreadExecutor()
    fun save(context: Context, ticket: ReadCache.Stamp, agenda: JSONObject, revision: String): Future<Boolean> {
        val app = context.applicationContext
        val old = ReadCache.snapshot(app, ticket).optJSONObject("agenda")?.optString("revision")
        val kept = ReadCache.keep(app, ticket, "agenda", agenda, revision)
        return writer.submit<Boolean> {
            if (!kept || !ReadCache.valid(ticket) || !ReadCache.flush(app)) return@submit false
            update(app, toTop = old != revision)
            ReadCache.snapshot(app, ticket).has("agenda")
        }
    }

    fun changed(context: Context, toTop: Boolean) {
        val app = context.applicationContext
        writer.execute { update(app, toTop) }
    }

    private fun update(context: Context, toTop: Boolean) {
        AgendaWidget.updateAll(context, toTop = toTop)
        if (toTop) Reminders.schedule(context)
    }

    fun load(context: Context): Stored? {
        val ticket = ReadCache.stamp(context) ?: return null
        val part = ReadCache.snapshot(context, ticket).optJSONObject("agenda") ?: return null
        return Stored(trim(part.getJSONObject("value")), part.optLong("fetchedAt"), part.optString("revision"))
    }

    /** An Org CLOSED stamp's day and time ("[2026-12-11 Fri 08:00]"), or null. */
    private fun closedAt(stamp: String): java.time.LocalDateTime? {
        val m = Regex("(\\d{4}-\\d{2}-\\d{2})(?: \\S+)?(?: (\\d{1,2}):(\\d{2}))?").find(stamp) ?: return null
        val day = runCatching { java.time.LocalDate.parse(m.groupValues[1]) }.getOrNull() ?: return null
        return day.atTime(m.groupValues[2].toIntOrNull() ?: 0, m.groupValues[3].toIntOrNull() ?: 0)
    }

    /** The widget's and reminders' part of the agenda. */
    private fun trim(agenda: JSONObject): JSONObject {
        val tasks = agenda.optJSONObject("tasks") ?: JSONObject()
        val named = JSONObject()
        fun keep(entries: JSONArray?) {
            for (i in 0 until (entries?.length() ?: 0)) {
                val key = entries!!.optJSONObject(i)?.optString("task") ?: continue
                val t = tasks.optJSONObject(key) ?: continue
                if (named.has(key)) continue
                named.put(key, JSONObject().put("title", t.optString("title")).put("state", t.optString("state"))
                    .put("project", t.optString("project")).put("protected", t.optBoolean("protected")))
            }
        }
        keep(agenda.optJSONArray("overdue"))
        val days = agenda.optJSONArray("days") ?: JSONArray()
        for (i in 0 until days.length()) keep(days.optJSONObject(i)?.optJSONArray("entries"))
        // Open tasks and headings without a state, for the widget's lists, ordered as the tasks tab orders them (board.mjs stateRows).
        val changed = HashMap<String, Long>()
        agenda.optJSONArray("projects")?.let { for (i in 0 until it.length()) it.optJSONObject(i)?.let { p -> changed[p.optString("file")] = p.optLong("changed") } }
        val (empty, open) = tasks.keys().asSequence().mapNotNull { k -> tasks.optJSONObject(k)?.takeIf { it.optString("state") in listOf("", "TODO", "PROG", "EVAL", "HOLD", "AUTO") } }
            .sortedWith(compareByDescending<JSONObject> { changed[it.optString("file")] ?: 0L }.thenBy { it.optString("file") }.thenBy { it.optInt("line") })
            .map { t ->
                JSONObject().put("key", t.optString("key")).put("title", t.optString("title")).put("state", t.optString("state"))
                    .put("project", t.optString("project")).put("protected", t.optBoolean("protected"))
                    .put("scheduled", t.optString("scheduled")).put("deadline", t.optString("deadline"))
            }.partition { it.optString("state").isEmpty() }
        // What was done this week, the last first, as the desk's DONE list has it (board.mjs DESK_LISTS).
        val weekAgo = java.time.LocalDate.now().minusDays(7)
        val done = tasks.keys().asSequence().mapNotNull { k -> tasks.optJSONObject(k)?.takeIf { it.optString("state") == "DONE" } }
            .mapNotNull { t -> closedAt(t.optString("closed"))?.takeIf { !it.toLocalDate().isBefore(weekAgo) }?.let { it to t } }
            .sortedByDescending { it.first }
            .map { (_, t) ->
                JSONObject().put("key", t.optString("key")).put("title", t.optString("title")).put("state", "DONE")
                    .put("project", t.optString("project")).put("protected", t.optBoolean("protected")).put("closed", t.optString("closed"))
            }.toList()
        for (t in empty + open + done) if (!named.has(t.optString("key"))) named.put(t.optString("key"), JSONObject().put("title", t.optString("title")).put("state", t.optString("state")).put("project", t.optString("project")).put("protected", t.optBoolean("protected")))
        return JSONObject().put("today", agenda.optString("today")).put("generatedAt", agenda.optLong("generatedAt"))
            .put("empty", JSONArray(empty)).put("open", JSONArray(open)).put("done", JSONArray(done))
            .put("overdue", agenda.optJSONArray("overdue") ?: JSONArray()).put("days", days).put("tasks", named)
            .put("reminders", agenda.optJSONObject("reminders") ?: JSONObject().put("dateOnly", "09:00"))
    }
}
