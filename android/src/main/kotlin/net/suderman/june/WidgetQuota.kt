package net.suderman.june

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject

internal object WidgetQuota {
    data class Row(val name: String, val week: Int?, val reset: Long?, val stale: Boolean, val cooling: Boolean)

    // Match board.mjs crewView: omit a repeated provider set (e.g. pi), never a single shared login.
    fun rows(agents: JSONObject): List<Row> = buildList {
        val seen = mutableSetOf<List<String>>()
        for (group in agents.optJSONArray("accounts").objects()) {
            val accounts = group.optJSONArray("accounts").objects()
            val spends = accounts.map { it.optString("spends") }.sorted()
            if (spends.all { it.isNotEmpty() } && !seen.add(spends)) continue
            val harness = group.optString("harness")
            for (a in accounts) {
                val label = a.optString("label").ifBlank { a.optString("account") }
                val name = if (label == a.optString("account") && label.startsWith(harness, ignoreCase = true)) label else "$harness · $label"
                val week = (a.opt("weekly") as? Number)?.takeUnless { a.optBoolean("weeklyUnread") }
                    ?.let { Math.round(it.toDouble()).coerceIn(0, 100).toInt() }
                // fiveHours can be the window length even after a reset or when its time is unknown.
                val reset = (a.opt("fiveResetAt") as? Number)?.toDouble()?.times(1000)?.toLong()?.takeIf { it > 0 }
                add(Row(name, week, reset, a.optBoolean("stale"), a.optString("reason").startsWith("5 hour at ")))
            }
        }
    }

    fun countdown(reset: Long?, now: Long): String {
        if (reset == null) return "—"
        if (reset <= now) return "Elapsed"
        val minutes = (reset - now) / 60_000
        return when {
            minutes == 0L -> "<1m"
            minutes < 60 -> "${minutes}m"
            else -> "${minutes / 60}h ${minutes % 60}m"
        }
    }

    fun render(context: Context, views: RemoteViews, alarm: PendingIntent) {
        val part = ReadCache.stamp(context)?.let { ReadCache.snapshot(context, it).optJSONObject("agents") }
        val agents = part?.optJSONObject("value")
        val rows = agents?.let(::rows).orEmpty()
        val now = System.currentTimeMillis()
        val expires = (agents?.optLong("generatedAt") ?: 0L) + 45 * 60_000L
        val stale = now >= expires
        val items = RemoteViews.RemoteCollectionItems.Builder().setViewTypeCount(2)
        views.setTextViewText(R.id.agenda_view_name, "Quota ▾")
        views.setTextViewText(R.id.agenda_summary, when {
            rows.isEmpty() -> "No account data"
            stale -> "Stale · refresh"
            else -> "Weekly remaining"
        })
        views.setColorStateList(R.id.agenda_summary, "setTextColor", if (stale) R.color.agenda_key_tone_todo else R.color.agenda_muted)
        views.setViewVisibility(R.id.agenda_list, View.VISIBLE)
        views.setViewVisibility(R.id.agenda_empty, View.GONE)
        val heading = RemoteViews(context.packageName, R.layout.agenda_quota)
        heading.setTextViewText(R.id.quota_account, if (rows.isEmpty()) "Tap refresh to load accounts" else "Account")
        heading.setViewVisibility(R.id.quota_reset, if (rows.isEmpty()) View.GONE else View.VISIBLE)
        heading.setTextViewText(R.id.quota_reset, "5h reset")
        heading.setViewVisibility(R.id.quota_week, if (rows.isEmpty()) View.GONE else View.VISIBLE)
        heading.setTextViewText(R.id.quota_week, "Week left")
        heading.setTextViewTextSize(R.id.quota_week, android.util.TypedValue.COMPLEX_UNIT_SP, 12f)
        heading.setColorStateList(R.id.quota_week, "setTextColor", R.color.agenda_ink)
        heading.setColorStateList(R.id.quota_reset, "setTextColor", R.color.agenda_key_tone_empty)
        items.addItem(0, heading)
        for ((index, row) in rows.withIndex()) {
            val v = RemoteViews(context.packageName, R.layout.agenda_quota)
            val reset = row.reset
            val ticking = reset != null && reset > now
            v.setTextViewText(R.id.quota_account, row.name + if (row.stale) " · stale" else "")
            v.setTextViewText(R.id.quota_week, row.week?.let { "$it%" } ?: "—")
            v.setTextViewTextSize(R.id.quota_week, android.util.TypedValue.COMPLEX_UNIT_SP, 17f)
            val tone = when {
                stale || row.stale || row.week == null -> R.color.agenda_key_tone_empty
                row.week < 20 -> R.color.agenda_key_tone_todo
                row.week < 50 -> R.color.agenda_key_tone_hold
                else -> R.color.agenda_key_tone_work
            }
            v.setColorStateList(R.id.quota_week, "setTextColor", tone)
            v.setViewVisibility(R.id.quota_week, View.VISIBLE)
            v.setViewVisibility(R.id.quota_reset, View.VISIBLE)
            v.setTextViewText(R.id.quota_reset, countdown(reset, now))
            v.setColorStateList(R.id.quota_reset, "setTextColor", when {
                !ticking -> R.color.agenda_key_tone_empty
                row.cooling -> R.color.agenda_key_tone_todo
                else -> R.color.agenda_ink
            })
            items.addItem(index + 1L, v)
        }
        views.setRemoteAdapter(R.id.agenda_list, items.build())
        // Launcher3 can freeze Chronometers in list rows. Refresh all the minutes together from the
        // cache, without waking a sleeping phone or fetching a board. Stop after the last reset.
        val alarms = context.getSystemService(AlarmManager::class.java)
        val reset = rows.mapNotNull { it.reset }.filter { it > now }.minOrNull()
        val next = listOfNotNull(reset?.coerceAtMost(now + 60_000), expires.takeIf { it > now }).minOrNull()
        if (next == null) alarms.cancel(alarm)
        else if (alarms.canScheduleExactAlarms()) alarms.setExact(AlarmManager.RTC, next, alarm)
        else alarms.set(AlarmManager.RTC, next, alarm)
    }
}
