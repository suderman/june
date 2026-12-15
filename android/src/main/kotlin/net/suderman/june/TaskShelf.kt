package net.suderman.june

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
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
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

// Only the foreground sheet participates in navigation. The other tickets are local to this conversation.
internal class Ticket(key: String, var source: String, var from: String) {
    var key by mutableStateOf(key)
    val tabs = SheetTabs()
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

internal class TaskShelf(private val nav: Nav) {
    private val sources = listOf("floorTask", "deskTask", "terminalTask")
    val tickets = mutableStateListOf<Ticket>()
    val orders = mutableStateMapOf<String, List<String>>()
    var overview by mutableStateOf(false)
    var lastPress: Offset? = null
    var pressedAt = 0L
    val source get() = sources.firstOrNull { !nav.parts[it].isNullOrEmpty() }
    val active get() = source?.let { nav.parts[it] }
    val gathered get() = tickets.filter { it.key != active }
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
        if (key == active && current != null) return
        minimize()
        val ticket = tickets.find { it.key == key } ?: Ticket(key, part, from).also { tickets.add(it) }
        ticket.source = part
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
    }

    fun dismiss(ticket: Ticket) {
        if (ticket === current) minimize()
        tickets.remove(ticket)
        if (tickets.isEmpty()) overview = false
    }

    fun move(ticket: Ticket, delta: Int) {
        val index = tickets.indexOf(ticket)
        if (index >= 0 && index + delta in tickets.indices) tickets.add(index + delta, tickets.removeAt(index))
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
private fun ShelfItem(link: Link, shelf: TaskShelf, ticket: Ticket, dismiss: () -> Unit) {
    val p = LocalPalette.current
    val task = link.task(ticket.key)
    val state = task?.optString("state").orEmpty()
    val attention = state == "EVAL" || task?.optString("asked").orEmpty() !in listOf("", "false", "null")
    Row(
        (if (shelf.overview) Modifier.fillMaxWidth() else Modifier.width(200.dp))
            .background(p.surface, p.corner(10.dp)).border(1.dp, if (attention) p.accent else p.rule, p.corner(10.dp)),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(Modifier.weight(1f).height(48.dp).combinedClickable(
            onClick = { shelf.open(ticket.key, ticket.source) },
            onLongClickLabel = "Preview at half height",
            onLongClick = { shelf.peek(ticket.key, ticket.source) },
        ).padding(start = 8.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            StateKey(state)
            Text(task?.optString("title") ?: "Task unavailable", style = p.type.meta.copy(color = p.surfaceInk), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (shelf.overview) {
            ShelfButton("Move earlier", "↑") { shelf.move(ticket, -1) }
            ShelfButton("Move later", "↓") { shelf.move(ticket, 1) }
        }
        ShelfButton("Dismiss", "×", dismiss)
    }
}

@Composable
internal fun TaskLayer(link: Link, decisions: Decisions, colours: Colours, shelf: TaskShelf, shelfSpace: Dp, terminal: (String) -> Unit) {
    val p = LocalPalette.current
    val saved = rememberSaveableStateHolder()
    val ticket = shelf.current
    val active = shelf.active
    // History can restore a task directly, without a tap on its row.
    LaunchedEffect(active, shelf.source) {
        val source = shelf.source ?: return@LaunchedEffect
        if (active != null && ticket == null) shelf.tickets.add(Ticket(active, source, "reopen"))
    }
    LaunchedEffect(link.taskMoved) { shelf.moved(link.taskMoved.first, link.taskMoved.second) }
    fun dismiss(item: Ticket) {
        saved.removeState(PageSlots.of(item.key))
        shelf.dismiss(item)
    }
    val others = shelf.gathered
    Box(Modifier.fillMaxSize()) {
        if (ticket != null) key(PageSlots.of(ticket.key)) {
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
            BackHandler {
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
                var shown by remember { mutableStateOf(false) }
                LaunchedEffect(Unit) { shown = true }
                val enter by animateFloatAsState(if (shown) 1f else 0f, tween(130), label = "Open sheet")
                Column(Modifier.fillMaxSize().padding(top = offset).graphicsLayer {
                    alpha = enter
                    transformOrigin = if (origin == null) TransformOrigin(0.5f, 0f) else TransformOrigin(
                        (origin.x / size.width.coerceAtLeast(1f)).coerceIn(0f, 1f),
                        ((origin.y - shelfSpace.toPx() - offset.toPx()) / size.height.coerceAtLeast(1f)).coerceIn(0f, 1f),
                    )
                    scaleX = 0.78f + enter * 0.22f
                    scaleY = scaleX
                    if (dragging) translationY = (position - lowest).coerceAtLeast(0f) * 0.35f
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
        if (others.isNotEmpty() || shelf.overview) {
            BackHandler(enabled = shelf.overview) { shelf.overview = false }
            Row(Modifier.align(Alignment.TopCenter).fillMaxWidth().background(p.page).padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.Top) {
                if (shelf.overview) LazyColumn(Modifier.weight(1f).heightIn(max = 440.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    items(shelf.tickets, key = { it.key }) { item -> ShelfItem(link, shelf, item) { dismiss(item) } }
                } else LazyRow(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    items(others, key = { it.key }) { item -> ShelfItem(link, shelf, item) { dismiss(item) } }
                }
                ShelfButton("All open tasks", if (shelf.overview) "⌄" else "≡ ${shelf.tickets.size}") { shelf.overview = !shelf.overview }
            }
        }
        DoneFlash(link, active.orEmpty())
    }
}
