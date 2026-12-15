package net.suderman.june

import androidx.activity.compose.BackHandler
import kotlinx.coroutines.launch
import org.json.JSONArray
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitLongPressOrCancellation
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

// Only the foreground sheet participates in navigation. The other tickets are local to this conversation.
internal class Ticket(key: String, var source: String, var from: String) {
    var key by mutableStateOf(key)
    val tabs = SheetTabs()
    val presence = Animatable(1f)
    var view = ""
    var docs = ""
    var top by mutableFloatStateOf(0f)
        private set
    private var previousFold = 0f

    // Store a fraction so rotation and changes to the shelf preserve the chosen height.
    fun resize(position: Float) {
        val wasCompact = top >= 0.4f
        top = position.coerceIn(0f, 1f)
        val compact = top >= 0.4f
        if (wasCompact == compact) return
        val fold = tabs.fold
        fold.startCompact = compact && fold.range == 0f
        if (compact) previousFold = fold.progress
        fold.px.floatValue = if (compact) fold.range else previousFold * fold.range
    }
}

internal class TaskShelf(private val nav: Nav, saved: String = "", private val save: (String) -> Unit = {}) {
    private val sources = listOf("floorTask", "deskTask", "terminalTask")
    val tickets = mutableStateListOf<Ticket>()
    // Restore the strip without navigating, marking anything read, or needing the boards online.
    init {
        val rows = runCatching { JSONArray(saved) }.getOrNull()
        val seen = mutableSetOf<String>()
        for (i in 0 until (rows?.length() ?: 0)) {
            val row = rows?.optJSONArray(i) ?: continue
            val key = row.opt(0) as? String ?: continue
            val part = row.opt(1) as? String ?: continue
            if (key.isNotBlank() && part in sources && seen.add(key)) tickets.add(Ticket(key, part, "reopen"))
        }
    }

    private fun persist() {
        val rows = JSONArray()
        tickets.forEach { rows.put(JSONArray().put(it.key).put(it.source)) }
        save(rows.toString())
    }

    fun include(key: String, part: String, from: String): Ticket {
        val ticket = tickets.find { it.key == key }
        if (ticket != null && ticket.source == part) return ticket
        val result = ticket ?: Ticket(key, part, from).also { tickets.add(it) }
        result.source = part
        persist()
        return result
    }

    val orders = mutableStateMapOf<String, List<String>>()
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
        if (current?.top == 0f) minimize()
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

    fun open(key: String, part: String, from: String = "") {
        if (key.isEmpty()) return
        overview = false
        returning = null
        if (key == active && current != null) return
        detach()
        val ticket = include(key, part, from)
        nav.parts[part] = key
        if (ticket.view.isNotEmpty()) nav.parts[part + "View"] = ticket.view
        if (ticket.docs.isNotEmpty()) nav.parts[part + "Docs"] = ticket.docs
    }

    fun peek(key: String, source: String) {
        open(key, source, "reopen")
        current?.resize(0.5f)
    }

    fun moved(old: String, new: String) {
        if (old.isEmpty() || new.isEmpty() || old == new) return
        val ticket = tickets.firstOrNull { it.key == old } ?: return
        source?.takeIf { active == old }?.let { nav.parts[it] = new }
        tickets.removeAll { it.key == new }
        ticket.key = new
        persist()
    }

    fun dismiss(ticket: Ticket) {
        returned(ticket)
        if (ticket === current) detach()
        if (tickets.remove(ticket)) persist()
        if (tickets.isEmpty()) overview = false
    }

    fun move(ticket: Ticket, delta: Int) {
        val index = tickets.indexOf(ticket)
        if (index >= 0 && index + delta in tickets.indices) {
            tickets.add(index + delta, tickets.removeAt(index))
            persist()
        }
    }

    fun cycle(delta: Int): Boolean {
        if (tickets.size < 2) return false
        val next = tickets[(tickets.indexOf(current) + delta + tickets.size) % tickets.size]
        open(next.key, next.source)
        return true
    }
}

internal val LocalTaskShelf = staticCompositionLocalOf<TaskShelf> { error("Task shelf missing") }
internal val ShelfHeight = 56.dp

// Observe the original touch, including a long press for a preview. Leave gestures to the board.
internal fun Modifier.sheetOrigin(shelf: TaskShelf) = pointerInput(shelf) {
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        shelf.lastPress = down.position
        shelf.pressedAt = down.uptimeMillis
    }
}

@Composable
internal fun ShelfButton(label: String, glyph: String, action: () -> Unit) {
    Box(Modifier.size(48.dp).semantics { contentDescription = label }.clickable(onClick = action), contentAlignment = Alignment.Center) {
        Text(glyph, style = LocalPalette.current.type.button.copy(color = LocalPalette.current.pageInk))
    }
}

@Composable
private fun ShelfItem(link: Link, shelf: TaskShelf, ticket: Ticket, vertical: Boolean, modifier: Modifier, dismiss: () -> Unit) {
    val p = LocalPalette.current
    val task = link.task(ticket.key)
    val state = task?.optString("state").orEmpty()
    val attention = state == "EVAL" || task?.optString("asked").orEmpty() !in listOf("", "false", "null")
    val active = shelf.current === ticket
    val edge by animateColorAsState(if (active || attention) p.accent else p.rule, tween(100), label = "Task outline")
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
                if (shelf.tickets.firstOrNull() !== ticket) add(CustomAccessibilityAction("Move earlier") { shelf.move(ticket, -1); true })
                if (shelf.tickets.lastOrNull() !== ticket) add(CustomAccessibilityAction("Move later") { shelf.move(ticket, 1); true })
            }
        }.clickable {
            if (active && !vertical) shelf.minimize() else shelf.open(ticket.key, ticket.source)
        }.padding(start = 8.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            StateKey(state)
            Text(task?.optString("title") ?: "Task unavailable", style = p.type.meta.copy(color = p.surfaceInk), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        ShelfButton("Dismiss", "×", dismiss)
    }
}

// Track the finger in list coordinates so moving a keyed row never resets the gesture.
@Composable
private fun ShelfList(link: Link, shelf: TaskShelf, state: LazyListState, vertical: Boolean, modifier: Modifier, dismiss: (Ticket) -> Unit) {
    val haptic = LocalHapticFeedback.current
    var held by remember(vertical) { mutableStateOf<Ticket?>(null) }
    var center by remember { mutableFloatStateOf(0f) }
    fun Offset.axis() = if (vertical) y else x
    fun reorder() {
        val item = held ?: return
        val target = state.layoutInfo.visibleItemsInfo.minByOrNull { kotlin.math.abs(it.offset + it.size / 2 - center) } ?: return
        val index = shelf.tickets.indexOf(item)
        if (index < 0 || index == target.index) return
        val first = state.firstVisibleItemIndex
        val offset = state.firstVisibleItemScrollOffset
        shelf.move(item, target.index - index)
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
            held = shelf.tickets.getOrNull(info.index) ?: return@awaitEachGesture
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
        items(shelf.tickets, key = { it.key }) { item ->
            val moving = held === item
            val placement = if (!moving) Modifier.animateItem(fadeInSpec = tween(110), placementSpec = tween(125), fadeOutSpec = null) else Modifier.zIndex(1f).graphicsLayer {
                val info = state.layoutInfo.visibleItemsInfo.firstOrNull { it.key == item.key }
                val delta = if (info == null) 0f else center - info.offset - info.size / 2f
                if (vertical) translationY = delta else translationX = delta
                alpha = 0.86f
            }
            ShelfItem(link, shelf, item, vertical, placement) { dismiss(item) }
        }
    }
    if (vertical) LazyColumn(drag.heightIn(max = 440.dp), state, verticalArrangement = Arrangement.spacedBy(4.dp), content = rows)
    else LazyRow(drag, state, horizontalArrangement = Arrangement.spacedBy(6.dp), content = rows)
}

@Composable
internal fun TaskLayer(link: Link, decisions: Decisions, colours: Colours, shelf: TaskShelf, shelfSpace: Dp, terminal: (String) -> Unit) {
    val p = LocalPalette.current
    val saved = rememberSaveableStateHolder()
    val strip = rememberLazyListState()
    val overview = rememberLazyListState()
    val active = shelf.active
    val ticket = shelf.current
    // History can restore a task directly, without a tap on its row.
    LaunchedEffect(active, shelf.source) {
        val source = shelf.source ?: return@LaunchedEffect
        if (active != null && ticket == null) shelf.include(active, source, "reopen")
    }
    LaunchedEffect(link.taskMoved) { shelf.moved(link.taskMoved.first, link.taskMoved.second) }
    val scope = rememberCoroutineScope()
    fun dismiss(item: Ticket) {
        if (item.presence.isRunning) return
        scope.launch {
            item.presence.animateTo(0f, tween(95))
            saved.removeState(PageSlots.of(item.key))
            shelf.dismiss(item)
        }
    }
    val displayed = ticket ?: shelf.returning?.takeIf { active == null }
    Box(Modifier.fillMaxSize()) {
        if (displayed != null) key(PageSlots.of(displayed.key)) {
            val ticket = displayed
            val returning = ticket === shelf.returning
            val source = shelf.source ?: ticket.source
            val order = shelf.orders[source].orEmpty()
            fun neighbor(delta: Int) = flipTarget(order, ticket.key, delta) { link.task(it) != null }
            val flip: (Int) -> Boolean = { delta ->
                val next = neighbor(delta)
                if (next != null) {
                    shelf.open(next, source, "reopen")
                    if (source == "terminalTask") terminal(next)
                    if (link.doneFlash?.optString("key") == ticket.key) dismiss(ticket)
                }
                next != null
            }
            BackHandler(enabled = !returning) {
                shelf.back()
            }
            val ime = WindowInsets.ime.getBottom(LocalDensity.current) > 0
            BoxWithConstraints(Modifier.fillMaxSize().padding(top = shelfSpace).clipToBounds()) {
                val room = constraints.maxHeight.coerceAtLeast(1).toFloat()
                val density = LocalDensity.current
                val lowest = (room - with(density) { 240.dp.toPx() }).coerceAtLeast(0f)
                val target = if (ime) 0f else (ticket.top * room).coerceAtMost(lowest)
                var dragging by remember { mutableStateOf(false) }
                var position by remember { mutableFloatStateOf(0f) }
                val resting by animateFloatAsState(if (dragging) position.coerceAtMost(lowest) else target,
                    tween(if (dragging) 0 else 125), label = "Sheet height")
                val pull = remember(ticket, room, ime) {
                    SheetPull({ delta ->
                        if (!dragging) position = resting
                        dragging = true
                        position = (position + delta).coerceIn(0f, room)
                    }, {
                        if (dragging) {
                            if (position > room * 0.9f) shelf.minimize()
                            else if (!ime) ticket.resize(position.coerceAtMost(lowest) / room)
                        }
                        dragging = false
                    }, { dismiss(ticket) })
                }
                val offset = with(density) { (if (dragging) position.coerceAtMost(lowest) else resting).toDp() }
                val origin = remember(ticket) {
                    shelf.lastPress?.takeIf { android.os.SystemClock.uptimeMillis() - shelf.pressedAt < 850 }
                }
                val progress = remember { Animatable(0f) }
                var destination by remember { mutableStateOf(Offset.Zero) }
                LaunchedEffect(returning) {
                    if (!returning) {
                        progress.animateTo(1f, tween(130))
                    } else {
                        val index = shelf.tickets.indexOf(ticket)
                        if (index >= 0 && strip.layoutInfo.visibleItemsInfo.none { it.key == ticket.key }) strip.scrollToItem(index)
                        val chip = strip.layoutInfo.visibleItemsInfo.firstOrNull { it.key == ticket.key }
                        destination = Offset(with(density) { 8.dp.toPx() } + (chip?.let { it.offset + it.size / 2f } ?: 0f),
                            with(density) { -shelfSpace.toPx() / 2 - offset.toPx() })
                        progress.animateTo(0f, tween(155))
                        shelf.returned(ticket)
                    }
                }
                Column(Modifier.fillMaxSize().padding(top = offset).graphicsLayer {
                    val enter = progress.value
                    translationX = 0f
                    translationY = 0f
                    alpha = enter
                    transformOrigin = if (origin == null) TransformOrigin(0.5f, 0f) else TransformOrigin(
                        (origin.x / size.width.coerceAtLeast(1f)).coerceIn(0f, 1f),
                        ((origin.y - shelfSpace.toPx() - offset.toPx()) / size.height.coerceAtLeast(1f)).coerceIn(0f, 1f),
                    )
                    scaleX = 0.78f + enter * 0.22f
                    scaleY = scaleX
                    if (returning) {
                        transformOrigin = TransformOrigin.Center
                        scaleX = 0.12f + 0.88f * enter
                        scaleY = scaleX
                        translationX = (destination.x - size.width / 2) * (1 - enter)
                        translationY = (destination.y - size.height / 2) * (1 - enter)
                    } else if (dragging) translationY = (position - lowest).coerceAtLeast(0f) * 0.35f
                    alpha *= ticket.presence.value
                    scaleX *= 0.88f + 0.12f * ticket.presence.value
                    scaleY = scaleX
                }.background(p.page).border(1.dp, p.rule).pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } }) {
                    CompositionLocalProvider(LocalSheetPull provides pull) {
                        saved.SaveableStateProvider(PageSlots.of(ticket.key)) {
                            TaskPage(link, decisions, colours, ticket.key, Modifier.fillMaxSize(), ticket.from, flip, source + "View",
                                home = if (source == "deskTask") "task" else "dialog", hasNext = neighbor(1) != null, tabs = ticket.tabs)
                        }
                    }
                }
            }
        }
        if (shelf.tickets.isNotEmpty()) {
            BackHandler(enabled = shelf.overview) { shelf.overview = false }
            Row(Modifier.align(Alignment.TopCenter).fillMaxWidth().background(p.page).padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.Top) {
                AnimatedContent(
                    shelf.overview, Modifier.weight(1f),
                    transitionSpec = {
                        (fadeIn(tween(100, delayMillis = 35)) togetherWith fadeOut(tween(75)))
                            .using(SizeTransform { _, _ -> tween(145) })
                    },
                    label = "Task overview",
                ) { expanded ->
                    ShelfList(link, shelf, if (expanded) overview else strip, expanded, Modifier.fillMaxWidth(), ::dismiss)
                }
                ShelfButton(if (shelf.overview) "Collapse tasks" else "All open tasks", "≡ ${shelf.tickets.size}") { shelf.overview = !shelf.overview }
            }
        }
        DoneFlash(link, active.orEmpty())
    }
}
