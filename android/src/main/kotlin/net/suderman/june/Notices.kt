package net.suderman.june

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** One of the answers prepared for a question (src/answers.ts): LABEL on a button, TEXT what is sent. */
data class Prepared(val label: String, val text: String)

internal fun JSONArray?.prepared(): List<Prepared> = objects().mapNotNull { o -> o.optString("text").takeIf { it.isNotBlank() }?.let { Prepared(o.optString("label").ifBlank { button(it) }, it) } }

/** WORDS cut at a word to what a watch's button shows (answers.ts labelFor). */
internal fun button(words: String, max: Int = 24): String {
    if (words.length <= max) return words
    val at = words.take(max - 1)
    val space = at.lastIndexOf(' ')
    return (if (space > max / 2) at.take(space) else at).trimEnd(' ', ',', ';', ':', '.') + "…"
}

/** The end of what a clanker SAID, where its question is, from a paragraph's start and without Markdown's marks. */
internal fun gist(said: String, max: Int = 420): String {
    val plain = said.replace(Regex("```.*?```", RegexOption.DOT_MATCHES_ALL), "").replace(Regex("\\*\\*|`|^#+\\s*", RegexOption.MULTILINE), "")
        .replace(Regex("\\[([^\\]]+)]\\([^)]*\\)"), "$1").trim()
    if (plain.length <= max) return plain
    val parts = plain.split(Regex("\n\\s*\n")).map { it.trim() }.filter { it.isNotEmpty() }
    var out = parts.last()
    for (part in parts.dropLast(1).asReversed()) if (out.length + part.length + 2 <= max) out = "$part\n\n$out" else break
    return if (out.length <= max) out else "…" + out.takeLast(max - 1).substringAfter(' ')
}

/**
 * June's own notifications (Jon, 2026-12-29: useful ones, answered from the wrist): what she or a clanker asked, with the
 * answers prepared for it as buttons and a reply in his own words. A Garmin watch shows a notification's buttons, as it
 * does a mail app's, so one press there answers and puts it away. The daemon pushes only a reply's id (src/push.ts); the
 * words are fetched here, and ntfy shows the reply itself when this phone did not ask for it in time (src/ntfy.ts).
 */
internal object Notices {
    private const val CHANNEL = "june"
    private const val TAG = "june-says"
    const val ANSWER = "net.suderman.june.ANSWER"
    const val WORDS = "words"
    private val clock = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm")

    /** "notice ID TIME" (src/push.ts): the reply's id, unless it was sent too long ago to be news. */
    fun parse(push: String, now: Long): String? = Regex("^notice (\\d{1,15}) (\\d{1,15})$").matchEntire(push.trim())?.destructured?.let { (id, sent) -> id.takeIf { now - sent.toLong() < 10 * 60_000L } }

    /** Reply ITEM arrived while no screen shows June: its words and answers, as a notification. Blocks. */
    fun arrived(context: Context, item: String) {
        // The answers may take June some seconds; she says at once that this phone has it.
        val reply = DaemonCall.request(context, JSONObject().put("op", "notice").put("item", item), 25_000) ?: return
        val text = reply.optString("text")
        if (reply.optString("type") != "notice" || text.isEmpty()) return
        val at = reply.optLong("at").takeIf { it > 0 } ?: System.currentTimeMillis()
        val quote = Flag(item, "June", clock.format(Instant.ofEpochMilli(at).atZone(ZoneId.systemDefault())), text.replace(Regex("\\s+"), " ").trim().let { if (it.length > 600) it.take(599) + "…" else it })
        show(context, TAG, item.hashCode(), channel(context), "June", text, at, reply.optJSONArray("answers").prepared(), JSONObject().put("june", quote.json()), Uri.parse("june://conversation"))
    }

    /** June's screen is open: what she said shows there. */
    fun seen(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        for (up in manager.activeNotifications) if (up.tag == TAG) manager.cancel(TAG, up.id)
    }

    private fun channel(context: Context): String {
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, "June's messages", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "What June says while her app is closed, with answers to tap"
        })
        return CHANNEL
    }

    /**
     * A question from TITLE, answered to TO: June, with what it answers, or a clanker's session. Two answers and Reply are
     * what a phone shows; the third answer comes after them for a watch, and is one of the reply's suggestions here. A
     * permission (TO has its prompt) takes only its own answers.
     */
    fun show(context: Context, tag: String?, id: Int, channel: String, title: String, text: String, at: Long, answers: List<Prepared>, to: JSONObject?, open: Uri, problem: String = "") {
        val spec = JSONObject().put("tag", tag ?: "").put("id", id).put("channel", channel).put("title", title).put("text", text).put("at", at).put("open", open.toString()).put("to", to)
            .put("answers", JSONArray().apply { answers.forEach { put(JSONObject().put("label", it.label).put("text", it.text)) } })
        val builder = Notification.Builder(context, channel)
            .setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle(title)
            .setContentText(if (problem.isEmpty()) text else problem)
            .setStyle(Notification.BigTextStyle().bigText(if (problem.isEmpty()) text else "$problem\n\n$text"))
            .setWhen(at).setShowWhen(true)
            .setContentIntent(open(context, open, id))
            .setAutoCancel(true).setOnlyAlertOnce(true)
            .setCategory(Notification.CATEGORY_MESSAGE)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
        if (to != null) {
            fun intent(words: String?, nth: Int, flags: Int) = PendingIntent.getBroadcast(context, listOf(tag, id, nth).hashCode(),
                Intent(context, NoticeReceiver::class.java).setAction(ANSWER).setData(Uri.parse("june-answer://$id/$nth")).putExtra("spec", spec.toString()).apply { if (words != null) putExtra(WORDS, words) },
                flags or PendingIntent.FLAG_UPDATE_CURRENT)
            // On a locked phone they ask to unlock it first; the watch is on his wrist and does not.
            val taps = answers.take(3).mapIndexed { i, a -> Notification.Action.Builder(null, a.label, intent(a.text, i, PendingIntent.FLAG_IMMUTABLE)).setAuthenticationRequired(true).build() }
            val reply = Notification.Action.Builder(null, "Reply", intent(null, 9, PendingIntent.FLAG_MUTABLE))
                .addRemoteInput(RemoteInput.Builder(WORDS).setLabel("Answer ${title.substringBefore(" · ")}").setChoices(answers.map { it.text }.toTypedArray()).build())
                .setSemanticAction(Notification.Action.SEMANTIC_ACTION_REPLY).setAuthenticationRequired(true).build()
            builder.setActions(*(if (to.has("prompt")) taps else taps.take(2) + reply + taps.drop(2)).toTypedArray())
        }
        context.getSystemService(NotificationManager::class.java).notify(tag, id, builder.build())
    }

    /** The notification SPEC describes, saying what went wrong: its answers can be tried again. */
    fun again(context: Context, spec: JSONObject, problem: String) = show(context, spec.optString("tag").ifEmpty { null }, spec.getInt("id"), spec.getString("channel"), spec.getString("title"),
        spec.getString("text"), spec.getLong("at"), spec.optJSONArray("answers").prepared(), spec.getJSONObject("to"), Uri.parse(spec.getString("open")), problem)

    fun open(context: Context, uri: Uri, code: Int): PendingIntent = PendingIntent.getActivity(context, code,
        Intent(context, ConversationActivity::class.java).setAction(Intent.ACTION_VIEW).setData(uri)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
}

/** An answer from a notification's button or its reply field, on the phone or a watch: it goes, and the notification with it. */
class NoticeReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Notices.ANSWER) return
        val spec = runCatching { JSONObject(intent.getStringExtra("spec").orEmpty()) }.getOrNull() ?: return
        val words = (RemoteInput.getResultsFromIntent(intent)?.getCharSequence(Notices.WORDS)?.toString() ?: intent.getStringExtra(Notices.WORDS)).orEmpty().trim()
        val to = spec.optJSONObject("to")
        if (words.isEmpty() || to == null) return
        val app = context.applicationContext
        val gone = { app.getSystemService(NotificationManager::class.java).cancel(spec.optString("tag").ifEmpty { null }, spec.getInt("id")) }
        val pending = goAsync()
        val quote = to.optJSONObject("june")
        // June's go through the outbox, which keeps them until she is reachable; a clanker's session hears it now or not at all.
        if (quote != null) Delivery.send(app, "chat", answer(listOf(Flag(quote)), words), emptyList()) { error ->
            if (error == null) gone() else Notices.again(app, spec, "Not saved, so not sent: ${error.message ?: error}")
            pending.finish()
        } else Thread {
            try {
                val why = runCatching { if (to.has("prompt")) permit(app, to, words) else ClankerWords.tell(app, to.getString("host"), to.getString("terminal"), to.getString("agent"), words) }.getOrElse { it.message ?: it.toString() }
                if (why == null) gone() else Notices.again(app, spec, "Not sent: $why")
            } finally {
                pending.finish()
            }
        }.start()
    }

    /** Allows once or denies the permission TO; June presses nothing unless that very prompt still waits (src/answer.ts). Why it could not, or null. */
    private fun permit(context: Context, to: JSONObject, answer: String): String? {
        val reply = DaemonCall.request(context, JSONObject().put("op", "answer").put("host", to.getString("host")).put("terminal", to.getString("terminal"))
            .put("answer", answer).put("expect", to.getString("expect")).put("prompt", to.getString("prompt")))
        return if (reply?.optString("type") == "answer") null else reply?.optString("message")?.ifEmpty { null } ?: "June could not be reached"
    }
}
