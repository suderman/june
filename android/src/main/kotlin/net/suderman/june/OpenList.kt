package net.suderman.june

import android.app.ActivityManager
import android.content.Context
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitHorizontalTouchSlopOrCancellation
import androidx.compose.foundation.gestures.awaitLongPressOrCancellation
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.horizontalDrag
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.TextStyle
import java.util.Locale

/** A file looked at lately (src/taskbar.ts SeenFile), on any device. */
internal data class SeenFile(val key: String, val kind: String, val host: String, val path: String, val name: String, val at: Long, val from: String) {
    /** As the gallery opens it. */
    val item get() = Previewing(kind, if (host.isEmpty()) path else "media/$host/${java.net.URLEncoder.encode(path, "UTF-8").replace("+", "%20")}", name)
    /** The name its own window goes by, if it has one. */
    val window by lazy { mediaIdentity(key) }
}

internal fun seenFiles(taskbar: JSONObject?): List<SeenFile> = taskbar?.optJSONArray("files").objects()
    .map { SeenFile(it.optString("key"), it.optString("kind"), it.optString("host"), it.optString("path"), it.optString("name"), it.optLong("at"), it.optString("from")) }

/** Whether one of TEXTS has each of the words in QUERY, as desktop/files.mjs matchingFiles looks. */
internal fun hasWords(query: String, vararg texts: String): Boolean =
    texts.joinToString(" ").lowercase().let { all -> query.trim().lowercase().split(Regex("\\s+")).all { it in all } }

/** The day a file looked at AT is listed under (desktop/files.mjs seenDay). */
internal fun seenDay(at: Long, today: LocalDate, zone: ZoneId = ZoneId.systemDefault()): String {
    val day = Instant.ofEpochMilli(at).atZone(zone).toLocalDate()
    return when {
        !day.isBefore(today) -> "today"
        day == today.minusDays(1) -> "yesterday"
        else -> day.dayOfWeek.getDisplayName(TextStyle.FULL, Locale.ENGLISH).lowercase()
    }
}

/** The names of what has a window of its own now (FrameActivity): a task by its key, a file by [mediaIdentity]. */
internal fun ownWindows(context: Context): Set<String> = frameTasks(context).mapNotNull { it.second }.toSet()

private fun frameTasks(context: Context): List<Pair<ActivityManager.AppTask, String?>> =
    context.getSystemService(ActivityManager::class.java).appTasks.mapNotNull { task ->
        val uri = runCatching { task.taskInfo?.baseIntent?.data }.getOrNull()
        if (uri?.scheme == "june-frame") task to uri.lastPathSegment else null
    }

/** Bring the window called NAME forward; false when there is none. */
internal fun frontWindow(context: Context, name: String): Boolean =
    frameTasks(context).firstOrNull { it.second == name }?.let { runCatching { it.first.moveToFront() }.isSuccess } ?: false

/**
 * The open page, and the list that slides out over a task's sheet (desktop/TaskWorkspace.qml's): the tasks kept open,
 * the newest first, and under them the files looked at lately. A tap opens one, a push to the left takes it off, and a
 * task held and dragged moves. QUERY narrows both. OWN are the windows out now ([ownWindows]).
 */
@Composable
internal fun OpenList(
    link: Link, decisions: Decisions, taskbar: Taskbar, own: Set<String>, query: String, modifier: Modifier = Modifier,
    onNew: (() -> Unit)? = null, onTask: (Ticket) -> Unit, onFile: (SeenFile) -> Unit,
) {
    val p = LocalPalette.current
    val attachments = rememberAttachments(link)
    val who = rememberWho(link, decisions, taskbar)
    val q = query.trim()
    val files = seenFiles(link.syncedTaskbar)
    val foundTasks = openFound(link, taskbar, q, who)
    val foundFiles = if (q.isEmpty()) files else files.filter { hasWords(q, it.name, it.from) }
    val done = taskbar.tickets.filter { it.key !in taskbar.away && link.task(it.key)?.optString("state") == "DONE" }
    val scope = rememberCoroutineScope()
    Column(modifier) {
        Row(Modifier.fillMaxWidth().padding(start = BoardMargin, end = 8.dp, top = if (LocalLandscape.current) 2.dp else 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text((if (p.console) "$ " else "") + "tasks", style = p.type.masthead.copy(color = p.pageInk))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    val n = taskbar.tickets.size
                    Text("$n task${if (n == 1) "" else "s"}" + if (done.isEmpty()) "" else ", ${done.size} done", style = p.type.meta.copy(color = p.muted))
                    if (done.isNotEmpty()) Text(
                        if (done.size == 1) "close it" else "close them",
                        Modifier.clickable(role = Role.Button, onClickLabel = "Take the done tasks off the list") {
                            scope.launch { done.forEach { launch { it.leave(taskbar) } } }
                        }.padding(horizontal = 14.dp, vertical = 6.dp),
                        style = p.type.meta.copy(color = p.link, fontWeight = FontWeight.Bold),
                    )
                }
            }
            if (onNew != null) TaskbarButton("New task", NewIcon, onNew)
        }
        val tasks: @Composable (Modifier) -> Unit = { mod -> OpenTasks(link, taskbar, foundTasks, who, q.isNotEmpty(), mod, onTask) }
        val recent: @Composable (Modifier, Dp?) -> Unit = { mod, room ->
            RecentFiles(foundFiles, files.size, room, q.isNotEmpty(), own, attachments, mod, { taskbar.forget(it) }, onFile)
        }
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            // On its side there is no height for both, so the files stand beside the tasks.
            if (maxWidth > 560.dp && maxHeight < 420.dp) Row(Modifier.fillMaxSize()) {
                tasks(Modifier.weight(1f).fillMaxHeight())
                if (foundFiles.isNotEmpty()) recent(Modifier.weight(1f).fillMaxHeight(), null)
            } else {
                // Opened up, the files leave the tasks a few rows, or as many as the words looked for left of them.
                val kept = if (q.isEmpty()) 160.dp else minOf(160, 24 + foundTasks.size * 58).dp
                val room = (maxHeight - kept).coerceAtLeast(92.dp)
                Column(Modifier.fillMaxSize()) {
                    tasks(Modifier.weight(1f).fillMaxWidth())
                    if (foundFiles.isNotEmpty()) recent(Modifier.fillMaxWidth(), room)
                }
            }
        }
    }
}

/** The rows that QUERY finds, by title, project and who has the task. */
internal fun openFound(link: Link, taskbar: Taskbar, query: String, who: Map<String, String> = emptyMap()): List<Ticket> =
    if (query.isBlank()) taskbar.rows else taskbar.rows.filter { t ->
        val task = link.task(t.key)
        hasWords(query, task?.optString("title").orEmpty(), task?.optString("project").orEmpty(), who[t.key].orEmpty())
    }

/** Enter in the find: the first task it turned up, or the first file. */
internal fun openFirst(link: Link, taskbar: Taskbar, query: String, onTask: (Ticket) -> Unit, onFile: (SeenFile) -> Unit) {
    if (query.isBlank()) return
    openFound(link, taskbar, query).firstOrNull()?.let(onTask) ?: seenFiles(link.syncedTaskbar).firstOrNull { hasWords(query, it.name, it.from) }?.let(onFile)
}

/** A slid-out list's find, at its foot. */
@Composable
internal fun DrawerField(text: String, onText: (String) -> Unit, placeholder: String, onEnter: () -> Unit) {
    val p = LocalPalette.current
    val shape = p.corner(23.dp)
    DeskField(text, onText, p, Modifier.padding(horizontal = 12.dp, vertical = 8.dp).clip(shape).background(p.field, shape).border(1.dp, p.rule, shape), placeholder, onEnter = onEnter)
}

private suspend fun Ticket.leave(taskbar: Taskbar) {
    if (presence.isRunning) return
    presence.animateTo(0f, tween(95))
    taskbar.dismiss(this)
}

// Track the finger in list coordinates so moving a keyed row never resets the gesture.
@Composable
private fun OpenTasks(link: Link, taskbar: Taskbar, found: List<Ticket>, who: Map<String, String>, seeking: Boolean, modifier: Modifier, onTask: (Ticket) -> Unit) {
    val p = LocalPalette.current
    val haptic = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    // Opened at the one on show.
    val state = rememberLazyListState(if (seeking) 0 else maxOf(0, found.indexOf(taskbar.current) - 2))
    var held by remember { mutableStateOf<Ticket?>(null) }
    var center by remember { mutableFloatStateOf(0f) }
    fun reorder() {
        val item = held ?: return
        val target = state.layoutInfo.visibleItemsInfo.minByOrNull { kotlin.math.abs(it.offset + it.size / 2 - center) } ?: return
        val index = taskbar.rows.indexOf(item)
        if (index < 0 || index == target.index) return
        val first = state.firstVisibleItemIndex
        val offset = state.firstVisibleItemScrollOffset
        // The list shows the tickets the other way up.
        taskbar.move(item, index - target.index)
        // Keep the viewport fixed even when the first visible item changes places.
        state.requestScrollToItem(first, offset)
    }
    val drag = if (seeking) Modifier else Modifier.pointerInput(state) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false)
            val press = awaitLongPressOrCancellation(down.id) ?: return@awaitEachGesture
            val info = state.layoutInfo.visibleItemsInfo.firstOrNull { press.position.y in it.offset.toFloat()..(it.offset + it.size).toFloat() } ?: return@awaitEachGesture
            held = taskbar.rows.getOrNull(info.index) ?: return@awaitEachGesture
            center = info.offset + info.size / 2f
            haptic.performHapticFeedback(HapticFeedbackType.LongPress)
            try {
                // Once held, consume even a fast first move before the lazy list can start scrolling.
                while (true) {
                    val change = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.id == press.id } ?: break
                    val delta = change.positionChange().y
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
            val step = if (center < edge) -edge else if (center > end - edge) edge else 0f
            if (step != 0f && state.scrollBy(step / 3) != 0f) reorder()
        }
    }
    LazyColumn(modifier.padding(horizontal = 8.dp).then(drag), state, contentPadding = PaddingValues(top = 6.dp, bottom = 8.dp)) {
        if (found.isEmpty()) item {
            Text(
                if (seeking) "No open task matches." else "No tasks are open. One you open anywhere in June stays here until you close it.",
                Modifier.padding(horizontal = 8.dp, vertical = 14.dp), style = p.type.meta.copy(color = p.muted),
            )
        }
        items(found, key = { it.key }) { item ->
            val moving = held === item
            val placement = if (!moving) Modifier.animateItem(fadeInSpec = tween(110), placementSpec = tween(125), fadeOutSpec = null) else Modifier.zIndex(1f).graphicsLayer {
                val info = state.layoutInfo.visibleItemsInfo.firstOrNull { it.key == item.key }
                translationY = if (info == null) 0f else center - info.offset - info.size / 2f
            }
            OpenRow(link, taskbar, item, who[item.key].orEmpty(), moving, placement, { scope.launch { item.leave(taskbar) } }) { onTask(item) }
        }
    }
}

@Composable
private fun OpenRow(link: Link, taskbar: Taskbar, ticket: Ticket, who: String, held: Boolean, modifier: Modifier, close: () -> Unit, open: () -> Unit) {
    val p = LocalPalette.current
    val task = link.task(ticket.key)
    val on = taskbar.current === ticket
    val away = ticket.key in taskbar.away
    val asks = task?.optString("asked").orEmpty().let { it.isNotEmpty() && it != "null" }
    val working = link.agents?.optJSONArray("workers").objects().any { it.optString("task") == ticket.key && it.optString("status") == "working" }
    val shape = p.corner(10.dp)
    Row(
        modifier.fillMaxWidth().graphicsLayer { alpha = ticket.presence.value }.pushAside { close() }.clip(shape)
            .background(p.page).then(if (on || held) Modifier.background(p.here.copy(alpha = if (held) 0.28f else 0.16f)) else Modifier)
            .border(1.dp, if (on || held) p.here else Color.Transparent, shape)
            .semantics {
                selected = on
                customActions = listOfNotNull(
                    CustomAccessibilityAction("Close") { close(); true },
                    if (taskbar.rows.firstOrNull() !== ticket) CustomAccessibilityAction("Move up") { taskbar.move(ticket, 1); true } else null,
                    if (taskbar.rows.lastOrNull() !== ticket) CustomAccessibilityAction("Move down") { taskbar.move(ticket, -1); true } else null,
                )
            }
            .clickable(onClickLabel = if (away) "Show its window" else "Open", onClick = open).heightIn(min = 54.dp).padding(horizontal = 8.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(Modifier.padding(top = 1.dp)) { StateKey(task?.optString("state").orEmpty(), working = working) }
        Column(Modifier.weight(1f)) {
            Text(task?.optString("title") ?: "Task unavailable", style = p.type.row.copy(color = p.pageInk), maxLines = 2, overflow = TextOverflow.Ellipsis)
            val line = listOf(task?.optString("project").orEmpty(), who).filter { it.isNotEmpty() }.joinToString(" · ")
            if (line.isNotEmpty()) Text(line, style = p.type.meta.copy(color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (away) Icon(WindowIcon, "In its own window", Modifier.size(20.dp), tint = p.muted)
        else if (asks) Text("asks", style = p.type.meta.copy(color = p.accent, fontWeight = FontWeight.Bold))
    }
}

/**
 * The files at the list's foot: the last three, or all of them by day, in ROOM (with their heading), or as tall as they are
 * with none. Their heading drags up and down, for more of them or more of the tasks (Jon, 2027-01-02), and the height
 * stays; "all" and "fewer" glide.
 */
@Composable
private fun RecentFiles(
    found: List<SeenFile>, total: Int, room: Dp?, seeking: Boolean, own: Set<String>, attachments: Attachments?,
    modifier: Modifier, forget: (String) -> Unit, open: (SeenFile) -> Unit,
) {
    val p = LocalPalette.current
    val now by produceState(System.currentTimeMillis(), found) { while (true) { value = System.currentTimeMillis(); delay(60_000) } }
    val today = LocalDate.now()
    val density = LocalDensity.current
    val prefs = LocalContext.current.getSharedPreferences("look", Context.MODE_PRIVATE)
    val scope = rememberCoroutineScope()
    val list = rememberLazyListState()
    var all by remember { mutableStateOf(false) }
    // As tall as they were dragged, in dp without the heading, or -1 for the three.
    var tall by remember { mutableFloatStateOf(prefs.getFloat("files", -1f)) }
    var shown by remember { mutableIntStateOf(0) }
    var row by remember { mutableIntStateOf(with(density) { 50.dp.roundToPx() }) }
    val glide = remember { Animatable(0f) }
    var gliding by remember { mutableStateOf(false) }
    var held by remember { mutableStateOf(false) }
    val three = with(density) { (minOf(3, found.size) * row).toDp() } + 6.dp
    val limit = ((room ?: 0.dp) - 41.dp).coerceAtLeast(50.dp)
    val most = if (total > 3) limit + 96.dp else three
    val whole = all || seeking || room != null && tall.dp > three
    val height = when {
        room == null -> Dp.Unspecified
        gliding -> with(density) { glide.value.toDp() }
        seeking || all -> limit
        tall >= 0f -> minOf(tall.dp, most)
        else -> minOf(three, limit)
    }
    fun keep(to: Float) { tall = to; prefs.edit().apply { if (to < 0f) remove("files") else putFloat("files", to) }.apply() }
    fun flip() {
        val open = !whole
        scope.launch {
            glide.snapTo(shown.toFloat())
            gliding = true
            all = open
            keep(-1f)
            if (!open) launch { list.animateScrollToItem(0) }
            val days = found.map { seenDay(it.at, today) }.distinct().size
            val to = if (open) minOf(limit, with(density) { (found.size * row).toDp() } + (days * 26 + 6).dp) else minOf(three, limit)
            try { glide.animateTo(with(density) { to.toPx() }, tween(220)) } finally { gliding = false }
        }
    }
    val drag = rememberDraggableState { by ->
        // No taller than they are.
        if (by < 0 && !list.canScrollForward && !list.canScrollBackward && shown > 0 && whole) return@rememberDraggableState
        tall = with(density) { (tall.dp.toPx() - by).toDp() }.value.coerceIn(0f, most.value)
    }
    Column(modifier) {
        Box(Modifier.padding(horizontal = 8.dp).fillMaxWidth().height(1.dp).background(p.rule))
        val pull = if (room == null || seeking) Modifier else Modifier.draggable(
            drag, Orientation.Vertical,
            onDragStarted = { held = true; tall = with(density) { shown.toDp() }.value; all = false },
            onDragStopped = { held = false; keep(tall) },
        )
        Box(pull) {
            if (room != null && !seeking) Box(Modifier.align(Alignment.TopCenter).padding(top = 5.dp).size(width = 30.dp, height = 4.dp).background(p.muted.copy(alpha = 0.35f), RoundedCornerShape(2.dp)))
            Row(Modifier.fillMaxWidth().padding(start = BoardMargin, end = 4.dp).heightIn(min = 40.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(if (p.console) "recent files" else "RECENT FILES", Modifier.weight(1f), style = p.type.section.copy(color = p.muted))
                if (!seeking && total > 3) Text(
                    if (whole) "fewer" else "all $total",
                    Modifier.clickable(role = Role.Button, onClickLabel = if (whole) "Show the last three files" else "Show all recent files") { flip() }.padding(horizontal = 12.dp, vertical = 11.dp),
                    style = p.type.meta.copy(color = p.link, fontWeight = FontWeight.Bold),
                )
            }
        }
        LazyColumn(Modifier.padding(horizontal = 8.dp).heightIn(max = height).onSizeChanged { shown = it.height }, list, contentPadding = PaddingValues(bottom = 6.dp)) {
            val rows = if (whole || gliding || tall >= 0f) found else found.take(3)
            itemsIndexed(rows, key = { _, f -> f.key }) { i, file ->
                val day = seenDay(file.at, today)
                Column(Modifier.animateItem(fadeInSpec = tween(110), placementSpec = if (gliding || held) null else tween(125), fadeOutSpec = null)) {
                    AnimatedVisibility(whole && day.isNotEmpty() && (i == 0 || seenDay(rows[i - 1].at, today) != day))
                    {
                        Text(day, Modifier.padding(start = 8.dp, top = 6.dp, bottom = 2.dp), style = p.type.meta.copy(color = p.muted))
                    }
                    Box(Modifier.onSizeChanged { row = it.height }) { FileRow(file, now, file.window in own, attachments, { forget(file.key) }) { open(file) } }
                }
            }
        }
    }
}

@Composable
private fun FileRow(file: SeenFile, now: Long, away: Boolean, attachments: Attachments?, forget: () -> Unit, open: () -> Unit) {
    val p = LocalPalette.current
    val thumb by produceState<ImageBitmap?>(null, file.key, attachments) { if (file.kind == "picture") value = attachments?.bytes(file.item.path)?.let { sampled(it, 96) } }
    Row(
        Modifier.fillMaxWidth().pushAside { forget() }.clip(p.corner(10.dp)).background(p.page)
            .semantics { customActions = listOf(CustomAccessibilityAction("Take it off recent files") { forget(); true }) }
            .clickable(onClickLabel = if (away) "Show its window" else "Open", onClick = open).heightIn(min = 50.dp).padding(horizontal = 8.dp, vertical = 5.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        val shape = p.corner(4.dp)
        Box(Modifier.size(28.dp).clip(shape).background(Color(0xFF1B1E2B)).border(1.dp, p.rule, shape), contentAlignment = Alignment.Center) {
            thumb?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) } ?: Text(
                when (file.kind) { "picture" -> "▣"; "pdf" -> "P"; "video" -> "▶"; "audio" -> "♪"; "text", "html" -> "≡"; else -> "▤" },
                color = Color(0xFFE4E8F2), fontSize = 12.sp, fontWeight = FontWeight.Bold,
            )
        }
        Column(Modifier.weight(1f)) {
            Text(file.name, style = p.type.row.copy(color = p.pageInk), maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
            val age = ago(file.at, now).let { if (it.isEmpty() || it == "now") it else "$it ago" }
            Text(listOf(age, file.from).filter { it.isNotEmpty() }.joinToString(" · "), style = p.type.meta.copy(color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (away) Icon(WindowIcon, "In its own window", Modifier.size(20.dp), tint = p.muted)
    }
}

/**
 * A row pushed to the left goes: DONE once it is let go past a third of the way. To the right the pages have the drag.
 * The terminal page stands at the other end, where the pages have the left, so its rows go to the RIGHT. STAYS for one
 * that asks first: it comes back at once.
 */
@Composable
internal fun Modifier.pushAside(right: Boolean = false, stays: Boolean = false, done: () -> Unit): Modifier {
    val way = if (right) 1f else -1f
    val rests by rememberUpdatedState(stays)
    val scope = rememberCoroutineScope()
    val at = remember { androidx.compose.animation.core.Animatable(0f) }
    val latest by rememberUpdatedState(done)
    val haptic = LocalHapticFeedback.current
    return pointerInput(Unit) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false)
            var x = 0f
            val start = awaitHorizontalTouchSlopOrCancellation(down.id) { change, over -> if (over * way > 0) { change.consume(); x = over } } ?: return@awaitEachGesture
            val far = size.width / 3f
            var past = false
            fun follow() {
                scope.launch { at.snapTo(way * (x * way).coerceAtLeast(0f)) }
                if (past != x * way > far) { past = !past; if (past) haptic.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate) }
            }
            follow()
            val ended = horizontalDrag(start.id) { x += it.positionChange().x; it.consume(); follow() }
            if (ended && past) latest()
            if (ended && past && !rests) {
                scope.launch { at.animateTo(way * size.width, tween(110)); delay(400); at.snapTo(0f) }
            } else scope.launch { at.animateTo(0f, tween(140)) }
        }
    }.graphicsLayer { translationX = at.value; alpha = 1f - kotlin.math.abs(at.value) / size.width.coerceAtLeast(1f) }
}

internal val NewIcon by lazy { strokeIcon("New", "M12 5v14M5 12h14") }
