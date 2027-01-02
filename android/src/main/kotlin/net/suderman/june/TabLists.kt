package net.suderman.june

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import org.json.JSONObject

/** One of the few sessions or tasks a long press on the terminal's or the tasks tab lists (Boards.kt LensList), and what opens it. */
internal class TabRow(val title: String, val detail: String, val art: @Composable () -> Unit, val pick: () -> Unit)

private const val FEW_TASKS = 6

/**
 * What a long press on the outer two tabs lists (Jon, 2027-01-02), as the desktop's NavBar does: the first few sessions of
 * the terminal's list (terminal.mjs fewSessions), and the newest open tasks that are not done. The first is nearest the bar.
 */
@Composable
internal fun rememberTabRows(
    link: Link, decisions: Decisions?, colours: Colours?, heads: List<JSONObject>, taskbar: Taskbar,
    onSession: (TerminalTarget) -> Unit, onTask: (Ticket) -> Unit,
): Map<String, List<TabRow>> {
    if (decisions == null || colours == null) return emptyMap()
    val now by produceState(System.currentTimeMillis()) { while (true) { kotlinx.coroutines.delay(20_000); value = System.currentTimeMillis() } }
    val few by produceState(emptyList<JSONObject>(), heads, now) {
        value = runCatching { decisions.callArray("terminal.fewSessions", org.json.JSONArray(heads), now.toDouble()).objects() }.getOrDefault(value)
    }
    val who = rememberWho(link, decisions, taskbar)
    return mapOf(
        "terminal" to few.map { f ->
            val a = f.optJSONObject("agent") ?: JSONObject()
            val mark = a.optString("mark")
            TabRow(f.optString("title"), f.optString("detail"), {
                val p = LocalPalette.current
                Clanker(a.optString("harness"), colours, 26, mark, if (mark == "?") p.accent else p.tone("TODO"), claws = false, mood = a.optString("mood"))
            }) { onSession(headTarget(a)) }
        },
        "tasks" to taskbar.rows.mapNotNull { t -> link.task(t.key)?.let { t to it } }.filter { it.second.optString("state") != "DONE" }.take(FEW_TASKS).map { (t, task) ->
            TabRow(task.optString("title"), listOf(task.optString("project"), who[t.key].orEmpty()).filter { it.isNotEmpty() }.joinToString(" · "), { StateKey(task.optString("state"), 20.dp) }) { onTask(t) }
        },
    )
}

/** Who has each task on TASKBAR, by its key: its clankers' names. */
@Composable
internal fun rememberWho(link: Link, decisions: Decisions, taskbar: Taskbar): Map<String, String> {
    val who by produceState(emptyMap<String, String>(), link.agenda, link.agents, taskbar.tickets.map { it.key }) {
        val names = link.agents?.optJSONArray("roster").objects().mapNotNull { it.optJSONObject("card") }.associate { it.optString("slug") to it.optString("name") }
        value = taskbar.tickets.toList().mapNotNull { link.task(it.key)?.let { task -> it.key to task } }.associate { (key, task) ->
            key to (decisions.callOrNull("board.assignedAgents", task)?.let { runCatching { org.json.JSONArray(it) }.getOrNull() }.strings().joinToString(", ") { names[it]?.ifEmpty { null } ?: it })
        }
    }
    return who
}

@Composable
internal fun TabListRow(row: TabRow, onPick: () -> Unit) {
    val p = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().clickable(role = Role.Button) { onPick(); row.pick() }.padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.width(26.dp), contentAlignment = Alignment.Center) { row.art() }
        Column(Modifier.weight(1f)) {
            Text(row.title, style = p.type.row.copy(color = p.pageInk), maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (row.detail.isNotEmpty()) Text(row.detail, style = p.type.meta.copy(color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}
