package net.suderman.june

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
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
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

// Only the foreground sheet participates in navigation. The other tickets are local to this conversation.
internal class Ticket(key: String, var source: String, var from: String) {
    var key by mutableStateOf(key)
    val tabs = SheetTabs()
    var view = ""
    var docs = ""
    var half by mutableStateOf(false)
    private var previousFold = 0f

    // A half-height sheet needs room for the text. Returning to full height restores the reader's header.
    fun resize(toHalf: Boolean) {
        if (half == toHalf) return
        val fold = tabs.fold
        fold.startCompact = toHalf && fold.range == 0f
        if (toHalf) previousFold = fold.progress
        fold.px.floatValue = if (toHalf) fold.range else previousFold * fold.range
        half = toHalf
    }
}

internal class TaskShelf(private val nav: Nav) {
    private val sources = listOf("floorTask", "deskTask", "terminalTask")
    val tickets = mutableStateListOf<Ticket>()
    val orders = mutableStateMapOf<String, List<String>>()
    var overview by mutableStateOf(false)
    val source get() = sources.firstOrNull { !nav.parts[it].isNullOrEmpty() }
    val active get() = source?.let { nav.parts[it] }
    val gathered get() = tickets.filter { it.key != active }
    val current get() = tickets.firstOrNull { it.key == active }

    fun leavePage() {
        overview = false
        if (current?.half == false) minimize()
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
        current?.resize(true)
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
internal val ShelfHeight = 48.dp

@Composable
private fun ShelfButton(label: String, glyph: String, action: () -> Unit) {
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
        Row(Modifier.weight(1f).height(ShelfHeight).combinedClickable(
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
internal fun TaskLayer(link: Link, decisions: Decisions, colours: Colours, shelf: TaskShelf, terminal: (String) -> Unit) {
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
            val limit = with(LocalDensity.current) { 52.dp.toPx() }
            var dy by remember { mutableFloatStateOf(0f) }
            val pull = SheetPull({ dy += it }, { speed ->
                if (dy > limit || speed > 1550f) {
                    if (ticket.half || speed > 2400f) shelf.minimize() else ticket.resize(true)
                } else if (dy < -limit || speed < -1550f) ticket.resize(false)
                dy = 0f
            }, { dismiss(ticket) })
            BoxWithConstraints(Modifier.fillMaxSize().padding(bottom = if (others.isEmpty()) 0.dp else ShelfHeight).clipToBounds()) {
                val offset = ((if (ticket.half && !ime) maxHeight / 2 else 0.dp) + with(LocalDensity.current) { dy.toDp() })
                    .coerceIn(0.dp, maxOf(0.dp, maxHeight - 48.dp))
                Column(Modifier.fillMaxSize().padding(top = offset).background(p.page).border(1.dp, p.rule).pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } }) {
                    var dx by remember { mutableFloatStateOf(0f) }
                    Row(Modifier.fillMaxWidth().draggable(rememberDraggableState { pull.drag(it) }, Orientation.Vertical,
                        onDragStopped = { pull.release(it) }).draggable(rememberDraggableState { dx += it }, Orientation.Horizontal,
                        onDragStopped = { if (kotlin.math.abs(dx) > limit) shelf.cycle(if (dx < 0) 1 else -1); dx = 0f }),
                        verticalAlignment = Alignment.CenterVertically) {
                        Spacer(Modifier.weight(1f))
                        Grabber({ ticket.resize(!ticket.half) }, label = "Toggle half height")
                        Row(Modifier.weight(1f), horizontalArrangement = Arrangement.End) {
                            ShelfButton("Minimize", "−") { shelf.minimize() }
                            ShelfButton("Dismiss", "×") { dismiss(ticket) }
                        }
                    }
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
            Row(Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(p.page), verticalAlignment = Alignment.Bottom) {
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
