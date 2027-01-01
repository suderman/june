package net.suderman.june

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import org.json.JSONObject

/**
 * The Terminal page's list (desktop/TerminalList.qml's): every session by what it needs, TARGET's lit, then June's Emacs
 * with its hosts and the buffers it holds, the one on show lit while EMACS is. HEADS are terminal.mjs floorAgents.
 */
@Composable
internal fun TerminalList(link: Link, decisions: Decisions, colours: Colours, heads: List<JSONObject>, target: TerminalTarget?, emacs: Boolean, done: () -> Unit) {
    val p = LocalPalette.current
    var query by remember { mutableStateOf("") }
    val q = query.trim()
    val view by produceState<JSONObject?>(null, heads, q) {
        value = runCatching { decisions.callObject("terminalList", org.json.JSONArray(heads), q) }.getOrNull() ?: value
    }
    // Dozens of sessions rest, the last used first, and Emacs keeps many buffers, the last opened first: the first few and the one on show, until the rest are asked for.
    var allResting by remember { mutableStateOf(false) }
    var allBuffers by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { while (true) { link.askBuffers(); delay(3_000) } }
    val now by produceState(System.currentTimeMillis()) { while (true) { delay(20_000); value = System.currentTimeMillis() } }
    val hasEmacs = link.editorReady()
    val buffers = link.editorBuffers.objects().filter { hasWords(q, it.optString("name"), it.optString("file")) }
    val fewBuffers = if (allBuffers || q.isNotEmpty()) buffers else buffers.filterIndexed { i, b -> i < 8 || b.optBoolean("current") }
    val groups = view?.optJSONArray("groups").objects()
    fun few(group: JSONObject): List<JSONObject> = group.optJSONArray("agents").objects().let { agents ->
        if (group.optString("mood") != "rest" || allResting || q.isNotEmpty()) agents else agents.filterIndexed { i, a -> i < 6 || target != null && headIs(a, target) }
    }
    val list = remember(view == null) { LazyListState(if (emacs) groups.sumOf { 1 + few(it).size + if (few(it).size < it.optJSONArray("agents").objects().size) 1 else 0 } else 0) }
    val host = link.editorTarget?.host?.ifEmpty { null } ?: link.editorHost
    fun pick(h: JSONObject) { done(); link.openTerminal(headTarget(h)) }
    fun pick(name: String) { done(); link.openEditor(); if (name.isNotEmpty()) link.askBuffers(name) }
    Column(Modifier.fillMaxSize()) {
        Column(Modifier.padding(start = BoardMargin, end = BoardMargin, top = 8.dp)) {
            Text((if (p.console) "$ " else "") + "terminal", style = p.type.masthead.copy(color = p.pageInk))
            Text(view?.optString("tally").orEmpty(), style = p.type.meta.copy(color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        // Not before the sessions are sorted, or the list would open below them; with Emacs on show, at its part.
        if (view == null) Spacer(Modifier.weight(1f)) else LazyColumn(Modifier.weight(1f).fillMaxWidth().padding(start = 8.dp, top = 6.dp, end = 8.dp), list, contentPadding = PaddingValues(bottom = 8.dp)) {
            for (group in groups) {
                val mood = group.optString("mood")
                val agents = group.optJSONArray("agents").objects()
                header(mood, "${group.optString("title")} · ${agents.size}")
                val few = few(group)
                items(few.size, key = { headTarget(few[it]).key }) { i ->
                    val a = few[i]
                    val mark = a.optString("mark")
                    val chosen = !emacs && target != null && headIs(a, target)
                    ListRow(
                        a.optString("name"), listOf("taskTitle", "title", "folder").firstNotNullOfOrNull { a.optString(it).ifEmpty { null } } ?: "no task",
                        if (mark == "?") "asks" else if (mark.isNotEmpty()) "stuck" else ago(a.optLong("changedAt"), now), mark.isNotEmpty(), chosen,
                        art = { Clanker(a.optString("harness"), colours, 26, mark, if (mark == "?") p.accent else p.tone("TODO"), claws = false, mood = a.optString("mood"), chosen = chosen) }, modifier = settles(),
                    ) { pick(a) }
                }
                if (few.size < agents.size) more("resting", agents.size - few.size) { allResting = true }
            }
            if (groups.isEmpty() && (q.isEmpty() || !hasEmacs || buffers.isEmpty())) item {
                Text(if (heads.isEmpty()) "No sessions are running." else "Nothing matches.", Modifier.padding(horizontal = 8.dp, vertical = 12.dp), style = p.type.meta.copy(color = p.muted))
            }
            if (hasEmacs) {
                header("emacs", "Emacs") {
                    val hosts = link.editorHosts
                    if (hosts.size > 1) for (h in hosts) {
                        val on = h == host
                        Box(
                            Modifier.heightIn(min = 40.dp).semantics { selected = on }
                                .clickable(role = Role.Button, onClickLabel = "Emacs on $h") { done(); if (on) link.openEditor() else link.switchEditorHost(h) },
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(h, Modifier.clip(p.corner(8.dp)).background(if (on) p.accent.copy(alpha = 0.16f) else Color.Transparent).border(1.dp, if (on) p.accent else Color.Transparent, p.corner(8.dp)).padding(horizontal = 9.dp, vertical = 4.dp),
                                style = p.type.meta.copy(color = if (on) p.pageInk else p.muted, fontWeight = if (on) FontWeight.Bold else FontWeight.Medium), maxLines = 1)
                        }
                    }
                }
                val pencil: @Composable () -> Unit = { Icon(SheetIcon, null, Modifier.size(20.dp), tint = p.muted) }
                items(fewBuffers.size, key = { "buffer|" + fewBuffers[it].optString("name") }) { i ->
                    val b = fewBuffers[i]
                    val current = b.optBoolean("current")
                    ListRow(b.optString("name"), b.optString("file").ifEmpty { "no file" }, if (b.optBoolean("modified")) "●" else "", true, emacs && current, cutMiddle = true, art = pencil) { pick(if (current) "" else b.optString("name")) }
                }
                if (fewBuffers.size < buffers.size) more("buffers", buffers.size - fewBuffers.size) { allBuffers = true }
                // The way in while Emacs has not said what it holds.
                if (q.isEmpty() && link.editorBuffers.length() == 0) item(key = "emacs") {
                    ListRow("Emacs", if (host.isEmpty()) "open it" else "open it on $host", "", false, emacs, art = pencil) { pick("") }
                }
            }
        }
        DrawerField(query, { query = it }, if (hasEmacs) "find a session or buffer…" else "find a session…") {
            if (q.isNotEmpty()) groups.firstOrNull()?.optJSONArray("agents").objects().firstOrNull()?.let { pick(it) }
                ?: buffers.firstOrNull()?.takeIf { hasEmacs }?.let { pick(it.optString("name")) }
        }
    }
}

/** The Terminal page with nothing on show: WORDS why, under ≡ for the list of N sessions and Emacs. */
@Composable
internal fun NoTerminal(words: String, n: Int, onList: () -> Unit) {
    val p = LocalPalette.current
    Box(Modifier.fillMaxSize().background(p.page)) {
        Box(Modifier.padding(start = 2.dp)) { ListButton(n, "sessions and buffers", p.pageInk, onList) }
        Text(words, Modifier.align(Alignment.Center), style = p.type.meta.copy(color = p.muted))
    }
}

private fun LazyListScope.header(key: String, text: String, end: @Composable RowScope.() -> Unit = {}) = item(key = "head|$key") {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().padding(start = 8.dp, top = 4.dp).heightIn(min = 40.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(if (p.console) text.lowercase() else text.uppercase(), Modifier.weight(1f), style = p.type.section.copy(color = p.muted))
        end()
    }
}

private fun LazyListScope.more(key: String, others: Int, show: () -> Unit) = item(key = "more|$key") {
    val p = LocalPalette.current
    Text("$others more", Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = "Show $others more", onClick = show).padding(start = 44.dp, top = 10.dp, bottom = 12.dp), style = p.type.meta.copy(color = p.accent, fontWeight = FontWeight.Bold))
}

@Composable
private fun ListRow(name: String, detail: String, note: String, loud: Boolean, chosen: Boolean, cutMiddle: Boolean = false, modifier: Modifier = Modifier, art: @Composable () -> Unit, open: () -> Unit) {
    val p = LocalPalette.current
    val shape = p.corner(10.dp)
    Row(
        Modifier.fillMaxWidth().clip(shape).background(if (chosen) p.accent.copy(alpha = 0.16f) else Color.Transparent).border(1.dp, if (chosen) p.accent else Color.Transparent, shape)
            .semantics { selected = chosen }.clickable(role = Role.Button, onClick = open).heightIn(min = 52.dp).padding(horizontal = 8.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.width(26.dp), contentAlignment = Alignment.Center) { art() }
        Column(Modifier.weight(1f)) {
            Text(name, style = p.type.row.copy(color = p.pageInk), maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(detail, style = p.type.meta.copy(color = p.muted), maxLines = 1, overflow = if (cutMiddle) TextOverflow.MiddleEllipsis else TextOverflow.Ellipsis)
        }
        if (note.isNotEmpty()) Text(note, Modifier.align(Alignment.Top).padding(top = 2.dp), style = p.type.meta.copy(color = if (loud) p.accent else p.muted, fontWeight = if (loud) FontWeight.Bold else FontWeight.Medium))
    }
}
