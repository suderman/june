package net.suderman.june

import androidx.compose.ui.unit.lerp
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.foundation.interaction.MutableInteractionSource
import android.content.ClipData
import android.content.ClipboardManager
import androidx.compose.foundation.text.contextmenu.builder.item
import androidx.compose.foundation.text.contextmenu.modifier.appendTextContextMenuComponents
import androidx.compose.foundation.text.contextmenu.modifier.filterTextContextMenuComponents
import android.widget.Toast
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.input.pointer.pointerInput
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
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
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
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.zIndex
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.clip
import androidx.compose.runtime.derivedStateOf
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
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
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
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
 * the ticket, the sheet's top edge to edge, where every field it shows is the control that changes it; under it the
 * floor and desk tabs (Jon, 2026-12-14): floor its agent sessions' threads and Dialog with the reply composer, desk
 * its text and then its properties, side by side as pages, each keeping its place. The ticket folds into one line as a
 * view scrolls away from where it starts, at the scroll's own pace, and unfolds as it comes back.
 * See "Redesign June's Org task detail interface" and "Implement June's Org task detail redesign" in the June project.
 */

/** A handoff the user has yet to confirm: who (its NAME to show), where, and when it starts ("" for now or its
 * schedule). A roster clanker's host is its own (FIXED); a bare harness needs one picked. */
internal data class Handoff(val agent: String, val host: String, val start: String, val name: String = agent, val fixed: Boolean = false)

/** A clanker on the roster that can take a task: its slug (the task's AGENT), name, host and harness. */
internal data class Recruit(val slug: String, val name: String, val host: String, val harness: String)

/** What the page can do: edit the task (with the change that puts it back), take back the last edit, open a link. */
/** EDITOR opens the ticket's Emacs link: in June's terminal Emacs where it can, else as OPEN opens any link. */
/**
 * WATCH asks June to watch the task (true) or stop; DONE is done & next, given the edit that undoes it (or null) and
 * the task's title. Either is null where the page cannot.
 */
internal class TaskSheetActions(
    val edit: (String, JSONObject, JSONObject?) -> Unit, val undo: () -> Unit, val open: (String) -> Unit, val editor: (String) -> Unit = open,
    val threads: Threads? = null, val watch: ((Boolean) -> Unit)? = null, val done: ((JSONObject?, String) -> Unit)? = null,
    /** Snooze the task off needs you until a "YYYY-MM-DD HH:MM", or wake it with "none"; null where the daemon cannot. */
    val snooze: ((String) -> Unit)? = null,
    /** Open the next review or question in needs you, after this one is answered or snoozed (board.mjs nextNeed). */
    val nextNeed: () -> Unit = {},
    /** Open a project's page on the desk, by its file; null in a window of the task's own. */
    val project: ((String) -> Unit)? = null,
)

/**
 * Agent sessions' threads for the Dialog view (src/thread.ts, Link.fetchThread): whether the daemon reads them, a
 * session's thread by its taskThreads key (the daemon's reply, or { error }), a read, the user's words typed into a
 * live session, and board.mjs threadRows to draw the newest SHOW items, without the turn still going when LINED: the
 * live line stands for it (board.mjs liveShow), drawn from the session's ACTIVITY, which POLL asks for again.
 */
internal class Threads(
    val supported: () -> Boolean,
    val of: (String) -> JSONObject?,
    val fetch: (JSONObject) -> Unit,
    val say: (JSONObject, String, org.json.JSONArray, (Boolean, String) -> Unit) -> Unit,
    /** The thread's rows (board.mjs threadRows) and their fold (threadFold), so many of its middle open, its end held; LINED while the live line shows. */
    val rows: suspend (JSONObject?, Int, String, Boolean) -> JSONObject?,
    val activity: (String) -> JSONObject?,
    val poll: (JSONObject) -> Unit,
    val live: suspend (JSONObject, JSONObject?, Long) -> JSONObject,
    /** Asks for something to say to a session (Link.suggest), whether the daemon can, and tells that nothing came. */
    val suggests: () -> Boolean = { false },
    val suggest: (JSONObject, (JSONObject) -> Unit) -> Boolean = { _, _ -> false },
    val unsuggested: () -> Unit = {},
)

/** The floor view's sessions: all of them and the one picked, and when words last went to it from here (0 for never). */
internal class SessionView(val all: List<JSONObject>, val picked: JSONObject, val pick: (Int) -> Unit, val threads: Threads, val sentAt: Long = 0)

/**
 * What the floor draws of a task's Dialog (board.mjs taskDetail): the question it ASKS and the user's words still to be
 * read (WAITING), which stand by the composer, and EARLIER, the rest. THREAD is the heading's thread, and BOARD the
 * boards' entries, whose keys the detail names; the boards may hold only the newest, so entries match by their words.
 */
internal class FloorDialog(val asks: JSONObject?, val waiting: List<JSONObject>, val earlier: List<JSONObject>)

internal fun floorDialog(thread: List<JSONObject>, board: List<JSONObject>, ask: String, waiting: List<String>, stand: (JSONObject) -> JSONObject): FloorDialog {
    val rest = thread.toMutableList()
    val take = { key: String ->
        board.firstOrNull { it.optString("key") == key }?.let { e ->
            val at = rest.indexOfLast { it.optString("kind") != "day" && it.optString("text").trim() == e.optString("text").trim() }
            // On its own here, so it carries its own name and time.
            if (at >= 0) JSONObject(rest.removeAt(at).toString()).put("first", true).put("last", true) else stand(e)
        }
    }
    val asks = if (ask.isEmpty()) null else take(ask)
    val mine = waiting.mapNotNull(take)
    // A day left with nothing under it goes too.
    val earlier = rest.filterIndexed { i, m -> m.optString("kind") != "day" || rest.getOrNull(i + 1)?.let { it.optString("kind") != "day" } == true }
    return FloorDialog(asks, mine, earlier)
}

/** The view a task last showed, by key, while the app runs: flipping back to a task returns to it. */
internal object LastViews {
    private val views = mutableMapOf<String, String>()
    operator fun get(key: String): String? = views[key]
    operator fun set(key: String, view: String) { views[key] = view }
}

/** The sections left open on each task's desk, by the task's key; a task with none has no entry. */
internal object OpenSections {
    private fun prefs(context: android.content.Context) = context.getSharedPreferences("sections", android.content.Context.MODE_PRIVATE)
    fun of(context: android.content.Context, key: String): Set<String> = prefs(context).getStringSet(key, null)?.toSet() ?: emptySet()
    fun keep(context: android.content.Context, key: String, open: Set<String>) {
        if (open == of(context, key)) return
        prefs(context).edit().apply { if (open.isEmpty()) remove(key) else putStringSet(key, open) }.apply()
    }
}

/**
 * What a page keeps for itself (its view, its places, a draft and its files) goes by the key it opened under, so an
 * edit that gives the task a new key (an ID, from the daemon's answer; Link records the move) leaves the page as it was.
 */
internal object PageSlots {
    private val slots = mutableMapOf<String, String>()
    fun moved(from: String, to: String) { if (from != to) slots[to] = slots[from] ?: from }
    fun of(key: String): String = slots[key] ?: key
}

/**
 * The moves an answer made (a reply gave a heading its ID: new key to the key it had) that the boards have yet to read:
 * kept while ONBOARDS finds the old key but not the new one, so the open page finds its task by the old key however
 * long the boards take, and dropped once they show the new key, or neither (the task left the boards).
 */
internal fun stillMoved(moves: Map<String, String>, onBoards: (String) -> Boolean): Map<String, String> =
    moves.filter { (now, was) -> !onBoards(now) && onBoards(was) }

/** As board.mjs replying: whether a pending edit ({ change, queue, done }) has a reply on its way, which can give a
 * heading its ID. The dispatcher's claim gives one too, but that opens the page afresh, as before. */
internal fun replying(entry: JSONObject?): Boolean {
    if (entry == null || entry.optBoolean("done")) return false
    val queue = entry.optJSONArray("queue")
    return entry.optJSONObject("change")?.optString("action") == "reply" ||
        (0 until (queue?.length() ?: 0)).any { queue!!.optJSONObject(it)?.optString("action") == "reply" }
}

/** As board.mjs landedEntry: ENTRY, the pending edit the page for KEY draws over TASK, with its reply marked landed when
 * the boards read the heading after it was saved (under the ID the save gave it, found by the old key or under the key
 * the answer moved it to), so its Dialog does not show the reply twice. */
internal fun landedEntry(task: JSONObject?, key: String, entry: JSONObject?): JSONObject? {
    val change = entry?.optJSONObject("change") ?: return entry
    if (change.optString("action") != "reply" || task?.optString("id").isNullOrEmpty()) return entry
    if (task!!.optString("key") == key && entry.optString("from").isEmpty()) return entry
    return JSONObject(entry.toString()).put("change", JSONObject(change.toString()).put("landed", true))
}

/**
 * Which tab a task's page opens on (Jon, 2026-12-14): floor (the view named dialog: its sessions' threads and Dialog)
 * for an agent's reply (a notification, June's follow) or a question in "needs you", else HOME, the tab of the board
 * it was opened from. A flip back returns to the tab it was left on.
 */
internal fun firstView(from: String, asked: Boolean, last: String?, home: String = "task"): String = when {
    from == "reopen" && last in listOf("task", "dialog") -> last!!
    from == "reply" -> "dialog"
    from == "needs" && asked -> "dialog"
    else -> home
}

/** The back link at the top of a page, a 48 dp target. */
@Composable
internal fun BackLink(text: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    Box(modifier.heightIn(min = 48.dp).semantics { role = Role.Button }.clickable(onClick = onClick).padding(end = 16.dp), contentAlignment = Alignment.CenterStart) {
        Text(if (p.console) "< $text" else "‹  $text", style = p.type.button.copy(color = p.pageInk))
    }
}

/**
 * A folder tab's door to its program, drawn as the tab bar draws it, at the END or start of MODIFIER, which is its half of
 * the tab; ONHOLD (Herdr) lists every session.
 */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun TicketLink(glyph: Glyph, name: String, tight: Boolean, enabled: Boolean, onClick: () -> Unit, modifier: Modifier, end: Boolean, onHold: (() -> Unit)? = null) {
    val p = LocalPalette.current
    Box(
        (if (enabled) modifier.semantics { role = Role.Button; contentDescription = "Open in $name" }.combinedClickable(onClick = onClick, onLongClick = onHold)
        else modifier.semantics { role = Role.Button; contentDescription = "Open in $name"; disabled() }).graphicsLayer { alpha = if (enabled) 1f else 0.35f },
        contentAlignment = if (end) Alignment.CenterEnd else Alignment.CenterStart,
    ) {
        if (p.console) Text(if (tight) name.lowercase() else "[${name.lowercase()}]", style = p.type.number.copy(color = p.surfaceInk), maxLines = 1, softWrap = false)
        else Canvas(Modifier.size(24.dp)) { scale(size.width / 24f, pivot = Offset.Zero) { glyph(glyph, p.surfaceInk, p.surface) } }
    }
}

/**
 * The sheet's tabs on the ticket's bottom edge (Jon, 2026-12-14): session with the terminal's door, June's key, outline
 * with the editor's door. Each tab's name and door stand together in its middle (Jon, 2026-12-31: at its far ends they
 * looked bad), and the door's half of the tab opens the program. The folder tab follows AT, the pager's place (0 floor,
 * 1 desk), open at its foot to the view below; a tap on a tab goes there, and on the one showing, back to its top
 * (PICK). A question waiting (ASKED) is marked on sessions.
 */
@Composable
private fun TicketTabs(at: Float, asked: Boolean, terminal: @Composable (Modifier, Boolean) -> Unit, editor: @Composable (Modifier, Boolean) -> Unit, watch: @Composable (androidx.compose.ui.unit.Dp) -> Unit, pick: (Int) -> Unit) {
    val p = LocalPalette.current
    val line = if (p.console) 1.dp else 1.5.dp
    val tab = if (p.console) RectangleShape else RoundedCornerShape(topStart = 10.dp, topEnd = 10.dp)
    androidx.compose.foundation.layout.BoxWithConstraints(Modifier.fillMaxWidth().height(46.dp).background(p.surface)) {
        val cell = maxWidth / 5
        val latestPick by androidx.compose.runtime.rememberUpdatedState(pick)
        Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(line).background(p.line))
        // The folder tab: page-coloured, edged but for its foot, over the ticket's bottom edge.
        val x = lerp(6.dp, cell * 3, at.coerceIn(0f, 1f))
        Box(
            Modifier.offset(x = x, y = 6.dp).size(width = cell * 2 - 6.dp, height = 40.dp)
                .background(p.page, tab)
                .drawWithContent {
                    drawContent()
                    val w = line.toPx()
                    val r = if (p.console) 0f else 10.dp.toPx()
                    val path = androidx.compose.ui.graphics.Path().apply {
                        moveTo(w / 2, size.height); lineTo(w / 2, r)
                        if (r > 0f) quadraticTo(w / 2, w / 2, r, w / 2) else lineTo(w / 2, w / 2)
                        lineTo(size.width - r, w / 2)
                        if (r > 0f) quadraticTo(size.width - w / 2, w / 2, size.width - w / 2, r) else lineTo(size.width - w / 2, w / 2)
                        lineTo(size.width - w / 2, size.height)
                    }
                    drawPath(path, p.line, style = androidx.compose.ui.graphics.drawscope.Stroke(w))
                },
        )
        val measurer = androidx.compose.ui.text.rememberTextMeasurer()
        val density = androidx.compose.ui.platform.LocalDensity.current
        val wide = cell * 2 - 6.dp
        // Where the console's brackets would run over the folder tabs' edges, which say the same, they go.
        val tight = p.console && cell < 96.dp
        val space = if (tight) 5.dp else 8.dp
        for ((i, name) in listOf(0 to "session", 1 to "outline")) {
            val on = (1f - kotlin.math.abs(at - i)).coerceIn(0f, 1f) > 0.5f
            val label = if (p.console && on && !tight) "[$name]" else name
            fun long(text: String, style: androidx.compose.ui.text.TextStyle) = with(density) { measurer.measure(text, style, softWrap = false, maxLines = 1).size.width.toDp() }
            val doorWide = if (p.console) long((if (i == 0) "herdr" else "emacs").let { if (tight) it else "[$it]" }, p.type.number) else 24.dp
            val asks = i == 0 && asked
            val words = long(label, p.type.button) + if (asks) 22.dp else 0.dp
            // The door's half runs from the tab's edge to the middle of the space before its name.
            val half = ((wide + doorWide - words) / 2).coerceIn(doorWide + space / 2, wide)
            val door: @Composable () -> Unit = { (if (i == 0) terminal else editor)(Modifier.width(half).fillMaxHeight().padding(start = if (i == 0) 0.dp else space / 2, end = if (i == 0) space / 2 else 0.dp), tight) }
            Row(
                Modifier.offset(x = if (i == 0) 6.dp else cell * 3, y = 6.dp).size(width = wide, height = 40.dp)
                    // Under a door with nothing to open, the tab.
                    .pointerInput(i) { detectTapGestures { latestPick(i) } },
            ) {
                if (i == 0) door()
                Row(
                    Modifier.width(wide - half).fillMaxHeight()
                        // One node says all of it: Compose gives a described row with words in it a second one, without its being selected.
                        .clearAndSetSemantics {
                            role = Role.Tab; selected = on; contentDescription = if (asks) "$name, a question waiting" else name
                            onClick { pick(i); true }
                        }
                        .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) { pick(i) }
                        .padding(start = if (i == 0) space / 2 else 0.dp, end = if (i == 0) 0.dp else space / 2),
                    horizontalArrangement = if (i == 0) Arrangement.Start else Arrangement.End, verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(label, style = p.type.button.copy(color = if (on) p.pageInk else p.muted), maxLines = 1, softWrap = false)
                    if (asks) Text(
                        "?", Modifier.padding(start = 4.dp).background(p.accent, androidx.compose.foundation.shape.CircleShape).padding(horizontal = 5.dp),
                        style = p.type.label.copy(color = p.page),
                    )
                }
                if (i == 1) door()
            }
        }
        Box(Modifier.offset(x = cell * 2, y = 6.dp).size(width = cell, height = 40.dp), contentAlignment = Alignment.Center) { watch(cell) }
    }
}

/**
 * June's key in the tabs' middle column of WIDE: outlined while she does not watch the task, gold while she does. Its word
 * alone says it (Jon, 2026-12-31: a star over it was cramped). It has no folder tab, since it turns something on rather
 * than going somewhere. A tap asks her to watch, or to stop.
 */
@Composable
private fun WatchKey(on: Boolean, enabled: Boolean, wide: androidx.compose.ui.unit.Dp, onClick: () -> Unit) {
    val p = LocalPalette.current
    val gold = if (p.console) Color(0xFFFFD36B) else if (p.neon) Color(0xFFFFC247) else Color(0xFFFFD257)
    // On gold the word is dark in every scheme.
    val ink = if (on) Color(0xFF2A1F00) else p.surfaceMuted
    val shape = p.corner(8.dp)
    Box(
        Modifier.width(wide).fillMaxHeight().semantics { role = Role.Switch; selected = on; contentDescription = if (on) "June is watching this task; stop" else "Ask June to watch this task" }
            .clickable(enabled = enabled, interactionSource = remember { MutableInteractionSource() }, indication = null, onClick = onClick).graphicsLayer { alpha = if (enabled) 1f else 0.4f },
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier.width((wide - 6.dp).coerceAtMost(68.dp)).height(28.dp).background(if (on) gold else Color.Transparent, shape).border(1.dp, if (on) gold else p.surfaceMuted.copy(alpha = 0.45f), shape).padding(horizontal = 3.dp),
            contentAlignment = Alignment.Center,
        ) {
            BasicText(
                if (on) "watching" else "watch", style = p.type.label.copy(color = ink, letterSpacing = 0.sp), maxLines = 1, softWrap = false,
                autoSize = TextAutoSize.StepBased(minFontSize = 8.sp, maxFontSize = 12.5.sp),
            )
        }
    }
}

/**
 * The state as its transport key at the ticket's left, where it stays folded or not, as Emacs keeps the keyword first:
 * a plain heading has the asterisk. A tap opens the row of keys to move to, and the key stays pressed in while it is
 * open (desktop/TaskDetail.qml).
 */
@Composable
private fun StateStamp(state: String, small: Boolean, enabled: Boolean, open: Boolean, working: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.size(48.dp).semantics { role = Role.Button; contentDescription = if (state.isEmpty()) "Note; choose a state" else "State $state; change it" }
            .clickable(enabled = enabled, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { StateKey(state, if (small) 28.dp else 38.dp, pressed = open, working = working) }
}

/** The assignee drawn: its clanker in its harness's colours (eye shut unless it is working), or a dashed ring for nobody. */
@Composable
private fun AssigneeArt(named: Boolean, harness: String, colours: Colours, size: Int, working: Boolean, cheering: Boolean = false) {
    val p = LocalPalette.current
    if (named) Clanker(harness, colours, size, claws = false, mood = if (working) "work" else "rest", cheering = cheering)
    else Canvas(Modifier.size(size.dp)) {
        drawCircle(p.surfaceMuted, radius = this.size.minDimension / 2 - 3.dp.toPx(), style = androidx.compose.ui.graphics.drawscope.Stroke(1.5.dp.toPx(), pathEffect = androidx.compose.ui.graphics.PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx()))))
    }
}

/** Assigned as its clanker (Jon, 2026-12-14): the art beside its name and host, a 48 dp target that opens the panel. */
@Composable
private fun AssignedField(name: String, host: String, named: Boolean, harness: String, colours: Colours, enabled: Boolean, working: Boolean, modifier: Modifier, cheering: Boolean = false, onClick: () -> Unit) {
    val p = LocalPalette.current
    Column(
        modifier.heightIn(min = 48.dp).semantics { role = Role.Button; contentDescription = "Assigned: ${if (named) "$name on ${host.ifEmpty { "any host" }}" else "nobody"}. Show details and choose" }
            .clickable(enabled = enabled, onClick = onClick).padding(vertical = 4.dp),
    ) {
        BasicText(
            if (p.console) "assigned" else "ASSIGNED" + if (enabled) " ▾" else "", style = p.type.label.copy(color = p.surfaceMuted), maxLines = 1,
            autoSize = TextAutoSize.StepBased(minFontSize = 8.sp, maxFontSize = p.type.label.fontSize),
        )
        Row(Modifier.padding(top = 2.dp), verticalAlignment = Alignment.CenterVertically) {
            AssigneeArt(named, harness, colours, 26, working, cheering)
            Column(Modifier.padding(start = 6.dp)) {
                Text(if (named) name else "nobody", style = p.type.meta.copy(color = if (named) p.surfaceInk else p.surfaceMuted, fontWeight = FontWeight.Bold), maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (named) Text(host.ifEmpty { "any host" }, style = p.type.meta.copy(color = p.surfaceMuted), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

/** One of the ticket's fields: a small label over its value, the whole a 48 dp target that opens its editor. */
@Composable
private fun TicketField(label: String, value: String, set: Boolean, enabled: Boolean, modifier: Modifier, unset: String? = null, onClick: () -> Unit) {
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
            if (set) value else if (enabled) unset ?: "set…" else "—",
            style = p.type.meta.copy(color = if (set) p.surfaceInk else p.surfaceMuted, fontWeight = if (set) FontWeight.Bold else FontWeight.Medium, textDecoration = if (!set && enabled) TextDecoration.Underline else null),
            maxLines = 2, overflow = TextOverflow.Ellipsis,
        )
    }
}

/** The ticket's fold, in pixels folded away, and how far it can go (expanded height less the folded line). */
internal class Fold(val px: MutableFloatState) {
    var startCompact = false
    /** How far it folds, as last measured; state, so a ticket that grows while folded stays folded. */
    var range by mutableFloatStateOf(0f)
    val folded get() = range > 0f && px.floatValue >= range - 0.5f
    val progress get() = if (range <= 0f) 0f else (px.floatValue / range).coerceIn(0f, 1f)
    private var gliding: kotlinx.coroutines.Job? = null
    val moving get() = gliding?.isActive == true

    fun stop() { gliding?.cancel(); gliding = null }

    /** Moves from progress FROM to where CHANGE leaves the fold, so it is never seen to jump. */
    fun glide(scope: kotlinx.coroutines.CoroutineScope, from: Float = progress, change: () -> Unit) {
        stop()
        change()
        val to = progress
        if (range <= 0f || kotlin.math.abs(to - from) < 0.01f) return
        px.floatValue = from * range
        gliding = scope.launch {
            Animatable(from).animateTo(to, tween(150, easing = FastOutSlowInEasing)) { px.floatValue = value * range }
        }
    }
}

/**
 * The ticket's fold while the sheet is pulled. COMPACT (sheetCompact) says how far the height NOW wants it folded and
 * did where the pull began (THEN), which had it folded by START; OPEN is its fold on a tall sheet. It never jumps, so a
 * ticket the reader opened on a short sheet stays open under the finger.
 */
internal fun pulledFold(start: Float, open: Float, then: Float, now: Float): Float = when {
    now > then -> start + (1f - start) * (now - then) / (1f - then)
    now < then -> minOf(start, open) + (start - minOf(start, open)) * now / then
    else -> start
}

/**
 * Scrolling a view folds the ticket at the scroll's pace: moving away from the view's top folds it before the view
 * moves, while HIDDEN says the view has more below to show (Jon, 2026-12-14: no folding for nothing), and coming back
 * unfolds it once the view is back at its top. Every view, Dialog too, starts at its top. A scroll that ends partway
 * leaves it to the nearer end (TaskSheet), never half folded over its own words. While SHORT, it stays folded.
 */
private class FoldScroll(val fold: Fold, val short: () -> Boolean, val hidden: () -> Boolean) : NestedScrollConnection {
    override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
        val away = -available.y
        if (source == NestedScrollSource.UserInput) fold.stop()
        if (away <= 0f || fold.px.floatValue >= fold.range || !hidden()) return Offset.Zero
        val used = minOf(away, fold.range - fold.px.floatValue)
        fold.px.floatValue += used
        return Offset(0f, -used)
    }

    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
        val back = available.y
        if (back <= 0f || fold.px.floatValue <= 0f || short()) return Offset.Zero
        val used = minOf(back, fold.px.floatValue)
        fold.px.floatValue -= used
        return Offset(0f, used)
    }
}

private fun atTop(l: LazyListState) = l.firstVisibleItemIndex == 0 && l.firstVisibleItemScrollOffset == 0

/** Keep the same fold as the ticket changes size. Only FoldScroll and explicit controls move it. */
internal fun resizedFold(px: Float, old: Float, new: Float): Float =
    if (old > 0f) (px / old).coerceIn(0f, 1f) * new else 0f

/**
 * Whether Dialog, opened on VIEW from FROM, goes to its newest message: for an agent's reply (a notification, June's
 * follow) or a question in "needs you". Opened by hand, or returned to, it starts at its top.
 */
internal fun dialogAtNewest(from: String, view: String): Boolean = view == "dialog" && (from == "reply" || from == "needs")

/** A reply on its way: its words and files, put back in the composer if it is refused. */
internal class Sent(val text: String, val files: List<Attachment>)

/**
 * A refused reply back in the composer, as desktop's TaskDetail does it: its words SENT ahead of the words written since
 * (NOW), unless they are the same, and its files ahead of any added since, none twice (SAME). The composer's words and
 * files after it.
 */
internal fun <F> putBack(sent: String, sentFiles: List<F>, now: String, files: List<F>, same: (F, F) -> Boolean): Pair<String, List<F>> {
    val words = when {
        now.isBlank() -> sent
        sent.isBlank() || now == sent -> now
        else -> sent + "\n\n" + now
    }
    return words to (sentFiles + files.filter { f -> sentFiles.none { same(it, f) } })
}

/** Whether a list whose last item in view is LASTVISIBLE of TOTAL shows the newest, or nearly: a new message there
 * comes into view; further up, the reader keeps their place. */
internal fun nearEnd(lastVisible: Int, total: Int): Boolean = lastVisible >= total - 4

/** A picture read for a reply is JPEG, whatever the picker called it: its name says so, so Org links open it right. */
internal fun replyFileName(name: String, mimeType: String): String =
    if (mimeType == "image/jpeg" && !name.lowercase().let { it.endsWith(".jpg") || it.endsWith(".jpeg") }) name.substringBeforeLast('.', name) + ".jpg" else name

/**
 * The ticket, folding: BAND, MAIN (stamp and title), REST (headline, tear and fields) and the folded LINE are measured
 * at full size. The first pixels folded tip REST back under the tear like paper; then MAIN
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
        val range = (mh + rh - lh).coerceAtLeast(0).toFloat()
        val f = if (fold.startCompact) range else resizedFold(px, fold.range, range)
        if (fold.range != range) {
            fold.startCompact = false
            fold.px.floatValue = f
            fold.range = range
        }
        val restGone = minOf(f, rh.toFloat())
        val top = (f - restGone) / maxOf(1f, (mh - lh).toFloat())
        val height = (bh + mh + rh - f).roundToInt().coerceAtLeast(lh)
        // The open ticket fades out over the first half of the last stage and the folded line in over the second, never
        // both at once, so a scroll stopped midway shows one printing, not two. Each is placed only while it shows, so
        // the hidden one never takes a tap meant for the other.
        val out = (1f - top / 0.5f).coerceIn(0f, 1f)
        val into = ((top - 0.5f) / 0.5f).coerceIn(0f, 1f)
        layout(constraints.maxWidth, height) {
            bp.forEach { it.place(0, 0) }
            if (out > 0f) mp.forEach { it.placeWithLayer(0, bh) { alpha = out } }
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
            if (into > 0f) lp.forEach { it.placeWithLayer(0, bh) { alpha = into } }
        }
    }
}

/** The band's words: the project's NAME cut to leave the NUMBER whole, and the TAGS in what room is left, if any. */
@Composable
private fun SlipLabel(modifier: Modifier, name: @Composable () -> Unit, number: @Composable () -> Unit, tags: @Composable () -> Unit) {
    Layout(contents = listOf(name, number, tags), modifier = modifier) { (n, no, g), constraints ->
        val loose = constraints.copy(minWidth = 0, minHeight = 0)
        val second = no.map { it.measure(loose) }
        val first = n.map { it.measure(loose.copy(maxWidth = (constraints.maxWidth - second.sumOf { s -> s.width }).coerceAtLeast(0))) }
        val left = constraints.maxWidth - first.sumOf { it.width } - second.sumOf { it.width }
        val third = if (left < 32.dp.roundToPx()) emptyList() else g.map { it.measure(loose.copy(maxWidth = left)) }
        val all = first + second + third
        val height = all.maxOfOrNull { it.height } ?: 0
        layout(constraints.maxWidth, height) {
            var x = 0
            for (it in all) { it.placeRelative(x, (height - it.height) / 2); x += it.width }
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
internal fun TaskSheet(
    d: JSONObject?, page: JSONObject?, pageNote: String, gone: Boolean, colours: Colours,
    agents: List<String>, clankers: List<Recruit>, hosts: List<String>, defaultHost: String, notice: String, canUndo: Boolean,
    actions: TaskSheetActions, readOnly: Boolean, reply: String, onReply: (String) -> Unit,
    from: String, revision: String, onFlip: (Int) -> Boolean, modifier: Modifier = Modifier,
    foreground: Boolean = true, shownView: String = "", onView: (String) -> Unit = {}, home: String = "task", watched: Boolean = false, hasNext: Boolean = false,
    /** Whether the task sleeps off needs you now, until its SCHEDULED. */
    snoozed: Boolean = false,
    reading: Reading? = null, tabs: SheetTabs = remember { SheetTabs() },
) {
    val p = LocalPalette.current
    val t = p.type
    val context = LocalContext.current
    val taskbar = LocalTaskbar.current
    val sheetPull = LocalSheetPull.current
    if (d == null) {
        Row(modifier.padding(8.dp)) {
            if (gone) Text("That task is no longer on the boards.", Modifier.weight(1f), style = t.lettering.copy(color = p.muted))
            TaskbarButton(if (context is FrameActivity) "Close window" else "Close", CloseIcon) {
                if (context is FrameActivity) context.finishAndRemoveTask() else sheetPull?.dismiss?.invoke()
            }
        }
        return
    }
    val key = d.optString("key")
    // The page's own state, by the key it opened under (PageSlots); edits go to KEY.
    val slot = PageSlots.of(key)
    val state = d.optString("state")
    val locked = d.optBoolean("protected")
    val next = d.optJSONArray("next").strings()
    val busy = d.optBoolean("busy")
    // Handing off (AUTO) is for TODO, LOOK and HOLD; the state stamp offers the rest.
    val assignable = !readOnly && !locked && "AUTO" in next
    val datable = !readOnly && !locked
    val renamable = !readOnly && d.optBoolean("renamable")
    val agent = d.optString("agent")
    val host = d.optString("host")
    val assigneeHarness = clankers.firstOrNull { it.slug == d.optString("agent") }?.harness ?: d.optString("agent").ifEmpty { "other" }
    val agentName = d.optJSONArray("agents").strings().ifEmpty { listOf(agent) }.filter { it.isNotEmpty() }
        .joinToString(", ") { a -> clankers.firstOrNull { it.slug == a }?.name ?: a }
    val boardDialog = d.optJSONArray("dialog").objects()
    val hasDialog = page?.let { it.opt("dialog") != JSONObject.NULL && it.has("dialog") } ?: boardDialog.isNotEmpty()
    // The two tabs as the navbar has them: floor at the left, desk (the task's text, then its properties) at the right.
    val views = listOf("dialog", "task")
    val opening = remember(slot) { firstView(from, d.optBoolean("asked"), LastViews[key], home) }
    // Each view keeps its own place.
    val taskList = rememberSaveable(slot, saver = LazyListState.Saver) { LazyListState() }
    val dialogList = rememberSaveable(slot + "|dialog", saver = LazyListState.Saver) { LazyListState() }
    // Each document the desk reads keeps its place too, for back to return to.
    val deskList = if (reading == null) taskList else tabs.lists.getOrPut(reading.trail) { LazyListState() }
    val lists = listOf(dialogList, deskList)
    // The three views side by side, as the boards' sections are: a sideways drag brings the next one in beside this one
    // under the finger, and letting go settles on the nearer (or the one it was flung toward), or back if it was not far.
    val pager = androidx.compose.runtime.key(slot) { androidx.compose.foundation.pager.rememberPagerState(views.indexOf(opening)) { views.size } }
    val view = views[pager.currentPage]
    androidx.compose.runtime.SideEffect { tabs.at = view; tabs.opening = opening }
    LaunchedEffect(key, pager.settledPage, foreground) { if (foreground && context !is FrameActivity) LastViews[key] = views[pager.settledPage] }
    // History (Nav.kt): the view settled on, when not the one it opened on, is part of the place, and a step back or
    // forward that changes it turns the views there.
    LaunchedEffect(key, pager.settledPage, foreground) { if (foreground) views[pager.settledPage].let { onView(if (it == opening) "" else it) } }
    LaunchedEffect(key, shownView, foreground) {
        if (!foreground) return@LaunchedEffect
        val want = views.indexOf(shownView.ifEmpty { opening })
        if (want >= 0 && want != pager.settledPage) pager.animateScrollToPage(want)
    }
    val fold = tabs.fold
    val scope = rememberCoroutineScope()
    // A short sheet has no room for the open ticket: asked for there, it brings the sheet up with it.
    val unfold: () -> Unit = {
        fold.glide(scope) {
            if (taskbar.top >= ShortSheet) taskbar.resize(0f)
            fold.px.floatValue = 0f
        }
    }
    val toTop: suspend () -> Unit = {
        val list = lists[pager.currentPage]
        if (list.firstVisibleItemIndex > 3) list.scrollToItem(0) else list.animateScrollToItem(0)
    }
    // The view back at its top, then the ticket open: never open over a view scrolled down, even when a touch stops it.
    val openTicket: () -> Unit = { scope.launch { toTop(); unfold() } }
    LaunchedEffect(fold, pager.currentPage, deskList) {
        val list = lists[pager.currentPage]
        androidx.compose.runtime.snapshotFlow { list.isScrollInProgress }.collect { moving ->
            if (!moving && !fold.moving && fold.progress > 0f && fold.progress < 1f) fold.glide(scope) { fold.px.floatValue = if (fold.progress < 0.5f) 0f else fold.range }
        }
    }
    // Going to the view already showing takes it back to its top, as the boards' sections do.
    val go: (Int) -> Unit = { i ->
        val to = i.coerceIn(0, views.size - 1)
        if (to != pager.settledPage || to != pager.targetPage) scope.launch { pager.animateScrollToPage(to) }
        else if (taskbar.top >= ShortSheet) scope.launch { toTop() } else openTicket()
    }
    val step: (Int) -> Unit = { dir -> go(pager.targetPage + dir) }
    // The sheet puts itself away on a pull down only when the view showing was already at its very top, ticket open.
    // A flip composes the next task's page before the last one leaves, so each page clears only its own answer.
    val gate = LocalSheetGate.current
    val here: () -> Boolean = remember(slot, deskList) { { atTop(lists[pager.currentPage]) && fold.px.floatValue <= 0.5f } }
    androidx.compose.runtime.DisposableEffect(gate, here) {
        gate?.atTop = here
        onDispose { if (gate?.atTop === here) gate.atTop = { true } }
    }
    // Opened for an agent's reply or a question, Dialog starts at the newest message; opened by hand, at its top.
    var toNewest by rememberSaveable(slot + "|newest") { mutableStateOf(dialogAtNewest(from, opening)) }
    // Keys: h and l (or the arrows) step views when the reading area has focus or the ticket is folded, else flip tasks.
    var contentFocused by remember { mutableStateOf(false) }
    // While a text field has focus, keys are its words, never navigation.
    var typing by remember { mutableStateOf(false) }
    var composing by remember { mutableStateOf(false) }
    // Files and screenshots waiting to go with the reply, kept with the page while the app runs.
    val pending = tabs.pending
    // The pickers answer after a trip to another app, while the link is closed and the composer not drawn, so they
    // belong to the page, which outlasts the trip. Pickers need an activity; the assistant's sheet has none.
    val canAttach = androidx.activity.compose.LocalActivityResultRegistryOwner.current != null
    val picks = remember(slot) { ReplyPicks(context, pending) }
    val camera = if (canAttach) androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.TakePicture()) { taken -> if (taken) picks.takePhoto() } else null
    val photos = if (canAttach) androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia(ReplyFiles)) { picks.take(it) } else null
    val documents = if (canAttach) androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.OpenMultipleDocuments()) { picks.take(it) } else null
    // A reply that was refused comes back to the composer, words and files, ahead of anything written or attached
    // meanwhile, so neither is lost.
    var sending by tabs.sending
    LaunchedEffect(notice, sending) {
        val s = sending ?: return@LaunchedEffect
        if (notice.isNotEmpty() && !replySaved(notice)) {
            val (words, files) = putBack(s.text, s.files, reply, pending.toList()) { a, b -> a === b || (a.mediaId != null && a.mediaId == b.mediaId) }
            if (words != reply) onReply(words)
            // All of them, over the limit too: the composer says how many to remove, and nothing sends until then.
            if (files != pending.toList()) { pending.clear(); pending.addAll(files) }
            sending = null
        } else if (replySaved(notice)) sending = null
    }
    // Words and files begun in the sheet or the window this came from, ahead of any here.
    val inWindow = context is FrameActivity
    LaunchedEffect(key, foreground, if (inWindow) Moves.out[key] else Moves.home) {
        val moved = if (inWindow) Moves.out.remove(key) else Moves.home?.takeIf { it.key == key && foreground }?.also { Moves.home = null }
        if (moved == null) return@LaunchedEffect
        val (words, files) = putBack(moved.words, moved.files, reply, pending.toList()) { a, b -> a === b }
        if (words != reply) onReply(words)
        if (files != pending.toList()) { pending.clear(); pending.addAll(files) }
    }
    // Resume and close go only from the state this page shows; the daemon checks it before it saves anything.
    val guarded: (JSONObject) -> JSONObject = { it.put("expect", state.ifEmpty { "NONE" }) }
    val replyChange: (Boolean) -> JSONObject = { resume ->
        val change = JSONObject().put("action", "reply").put("text", reply.trim())
        if (pending.isNotEmpty()) change.put("files", org.json.JSONArray().apply {
            for (f in pending) put(JSONObject().put("name", replyFileName(f.name, f.mimeType)).put("mimeType", f.mimeType).put("data", f.data))
        })
        if (resume) guarded(change.put("resume", true))
        change
    }
    // A review or question that is the user's: once answered or snoozed, the next one in needs you opens (Jon,
    // 2026-12-18, after T3 Code's send and go to next).
    val needsYou = state == "LOOK" || (state == "HOLD" && d.optString("ask").isNotEmpty())
    val sendReply: (JSONObject) -> Unit = { change ->
        // Never more files than a reply carries: the daemon would refuse it, and every way to send waits until then.
        if (pending.size <= ReplyFiles) {
            val answering = needsYou
            actions.edit(key, change, null)
            sending = Sent(change.optString("text"), pending.toList())
            onReply("")
            pending.clear()
            if (answering) actions.nextNeed()
        }
    }
    // The task's agent sessions (board.mjs taskThreads): the one picked shows its thread on the floor, and the composer
    // answers it (answerPlan; Jon, 2026-12-14: no choice of Dialog): a live one hears it now, the one picked or else the
    // newest; a question or an ended session takes the task back with it; with none, the words are kept with the task.
    val sessionList = d.optJSONArray("threads").objects()
    val atWork = sessionList.any { it.optBoolean("working") }
    var threadPick by rememberSaveable(slot) { mutableStateOf(0) }
    var sayNote by remember(slot) { mutableStateOf("") }
    var saying by remember(slot) { mutableStateOf(false) }
    var sentAt by remember(slot) { mutableStateOf(0L) }
    var sentKey by remember(slot) { mutableStateOf("") }
    val session = sessionList.getOrNull(threadPick.coerceIn(0, maxOf(0, sessionList.size - 1)))
    val threads = actions.threads?.takeIf { it.supported() }
    val answer = d.optJSONObject("answer") ?: JSONObject()
    val listener = session?.takeIf { it.optBoolean("live") } ?: sessionList.firstOrNull { it.optBoolean("live") }
    val toSession = listener != null && threads != null && answer.optString("how") == "say"
    val resumes = answer.optString("how") == "resume"
    // What to say next, when the pencil in the reply asks: to the session that hears it, or the ended one it wakes.
    val suggestTo = if (toSession) listener else if (resumes) session else null
    val prompts = remember(slot) { Prompts({ request, done -> actions.threads?.suggest?.invoke(request, done) == true }) { actions.threads?.unsuggested?.invoke() } }
    val heard = suggestTo?.let { "${it.optString("key")}|${it.optString("session")}|${it.optLong("saidAt")}" }.orEmpty()
    LaunchedEffect(prompts, heard) { prompts.about(heard) }
    val sessionView = if (session != null && threads != null) SessionView(sessionList, session, { threadPick = it; sayNote = "" }, threads, if (sentKey == session.optString("key")) sentAt else 0L) else null
    val dictation = rememberAside(context, "task:$slot")
    val sayToSession: (String) -> Unit = { text ->
        val words = text.trim()
        // Files go beside its terminal, their paths after the words (src/daemon.ts say).
        val files = pending.toList()
        if (listener != null && threads != null && (words.isNotEmpty() || files.isNotEmpty()) && !saying && files.size <= ReplyFiles) {
            saying = true
            threadPick = maxOf(0, sessionList.indexOf(listener))
            sayNote = "sending to ${listener.optString("who")}…"
            onReply("")
            pending.clear()
            val payload = org.json.JSONArray().apply {
                for (f in files) put(JSONObject().put("name", replyFileName(f.name, f.mimeType)).put("mimeType", f.mimeType).put("data", f.data))
            }
            val answering = needsYou
            threads.say(listener, words, payload) { ok, why ->
                saying = false
                if (ok && answering) actions.nextNeed()
                sayNote = if (ok) "" else why
                // Sent: to the newest words, where the live line says it has them.
                if (ok) {
                    sentKey = listener.optString("key")
                    sentAt = System.currentTimeMillis()
                    scope.launch { dialogList.scrollToItem((dialogList.layoutInfo.totalItemsCount - 1).coerceAtLeast(0)) }
                }
                // Refused: the words and files come back ahead of anything written or attached since.
                if (!ok) {
                    onReply(if (reply.isBlank()) words else words + "\n\n" + reply)
                    pending.addAll(0, files)
                }
            }
        }
    }
    val keyboard = WindowInsets.isImeVisible
    val writing by androidx.compose.runtime.rememberUpdatedState(composing && keyboard)
    // The ready answers stand over the reply only while the newest words are in sight (Jon, 2026-12-29).
    var newestShows by remember(slot) { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(key, foreground) { if (foreground) runCatching { focus.requestFocus() } }

    // Which editor is open: "state", "assign", "schedule", "deadline", "handoff", "sessions", "done", or "".
    var editor by remember(slot) { mutableStateOf("") }
    var handoff by remember(slot) { mutableStateOf<Handoff?>(null) }
    var renaming by remember(slot) { mutableStateOf(false) }
    var title by remember(slot) { mutableStateOf("") }
    val edit: (JSONObject, JSONObject?) -> Unit = { change, undo -> actions.edit(key, change, undo) }
    val stateUndo = JSONObject().put("action", "state").put("state", state).put("undo", true)
    // Done while it is on show: DONE is thumped on it, and its clanker cheers once.
    var thumps by remember(slot) { mutableIntStateOf(0) }
    var cheering by remember(slot) { mutableStateOf(false) }
    val doneBefore = remember(slot) { arrayOf(state) }
    LaunchedEffect(slot, state) {
        val was = doneBefore[0]
        doneBefore[0] = state
        if (state != "DONE" || was == "DONE" || was.isEmpty()) return@LaunchedEffect
        thumps++
    }
    LaunchedEffect(slot, thumps) { if (thumps > 0) { cheering = true; kotlinx.coroutines.delay(1600); cheering = false } }
    // Done & next (Jon, 2026-12-14) on any state but DONE: done & close on the board's last. DONE from the keys stays.
    val doneNext: (() -> Unit)? = if (actions.done == null || readOnly || state == "DONE" || "DONE" !in next) null else ({
        editor = ""
        actions.done.invoke(if (state == "AUTO") null else stateUndo, d.optString("title"))
    })
    val setState: (String) -> Unit = { s ->
        editor = ""
        val requeue = if (state == "AUTO" && agent.isNotEmpty() && host.isNotEmpty() && (s == "TODO" || s == "HOLD")) JSONObject().put("action", "assign").put("agent", agent).put("host", host) else null
        edit(JSONObject().put("action", "state").put("state", s), if (state == "AUTO") requeue else stateUndo)
    }

    // The task's sections open on the desk, kept for it, under its new key if it moves; they start folded.
    var opened by remember(slot) { mutableStateOf(OpenSections.of(context, key)) }
    LaunchedEffect(key, opened) { OpenSections.keep(context, key, opened) }
    val sectionKeys = remember(page) { buildList { fun all(s: JSONObject) { add(s.optString("key")); s.optJSONArray("children").objects().forEach(::all) }; page?.optJSONArray("sections").objects().forEach(::all) } }
    val allOpen = sectionKeys.isNotEmpty() && sectionKeys.all { it in opened }
    val docKeys = remember(reading?.page) { reading?.page?.optJSONArray("sections").objects().flatMap(::keysUnder) }
    val docOpen = reading?.let { tabs.opened[it.link] ?: it.page?.optJSONArray("start").strings().toSet() } ?: emptySet()
    // The bar at the bottom, in the place every page has one (Jon, 2026-12-14): the floor's reply, always in reach, and
    // the desk's tools, one sliding into the other with the tabs. The boards' shared capsule draws it (Conversation.kt);
    // a sheet outside them draws its own. A task that takes no reply keeps the desk's on both tabs.
    val canReply = !readOnly && !locked
    val sheetSlot = LocalSheetSlot.current
    val focusManager = androidx.compose.ui.platform.LocalFocusManager.current
    // The swipe holds the pager's own scroll for as long as the finger is down, so nothing else takes the tab as settled.
    var barFrom by remember(slot) { mutableStateOf(0) }
    val barPull = remember(pager) {
        object : androidx.compose.foundation.gestures.DraggableState {
            override suspend fun drag(dragPriority: androidx.compose.foundation.MutatePriority, block: suspend androidx.compose.foundation.gestures.DragScope.() -> Unit) =
                pager.scroll(dragPriority) {
                    val to = this
                    block(object : androidx.compose.foundation.gestures.DragScope { override fun dragBy(pixels: Float) { to.scrollBy(-pixels) } })
                }
            override fun dispatchRawDelta(delta: Float) { pager.dispatchRawDelta(-delta) }
        }
    }
    val bar: @Composable (Modifier) -> Unit = { mod ->
        val at = if (canReply) (pager.currentPage + pager.currentPageOffsetFraction).coerceIn(0f, 1f) else 1f
        // A sideways swipe on the bar goes between the two tabs (Jon, 2026-12-14): the views and the bars follow the
        // finger, and far or fast enough the other tab stays.
        val swipe = Modifier.draggable(
            barPull, Orientation.Horizontal,
            // Only on an empty reply: with words in it, a finger there is for the words (Jon, 2026-12-14). Settled, so a
            // swipe in from the desk is not cut short by a draft.
            enabled = !canReply || views[pager.settledPage] != "dialog" || reply.isEmpty(),
            onDragStarted = { barFrom = pager.currentPage },
            onDragStopped = { v ->
                val moved = pager.currentPage + pager.currentPageOffsetFraction - barFrom
                val to = if (v < -BarFling || (v <= BarFling && moved > 0.3f)) 1 else if (v > BarFling || moved < -0.3f) -1 else 0
                // Writing ends with the floor, so its keyboard goes too.
                if (to == 1) focusManager.clearFocus()
                scope.launch { pager.animateScrollToPage((barFrom + to).coerceIn(0, views.size - 1)) }
            },
        )
        CompositionLocalProvider(LocalPalette provides p) {
            Box(mod.fillMaxWidth().then(swipe), contentAlignment = Alignment.BottomCenter) {
                if (at < 0.999f) ReplyBar(
                    Modifier.graphicsLayer { translationX = -at * size.width; alpha = 1f - at },
                    reply, onReply, pending, picks,
                    camera?.let { { it.launch(AttachActivity.photoUri(context)) } },
                    photos?.let { { it.launch(androidx.activity.result.PickVisualMediaRequest(androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia.ImageOnly)) } },
                    documents?.let { { it.launch(arrayOf("*/*")) } }, busy = busy && !toSession, onFocus = { typing = it; composing = it },
                    placeholder = if (toSession) "${if (listener!!.optBoolean("working")) "queue a reply to" else "reply to"} ${listener.optString("who")}..."
                        else if (resumes) (if (d.optBoolean("asked")) "answer " else "reply to ") + answer.optString("who").lowercase() + "..." else "write a note...",
                    send = {
                        prompts.drop()
                        if (toSession) sayToSession(reply) else if (reply.isNotBlank() || pending.isNotEmpty()) {
                            if (resumes) threadPick = 0
                            sendReply(replyChange(resumes))
                        }
                    },
                    // What the session will likely hear next, while it rests (src/suggest.ts): sent as it is, or edited.
                    suggestion = if (toSession && newestShows && !listener!!.optBoolean("working")) listener.optString("suggestion") else "",
                    sendSuggestion = if (toSession) { text -> prompts.drop(); sayToSession(text) } else if (resumes) { text -> prompts.drop(); threadPick = 0; sendReply(replyChange(true).put("text", text)) } else null,
                    prompts = prompts.takeIf { suggestTo != null && threads?.suggests?.invoke() == true },
                    prompt = {
                        suggestTo?.let { t ->
                            prompts.ask(
                                t.optJSONArray("suggestions").strings().ifEmpty { listOf(t.optString("suggestion")).filter { it.isNotEmpty() } },
                                to = sessionAsk(t.optString("host"), if (t.optBoolean("live")) t.optString("terminal") else "", t.optString("agent"), t.optString("session")),
                            )
                        }
                    },
                    answers = if (toSession && newestShows && !listener!!.optBoolean("working")) listener.optJSONArray("suggestions").strings() else emptyList(),
                    dictating = dictation,
                    record = {
                        // To a live session at once, wherever the page is by then; otherwise into the box, since sending it there resumes the task.
                        val to = listener?.takeIf { toSession }
                        dictation?.start { words, done ->
                            if (to == null) { onReply(words); done(null) }
                            else ClankerWords.say(context, to.optString("host"), to.optString("terminal"), to.optString("agent"), words) { why ->
                                if (why == null) { sentKey = to.optString("key"); sentAt = System.currentTimeMillis() }
                                done(why?.let(::IllegalStateException))
                            }
                        }
                    },
                )
                if (at > 0.001f && reading != null) DocTools(
                    Modifier.graphicsLayer { translationX = (1f - at) * size.width; alpha = at }, reading,
                    sections = if (docKeys.isEmpty()) null else ({ tabs.opened[reading.link] = if (docKeys.all { it in docOpen }) emptySet() else docKeys.toSet() }),
                    allOpen = docKeys.isNotEmpty() && docKeys.all { it in docOpen },
                ) else if (at > 0.001f) DeskTools(
                    Modifier.graphicsLayer { translationX = (1f - at) * size.width; alpha = at },
                    assign = if (assignable) ({ editor = if (editor == "assign") "" else "assign"; openTicket() }) else null,
                    schedule = if (datable) ({ editor = "schedule" }) else null,
                    due = if (datable) ({ editor = "deadline" }) else null,
                    sections = if (sectionKeys.isEmpty()) null else ({ opened = if (allOpen) emptySet() else sectionKeys.toSet() }), allOpen = allOpen,
                    previous = if (hasNext) ({ onFlip(-1) }) else null, next = if (hasNext) ({ onFlip(1) }) else null,
                    done = doneNext, doneWords = if (hasNext) "done & next" else "done & close", busy = busy,
                )
            }
        }
    }
    val latestBar by androidx.compose.runtime.rememberUpdatedState(bar)
    val handed: @Composable (Modifier) -> Unit = remember(slot) { { mod -> latestBar(mod) } }
    androidx.compose.runtime.DisposableEffect(sheetSlot, handed) {
        if (sheetSlot != null) sheetSlot.cover.bars[sheetSlot.token] = handed
        // A flip composes the next task's page before the last one leaves, so each takes back only its own.
        onDispose { if (sheetSlot != null && sheetSlot.cover.bars[sheetSlot.token] === handed) sheetSlot.cover.bars.remove(sheetSlot.token) }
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
            val number = d.optString("ticketNo")
            val id = d.optString("id").ifEmpty { page?.optJSONArray("properties").objects().firstOrNull { it.optString("name") == "ID" }?.optString("value") ?: "" }
            val sessions = page?.optJSONArray("sessions").objects().map { it.optString("link") }.ifEmpty { listOfNotNull(d.optString("herdr").takeIf { it.isNotEmpty() && it != "null" }) }
            val emacs = d.optString("emacs").takeIf { it.isNotEmpty() && it != "null" }
            // The terminal's door opens the session the thread shows, else the heading's newest link.
            val herdr = session?.optString("link")?.ifEmpty { null } ?: sessions.lastOrNull()
            // A pull on the ticket moves the sheet. The reading area only scrolls.
            val ticketPull = if (sheetPull == null) Modifier else Modifier.draggable(
                rememberDraggableState { dy -> sheetPull.drag(dy) },
                Orientation.Vertical,
                onDragStopped = { v -> sheetPull.release(v) },
            )
            // In the band of a window of its own; on June's sheet, whose band has ≡, under the title.
            val banded = context is FrameActivity
            val projectName: @Composable () -> Unit = {
            val file = d.optString("projectFile")
            val go = actions.project?.takeIf { file.isNotEmpty() }
                // The project opens on the desk; the tags are only words, and the first to go where it is narrow.
                Text(
                    if (!banded) project else if (p.console) "┌─ ${project.lowercase()}" else project.uppercase(),
                    if (go == null) Modifier.padding(start = if (banded) 10.dp else 0.dp, top = if (banded) 0.dp else 8.dp, bottom = if (banded) 0.dp else 10.dp)
                    else Modifier.then(if (banded) Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp) else Modifier).semantics { role = Role.Button }
                        .clickable(onClickLabel = "Open the project") { go(file) }.padding(start = if (banded) 10.dp else 0.dp, top = if (banded) 16.dp else 8.dp, bottom = if (banded) 16.dp else 10.dp),
                    style = if (banded) t.label.copy(color = p.surfaceInk.copy(alpha = 0.85f)) else t.meta.copy(color = p.surfaceMuted), maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
            val shortNumber: @Composable (Boolean) -> Unit = { short ->
                Text(
                    if (!banded) "· $number" else if (p.console || short) number else "Nº $number",
                    Modifier.then(if (banded) Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp) else Modifier).semantics { role = Role.Button; contentDescription = "Copy the task's ID" }
                        .clickable {
                            if (id.isNotEmpty()) copy(context, "ID", id)
                            else Toast.makeText(context, "No ID yet; Emacs or the dispatcher gives it one", Toast.LENGTH_SHORT).show()
                        }.padding(start = 6.dp, end = 6.dp, top = if (banded) 16.dp else 8.dp, bottom = if (banded) 16.dp else 10.dp),
                    style = if (banded) t.number.copy(color = p.surfaceMuted) else t.meta.copy(color = p.surfaceMuted), maxLines = 1, softWrap = false,
                )
            }
            FoldingTicket(
                fold,
                band = {
                    val expand: (() -> Unit)? = if (taskbar.top > 0f) ({ fold.glide(scope) { taskbar.resize(0f) } }) else null
                    val taps = if (expand == null) Modifier else Modifier.pointerInput(taskbar) {
                        detectTapGestures(onDoubleTap = { expand() })
                    }
                    androidx.compose.foundation.layout.BoxWithConstraints(Modifier.fillMaxWidth()) {
                        val wide = maxWidth
                        Column {
                            // Equal sides keep the middle centred, however long the project's name or the number.
                            Row(Modifier.fillMaxWidth().then(taps).screentone(androidx.compose.ui.graphics.RectangleShape, 0.13f).heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
                                // What it is at the left, what can be done with the sheet at the right: out to its own window,
                                // and closed, its tab or its window, which leaves the task alone.
                                if (context !is FrameActivity) Box(Modifier.weight(1f)) { ListButton(taskbar.tickets.size, "open tasks") { focusManager.clearFocus(); taskbar.drawer = true } }
                                else SlipLabel(
                                    Modifier.weight(1f),
                                    name = { projectName() },
                                    number = { shortNumber(wide < 380.dp) },
                                    tags = {
                                        if (tags.isNotEmpty()) Text(tags.joinToString(" ").let { if (p.console) it.lowercase() else it.uppercase() }, style = t.label.copy(color = p.surfaceMuted), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    },
                                )
                                // The bar puts the sheet aside (Jon, 2027-01-01); a window of its own has none.
                                if (context !is FrameActivity) Grabber({ taskbar.minimize() }, Modifier.size(52.dp, 48.dp), "Minimize")
                                Row(Modifier.weight(1f), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
                                    if (context is FrameActivity) TaskbarButton("Move back to June", HomeIcon) {
                                        context.goHome(GoingHome(key, view, reading?.trail.orEmpty(), reply, pending.toList()))
                                    }
                                    // The sheet moves: its unsent reply and files go along, and nothing stays here (Jon, 2027-01-01).
                                    else WindowButton(key, view = view, docs = reading?.trail.orEmpty(), pull = sheetPull) {
                                        Moves.out[key] = GoingHome(key, words = reply, files = pending.toList())
                                        onReply("")
                                        pending.clear()
                                    }
                                    TaskbarButton(if (context is FrameActivity) "Close window" else "Close", CloseIcon) {
                                        if (context is FrameActivity) context.finishAndRemoveTask() else sheetPull?.dismiss?.invoke()
                                    }
                                }
                            }
                            Box(Modifier.fillMaxWidth().height(if (p.neon || p.console) 1.dp else 1.5.dp).background(if (p.neon) p.line.copy(alpha = 0.6f) else p.line))
                        }
                    }
                },
                main = {
                    Box(Modifier.fillMaxWidth().height(0.dp).zIndex(3f).wrapContentSize(Alignment.TopEnd, unbounded = true)) { DoneStamp(thumps, Modifier.padding(top = 72.dp, end = 40.dp)) }
                    Row(Modifier.fillMaxWidth().padding(start = 10.dp, end = 12.dp, top = 10.dp, bottom = 6.dp), verticalAlignment = Alignment.Top) {
                        StateStamp(state, small = false, enabled = !readOnly && !busy, open = editor == "state", working = atWork) { editor = if (editor == "state") "" else "state" }
                        // The keys to move to, in place of the title while they are open (Jon, 2026-12-14): the moves
                        // from this state, AUTO through Assigned, and for a DONE task the archive.
                        if (editor == "state") Column(Modifier.weight(1f).padding(start = 6.dp, top = 2.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                for (s in next) when (s) {
                                    "AUTO" -> if (assignable) StateKey("AUTO", 34.dp, label = "AUTO") { editor = "assign" }
                                    "DONE" -> StateKey("DONE", 34.dp, label = "") { if ((reply.isNotBlank() || pending.isNotEmpty()) && hasDialog) editor = "done" else setState("DONE") }
                                    else -> StateKey(s, 34.dp, label = "") { setState(s) }
                                }
                                // A DONE task goes to the archive.org beside its file; the desk's ARCHIVED list restores it.
                                if (state == "DONE" && !locked) PressTab(if (p.console) "[archive]" else "Archive", { editor = ""; edit(JSONObject().put("action", "archive"), null) }, small = true)
                                // Any task the user discards goes to the trash.org beside its file for 30 days; the desk's TRASH list restores it.
                                // A task an agent is on waits for it to stop (org-edit trash).
                                val running = state == "WORK" && d.optJSONArray("tags")?.let { t -> (0 until t.length()).any { t.optString(it) == "live" } } == true
                                if (!locked && !running) PressTab(if (p.console) "[delete]" else "Delete", { editor = ""; edit(JSONObject().put("action", "trash"), null) }, small = true)
                            }
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(
                                    when {
                                        locked -> "${d.optString("file")} is rebuilt by another program, so only TODO and DONE are set here."
                                        state.isEmpty() -> "A note is a heading with no state."
                                        state == "AUTO" -> "Queued. To change who runs it, move it to TODO first."
                                        state == "WORK" -> "Running. Moving it does not stop the agent."
                                        else -> "Choose AUTO to pick an agent in Assigned."
                                    },
                                    Modifier.weight(1f), style = t.meta.copy(color = p.surfaceMuted),
                                )
                                PressTab("cancel", { editor = "" }, kind = Press.Quiet, small = true)
                            }
                        } else Column(Modifier.weight(1f).padding(start = 6.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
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
                            } else {
                                Text(
                                    d.optString("title") + if (renamable) "\u00A0\u00A0✎" else "", style = t.title.copy(color = p.surfaceInk),
                                    modifier = if (renamable) Modifier.semantics { role = Role.Button; contentDescription = "Edit the title" }.clickable { renaming = true; title = d.optString("title") } else Modifier,
                                )
                                if (!banded) Row(verticalAlignment = Alignment.CenterVertically) { Box(Modifier.weight(1f, fill = false)) { projectName() }; shortNumber(false) }
                                // A calendar entry's own time, its first active timestamp (heading.mjs taskPage when).
                                val whenLabel = page?.optJSONObject("when")?.optString("label") ?: ""
                                if (whenLabel.isNotEmpty()) Text((if (p.console) "at " else "◷ ") + whenLabel, style = t.meta.copy(color = p.surfaceInk), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                },
                rest = {
                    Column {
                        val headline = d.optString("headline")
                        if (headline.isNotEmpty()) Text("“$headline”", Modifier.padding(start = 14.dp, end = 14.dp, bottom = 4.dp), style = t.lettering.copy(color = p.surfaceInk.copy(alpha = 0.85f)), maxLines = 3, overflow = TextOverflow.Ellipsis)
                        Perforation(Modifier.padding(top = 4.dp))
                        // Assigned, opened, takes the fields' place (Jon, 2026-12-14): who has it, and who to hand it to.
                        if (editor == "assign") Column(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, top = 6.dp, bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                AssigneeArt(agent.isNotEmpty(), assigneeHarness, colours, 36, state == "WORK")
                                Column(Modifier.weight(1f).padding(start = 10.dp)) {
                                    Text(agentName.ifEmpty { "nobody" }, style = t.row.copy(color = if (agentName.isEmpty()) p.surfaceMuted else p.surfaceInk), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text(
                                        if (agent.isEmpty()) "June or the dispatcher picks when it is queued."
                                        else listOf(assigneeHarness, "on " + host.ifEmpty { "any host" }, when (state) { "WORK" -> "working"; "AUTO" -> "queued"; else -> "" }).filter { it.isNotEmpty() }.joinToString(" · "),
                                        style = t.meta.copy(color = p.surfaceMuted),
                                    )
                                }
                                PressTab("done", { editor = ""; handoff = null }, small = true)
                            }
                            AssignSheet(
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
                                titled = false,
                            )
                        } else Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            val snoozable = actions.snooze != null && datable && (state == "LOOK" || (state == "HOLD" && d.optString("ask").isNotEmpty()))
                            AssignedField(agentName, host, agent.isNotEmpty(), assigneeHarness, colours, assignable || (!readOnly && agentName.isNotEmpty()), state == "WORK", Modifier.weight(1.2f), cheering) { editor = "assign" }
                            // While it needs the user, Scheduled is where it is snoozed (Jon, 2026-12-19: not a row of its own).
                            TicketField(
                                "Scheduled", if (snoozable && snoozed) "snoozed · " + d.optString("scheduledLabel").ifEmpty { "later" } else d.optString("scheduledLabel"),
                                d.optBoolean("hasScheduled"), datable, Modifier.weight(1f), unset = if (snoozable) "snooze…" else null,
                            ) { editor = if (snoozable) "snooze" else "schedule" }
                            TicketField("Deadline", d.optString("deadlineLabel"), d.optBoolean("hasDeadline"), datable, Modifier.weight(1f)) { editor = "deadline" }
                        }
                    }
                },
                line = {
                    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = 8.dp, end = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                        // Folded, the stamp unfolds the ticket with its keys open.
                        StateStamp(state, small = true, enabled = !readOnly && !busy, open = editor == "state", working = atWork) {
                            editor = "state"
                            openTicket()
                        }
                        Row(
                            Modifier.weight(1f).heightIn(min = 48.dp).semantics { role = Role.Button; contentDescription = "Unfold the ticket" }
                                .clickable(onClick = unfold)
                                .padding(start = 4.dp, top = 6.dp, bottom = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text(d.optString("title"), style = t.row.copy(color = p.surfaceInk), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                val due = d.optString("deadlineLabel").let { if (it.isEmpty()) "" else "due $it" }
                                Text(listOf(if (host.isNotEmpty() && agentName.isNotEmpty()) "$agentName · $host" else agentName, due).filter { it.isNotEmpty() }.joinToString(" · ").ifEmpty { project }, style = t.meta.copy(color = p.surfaceMuted), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                            Text(if (p.console) "[+]" else "▾", Modifier.padding(start = 10.dp), style = t.row.copy(color = p.surfaceMuted))
                        }
                    }
                },
                modifier = Modifier.fillMaxWidth().background(p.surface).then(ticketPull),
            )
            // The tabs on the ticket's bottom edge, in the navbar's five columns so each sits over its icon there: the
            // terminal's door and floor at the left, desk and the editor's door at the right, June's column between.
            // The tab showing is a folder tab open to the view under it; its door opens the raw view of the same thing.
            TicketTabs(
                at = pager.currentPage + pager.currentPageOffsetFraction, asked = d.optBoolean("asked"),
                terminal = { half, tight -> TicketLink(Glyph.Terminal, "Herdr", tight, herdr != null, { herdr?.let(actions.open) }, half, end = true, onHold = if (sessions.size > 1) ({ editor = "sessions" }) else null) },
                editor = { half, tight -> TicketLink(Glyph.Editor, "Emacs", tight, emacs != null, { emacs?.let(actions.editor) }, half, end = false) },
                watch = { cell -> if (actions.watch != null && d.optString("id").isNotEmpty()) WatchKey(watched, enabled = !readOnly && !locked, wide = cell) { actions.watch.invoke(!watched) } },
                pick = { go(it) },
            )
            if (!readOnly && (busy || notice.isNotEmpty() || pageNote.startsWith("error") || page?.optBoolean("stale") == true)) Row(
                Modifier.fillMaxWidth().padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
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

            // It folds only while the view has more below to show (Jon, 2026-12-14: no folding for nothing).
            val scroll = remember(fold, deskList) { FoldScroll(fold, { taskbar.top >= ShortSheet }) { lists[pager.currentPage].canScrollForward } }
            Box(Modifier.weight(1f).fillMaxWidth().onFocusChanged { contentFocused = it.hasFocus }) {
                androidx.compose.foundation.pager.HorizontalPager(
                    pager,
                    Modifier.fillMaxSize().nestedScroll(scroll),
                    beyondViewportPageCount = 1, key = { views[it] }, userScrollEnabled = false,
                ) { i ->
                    val shown = views[i]
                    when {
                        shown == "task" && reading != null -> DocumentView(reading, deskList, docOpen, { tabs.opened[reading.link] = it }, actions.open)
                        page == null && pageNote != "unsupported" && shown != "dialog" -> Text(
                            if (pageNote.startsWith("error")) "Couldn't read the heading: ${pageNote.removePrefix("error: ")}" else "Reading the heading…",
                            Modifier.fillMaxSize().padding(20.dp), style = t.meta.copy(color = p.muted),
                        )
                        shown == "task" -> TaskView(page, d, taskList, key, revision, readOnly || locked, actions, edit, opened, { opened = it }) { name, value -> copy(context, name, value) }
                        // A passage selected in an agent's words goes into the reply as a quote (QuotableSelection).
                        else -> androidx.compose.runtime.CompositionLocalProvider(LocalQuote provides if (readOnly) null else { passage: String -> onReply(quoteReply(reply, passage)); Unit }) {
                            DialogView(page, d, dialogList, colours, actions.open, foreground && view == "dialog", { writing }, { newestShows = it }, toNewest && (page != null || pageNote == "unsupported"), sessionView) { toNewest = false }
                        }
                    }
                }
                ToEnd(lists[pager.currentPage], fold, Modifier.align(Alignment.BottomEnd))
            }
            // What the reply has to say, over the bar: its files, and who hears it when that is not a live session.
            if (canReply && view == "dialog") ReplyNotes(pending, picks, sayNote, if (toSession) "" else answer.optString("hint"))
            if (sheetSlot == null) Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).background(p.field, p.corner(23.dp)).border(1.dp, p.rule, p.corner(23.dp))) { bar(Modifier) }
        }
    }

    // The editors the ticket's fields open.
    if (editor == "done") AlertDialog(
        onDismissRequest = { editor = "" },
        title = { Text("Close it with your reply?") },
        text = { Text("Your unsent reply is still on the floor." + tooManyFiles(pending.size).let { if (it.isEmpty()) "" else " $it." }) },
        confirmButton = {
            TextButton({
                editor = ""
                sendReply(guarded(replyChange(false).put("close", true)))
            }, enabled = pending.size <= ReplyFiles) { Text("Send it and close") }
        },
        dismissButton = { TextButton({ setState("DONE") }) { Text("Close, keep the draft") } },
    )
    // Snoozing, from Scheduled: its times, each with when it comes back, or Wake while it sleeps; another time picks a
    // day as Scheduled does, and snoozes until it.
    val snoozeTo = actions.snooze
    if (editor == "snooze" && snoozeTo != null) {
        val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet({ editor = "" }, sheetState = sheet, containerColor = p.page, contentColor = p.pageInk) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(if (p.console) (if (snoozed) "snoozed:" else "snooze until:") else if (snoozed) "SNOOZED" else "SNOOZE UNTIL", style = t.label.copy(color = p.muted))
                if (snoozed) FieldRow("Wake now", onClick = { editor = ""; snoozeTo("none") }) { FieldValue("until " + d.optString("scheduledLabel").ifEmpty { "later" }, muted = true) }
                else {
                    for ((label, until) in snoozeChoices()) FieldRow(label.replace(Regex(" \\d+:\\d\\d$"), ""), onClick = { editor = ""; snoozeTo(until); actions.nextNeed() }) { FieldValue(until.substring(11), muted = true) }
                    FieldRow("Another time…", last = true, onClick = { editor = "snoozeAt" }) { FieldValue("") }
                }
            }
        }
    }
    if (editor == "schedule" || editor == "deadline" || editor == "handoff" || editor == "snoozeAt") WhenDialogs(
        title = when (editor) { "deadline" -> "Deadline"; "handoff" -> "Start at"; "snoozeAt" -> "Snooze until"; else -> if (d.optBoolean("repeats")) "Scheduled, keeping its repeat" else "Scheduled" },
        start = d.optJSONObject(if (editor == "deadline") "deadline" else "scheduled") ?: JSONObject(),
        canClear = editor != "handoff" && editor != "snoozeAt" && d.optBoolean(if (editor == "deadline") "hasDeadline" else "hasScheduled"),
        onPicked = { at ->
            if (editor == "handoff") { handoff = handoff?.copy(start = at); editor = "assign" }
            else if (editor == "snoozeAt") { editor = ""; snoozeTo?.invoke(at); actions.nextNeed() }
            else { edit(JSONObject().put("action", editor).put("when", at), null); editor = "" }
        },
        onClear = { edit(JSONObject().put("action", editor).put("when", "none"), null); editor = "" },
        onDismiss = { editor = if (editor == "handoff") "assign" else "" },
    )
    if (editor == "sessions") {
        val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet({ editor = "" }, sheetState = sheet, containerColor = p.page, contentColor = p.pageInk) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(if (p.console) "sessions:" else "SESSIONS, NEWEST FIRST", style = t.label.copy(color = p.muted))
                for (s in page?.optJSONArray("sessions").objects().reversed()) {
                    val label = s.optString("label").ifEmpty { "${s.optString("harness")}@${s.optString("host")}" }
                    FieldRow(label, onClick = { editor = ""; actions.open(s.optString("link")) }) { FieldValue(s.optString("started").ifEmpty { s.optString("host") }, muted = true) }
                }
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
    defaultHost: String, colours: Colours, held: Handoff?, pick: (Handoff?) -> Unit, later: () -> Unit, confirm: (Handoff) -> Unit, titled: Boolean = true,
) {
    val p = LocalPalette.current
    val t = p.type
    if (titled) Text(if (agentName.isEmpty()) "Assigned · nobody yet" else "Assigned · now $agentName${if (host.isNotEmpty()) " on $host" else ""}", style = t.title.copy(color = p.pageInk))
    if (!assignable) {
        Text(
            when (d.optString("state")) {
                "AUTO" -> "Queued for its agent. To assign another, move it to TODO first; its schedule stays."
                "WORK" -> "Running now. It changes hands once it stops: wait for LOOK, or move it to HOLD."
                "DONE" -> "Done. Move it back to TODO to assign it."
                "" -> "A note. Give it a state first: TODO, then an agent."
                else -> "This task can't be assigned from here."
            },
            style = t.body.copy(color = p.muted),
        )
        return
    }
    if (held == null) {
        Text(if (p.console) "assign to:" else "ASSIGN TO", style = t.label.copy(color = p.muted))
        // The roster as the crew draws it, four to a row (Jon, 2026-12-14: a list ran off the sheet), the one it names
        // picked.
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            for (row in clankers.chunked(4)) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                for (c in row) {
                    val now = c.slug == d.optString("agent")
                    val card = JSONObject().put("name", c.name).put("harness", c.harness).put("where", "${c.harness} · ${c.host}").put("mood", if (now) "work" else "rest")
                    ClankerTile(card, colours, Modifier.weight(1f).semantics { selected = now }, picked = now) { pick(Handoff(c.slug, c.host, "", c.name, fixed = true)) }
                }
                repeat(4 - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
        Text(if (p.console) "harness:" else "HARNESS", style = t.label.copy(color = p.muted))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (a in agents) Stamp(a, colours.frame(a, p), on = false, tilt = 0f) { pick(Handoff(a, host.ifEmpty { defaultHost }, "")) }
        }
        return
    }
    val starts = d.optString("starts")
    val start = if (held.start.isNotEmpty()) held.start.replace("T", " ") else if (starts == "now") "now" else "at its schedule, $starts"
    Text("Assign to ${held.name} on ${held.host.ifEmpty { "its host" }}, starting $start?", style = t.row.copy(color = p.pageInk))
    Text("This queues it for the dispatcher; nothing runs until you confirm.", style = t.meta.copy(color = p.muted))
    if (!held.fixed && hosts.size > 1) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("on", Modifier.padding(top = 9.dp, end = 4.dp), style = t.label.copy(color = p.muted))
        for (h in hosts) Stamp(h, p.line, on = h == held.host, tilt = 0f) { pick(held.copy(host = h)) }
    }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        PressTab(if (held.start.isEmpty() && starts == "now") "Assign now" else "Assign", { confirm(held) }, kind = Press.Primary)
        PressTab(if (held.start.isNotEmpty()) "Change start" else "Start later…", later)
        PressTab("Back", { pick(null) }, kind = Press.Quiet)
    }
}

/** The Task view: the heading's own text, then its sections in order and nesting, each folding; checklists tick. */
@Composable
private fun TaskView(page: JSONObject?, d: JSONObject, list: LazyListState, key: String, revision: String, readOnly: Boolean, actions: TaskSheetActions, edit: (JSONObject, JSONObject?) -> Unit, opened: Set<String>, onOpened: (Set<String>) -> Unit, onCopy: (String, String) -> Unit) {
    val p = LocalPalette.current
    val t = p.type
    val isOpen = { k: String -> k in opened }
    val toggle = { k: String -> onOpened(if (k in opened) opened - k else opened + k) }
    val tick: ((Tick) -> Unit)? = if (readOnly || revision.isEmpty()) null else { x ->
        edit(JSONObject().put("action", "checkbox").put("line", x.line).put("text", x.text).put("checked", x.checked).put("partial", x.partial).put("revision", revision), null)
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
    LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 20.dp, vertical = 8.dp)) {
        val body = page?.optJSONArray("body").objects()
        val planning = page?.optJSONObject("planning")
        if (sections.isNotEmpty() || (page?.optInt("all") ?: 0) > 0) item(key = "tools") {
            Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                val all = page?.optInt("all") ?: 0
                val counts = listOfNotNull(
                    if (sections.isNotEmpty()) "${sections.size} section${if (sections.size == 1) "" else "s"}" else null,
                    if (all > 0) "${page?.optInt("done")} of $all checked" else null,
                )
                Text(counts.joinToString(" · "), Modifier.weight(1f), style = t.meta.copy(color = p.muted))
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
                    if (s.optString("title") == "Sessions") SessionList(
                        s.optJSONArray("blocks").objects().flatMap { b -> b.optJSONArray("items").objects() }.flatMap { it.optJSONArray("runs").objects() }.filter { it.optString("kind") == "link" }, actions.open,
                    )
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
        // The drawer, grouped by what each property is for, at the end of the desk (Jon, 2026-12-14: one tab, not two).
        val props = page?.optJSONArray("properties").objects()
        for ((group, words) in PropertyGroups) {
            val these = props.filter { it.optString("group") == group }
            if (these.isEmpty()) continue
            // Settings starts folded, kept open with the sections as props:setting (Jon, 2026-12-15), as on the desktop.
            val folds = group == "setting"
            val shown = !folds || isOpen("props:setting")
            item(key = "g|$group") {
                Column(Modifier.padding(top = 12.dp)) {
                    SectionRule(words.first.uppercase() + " · ${these.size}", expanded = if (folds) shown else null, onClick = if (folds) ({ toggle("props:setting") }) else null)
                    if (!shown) return@Column
                    Text(words.second, Modifier.padding(bottom = 4.dp), style = t.meta.copy(color = p.muted))
                    these.forEachIndexed { i, prop ->
                        if (i > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(p.rule.copy(alpha = 0.5f)))
                        PropertyRow(prop, key, onCopy)
                    }
                }
            }
        }
        item(key = "foot") { ViewFoot() }
    }
}

/** SECTION's key and those of the sections inside it. */
private fun keysUnder(section: JSONObject): List<String> = listOf(section.optString("key")) + section.optJSONArray("children").objects().flatMap(::keysUnder)

/**
 * The sheet's tab now and the one it opened on, and what its documents keep while it is up: each one's place, by its
 * trail, and the sections open in it once the reader has folded or opened one, by its link.
 */
internal class SheetTabs {
    // Keep the parsed heading while its replacement is computed on a return visit.
    var page: JSONObject? = null
    val fold = Fold(mutableFloatStateOf(0f))
    val pending = androidx.compose.runtime.mutableStateListOf<Attachment>()
    val sending = mutableStateOf<Sent?>(null)
    var at = "task"
    var opening = "task"
    val lists = mutableMapOf<String, LazyListState>()
    val opened = androidx.compose.runtime.mutableStateMapOf<String, Set<String>>()
}

/**
 * A linked document the desk reads in place of its task (Jon, 2026-12-14): PAGE is heading.mjs documentPage of the
 * daemon's reply, or null with a NOTE why not yet; LINE says it is one heading of its file. BACK goes up a level, to
 * BACKTO; HOME straight to the task from deeper in; TASK opens the heading's own sheet when it is one; EDITOR the same
 * place in the Editor.
 */
internal class Reading(
    val trail: String, val link: String, val page: JSONObject?, val line: Boolean, val note: String, val backTo: String,
    val back: () -> Unit, val home: (() -> Unit)?, val task: (() -> Unit)?, val editor: (() -> Unit)?,
)

/** A document as the desk reads it: its file and title, then its words and sections as the Task view draws them. */
@Composable
private fun DocumentView(reading: Reading, list: LazyListState, opened: Set<String>, onOpened: (Set<String>) -> Unit, open: (String) -> Unit) {
    val p = LocalPalette.current
    val t = p.type
    val page = reading.page
    // Every block a row of its own, so a long document is drawn as it is scrolled to.
    class Row(val key: String, val depth: Int, val section: JSONObject?, val block: JSONObject?)
    val rows = remember(page, opened) {
        buildList {
            fun blocks(of: String, depth: Int, blocks: List<JSONObject>) = blocks.forEachIndexed { i, b -> add(Row("b|$of|$i", depth, null, b)) }
            fun walk(s: JSONObject, depth: Int) {
                val key = s.optString("key")
                add(Row("s|$key", depth, s, null))
                if (key !in opened) return
                blocks(key, depth + 1, s.optJSONArray("blocks").objects())
                s.optJSONArray("children").objects().forEach { walk(it, depth + 1) }
            }
            blocks("", 0, page?.optJSONArray("body").objects())
            page?.optJSONArray("sections").objects().forEach { walk(it, 0) }
        }
    }
    LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 20.dp, vertical = 8.dp)) {
        item(key = "head") {
            Column(Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                val path = page?.optString("path") ?: ""
                // The whole file, when only a heading of it is here.
                if (path.isNotEmpty()) Text(
                    if (reading.line) "in $path" else path,
                    if (reading.line) Modifier.heightIn(min = 32.dp).clickable(role = Role.Button) { open("file:$path") } else Modifier,
                    style = t.meta.copy(color = p.muted, textDecoration = if (reading.line) TextDecoration.Underline else null), maxLines = 1, overflow = TextOverflow.StartEllipsis,
                )
                Row(verticalAlignment = Alignment.CenterVertically) {
                    page?.optString("state")?.takeIf { it.isNotEmpty() }?.let { StateKey(it, modifier = Modifier.padding(end = 8.dp)) }
                    Text(page?.optString("title") ?: Trail.name(reading.link), style = t.title.copy(color = p.pageInk))
                }
                val note = reading.note.ifEmpty { page?.optString("note") ?: "" }.ifEmpty { if (page != null && rows.isEmpty()) "Nothing in it yet." else "" }
                if (note.isNotEmpty()) Text(note, style = t.meta.copy(color = p.muted))
            }
        }
        items(rows, key = { it.key }) { r ->
            val s = r.section
            if (s != null) Column(Modifier.fillMaxWidth().padding(top = if (r.depth == 0) 6.dp else 0.dp)) {
                if (r.depth == 0) Box(Modifier.fillMaxWidth().height(1.5.dp).background(p.rule))
                val key = s.optString("key")
                SectionHead(s.optString("label"), s.optString("state"), r.depth, key in opened, s.optInt("done"), s.optInt("all")) { onOpened(if (key in opened) opened - key else opened + key) }
            } else Box(Modifier.padding(start = (14 * r.depth).dp, top = 4.dp, bottom = 4.dp)) { OrgBlocks(listOfNotNull(r.block), p.pageInk, p.muted, t.body, open, null) }
        }
        item(key = "foot") { ViewFoot() }
    }
}

/**
 * The sheet's bar while its desk reads a document, in the desk tools' place: back, named by what is there, then the
 * document's sections, its own task's sheet, the Editor, and straight back to the task. The desktop's DocBar.qml has the
 * same.
 */
@Composable
private fun DocTools(modifier: Modifier, reading: Reading, sections: (() -> Unit)?, allOpen: Boolean) {
    val p = LocalPalette.current
    Row(modifier.fillMaxWidth().heightIn(min = 46.dp).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier.weight(1f).heightIn(min = 46.dp).clickable(role = Role.Button, onClickLabel = "Back") { reading.back() }.padding(start = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            androidx.compose.material3.Icon(ToolPrevious, "Back to", Modifier.size(21.dp), tint = p.pageInk)
            Text(reading.backTo, Modifier.padding(start = 10.dp, end = 6.dp), style = p.type.row.copy(color = p.pageInk), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        @Composable
        fun tool(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, act: (() -> Unit)?) = Box(
            Modifier.width(46.dp).heightIn(min = 46.dp).clickable(enabled = act != null, role = Role.Button) { act?.invoke() }, contentAlignment = Alignment.Center,
        ) { androidx.compose.material3.Icon(icon, label, Modifier.size(21.dp), tint = p.pageInk.copy(alpha = if (act != null) 1f else 0.3f)) }
        tool(if (allOpen) ToolFold else ToolUnfold, if (allOpen) "Fold all sections" else "Open all sections", sections)
        reading.task?.let { tool(ToolTask, "Open this task's sheet", it) }
        tool(ToolEdit, "Open in the Editor", reading.editor)
        reading.home?.let { tool(CloseIcon, "Back to the task", it) }
    }
}

private val ToolTask by lazy { strokeIcon("Task", "M6 3.5h12a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 19V5A1.5 1.5 0 0 1 6 3.5ZM8.5 12.5l2.5 2.5 4.5-5.5") }
private val ToolEdit by lazy { strokeIcon("Edit", "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4") }

/** The heading's session links that none of THREADS (board.mjs taskThreads) stands for, as board.mjs strayLinks. */
private fun strayLinks(page: JSONObject?, threads: List<JSONObject>): List<JSONObject> {
    val known = threads.map { it.optString("session") }.filter { it.isNotEmpty() }
    return page?.optJSONArray("sessionLinks").objects().filter { l -> known.none { it in l.optString("target") } }
}

/** Session links as tappable rows, newest last as Org keeps them. */
@Composable
private fun SessionList(links: List<JSONObject>, open: (String) -> Unit) {
    val p = LocalPalette.current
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
 * The floor view: any session link the run bar does not show, the picked session's thread under what was said before it (folded
 * to a line while there is a thread to read) and the live line where its answer will come, then the question the task
 * asks and the user's words still to be read. The reply is the sheet's bar, under it (WRITING while it is typed in);
 * SHOWING says the view is the tab in front. Opened for an agent's reply or a question (TONEWEST), at the newest, saying so once there (ARRIVED). Without
 * the heading's text (an older June), the boards' Dialog entries stand in, without notices.
 */
@Composable
private fun DialogView(page: JSONObject?, d: JSONObject, list: LazyListState, colours: Colours, open: (String) -> Unit, showing: Boolean, writing: () -> Boolean, newest: (Boolean) -> Unit, toNewest: Boolean, sv: SessionView?, arrived: () -> Unit) {
    val p = LocalPalette.current
    // A boards' entry as a message: the same words without notices or grouping.
    val stand = { e: JSONObject ->
        val kind = e.optString("kind")
        JSONObject().put("kind", "message").put("key", e.optString("key")).put("text", e.optString("text")).put("at", "").put("first", true).put("last", true)
            .put("who", JSONObject().put("kind", if (kind == "dispatcher") "agent" else kind).put("name", e.optString("who")).put("harness", d.optString("harness")))
            .put("blocks", org.json.JSONArray().put(JSONObject().put("kind", "para").put("runs", org.json.JSONArray().put(JSONObject().put("kind", "text").put("text", e.optString("text"))))))
            .put("words", e.optString("text").split(Regex("\\s+")).size)
    }
    val board = d.optJSONArray("dialog").objects()
    val thread = page?.optJSONArray("thread").objects().ifEmpty { board.map(stand) }
    val said = floorDialog(thread, board, d.optString("ask"), d.optJSONArray("waiting").strings(), stand)
    // A session the heading's :SESSIONS: drawer links that the run bar does not show, above what was said.
    val stray = strayLinks(page, sv?.all.orEmpty())
    val sessionsHead: @Composable () -> Unit = {
        if (stray.isNotEmpty()) Column(Modifier.fillMaxWidth().padding(bottom = 8.dp)) {
            SessionList(stray, open)
            Box(Modifier.fillMaxWidth().padding(top = 8.dp).height(1.5.dp).background(p.rule))
        }
    }
    // The picked session's thread (board.mjs threadRows of the daemon's thread reply), read again whenever the session
    // moves.
    val s = sv?.picked
    val sessionKey = s?.optString("key") ?: ""
    val read = if (s != null) sv.threads.of(sessionKey) else null
    // How many rows of its middle are open, and where the middle's end is held while the sheet is up (board.mjs threadFold).
    var opened by remember(sessionKey) { androidx.compose.runtime.mutableIntStateOf(0) }
    var foldHold by remember(sessionKey) { mutableStateOf("") }
    // The live line (board.mjs liveShow): what the session is doing, from the moment words go to it until its answer;
    // asked of the daemon every two seconds while this view is in front and the session is at work.
    val inFront = showing && LocalSheetCover.current?.showing != false
    val activity = if (sv != null) sv.threads.activity(sessionKey) else null
    val sentAt = sv?.sentAt ?: 0L
    var lively by remember(sessionKey) { mutableStateOf<JSONObject?>(null) }
    LaunchedEffect(s, activity, sentAt, inFront) {
        while (sv != null && s != null && inFront) {
            lively = runCatching { sv.threads.live(s, activity, sentAt) }.getOrNull()
            if (lively?.optBoolean("watch") != true) break
            kotlinx.coroutines.delay(1_000)
        }
    }
    val live = lively?.optJSONObject("line")
    val watch = lively?.optBoolean("watch") == true
    val latestSession by androidx.compose.runtime.rememberUpdatedState(s)
    LaunchedEffect(sessionKey, inFront, watch) { while (inFront && watch) { latestSession?.let { sv?.threads?.poll(it) }; kotlinx.coroutines.delay(2_000) } }
    // A turn begun or ended: the thread has new words to read, the user's taken up or the agent's answer.
    val turn = activity?.takeIf { it.has("ended") }?.let { "${it.optLong("at")}|${it.optBoolean("ended")}" } ?: ""
    var turnSeen by remember(sessionKey) { mutableStateOf("") }
    LaunchedEffect(sessionKey, turn) {
        if (turn.isEmpty()) return@LaunchedEffect
        if (turnSeen.isNotEmpty() && turnSeen != turn) s?.let { sv?.threads?.fetch(it) }
        turnSeen = turn
    }
    val rows by androidx.compose.runtime.produceState<JSONObject?>(null, read, opened, foldHold, live != null) { value = if (sv != null && read != null && !read.has("error")) runCatching { sv.threads.rows(read, opened, foldHold, live != null) }.getOrNull() else null }
    LaunchedEffect(sessionKey, s?.optString("stamp")) { if (s != null && s.optBoolean("readable")) sv.threads.fetch(s) }
    val rowList = rows?.optJSONArray("rows").objects()
    val note = when {
        s == null -> ""
        !s.optBoolean("readable") -> "${s.optString("who")} sessions cannot be read here yet; open its terminal."
        read == null -> "reading…"
        read.has("error") -> read.optString("error")
        rows != null && rowList.isEmpty() -> rows?.optString("empty") ?: ""
        rows?.optBoolean("earlier") == true -> "Earlier turns are in the session's terminal."
        else -> ""
    }
    val lastFinal = rowList.lastOrNull { it.optBoolean("final") }?.optString("text") ?: d.optJSONObject("reply")?.optString("text") ?: ""
    // The floor's thread (Jon, 2026-12-14): its middle folded behind a count, its first prompt clamped until opened,
    // the newest reply with its copy.
    val fold = rows?.optJSONObject("fold")
    val foldFrom = fold?.optInt("from") ?: 0
    val foldTo = fold?.optInt("to") ?: 0
    val foldHidden = fold?.optInt("hidden") ?: 0
    // The rows still folded, from FOLDAT to FOLDTO; the fold's own item stands there, once all are open, too.
    val foldAt = fold?.optInt("at") ?: 0
    val foldLeft = fold?.optInt("left") ?: 0
    LaunchedEffect(sessionKey, fold?.optString("hold")) { if (foldHold.isEmpty() && rowList.isNotEmpty()) foldHold = fold?.optString("hold").orEmpty() }
    var promptOpen by remember(sessionKey) { mutableStateOf(false) }
    val lastFinalIndex = rowList.indexOfLast { it.optBoolean("final") }
    val rowsShown = if (foldHidden == 0) rowList.size else rowList.size - foldLeft + 1
    if (thread.isEmpty() && said.waiting.isEmpty() && sv == null) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp)) {
            sessionsHead()
            Column(Modifier.fillMaxWidth().padding(12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(if (p.console) "-- nobody yet --" else "Nobody has worked on this yet", style = p.type.title.copy(color = p.pageInk))
            }
        }
        return
    }
    // Dialog's older entries fold over the session's thread, until opened or while there is no thread to read.
    var earlierOpened by remember(d.optString("key")) { mutableStateOf<Boolean?>(null) }
    val earlierFold = sv != null && said.earlier.isNotEmpty()
    val earlierOpen = earlierOpened ?: (s == null || !s.optBoolean("readable") || read?.has("error") == true)
    // Read from the top, oldest first, as the Task view is. The end: the last item, an empty foot, so going to it shows
    // the whole of a long newest message's end.
    val end = (if (stray.isNotEmpty()) 1 else 0) + (if (sv != null) 1 + rowsShown else 0) + (if (earlierFold) 1 else 0) +
        (if (earlierOpen) said.earlier.size else 0) + (if (said.asks != null) 1 else 0) + (if (live != null) 1 else 0) + said.waiting.size
    // Opening the middle, the next rows come where the button was and it slides down past them (OPENING). Folding it, the
    // rows of it on the screen roll up over the button, which keeps its place, and the rest go at once (ROLLING, ROLLED
    // of their height left).
    val foldBase = (if (stray.isNotEmpty()) 1 else 0) + 1 + (if (earlierFold) 1 else 0) + (if (earlierOpen) said.earlier.size else 0)
    val foldNow = foldAt * 1000 + foldLeft
    var opening by remember(sessionKey) { mutableStateOf(false) }
    var openedFrom by remember(sessionKey) { mutableStateOf<Int?>(null) }
    var rolling by remember(sessionKey) { mutableStateOf<Triple<Int, IntRange, Int>?>(null) }
    val rolled = remember(sessionKey) { Animatable(1f) }
    val rollRows = rolling?.takeIf { it.first == foldNow }?.second
    val folding = androidx.compose.runtime.rememberCoroutineScope()
    fun openMiddle() {
        if (opening || rolling != null) return
        val step = fold?.optInt("step") ?: 0
        // From here on, so the list has every row's place before any of them moves.
        opening = true
        folding.launch {
            repeat(2) { androidx.compose.runtime.withFrameNanos {} }
            openedFrom = foldNow
            opened = if (step >= foldLeft) 1_000_000 else opened + step
            kotlinx.coroutines.delay(500)
            opening = false
        }
    }
    fun closeMiddle() {
        if (opening || rolling != null) return
        val shown = list.layoutInfo.visibleItemsInfo
        val button = shown.firstOrNull { it.key == "fold|$sessionKey" } ?: return
        val some = shown.map { it.index - foldBase }.filter { it in foldFrom until foldAt }
        val kept = (some.minOrNull() ?: foldAt) until foldAt
        rolling = Triple(foldNow, kept, button.offset)
        folding.launch {
            val at = foldBase + foldFrom + kept.count()
            rolled.snapTo(1f)
            list.requestScrollToItem(at, -button.offset)
            rolled.animateTo(0f, tween(280)) { if (rolling != null) list.requestScrollToItem(at, -button.offset) }
            // Until the rows without them are here, they stay rolled up.
            opened = 0
        }
    }
    // Held by its place and not by its item, the list keeps what is above the new rows still, whatever is at its top.
    androidx.compose.runtime.SideEffect {
        if (openedFrom != null && openedFrom != foldNow) { list.requestScrollToItem(list.firstVisibleItemIndex, list.firstVisibleItemScrollOffset); openedFrom = null }
        rolling?.let { (was, _, offset) -> if (was != foldNow) { list.requestScrollToItem(foldBase + foldFrom, -offset); rolling = null } }
    }
    // Opened for an agent's reply or a question, it goes to the newest once, at once.
    LaunchedEffect(toNewest) {
        if (toNewest) {
            list.scrollToItem(maxOf(0, end))
            arrived()
        }
    }
    // A new message (a reply sent here, or one written elsewhere, or the session's next words) comes into view when the
    // reader is near the newest. A reader who scrolled back up meanwhile stays where they are.
    // A session's thread opens at its newest message, as a chat does, once its rows first arrive.
    var landed by remember(sessionKey) { mutableStateOf(false) }
    LaunchedEffect(sessionKey, rowList.isNotEmpty()) {
        if (!landed && rowList.isNotEmpty()) { landed = true; list.scrollToItem(maxOf(0, end)) }
    }
    // The live line counts too, and its answer in its place.
    val newest = "${said.waiting.size}|${said.asks != null}|${rowList.size}|${rowList.lastOrNull()?.optString("key")}|${live != null}"
    var seen by remember { mutableStateOf(newest) }
    LaunchedEffect(newest) {
        if (newest == seen) return@LaunchedEffect
        seen = newest
        if (nearEnd(list.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0, list.layoutInfo.totalItemsCount)) list.animateScrollToItem(maxOf(0, end))
    }
    // The keyboard coming up under a reader at the newest words keeps those in view.
    var atEnd by remember(list) { mutableStateOf(false) }
    var near by remember(list) { mutableStateOf(false) }
    LaunchedEffect(list) { androidx.compose.runtime.snapshotFlow { list.isScrollInProgress }.collect { if (!it) atEnd = !list.canScrollForward } }
    LaunchedEffect(list) {
        androidx.compose.runtime.snapshotFlow { list.layoutInfo.viewportSize.height }.collect {
            if (atEnd && writing() && !list.isScrollInProgress) list.scrollToItem((list.layoutInfo.totalItemsCount - 1).coerceAtLeast(0))
            else if (atEnd && near && !list.isScrollInProgress) list.scrollBy(10_000f)
        }
    }
    // Leaving the end takes further than reaching it: the answers going makes the page longer, which must not bring them back.
    val slack = with(androidx.compose.ui.platform.LocalDensity.current) { 280.dp.toPx() }
    LaunchedEffect(list) {
        androidx.compose.runtime.snapshotFlow {
            val at = list.layoutInfo
            val last = at.visibleItemsInfo.lastOrNull()
            val left = if (last == null || last.index < at.totalItemsCount - 1) Float.MAX_VALUE else (last.offset + last.size - at.viewportEndOffset).toFloat()
            if (!list.canScrollForward) true else if (left > slack) false else null
        }.collect { if (it != null && it != near) { near = it; newest(it) } }
    }
    LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp, vertical = 8.dp)) {
        // Each item's own key (heading.mjs gives every one); a repeat, which would crash the list, gets a suffix.
        val keys = HashMap<String, Int>()
        if (stray.isNotEmpty()) item(key = "sessions") { sessionsHead() }
        if (sv != null && s != null) {
            item(key = "thread-head") { ThreadHead(sv, colours, note) }
        }
        if (earlierFold) item(key = "earlier") {
            Text(
                (if (p.console) (if (earlierOpen) "[-] " else "[+] ") else if (earlierOpen) "▾ " else "▸ ") + "earlier · ${said.earlier.count { it.optString("kind") != "day" }}",
                Modifier.fillMaxWidth().heightIn(min = 44.dp).semantics { role = Role.Button; stateDescription = if (earlierOpen) "open" else "folded" }
                    .clickable { earlierOpened = !earlierOpen }.padding(vertical = 12.dp),
                style = p.type.label.copy(color = p.muted),
            )
        }
        val entry: @Composable (JSONObject, Boolean) -> Unit = { item, asking ->
            when (item.optString("kind")) {
                "day" -> DaySeparator(item.optString("day"))
                "event" -> ThreadNotice(item)
                else -> ThreadMessage(item, colours, asking, open)
            }
        }
        if (earlierOpen) {
            val keyed = said.earlier.map { item ->
                val k = item.optString("kind") + "|" + item.optString("key")
                val n = keys.merge(k, 1, Int::plus)!!
                (if (n > 1) "$k#$n" else k) to item
            }
            items(keyed, key = { it.first }) { (_, item) -> entry(item, false) }
        }
        if (sv != null && s != null) {
            rowList.forEachIndexed { i, r ->
                if (foldHidden > 0 && i == (if (foldLeft > 0) foldAt else foldTo)) item(key = "fold|$sessionKey") {
                    Box((if (opening) Modifier.animateItem(fadeInSpec = null, placementSpec = tween(280), fadeOutSpec = null) else Modifier).fillMaxWidth().heightIn(min = 56.dp), contentAlignment = Alignment.Center) {
                        if (foldLeft > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(p.rule.copy(alpha = 0.6f)))
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                            if (foldLeft > 0) PressTab(fold?.optString("label").orEmpty(), ::openMiddle, small = true)
                            if (foldAt > foldFrom) PressTab(if (foldLeft > 0) "fold" else "fold the middle again", ::closeMiddle, kind = Press.Quiet, small = true)
                        }
                    }
                }
                if (foldHidden > 0 && i >= foldAt && i < foldTo) return@forEachIndexed
                val rolls = rollRows != null && i >= foldFrom && i < foldAt
                if (rolls && i !in rollRows!!) return@forEachIndexed
                item(key = "row|$sessionKey|" + r.optString("kind") + r.optString("key")) {
                    Box(when {
                        rolls -> Modifier.clipToBounds().graphicsLayer { alpha = rolled.value }.layout { it, room -> it.measure(room).let { row -> layout(row.width, (row.height * rolled.value).toInt()) { row.place(0, 0) } } }
                        opening -> Modifier.animateItem(fadeInSpec = tween(280), placementSpec = tween(280), fadeOutSpec = tween(150))
                        else -> Modifier
                    }) {
                        ThreadRow(
                            r, open, s.optString("who"), s.optString("agent"), colours,
                            clamp = if (i == 0 && r.optString("kind") == "you") (if (promptOpen) -1 else fold?.optInt("words") ?: 0) else 0,
                            onPrompt = { promptOpen = !promptOpen },
                            copyText = if (i == lastFinalIndex) lastFinal else "", session = sessionKey,
                        )
                    }
                }
            }
        }
        if (live != null && s != null) item(key = "live") {
            LiveLine(
                live,
                lively?.optString("clock") ?: "",
                s.optString("agent"),
                colours,
                tail = s.optJSONArray("tail").strings().takeLast(6),
                quote = s.optString("line"),
                where = s.optString("host").let { h -> s.optString("terminal").let { t -> if (h.isNotEmpty() && t.isNotEmpty()) "$h/$t" else "" } },
                onOpenTerminal = s.optString("link").takeIf { it.isNotEmpty() }?.let { lnk -> { open(lnk) } },
            )
        }
        // The question, when the task asks one, next to where it is answered; then the user's words still to be read.
        said.asks?.let { q ->
            item(key = "asks") {
                Column(Modifier.fillMaxWidth().padding(top = 14.dp)) {
                    val ago = d.optString("askedAgo")
                    Text(if (p.console) "asks you:" else "ASKS YOU" + if (ago.isEmpty()) "" else " · " + ago.uppercase(), Modifier.padding(bottom = 6.dp), style = p.type.label.copy(color = p.accent))
                    entry(q, true)
                }
            }
        }
        said.waiting.forEachIndexed { i, m -> item(key = "waiting|$i") { entry(m, false) } }
        item(key = "foot") { Spacer(Modifier.height(1.dp)) }
    }
}

/** What the session is doing now, styled like the floor's working card with its live TUI screen snapshot. A tap on it
 * opens that session's terminal, but for its steps, which fold and open in place, to be read. */
@Composable
private fun LiveLine(
    line: JSONObject,
    clock: String,
    harness: String,
    colours: Colours,
    tail: List<String> = emptyList(),
    quote: String = "",
    where: String = "",
    onOpenTerminal: (() -> Unit)? = null,
) {
    val p = LocalPalette.current
    var opened by remember { mutableStateOf(false) }
    val blocked = line.optBoolean("blocked")
    val step = line.optString("text")
    val count = line.optString("count")
    val shape = p.corner(8.dp)
    val border = if (blocked) p.accent else (if (p.console) p.rule else colours.frame(harness, p).copy(alpha = 0.55f))
    Column(
        Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 6.dp)
            .clip(shape)
            .background(if (p.console) androidx.compose.ui.graphics.Color.Transparent else p.surface.copy(alpha = 0.72f))
            .border(1.dp, border, shape)
            .semantics { liveRegion = androidx.compose.ui.semantics.LiveRegionMode.Polite },
    ) {
        Column(
            Modifier.fillMaxWidth()
                .then(if (onOpenTerminal != null) Modifier.clickable(onClickLabel = "Open its terminal", role = Role.Button, onClick = onOpenTerminal) else Modifier)
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Clanker(harness, colours, 22, claws = false, mood = if (blocked) "alert" else "work")
                Text(
                    "${line.optString("who")} ${line.optString("head")}",
                    style = p.type.number.copy(color = if (blocked) p.accent else if (p.console) p.pageInk else colours.frame(harness, p)),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (where.isNotEmpty()) Text("· $where", Modifier.weight(1f), style = p.type.number.copy(color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
                else Spacer(Modifier.weight(1f))
                if (clock.isNotEmpty()) Text((if (p.console) "" else "● ") + clock, style = p.type.number.copy(color = if (blocked) p.accent else p.tone("AUTO")), maxLines = 1)
            }
            if (step.isNotEmpty()) Text(step, style = p.type.body.copy(color = p.muted), maxLines = 2, overflow = TextOverflow.Ellipsis)
            else if (quote.isNotEmpty()) Text("“$quote”", style = p.type.lettering.copy(color = p.pageInk.copy(alpha = 0.9f)), maxLines = 3, overflow = TextOverflow.Ellipsis)
            if (tail.isNotEmpty()) Column(
                Modifier.fillMaxWidth().clip(p.corner(6.dp))
                    .background(if (p.console) p.pageInk.copy(alpha = 0.06f) else if (p.neon) androidx.compose.ui.graphics.Color(0xFF0E0B18) else androidx.compose.ui.graphics.Color(0xFF1B1A1F))
                    .padding(horizontal = 8.dp, vertical = 6.dp),
            ) {
                for (t in tail) Text(
                    t,
                    style = p.type.number.copy(fontSize = 10.sp, lineHeight = 13.sp, fontWeight = androidx.compose.ui.text.font.FontWeight.Normal, letterSpacing = 0.sp, color = if (p.console) p.muted else androidx.compose.ui.graphics.Color(0xFFC9C3DA)),
                    maxLines = 1,
                    overflow = TextOverflow.Clip,
                    softWrap = false,
                )
            }
            if (count.isNotEmpty() || onOpenTerminal != null) Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (count.isNotEmpty()) Text(
                    (if (opened) (if (p.console) "[-] " else "▾ ") else (if (p.console) "[+] " else "▸ ")) + count,
                    Modifier.clickable(onClickLabel = if (opened) "Fold its steps" else "Show its steps") { opened = !opened }.heightIn(min = 40.dp).wrapContentHeight(),
                    style = p.type.meta.copy(color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.weight(1f))
                if (onOpenTerminal != null) Text("open terminal ›", Modifier.padding(vertical = 4.dp), style = p.type.label.copy(color = p.accent), maxLines = 1, softWrap = false)
            }
        }
        if (opened) Column(Modifier.padding(start = 24.dp, end = 12.dp, bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
            for (x in line.optJSONArray("steps").objects()) Text(
                if (x.optString("kind") == "note") "“${x.optString("text")}”" else (if (p.console) "> " else "∴ ") + x.optString("text"),
                style = p.type.meta.copy(color = p.muted),
            )
        }
    }
}

/** How a run stands, for the run bar and its list. */
private fun runStatus(t: JSONObject): String = when {
    !t.optBoolean("live") -> "ended"
    t.optBoolean("working") -> "working"
    t.optString("status") == "blocked" -> "waiting on a prompt"
    else -> "idle"
}

/**
 * The run bar (Jon, 2026-12-14): whose run the thread is, where and how it stands; with more than one, older and newer
 * (‹ ›, newest first as taskThreads lists them) and the list of them all. Then the thread's notes.
 */
@Composable
private fun ThreadHead(sv: SessionView, colours: Colours, note: String) {
    val p = LocalPalette.current
    val s = sv.picked
    val at = sv.all.indexOfFirst { it.optString("key") == s.optString("key") }.coerceAtLeast(0)
    var runsOpen by remember(s.optString("key")) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 4.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
            Clanker(s.optString("agent"), colours, 26, claws = false, mood = if (s.optBoolean("working")) "work" else "rest")
            Column(Modifier.weight(1f).padding(start = 8.dp)) {
                Text(s.optString("who"), style = p.type.row.copy(color = p.pageInk), maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(
                    s.optString("agent") + "@" + s.optString("host") + s.optString("terminal").let { if (it.isEmpty()) "" else " · $it" } + " · " + runStatus(s),
                    style = p.type.meta.copy(color = if (s.optBoolean("working")) p.accent else p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
            if (sv.all.size > 1) {
                Text("‹", Modifier.size(40.dp).semantics { role = Role.Button; contentDescription = "Older session" }.clickable(enabled = at < sv.all.size - 1) { sv.pick(at + 1) }.wrapContentSize(), style = p.type.row.copy(color = if (at < sv.all.size - 1) p.pageInk else p.muted.copy(alpha = 0.5f)))
                Text("${sv.all.size - at}/${sv.all.size}", style = p.type.number.copy(color = p.pageInk))
                Text("›", Modifier.size(40.dp).semantics { role = Role.Button; contentDescription = "Newer session" }.clickable(enabled = at > 0) { sv.pick(at - 1) }.wrapContentSize(), style = p.type.row.copy(color = if (at > 0) p.pageInk else p.muted.copy(alpha = 0.5f)))
                PressTab(if (runsOpen) "sessions ▴" else "sessions ▾", { runsOpen = !runsOpen }, small = true)
            }
        }
        if (runsOpen) sv.all.forEachIndexed { i, t ->
            Row(
                Modifier.fillMaxWidth().heightIn(min = 48.dp).background(if (i == at) p.accent.copy(alpha = 0.12f) else androidx.compose.ui.graphics.Color.Transparent, p.corner(6.dp))
                    .clickable { sv.pick(i); runsOpen = false }.padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Clanker(t.optString("agent"), colours, 20, claws = false, mood = if (t.optBoolean("working")) "work" else "rest")
                Text(t.optString("who") + " · " + t.optString("agent") + "@" + t.optString("host"), Modifier.weight(1f).padding(start = 8.dp), style = p.type.meta.copy(color = p.pageInk), maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text("run ${sv.all.size - i} · " + runStatus(t), style = p.type.meta.copy(color = if (t.optBoolean("working")) p.accent else p.muted))
            }
        }
        if (note.isNotEmpty()) Text(note, style = p.type.lettering.copy(color = p.muted))
    }
}

/**
 * One row of a session's thread (board.mjs threadRows), as a chat (Jon, 2026-12-13: as chatting with an agent in
 * Telegram): the user's words in a bubble on the right, the agent's answer in one on the left, each as wide as its words
 * need with its time under it, both selectable; between them a turn's work on one line that opens, the newest, still
 * going, with its latest note.
 */
@Composable
private fun ThreadRow(row: JSONObject, open: (String) -> Unit, who: String, harness: String, colours: Colours, clamp: Int = 0, onPrompt: () -> Unit = {}, copyText: String = "", session: String = "") {
    val p = LocalPalette.current
    val context = LocalContext.current
    val kind = row.optString("kind")
    val text = row.optString("text")
    val ago = row.optString("ago")
    val linkInk = if (p.neon) p.accent else p.tone("WORK")
    val codeFill = if (p.neon || p.console) p.rule.copy(alpha = 0.35f) else androidx.compose.ui.graphics.Color(0x14000000)
    val mono = androidx.compose.ui.text.SpanStyle(fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace, background = codeFill)
    if (kind == "work") {
        var opened by remember(row.optString("key")) { mutableStateOf(false) }
        val live = row.optBoolean("live")
        Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
            Text(
                (if (opened) (if (p.console) "[-] " else "▾ ") else (if (p.console) "[+] " else "▸ ")) + (if (live) "working" else "worked") + " · " + text,
                Modifier.fillMaxWidth().heightIn(min = 36.dp).clickable { opened = !opened }.padding(vertical = 8.dp), style = p.type.meta.copy(color = p.muted),
            )
            val last = row.optString("last")
            if (live && !opened && last.isNotEmpty()) Text(last, Modifier.padding(start = 14.dp), style = p.type.body.copy(color = p.muted), maxLines = 3, overflow = TextOverflow.Ellipsis)
            if (opened) androidx.compose.foundation.text.selection.SelectionContainer {
                Column(Modifier.padding(start = 14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    for (step in row.optJSONArray("steps").objects()) {
                        if (step.optString("kind") == "note") ThreadWords(step.optString("text"), p.type.body.copy(color = p.muted), linkInk, mono)
                        else Text((if (p.console) "> " else "∴ ") + step.optString("text"), style = p.type.meta.copy(color = p.muted))
                    }
                }
            }
        }
        return
    }
    val you = kind == "you"
    // The agent's words unboxed (Jon, 2026-12-14), under its clanker, name and time; the newest has its copy.
    if (!you) {
        Column(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Clanker(harness, colours, 20, claws = false, mood = "rest")
                Text(who, Modifier.padding(start = 6.dp), style = p.type.label.copy(color = p.pageInk))
                if (ago.isNotEmpty()) Text(ago, Modifier.padding(start = 8.dp), style = p.type.meta.copy(color = p.muted))
            }
            // Split where it names pictures (board.mjs mediaSegments), each under the words that name it.
            val segments = row.optJSONArray("segments").objects()
            if (segments.size > 1) for (segment in segments) {
                QuotableSelection { ThreadWords(segment.optString("text"), p.type.body.copy(color = p.pageInk), linkInk, mono, Modifier.fillMaxWidth()) }
                MediaThumbs(segment.optJSONArray("media").objects(), Modifier.padding(top = 2.dp))
            } else {
                QuotableSelection { ThreadWords(text, p.type.body.copy(color = p.pageInk), linkInk, mono, Modifier.fillMaxWidth()) }
                MediaThumbs(row.optJSONArray("media").objects(), Modifier.padding(top = 2.dp))
            }
            if (copyText.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PressTab("copy", { copy(context, "last reply", copyText) }, small = true)
                aloud(LocalReader.current, session, copyText, harness, if (who == harness) "" else who)?.let {
                    PressTab(if (it.gesture.action == "Play") "read aloud" else it.gesture.action.lowercase(), it.press, small = true)
                }
            }
        }
        return
    }
    val most = (androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp * 0.8f).dp
    // The first prompt, clamped to a few lines (CLAMP its word count; -1 opened, 0 not the first) if it has more.
    val fewLines = with(androidx.compose.ui.platform.LocalDensity.current) { 140.dp.roundToPx() }
    var long by remember(text) { mutableStateOf(false) }
    val clamped = clamp > 0 && long
    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalAlignment = Alignment.End) {
        // A message of pictures alone has no bubble, only them.
        if (text.isNotEmpty()) Box(
            Modifier.widthIn(max = most)
                .inked(shape = RoundedCornerShape(12.dp), edge = p.noteLine, fill = p.noteFill, lift = 0.dp, width = 1.25.dp)
                .padding(horizontal = 12.dp, vertical = 8.dp),
        ) {
            androidx.compose.foundation.text.selection.SelectionContainer {
                ThreadWords(text, p.type.body.copy(color = p.noteInk), linkInk, mono, if (clamp > 0) Modifier.heightIn(max = 140.dp).clipToBounds().onSizeChanged { long = it.height >= fewLines } else Modifier)
            }
            if (clamped) Box(Modifier.matchParentSize().drawWithContent {
                drawContent()
                val h = 36.dp.toPx()
                drawRect(androidx.compose.ui.graphics.Brush.verticalGradient(listOf(p.noteFill.copy(alpha = 0f), p.noteFill), startY = size.height - h, endY = size.height), topLeft = androidx.compose.ui.geometry.Offset(0f, size.height - h))
            })
        }
        MediaThumbs(row.optJSONArray("media").objects(), Modifier.padding(top = 6.dp))
        if (clamp < 0 || clamped) Text(
            if (clamped) "whole prompt · $clamp words" else "clamp the prompt",
            Modifier.heightIn(min = 40.dp).semantics { role = Role.Button }.clickable(onClick = onPrompt).padding(horizontal = 4.dp, vertical = 10.dp),
            style = p.type.button.copy(color = p.noteInk, textDecoration = TextDecoration.Underline),
        )
        if (ago.isNotEmpty()) Text(ago, Modifier.padding(top = 2.dp, start = 4.dp, end = 4.dp), style = p.type.meta.copy(color = p.muted))
    }
}

/** What takes a passage quoted from an agent's words on this sheet: the reply. Null where nothing does. */
internal val LocalQuote = androidx.compose.runtime.staticCompositionLocalOf<((String) -> Unit)?> { null }

private val QuoteKey = Any()

/**
 * Words to select, as SelectionContainer gives them, whose selection menu also offers Quote where LocalQuote takes
 * one (Jon, 2026-12-18, after T3 Code's Cite). The menu hands an item no text, so Quote runs the menu's own Copy,
 * which it keeps from the menu as it opens, and quotes what that put on the clipboard.
 */
@Composable
internal fun QuotableSelection(content: @Composable () -> Unit) {
    val quote = LocalQuote.current
    if (quote == null) { androidx.compose.foundation.text.selection.SelectionContainer { content() }; return }
    val context = LocalContext.current
    val copyItem = remember { arrayOfNulls<androidx.compose.foundation.text.contextmenu.data.TextContextMenuItem>(1) }
    val menu = Modifier
        .quoteFilter { c -> if (c is androidx.compose.foundation.text.contextmenu.data.TextContextMenuItem && c.key == androidx.compose.foundation.text.contextmenu.data.TextContextMenuKeys.CopyKey) copyItem[0] = c; true }
        .quoteItem(QuoteKey, "Quote") { session ->
            val copy = copyItem[0]
            if (copy == null) { android.widget.Toast.makeText(context, "Copy it, then paste it into the reply", android.widget.Toast.LENGTH_SHORT).show(); session.close() }
            else {
                copy.onClick(session)
                session.close()
                // Compose's copy lands on the clipboard a moment later.
                android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({
                    val text = context.getSystemService(ClipboardManager::class.java)?.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString().orEmpty()
                    if (text.isNotBlank()) { quote(text); android.widget.Toast.makeText(context, "Quoted in your reply", android.widget.Toast.LENGTH_SHORT).show() }
                }, 150)
            }
        }
    androidx.compose.foundation.text.selection.SelectionContainer(menu) { content() }
}

private fun Modifier.quoteFilter(keep: (androidx.compose.foundation.text.contextmenu.data.TextContextMenuComponent) -> Boolean): Modifier =
    filterTextContextMenuComponents(keep)

private fun Modifier.quoteItem(key: Any, label: String, onClick: (androidx.compose.foundation.text.contextmenu.data.TextContextMenuSession) -> Unit): Modifier =
    appendTextContextMenuComponents {
        separator()
        item(key, label, onClick = onClick)
    }

/** DRAFT with PASSAGE quoted after it, as board.mjs quoteReply writes it: "> " lines, then a blank line for a comment. */
internal fun quoteReply(draft: String, passage: String): String {
    val lines = passage.replace("\r\n", "\n").replace('\r', '\n').replace('\u2029', '\n').split('\n').toMutableList()
    while (lines.isNotEmpty() && lines.first().isBlank()) lines.removeAt(0)
    while (lines.isNotEmpty() && lines.last().isBlank()) lines.removeAt(lines.size - 1)
    if (lines.isEmpty()) return draft
    val quote = lines.joinToString("\n") { if (it.isBlank()) ">" else "> " + it.trimEnd() } + "\n\n"
    val before = draft.trimEnd()
    return if (before.isEmpty()) quote else before + "\n\n" + quote
}

/**
 * A thread message in a bubble, Org or Markdown as it reads (ThreadText.kt threadPieces; Jon, 2026-12-13): its blocks
 * with space between, list items with their markers hanging so wrapped lines align, and a table as a ruled grid whose
 * cells wrap, its columns as wide as their longest words need, up to GRID_COLUMNS (wider tables come as cards).
 */
@Composable
private fun ThreadWords(text: String, style: androidx.compose.ui.text.TextStyle, link: androidx.compose.ui.graphics.Color, mono: androidx.compose.ui.text.SpanStyle, modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    val pieces = remember(text, style, link, mono) { threadPieces(text, mono, link, pad = "\u00A0") }
    fun gap(lead: Int) = when (lead) { 0 -> 0.dp; 1 -> 3.dp; else -> 8.dp }
    Column(modifier) {
        for (piece in pieces) when (piece) {
            is ThreadPiece.Words -> Text(piece.text, Modifier.padding(top = gap(piece.lead)), style = style)
            is ThreadPiece.Bullet -> Row(Modifier.padding(top = gap(piece.lead), start = (16 * (piece.depth - 1)).dp)) {
                Text(piece.marker + "\u00A0", style = style)
                Text(piece.text, Modifier.weight(1f, fill = false), style = style)
            }
            is ThreadPiece.Grid -> {
                val edge = p.muted.copy(alpha = 0.6f)
                val all = piece.head + piece.rows
                val weights = remember(piece) { List(all.firstOrNull()?.size ?: 0) { c -> all.maxOf { r -> r.getOrNull(c)?.text?.length ?: 0 }.coerceIn(4, 30).toFloat() } }
                Column(Modifier.padding(top = gap(piece.lead)).fillMaxWidth().border(1.dp, edge)) {
                    all.forEachIndexed { n, r ->
                        Row(Modifier.fillMaxWidth().height(androidx.compose.foundation.layout.IntrinsicSize.Min)) {
                            r.forEachIndexed { c, cell ->
                                Text(
                                    cell,
                                    Modifier.weight(weights[c]).fillMaxHeight().border(0.5.dp, edge).padding(horizontal = 6.dp, vertical = 4.dp),
                                    style = if (n < piece.head.size) style.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.Bold) else style,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

/** Planning keywords as the Task view words them. */
private val PlanningNames = mapOf("scheduled" to "Scheduled", "deadline" to "Deadline", "closed" to "Closed")

/**
 * What the reply has to say, docked over the sheet's bar: the files and screenshots to go with it (PENDING), what could
 * not be attached or sent, and HINT, what the arrow does when it does more than speak to a live session (board.mjs
 * answerPlan). Nothing while there is nothing to say.
 */
@Composable
private fun ReplyNotes(pending: androidx.compose.runtime.snapshots.SnapshotStateList<Attachment>, picks: ReplyPicks, note: String, hint: String) {
    val p = LocalPalette.current
    val t = p.type
    val over = tooManyFiles(pending.size)
    if (pending.isEmpty() && picks.reading == 0 && picks.note.isEmpty() && note.isEmpty() && hint.isEmpty()) return
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (pending.isNotEmpty()) AttachedChips(pending.toList(), p, Modifier.fillMaxWidth()) { pending.remove(it) }
        if (picks.reading > 0) Text("Reading…", style = t.meta.copy(color = p.muted))
        if (picks.note.isNotEmpty()) Text("Not attached: ${picks.note}", style = t.meta.copy(color = p.accent))
        if (over.isNotEmpty()) Text(over, Modifier.semantics { liveRegion = androidx.compose.ui.semantics.LiveRegionMode.Polite }, style = t.meta.copy(color = p.accent))
        if (note.isNotEmpty()) Text(note, Modifier.semantics { liveRegion = androidx.compose.ui.semantics.LiveRegionMode.Polite }, style = t.meta.copy(color = if (note.endsWith("…")) p.muted else p.accent))
        if (hint.isNotEmpty()) Text(hint, style = t.meta.copy(color = p.muted))
    }
}

/**
 * The floor's reply: the same bar as To June's and the terminals', in the same place, its words growing to six lines,
 * kept on the page until sent. One send at a time: the draft and files clear as it goes, the arrow waits while it saves
 * (BUSY), and a refused one comes back. Files still being read hold it back, so none is left behind, as do more than
 * one reply carries, until removed.
 */
@Composable
private fun ReplyBar(
    modifier: Modifier, text: String, onText: (String) -> Unit, pending: androidx.compose.runtime.snapshots.SnapshotStateList<Attachment>,
    picks: ReplyPicks, camera: (() -> Unit)?, photos: (() -> Unit)?, documents: (() -> Unit)?,
    busy: Boolean, onFocus: (Boolean) -> Unit, placeholder: String, send: () -> Unit,
    suggestion: String = "", sendSuggestion: ((String) -> Unit)? = null, answers: List<String> = emptyList(), dictating: Dictating? = null, record: () -> Unit = {},
    prompts: Prompts? = null, prompt: () -> Unit = {},
) {
    var field by remember { mutableStateOf(androidx.compose.ui.text.input.TextFieldValue(text, androidx.compose.ui.text.TextRange(text.length))) }
    LaunchedEffect(text) { if (field.text != text) field = androidx.compose.ui.text.input.TextFieldValue(text, androidx.compose.ui.text.TextRange(text.length)) }
    val ready = (text.isNotBlank() || pending.isNotEmpty()) && !busy && picks.reading == 0 && tooManyFiles(pending.size).isEmpty()
    // The field leaving (the desk's tab, the sheet going) takes its focus with it.
    androidx.compose.runtime.DisposableEffect(Unit) { onDispose { onFocus(false) } }
    ComposeBar(
        value = field,
        onValueChange = { field = it; onText(it.text) },
        placeholder = placeholder,
        palette = LocalPalette.current,
        canSend = ready,
        onSend = { if (ready) { picks.note = ""; send() } },
        onRecentImage = { picks.recent() },
        modifier = modifier,
        framed = false,
        onFocusChange = onFocus,
        attach = photos != null,
        // Not over attached files, as the desktop's: they would go with it.
        suggestion = if (pending.isEmpty()) suggestion else "",
        offers = if (pending.isEmpty()) answers else emptyList(),
        prompts = prompts?.takeIf { pending.isEmpty() && !busy },
        onPrompt = prompt,
        // As on June's bar; with files waiting, the arrow that sends them keeps its place.
        dictating = dictating?.takeIf { (pending.isEmpty() && !busy) || it.stage != Dictating.Stage.Idle },
        onRecord = record,
        onSendSuggestion = sendSuggestion?.let { say -> { text: String -> if (!busy) say(text) } },
    ) { dismiss ->
        androidx.compose.material3.DropdownMenuItem(text = { Text("camera") }, onClick = { dismiss(); camera?.invoke() })
        androidx.compose.material3.DropdownMenuItem(text = { Text("photos") }, onClick = { dismiss(); photos?.invoke() })
        androidx.compose.material3.DropdownMenuItem(text = { Text("files") }, onClick = { dismiss(); documents?.invoke() })
    }
}

/**
 * The sheet's bar on its desk tab, as the editor's toolbar (Jon, 2026-12-14): who has the task, its dates, its sections
 * all open or folded, the task before and after, and done & next. A null action is drawn faint. The desktop's
 * DeskBar.qml has the same.
 */
@Composable
private fun DeskTools(
    modifier: Modifier, assign: (() -> Unit)?, schedule: (() -> Unit)?, due: (() -> Unit)?, sections: (() -> Unit)?, allOpen: Boolean,
    previous: (() -> Unit)?, next: (() -> Unit)?, done: (() -> Unit)?, doneWords: String, busy: Boolean,
) {
    val p = LocalPalette.current
    // One group in the middle, evenly spaced, never spread thin across a wide sheet (the tablet, or folded out).
    Row(modifier.fillMaxWidth().heightIn(min = 46.dp).padding(horizontal = 4.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
        // Done filled, as the one that finishes something, and a thin rule after each group (Jon, 2026-12-15), as the desktop's.
        @Composable
        fun tool(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, act: (() -> Unit)?, filled: Boolean = false) = Box(
            Modifier.weight(1f, fill = false).width(62.dp).heightIn(min = 46.dp).clickable(enabled = act != null, role = Role.Button) { act?.invoke() }, contentAlignment = Alignment.Center,
        ) {
            val solid = filled && act != null
            Box(
                Modifier.size(34.dp).then(if (solid) Modifier.background(p.pageInk, if (p.console) RoundedCornerShape(4.dp) else CircleShape) else Modifier),
                contentAlignment = Alignment.Center,
            ) { androidx.compose.material3.Icon(icon, label, Modifier.size(21.dp), tint = if (solid) p.page else p.pageInk.copy(alpha = if (act != null) 1f else 0.3f)) }
        }
        @Composable
        fun rule() = Box(Modifier.width(1.dp).height(20.dp).background(p.rule))
        tool(ToolAssign, "Assign", assign)
        tool(ToolSchedule, "Schedule", schedule)
        tool(ToolDue, "Deadline", due)
        rule()
        tool(if (allOpen) ToolFold else ToolUnfold, if (allOpen) "Fold all sections" else "Open all sections", sections)
        rule()
        tool(ToolPrevious, "Previous task", previous)
        tool(ToolNext, "Next task", next)
        rule()
        tool(ToolDone, doneWords, done.takeIf { !busy }, filled = true)
    }
}

private val ToolAssign by lazy { strokeIcon("Assign", "M12 4a4 4 0 1 1 0 8a4 4 0 1 1 0-8M4.5 20.5c0-4 3.4-6 7.5-6s7.5 2 7.5 6") }
private val ToolSchedule by lazy { strokeIcon("Schedule", "M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V7A1.5 1.5 0 0 1 5 5.5ZM3.5 10h17M8 3v4M16 3v4") }
private val ToolDone by lazy { strokeIcon("Done", "M4.5 12.5l5 5L19.5 7") }
private val ToolDue by lazy { strokeIcon("Due", "M5.5 21V4M5.5 4.5h12.5l-3 4.25 3 4.25H5.5") }
private val ToolUnfold by lazy { strokeIcon("Unfold", "M7 9l5-5 5 5M7 15l5 5 5-5") }
private val ToolFold by lazy { strokeIcon("Fold", "M7 4l5 5 5-5M7 20l5-5 5 5") }

/** The most files one reply carries (org-edit's limit). */
internal const val ReplyFiles = 10

/**
 * What a reply with COUNT files says while it has more than one reply carries, as a refused reply put back with a newer
 * draft's files can: how many to remove before it can go. Empty when it can go.
 */
internal fun tooManyFiles(count: Int): String {
    val over = count - ReplyFiles
    return if (over <= 0) "" else "$count files: remove $over to send, at most $ReplyFiles a reply"
}

/** A reply's files on their way in from a picker or the gallery: how many are still being read, and what was not attached. */
private class ReplyPicks(private val context: android.content.Context, private val pending: androidx.compose.runtime.snapshots.SnapshotStateList<Attachment>) {
    var reading by mutableStateOf(0)
    var note by mutableStateOf("")
    private val main = android.os.Handler(android.os.Looper.getMainLooper())

    fun take(uris: List<android.net.Uri>) {
        if (uris.isEmpty()) return
        reading++
        val pictures = pending.count { it.picture }
        val files = pending.size - pictures
        val base64 = pending.sumOf { it.data.length.toLong() }
        Thread {
            val (added, refused) = Outbox.read(context, uris, pictures, files, base64)
            main.post {
                reading--
                // org-edit takes at most ten a reply, pictures and files together.
                val room = (ReplyFiles - pending.size).coerceAtLeast(0)
                pending.addAll(added.take(room))
                note = (refused + added.drop(room).map { "${it.name}: at most $ReplyFiles files a reply" }).joinToString("; ")
            }
        }.start()
    }

    fun takePhoto() {
        val file = AttachActivity.photoFile(context)
        if (pending.size >= ReplyFiles) {
            file.delete()
            note = "at most $ReplyFiles files a reply"
            return
        }
        reading++
        Thread {
            val item = runCatching {
                Outbox.picture(
                    android.graphics.ImageDecoder.decodeBitmap(android.graphics.ImageDecoder.createSource(file)) { d, _, _ -> d.allocator = android.graphics.ImageDecoder.ALLOCATOR_SOFTWARE },
                    "photo.jpg",
                )
            }.getOrNull()
            file.delete()
            main.post {
                reading--
                if (item == null) note = "the photo could not be read" else { note = ""; pending.add(item) }
            }
        }.start()
    }

    fun recent() {
        val next = RecentGallery.nextImage(context, pending.mapNotNull { it.mediaId }.toSet())
        if (next == null) note = "no more recent images"
        else if (pending.size >= ReplyFiles) note = "at most $ReplyFiles files a reply"
        else {
            reading++
            Thread {
                val item = runCatching { Outbox.picture(context, next.uri, "recent-${next.id}.jpg", mediaId = next.id) }.getOrNull()
                main.post {
                    reading--
                    if (item == null) note = "recent image could not be read" else { note = ""; pending.add(item) }
                }
            }.start()
        }
    }
}

/**
 * The way down, while the ticket is folded and the view showing has more below: the chat's round arrow. A tap goes to
 * the end; hidden on a view short enough to need none, and at its end.
 */
@Composable
private fun ToEnd(list: LazyListState, fold: Fold, modifier: Modifier) {
    val p = LocalPalette.current
    // Both read every time, so either changing asks again: the fold's range is not state, and a short-circuit on it
    // would leave this watching nothing. Shown until the very end.
    val wanted by remember(list, fold) { derivedStateOf { val px = fold.px.floatValue; val more = list.canScrollForward; px > 0f && more && fold.folded } }
    val scope = rememberCoroutineScope()
    androidx.compose.animation.AnimatedVisibility(wanted, modifier.padding(end = 14.dp, bottom = 12.dp), enter = androidx.compose.animation.fadeIn(), exit = androidx.compose.animation.fadeOut()) {
        val shape = if (p.console) RoundedCornerShape(4.dp) else androidx.compose.foundation.shape.CircleShape
        Box(
            Modifier.size(44.dp).background(p.surface, shape).border(1.dp, p.rule, shape)
                .semantics { role = Role.Button; contentDescription = "To the end" }
                .clickable { scope.launch { val last = (list.layoutInfo.totalItemsCount - 1).coerceAtLeast(0); if (last - list.firstVisibleItemIndex > 12) list.scrollToItem(last) else list.animateScrollToItem(last) } },
            contentAlignment = Alignment.Center,
        ) { Text("▼", style = p.type.meta.copy(color = p.surfaceInk)) }
    }
}

/** Saved, or saved without the resume or close it asked for (board-edit.ts warning): either way the reply is written. */
internal fun replySaved(notice: String): Boolean = notice == "saved" || notice.startsWith("Reply saved")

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
