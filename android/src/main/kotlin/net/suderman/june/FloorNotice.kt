package net.suderman.june

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.net.Uri
import org.json.JSONObject

/**
 * The floor in the notification shade (Jon, 2026-12-18, after T3 Code's live updates): one quiet ongoing notification,
 * "3 at work · 1 needs you", kept current from the agents board, whether the app has it open (Link) or a push said the
 * floor moved (src/push.ts, PushReceiver). It never sounds. A permission or question newly waiting gets its own
 * notification, which does, once; it goes when nothing waits on it any more.
 */
object FloorNotice {
    private const val QUIET = "floor"
    private const val ALERT = "floor-asks"
    private const val ONGOING_ID = 0x4a554e45
    private fun prefs(context: Context) = context.getSharedPreferences("floor", Context.MODE_PRIVATE)

    /** What waits on the user that sounds: a session's permission or question, or a task's question. */
    data class Ask(val id: String, val title: String, val text: String, val task: String, val answers: List<Prepared> = emptyList(), val to: JSONObject? = null)

    /** How many work and how many need the user, and what asks, from the daemon's agents board (src/board.ts Agents). */
    fun read(agents: JSONObject): Triple<Int, Int, List<Ask>> {
        val workers = agents.optJSONArray("workers").objects()
        val tasks = agents.optJSONObject("tasks")
        val working = workers.count { it.optString("status") == "working" }
        val needs = agents.optJSONArray("needs").objects()
        val asks = needs.mapNotNull { n ->
            val task = n.optString("task")
            val title = tasks?.optJSONObject(task)?.optString("title").orEmpty()
            when (n.optString("kind")) {
                "blocked" -> {
                    val w = n.optJSONObject("worker") ?: return@mapNotNull null
                    val host = w.optString("host")
                    val terminal = w.optString("terminal")
                    val who = workers.firstOrNull { it.optString("host") == host && it.optString("terminal") == terminal }
                    val name = who?.optString("rosterAgent")?.ifEmpty { null } ?: who?.optString("agent")?.ifEmpty { null } ?: "An agent"
                    Ask("$host/$terminal", "$name on $host is waiting on you", title.ifEmpty { "A permission or a question in its terminal" }, task)
                }
                "asks" -> {
                    // Whose session still stands by its task: what it asked, and the answers prepared for it (src/suggest.ts).
                    val who = workers.firstOrNull { it.optString("taskKey") == task && it.optString("status").let { s -> s != "working" && s != "blocked" } && it.optJSONObject("said")?.optString("text")?.isNotBlank() == true }
                    if (who == null) Ask("task:$task", "A question for you", title, task)
                    else {
                        val answers = who.optJSONArray("suggestions").strings().ifEmpty { listOfNotNull(who.optString("suggestion").ifEmpty { null }) }.map { Prepared(button(it), it) }
                        val name = who.optString("rosterAgent").ifEmpty { who.optString("agent") }.replaceFirstChar(Char::uppercase)
                        Ask("task:$task", listOf("$name asks", title).filter { it.isNotEmpty() }.joinToString(" · "), gist(who.getJSONObject("said").getString("text")), task, answers,
                            JSONObject().put("host", who.optString("host")).put("terminal", who.optString("terminal")).put("agent", who.optString("agent")))
                    }
                }
                else -> null
            }
        }
        return Triple(working, needs.size, asks)
    }

    fun update(context: Context, agents: JSONObject) {
        runCatching { show(context, read(agents)) }
    }

    private fun show(context: Context, floor: Triple<Int, Int, List<Ask>>) {
        val (working, needs, asks) = floor
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        if (manager.getNotificationChannel(QUIET) == null) manager.createNotificationChannel(NotificationChannel(QUIET, "Floor", NotificationManager.IMPORTANCE_LOW).apply {
            description = "How many agents are at work and how many things need you, kept quietly up to date"
            setShowBadge(false)
        })
        if (manager.getNotificationChannel(ALERT) == null) manager.createNotificationChannel(NotificationChannel(ALERT, "Permissions and questions", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "An agent waiting on a permission or a question, once each"
        })
        val words = summary(working, needs)
        if (words.isEmpty()) manager.cancel(ONGOING_ID)
        else manager.notify(ONGOING_ID, Notification.Builder(context, QUIET)
            .setSmallIcon(android.R.drawable.stat_notify_sync_noanim)
            .setContentTitle(words)
            .setContentIntent(Notices.open(context, Uri.parse("june://agents"), ONGOING_ID))
            .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
            .setCategory(Notification.CATEGORY_STATUS)
            .build())
        // Each permission or question sounds once; one no longer waiting is taken away.
        val alerted = prefs(context).getStringSet("alerted", emptySet()).orEmpty()
        val now = asks.map { it.id }.toSet()
        for (gone in alerted - now) manager.cancel(gone.hashCode())
        // One that comes to have answers is drawn again with them, quietly; one he has put away stays away.
        val drawn = prefs(context).getStringSet("drawn", emptySet()).orEmpty()
        val up = manager.activeNotifications.map { it.id }.toSet()
        fun face(ask: Ask) = "${ask.id} ${listOf(ask.title, ask.text, ask.answers).hashCode()}"
        for (ask in asks) if (ask.id !in alerted || ask.to != null && face(ask) !in drawn && ask.id.hashCode() in up) if (ask.to != null)
            Notices.show(context, null, ask.id.hashCode(), ALERT, ask.title, ask.text, System.currentTimeMillis(), ask.answers, ask.to, AgendaWidget.taskUri(ask.task))
        else manager.notify(ask.id.hashCode(), Notification.Builder(context, ALERT)
            .setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle(ask.title)
            .setContentText(ask.text)
            .setContentIntent(Notices.open(context, if (ask.task.isNotEmpty()) AgendaWidget.taskUri(ask.task) else Uri.parse("june://agents"), ask.id.hashCode()))
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_MESSAGE)
            .build())
        prefs(context).edit().putStringSet("alerted", now).putStringSet("drawn", asks.map(::face).toSet()).apply()
    }

    /** "3 at work · 1 needs you"; "" when the floor is quiet. */
    fun summary(working: Int, needs: Int): String = listOfNotNull(
        if (working > 0) "$working at work" else null,
        if (needs > 0) "$needs ${if (needs == 1) "needs" else "need"} you" else null,
    ).joinToString(" · ")

    /** A push said the floor moved: read the agents board in the background and show it. Blocks. */
    fun fetch(context: Context) {
        val reply = DaemonCall.request(context, JSONObject().put("op", "agents")) ?: return
        reply.optJSONObject("agents")?.let { update(context, it) }
    }
}
