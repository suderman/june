package net.suderman.june

import androidx.activity.compose.BackHandler
import kotlinx.coroutines.launch
import kotlinx.coroutines.ensureActive
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType

/** What the gallery or a file's own window shows: SET, where in it, and its page or moment. */
internal class MediaWindow(val set: List<Previewing>, start: Int = 0) {
    var at by mutableIntStateOf(start.coerceIn(0, (set.size - 1).coerceAtLeast(0)))
    val current get() = set[at.coerceIn(0, (set.size - 1).coerceAtLeast(0))]
    var page by mutableIntStateOf(1)
    var playing by mutableStateOf(Playing())
    /** An HTML file shown as its source, by choice. */
    var asSource = false
    var titleOverride by mutableStateOf("")
    var sourceOverride by mutableStateOf("")

    fun step(by: Int) {
        if (set.size <= 1) return
        at = (at + by + set.size) % set.size
        page = 1
        playing = Playing()
        asSource = false
        titleOverride = ""
        sourceOverride = ""
    }
}

// Only the foreground sheet participates in navigation. The other tickets are local to this conversation.
internal class Ticket(key: String, var source: String, var from: String) {
    var key by mutableStateOf(key)
    val tabs = SheetTabs()
    val presence = Animatable(1f)
    var view = ""
    var docs = ""
    private var previousFold = 0f
    /** The ticket's fold on a tall sheet, while this one is short. */
    val openFold get() = previousFold

    fun setCompact(compact: Boolean) {
        val fold = tabs.fold
        fold.startCompact = compact && fold.range == 0f
        if (compact) previousFold = fold.progress
        // Already open, it stays open: never shut by the sheet growing.
        fold.px.floatValue = if (compact) fold.range else minOf(previousFold, fold.progress) * fold.range
    }
}

/** A sheet whose top is this far down the room is short: its ticket folds, or it would leave its words no room. */
internal const val ShortSheet = 0.3f

/** How far a sheet whose top is POSITION down (a fraction of the room) folds its ticket: whole from ShortSheet. */
internal fun sheetCompact(position: Float): Float = ((position - ShortSheet + 0.2f) / 0.2f).coerceIn(0f, 1f)

/** The tasks kept open, which the open page lists (OpenList.kt), and the one whose sheet is up. Every device has the same list (src/taskbar.ts). */
internal class Taskbar(
    private val nav: Nav,
    saved: String = "",
    private val sendSync: ((JSONObject) -> Unit)? = null,
    private val save: (String) -> Unit = {},
) {
    private val sources = listOf("floorTask", "deskTask", "terminalTask")
    val tickets = mutableStateListOf<Ticket>()
    /** As the list shows them: the newest first. */
    val rows get() = tickets.asReversed()
    /** The list, slid out over the sheet. */
    var drawer by mutableStateOf(false)
    /** The tasks in a window of their own, which stay on the list; FRONT brings one's window forward, if it has one. */
    var away by mutableStateOf(emptySet<String>())
    var front: (String) -> Boolean = { false }
    private var syncing = false
    private var appliedSyncRev = -1
    // One fractional split for the whole workspace, including newly opened tasks.
    var top by mutableFloatStateOf(0f)
        private set

    private fun pushSync(edit: JSONObject) {
        if (!syncing) sendSync?.invoke(edit)
    }

    private fun sourceToSync(part: String): String = when (part) {
        "floorTask" -> "floor"
        "terminalTask" -> "terminal"
        else -> "desk"
    }

    private fun sourceFromSync(s: String): String = when (s) {
        "floor" -> "floorTask"
        "terminal" -> "terminalTask"
        else -> "deskTask"
    }

    /** What ITEM is to the daemon, as desktop/files.mjs fileRef has it, or null for one it does not serve. */
    private fun fileRef(item: Previewing): JSONObject? {
        val p = item.path
        if (item.kind == "evidence" && p.startsWith("evidence/")) {
            val rest = p.removePrefix("evidence/")
            val slash = rest.indexOf('/')
            if (slash > 0) {
                val line = rest.substring(0, slash).toIntOrNull() ?: 0
                val rawPath = decodePercent(rest.substring(slash + 1))
                if (line > 0 && rawPath.isNotEmpty()) {
                    return JSONObject()
                        .put("kind", "evidence")
                        .put("key", "evidence:$line:$rawPath")
                        .put("line", line)
                        .put("path", rawPath)
                        .put("name", item.name.ifEmpty { "Recall" })
                }
            }
            return null
        }
        if (p.startsWith("media/")) {
            val rest = p.removePrefix("media/")
            val slash = rest.indexOf('/')
            if (slash > 0) {
                val host = rest.substring(0, slash)
                val rawPath = decodePercent(rest.substring(slash + 1))
                if (host.isNotEmpty() && rawPath.isNotEmpty()) {
                    return JSONObject()
                        .put("kind", "media")
                        .put("key", "media:$host:$rawPath")
                        .put("mediaKind", item.kind)
                        .put("host", host)
                        .put("path", rawPath)
                        .put("name", item.name.ifEmpty { rawPath.substringAfterLast('/') })
                }
            }
            return null
        }
        if (Regex("^\\d+/(file/)?\\d+$").matches(p)) {
            return JSONObject()
                .put("kind", "media")
                .put("key", "media:att:$p")
                .put("mediaKind", item.kind)
                .put("path", p)
                .put("name", item.name.ifEmpty { p })
        }
        return null
    }

    private fun decodePercent(s: String): String = runCatching {
        java.net.URLDecoder.decode(s.replace("+", "%2B"), "UTF-8")
    }.getOrDefault(s)

    internal fun canonicalMediaKey(item: Previewing): String =
        fileRef(item)?.optString("key")?.takeIf { it.isNotEmpty() } ?: ("media:" + item.path.ifEmpty { item.name })

    private fun syncEntryFor(ticket: Ticket) = JSONObject().put("kind", "task").put("key", ticket.key).put("source", sourceToSync(ticket.source))

    private fun pushAdd(ticket: Ticket) = pushSync(JSONObject().put("action", "add").put("item", syncEntryFor(ticket)))

    /** ITEM was looked at, opened FROM a task or page: it goes first among the recent files, on every device. */
    fun look(item: Previewing, from: String) {
        val file = fileRef(item)?.takeIf { it.optString("kind") == "media" } ?: return
        pushSync(JSONObject().put("action", "look").put("item", file).put("from", from))
    }

    fun forget(key: String) = pushSync(JSONObject().put("action", "forget").put("key", key))

    fun applySynced(tb: JSONObject?) {
        if (tb == null) return
        val rev = tb.optInt("revision", -1)
        val items = tb.optJSONArray("items") ?: return
        if (rev == appliedSyncRev) return
        if (rev == 0 && items.length() == 0 && tickets.isNotEmpty()) {
            appliedSyncRev = 0
            for (t in tickets.toList()) pushAdd(t)
            return
        }
        appliedSyncRev = rev
        syncing = true
        try {
            val wanted = LinkedHashSet<String>()
            val entries = ArrayList<JSONObject>()
            for (i in 0 until items.length()) {
                val entry = items.optJSONObject(i) ?: continue
                val k = entry.optString("key")
                if (entry.optString("kind") == "task" && k.isNotEmpty() && wanted.add(k)) entries.add(entry)
            }
            for (t in tickets.toList()) {
                if (t.key !in wanted) dismiss(t)
            }
            for (entry in entries) {
                val k = entry.optString("key")
                if (tickets.none { it.key == k }) add(k, sourceFromSync(entry.optString("source")), "reopen")
            }
            val order = entries.map { it.optString("key") }
            for (targetIdx in order.indices) {
                val k = order[targetIdx]
                val curIdx = tickets.indexOfFirst { it.key == k }
                if (curIdx >= 0 && curIdx != targetIdx && targetIdx in tickets.indices) {
                    tickets.add(targetIdx, tickets.removeAt(curIdx))
                }
            }
            persist()
        } finally {
            syncing = false
        }
    }

    /** The sheet whose own link asked for a terminal. The link may be down, so it can be a while coming, or never come. */
    var toTerminal: Ticket? = null

    /** A terminal comes on show: the sheet that asked for it makes way, however short; any other only as for a page. */
    fun forTerminal() {
        val asked = toTerminal
        toTerminal = null
        if (asked != null && asked === current) minimize() else if (source != "terminalTask") leavePage()
    }

    fun settleSheet(position: Float, room: Float, ime: Boolean) {
        if (!ime) resize(position / room)
    }

    fun resize(position: Float) {
        val compact = top >= ShortSheet
        top = position.coerceIn(0f, 1f)
        if (compact != (top >= ShortSheet)) tickets.forEach { it.setCompact(!compact) }
        persist()
    }

    private fun add(key: String, source: String, from: String) = Ticket(key, source, from).also {
        if (top >= ShortSheet) it.setCompact(true)
        tickets.add(it)
    }

    // Restore the strip without navigating, marking anything read, or needing the boards online.
    init {
        val state = runCatching { JSONObject(saved) }.getOrNull()
        top = state?.optDouble("top", 0.0)?.toFloat()?.takeIf { it in 0f..1f } ?: 0f
        // The first version stored just the ordered rows.
        val rows = state?.optJSONArray("tasks") ?: runCatching { JSONArray(saved) }.getOrNull()
        val seen = mutableSetOf<String>()
        for (i in 0 until (rows?.length() ?: 0)) {
            val row = rows?.optJSONArray(i) ?: continue
            val key = row.opt(0) as? String ?: continue
            val part = row.opt(1) as? String ?: continue
            if (key.isNotBlank() && part in sources && seen.add(key)) add(key, part, "reopen")
        }
    }

    private fun persist() {
        val rows = JSONArray()
        tickets.forEach { rows.put(JSONArray().put(it.key).put(it.source)) }
        save(JSONObject().put("top", top).put("tasks", rows).toString())
    }

    fun include(key: String, part: String, from: String): Ticket {
        val ticket = tickets.find { it.key == key }
        if (ticket != null) {
            if (ticket.source == part) return ticket
            ticket.source = part
            persist()
            return ticket
        }
        val result = add(key, part, from)
        persist()
        return result
    }

    var direction = 0
        private set
    var lastPress: Offset? = null
    var pressedAt = 0L
    val source get() = sources.firstOrNull { !nav.parts[it].isNullOrEmpty() }
    val active get() = source?.let { nav.parts[it] }
    var returning by mutableStateOf<Ticket?>(null)
        private set
    val current get() = tickets.firstOrNull { it.key == active }

    fun leavePage() {
        drawer = false
        if (current != null && top == 0f) minimize()
    }

    fun back() {
        if (source?.let { it + "Docs" in nav.parts } == true && nav.leave()) return
        minimize()
    }

    fun minimize() {
        returning = current
        detach()
    }

    fun returned(ticket: Ticket) {
        if (returning === ticket) returning = null
    }

    /** TICKET went to a window of its own: its sheet is gone at once, as that window comes over it, and it stays on the list. */
    fun movedOut(ticket: Ticket) {
        returned(ticket)
        if (ticket === current) detach()
        away = away + ticket.key
    }

    private fun detach() {
        val part = source ?: return
        current?.let {
            it.view = nav.parts[part + "View"] ?: it.tabs.at
            it.docs = nav.parts[part + "Docs"].orEmpty()
        }
        for (name in sources) {
            nav.parts.remove(name)
            nav.parts.remove(name + "View")
            nav.parts.remove(name + "Docs")
        }
        drawer = false
    }

    /** KEY's sheet, or its own window while it has one. */
    fun open(key: String, part: String, from: String = "", step: Int = 0) {
        if (key.isEmpty()) return
        if (front(key)) {
            drawer = false
            addMinimized(key, part)
        } else show(key, part, from, step)
    }

    private fun show(key: String, part: String, from: String = "", step: Int = 0) {
        drawer = false
        returning = null
        if (key == active && current != null) return
        direction = current?.let {
            val index = rows.indexOfFirst { row -> row.key == key }
            when {
                step != 0 -> step
                index > rows.indexOf(it) -> 1
                else -> -1
            }
        } ?: 0
        detach()
        val ticket = include(key, part, from)
        nav.parts[part] = key
        if (ticket.view.isNotEmpty()) nav.parts[part + "View"] = ticket.view
        if (ticket.docs.isNotEmpty()) nav.parts[part + "Docs"] = ticket.docs
        pushAdd(ticket)
    }

    /** Task KEY back from a window of its own, turned to VIEW and the documents DOCS it was reading. */
    fun comeBack(key: String, view: String, docs: String) {
        LastViews[key] = view
        away = away - key
        if (key == active) detach()
        val ticket = include(key, tickets.find { it.key == key }?.source ?: "deskTask", "reopen")
        ticket.from = "reopen"
        ticket.view = view
        ticket.docs = docs
        show(key, ticket.source)
    }

    /** KEY onto the list, without opening it. */
    fun addMinimized(key: String, source: String) {
        if (key.isBlank() || tickets.any { it.key == key }) return
        pushAdd(include(key, source, "reopen"))
    }

    fun moved(old: String, new: String) {
        if (old.isEmpty() || new.isEmpty() || old == new) return
        val ticket = tickets.firstOrNull { it.key == old } ?: return
        source?.takeIf { active == old }?.let { nav.parts[it] = new }
        tickets.removeAll { it.key == new }
        ticket.key = new
        persist()
        pushSync(JSONObject().put("action", "move").put("oldKey", old).put("newKey", new))
    }

    fun dismiss(ticket: Ticket) {
        returned(ticket)
        if (ticket === current) detach()
        if (tickets.remove(ticket)) {
            persist()
            pushSync(JSONObject().put("action", "dismiss").put("key", ticket.key))
        }
    }

    fun move(ticket: Ticket, delta: Int) {
        val index = tickets.indexOf(ticket)
        if (index >= 0 && index + delta in tickets.indices) {
            tickets.add(index + delta, tickets.removeAt(index))
            persist()
            val keys = JSONArray()
            tickets.forEach { keys.put(it.key) }
            pushSync(JSONObject().put("action", "reorder").put("keys", keys))
        }
    }

    fun finishSwipe(dx: Float, dy: Float, threshold: Float): Boolean =
        abs(dx) > threshold && abs(dx) > abs(dy) && cycle(if (dx < 0) 1 else -1)

    fun neighbor(delta: Int): Ticket? {
        val here = rows.filter { it.key !in away || it === current }
        val index = here.indexOf(current)
        return if (here.size < 2 || index < 0) null else here[(index + delta + here.size) % here.size]
    }

    fun cycle(delta: Int): Boolean {
        val next = neighbor(delta) ?: return false
        show(next.key, next.source, step = delta)
        return true
    }
}

internal val LocalTaskbar = staticCompositionLocalOf<Taskbar> { error("Taskbar missing") }
internal val LocalOpenMedia = staticCompositionLocalOf<((List<Previewing>, Int) -> Unit)?> { null }
/** The button for a list at the side, beside how many it holds. */
internal val ListIcon by lazy { strokeIcon("List", "M4 6h16M4 12h16M4 18h16") }

// Observe the original touch. Leave gestures to the board.
internal fun Modifier.sheetOrigin(taskbar: Taskbar) = pointerInput(taskbar) {
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        taskbar.lastPress = down.position
        taskbar.pressedAt = down.uptimeMillis
    }
}

@Composable
internal fun TaskbarButton(label: String, icon: androidx.compose.ui.graphics.vector.ImageVector, action: () -> Unit) {
    Box(Modifier.size(48.dp).clickable(role = Role.Button, onClick = action), contentAlignment = Alignment.Center) {
        androidx.compose.material3.Icon(icon, label, Modifier.size(20.dp), tint = LocalPalette.current.pageInk)
    }
}

/** ≡ and how many: slides the list of WHAT out. */
@Composable
internal fun ListButton(count: Int, what: String, ink: Color = LocalPalette.current.surfaceInk, action: () -> Unit) {
    Row(
        Modifier.heightIn(min = 48.dp).widthIn(min = 48.dp).semantics { contentDescription = "Show the list of $what ($count)" }.clickable(role = Role.Button, onClick = action).padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        androidx.compose.material3.Icon(ListIcon, null, Modifier.size(20.dp), tint = ink)
        Text("$count", style = LocalPalette.current.type.meta.copy(color = ink, fontWeight = FontWeight.Bold), maxLines = 1, softWrap = false)
    }
}

/** A list slid in from the left over what is there, as far as ≡ or a place beside it is pressed. */
@Composable
internal fun SideDrawer(open: Boolean, onClose: () -> Unit, content: @Composable () -> Unit) {
    val p = LocalPalette.current
    val out by animateFloatAsState(if (open) 1f else 0f, tween(190), label = "List")
    if (!open && out == 0f) return
    BackHandler(enabled = open, onBack = onClose)
    BoxWithConstraints(Modifier.fillMaxSize().clipToBounds()) {
        Box(Modifier.fillMaxSize().graphicsLayer { alpha = out }.background(Color.Black.copy(alpha = 0.5f))
            .clickable(remember { MutableInteractionSource() }, null, onClickLabel = "Put the list away", onClick = onClose))
        Row(Modifier.width(minOf(340.dp, maxWidth - 56.dp)).fillMaxHeight().graphicsLayer { translationX = -size.width * (1 - out) }.background(p.page)
            .pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } }) {
            Box(Modifier.weight(1f).fillMaxHeight()) { content() }
            Box(Modifier.fillMaxHeight().width(1.dp).background(if (p.neon) p.line else p.rule))
        }
    }
}

// The start point decides which gesture owns the drag. Leave taps, vertical
// scrolling and the bottom bar alone, even when the sheet is partially open.
internal fun bottomRelease(distance: Float, remaining: Float, reversal: Float, dp: Float): Boolean =
    distance >= 96 * dp && remaining <= 24 * dp && reversal <= 8 * dp

private fun Modifier.taskSwipe(taskbar: Taskbar, swipe: BarSwipe, pull: SheetPull) = pointerInput(taskbar, swipe, pull) {
    val threshold = 52.dp.toPx()
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        val y = down.position.y
        val initialHeight = size.height
        if (y >= size.height / 2f) return@awaitEachGesture
        // Only the grip can close. Track the finger in the fixed viewport, even past the resize limit.
        val grip = y < 48.dp.toPx() && abs(down.position.x - size.width / 2f) <= 26.dp.toPx()
        var vertical = false
        var peak = down.position.y
        var horizontal = false
        try {
            while (true) {
                val event = awaitPointerEvent(PointerEventPass.Initial)
                if (event.changes.size != 1) break
                val change = event.changes.first()
                // The resize changes the header's origin. Measure from the fixed bottom edge
                // so the uncovered board above the sheet can still receive touches.
                val remaining = size.height - change.position.y
                val fingerY = initialHeight - remaining
                val delta = Offset(change.position.x - down.position.x, fingerY - y)
                val wasVertical = vertical
                if (!horizontal && !vertical && delta.getDistance() > viewConfiguration.touchSlop) {
                    if (abs(delta.y) >= abs(delta.x)) {
                        if (!grip) break
                        vertical = true
                    } else {
                        if (taskbar.neighbor(1) == null) break
                        horizontal = true
                    }
                }
                if (vertical) {
                    if (change.isConsumed) break
                    peak = maxOf(peak, fingerY)
                    pull.drag(if (wasVertical) change.positionChange().y else delta.y)
                    change.consume()
                    val closes = bottomRelease(delta.y, remaining, peak - fingerY, density)
                    pull.closing(closes)
                    if (!change.pressed) {
                        vertical = false
                        if (closes) pull.dismiss()
                        else pull.release(0f)
                        break
                    }
                }
                if (horizontal) {
                    change.consume()
                    swipe.dragTo(delta.x, size.width.toFloat())
                }
                if (!change.pressed) {
                    if (horizontal && taskbar.finishSwipe(delta.x, delta.y, threshold)) swipe.turn(taskbar.direction)
                    break
                }
            }
        } finally {
            if (vertical) pull.cancel()
            if (horizontal) swipe.settle()
        }
    }
}

@Composable
internal fun TaskLayer(link: Link, decisions: Decisions, colours: Colours, taskbar: Taskbar, onProject: (String) -> Unit = {}) {
    val p = LocalPalette.current
    val saved = rememberSaveableStateHolder()
    val swipe = rememberBarSwipe()
    val active = taskbar.active
    val ticket = taskbar.current
    // History can restore a task directly, without a tap on its row.
    LaunchedEffect(active, taskbar.source) {
        val source = taskbar.source ?: return@LaunchedEffect
        if (active != null && ticket == null) taskbar.include(active, source, "reopen")
    }
    LaunchedEffect(link.taskMoved) { taskbar.moved(link.taskMoved.first, link.taskMoved.second) }
    LaunchedEffect(link.syncedTaskbar) { taskbar.applySynced(link.syncedTaskbar) }
    val scope = rememberCoroutineScope()
    fun dismiss(item: Ticket) {
        if (item.presence.isRunning) return
        scope.launch {
            item.presence.animateTo(0f, tween(95))
            saved.removeState(PageSlots.of(item.key))
            taskbar.dismiss(item)
        }
    }
    val requested = ticket ?: taskbar.returning?.takeIf { active == null }
    // Prepare only the two neighbors. Their pages stay unmounted until the drag starts.
    val details = remember { mutableStateMapOf<Ticket, JSONObject?>() }
    val nearby = listOfNotNull(requested, taskbar.neighbor(-1), taskbar.neighbor(1)).distinct()
    // A chip can jump past the prepared neighbors. Keep the old sheet until
    // the new detail is ready, so even that jump starts with two full sheets.
    var last by remember { mutableStateOf<Ticket?>(null) }
    val displayed = if (ticket != null && ticket !in details && swipe.shift == 0f)
        last?.takeIf { it in taskbar.tickets } ?: requested else requested
    LaunchedEffect(nearby, displayed) {
        last = displayed
        details.keys.retainAll(nearby.toSet() + listOfNotNull(displayed))
    }
    for (item in nearby) key(item) {
        LaunchedEffect(item.key, link.agents, link.agenda, link.pending) {
            val detail = taskDetail(link, decisions, item.key)
            kotlinx.coroutines.currentCoroutineContext().ensureActive()
            details[item] = detail
        }
    }
    Box(Modifier.fillMaxSize().clipToBounds()) {
        if (displayed != null) SlidingPages(displayed, swipe, Modifier.fillMaxSize(),
            { if (it in taskbar.tickets) taskbar.direction else 0 }, taskbar::neighbor) { ticket, slide ->
            val foreground = ticket === requested
            val returning = ticket === taskbar.returning
            val source = if (ticket === requested) taskbar.source ?: ticket.source else ticket.source
            val viewPart = if (ticket === requested) source + "View" else ""
            val flip: (Int) -> Boolean = { delta ->
                val switched = taskbar.cycle(delta)
                if (switched && link.doneFlash?.optString("key") == ticket.key) dismiss(ticket)
                switched
            }
            BackHandler(enabled = foreground && !returning) {
                taskbar.back()
            }
            val ime = WindowInsets.ime.getBottom(LocalDensity.current) > 0
            BoxWithConstraints(Modifier.fillMaxSize().clipToBounds()) {
                val room = constraints.maxHeight.coerceAtLeast(1).toFloat()
                val density = LocalDensity.current
                val lowest = (room - with(density) { 240.dp.toPx() }).coerceAtLeast(0f)
                val target = (if (ime) 0f else taskbar.top * room).coerceAtMost(lowest)
                var dragging by remember { mutableStateOf(false) }
                var position by remember { mutableFloatStateOf(0f) }
                var closing by remember { mutableStateOf(false) }
                val haptic = LocalHapticFeedback.current
                val resting by animateFloatAsState(if (dragging) position.coerceAtMost(lowest) else target,
                    tween(if (dragging) 0 else 125), label = "Sheet height")
                val pull = remember(ticket, room, ime) {
                    val fold = ticket.tabs.fold
                    // Where the pull began. The ticket folds and opens with the sheet under the finger, not on release.
                    var began = 0f
                    var then = 0f
                    var open = 0f
                    fun rest(change: () -> Unit) {
                        if (dragging) fold.glide(scope) { fold.px.floatValue = began * fold.range; change() }
                        dragging = false
                        closing = false
                    }
                    SheetPull({ delta ->
                        if (!dragging) {
                            position = resting
                            fold.stop()
                            began = fold.progress
                            then = sheetCompact(resting / room)
                            open = if (taskbar.top >= ShortSheet) ticket.openFold else began
                        }
                        dragging = true
                        position = (position + delta).coerceIn(0f, room)
                        if (!ime) fold.px.floatValue = pulledFold(began, open, then, sheetCompact(position.coerceAtMost(lowest) / room)) * fold.range
                    }, {
                        // Left short, it is folded, even one the reader had opened there: open, it would take all the room.
                        rest {
                            taskbar.settleSheet(position.coerceAtMost(lowest), room, ime)
                            if (!ime && taskbar.top >= ShortSheet) fold.px.floatValue = fold.range
                        }
                    }, {
                        dragging = false
                        if (taskbar.current === ticket) dismiss(ticket) else closing = false
                    }, cancel = { rest {} }, closing = {
                        if (it && !closing) haptic.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate)
                        closing = it
                    }, moved = {
                        saved.removeState(PageSlots.of(ticket.key))
                        taskbar.movedOut(ticket)
                    })
                }
                val offset = with(density) { (if (dragging) position.coerceAtMost(lowest) else resting).toDp() }
                val origin = remember(ticket) {
                    taskbar.lastPress?.takeIf { android.os.SystemClock.uptimeMillis() - taskbar.pressedAt < 850 }
                }
                val direction = remember(ticket) { if (foreground) taskbar.direction else 1 }
                val progress = remember { Animatable(if (direction == 0) 0f else 1f) }
                var destination by remember { mutableStateOf(Offset.Zero) }
                LaunchedEffect(returning) {
                    if (!returning) {
                        progress.animateTo(1f, tween(130))
                    } else {
                        // Toward the open page's tab, the last along the foot.
                        destination = Offset(with(density) { maxWidth.toPx() } * 0.9f, room - with(density) { offset.toPx() })
                        progress.animateTo(0f, tween(155))
                        taskbar.returned(ticket)
                    }
                }
                val gesture = if (foreground && !returning) Modifier.taskSwipe(taskbar, swipe, pull = pull) else Modifier
                Column(Modifier.fillMaxSize().padding(top = offset).then(gesture).then(slide).graphicsLayer {
                    val enter = progress.value
                    translationX = 0f
                    translationY = 0f
                    alpha = enter
                    transformOrigin = if (origin == null) TransformOrigin(0.5f, 0f) else TransformOrigin(
                        (origin.x / size.width.coerceAtLeast(1f)).coerceIn(0f, 1f),
                        ((origin.y - offset.toPx()) / size.height.coerceAtLeast(1f)).coerceIn(0f, 1f),
                    )
                    scaleX = 0.78f + enter * 0.22f
                    scaleY = scaleX
                    if (returning) {
                        transformOrigin = TransformOrigin.Center
                        scaleX = 0.12f + 0.88f * enter
                        scaleY = scaleX
                        translationX = (destination.x - size.width / 2) * (1 - enter)
                        translationY = (destination.y - size.height / 2) * (1 - enter)
                    } else if (dragging) translationY = (position - lowest).coerceAtLeast(0f)
                    alpha *= ticket.presence.value
                    if (closing) alpha *= 0.5f
                    scaleX *= 0.88f + 0.12f * ticket.presence.value
                    scaleY = scaleX
                }.background(p.page).border(1.dp, p.rule).pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } }) {
                    CompositionLocalProvider(LocalSheetPull provides pull) {
                        saved.SaveableStateProvider(PageSlots.of(ticket.key)) {
                            // On its way to its tab it is no longer in front, or it would turn back to the view it opened on.
                            TaskPage(link, decisions, colours, ticket.key, details[ticket], Modifier.fillMaxSize(), ticket.from, flip, viewPart,
                                home = if (source == "deskTask") "task" else "dialog", hasNext = taskbar.neighbor(1) != null, tabs = ticket.tabs, foreground = foreground && !returning, onProject = onProject)
                        }
                    }
                }
            }
        }
        DoneFlash(link, active.orEmpty())
    }
}
