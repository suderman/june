package net.suderman.june

import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.runtime.toMutableStateList
import androidx.compose.foundation.layout.widthIn
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.clip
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
 * June's sheet, as the desktop's JuneSheet.qml (Jon, 2026-12-15): Plans, opened from the status line, her rail or the
 * chat tab's long-press list, is what she does behind the scenes (now, promised, watching, schedule; desktop/june-page.mjs);
 * Settings (TAB "settings"), from the same list, is the appearance, this device's settings and her identity files. A row
 * with a task opens it on the Agents board; a file opens here, read-only or, for those the user may change, edited with
 * care and saved only over the version they opened (src/june-page.ts).
 */
@Composable
fun JunePage(link: Link, decisions: Decisions, palette: Style.Palette, tab: String, onTab: (String) -> Unit, settings: @Composable () -> Unit, modifier: Modifier = Modifier, framed: Boolean = true) {
    val p = palette
    val context = androidx.compose.ui.platform.LocalContext.current
    val minute by produceState(System.currentTimeMillis()) { while (true) { kotlinx.coroutines.delay(30_000); value = System.currentTimeMillis() } }
    val tabs by produceState(JSONArray(), link.items, link.state, link.junePage, minute) {
        value = runCatching { JSONArray(decisions.call("page.tabs", JSONArray(link.items.map { it.raw }), link.state.raw, link.junePage ?: JSONObject.NULL, System.currentTimeMillis().toDouble())) }.getOrDefault(value)
    }
    fun section(id: String): JSONObject = (0 until tabs.length()).map { tabs.getJSONObject(it) }.firstOrNull { it.optString("id") == id } ?: JSONObject().put("rows", JSONArray())
    val file = link.identity
    val fileOpen = file.optString("name").isNotEmpty()
    // Folded sections, for this run of the app, as the desktop keeps them.
    val folded = androidx.compose.runtime.saveable.rememberSaveable(saver = androidx.compose.runtime.saveable.listSaver<androidx.compose.runtime.snapshots.SnapshotStateList<String>, String>({ it.toList() }, { it.toMutableStateList() })) { androidx.compose.runtime.mutableStateListOf() }
    fun toggle(id: String) { if (id in folded) folded.remove(id) else folded.add(id) }
    val settingsMode = tab == "settings"
    val list = androidx.compose.foundation.lazy.rememberLazyListState()
    LaunchedEffect(settingsMode) { list.scrollToItem(0) }
    if (fileOpen) androidx.activity.compose.BackHandler { link.closeIdentity() }
    val shape = if (p.console) RectangleShape else RoundedCornerShape(10.dp)
    // One list, as the desktop's JuneSheet: Plans' NOW, PROMISED, WATCHING and SCHEDULE, each folding from its rule with
    // its lines on a pad; or Settings' APPEARANCE, THIS DEVICE and HER FILES as tiles.
    Column(modifier.fillMaxWidth().then(if (framed) Modifier.background(p.field, shape).border(1.dp, p.rule, shape).padding(horizontal = 12.dp, vertical = 10.dp) else Modifier)) {
        Row(Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Text((if (p.console) "$ " else "") + if (settingsMode) "settings" else "plans", Modifier.weight(1f), style = p.type.masthead.copy(color = p.pageInk), maxLines = 1)
        }
        if (fileOpen) IdentityFile(link, p, file)
        else LazyColumn(Modifier.fillMaxWidth().weight(1f, fill = false), state = list, contentPadding = androidx.compose.foundation.layout.PaddingValues(bottom = 24.dp)) {
            if (settingsMode) {
                // System follows Android's dark mode; paper and neon hold light or dark. The console style is its own
                // switch over either, named light and dark there (desktop JuneSheet's APPEARANCE).
                item(key = "look") {
                    Column(Modifier.padding(bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        SectionRule("APPEARANCE")
                        val schemes = listOf("", "light", "dark")
                        val names = if (p.console) listOf("system", "light", "dark") else listOf("system", "paper", "neon")
                        LensSwitch(names, schemes.indexOf(StyleChoice.scheme).coerceAtLeast(0)) { i -> StyleChoice.hold(context, schemes[i]) }
                        val now = if (p.console) (if (p.dark) "dark" else "light") else if (p.dark) "neon" else "paper"
                        Text(
                            if (StyleChoice.scheme == "") "Follows Android, which is $now now." else "Stays $now whatever Android does.",
                            style = p.type.meta.copy(color = p.muted),
                        )
                        Row(Modifier.fillMaxWidth().padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text("console style", style = p.type.row.copy(color = p.pageInk))
                                Text("plain text, no comic: for a client call", style = p.type.meta.copy(color = p.muted))
                            }
                            LensSwitch(listOf("off", "on"), if (StyleChoice.console) 1 else 0) { i -> StyleChoice.set(context, i == 1) }
                        }
                        if (!p.console) Row(Modifier.fillMaxWidth().padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text("living comic (trial)", style = p.type.row.copy(color = p.pageInk))
                                Text("one scroll, with June acting at its foot", style = p.type.meta.copy(color = p.muted))
                            }
                            LensSwitch(listOf("off", "on"), if (StyleChoice.living) 1 else 0) { i -> StyleChoice.live(context, i == 1) }
                        }
                        if (!p.console && StyleChoice.living) Column(Modifier.fillMaxWidth().padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text("sounds", style = p.type.row.copy(color = p.pageInk))
                            LensSwitch(StyleChoice.Sounds, StyleChoice.Sounds.indexOf(StyleChoice.sounds)) { i -> StyleChoice.sound(context, StyleChoice.Sounds[i]) }
                            Text(when (StyleChoice.sounds) { "off" -> "Nothing but voices."; "clicks" -> "Only your own presses: the media keys, a poke, sending."; "answers" -> "What comes of something you do: a poke, a slide, her reactions."; else -> "June about the house and the clankers too." }, style = p.type.meta.copy(color = p.muted))
                        }
                    }
                }
            }
            if (!settingsMode) for (id in listOf("now", "promised", "watching", "schedule")) {
                val info = section(id)
                val rows = info.optJSONArray("rows") ?: JSONArray()
                val you = info.optInt("you")
                val title = when (id) {
                    "now" -> "NOW"
                    "promised" -> "PROMISED · ${rows.length()}" + if (you > 0) " · $you NEEDS YOU" else ""
                    "watching" -> "WATCHING · ${rows.length()}"
                    else -> "TIMERS"
                }
                val shut = id in folded
                item(key = id) { SectionRule(title, alert = you > 0, expanded = !shut, onClick = { toggle(id) }) }
                if (!shut) item(key = "$id-rows") {
                    if (rows.length() == 0) Text(info.optString("empty"), Modifier.padding(start = 4.dp, top = 4.dp, bottom = 8.dp), style = p.type.meta.copy(color = p.muted))
                    else Box(Modifier.padding(top = 6.dp, bottom = 10.dp)) {
                        Pad {
                            for (i in 0 until rows.length()) {
                                val row = rows.getJSONObject(i)
                                JuneLine(row, first = i == 0, keyed = id == "watching", timed = id == "schedule") {
                                    val task = row.optJSONObject("open")?.optString("task").orEmpty()
                                    if (task.isNotEmpty()) link.openAgents(task)
                                }
                            }
                        }
                    }
                }
            }
            if (settingsMode) item(key = "device") { SectionRule("THIS DEVICE", expanded = "device" !in folded, onClick = { toggle("device") }) }
            if (settingsMode && "device" !in folded) item(key = "device-body") { Column(Modifier.padding(start = 4.dp, bottom = 8.dp)) { settings() } }
            if (settingsMode) item(key = "identity") { SectionRule("HER FILES", expanded = "identity" !in folded, onClick = { toggle("identity") }) }
            if (settingsMode && "identity" !in folded) item(key = "identity-files") {
                val rows = section("identity").optJSONArray("rows") ?: JSONArray()
                val files = link.junePage?.optJSONArray("files")
                if (rows.length() == 0) Text(section("identity").optString("empty"), Modifier.padding(start = 4.dp, top = 4.dp), style = p.type.meta.copy(color = p.muted))
                else Column(Modifier.padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    val tiles = (0 until rows.length()).map { rows.getJSONObject(it) }
                    for (pair in tiles.chunked(2)) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        for (row in pair) {
                            val name = row.optJSONObject("open")?.optString("file").orEmpty()
                            val editable = files?.let { f -> (0 until f.length()).map { f.getJSONObject(it) }.firstOrNull { it.optString("name") == name }?.optBoolean("editable") } == true
                            IdentityTile(row.optString("title"), row.optString("meta").removePrefix("changed ").removeSuffix(" · read-only"), editable, Modifier.weight(1f)) { link.openIdentity(name) }
                        }
                        if (pair.size == 1) Spacer(Modifier.weight(1f))
                    }
                    Text("Solid: yours to edit. Dashed: she rewrites them.", Modifier.padding(start = 4.dp, top = 2.dp), style = p.type.meta.copy(color = p.muted))
                }
            }
        }
    }
}

/**
 * One line of a section, as the desktop's JuneSheet Line: a transport key in front (WATCHING), the title, its detail
 * and meta, and a schedule line's time at the right end.
 */
@Composable
private fun JuneLine(row: JSONObject, first: Boolean, keyed: Boolean, timed: Boolean, onOpen: () -> Unit) {
    val p = LocalPalette.current
    val t = p.type
    val opens = row.optJSONObject("open")?.optString("task").orEmpty().isNotEmpty()
    val tone = row.optString("tone")
    if (!first) Box(Modifier.padding(horizontal = 12.dp).fillMaxWidth().height(1.dp).background(p.rule))
    Row(
        Modifier.fillMaxWidth().heightIn(min = 44.dp).then(if (opens) Modifier.clickable(onClick = onOpen) else Modifier).padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        // The key's top at the top of the title's capitals, as the boards' rows keep theirs (Pads.kt PadRow).
        val capTop = rememberCapTop(t.row)
        Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Top) {
        if (keyed) StateKey(row.optString("state"), modifier = Modifier.padding(top = capTop.top), working = tone == "work")
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(row.optString("title"), style = t.row.copy(color = if (tone == "you") p.accent else p.surfaceInk), maxLines = 3, overflow = TextOverflow.Ellipsis, onTextLayout = capTop.measure)
            row.optString("detail").takeIf { it.isNotEmpty() }?.let { Text(it, style = t.meta.copy(color = p.surfaceInk), maxLines = 4, overflow = TextOverflow.Ellipsis) }
            if (!timed) row.optString("meta").takeIf { it.isNotEmpty() }?.let {
                Text(it, style = t.meta.copy(color = if (tone == "you") p.accent else if (tone == "work") p.tone("AUTO") else p.surfaceMuted))
            }
        }
        }
        if (timed) row.optString("meta").takeIf { it.isNotEmpty() }?.let { Text(it, Modifier.widthIn(max = 96.dp), style = t.number.copy(color = p.surfaceMuted), textAlign = androidx.compose.ui.text.style.TextAlign.End) }
    }
}

/** An identity file as the desktop draws it: solid when the user may edit it, dashed when she rewrites it herself. */
@Composable
private fun IdentityTile(label: String, changed: String, editable: Boolean, modifier: Modifier, onOpen: () -> Unit) {
    val p = LocalPalette.current
    val corner = if (p.console) 0.dp else 8.dp
    val shape = RoundedCornerShape(corner)
    Column(
        modifier.heightIn(min = 48.dp).clip(shape).background(p.surface)
            .then(
                if (editable) Modifier.border(1.5.dp, p.rule, shape)
                else Modifier.drawBehind {
                    drawRoundRect(
                        p.rule, cornerRadius = androidx.compose.ui.geometry.CornerRadius(corner.toPx()),
                        style = androidx.compose.ui.graphics.drawscope.Stroke(1.5.dp.toPx(), pathEffect = androidx.compose.ui.graphics.PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 3.dp.toPx()))),
                    )
                },
            )
            .clickable(onClick = onOpen).padding(horizontal = 8.dp, vertical = 6.dp),
        verticalArrangement = Arrangement.Center,
    ) {
        Text(label, style = p.type.number.copy(color = p.pageInk), maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(changed, style = p.type.label.copy(color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/**
 * June's rail under her masthead, as the desktop's JuneRail.qml draws it (june-page.mjs rail): how many things she is
 * doing now, what she has promised and how many of those wait on the user, the tasks she watches as their transport keys
 * (a "?" on one waiting on the user),
 * and when she next checks in of her own accord. As tall as the floor's rail and the desk's (RailHeight); a tap anywhere on
 * it opens Plans. Where the two times do not fit side by side with WATCHING whole they stand one over the other as LAST
 * and NEXT, and if it is still tight how many need the user is the promised count's colour, as on the desktop.
 */
@Composable
internal fun JuneRail(rail: JSONObject, palette: Style.Palette, onOpen: () -> Unit) {
    val p = palette
    val label = p.type.label.copy(color = p.muted)
    val number = p.type.number.copy(fontSize = 13.sp, color = p.pageInk)
    val measurer = androidx.compose.ui.text.rememberTextMeasurer()
    val density = androidx.compose.ui.platform.LocalDensity.current
    fun wide(text: String, style: androidx.compose.ui.text.TextStyle) = with(density) { measurer.measure(text, style, softWrap = false, maxLines = 1).size.width.toDp() }
    val doing = rail.optInt("now")
    val following = rail.optInt("following")
    val you = rail.optInt("you")
    val needs = if (you > 0) "$you " + if (you == 1) "needs you" else "need you" else ""
    val last = rail.optString("lastSaid")
    val next = rail.optString("nextCheck").ifEmpty { "–" }
    BoxWithConstraints(Modifier.fillMaxWidth().semantics { role = Role.Button }.clickable(onClick = onOpen)) {
        val least = maxOf(wide("NOW", label), wide("$doing", p.type.title)) + wide("PROMISED", label) + 1.dp + wide("WATCHING $following", label) + 48.dp
        val asks = if (needs.isEmpty()) 0.dp else 6.dp + wide(needs, p.type.meta)
        val nextWide = maxOf(wide("NEXT CHECK", label), wide(next, number))
        val sideBySide = nextWide + if (last.isEmpty()) 0.dp else 12.dp + maxOf(wide("LAST SAID", label), wide(last, number))
        val stacked = last.isNotEmpty() && maxWidth < least + asks + sideBySide
        val tight = needs.isNotEmpty() && maxWidth < least + asks + if (stacked) 6.dp + maxOf(wide("LAST", label), wide("NEXT", label)) + maxOf(wide(last, number), wide(next, number)) else sideBySide
        Column(Modifier.fillMaxWidth()) {
            Row(Modifier.fillMaxWidth().height(RailHeight - 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("NOW", style = label, maxLines = 1, softWrap = false)
                    Text("$doing", style = p.type.title.copy(color = if (doing > 0) p.tone("AUTO") else p.pageInk))
                }
                Row(verticalAlignment = Alignment.Bottom) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text("PROMISED", style = label, maxLines = 1, softWrap = false)
                        Text("${rail.optInt("promised")}", style = p.type.title.copy(color = if (tight) p.accent else p.pageInk))
                    }
                    if (needs.isNotEmpty() && !tight) Text(needs, Modifier.padding(start = 6.dp, bottom = 3.dp), style = p.type.meta.copy(color = p.accent), maxLines = 1, softWrap = false)
                }
                Box(Modifier.width(1.dp).height(34.dp).background(p.rule.copy(alpha = 0.5f)))
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("WATCHING $following", style = label, maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis)
                    // As many keys as the width holds; the rest are counted.
                    BoxWithConstraints(Modifier.fillMaxWidth().height(30.dp)) {
                        val all = rail.optJSONArray("watching").objects()
                        val fits = ((maxWidth - 30.dp) / 29.dp).toInt().coerceAtLeast(1)
                        val shown = all.take(fits)
                        val more = rail.optInt("more") + (all.size - shown.size)
                        Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                            if (following == 0) Text("nothing", style = p.type.meta.copy(color = p.muted))
                            for (w in shown) Box(Modifier.size(26.dp, 30.dp)) {
                                StateKey(w.optString("state"), 22.dp, Modifier.align(Alignment.CenterStart), working = w.optString("mood") == "work")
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
                // The living comic's June shows no time of her own, so it is told here when someone last spoke.
                if (stacked) Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) { for (l in listOf("LAST", "NEXT")) Text(l, style = label.copy(lineHeight = number.lineHeight), maxLines = 1, softWrap = false) }
                    Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(6.dp)) { for (at in listOf(last, next)) Text(at, style = number, maxLines = 1, softWrap = false) }
                } else {
                    if (last.isNotEmpty()) Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text("LAST SAID", style = label, maxLines = 1, softWrap = false)
                        Text(last, style = number, maxLines = 1, softWrap = false)
                    }
                    Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text("NEXT CHECK", style = label, maxLines = 1, softWrap = false)
                        Text(next, style = number, maxLines = 1, softWrap = false)
                    }
                }
            }
            Box(Modifier.fillMaxWidth().height(if (p.console) 1.dp else 2.dp).background(if (p.console) p.line else p.rule))
        }
    }
}

/** An identity file: read, or edited with care. */
@Composable
private fun IdentityFile(link: Link, p: Style.Palette, file: JSONObject) {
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
