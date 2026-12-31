package net.suderman.june

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject

internal object WidgetQuota {
    data class Window(val left: Int?, val reset: Long?)
    data class Row(val name: String, val week: Window, val five: Window, val stale: Boolean)

    private fun JSONObject.percent(key: String) = (opt(key) as? Number)?.let {
        Math.round(it.toDouble()).coerceIn(0, 100).toInt()
    }

    // Match board.mjs crewView: omit a repeated provider set (e.g. pi), never a single shared login.
    fun rows(agents: JSONObject): List<Row> = buildList {
        val generated = agents.optLong("generatedAt")
        val seen = mutableSetOf<List<String>>()
        for (group in agents.optJSONArray("accounts").objects()) {
            val accounts = group.optJSONArray("accounts").objects()
            val spends = accounts.map { it.optString("spends") }.sorted()
            if (spends.all { it.isNotEmpty() } && !seen.add(spends)) continue
            val harness = group.optString("harness")
            for (a in accounts) {
                val label = a.optString("label").ifBlank { a.optString("account") }
                val name = if (label == a.optString("account") && label.startsWith(harness, ignoreCase = true)) label else "$harness · $label"
                // A five-hour reading may stand in for an unread week in the daemon's ranking.
                val weekly = a.percent("weekly").takeUnless { a.optBoolean("weeklyUnread") }
                // hours is relative to the board, never to the time the widget reopens. When the
                // provider omitted its reset, resetUnknown marks a nominal duration used for ranking.
                val hours = (a.opt("hours") as? Number)?.toDouble()
                val weekReset = if (weekly != null && generated > 0 && hours != null && hours >= 0 && !a.optBoolean("resetUnknown"))
                    generated + (hours * 3_600_000).toLong() else null
                val fiveReset = (a.opt("fiveResetAt") as? Number)?.toDouble()?.times(1000)?.toLong()?.takeIf { it > 0 }
                add(Row(name, Window(weekly, weekReset), Window(a.percent("five"), fiveReset), a.optBoolean("stale")))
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
            minutes < 1440 -> "${minutes / 60}h ${minutes % 60}m"
            else -> "${minutes / 1440}d ${minutes / 60 % 24}h"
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
        views.setTextViewText(R.id.agenda_view_name, "Quota left ▾")
        views.setTextViewText(R.id.agenda_summary, when {
            rows.isEmpty() -> "No account data"
            stale -> "Stale · refresh"
            rows.size == 1 -> "1 account"
            else -> "${rows.size} accounts"
        })
        views.setColorStateList(R.id.agenda_summary, "setTextColor", if (stale) R.color.agenda_key_tone_todo else R.color.agenda_muted)
        views.setViewVisibility(R.id.agenda_list, View.VISIBLE)
        views.setViewVisibility(R.id.agenda_empty, View.GONE)
        val heading = RemoteViews(context.packageName, R.layout.agenda_quota)
        heading.setTextViewText(R.id.quota_account, if (rows.isEmpty()) "Tap refresh to load accounts" else "Account")
        for (column in listOf(R.id.quota_week_column, R.id.quota_five_column)) {
            heading.setViewVisibility(column, if (rows.isEmpty()) View.GONE else View.VISIBLE)
        }
        for ((id, text) in listOf(R.id.quota_week to "Weekly", R.id.quota_five to "5 hours")) {
            heading.setTextViewText(id, text)
            heading.setContentDescription(id, text)
            heading.setTextViewTextSize(id, android.util.TypedValue.COMPLEX_UNIT_SP, 13f)
            heading.setColorStateList(id, "setTextColor", R.color.agenda_ink)
        }
        heading.setViewVisibility(R.id.quota_week_reset, View.GONE)
        heading.setViewVisibility(R.id.quota_five_reset, View.GONE)
        items.addItem(0, heading)
        for ((index, row) in rows.withIndex()) {
            val v = RemoteViews(context.packageName, R.layout.agenda_quota)
            v.setTextViewText(R.id.quota_account, row.name + if (row.stale) " · stale" else "")
            v.setViewVisibility(R.id.quota_week_column, View.VISIBLE)
            v.setViewVisibility(R.id.quota_five_column, View.VISIBLE)
            fun window(id: Int, timer: Int, title: String, value: Window) {
                val left = value.left
                val reset = value.reset
                val elapsed = reset != null && reset <= now
                val tone = when {
                    stale || row.stale || elapsed || left == null -> R.color.agenda_key_tone_empty
                    left < 20 -> R.color.agenda_key_tone_todo
                    left < 50 -> R.color.agenda_key_tone_hold
                    else -> R.color.agenda_key_tone_work
                }
                val level = left?.let { "$it%" } ?: "—"
                val time = countdown(reset, now)
                v.setTextViewText(id, level)
                v.setTextViewTextSize(id, android.util.TypedValue.COMPLEX_UNIT_SP, 16f)
                v.setColorStateList(id, "setTextColor", tone)
                v.setContentDescription(id, if (left == null) "$title quota unavailable" else "$title quota remaining $level")
                v.setViewVisibility(timer, View.VISIBLE)
                v.setTextViewText(timer, if (reset == null || elapsed) time else "in $time")
                v.setContentDescription(timer, when {
                    reset == null -> "$title reset unknown"
                    elapsed -> "$title reset elapsed"
                    else -> "$title resets in $time"
                })
            }
            window(R.id.quota_week, R.id.quota_week_reset, "Weekly", row.week)
            window(R.id.quota_five, R.id.quota_five_reset, "Five-hour", row.five)
            items.addItem(index + 1L, v)
        }
        views.setRemoteAdapter(R.id.agenda_list, items.build())
        // Launcher3 can freeze Chronometers in list rows. Refresh all the minutes together from the
        // cache, without waking a sleeping phone or fetching a board. Stop after the last reset.
        val alarms = context.getSystemService(AlarmManager::class.java)
        val reset = rows.flatMap { listOfNotNull(it.week.reset, it.five.reset) }.filter { it > now }.minOrNull()
        val next = listOfNotNull(reset?.coerceAtMost(now + 60_000), expires.takeIf { it > now }).minOrNull()
        if (next == null) alarms.cancel(alarm)
        else if (alarms.canScheduleExactAlarms()) alarms.setExact(AlarmManager.RTC, next, alarm)
        else alarms.set(AlarmManager.RTC, next, alarm)
    }
}
