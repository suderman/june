package net.suderman.june

import android.content.ClipData
import android.content.ClipboardManager
import android.widget.Toast
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableFloatState
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.text.BasicText
import kotlinx.coroutines.launch
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.roundToInt

/*
 * One task's page (board.mjs taskDetail for the boards' facts, desktop/heading.mjs taskPage for the heading itself):
 * the ticket, where every field it shows is the control that changes it; the Task, Dialog and Properties views of the
 * same heading below it, one at a time, each keeping its place; and in Dialog, the reply composer. The ticket folds
 * into one line as a view scrolls away from where it starts, at the scroll's own pace, and unfolds as it comes back.
 * See "Redesign June's Org task detail interface" and "Implement June's Org task detail redesign" in the June project.
 */

/** A handoff the user has yet to confirm: who (its NAME to show), where, and when it starts ("" for now or its
 * schedule). A roster clanker's host is its own (FIXED); a bare harness needs one picked. */
internal data class Handoff(val agent: String, val host: String, val start: String, val name: String = agent, val fixed: Boolean = false)

/** A clanker on the roster that can take a task: its slug (the task's AGENT), name, host and harness. */
internal data class Recruit(val slug: String, val name: String, val host: String, val harness: String)

/** What the page can do: edit the task (with the change that puts it back), take back the last edit, open a link. */
internal class DocketActions(val edit: (String, JSONObject, JSONObject?) -> Unit, val undo: () -> Unit, val open: (String) -> Unit)

/** The view a task last showed, by key, while the app runs: flipping back to a task returns to it. */
internal object LastViews {
    private val views = mutableMapOf<String, String>()
    operator fun get(key: String): String? = views[key]
    operator fun set(key: String, view: String) { views[key] = view }
}

/**
 * Which view a task's page opens on, as desktop/heading.mjs initialView: Dialog for an agent's reply (a notification,
 * June's follow) or a question in "needs you", Task otherwise; a heading without Dialog always opens on Task. A flip
 * back returns to the view it was left on.
 */
internal fun firstView(from: String, hasDialog: Boolean, asked: Boolean, last: String?): String = when {
    !hasDialog -> "task"
    from == "reply" -> "dialog"
    from == "needs" -> if (asked) "dialog" else "task"
    from == "reopen" && last in listOf("task", "dialog", "properties") -> last!!
    else -> "task"
}

/** The back link at the top of a page, a 48 dp target. */
@Composable
internal fun BackLink(text: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    Box(modifier.heightIn(min = 48.dp).semantics { role = Role.Button }.clickable(onClick = onClick).padding(end = 16.dp), contentAlignment = Alignment.CenterStart) {
        Text(if (p.console) "< $text" else "‹  $text", style = p.type.button.copy(color = p.pageInk))
    }
}

/** A ticket's Emacs or Herdr link, drawn as the tab bar draws them; ONHOLD (Herdr) lists every session. */
@Composable
private fun TicketLink(glyph: Glyph, name: String, enabled: Boolean, onClick: () -> Unit, onHold: (() -> Unit)? = null) {
    val p = LocalPalette.current
    Box(
        Modifier.size(48.dp).semantics { role = Role.Button; contentDescription = "Open in $name" }
            .combinedClickable(enabled = enabled, onClick = onClick, onLongClick = onHold).graphicsLayer { alpha = if (enabled) 1f else 0.35f },
        contentAlignment = Alignment.Center,
    ) {
        if (p.console) Text("[${name.lowercase()}]", style = p.type.number.copy(color = p.surfaceInk))
        else Canvas(Modifier.size(24.dp)) { scale(size.width / 24f, pivot = Offset.Zero) { glyph(glyph, p.surfaceInk, p.surface) } }
    }
}

/**
 * The state as a stamp at the ticket's left, where it stays folded or not, as Emacs keeps the keyword first: a plain
 * heading has a dashed one that offers a state. A tap opens the selector.
 */
@Composable
private fun StateStamp(state: String, small: Boolean, enabled: Boolean, onClick: () -> Unit) {
    val p = LocalPalette.current
    Box(
        Modifier.heightIn(min = 48.dp).semantics { role = Role.Button; contentDescription = if (state.isEmpty()) "No state; choose one" else "State $state; change it" }
            .clickable(enabled = enabled, onClick = onClick).padding(end = 4.dp),
        contentAlignment = Alignment.Center,
    ) {
        if (state.isEmpty()) Stamp(if (small) "—" else "＋ STATE", p.muted, on = false, tilt = 0f, big = !small)
        else Stamp(state, p.tone(state), tilt = if (small) 0f else -2.5f, big = !small)
    }
}

/** One of the ticket's stub fields: a small label over its value, the whole a 48 dp target that opens its editor. */
@Composable
private fun StubField(label: String, value: String, set: Boolean, enabled: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val p = LocalPalette.current
    Column(
        modifier.heightIn(min = 48.dp).semantics { role = Role.Button; contentDescription = "$label: ${if (set) value else "not set"}" }
            .clickable(enabled = enabled, onClick = onClick).padding(vertical = 4.dp),
    ) {
        // One line, shrinking at large font scales, so SCHEDULED never breaks mid-word.
        BasicText(
            if (p.console) label.lowercase() else label.uppercase() + if (enabled) " ▾" else "", style = p.type.label.copy(color = p.surfaceMuted), maxLines = 1,
            autoSize = TextAutoSize.StepBased(minFontSize = 8.sp, maxFontSize = p.type.label.fontSize),
        )
        Text(
            if (set) value else if (enabled) "set…" else "—",
            style = p.type.meta.copy(color = if (set) p.surfaceInk else p.surfaceMuted, fontWeight = if (set) FontWeight.Bold else FontWeight.Medium, textDecoration = if (!set && enabled) TextDecoration.Underline else null),
            maxLines = 2, overflow = TextOverflow.Ellipsis,
        )
    }
}

/** The ticket's fold, in pixels folded away, and how far it can go (expanded height less the folded line). */
internal class Fold(val px: MutableFloatState) {
    var range = 0f
    val folded get() = range > 0f && px.floatValue >= range - 0.5f
    val progress get() = if (range <= 0f) 0f else (px.floatValue / range).coerceIn(0f, 1f)
}

/**
 * Scrolling a view folds the ticket at the scroll's pace: moving away from where the view starts folds it before the
 * view moves, and coming back unfolds it once the view is back at its start. Dialog starts at its newest message, at
 * the bottom (REVERSED). It stops where the scroll stops, as paper would.
 */
private class FoldScroll(val fold: Fold, val reversed: Boolean) : NestedScrollConnection {
    override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
        val away = if (reversed) available.y else -available.y
        if (away <= 0f || fold.px.floatValue >= fold.range) return Offset.Zero
        val used = minOf(away, fold.range - fold.px.floatValue)
        fold.px.floatValue += used
        return Offset(0f, if (reversed) used else -used)
    }

    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
        // Dialog reads back by dragging down; past its oldest message that drag stops here, so it never reaches the
        // sheet's pull-to-dismiss. (In Task and Properties a drag down at the top still closes the sheet.)
        if (reversed && available.y > 0f) return available
        val back = if (reversed) -available.y else available.y
        if (back <= 0f || fold.px.floatValue <= 0f) return Offset.Zero
        val used = minOf(back, fold.px.floatValue)
        fold.px.floatValue -= used
        return Offset(0f, if (reversed) -used else used)
    }

    override suspend fun onPostFling(consumed: Velocity, available: Velocity): Velocity =
        if (reversed && available.y > 0f) available else Velocity.Zero
}

/**
 * The ticket, folding: BAND, MAIN (stamp and title), REST (headline, tear and stub) and the folded LINE are measured
 * at full size. The first pixels folded tip REST back under the tear like paper; then the band slides away as MAIN
 * gives way to LINE. Its height is always its full height less what has folded, so it moves with the scroll.
 */
@Composable
private fun FoldingTicket(fold: Fold, band: @Composable () -> Unit, main: @Composable () -> Unit, rest: @Composable () -> Unit, line: @Composable () -> Unit, modifier: Modifier) {
    val px = fold.px.floatValue
    Layout(
        contents = listOf(band, main, rest, line),
        modifier = modifier.clipToBounds(),
    ) { (b, m, r, l), constraints ->
        val loose = constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity)
        val bp = b.map { it.measure(loose) }
        val mp = m.map { it.measure(loose) }
        val rp = r.map { it.measure(loose) }
        val lp = l.map { it.measure(loose) }
        val bh = bp.sumOf { it.height }
        val mh = mp.sumOf { it.height }
        val rh = rp.sumOf { it.height }
        val lh = lp.sumOf { it.height }
        fold.range = (bh + mh + rh - lh).coerceAtLeast(0).toFloat()
        val f = px.coerceIn(0f, fold.range)
        val restGone = minOf(f, rh.toFloat())
        val top = (f - restGone) / maxOf(1f, (bh + mh - lh).toFloat())
        val height = (bh + mh + rh - f).roundToInt().coerceAtLeast(lh)
        // The open ticket fades out over the first half of the last stage and the folded line in over the second, never
        // both at once, so a scroll stopped midway shows one printing, not two. Each is placed only while it shows, so
        // the hidden one never takes a tap meant for the other.
        val out = (1f - top / 0.5f).coerceIn(0f, 1f)
        val into = ((top - 0.5f) / 0.5f).coerceIn(0f, 1f)
        layout(constraints.maxWidth, height) {
            val shift = (-top * bh).roundToInt()
            if (out > 0f) bp.forEach { it.placeWithLayer(0, shift) { alpha = out } }
            if (out > 0f) mp.forEach { it.placeWithLayer(0, bh + shift) { alpha = out } }
            val restY = (bh + mh - (f - restGone)).roundToInt()
            val q = if (rh == 0) 0f else restGone / rh
            rp.forEach {
                it.placeWithLayer(0, restY) {
                    transformOrigin = TransformOrigin(0.5f, 0f)
                    rotationX = -88f * q
                    cameraDistance = 14f * density
                    alpha = 1f - q * q
                }
            }
            if (into > 0f) lp.forEach { it.placeWithLayer(0, 0) { alpha = into } }
        }
    }
}

/** Copy TEXT to the clipboard and say so. */
private fun copy(context: android.content.Context, label: String, text: String) {
    context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText(label, text))
    Toast.makeText(context, "Copied $label", Toast.LENGTH_SHORT).show()
}

@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)
@Composable
internal fun TaskDocket(
    d: JSONObject?, page: JSONObject?, pageNote: String, gone: Boolean, colours: Colours,
    agents: List<String>, clankers: List<Recruit>, hosts: List<String>, defaultHost: String, notice: String, canUndo: Boolean,
    actions: DocketActions, readOnly: Boolean, reply: String, onReply: (String) -> Unit,
    from: String, revision: String, onFlip: (Int) -> Boolean, modifier: Modifier = Modifier,
) {
    val p = LocalPalette.current
    val t = p.type
    val context = LocalContext.current
    if (d == null) {
        Box(modifier.padding(16.dp)) { if (gone) Text("That task is no longer on the boards.", style = t.lettering.copy(color = p.muted)) }
        return
    }
    val key = d.optString("key")
    val state = d.optString("state")
    val locked = d.optBoolean("protected")
    val next = d.optJSONArray("next").strings()
    val busy = d.optBoolean("busy")
    // Handing off (AUTO) is for TODO, EVAL and HOLD; the state stamp offers the rest.
    val assignable = !readOnly && !locked && "AUTO" in next
    val datable = !readOnly && !locked
    val renamable = !readOnly && d.optBoolean("renamable")
    val agent = d.optString("agent")
    val host = d.optString("host")
    val agentName = d.optJSONArray("agents").strings().ifEmpty { listOf(agent) }.filter { it.isNotEmpty() }
        .joinToString(", ") { a -> clankers.firstOrNull { it.slug == a }?.name ?: a }
    val boardDialog = d.optJSONArray("dialog").objects()
    val hasDialog = page?.let { it.opt("dialog") != JSONObject.NULL && it.has("dialog") } ?: boardDialog.isNotEmpty()
    var view by rememberSaveable(key) { mutableStateOf(firstView(from, hasDialog, d.optBoolean("asked"), LastViews[key])) }
    LaunchedEffect(key, view) { LastViews[key] = view }
    val fold = remember(key) { Fold(mutableFloatStateOf(0f)) }
    val scope = rememberCoroutineScope()
    val views = listOf("task", "dialog", "properties")
    val step: (Int) -> Unit = { dir -> view = views[(views.indexOf(view) + dir).coerceIn(0, views.size - 1)] }
    // A sideways swipe under the ticket, or anywhere once it is folded, steps through the views; on the open ticket it
    // flips to the next task (FlipCards), as before.
    val viewDrag = remember { mutableFloatStateOf(0f) }
    val density = LocalDensity.current
    val viewSwipe = Modifier.draggable(
        rememberDraggableState { delta -> viewDrag.floatValue += delta },
        Orientation.Horizontal,
        onDragStopped = { velocity ->
            val far = with(density) { 64.dp.toPx() }
            val dx = viewDrag.floatValue
            viewDrag.floatValue = 0f
            if (dx < -far || velocity < -1500f) step(1) else if (dx > far || velocity > 1500f) step(-1)
        },
    )
    // Keys: h and l (or the arrows) step views when the reading area has focus or the ticket is folded, else flip tasks.
    var contentFocused by remember { mutableStateOf(false) }
    // While a text field has focus, keys are its words, never navigation.
    var typing by remember { mutableStateOf(false) }
    // Writing a reply with the keyboard up folds the ticket, so the conversation keeps the room it needs on a phone;
    // scrolling back to the newest message unfolds it as usual.
    var composing by remember { mutableStateOf(false) }
    // A reply that was refused comes back to the composer, so the words are not lost.
    var sent by remember(key) { mutableStateOf("") }
    LaunchedEffect(notice, sent) {
        if (sent.isNotEmpty() && notice.isNotEmpty() && notice != "saved") {
            if (reply.isBlank()) onReply(sent)
            sent = ""
        } else if (notice == "saved") sent = ""
    }
    val keyboard = WindowInsets.isImeVisible
    LaunchedEffect(composing && keyboard) {
        if (composing && keyboard && fold.range > 0f && !fold.folded) {
            androidx.compose.animation.core.animate(fold.px.floatValue, fold.range) { v, _ -> fold.px.floatValue = v }
        }
    }
    val focus = remember { FocusRequester() }
    LaunchedEffect(key) { runCatching { focus.requestFocus() } }

    // Which editor is open: "state", "assign", "schedule", "deadline", "handoff", "sessions", "done", or "".
    var editor by remember(key) { mutableStateOf("") }
    var handoff by remember(key) { mutableStateOf<Handoff?>(null) }
    var renaming by remember(key) { mutableStateOf(false) }
    var title by remember(key) { mutableStateOf("") }
    val edit: (JSONObject, JSONObject?) -> Unit = { change, undo -> actions.edit(key, change, undo) }
    val stateUndo = JSONObject().put("action", "state").put("state", state).put("undo", true)
    val setState: (String) -> Unit = { s ->
        editor = ""
        val requeue = if (state == "AUTO" && agent.isNotEmpty() && host.isNotEmpty() && (s == "TODO" || s == "HOLD")) JSONObject().put("action", "assign").put("agent", agent).put("host", host) else null
        edit(JSONObject().put("action", "state").put("state", s), if (state == "AUTO") requeue else stateUndo)
    }

    Box(
        modifier.fillMaxSize().focusRequester(focus).focusable().onPreviewKeyEvent { e ->
            if (typing || e.type != KeyEventType.KeyDown || e.isCtrlPressed || e.isAltPressed || e.isMetaPressed) return@onPreviewKeyEvent false
            val dir = when (e.key) { Key.H, Key.DirectionLeft -> -1; Key.L, Key.DirectionRight -> 1; else -> return@onPreviewKeyEvent false }
            if (contentFocused || fold.folded) step(dir) else onFlip(dir)
            true
        },
    ) {
        Column(Modifier.fillMaxSize()) {
            val project = d.optString("project").ifEmpty { "Task" }
            val tags = page?.optJSONArray("tags").strings()
            val docket = d.optString("docket")
            val id = d.optString("id").ifEmpty { page?.optJSONArray("properties").objects().firstOrNull { it.optString("name") == "ID" }?.optString("value") ?: "" }
            val sessions = page?.optJSONArray("sessions").objects().map { it.optString("link") }.ifEmpty { listOfNotNull(d.optString("herdr").takeIf { it.isNotEmpty() && it != "null" }) }
            val emacs = d.optString("emacs").takeIf { it.isNotEmpty() && it != "null" }
            val herdr = sessions.lastOrNull()
            val links: @Composable () -> Unit = {
                TicketLink(Glyph.Editor, "Emacs", emacs != null, { emacs?.let(actions.open) })
                TicketLink(Glyph.Terminal, "Herdr", herdr != null, { herdr?.let(actions.open) }, onHold = if (sessions.size > 1) ({ editor = "sessions" }) else null)
            }
            val ticketSwipe = if (fold.folded) viewSwipe else Modifier
            FoldingTicket(
                fold,
                band = {
                    Band("$project${if (tags.isNotEmpty()) " · " + tags.joinToString(" ") else ""}", "") {
                        // The short number copies the whole ID, for links and Emacs.
                        Text(
                            if (p.console) docket else "№ $docket",
                            Modifier.heightIn(min = 48.dp).semantics { role = Role.Button; contentDescription = "Copy the task's ID" }
                                .clickable {
                                    if (id.isNotEmpty()) copy(context, "ID", id)
                                    else Toast.makeText(context, "No ID yet; Emacs or the dispatcher gives it one", Toast.LENGTH_SHORT).show()
                                }.padding(horizontal = 8.dp, vertical = 14.dp),
                            style = t.number.copy(color = p.surfaceMuted),
                        )
                        links()
                    }
                },
                main = {
                    Row(Modifier.fillMaxWidth().padding(start = 10.dp, end = 12.dp, top = 10.dp, bottom = 6.dp), verticalAlignment = Alignment.Top) {
                        StateStamp(state, small = false, enabled = !readOnly && !busy) { editor = "state" }
                        Column(Modifier.weight(1f).padding(start = 6.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            val path = d.optString("path")
                            if (path.isNotEmpty()) Text(path, style = t.meta.copy(color = p.surfaceMuted), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (renaming) {
                                val save = {
                                    val words = title.replace(Regex("\\s*\\n\\s*"), " ").trim()
                                    if (words.isNotEmpty() && words != d.optString("title")) edit(JSONObject().put("action", "title").put("title", words), null)
                                    renaming = false
                                }
                                BasicTextField(
                                    title, { title = it.replace("\n", "") }, Modifier.fillMaxWidth().padding(top = 4.dp).onFocusChanged { typing = it.isFocused },
                                    textStyle = t.title.copy(color = p.surfaceInk), cursorBrush = SolidColor(p.surfaceInk),
                                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { save() }),
                                    decorationBox = { inner -> Box(Modifier.fillMaxWidth().background(p.rule.copy(alpha = 0.2f), p.corner(4.dp)).padding(6.dp)) { inner() } },
                                )
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    PressTab("Save", save, kind = Press.Primary, small = true)
                                    PressTab("Cancel", { renaming = false }, kind = Press.Quiet, small = true)
                                }
                            } else Text(
                                d.optString("title") + if (renamable) "\u00A0\u00A0✎" else "", style = t.title.copy(color = p.surfaceInk),
                                modifier = if (renamable) Modifier.semantics { role = Role.Button; contentDescription = "Edit the title" }.clickable { renaming = true; title = d.optString("title") } else Modifier,
                            )
                        }
                    }
                },
                rest = {
                    Column {
                        val headline = d.optString("headline")
                        if (headline.isNotEmpty()) Text("“$headline”", Modifier.padding(start = 14.dp, end = 14.dp, bottom = 4.dp), style = t.lettering.copy(color = p.surfaceInk.copy(alpha = 0.85f)), maxLines = 3, overflow = TextOverflow.Ellipsis)
                        Perforation(Modifier.padding(top = 4.dp))
                        Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            StubField("Assigned", if (host.isNotEmpty()) "$agentName · $host" else agentName, agentName.isNotEmpty(), assignable || (!readOnly && agentName.isNotEmpty()), Modifier.weight(1.2f)) { editor = "assign" }
                            StubField("Scheduled", d.optString("scheduledLabel"), d.optBoolean("hasScheduled"), datable, Modifier.weight(1f)) { editor = "schedule" }
                            StubField("Due", d.optString("deadlineLabel"), d.optBoolean("hasDeadline"), datable, Modifier.weight(1f)) { editor = "deadline" }
                        }
                    }
                },
                line = {
                    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        StateStamp(state, small = true, enabled = !readOnly && !busy) { editor = "state" }
                        Column(
                            Modifier.weight(1f).heightIn(min = 48.dp).semantics { role = Role.Button; contentDescription = "Unfold the ticket" }
                                .clickable { scope.launch { Animatable(fold.px.floatValue).animateTo(0f, tween(220, easing = FastOutSlowInEasing)) { fold.px.floatValue = value } } }
                                .padding(start = 4.dp, top = 6.dp, bottom = 6.dp),
                            verticalArrangement = Arrangement.Center,
                        ) {
                            Text(d.optString("title"), style = t.row.copy(color = p.surfaceInk), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            val due = d.optString("deadlineLabel").let { if (it.isEmpty()) "" else "due $it" }
                            Text(listOf(if (host.isNotEmpty() && agentName.isNotEmpty()) "$agentName · $host" else agentName, due).filter { it.isNotEmpty() }.joinToString(" · ").ifEmpty { project }, style = t.meta.copy(color = p.surfaceMuted), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        links()
                    }
                },
                modifier = Modifier.padding(horizontal = 12.dp).padding(top = 2.dp, bottom = 6.dp).fillMaxWidth().inked(lift = 3.dp).then(ticketSwipe),
            )
            // The state selector, beside the stamp: the current state marked, the moves from it, and a handoff for AUTO.
            Box(Modifier.padding(start = 12.dp)) {
                DropdownMenu(
                    editor == "state", { editor = "" }, containerColor = p.surface, shape = p.corner(6.dp),
                    border = BorderStroke(if (p.console) 1.dp else 2.dp, p.line),
                ) {
                    Column(Modifier.padding(horizontal = 12.dp, vertical = 4.dp).width(232.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(if (p.console) "move to:" else "MOVE TO", style = t.label.copy(color = p.surfaceMuted))
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            if (state.isNotEmpty()) Stamp(state, p.tone(state), Modifier.semantics { selected = true; contentDescription = "$state, now" }, on = true, tilt = 0f) { editor = "" }
                            for (s in next) when (s) {
                                "AUTO" -> if (assignable) Stamp("AUTO…", p.tone("AUTO"), on = false, tilt = 0f) { editor = "assign" }
                                "" -> Stamp("NO STATE", p.muted, on = false, tilt = 0f) { setState("") }
                                "DONE" -> Stamp("DONE", p.tone("DONE"), on = false, tilt = 0f) { if (reply.isNotBlank() && hasDialog) editor = "done" else setState("DONE") }
                                else -> Stamp(s, p.tone(s), on = false, tilt = 0f) { setState(s) }
                            }
                        }
                        Text(
                            when {
                                locked -> "${d.optString("file")} is rebuilt by another program, so only TODO and DONE are set here."
                                state.isEmpty() -> "A plain heading. A state puts it on your lists; NO STATE takes it off again."
                                state == "AUTO" -> "Queued. To change who runs it, move it to TODO first."
                                state == "PROG" -> "Running. Moving it does not stop the worker."
                                else -> "AUTO hands it to a clanker, so it goes through Assigned."
                            },
                            style = t.meta.copy(color = p.surfaceMuted),
                        )
                    }
                }
            }
            if (!readOnly && (busy || notice.isNotEmpty() || pageNote.startsWith("error") || page?.optBoolean("stale") == true)) Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
            ) {
                val text = when {
                    busy -> "saving…"
                    notice.isNotEmpty() -> notice
                    pageNote.startsWith("error") -> pageNote.removePrefix("error: ")
                    else -> "changed elsewhere; showing the newest"
                }
                Text(text, Modifier.weight(1f, fill = false), style = t.meta.copy(color = if (busy || text == "saved" || text.startsWith("changed")) p.muted else p.accent, fontWeight = FontWeight.Bold), maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (!busy && text == "saved" && canUndo) Text("undo", style = t.button.copy(color = p.pageInk, textDecoration = TextDecoration.Underline), modifier = Modifier.heightIn(min = 48.dp).clickable(onClick = actions.undo).padding(horizontal = 8.dp, vertical = 14.dp))
            }

            // The views of the heading in the boards' sections bar (SectionBar), as the lower selectors draw theirs: lowercase
            // names with their counts, the fill sliding to the one showing, and a question waiting marked on dialog.
            val dialogCount = page?.optJSONArray("dialog")?.length() ?: boardDialog.size
            val propCount = page?.optJSONArray("properties")?.length()
            val labels = views.map { v ->
                when (v) {
                    "task" -> "task"
                    "dialog" -> if (hasDialog) "dialog $dialogCount" else "dialog"
                    else -> if (propCount != null) "properties $propCount" else "properties"
                }
            }
            val at by androidx.compose.animation.core.animateFloatAsState(views.indexOf(view).toFloat(), tween(260, easing = FastOutSlowInEasing), label = "view")
            SectionBar(
                labels, at, p, badges = if (d.optBoolean("asked")) mapOf(1 to 1) else emptyMap(),
                modifier = Modifier.padding(horizontal = 12.dp).then(viewSwipe), fit = true,
            ) { i -> view = views[i] }

            // The selected view alone, scrolling under the ticket, each keeping its own place.
            val taskList = rememberSaveable(key, saver = LazyListState.Saver) { LazyListState() }
            val dialogList = rememberSaveable(key + "|dialog", saver = LazyListState.Saver) { LazyListState() }
            val propList = rememberSaveable(key + "|props", saver = LazyListState.Saver) { LazyListState() }
            // Dialog's thread reads up from the newest at the bottom; an empty one is a plain page from the top, so it
            // folds as Task and Properties do. (Empty as DialogView finds it: no thread and no boards' copy.)
            val emptyDialog = page?.optJSONArray("thread").objects().isEmpty() && d.optJSONArray("dialog").objects().isEmpty()
            val reversed = view == "dialog" && !emptyDialog
            val scroll = remember(fold, reversed) { FoldScroll(fold, reversed) }
            val composer: (@Composable () -> Unit)? = if (readOnly || locked) null else ({
                Composer(
                    reply, onReply, hasDialog, assignable, agentName.ifEmpty { agent }, host.ifEmpty { defaultHost },
                    asks = d.optBoolean("asked"), busy = busy, onFocus = { typing = it; composing = it },
                    send = { resume ->
                        if (reply.isNotBlank()) {
                            val change = JSONObject().put("action", "reply").put("text", reply.trim())
                            if (resume) change.put("resume", true)
                            edit(change, null)
                            sent = reply.trim()
                            onReply("")
                        }
                    },
                )
            })
            Box(
                Modifier.weight(1f).fillMaxWidth().then(viewSwipe).nestedScroll(scroll)
                    .onFocusChanged { contentFocused = it.hasFocus }
                    .graphicsLayer { translationX = viewDrag.floatValue * 0.35f },
            ) {
                androidx.compose.animation.AnimatedContent(
                    view, Modifier.fillMaxSize(),
                    transitionSpec = {
                        val dir = if (views.indexOf(targetState) > views.indexOf(initialState)) 1 else -1
                        val move = tween<androidx.compose.ui.unit.IntOffset>(260, easing = FastOutSlowInEasing)
                        (androidx.compose.animation.slideInHorizontally(move) { it * dir / 3 } + androidx.compose.animation.fadeIn(tween(220))) togetherWith
                            (androidx.compose.animation.slideOutHorizontally(move) { -it * dir / 3 } + androidx.compose.animation.fadeOut(tween(160)))
                    },
                    label = "views",
                ) { shown ->
                    when {
                        page == null && pageNote != "unsupported" && shown != "dialog" -> Text(
                            if (pageNote.startsWith("error")) "Couldn't read the heading: ${pageNote.removePrefix("error: ")}" else "Reading the heading…",
                            Modifier.padding(20.dp), style = t.meta.copy(color = p.muted),
                        )
                        shown == "task" -> TaskView(page, d, taskList, key, revision, readOnly || locked, actions, edit)
                        shown == "dialog" -> DialogView(page, d, dialogList, colours, actions.open, composer)
                        else -> PropertiesView(page, key, propList) { name, value -> copy(context, name, value) }
                    }
                }
            }
        }
    }

    // The editors the ticket's fields open.
    if (editor == "done") AlertDialog(
        onDismissRequest = { editor = "" },
        title = { Text("Close it with your reply?") },
        text = { Text("Your unsent reply is still in Dialog's composer.") },
        confirmButton = {
            TextButton({
                editor = ""
                edit(JSONObject().put("action", "reply").put("text", reply.trim()).put("close", true), null)
                sent = reply.trim()
                onReply("")
            }) { Text("Send it and close") }
        },
        dismissButton = { TextButton({ setState("DONE") }) { Text("Close, keep the draft") } },
    )
    if (editor == "schedule" || editor == "deadline" || editor == "handoff") WhenDialogs(
        title = when (editor) { "deadline" -> "Due"; "handoff" -> "Start at"; else -> if (d.optBoolean("repeats")) "Scheduled, keeping its repeat" else "Scheduled" },
        start = d.optJSONObject(if (editor == "deadline") "deadline" else "scheduled") ?: JSONObject(),
        canClear = editor != "handoff" && d.optBoolean(if (editor == "deadline") "hasDeadline" else "hasScheduled"),
        onPicked = { at ->
            if (editor == "handoff") { handoff = handoff?.copy(start = at); editor = "assign" }
            else { edit(JSONObject().put("action", editor).put("when", at), null); editor = "" }
        },
        onClear = { edit(JSONObject().put("action", editor).put("when", "none"), null); editor = "" },
        onDismiss = { editor = if (editor == "handoff") "assign" else "" },
    )
    if (editor == "assign" || editor == "sessions") {
        val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet({ editor = ""; handoff = null }, sheetState = sheet, containerColor = p.page, contentColor = p.pageInk) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (editor == "sessions") {
                    Text(if (p.console) "sessions:" else "SESSIONS, NEWEST FIRST", style = t.label.copy(color = p.muted))
                    for (s in page?.optJSONArray("sessions").objects().reversed()) {
                        val label = s.optString("label").ifEmpty { "${s.optString("harness")}@${s.optString("host")}" }
                        FieldRow(label, onClick = { editor = ""; actions.open(s.optString("link")) }) { FieldValue(s.optString("started").ifEmpty { s.optString("host") }, muted = true) }
                    }
                } else AssignSheet(
                    d, agentName, host, assignable, clankers, agents, hosts, defaultHost, colours, handoff,
                    pick = { handoff = it }, later = { editor = "handoff" },
                    confirm = { held ->
                        val change = JSONObject().put("action", "assign").put("agent", held.agent)
                        if (held.host.isNotEmpty()) change.put("host", held.host)
                        if (held.start.isNotEmpty()) change.put("when", held.start)
                        handoff = null
                        editor = ""
                        edit(change, if (state.isNotEmpty() && state != "AUTO") stateUndo else null)
                    },
                )
            }
        }
    }
}

/**
 * Assigned, opened from the ticket: who has it now, the roster's clankers (each on its own host) and the nameless
 * harnesses (a host picked), and a handoff confirmed before anything is queued, now or from a start time. A task that
 * cannot be handed off (running, queued, done) says how it can.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AssignSheet(
    d: JSONObject, agentName: String, host: String, assignable: Boolean, clankers: List<Recruit>, agents: List<String>, hosts: List<String>,
    defaultHost: String, colours: Colours, held: Handoff?, pick: (Handoff?) -> Unit, later: () -> Unit, confirm: (Handoff) -> Unit,
) {
    val p = LocalPalette.current
    val t = p.type
    Text(if (agentName.isEmpty()) "Assigned · nobody yet" else "Assigned · now $agentName${if (host.isNotEmpty()) " on $host" else ""}", style = t.title.copy(color = p.pageInk))
    if (!assignable) {
        Text(
            when (d.optString("state")) {
                "AUTO" -> "Queued for its clanker. To hand it to another, move it to TODO first; its schedule stays."
                "PROG" -> "Running now. It changes hands once it stops: wait for EVAL, or move it to HOLD."
                "DONE" -> "Done. Move it back to TODO to hand it on."
                "" -> "A plain heading. Give it a state first: TODO, then a clanker."
                else -> "This task can't be handed to a clanker from here."
            },
            style = t.body.copy(color = p.muted),
        )
        return
    }
    if (held == null) {
        Text(if (p.console) "clankers:" else "CLANKERS", style = t.label.copy(color = p.muted))
        for (c in clankers) Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp).inked(lift = 2.dp)
                .semantics { role = Role.Button; selected = c.slug == d.optString("agent") }
                .clickable { pick(Handoff(c.slug, c.host, "", c.name, fixed = true)) }.padding(horizontal = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Clanker(c.harness, colours, 36, claws = false)
            Column(Modifier.weight(1f).padding(start = 10.dp)) {
                Text(c.name, style = t.row.copy(color = p.surfaceInk))
                Text("${c.harness} · ${c.host}", style = t.meta.copy(color = p.surfaceMuted))
            }
            if (c.slug == d.optString("agent")) Stamp("NOW", p.tone("AUTO"), tilt = 0f)
        }
        Text(if (p.console) "nameless:" else "NAMELESS HARNESS", style = t.label.copy(color = p.muted))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (a in agents) Stamp(a, colours.frame(a, p), on = false, tilt = 0f) { pick(Handoff(a, host.ifEmpty { defaultHost }, "")) }
        }
        return
    }
    val starts = d.optString("starts")
    val start = if (held.start.isNotEmpty()) held.start.replace("T", " ") else if (starts == "now") "now" else "at its schedule, $starts"
    Text("Hand to ${held.name} on ${held.host.ifEmpty { "its host" }}, starting $start?", style = t.row.copy(color = p.pageInk))
    Text("This queues it for the dispatcher; nothing runs until you confirm.", style = t.meta.copy(color = p.muted))
    if (!held.fixed && hosts.size > 1) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("on", Modifier.padding(top = 9.dp, end = 4.dp), style = t.label.copy(color = p.muted))
        for (h in hosts) Stamp(h, p.line, on = h == held.host, tilt = 0f) { pick(held.copy(host = h)) }
    }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        PressTab(if (held.start.isEmpty() && starts == "now") "Hand off now" else "Hand off", { confirm(held) }, kind = Press.Primary)
        PressTab(if (held.start.isNotEmpty()) "Change start" else "Start later…", later)
        PressTab("Back", { pick(null) }, kind = Press.Quiet)
    }
}

/** The Task view: the heading's own text, then its sections in order and nesting, each folding; checklists tick. */
@Composable
private fun TaskView(page: JSONObject?, d: JSONObject, list: LazyListState, key: String, revision: String, readOnly: Boolean, actions: DocketActions, edit: (JSONObject, JSONObject?) -> Unit) {
    val p = LocalPalette.current
    val t = p.type
    var closed by rememberSaveable(key + "|closed") { mutableStateOf("") }
    val isOpen = { k: String -> k !in closed.split(',') }
    val toggle = { k: String -> closed = if (isOpen(k)) "$closed,$k" else closed.split(',').filter { it != k && it.isNotEmpty() }.joinToString(",") }
    val tick: ((Tick) -> Unit)? = if (readOnly || revision.isEmpty()) null else { x ->
        edit(JSONObject().put("action", "checkbox").put("line", x.line).put("text", x.text).put("checked", x.checked).put("revision", revision), null)
    }
    // The sections flattened in reading order, with their depth, under the ones open.
    data class Row(val section: JSONObject, val depth: Int)
    val rows = mutableListOf<Row>()
    fun walk(s: JSONObject, depth: Int) {
        rows.add(Row(s, depth))
        if (isOpen(s.optString("key"))) for (c in s.optJSONArray("children").objects()) walk(c, depth + 1)
    }
    val sections = page?.optJSONArray("sections").objects()
    sections.forEach { walk(it, 0) }
    LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp, vertical = 8.dp)) {
        val body = page?.optJSONArray("body").objects()
        val planning = page?.optJSONObject("planning")
        if (sections.isNotEmpty() || (page?.optInt("all") ?: 0) > 0) item(key = "tools") {
            Row(Modifier.fillMaxWidth().heightIn(min = 40.dp), verticalAlignment = Alignment.CenterVertically) {
                val all = page?.optInt("all") ?: 0
                val counts = listOfNotNull(
                    if (sections.isNotEmpty()) "${sections.size} section${if (sections.size == 1) "" else "s"}" else null,
                    if (all > 0) "${page?.optInt("done")} of $all checked" else null,
                )
                Text(counts.joinToString(" · "), Modifier.weight(1f), style = t.meta.copy(color = p.muted))
                if (sections.isNotEmpty()) {
                    val anyOpen = rows.any { isOpen(it.section.optString("key")) }
                    Text(if (anyOpen) "Fold all" else "Open all", Modifier.heightIn(min = 44.dp).semantics { role = Role.Button }.clickable {
                        closed = if (anyOpen) buildList { fun all(s: JSONObject) { add(s.optString("key")); s.optJSONArray("children").objects().forEach(::all) }; sections.forEach(::all) }.joinToString(",") else ""
                    }.padding(horizontal = 4.dp, vertical = 12.dp), style = t.label.copy(color = p.pageInk, textDecoration = TextDecoration.Underline))
                }
            }
        }
        if (body.isNotEmpty()) item(key = "body") { Box(Modifier.padding(vertical = 6.dp)) { OrgBlocks(body, p.pageInk, p.muted, t.body, actions.open, tick) } }
        if (body.isEmpty() && sections.isEmpty()) item(key = "empty") {
            Text(
                if (page == null) "The heading's text needs a newer June on the computer; the ticket above still works." else "Nothing under this heading yet. Emacs is where to write it; the ticket above sets its state and dates.",
                Modifier.padding(vertical = 12.dp), style = t.lettering.copy(color = p.muted),
            )
        }
        items(rows, key = { "s|" + it.section.optString("key") }) { r ->
            val s = r.section
            val open = isOpen(s.optString("key"))
            Column(Modifier.fillMaxWidth().padding(top = if (r.depth == 0) 6.dp else 0.dp)) {
                if (r.depth == 0) Box(Modifier.fillMaxWidth().height(1.5.dp).background(p.rule))
                SectionHead(s.optString("label").ifEmpty { s.optString("title") }, s.optString("state"), r.depth, open, s.optInt("done"), s.optInt("all")) { toggle(s.optString("key")) }
                if (open) Box(Modifier.padding(start = (14 * r.depth + 20).dp, bottom = 6.dp)) {
                    if (s.optString("title") == "Sessions") SessionList(s, actions.open)
                    else OrgBlocks(s.optJSONArray("blocks").objects(), p.pageInk, p.muted, t.body, actions.open, tick)
                }
            }
        }
        if (planning != null && planning.length() > 0) item(key = "planning") {
            // In words (heading.mjs planningLabels); the Org text is in Properties.
            val words = page.optJSONObject("planningLabels")
            Column(Modifier.padding(top = 12.dp)) {
                for (k in planning.keys()) Text(
                    "${PlanningNames[k] ?: k} ${words?.optString(k)?.ifEmpty { null } ?: planning.optString(k)}",
                    style = t.meta.copy(color = p.muted),
                )
            }
        }
        item(key = "foot") { ViewFoot() }
    }
}

/** A Sessions section's links as tappable rows, newest last as Org keeps them. */
@Composable
private fun SessionList(s: JSONObject, open: (String) -> Unit) {
    val p = LocalPalette.current
    val links = s.optJSONArray("blocks").objects().flatMap { b -> b.optJSONArray("items").objects() }.flatMap { it.optJSONArray("runs").objects() }.filter { it.optString("kind") == "link" }
    if (links.isEmpty()) { OrgBlocks(s.optJSONArray("blocks").objects(), p.pageInk, p.muted, p.type.body, open, null); return }
    Column {
        for (l in links) Row(
            Modifier.fillMaxWidth().heightIn(min = 44.dp).semantics { role = Role.Button }.clickable { open(l.optString("target")) },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("▸", Modifier.width(18.dp), style = p.type.row.copy(color = p.muted))
            Text(l.optString("text"), style = p.type.number.copy(color = p.pageInk, textDecoration = TextDecoration.Underline), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/**
 * The Dialog view: the thread, newest at the bottom where it opens, read back by scrolling up; the question the task
 * asks marked. Without the heading's text (an older June), the boards' Dialog entries stand in, without notices.
 */
@Composable
private fun DialogView(page: JSONObject?, d: JSONObject, list: LazyListState, colours: Colours, open: (String) -> Unit, composer: (@Composable () -> Unit)?) {
    val p = LocalPalette.current
    val thread = page?.optJSONArray("thread").objects().ifEmpty {
        // The boards' copy: the same entries without notices or grouping.
        d.optJSONArray("dialog").objects().mapIndexed { i, e ->
            val kind = e.optString("kind")
            JSONObject().put("kind", "message").put("key", e.optString("key")).put("text", e.optString("text")).put("at", "").put("first", true).put("last", true)
                .put("who", JSONObject().put("kind", if (kind == "dispatcher") "agent" else kind).put("name", e.optString("who")).put("harness", d.optString("harness")))
                .put("blocks", org.json.JSONArray().put(JSONObject().put("kind", "para").put("runs", org.json.JSONArray().put(JSONObject().put("kind", "text").put("text", e.optString("text"))))))
                .put("words", e.optString("text").split(Regex("\\s+")).size).also { if (i < 0) it.remove("x") }
        }
    }
    if (thread.isEmpty()) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 8.dp)) {
            Column(Modifier.fillMaxWidth().padding(12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(if (p.console) "-- no dialog --" else "No conversation yet", style = p.type.title.copy(color = p.pageInk))
                Text((if (composer != null) "Write below to start one. " else "") + "Dialog is added to the heading only when you send.", Modifier.padding(top = 8.dp), style = p.type.body.copy(color = p.muted))
            }
            composer?.invoke()
        }
        return
    }
    // The question the task asks: the newest agent message when it is at EVAL with ASKED.
    val asks = if (d.optBoolean("asked")) thread.lastOrNull { it.optString("kind") == "message" && it.optJSONObject("who")?.optString("kind") == "agent" } else null
    // A new message (a reply sent here, or one written elsewhere) comes into view when the reader is at the newest.
    // So does the user's own reply, wherever they had scrolled.
    LaunchedEffect(thread.size) {
        val mine = thread.lastOrNull { it.optString("kind") == "message" }?.optJSONObject("who")?.optString("kind") == "user"
        if (list.firstVisibleItemIndex <= 3 || mine) list.animateScrollToItem(0)
    }
    LazyColumn(Modifier.fillMaxSize(), state = list, reverseLayout = true, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 12.dp, vertical = 8.dp)) {
        // Each item's own key (heading.mjs gives every one); a repeat, which would crash the list, gets a suffix.
        val keys = HashMap<String, Int>()
        val keyed = thread.reversed().map { item ->
            val k = item.optString("kind") + "|" + item.optString("key")
            val n = keys.merge(k, 1, Int::plus)!!
            (if (n > 1) "$k#$n" else k) to item
        }
        // The reply composer at the newest end, reached by scrolling like the messages above it.
        if (composer != null) item(key = "composer") { composer() }
        items(keyed, key = { it.first }) { (_, item) ->
            when (item.optString("kind")) {
                "day" -> DaySeparator(item.optString("day"))
                "event" -> ThreadNotice(item)
                else -> ThreadMessage(item, colours, item === asks, open)
            }
        }
    }
}

/** Planning keywords as the Task view words them. */
private val PlanningNames = mapOf("scheduled" to "Scheduled", "deadline" to "Due", "closed" to "Closed")

/** The Properties view: the drawer as it is, grouped by what each property is for; planning lines first. */
@Composable
private fun PropertiesView(page: JSONObject?, owner: String, list: LazyListState, onCopy: (String, String) -> Unit) {
    val p = LocalPalette.current
    val t = p.type
    val props = page?.optJSONArray("properties").objects()
    LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        val planning = page?.optJSONObject("planning")
        if (planning != null && planning.length() > 0) item(key = "planning") {
            Column(Modifier.fillMaxWidth().inked(lift = 2.dp).padding(vertical = 4.dp)) {
                val words = page.optJSONObject("planningLabels")
                for (k in planning.keys()) PropertyRow(JSONObject().put("name", k.uppercase()).put("value", planning.optString(k)).put("label", words?.optString(k) ?: "").put("group", "ticket"), owner, onCopy)
            }
        }
        if (props.isEmpty()) item(key = "none") { Text("This heading has no properties drawer.", Modifier.padding(8.dp), style = t.lettering.copy(color = p.muted)) }
        for ((group, words) in PropertyGroups) {
            val these = props.filter { it.optString("group") == group }
            if (these.isEmpty()) continue
            item(key = "g|$group") {
                Column {
                    SectionRule(words.first.uppercase() + " · ${these.size}")
                    Text(words.second, Modifier.padding(bottom = 6.dp), style = t.meta.copy(color = p.muted))
                    Column(Modifier.fillMaxWidth().inked(lift = 2.dp).padding(vertical = 4.dp)) {
                        these.forEachIndexed { i, prop ->
                            if (i > 0) Box(Modifier.padding(horizontal = 12.dp).fillMaxWidth().height(1.dp).background(p.rule.copy(alpha = 0.5f)))
                            PropertyRow(prop, owner, onCopy)
                        }
                    }
                }
            }
        }
        item(key = "foot") { ViewFoot() }
    }
}

/**
 * The reply composer, at the end of Dialog's scroll after the newest message: a pad that grows to six lines, Send for a reply that runs
 * nothing, and "Reply & resume" when the task can go back to its clanker, which says what it will do. The draft is the
 * page's, kept across views. A tap sends once: the draft clears as it goes.
 */
@Composable
private fun Composer(text: String, onText: (String) -> Unit, hasDialog: Boolean, resumable: Boolean, agent: String, host: String, asks: Boolean, busy: Boolean, onFocus: (Boolean) -> Unit, send: (Boolean) -> Unit) {
    val p = LocalPalette.current
    val t = p.type
    // One send at a time: while the last is saving, the buttons wait, and a refused one comes back to the field.
    val ready = text.isNotBlank() && !busy
    Column(Modifier.fillMaxWidth().padding(top = 10.dp, bottom = 4.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.Bottom) {
            BasicTextField(
                text, onText, Modifier.weight(1f).heightIn(min = 48.dp, max = 152.dp).onFocusChanged { onFocus(it.isFocused) }, textStyle = t.body.copy(color = p.surfaceInk), cursorBrush = SolidColor(p.surfaceInk),
                decorationBox = { inner ->
                    Box(Modifier.fillMaxWidth().inked(p.corner(8.dp), lift = 0.dp, width = 1.75.dp).padding(horizontal = 12.dp, vertical = 12.dp)) {
                        if (text.isEmpty()) Text(if (asks) "Answer $agent" else if (hasDialog) "Reply in Dialog" else "Start the conversation", style = t.body.copy(color = p.surfaceMuted))
                        inner()
                    }
                },
            )
            Box(
                Modifier.padding(start = 8.dp).size(48.dp).background(if (ready) p.surfaceInk else p.rule, p.corner(24.dp))
                    .semantics { role = Role.Button; contentDescription = "Send without resuming" }.clickable(enabled = ready) { send(false) },
                contentAlignment = Alignment.Center,
            ) { Text(if (p.console) ">" else "➤", style = t.button.copy(color = p.surface)) }
        }
        // Resuming is offered once there is something to send with it.
        // Resuming needs someone to hand it back to.
        if (resumable && hasDialog && text.isNotBlank() && agent.isNotBlank()) Row(verticalAlignment = Alignment.CenterVertically) {
            PressTab("Reply & resume", { send(true) }, enabled = ready, small = true)
            Text("Sends, then hands it back to $agent" + (if (host.isNotBlank()) " on $host." else "."), Modifier.padding(start = 10.dp).weight(1f), style = t.meta.copy(color = p.muted), maxLines = 2)
        }
    }
}

/** A date, and a time only when asked for, for a task's SCHEDULED, DEADLINE or a handoff's start: "YYYY-MM-DD" or
 * "YYYY-MM-DD HH:MM", which org-edit reads. START is board.mjs pickerStart's { date, time }. Set on the date sends the
 * day with START's time, or none when it has none, so a new day adds no time; org-edit keeps the stamp's range end
 * and cookies. Time… goes on to pick a time. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun WhenDialogs(title: String, start: JSONObject, canClear: Boolean, onPicked: (String) -> Unit, onClear: () -> Unit, onDismiss: () -> Unit) {
    val first = runCatching { java.time.LocalDate.parse(start.optString("date")) }.getOrElse { java.time.LocalDate.now() }
    val dateState = rememberDatePickerState(initialSelectedDateMillis = first.atStartOfDay(java.time.ZoneOffset.UTC).toInstant().toEpochMilli())
    var date by remember { mutableStateOf<String?>(null) }
    val chosen = date
    if (chosen == null) {
        DatePickerDialog(
            onDismissRequest = onDismiss,
            confirmButton = {
                val picked = { dateState.selectedDateMillis?.let { java.time.Instant.ofEpochMilli(it).atZone(java.time.ZoneOffset.UTC).toLocalDate().toString() } }
                Row {
                    TextButton({ picked()?.let { date = it } }) { Text("Time…") }
                    TextButton({ picked()?.let { day -> onPicked(start.optString("time").let { if (it.isEmpty()) day else "$day $it" }) } }) { Text("Set") }
                }
            },
            dismissButton = {
                Row {
                    if (canClear) TextButton(onClear) { Text("Clear") }
                    TextButton(onDismiss) { Text("Cancel") }
                }
            },
        ) { DatePicker(dateState, title = { Text(title, Modifier.padding(start = 24.dp, top = 16.dp)) }) }
    } else {
        val time = start.optString("time").split(":")
        val timeState = rememberTimePickerState(initialHour = time.getOrNull(0)?.toIntOrNull() ?: 9, initialMinute = time.getOrNull(1)?.toIntOrNull() ?: 0, is24Hour = false)
        AlertDialog(
            onDismissRequest = onDismiss,
            title = { Text("$title, $chosen") },
            text = { TimePicker(timeState) },
            confirmButton = { TextButton({ onPicked("$chosen ${"%02d".format(timeState.hour)}:${"%02d".format(timeState.minute)}") }) { Text("Set") } },
            dismissButton = {
                Row {
                    TextButton({ onPicked(chosen) }) { Text("No time") }
                    TextButton(onDismiss) { Text("Cancel") }
                }
            },
        )
    }
}
