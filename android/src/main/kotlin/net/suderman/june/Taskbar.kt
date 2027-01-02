package net.suderman.june

import kotlinx.coroutines.launch
import kotlinx.coroutines.ensureActive
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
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
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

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
}

/** The part of the place (Nav.kt) that names the task the open page shows. */
internal const val OPEN = "openTask"

/** The tasks kept open, which the open page lists (OpenList.kt), and the one it shows. Every device has the same list (src/taskbar.ts). */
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
    /** The list, slid out over the task. */
    var drawer by mutableStateOf(false)
    /** The tasks in a window of their own, which stay on the list; FRONT brings one's window forward, if it has one. */
    var away by mutableStateOf(emptySet<String>())
    var front: (String) -> Boolean = { false }
    private var syncing = false
    private var appliedSyncRev = -1
    /** Turns June to the open page, where a task shows. */
    var turn: () -> Unit = {}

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

    private fun add(key: String, source: String, from: String) = Ticket(key, source, from).also {
        tickets.add(it)
    }

    // Restore the strip without navigating, marking anything read, or needing the boards online.
    init {
        val state = runCatching { JSONObject(saved) }.getOrNull()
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
        save(JSONObject().put("tasks", rows).toString())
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
    val active get() = nav.parts[OPEN]?.ifEmpty { null }
    val current get() = tickets.firstOrNull { it.key == active }

    /** Another page comes on show. The task stays, for when the open page is back. */
    fun leavePage() { drawer = false }

    /** Out of the document the task is reading, a level up; false when it reads none. */
    fun leaveDocument(): Boolean {
        val part = OPEN + "Docs"
        val trail = nav.parts[part].orEmpty()
        if (trail.isEmpty()) return false
        Trail.back(trail).let { if (it.isEmpty()) nav.parts.remove(part) else nav.parts[part] = it }
        return true
    }

    /** TICKET went to a window of its own: it is gone from the page at once, as that window comes over it, and it stays on the list. */
    fun movedOut(ticket: Ticket) {
        if (ticket === current) detach()
        away = away + ticket.key
    }

    private fun detach() {
        current?.let {
            it.view = nav.parts[OPEN + "View"] ?: it.tabs.at
            it.docs = nav.parts[OPEN + "Docs"].orEmpty()
        }
        for (part in listOf(OPEN, OPEN + "View", OPEN + "Docs")) nav.parts.remove(part)
        drawer = false
    }

    /** KEY on the open page, or its own window while it has one. */
    fun open(key: String, part: String, from: String = "", step: Int = 0) {
        if (key.isEmpty()) return
        if (front(key)) {
            drawer = false
            addMinimized(key, part)
        } else show(key, part, from, step)
    }

    private fun show(key: String, part: String, from: String = "", step: Int = 0) {
        drawer = false
        turn()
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
        nav.parts[OPEN] = key
        if (ticket.view.isNotEmpty()) nav.parts[OPEN + "View"] = ticket.view
        if (ticket.docs.isNotEmpty()) nav.parts[OPEN + "Docs"] = ticket.docs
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
        if (active == old) nav.parts[OPEN] = new
        tickets.removeAll { it.key == new }
        ticket.key = new
        persist()
        pushSync(JSONObject().put("action", "move").put("oldKey", old).put("newKey", new))
    }

    fun dismiss(ticket: Ticket) {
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
/** What a task's page does with its place in June: DISMISS closes it, MOVED is it gone to a window of its own. */
internal class TaskHold(val dismiss: () -> Unit, val moved: () -> Unit)

internal val LocalTaskHold = staticCompositionLocalOf<TaskHold?> { null }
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

/** ≡ and how many: slides the list of WHAT out, from the RIGHT where ≡ is at that edge, outermost. */
@Composable
internal fun ListButton(count: Int, what: String, ink: Color = LocalPalette.current.surfaceInk, right: Boolean = false, action: () -> Unit) {
    Row(
        Modifier.heightIn(min = 48.dp).widthIn(min = 48.dp).semantics { contentDescription = "Show the list of $what ($count)" }.clickable(role = Role.Button, onClick = action).padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (!right) androidx.compose.material3.Icon(ListIcon, null, Modifier.size(20.dp), tint = ink)
        Text("$count", style = LocalPalette.current.type.meta.copy(color = ink, fontWeight = FontWeight.Bold), maxLines = 1, softWrap = false)
        if (right) androidx.compose.material3.Icon(ListIcon, null, Modifier.size(20.dp), tint = ink)
    }
}

/** How far the back gesture draws a list out, or puts it back, before it is let go. */
private const val DRAWN = 0.3f

/** A list slid in from the left, or the RIGHT, over what is there, as far as ≡, back or a place beside it. PULLED is how far a back gesture has come to bring it. */
@Composable
internal fun SideDrawer(open: Boolean, onClose: () -> Unit, pulled: Float = 0f, right: Boolean = false, content: @Composable () -> Unit) {
    val p = LocalPalette.current
    var closing by remember { mutableFloatStateOf(0f) }
    val out by animateFloatAsState(if (open) 1f - DRAWN * closing else DRAWN * pulled, if (pulled > 0f || closing > 0f) snap() else tween(190), label = "List")
    if (!open && out == 0f) return
    androidx.activity.compose.PredictiveBackHandler(enabled = open) { swipe ->
        try {
            swipe.collect { closing = it.progress }
            onClose()
        } finally {
            closing = 0f
        }
    }
    BoxWithConstraints(Modifier.fillMaxSize().clipToBounds(), contentAlignment = if (right) Alignment.TopEnd else Alignment.TopStart) {
        Box(Modifier.fillMaxSize().graphicsLayer { alpha = out }.background(Color.Black.copy(alpha = 0.5f))
            .then(if (open) Modifier.clickable(remember { MutableInteractionSource() }, null, onClickLabel = "Put the list away", onClick = onClose) else Modifier))
        Row(Modifier.width(minOf(340.dp, maxWidth - 56.dp)).fillMaxHeight().graphicsLayer { translationX = (if (right) 1 else -1) * size.width * (1 - out) }.background(p.page)
            .pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } }) {
            val edge = @Composable { Box(Modifier.fillMaxHeight().width(1.dp).background(if (p.neon) p.line else p.rule)) }
            if (right) edge()
            Box(Modifier.weight(1f).fillMaxHeight()) { content() }
            if (!right) edge()
        }
    }
}

// A sideways swipe on the upper half turns to the next task. Leave taps, scrolling and the lower half alone.
private fun Modifier.taskSwipe(taskbar: Taskbar, swipe: BarSwipe) = pointerInput(taskbar, swipe) {
    val threshold = 52.dp.toPx()
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        if (down.position.y >= size.height / 2f) return@awaitEachGesture
        var horizontal = false
        try {
            while (true) {
                val event = awaitPointerEvent(PointerEventPass.Initial)
                if (event.changes.size != 1) break
                val change = event.changes.first()
                val delta = change.position - down.position
                if (!horizontal && delta.getDistance() > viewConfiguration.touchSlop) {
                    if (abs(delta.y) >= abs(delta.x) || taskbar.neighbor(1) == null) break
                    horizontal = true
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
            if (horizontal) swipe.settle()
        }
    }
}

/**
 * The task the open page shows, over its list and its find, edge to edge. NEAR says the page is in view or on its way, FRONT that it is the
 * one on show, and PLACE moves this with its page as the pages slide.
 */
@Composable
internal fun TaskLayer(link: Link, decisions: Decisions, colours: Colours, taskbar: Taskbar, near: Boolean, front: Boolean, place: Modifier, onProject: (String) -> Unit = {}) {
    val p = LocalPalette.current
    val saved = rememberSaveableStateHolder()
    val swipe = rememberBarSwipe()
    val active = taskbar.active
    val ticket = taskbar.current
    // History can restore a task directly, without a tap on its row.
    LaunchedEffect(active, ticket == null) { if (active != null && ticket == null) taskbar.include(active, "deskTask", "reopen") }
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
    val requested = ticket
    // Prepare only the two neighbors. Their pages stay unmounted until the drag starts.
    val details = remember { mutableStateMapOf<Ticket, JSONObject?>() }
    val nearby = listOfNotNull(requested, taskbar.neighbor(-1), taskbar.neighbor(1)).distinct()
    // A chip can jump past the prepared neighbors. Keep the old task until
    // the new detail is ready, so even that jump starts with two full pages.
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
    Box(place.fillMaxSize().clipToBounds()) {
        if (displayed != null && near) SlidingPages(displayed, swipe, Modifier.fillMaxSize(),
            { if (it in taskbar.tickets) taskbar.direction else 0 }, taskbar::neighbor) { ticket, slide ->
            val foreground = ticket === requested && front
            val viewPart = if (ticket === requested) OPEN + "View" else ""
            val flip: (Int) -> Boolean = { delta ->
                val switched = taskbar.cycle(delta)
                if (switched && link.doneFlash?.optString("key") == ticket.key) dismiss(ticket)
                switched
            }
            val hold = remember(ticket) {
                TaskHold({ if (taskbar.current === ticket) dismiss(ticket) }, {
                    saved.removeState(PageSlots.of(ticket.key))
                    taskbar.movedOut(ticket)
                })
            }
            // One opened from the list grows out of its row; from another page, it comes with this one.
            val origin = remember(ticket) {
                taskbar.lastPress?.takeIf { foreground && taskbar.direction == 0 && android.os.SystemClock.uptimeMillis() - taskbar.pressedAt < 850 }
            }
            val grown = remember { Animatable(if (origin == null) 1f else 0f) }
            LaunchedEffect(Unit) { grown.animateTo(1f, tween(130)) }
            val gesture = if (foreground) Modifier.taskSwipe(taskbar, swipe) else Modifier
            Column(Modifier.fillMaxSize().then(gesture).then(slide).graphicsLayer {
                val enter = grown.value
                if (origin != null) transformOrigin = TransformOrigin(
                    (origin.x / size.width.coerceAtLeast(1f)).coerceIn(0f, 1f), (origin.y / size.height.coerceAtLeast(1f)).coerceIn(0f, 1f),
                )
                alpha = enter * ticket.presence.value
                scaleX = (0.78f + enter * 0.22f) * (0.88f + 0.12f * ticket.presence.value)
                scaleY = scaleX
            }.background(p.page).pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } }) {
                CompositionLocalProvider(LocalTaskHold provides hold) {
                    saved.SaveableStateProvider(PageSlots.of(ticket.key)) {
                        TaskPage(link, decisions, colours, ticket.key, details[ticket], Modifier.fillMaxSize(), ticket.from, flip, viewPart,
                            home = if (ticket.source == "deskTask") "task" else "dialog", hasNext = taskbar.neighbor(1) != null, tabs = ticket.tabs, foreground = foreground, onProject = onProject)
                    }
                }
            }
        }
    }
    DoneFlash(link, if (front) active.orEmpty() else "")
}
