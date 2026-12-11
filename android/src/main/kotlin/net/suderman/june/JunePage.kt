package net.suderman.june

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONArray
import org.json.JSONObject

/**
 * June's page, opened from the status line (desktop/june-page.mjs, as the desktop's JunePage.qml): what she does behind
 * the scenes (now, promised, watching, schedule), her identity files, and this device's settings, as tabs. A row with a
 * task opens it on the Agents board; a file opens here, read-only or, for those the user may change, edited with care
 * and saved only over the version they opened (src/june-page.ts).
 */
@Composable
fun JunePage(link: Link, decisions: Decisions, palette: Look.Palette, tab: String, onTab: (String) -> Unit, settings: @Composable () -> Unit, modifier: Modifier = Modifier, framed: Boolean = true) {
    val p = palette
    val minute by produceState(System.currentTimeMillis()) { while (true) { kotlinx.coroutines.delay(30_000); value = System.currentTimeMillis() } }
    val tabs by produceState(JSONArray(), link.items, link.state, link.junePage, minute) {
        value = runCatching { JSONArray(decisions.call("page.tabs", JSONArray(link.items.map { it.raw }), link.state.raw, link.junePage ?: JSONObject.NULL, System.currentTimeMillis().toDouble())) }.getOrDefault(value)
    }
    val all = (0 until tabs.length()).map { tabs.getJSONObject(it) } + JSONObject().put("id", "settings").put("label", "settings")
    val current = all.firstOrNull { it.optString("id") == tab } ?: all.first()
    val file = link.identity
    val fileOpen = current.optString("id") == "identity" && file.optString("name").isNotEmpty()
    val shape = if (p.console) RectangleShape else RoundedCornerShape(10.dp)
    // In a sheet (framed off) the sheet is its frame; under a status line, a card of its own.
    Column(modifier.fillMaxWidth().then(if (framed) Modifier.background(p.field, shape).border(1.dp, p.rule, shape).padding(horizontal = 12.dp, vertical = 10.dp) else Modifier)) {
        // The tabs, scrolling sideways on a narrow screen; what waits on the user is counted in its colour.
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            for (t in all) {
                val id = t.optString("id")
                val on = id == current.optString("id")
                val you = t.optInt("you")
                val count = t.optInt("count")
                val pill = if (p.console) RectangleShape else RoundedCornerShape(50)
                Text(
                    t.optString("label") + if (you > 0) " · $you" else if (count > 0) " $count" else "",
                    style = p.type.button.copy(color = if (on) p.page else if (you > 0) p.accent else p.pageInk),
                    modifier = Modifier.background(if (on) p.pageInk else p.field, pill).border(1.dp, if (on) p.pageInk else p.rule, pill)
                        .clickable { if (id != "identity" || on) link.closeIdentity(); onTab(id) }.padding(horizontal = 12.dp, vertical = 7.dp),
                )
            }
        }
        when {
            current.optString("id") == "settings" -> Column(Modifier.padding(top = 12.dp)) { settings() }
            fileOpen -> IdentityFile(link, p, file)
            else -> {
                val rows = current.optJSONArray("rows") ?: JSONArray()
                if (rows.length() == 0) Text(current.optString("empty"), style = p.type.meta.copy(color = p.muted), modifier = Modifier.padding(top = 12.dp))
                LazyColumn(Modifier.fillMaxWidth().padding(top = 10.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    items(rows.length()) { i ->
                        val row = rows.getJSONObject(i)
                        val open = row.optJSONObject("open")
                        val tone = row.optString("tone")
                        Column(
                            Modifier.fillMaxWidth().clickable(enabled = open != null) {
                                val task = open?.optString("task").orEmpty()
                                val name = open?.optString("file").orEmpty()
                                if (task.isNotEmpty()) link.openAgents(task) else if (name.isNotEmpty()) link.openIdentity(name)
                            },
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            Text(row.optString("title") + if (open != null) "  ›" else "", style = p.type.body.copy(color = if (tone == "you") p.accent else p.pageInk, fontWeight = androidx.compose.ui.text.font.FontWeight.Bold))
                            row.optString("detail").takeIf { it.isNotEmpty() }?.let { Text(it, style = p.type.meta.copy(color = p.pageInk)) }
                            row.optString("meta").takeIf { it.isNotEmpty() }?.let { Text(it, style = p.type.meta.copy(color = if (tone == "work") p.busy else p.muted)) }
                        }
                    }
                }
            }
        }
    }
}

/**
 * June's rail under her masthead, as the desktop's JuneRail.qml draws it (june-page.mjs rail): what she has promised and
 * how many of those wait on the user, the tasks she watches as their transport keys (a "?" on one waiting on the user),
 * and when she next looks of her own accord. As tall as the floor's rail and the desk's (RailHeight); a tap anywhere on
 * it opens her page.
 */
@Composable
internal fun JuneRail(rail: JSONObject, palette: Look.Palette, onOpen: () -> Unit) {
    val p = palette
    val label = p.type.label.copy(color = p.muted)
    Column(Modifier.fillMaxWidth().semantics { role = Role.Button }.clickable(onClick = onOpen)) {
        Row(Modifier.fillMaxWidth().height(RailHeight - 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.Bottom) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("PROMISED", style = label)
                    Text("${rail.optInt("promised")}", style = p.type.title.copy(color = p.pageInk))
                }
                val you = rail.optInt("you")
                if (you > 0) Text(
                    "$you " + if (you == 1) "waits on you" else "wait on you", Modifier.padding(start = 6.dp, bottom = 3.dp),
                    style = p.type.meta.copy(color = p.accent), maxLines = 2,
                )
            }
            Box(Modifier.width(1.dp).height(34.dp).background(p.rule.copy(alpha = 0.5f)))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                val following = rail.optInt("following")
                Text("WATCHING $following", style = label)
                // As many keys as the width holds; the rest are counted.
                BoxWithConstraints(Modifier.fillMaxWidth().height(30.dp)) {
                    val all = rail.optJSONArray("watching").objects()
                    val fits = ((maxWidth - 30.dp) / 29.dp).toInt().coerceAtLeast(1)
                    val shown = all.take(fits)
                    val more = rail.optInt("more") + (all.size - shown.size)
                    Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                        if (following == 0) Text("nothing", style = p.type.meta.copy(color = p.muted))
                        for (w in shown) Box(Modifier.size(26.dp, 30.dp)) {
                            StateKey(w.optString("state"), 22.dp, Modifier.align(Alignment.CenterStart))
                            val mark = w.optString("mark")
                            if (mark.isNotEmpty()) Text(
                                mark, Modifier.offset(x = 13.dp, y = (-1).dp).size(15.dp).background(p.accent, if (p.console) RectangleShape else CircleShape),
                                style = p.type.label.copy(letterSpacing = 0.sp, fontSize = 10.sp, lineHeight = 15.sp, fontWeight = FontWeight.Bold, color = p.page, textAlign = androidx.compose.ui.text.style.TextAlign.Center),
                            )
                        }
                        if (more > 0) Text("+$more", Modifier.padding(start = 4.dp), style = p.type.number.copy(color = p.muted))
                    }
                }
            }
            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("NEXT LOOK", style = label)
                Text(rail.optString("nextLook").ifEmpty { "–" }, style = p.type.number.copy(fontSize = 13.sp, color = p.pageInk))
            }
        }
        Box(Modifier.fillMaxWidth().height(if (p.console) 1.dp else 2.dp).background(if (p.console) p.line else p.rule))
    }
}

/** An identity file: read, or edited with care. */
@Composable
private fun IdentityFile(link: Link, p: Look.Palette, file: JSONObject) {
    val info = link.junePage?.optJSONArray("files")?.let { list -> (0 until list.length()).map { list.getJSONObject(it) }.firstOrNull { it.optString("name") == file.optString("name") } } ?: JSONObject()
    val editable = info.optBoolean("editable") && !file.optBoolean("truncated") && !file.optBoolean("busy")
    var editing by remember(file.optString("name")) { mutableStateOf(false) }
    var draft by remember(file.optString("revision")) { mutableStateOf(file.optString("text")) }
    LaunchedEffect(file.optString("revision")) { editing = false }
    Column(Modifier.padding(top = 10.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text("‹ " + info.optString("label", file.optString("name")), style = p.type.body.copy(color = p.pageInk, fontWeight = androidx.compose.ui.text.font.FontWeight.Bold),
                modifier = Modifier.clickable { link.closeIdentity() }.padding(end = 12.dp, top = 4.dp, bottom = 4.dp))
            val notice = file.optString("notice")
            Text(
                if (file.optBoolean("busy")) "…" else notice.ifEmpty { if (editing) "editing" else if (info.optBoolean("editable")) "" else "read-only" },
                style = p.type.meta.copy(color = if (notice.isNotEmpty() && notice != "saved") p.accent else p.muted), modifier = Modifier.weight(1f),
            )
            if (editable) {
                Text(if (editing) "cancel" else "edit", style = p.type.meta.copy(color = p.muted, fontWeight = androidx.compose.ui.text.font.FontWeight.Bold),
                    modifier = Modifier.clickable { if (editing) draft = file.optString("text"); editing = !editing }.padding(start = 12.dp, top = 6.dp, bottom = 6.dp))
                if (editing) Text("save", style = p.type.meta.copy(color = p.accent, fontWeight = androidx.compose.ui.text.font.FontWeight.Bold),
                    modifier = Modifier.clickable { link.saveIdentity(draft); editing = false }.padding(start = 14.dp, top = 6.dp, bottom = 6.dp))
            }
        }
        Text(info.optString("note") + if (file.optBoolean("truncated")) " · showing the newest part of a long file" else if (editing) " · saved only over the version you opened" else "",
            style = p.type.meta.copy(color = p.muted))
        val text = androidx.compose.ui.text.TextStyle(fontFamily = FontFamily.Monospace, fontSize = 12.5.sp, lineHeight = 17.sp, color = p.pageInk)
        Box(Modifier.fillMaxWidth().padding(top = 8.dp).heightIn(min = 120.dp).verticalScroll(rememberScrollState())) {
            if (editing) BasicTextField(draft, { draft = it }, textStyle = text, cursorBrush = SolidColor(p.pageInk),
                modifier = Modifier.fillMaxWidth().background(p.page, RoundedCornerShape(6.dp)).border(1.dp, p.rule, RoundedCornerShape(6.dp)).padding(8.dp))
            else androidx.compose.foundation.text.selection.SelectionContainer { Text(file.optString("text"), style = text) }
        }
    }
}
