package net.suderman.june

import androidx.activity.compose.BackHandler
import kotlinx.coroutines.launch
import kotlinx.coroutines.ensureActive
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.gestures.awaitLongPressOrCancellation
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType

/** State for a windowed media preview held inside a taskbar ticket. */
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
internal class Ticket(key: String, var source: String, var from: String, media: MediaWindow? = null) {
    var key by mutableStateOf(key)
    var media by mutableStateOf(media)
    val isMedia get() = media != null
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

internal class Taskbar(
    private val nav: Nav,
    saved: String = "",
    private val sendSync: ((JSONObject) -> Unit)? = null,
    private val save: (String) -> Unit = {},
) {
    private val sources = listOf("floorTask", "deskTask", "terminalTask", "mediaTask")
    val tickets = mutableStateListOf<Ticket>()
    var retracted by mutableStateOf(false)
    var draggedHeight by mutableStateOf<Dp?>(null)
    var flush by mutableStateOf(false)
        private set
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

    private fun parsePreviewing(item: Previewing): JSONObject? {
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

    private fun encodePath(path: String): String = java.net.URLEncoder.encode(path, "UTF-8").replace("+", "%20")

    internal fun canonicalMediaKey(item: Previewing): String =
        parsePreviewing(item)?.optString("key")?.takeIf { it.isNotEmpty() } ?: ("media:" + item.path.ifEmpty { item.name })

    private fun syncEntryFor(ticket: Ticket): JSONObject? {
        val m = ticket.media ?: return JSONObject()
            .put("kind", "task")
            .put("key", ticket.key)
            .put("source", sourceToSync(ticket.source))
        // Swiping changes the file, but reopening and closing still address the original tab.
        val entry = parsePreviewing(m.current)?.put("key", ticket.key) ?: return null
        if (entry.optString("kind") == "media" && m.set.size > 1) {
            val arr = JSONArray()
            for (s in m.set) {
                val ps = parsePreviewing(s)
                if (ps != null && ps.optString("kind") == "media") {
                    val obj = JSONObject().put("kind", ps.optString("mediaKind")).put("path", ps.optString("path")).put("name", ps.optString("name"))
                    ps.optString("host").takeIf { it.isNotEmpty() }?.let { obj.put("host", it) }
                    arr.put(obj)
                }
            }
            if (arr.length() > 1) {
                entry.put("set", arr)
                entry.put("at", m.at.coerceIn(0, arr.length() - 1))
            }
        }
        return entry
    }

    private fun materializeMedia(entry: JSONObject): MediaWindow? {
        return when (entry.optString("kind")) {
            "evidence" -> {
                val line = entry.optInt("line", 0)
                val path = entry.optString("path")
                if (line <= 0 || path.isEmpty()) return null
                MediaWindow(listOf(Previewing("evidence", "evidence/$line/${encodePath(path)}", entry.optString("name").ifEmpty { "Recall" })), 0)
            }
            "media" -> {
                fun refOf(o: JSONObject, kindKey: String): Previewing? {
                    val k = o.optString(kindKey)
                    val p = o.optString("path")
                    if (k.isEmpty() || p.isEmpty()) return null
                    val h = o.optString("host")
                    val wirePath = if (h.isNotEmpty()) "media/$h/${encodePath(p)}" else p
                    return Previewing(k, wirePath, o.optString("name").ifEmpty { p.substringAfterLast('/') })
                }
                val primary = refOf(entry, "mediaKind") ?: return null
                val setArr = entry.optJSONArray("set")
                val set = if (setArr != null && setArr.length() > 1) {
                    (0 until setArr.length()).mapNotNull { setArr.optJSONObject(it)?.let { r -> refOf(r, "kind") } }.ifEmpty { listOf(primary) }
                } else listOf(primary)
                val at = entry.optInt("at", 0).coerceIn(0, set.lastIndex)
                MediaWindow(set, at)
            }
            else -> null
        }
    }

    fun applySynced(tb: JSONObject?) {
        if (tb == null) return
        val rev = tb.optInt("revision", -1)
        val items = tb.optJSONArray("items") ?: return
        if (rev == appliedSyncRev) return
        if (rev == 0 && items.length() == 0 && tickets.isNotEmpty()) {
            appliedSyncRev = 0
            for (t in tickets.toList()) {
                syncEntryFor(t)?.let { pushSync(JSONObject().put("action", "add").put("item", it)) }
            }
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
                if (k.isNotEmpty() && wanted.add(k)) entries.add(entry)
            }
            for (t in tickets.toList()) {
                if (t.key !in wanted && t.media?.current?.inlineImage == null) dismiss(t)
            }
            for (entry in entries) {
                val k = entry.optString("key")
                if (tickets.none { it.key == k }) {
                    if (entry.optString("kind") == "task") {
                        add(k, sourceFromSync(entry.optString("source")), "reopen")
                    } else {
                        materializeMedia(entry)?.let { mw -> add(k, "mediaTask", "media", mw) }
                    }
                }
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

    // Both ends of the grip row are full-height sheets for navigation and compact mode.
    fun settleSheet(position: Float, room: Float, grip: Float, ime: Boolean) {
        if (grip > 0f && !retracted) flush = position < grip / 2
        if (!ime) resize(if (position <= grip) 0f else position / room)
    }

    fun resize(position: Float) {
        val compact = top >= ShortSheet
        top = position.coerceIn(0f, 1f)
        if (compact != (top >= ShortSheet)) tickets.forEach { it.setCompact(!compact) }
        persist()
    }

    private fun add(key: String, source: String, from: String, media: MediaWindow? = null) = Ticket(key, source, from, media).also {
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
            if (key.isNotBlank() && part in sources && part != "mediaTask" && seen.add(key)) add(key, part, "reopen")
        }
    }

    private fun persist() {
        val rows = JSONArray()
        tickets.filterNot { it.isMedia }.forEach { rows.put(JSONArray().put(it.key).put(it.source)) }
        save(JSONObject().put("top", top).put("tasks", rows).toString())
    }

    fun include(key: String, part: String, from: String, media: MediaWindow? = null): Ticket {
        val ticket = tickets.find { it.key == key }
        if (ticket != null) {
            if (media != null) ticket.media = media
            if (ticket.source == part) return ticket
            ticket.source = part
            persist()
            return ticket
        }
        val result = add(key, part, from, media)
        persist()
        return result
    }

    var direction = 0
        private set
    var overview by mutableStateOf(false)
    var lastPress: Offset? = null
    var pressedAt = 0L
    val source get() = sources.firstOrNull { !nav.parts[it].isNullOrEmpty() }
    val active get() = source?.let { nav.parts[it] }
    var returning by mutableStateOf<Ticket?>(null)
        private set
    val current get() = tickets.firstOrNull { it.key == active }

    fun leavePage() {
        overview = false
        if (current != null && top == 0f) minimize()
    }

    fun back() {
        if (source?.let { it + "Docs" in nav.parts } == true && nav.leave()) return
        minimize()
    }

    fun minimize() {
        added = null
        returning = current
        detach()
    }

    fun returned(ticket: Ticket) {
        if (returning === ticket) returning = null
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
        overview = false
    }

    fun open(key: String, part: String, from: String = "", step: Int = 0) {
        added = null
        if (key.isEmpty()) return
        overview = false
        returning = null
        if (key == active && current != null) return
        direction = current?.let {
            val index = tickets.indexOfFirst { row -> row.key == key }
            when {
                step != 0 -> step
                index < 0 || index > tickets.indexOf(it) -> 1
                else -> -1
            }
        } ?: 0
        detach()
        val ticket = include(key, part, from)
        nav.parts[part] = key
        if (ticket.view.isNotEmpty()) nav.parts[part + "View"] = ticket.view
        if (ticket.docs.isNotEmpty()) nav.parts[part + "Docs"] = ticket.docs
        syncEntryFor(ticket)?.let { pushSync(JSONObject().put("action", "add").put("item", it)) }
    }

    /** Task KEY back from a window of its own, turned to VIEW and the documents DOCS it was reading. */
    fun comeBack(key: String, view: String, docs: String) {
        LastViews[key] = view
        if (key == active) detach()
        val ticket = include(key, tickets.find { it.key == key }?.source ?: "deskTask", "reopen")
        ticket.from = "reopen"
        ticket.view = view
        ticket.docs = docs
        open(key, ticket.source)
    }

    /** WINDOW, floated from the preview: a sheet with its tab on the taskbar. */
    fun openMedia(window: MediaWindow): Ticket {
        val key = canonicalMediaKey(window.current)
        added = null
        overview = false
        returning = null
        val existing = tickets.find { it.key == key }
        if (existing != null) existing.media = window
        if (key == active && current != null) {
            syncEntryFor(current!!)?.let { pushSync(JSONObject().put("action", "add").put("item", it)) }
            return current!!
        }
        direction = current?.let {
            val pos = tickets.indexOfFirst { row -> row.key == key }
            if (pos < 0 || pos > tickets.indexOf(it)) 1 else -1
        } ?: 0
        detach()
        val ticket = include(key, "mediaTask", "media", window)
        nav.parts["mediaTask"] = key
        syncEntryFor(ticket)?.let { pushSync(JSONObject().put("action", "add").put("item", it)) }
        return ticket
    }

    var added by mutableStateOf<Ticket?>(null)
        private set

    fun addMinimized(key: String, source: String) {
        if (key.isBlank() || tickets.any { it.key == key }) return
        val t = include(key, source, "reopen")
        added = t
        syncEntryFor(t)?.let { pushSync(JSONObject().put("action", "add").put("item", it)) }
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
        if (added === ticket) added = null
        if (tickets.remove(ticket)) {
            persist()
            if (ticket.media?.current?.inlineImage == null) pushSync(JSONObject().put("action", "dismiss").put("key", ticket.key))
        }
        if (tickets.isEmpty()) { overview = false; retracted = false; flush = false }
    }

    fun move(ticket: Ticket, delta: Int) {
        val index = tickets.indexOf(ticket)
        if (index >= 0 && index + delta in tickets.indices) {
            tickets.add(index + delta, tickets.removeAt(index))
            persist()
            val keys = JSONArray()
            tickets.filter { it.media?.current?.inlineImage == null }.forEach { keys.put(it.key) }
            pushSync(JSONObject().put("action", "reorder").put("keys", keys))
        }
    }

    fun finishSwipe(dx: Float, dy: Float, threshold: Float): Boolean =
        abs(dx) > threshold && abs(dx) > abs(dy) && cycle(if (dx < 0) 1 else -1)

    fun neighbor(delta: Int): Ticket? {
        val index = tickets.indexOf(current)
        if (tickets.size < 2 || index < 0) return null
        return tickets[(index + delta + tickets.size) % tickets.size]
    }

    fun cycle(delta: Int): Boolean {
        val next = neighbor(delta) ?: return false
        open(next.key, next.source, step = delta)
        return true
    }
}

internal val LocalTaskbar = staticCompositionLocalOf<Taskbar> { error("Taskbar missing") }
internal val LocalOpenMedia = staticCompositionLocalOf<((List<Previewing>, Int) -> Unit)?> { null }
internal val TaskbarHeight = 56.dp
internal val TaskbarGripHeight = 24.dp
private val TabsUp by lazy { strokeIcon("TabsUp", "M6 15l6-6 6 6") }
private val TabsDown by lazy { strokeIcon("TabsDown", "M6 9l6 6 6-6") }

// Observe the original touch. Leave gestures to the board.
internal fun Modifier.sheetOrigin(taskbar: Taskbar) = pointerInput(taskbar) {
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        taskbar.lastPress = down.position
        taskbar.pressedAt = down.uptimeMillis
    }
}

@Composable
internal fun TaskbarButton(label: String, glyph: String, action: () -> Unit) {
    Box(Modifier.size(48.dp).semantics { contentDescription = label }.clickable(role = Role.Button, onClick = action), contentAlignment = Alignment.Center) {
        Text(glyph, style = LocalPalette.current.type.button.copy(color = LocalPalette.current.pageInk))
    }
}

@Composable
internal fun TaskbarButton(label: String, icon: androidx.compose.ui.graphics.vector.ImageVector, action: () -> Unit) {
    Box(Modifier.size(48.dp).clickable(role = Role.Button, onClick = action), contentAlignment = Alignment.Center) {
        androidx.compose.material3.Icon(icon, label, Modifier.size(20.dp), tint = LocalPalette.current.pageInk)
    }
}

@Composable
private fun MediaChipBadge(window: MediaWindow, attachments: Attachments?) {
    val p = LocalPalette.current
    val item = window.current
    val thumb by produceState<ImageBitmap?>(null, item.path, item.kind, attachments) {
        value = when {
            item.inlineImage != null -> item.inlineImage
            attachments == null -> null
            item.kind == "picture" -> attachments.bytes(item.path)?.let { sampled(it, 96) }
            item.kind == "pdf" -> attachments.bytes("${item.path}/page/1")?.let { sampled(it, 96) }
            else -> null
        }
    }
    val shape = p.corner(4.dp)
    val bg = if (item.kind == "evidence") when (window.sourceOverride) {
        "telegram" -> Color(0xFF2A6F4E)
        "imessage", "messages" -> Color(0xFF1F6FEB)
        "slack" -> Color(0xFF611F69)
        "email" -> Color(0xFF4A5568)
        else -> Color(0xFF2A6F4E)
    } else Color(0xFF1B1E2B)
    Box(
        Modifier.size(24.dp).clip(shape).background(bg).border(1.dp, p.rule, shape),
        contentAlignment = Alignment.Center,
    ) {
        if (thumb != null) Image(thumb!!, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        else Text(
            when (item.kind) {
                "evidence" -> when (window.sourceOverride) {
                    "email" -> "✉"
                    "calendar" -> "◫"
                    "slack" -> "#"
                    else -> "◈"
                }
                "pdf" -> "P"
                "video" -> "▶"
                "audio" -> "♪"
                "text", "html" -> "≡"
                else -> "▣"
            },
            color = Color(0xFFE4E8F2),
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
        )
    }
}

@Composable
private fun TaskbarItem(link: Link, taskbar: Taskbar, ticket: Ticket, attachments: Attachments?, vertical: Boolean, modifier: Modifier, dismiss: () -> Unit) {
    val p = LocalPalette.current
    val media = ticket.media
    val task = if (media == null) link.task(ticket.key) else null
    val state = task?.optString("state").orEmpty()
    val active = taskbar.current === ticket
    val edge by animateColorAsState(if (active) p.accent else p.rule, tween(100), label = "Task outline")
    val fill by animateColorAsState(if (active) p.accent.copy(alpha = 0.12f) else p.surface, tween(100), label = "Task fill")
    Row(
        modifier.then(if (vertical) Modifier.fillMaxWidth() else Modifier.width(200.dp))
            .graphicsLayer {
                alpha = ticket.presence.value
                scaleX = alpha
                scaleY = alpha
            }
            .background(fill, p.corner(10.dp))
            .border(if (active) 2.dp else 1.dp, edge, p.corner(10.dp)),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(Modifier.weight(1f).height(48.dp).semantics {
            selected = active
            customActions = buildList {
                if (taskbar.tickets.firstOrNull() !== ticket) add(CustomAccessibilityAction("Move earlier") { taskbar.move(ticket, -1); true })
                if (taskbar.tickets.lastOrNull() !== ticket) add(CustomAccessibilityAction("Move later") { taskbar.move(ticket, 1); true })
            }
        }.clickable {
            if (active && !vertical) taskbar.minimize() else taskbar.open(ticket.key, ticket.source)
        }.padding(start = 8.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (media != null) {
                MediaChipBadge(media, attachments)
                val label = if (media.current.kind == "evidence") media.titleOverride.ifEmpty { media.current.name } else media.current.name
                Text(label, style = p.type.meta.copy(color = p.surfaceInk), maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
            } else {
                StateKey(state)
                Text(task?.optString("title") ?: "Task unavailable", style = p.type.meta.copy(color = p.surfaceInk), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        TaskbarButton("Close", CloseIcon, dismiss)
    }
}

// Track the finger in list coordinates so moving a keyed row never resets the gesture.
@Composable
private fun TaskbarList(link: Link, taskbar: Taskbar, attachments: Attachments?, state: LazyListState, vertical: Boolean, modifier: Modifier, dismiss: (Ticket) -> Unit) {
    val haptic = LocalHapticFeedback.current
    var held by remember(vertical) { mutableStateOf<Ticket?>(null) }
    var center by remember { mutableFloatStateOf(0f) }
    fun Offset.axis() = if (vertical) y else x
    fun reorder() {
        val item = held ?: return
        val target = state.layoutInfo.visibleItemsInfo.minByOrNull { kotlin.math.abs(it.offset + it.size / 2 - center) } ?: return
        val index = taskbar.tickets.indexOf(item)
        if (index < 0 || index == target.index) return
        val first = state.firstVisibleItemIndex
        val offset = state.firstVisibleItemScrollOffset
        taskbar.move(item, target.index - index)
        // Keep the viewport fixed even when the first visible item changes places.
        state.requestScrollToItem(first, offset)
    }
    val drag = modifier.pointerInput(vertical, state) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false)
            val press = awaitLongPressOrCancellation(down.id) ?: return@awaitEachGesture
            val info = state.layoutInfo.visibleItemsInfo.firstOrNull {
                press.position.axis() in it.offset.toFloat()..(it.offset + it.size).toFloat()
            } ?: return@awaitEachGesture
            held = taskbar.tickets.getOrNull(info.index) ?: return@awaitEachGesture
            center = info.offset + info.size / 2f
            haptic.performHapticFeedback(HapticFeedbackType.LongPress)
            try {
                // Once held, consume even a fast first move before the lazy list can start scrolling.
                while (true) {
                    val change = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.id == press.id } ?: break
                    val delta = change.positionChange().axis()
                    change.consume()
                    if (!change.pressed) break
                    center += delta
                    reorder()
                }
            } finally {
                held = null
            }
        }
    }
    val edge = with(LocalDensity.current) { 24.dp.toPx() }
    LaunchedEffect(held) {
        while (held != null) {
            withFrameNanos { }
            val end = state.layoutInfo.viewportEndOffset
            val step = when {
                center < edge -> -edge
                center > end - edge -> edge
                else -> 0f
            }
            if (step != 0f && state.scrollBy(step / 3) != 0f) reorder()
        }
    }
    val rows: androidx.compose.foundation.lazy.LazyListScope.() -> Unit = {
        items(taskbar.tickets, key = { it.key }) { item ->
            val moving = held === item
            val placement = if (!moving) Modifier.animateItem(fadeInSpec = tween(110), placementSpec = tween(125), fadeOutSpec = null) else Modifier.zIndex(1f).graphicsLayer {
                val info = state.layoutInfo.visibleItemsInfo.firstOrNull { it.key == item.key }
                val delta = if (info == null) 0f else center - info.offset - info.size / 2f
                if (vertical) translationY = delta else translationX = delta
                alpha = 0.86f
            }
            TaskbarItem(link, taskbar, item, attachments, vertical, placement) { dismiss(item) }
        }
    }
    if (vertical) LazyColumn(drag.heightIn(max = 440.dp), state, verticalArrangement = Arrangement.spacedBy(4.dp), content = rows)
    else LazyRow(drag, state, horizontalArrangement = Arrangement.spacedBy(6.dp), content = rows)
}

// The start point decides which gesture owns the drag. Leave taps, vertical
// scrolling and the bottom bar alone, even when the sheet is partially open.
internal fun bottomRelease(distance: Float, remaining: Float, reversal: Float, dp: Float): Boolean =
    distance >= 96 * dp && remaining <= 24 * dp && reversal <= 8 * dp

private fun Modifier.taskSwipe(taskbar: Taskbar, swipe: BarSwipe, headerOnly: Boolean, pull: SheetPull) = pointerInput(taskbar, swipe, headerOnly, pull) {
    val threshold = 52.dp.toPx()
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        val y = down.position.y
        val initialHeight = size.height
        val limit = if (headerOnly) 48.dp.toPx() else size.height / 2f
        if (y >= limit) return@awaitEachGesture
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
                        if (taskbar.tickets.size < 2) break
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

// Observe before the grabber's click handler. Accumulate even the motion before touch slop
// and use local deltas because the grip itself moves with each frame.
internal fun Modifier.dragTaskbar(taskbar: Taskbar): Modifier {
    if (taskbar.tickets.isEmpty() || taskbar.overview) return this
    val hidden = taskbar.retracted
    return pointerInput(taskbar, hidden) {
        val start = if (hidden) 0.dp else TaskbarHeight
        val slop = viewConfiguration.touchSlop
        awaitEachGesture {
            awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            var travel = Offset.Zero
            try {
                while (true) {
                    val change = awaitPointerEvent(PointerEventPass.Initial).changes.singleOrNull() ?: break
                    if (change.isConsumed) break
                    travel += change.positionChange()
                    if (taskbar.draggedHeight == null) {
                        if (travel.getDistance() <= slop) {
                            if (!change.pressed) break
                            continue
                        }
                        if (abs(travel.x) > abs(travel.y)) break
                    }
                    change.consume()
                    taskbar.draggedHeight = (start + travel.y.toDp()).coerceIn(0.dp, TaskbarHeight)
                    if (!change.pressed) {
                        if (abs(travel.y) > slop) taskbar.retracted = travel.y < 0
                        break
                    }
                }
            } finally {
                taskbar.draggedHeight = null
            }
        }
    }
}

internal fun stripPosition(index: Int, count: Int, shift: Float, pitch: Int, chip: Int, width: Int): Float {
    val last = ((count - 1) * pitch + chip - width).coerceAtLeast(0)
    fun centered(i: Int) = (i * pitch - (width - chip) / 2f).coerceIn(0f, last.toFloat())
    val other = (index + (if (shift < 0f) 1 else -1) + count) % count
    return centered(index) + (centered(other) - centered(index)) * abs(shift)
}

@Composable
internal fun TaskLayer(link: Link, decisions: Decisions, colours: Colours, taskbar: Taskbar, taskbarSpace: Dp, landscape: Boolean = false, onProject: (String) -> Unit = {}) {
    val p = LocalPalette.current
    val context = LocalContext.current
    val attachments = rememberAttachments(link)
    val saved = rememberSaveableStateHolder()
    val strip = rememberLazyListState()
    val swipe = rememberBarSwipe()
    val overview = rememberLazyListState()
    val active = taskbar.active
    val ticket = taskbar.current
    // History can restore a task directly, without a tap on its row.
    LaunchedEffect(active, taskbar.source) {
        val source = taskbar.source ?: return@LaunchedEffect
        if (active != null && ticket == null) taskbar.include(active, source, "reopen")
    }
    LaunchedEffect(link.taskMoved) { taskbar.moved(link.taskMoved.first, link.taskMoved.second) }
    LaunchedEffect(link.syncedTaskbar) { taskbar.applySynced(link.syncedTaskbar) }
    // Interpolate between the two chip positions, including the last-to-first wrap.
    LaunchedEffect(strip, swipe) {
        var moving = false
        snapshotFlow { pageShift(swipe.shift, swipe.width) }.collect { shift ->
            if (!moving && shift == 0f) return@collect
            moving = shift != 0f
            val layout = strip.layoutInfo
            val first = layout.visibleItemsInfo.firstOrNull() ?: return@collect
            val index = taskbar.tickets.indexOf(taskbar.current)
            if (index < 0 || taskbar.overview) return@collect
            val pitch = first.size + layout.mainAxisItemSpacing
            val target = stripPosition(index, taskbar.tickets.size, shift, pitch, first.size, layout.viewportEndOffset)
            strip.dispatchRawDelta(target - (first.index * pitch - first.offset))
        }
    }
    // Reveal a newly added chip without selecting it or moving the current sheet.
    LaunchedEffect(ticket, taskbar.overview, taskbar.added, taskbar.retracted) {
        val reveal = taskbar.added ?: ticket ?: return@LaunchedEffect
        if (taskbar.overview || swipe.shift != 0f) return@LaunchedEffect
        withFrameNanos { }
        val layout = strip.layoutInfo
        val first = layout.visibleItemsInfo.firstOrNull() ?: return@LaunchedEffect
        val index = taskbar.tickets.indexOf(reveal)
        if (index < 0) return@LaunchedEffect
        val pitch = first.size + layout.mainAxisItemSpacing
        if (reveal === ticket) {
            val target = stripPosition(index, taskbar.tickets.size, 0f, pitch, first.size, layout.viewportEndOffset)
            strip.animateScrollBy(target - (first.index * pitch - first.offset), tween(220))
            return@LaunchedEffect
        }
        val left = first.offset + (index - first.index) * pitch
        val distance = if (left < 0) left else (left + first.size - layout.viewportEndOffset).coerceAtLeast(0)
        if (distance != 0) strip.animateScrollBy(distance.toFloat(), tween(135))
    }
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
    val displayed = if (ticket != null && !ticket.isMedia && ticket !in details && swipe.shift == 0f)
        last?.takeIf { it in taskbar.tickets } ?: requested else requested
    LaunchedEffect(nearby, displayed) {
        last = displayed
        details.keys.retainAll(nearby.toSet() + listOfNotNull(displayed))
    }
    for (item in nearby) if (!item.isMedia) key(item) {
        LaunchedEffect(item.key, link.agents, link.agenda, link.pending) {
            val detail = taskDetail(link, decisions, item.key)
            kotlinx.coroutines.currentCoroutineContext().ensureActive()
            details[item] = detail
        }
    }
    Box(Modifier.fillMaxSize().clipToBounds()) {
        // The sheet can cover the grip, but never the tabs. Keep a way back when the tabs are hidden.
        val tabs = (taskbarSpace - TaskbarGripHeight).coerceAtLeast(0.dp)
        if (taskbar.tickets.isNotEmpty() && !landscape && !taskbar.overview) {
            val hidden = taskbar.retracted
            // A chevron, so the one bar on the screen is the sheet's (Jon, 2027-01-01). It is pulled as the bar was.
            Box(
                Modifier.align(Alignment.TopCenter).offset(y = tabs).width(96.dp).height(TaskbarGripHeight).dragTaskbar(taskbar)
                    .clickable(remember { MutableInteractionSource() }, null, role = Role.Button) { taskbar.retracted = !hidden },
                contentAlignment = Alignment.Center,
            ) {
                androidx.compose.material3.Icon(if (hidden) TabsDown else TabsUp, if (hidden) "Show taskbar" else "Hide taskbar",
                    Modifier.size(18.dp), tint = LocalPalette.current.muted)
            }
        }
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
            BoxWithConstraints(Modifier.fillMaxSize().padding(top = tabs).clipToBounds()) {
                val room = constraints.maxHeight.coerceAtLeast(1).toFloat()
                val density = LocalDensity.current
                val lowest = (room - with(density) { 240.dp.toPx() }).coerceAtLeast(0f)
                val grip = with(density) { (taskbarSpace - tabs).toPx() }
                val minimum = if (taskbar.retracted) grip.coerceAtMost(lowest) else 0f
                val base = if (taskbar.flush) minimum else grip
                val target = (if (ime) base else maxOf(base, taskbar.top * room)).coerceAtMost(lowest)
                var dragging by remember { mutableStateOf(false) }
                var position by remember { mutableFloatStateOf(0f) }
                var closing by remember { mutableStateOf(false) }
                val haptic = LocalHapticFeedback.current
                val resting by animateFloatAsState(if (dragging) position.coerceAtMost(lowest) else target,
                    tween(if (dragging) 0 else 125), label = "Sheet height")
                val pull = remember(ticket, room, ime, grip, minimum) {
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
                        position = (position + delta).coerceIn(minimum, room)
                        if (!ime) fold.px.floatValue = pulledFold(began, open, then, sheetCompact(position.coerceAtMost(lowest) / room)) * fold.range
                    }, {
                        // Left short, it is folded, even one the reader had opened there: open, it would take all the room.
                        rest {
                            taskbar.settleSheet(position.coerceAtMost(lowest), room, grip, ime)
                            if (!ime && taskbar.top >= ShortSheet) fold.px.floatValue = fold.range
                        }
                    }, {
                        dragging = false
                        if (taskbar.current === ticket) dismiss(ticket) else closing = false
                    }, cancel = { rest {} }, closing = {
                        if (it && !closing) haptic.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate)
                        closing = it
                    }, moved = {
                        // At once: another window is coming up, and an animation would only end on the way back.
                        saved.removeState(PageSlots.of(ticket.key))
                        taskbar.dismiss(ticket)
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
                        val index = taskbar.tickets.indexOf(ticket)
                        if (!taskbar.retracted && !landscape && index >= 0 && strip.layoutInfo.visibleItemsInfo.none { it.key == ticket.key }) strip.scrollToItem(index)
                        val chip = strip.layoutInfo.visibleItemsInfo.firstOrNull { it.key == ticket.key }
                        destination = Offset(with(density) { 8.dp.toPx() } + (chip?.let { it.offset + it.size / 2f } ?: 0f),
                            with(density) { -tabs.toPx() / 2 - offset.toPx() })
                        progress.animateTo(0f, tween(155))
                        taskbar.returned(ticket)
                    }
                }
                val gesture = if (foreground && !returning) Modifier.taskSwipe(taskbar, swipe, headerOnly = ticket.isMedia, pull = pull) else Modifier
                Column(Modifier.fillMaxSize().padding(top = offset).then(gesture).then(slide).graphicsLayer {
                    val enter = progress.value
                    translationX = 0f
                    translationY = 0f
                    alpha = enter
                    transformOrigin = if (origin == null) TransformOrigin(0.5f, 0f) else TransformOrigin(
                        (origin.x / size.width.coerceAtLeast(1f)).coerceIn(0f, 1f),
                        ((origin.y - tabs.toPx() - offset.toPx()) / size.height.coerceAtLeast(1f)).coerceIn(0f, 1f),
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
                            val mediaWindow = ticket.media
                            if (mediaWindow != null) key(mediaWindow, mediaWindow.at) {
                                MediaSheet(mediaWindow, attachments, taskbar, decisions) { dismiss(ticket) }
                            } else {
                                // On its way to its tab it is no longer in front, or it would turn back to the view it opened on.
                                TaskPage(link, decisions, colours, ticket.key, details[ticket], Modifier.fillMaxSize(), ticket.from, flip, viewPart,
                                    home = if (source == "deskTask") "task" else "dialog", hasNext = taskbar.tickets.size > 1, tabs = ticket.tabs, foreground = foreground && !returning, onProject = onProject)
                            }
                        }
                    }
                }
            }
        }
        if (taskbar.tickets.isNotEmpty() && (!landscape || taskbar.overview)) {
            BackHandler(enabled = taskbar.overview) { taskbar.overview = false }
            if (tabs > 0.dp || taskbar.overview) Row(Modifier.align(Alignment.TopCenter).offset(y = if (taskbar.overview) 0.dp else tabs - TaskbarHeight).fillMaxWidth().background(p.page).padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.Top) {
                AnimatedContent(
                    taskbar.overview, Modifier.weight(1f),
                    transitionSpec = {
                        (fadeIn(tween(100, delayMillis = 35)) togetherWith fadeOut(tween(75)))
                            .using(SizeTransform { _, _ -> tween(145) })
                    },
                    label = "Task overview",
                ) { expanded ->
                    TaskbarList(link, taskbar, attachments, if (expanded) overview else strip, expanded, Modifier.fillMaxWidth(), ::dismiss)
                }
                TaskbarButton(if (taskbar.overview) "Collapse tasks" else "All open tasks", "≡ ${taskbar.tickets.size}") { taskbar.overview = !taskbar.overview }
            }
        }
        DoneFlash(link, active.orEmpty())
    }
}
