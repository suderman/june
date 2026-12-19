package net.suderman.june

import androidx.compose.runtime.staticCompositionLocalOf
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * The user's changes to tasks as steps of the full screen's history ([Nav]; Jon, 2026-12-14), by the desktop's rules
 * (board.mjs actOf and canRevert, shell.qml editTask and revertActs): each is made through [Link] and kept with what
 * puts it back; a step back over it undoes it and one forward makes it again, unless the task has changed since.
 * SCOPE outlives the sheet a change was made on, which done & next puts away.
 */
internal class Acts(private val link: Link, private val nav: Nav, private val decisions: Decisions, private val scope: CoroutineScope) {
    // The changes not yet saved, by task: refused, the history forgets them.
    private val out = HashMap<String, MutableSet<Int>>()

    init {
        nav.onCross = ::revert
        link.onEdited = { key, now, lost ->
            val ids = out.remove(key)
            if (lost) ids?.let(nav::forget)
            if (now != key) nav.moved(key, now)
        }
    }

    /** Make CHANGE to task KEY; UNDO is what its page's own undo would send. One that is itself an undo is a step back. */
    fun edit(key: String, change: JSONObject, undo: JSONObject? = null) {
        // As the board showed it before the change.
        val task = link.task(key)
        val held = link.pending.optJSONObject(key)
        if (!make(key, change, undo)) return
        if (change.optBoolean("undo")) nav.undone(key)
        else if (task != null && change.optString("action") != "reply") step(key, change, task, held)
    }

    fun watch(key: String, on: Boolean) = edit(key, JSONObject().put("action", "watch").put("on", on))

    private fun step(key: String, change: JSONObject, task: JSONObject, held: JSONObject?) {
        val id = nav.did()
        if (change.optString("action") != "watch" && change.optString("action") != "snooze") out.getOrPut(key) { mutableSetOf() }.add(id)
        scope.launch {
            // "null" when it has no way back.
            val act = runCatching { JSONObject(decisions.call("board.actNow", change, task, held, key, id)) }.getOrNull()
            if (act == null) nav.forget(setOf(id)) else nav.fill(id, act)
        }
    }

    private fun make(key: String, change: JSONObject, undo: JSONObject? = null): Boolean = when (change.optString("action")) {
        "watch" -> link.watchTask(key, change.optBoolean("on"))
        "snooze" -> link.snoozeTask(key, change.optString("until"))
        "restore" -> link.restoreTask(change.optString("file"), change.optString("heading"))
        else -> link.editTask(key, change, undo)
    }

    private fun revert(acts: List<JSONObject>, again: Boolean) {
        link.doneFlash = null
        scope.launch {
            val words = mutableListOf<String>()
            for (act in acts) {
                val key = act.optString("key")
                val title = act.optString("title")
                val r = runCatching { JSONObject(decisions.call("board.revertNow", act, link.task(key), link.pending.optJSONObject(key), again)) }.getOrNull() ?: continue
                when (r.optString("can")) {
                    "there" -> {}
                    "moved" -> { words += "Left as it is, since it has changed: $title"; nav.forget(setOf(act.optInt("id"))) }
                    else -> words += if (make(key, r.getJSONObject("edit"))) (if (again) "Again: " else "Undone: ") + act.optString("did") + " · " + title
                        else (if (again) "Not done again" else "Not undone") + " without a connection: " + title
                }
            }
            if (words.isNotEmpty()) link.toast(words.joinToString("\n"))
        }
    }
}

/** The full screen's ([Conversation.kt]); none in the assistant sheet, which has no boards. */
internal val LocalActs = staticCompositionLocalOf<Acts?> { null }
