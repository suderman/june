package net.suderman.june

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.roundToInt
import kotlinx.coroutines.launch

/** How far a sheet is pulled down before letting go puts it away, and how fast a fling down does. */
private val DismissDistance = 120.dp
private const val DismissVelocity = 1800f

/**
 * The task a sheet flips to from CURRENT, DELTA cards on (-1 previous, 1 next), in the order its board lists them
 * (ORDER, the task keys of its rows in open sections, "" for a row without one): null at either end. Each task is one
 * card at its first listing, as desktop/keys.mjs flipTask has it, and one HAS cannot open is passed over.
 */
internal fun flipTarget(order: List<String>, current: String, delta: Int, has: (String) -> Boolean): String? {
    val cards = LinkedHashSet<String>()
    for (k in order) if (k.isNotEmpty() && (k == current || has(k))) cards.add(k)
    val list = cards.toList()
    val at = list.indexOf(current)
    if (current.isEmpty() || at < 0) return null
    return list.getOrNull(at + if (delta < 0) -1 else 1)
}

/** How far a card is dragged sideways before letting go flips it, and how fast a fling does. */
private val FlipDistance = 64.dp
private const val FlipVelocity = 1500f

/**
 * A task's page in its sheet as one card of a stack: a sideways drag moves it with the finger, and far or fast enough
 * flips to the neighbouring task (ONFLIP, true when there was one), which comes in from the side it was pulled from;
 * otherwise the card springs back. It takes the drag before the board's pager does, so the sections stay put while a
 * task is open. CONTENT draws the page for KEY.
 */
@Composable
internal fun FlipCards(key: String, onFlip: (Int) -> Boolean, content: @Composable (String) -> Unit) {
    val limit = with(LocalDensity.current) { FlipDistance.toPx() }
    var width by remember { mutableFloatStateOf(1f) }
    var dragged by remember { mutableFloatStateOf(0f) }
    val shift = remember { Animatable(0f) }
    val fade = remember { Animatable(1f) }
    Box(
        Modifier.fillMaxSize()
            .onSizeChanged { width = it.width.toFloat().coerceAtLeast(1f) }
            .draggable(
                rememberDraggableState { delta -> dragged += delta * 0.6f },
                Orientation.Horizontal,
                onDragStopped = { velocity ->
                    val at = dragged + shift.value
                    dragged = 0f
                    shift.snapTo(at)
                    val d = when {
                        at < -limit || velocity < -FlipVelocity -> 1
                        at > limit || velocity > FlipVelocity -> -1
                        else -> 0
                    }
                    if (d != 0 && onFlip(d)) {
                        shift.snapTo(d * minOf(width * 0.4f, 600f))
                        fade.snapTo(0.35f)
                        launch { fade.animateTo(1f, tween(110)) }
                        shift.animateTo(0f, tween(150, easing = FastOutSlowInEasing))
                    } else shift.animateTo(0f, spring(dampingRatio = 0.55f, stiffness = 700f))
                },
            )
            .graphicsLayer {
                val x = dragged + shift.value
                translationX = x
                rotationZ = x / width * 5f
                alpha = fade.value
            },
    ) { content(key) }
}

/**
 * What a sheet's content says about where it is: ATTOP, whether a pull down from here would be past its very top (a
 * task's docket: the view showing at its top, the ticket open). Content that sets nothing is at its top when its own
 * scrolling leaves a pull down unused.
 */
internal class SheetGate {
    var atTop: () -> Boolean = { true }
}

internal val LocalSheetGate = androidx.compose.runtime.staticCompositionLocalOf<SheetGate?> { null }

/**
 * A bare sheet's pull, for a page that draws the sheet's top itself (a task's ticket): DRAG moves the sheet with the
 * finger, RELEASE lets go at a velocity (far or fast enough puts it away, else it springs back), DISMISS puts it away.
 */
internal class SheetPull(val drag: (Float) -> Unit, val release: (Float) -> Unit, val dismiss: () -> Unit)

internal val LocalSheetPull = androidx.compose.runtime.staticCompositionLocalOf<SheetPull?> { null }

/** The sheet's grabber: a short bar over a down chevron, the way it goes. A tap puts the sheet away. */
@Composable
internal fun Grabber(onDismiss: () -> Unit, modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    Box(
        modifier.size(width = 72.dp, height = 44.dp).semantics { role = Role.Button; contentDescription = "Close" }
            .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClick = onDismiss),
        contentAlignment = Alignment.Center,
    ) {
        // The bar alone (Jon, 2026-12-14: no chevron under it).
        Box(Modifier.size(width = 36.dp, height = 4.dp).background(p.muted.copy(alpha = 0.6f), RoundedCornerShape(2.dp)))
    }
}

/**
 * The sheets open on one board page: while there is one, the page's bottom bar gives its room to the sheet, or shows the
 * sheet's own BAR in its place, so the bar area stays put while the pages swipe by (Jon, 2026-12-14).
 */
internal class SheetCover {
    val open = androidx.compose.runtime.mutableStateListOf<Any>()
    /** Each sheet's bar, by its token, for the shared capsule (Conversation.kt); a task's has one (Docket.kt). */
    val bars = androidx.compose.runtime.mutableStateMapOf<Any, @Composable (Modifier) -> Unit>()
    /** The newest open sheet's bar, or null: no sheet, or one without. */
    val bar: (@Composable (Modifier) -> Unit)? get() = open.lastOrNull()?.let { bars[it] }
    /** Whether its page is the one in view: a sheet left open on a page swiped away does not take Back. */
    var showing by mutableStateOf(true)
}

internal val LocalSheetCover = androidx.compose.runtime.staticCompositionLocalOf<SheetCover?> { null }

/** The sheet a page is in, for handing its bar over: its board page's cover and its token there. */
internal class SheetSlot(val cover: SheetCover, val token: Any)

internal val LocalSheetSlot = androidx.compose.runtime.staticCompositionLocalOf<SheetSlot?> { null }

/**
 * A page of detail (a task, a clanker's card, a host) risen over its board as a layer, as on the desktop's Sheet.qml,
 * over the board's sub-navbar too. It goes away by its grabber, Back, a tap on the board showing above it, or a
 * pull down: on its handle, or anywhere on it when the gesture starts with its content already at the very top. A
 * gesture that scrolls the content back to its top stops there. CONTENT is the page, scrolling itself; it stays drawn
 * while the sheet slides away, so callers keep what it shows until then.
 *
 * A BARE sheet (a task's) has no handle row and no side margins: its page is the card, edge to edge, and draws the
 * grabber itself, pulling the sheet through LocalSheetPull from its top part only, so the rest of it only scrolls.
 */
@Composable
internal fun DetailSheet(open: Boolean, onDismiss: () -> Unit, bare: Boolean = false, content: @Composable () -> Unit) {
    val p = LocalPalette.current
    val cover = LocalSheetCover.current
    // Back steps back through the screen's places (Nav.kt) when there is somewhere to go, which puts this sheet away
    // when it was opened from the place before, and goes where the user came from when it was opened with a page. What
    // was changed on the sheet stays changed (Nav.leave).
    val nav = LocalNav.current
    androidx.activity.compose.BackHandler(enabled = open && cover?.showing != false) { if (nav == null || !nav.leave()) onDismiss() }
    val scrim by animateFloatAsState(if (open) 0.28f else 0f, label = "scrim")
    val token = remember { Any() }
    androidx.compose.runtime.DisposableEffect(cover, open) {
        if (open && cover != null && token !in cover.open) cover.open.add(token)
        if (!open) cover?.open?.remove(token)
        onDispose { cover?.open?.remove(token) }
    }
    val gate = remember { SheetGate() }
    val slot = remember(cover, token) { cover?.let { SheetSlot(it, token) } }
    Box(Modifier.fillMaxSize().clipToBounds()) {
        if (scrim > 0.01f) Box(
            Modifier.fillMaxSize().background(p.pageInk.copy(alpha = scrim))
                .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, enabled = open) { onDismiss() },
        )
        AnimatedVisibility(
            open,
            enter = slideInVertically(initialOffsetY = { it }) + fadeIn(),
            exit = slideOutVertically(targetOffsetY = { it }) + fadeOut(),
        ) {
            val scope = rememberCoroutineScope()
            val limit = with(LocalDensity.current) { DismissDistance.toPx() }
            var pulled by remember { mutableFloatStateOf(0f) }
            // Decided once a gesture, at its first scroll: whether it may pull the sheet. Null until then.
            var armed by remember { mutableStateOf<Boolean?>(null) }
            var topAtDown by remember { mutableStateOf(true) }
            // Let go: far or fast enough puts the sheet away, else it springs back.
            val release: (Float) -> Unit = { velocity ->
                if (pulled > limit || (pulled > 0f && velocity > DismissVelocity)) onDismiss()
                else scope.launch { animate(pulled, 0f) { v, _ -> pulled = v } }
            }
            // The content's own scrolling comes first; a pull down past its top moves the sheet instead.
            val pull = remember {
                object : NestedScrollConnection {
                    override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                        if (pulled <= 0f || available.y >= 0f) return Offset.Zero
                        val used = maxOf(available.y, -pulled)
                        pulled += used
                        return Offset(0f, used)
                    }

                    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                        if (source != NestedScrollSource.UserInput) return Offset.Zero
                        if (armed == null && (consumed.y != 0f || available.y != 0f)) armed = topAtDown && consumed.y == 0f && available.y > 0f
                        if (available.y <= 0f || armed != true) return Offset.Zero
                        pulled += available.y
                        return Offset(0f, available.y)
                    }

                    override suspend fun onPreFling(available: Velocity): Velocity {
                        if (pulled <= 0f) return Velocity.Zero
                        release(available.y)
                        return available
                    }
                }
            }
            val shape = if (p.console) RectangleShape else RoundedCornerShape(topStart = 18.dp, topEnd = 18.dp)
            val edge = 1.5.dp
            val sheetPull = remember { SheetPull({ delta -> pulled = maxOf(0f, pulled + delta) }, release, onDismiss) }
            Column(
                Modifier.fillMaxSize().padding(top = 10.dp).offset { IntOffset(0, pulled.roundToInt()) }
                    // Wider than the page by its border, and longer below, clipped there, so only the top edge and its
                    // corners show a line: none along the bottom over the navbar, as a board's own bar has none.
                    .layout { measurable, constraints ->
                        val px = edge.roundToPx()
                        val w = constraints.maxWidth + 2 * px
                        val h = constraints.maxHeight + px
                        val placeable = measurable.measure(constraints.copy(minWidth = w, maxWidth = w, minHeight = h, maxHeight = h))
                        layout(constraints.maxWidth, constraints.maxHeight) { placeable.place(-px, 0) }
                    }
                    // Each touch starts a gesture: where the content is now decides whether it can pull. A bare sheet's
                    // content never pulls; its page does, from its top.
                    .then(if (bare) Modifier else Modifier.pointerInput(Unit) {
                        awaitEachGesture {
                            awaitFirstDown(requireUnconsumed = false, pass = androidx.compose.ui.input.pointer.PointerEventPass.Initial)
                            armed = null
                            topAtDown = gate.atTop()
                        }
                    }.nestedScroll(pull))
                    // Clipped to its shape, so a page drawn to its top keeps the round corners; the edge over it.
                    .clip(shape).background(p.page)
                    .drawWithContent {
                        drawContent()
                        drawOutline(shape.createOutline(size, layoutDirection, this), p.pageInk, style = androidx.compose.ui.graphics.drawscope.Stroke(edge.toPx() * 2))
                    }
                    // Taps on the sheet stay on it, not the board behind.
                    .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {}
                    // The content ends at the page's bottom, as before, above the clipped strip; a bare page starts below
                    // the top edge.
                    .padding(bottom = edge, top = if (bare) edge else 0.dp),
            ) {
                // The handle, the grabber in it: pulling the handle moves the sheet whatever its content's scroll.
                if (!bare) Box(
                    Modifier.fillMaxWidth().height(44.dp).draggable(
                        rememberDraggableState { delta -> pulled = maxOf(0f, pulled + delta) },
                        Orientation.Vertical,
                        onDragStopped = { velocity -> release(velocity) },
                    ),
                ) { Grabber(onDismiss, Modifier.align(Alignment.Center)) }
                Box(Modifier.weight(1f).fillMaxWidth().padding(horizontal = if (bare) 0.dp else BoardMargin)) {
                    androidx.compose.runtime.CompositionLocalProvider(LocalSheetGate provides gate, LocalSheetSlot provides slot, LocalSheetPull provides (if (bare) sheetPull else null)) { content() }
                }
            }
        }
    }
}

/**
 * A board's sections as a sub-navbar in the compose bar's place, so a page without one keeps the same height and its
 * navigation stays at the bottom: each section's name, the showing one filled. POSITION is the pager's place among the
 * sections (1.5 is halfway from the second to the third), so the fill follows a swipe. BADGES counts by section, as
 * the tab bar counts what needs the user. A tap on a section goes there; on the one showing, it resets it. FIT shrinks
 * the names, all to one size, when one would not fit its cell, as large font scales do to "properties 24", and keeps
 * each badge inside its cell. The size is worked out from the cells as they are now, every time, so leaving a page and
 * coming back can never leave the names at different sizes.
 */
@Composable
fun SectionBar(
    labels: List<String>,
    position: Float,
    palette: Look.Palette,
    badges: Map<Int, Int> = emptyMap(),
    modifier: Modifier = Modifier,
    framed: Boolean = true,
    fit: Boolean = false,
    onPick: (Int) -> Unit,
) {
    val p = palette
    val shape = if (p.console) RectangleShape else RoundedCornerShape(23.dp)
    val barModifier = if (framed) {
        modifier.fillMaxWidth().padding(top = 10.dp, bottom = 4.dp).height(46.dp)
            .background(p.field, shape).border(1.dp, p.rule, shape).padding(4.dp)
    } else {
        modifier.fillMaxWidth().height(46.dp).padding(4.dp)
    }
    val measurer = androidx.compose.ui.text.rememberTextMeasurer()
    val density = LocalDensity.current
    androidx.compose.foundation.layout.BoxWithConstraints(barModifier) {
        val cell = maxWidth / labels.size
        val style = p.type.button
        val size = if (!fit) style.fontSize else with(density) {
            // The room a name has: its cell, less the padding and any badge with its gap.
            val scale = labels.indices.minOf { i ->
                val name = if (p.console) "[${labels[i]}]" else labels[i]
                val n = badges[i] ?: 0
                val badge = if (n > 0) measurer.measure("$n", style.copy(fontSize = 10.sp)).size.width + (14.dp).toPx() else 0f
                val room = (cell - 8.dp).toPx() - badge
                val wide = measurer.measure(name, style, maxLines = 1, softWrap = false).size.width.toFloat()
                if (wide <= 0f) 1f else (room / wide).coerceAtMost(1f)
            }
            (style.fontSize.value * scale).coerceAtLeast(9f).sp
        }
        // The fill, sliding with the pager.
        Box(
            Modifier.offset { IntOffset((cell * position.coerceIn(0f, (labels.size - 1).toFloat())).roundToPx(), 0) }
                .size(width = cell, height = maxHeight)
                .background(p.pageInk, if (p.console) RectangleShape else RoundedCornerShape(19.dp)),
        )
        androidx.compose.foundation.layout.Row(Modifier.fillMaxSize()) {
            labels.forEachIndexed { i, label ->
                // Ink turns to paper as the fill passes under the name.
                val under = (1f - kotlin.math.abs(position - i)).coerceIn(0f, 1f)
                val ink = androidx.compose.ui.graphics.lerp(p.pageInk, p.page, under)
                Box(
                    Modifier.weight(1f).fillMaxSize()
                        .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) { onPick(i) }
                        .sectionTab(label, under > 0.5f),
                    contentAlignment = Alignment.Center,
                ) {
                    androidx.compose.foundation.layout.Row(
                        (if (fit) Modifier.padding(horizontal = 4.dp) else Modifier),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(4.dp),
                    ) {
                        val name = if (p.console && under > 0.5f) "[$label]" else label
                        androidx.compose.material3.Text(name, if (fit) Modifier.weight(1f, fill = false) else Modifier, style = style.copy(color = ink, fontSize = size), maxLines = 1, softWrap = false)
                        // What needs the user, after the name, as the tab bar counts it.
                        val n = badges[i] ?: 0
                        if (n > 0) androidx.compose.material3.Text(
                            "$n", fontSize = androidx.compose.ui.unit.TextUnit(10f, androidx.compose.ui.unit.TextUnitType.Sp),
                            fontWeight = androidx.compose.ui.text.font.FontWeight.Bold, color = p.page,
                            modifier = Modifier.background(p.accent, androidx.compose.foundation.shape.CircleShape).padding(horizontal = 5.dp),
                        )
                    }
                }
            }
        }
    }
}

/** A section's name as a tab for accessibility, selected when it shows. */
private fun Modifier.sectionTab(label: String, on: Boolean) =
    this.then(Modifier.semantics { contentDescription = label; role = Role.Tab; selected = on })

/**
 * Done & next's toast (Jon, 2026-12-14): what it closed, with undo when the state can go back, for six seconds after,
 * over the next task's sheet or, after the last, the board. SHOWN is the task the sheet shows now, or "".
 */
@Composable
internal fun DoneFlash(link: Link, shown: String) {
    val flash = link.doneFlash ?: return
    val acts = LocalActs.current
    if (flash.optString("key") == shown) return
    val p = LocalPalette.current
    val at = flash.optLong("at")
    LaunchedEffect(at) {
        kotlinx.coroutines.delay((6000 - (System.currentTimeMillis() - at)).coerceAtLeast(0))
        if (link.doneFlash?.optLong("at") == at) link.doneFlash = null
    }
    val undo = flash.optJSONObject("undo")
    val density = androidx.compose.ui.platform.LocalDensity.current
    androidx.compose.ui.window.Popup(alignment = Alignment.BottomCenter, offset = with(density) { androidx.compose.ui.unit.IntOffset(0, -112.dp.roundToPx()) }) {
        Row(
            Modifier.padding(horizontal = 24.dp).background(p.surface, p.corner(6.dp)).border(if (p.console) 1.dp else 2.dp, p.line, p.corner(6.dp))
                .padding(start = 14.dp, end = 4.dp).heightIn(min = 48.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Done: " + flash.optString("title"), Modifier.weight(1f, fill = false), style = p.type.button.copy(color = p.surfaceInk), maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (undo != null) Text(
                "undo",
                Modifier.heightIn(min = 48.dp).semantics { role = Role.Button }.clickable { link.doneFlash = null; acts?.edit(flash.optString("key"), undo) ?: link.editTask(flash.optString("key"), undo) }.padding(horizontal = 12.dp, vertical = 14.dp),
                style = p.type.button.copy(color = p.surfaceInk, textDecoration = TextDecoration.Underline),
            )
        }
    }
}
