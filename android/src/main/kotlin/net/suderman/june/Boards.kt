package net.suderman.june

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.gestures.awaitHorizontalTouchSlopOrCancellation
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/**
 * The agents and projects boards in the full-screen app, as the desktop's window draws them: the daemon's boards
 * (Link.agenda, Link.agents) shaped by the decisions the phone shares with the desktop (board.mjs agentsView and
 * agendaView), each row opening where it can. See "Agents and projects" in docs/interfaces.org.
 */

/**
 * The bar of icons along the bottom, as Muse has it: the terminal, the floor, June, the desk and the editor, left to
 * right, the desktop's five pages. The three middle ones are the pager's pages, in the same order (the floor's is
 * AgentsSections). The outer two open June's terminal and editor, or the apps where the work is watched and edited.
 * The floor counts what needs the user.
 */
private enum class Tab(val label: String, val page: Int?) {
    Terminal("terminal", null),
    Agents("floor", AgentsSections.size - 1),
    Chat("june", AgentsSections.size),
    Projects("desk", AgentsSections.size + 1),
    Open("tasks", AgentsSections.size + 1 + DeskPages),
}

private fun named(step: String, note: String) = if (note.isEmpty()) step else "$step, $note"

/** Height of the bottom tab bar, shared with Sheet so content rests above it until the keyboard rises past it. */
val TabsHeight = 58.dp

/**
 * The bottom bar: the five pages, on a rocker for back and forward (Nav.kt), which have no buttons of their own (Jon,
 * 2026-12-11: seven slots were cramped). Dragging the bar right uncovers a back arrow at its left, and left a forward
 * arrow at its right, whose ring fills as it comes; past ROCKER_REACH the arrow turns solid with a tick, and letting go
 * there steps. Held there, still, for ROCKER_HOLD the list of the places that way rises over the bar on that side
 * (HistoryList), and letting go leaves it open to pick one (onJump). With nowhere to go a side gives a little and
 * never arms. A tap on a page is a tap as before; TalkBack has the steps and lists as actions on the bar.
 */
@Composable
internal fun Tabs(
    page: Int, needs: Int, palette: Style.Palette, terminal: Boolean = false, onTerminal: (() -> Unit)? = null,
    canBack: Boolean = false, canForward: Boolean = false, onBack: () -> Unit = {}, onForward: () -> Unit = {},
    /** What a step back (-1) or forward (1) undoes or makes again (Nav.crossing), said over the bar while it is armed; "" for nothing. */
    note: (Int) -> String = { "" },
    menu: (Int) -> List<MenuEntry> = { emptyList() }, onJump: (Int) -> Unit = {},
    /** A page's lens from its long-press list (TabLenses): ("agents", "clankers"), ("chat", "search"), ("projects", "tasks"). */
    onLens: ((String, String) -> Unit)? = null,
    /** The few sessions and tasks the outer tabs list ([rememberTabRows]), by the tab's label. */
    rows: Map<String, List<TabRow>> = emptyMap(),
    onPage: (Int) -> Unit,
) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val haptics = androidx.compose.ui.platform.LocalHapticFeedback.current
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    // How far the bar has rocked, in px: right (positive) uncovers back, left forward.
    var shift by remember { androidx.compose.runtime.mutableFloatStateOf(0f) }
    var armed by remember { mutableStateOf(0) }
    // The side whose list is open: -1 back, 1 forward.
    var listed by remember { mutableStateOf(0) }
    val density = androidx.compose.ui.platform.LocalDensity.current
    val reach = with(density) { ROCKER_REACH.toPx() }
    val latestBack by androidx.compose.runtime.rememberUpdatedState(onBack)
    val latestForward by androidx.compose.runtime.rememberUpdatedState(onForward)
    val usable = { side: Int -> if (side < 0) canBack else canForward }
    // The tab whose lenses are listed, by a long press.
    var lensTab by remember { mutableStateOf<Tab?>(null) }
    val rock = Modifier.pointerInput(canBack, canForward, reach) {
        val give = 28.dp.toPx()
        val still = 10.dp.toPx()
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false)
            var drag = 0f
            val start = awaitHorizontalTouchSlopOrCancellation(down.id) { change, over -> change.consume(); drag = over } ?: return@awaitEachGesture
            val id = start.id
            fun place() {
                // Right is back's side (-1), left forward's (1); a side with nowhere to go gives a little, and past the
                // reach the bar follows at a third, so the arrow stays in view.
                val side = if (drag > 0) -1 else 1
                val d = kotlin.math.abs(drag)
                val moved = if (!usable(side)) give * (1 - 1 / (1 + d / give / 2)) else if (d <= reach) d else reach + (d - reach) / 3
                shift = if (drag > 0) moved else -moved
                val now = if (usable(side) && d >= reach) side else 0
                if (now != armed) {
                    armed = now
                    if (now != 0) haptics.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.TextHandleMove)
                }
            }
            place()
            // Where the finger last settled while armed, and when: held there for ROCKER_HOLD, the list opens.
            var anchor = drag
            var since = start.uptimeMillis
            while (true) {
                val wait = if (armed != 0 && listed == 0) maxOf(1L, ROCKER_HOLD - (android.os.SystemClock.uptimeMillis() - since)) else Long.MAX_VALUE
                val event = withTimeoutOrNull(wait) { awaitPointerEvent() }
                if (event == null) {
                    listed = armed
                    haptics.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.LongPress)
                    continue
                }
                val change = event.changes.firstOrNull { it.id == id } ?: break
                if (!change.pressed) break
                if (listed == 0) {
                    drag += change.positionChange().x
                    place()
                    if (armed == 0 || kotlin.math.abs(drag - anchor) > still) { anchor = drag; since = change.uptimeMillis }
                }
                change.consume()
            }
            val step = if (listed == 0) armed else 0
            armed = 0
            scope.launch { androidx.compose.animation.core.animate(shift, 0f, animationSpec = androidx.compose.animation.core.spring(dampingRatio = 0.7f, stiffness = 500f)) { v, _ -> shift = v } }
            if (step < 0) latestBack() else if (step > 0) latestForward()
        }
    }
    val back = { if (canBack) onBack() }
    val forward = { if (canForward) onForward() }
    Box(
        Modifier.fillMaxWidth().height(TabsHeight).padding(top = 2.dp, bottom = 4.dp).then(rock)
            .semantics {
                customActions = listOfNotNull(
                    if (canBack) androidx.compose.ui.semantics.CustomAccessibilityAction(named("Back", note(-1))) { back(); true } else null,
                    if (canForward) androidx.compose.ui.semantics.CustomAccessibilityAction(named("Forward", note(1))) { forward(); true } else null,
                    if (canBack) androidx.compose.ui.semantics.CustomAccessibilityAction("Places back") { listed = -1; true } else null,
                    if (canForward) androidx.compose.ui.semantics.CustomAccessibilityAction("Places forward") { listed = 1; true } else null,
                )
            },
    ) {
        // Underneath: each side's arrow, centred in the gap the bar leaves.
        for (side in listOf(-1, 1)) {
            val gap = if (side < 0) maxOf(0f, shift) else maxOf(0f, -shift)
            val gapDp = with(density) { gap.toDp() }
            Box(
                Modifier.align(if (side < 0) Alignment.CenterStart else Alignment.CenterEnd).width(maxOf(gapDp, 44.dp)).height(52.dp),
                contentAlignment = Alignment.Center,
            ) {
                if (gap > 0.5f) RockerArrow(back = side < 0, progress = (gap / reach).coerceIn(0f, 1f), armed = armed == side, usable = usable(side), palette = palette)
            }
        }
        val crossing = if (armed == 0 || listed != 0) "" else note(armed)
        if (crossing.isNotEmpty()) androidx.compose.ui.window.Popup(
            alignment = if (armed < 0) Alignment.BottomStart else Alignment.BottomEnd,
            offset = with(density) { androidx.compose.ui.unit.IntOffset((if (armed < 0) 8.dp else (-8).dp).roundToPx(), -TabsHeight.roundToPx()) },
        ) {
            val shape = androidx.compose.foundation.shape.RoundedCornerShape(8.dp)
            Text(
                crossing, Modifier.widthIn(max = 300.dp).background(palette.pageInk, shape).padding(horizontal = 12.dp, vertical = 8.dp),
                color = palette.page, fontSize = 13.sp, maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
        }
        HistoryList(listed, menu, palette, onDismiss = { listed = 0 }, onJump = { listed = 0; onJump(it) })
    Row(Modifier.fillMaxSize().graphicsLayer { translationX = shift }, verticalAlignment = Alignment.CenterVertically) {
        for (tab in Tab.entries) {
            val on = if (terminal) tab == Tab.Terminal else tab.page == page || (tab == Tab.Agents && page in AgentsSections.indices) ||
                (tab == Tab.Projects && page in Tab.Projects.page!! until Tab.Projects.page + DeskPages)
            Box(
                Modifier.weight(1f).height(52.dp)
                    .combinedClickable(
                        interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() },
                        indication = androidx.compose.material3.ripple(bounded = false, radius = 26.dp),
                        onLongClick = if (onLens != null && (tab in TabLenses || !rows[tab.label].isNullOrEmpty())) ({
                            haptics.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.LongPress)
                            lensTab = tab
                        }) else null,
                    ) {
                        tab.page?.let(onPage)
                        if (tab == Tab.Terminal) onTerminal?.invoke()
                    }
                    .semantics {
                        contentDescription = tab.label
                        role = Role.Tab
                        selected = on
                    },
                contentAlignment = Alignment.Center,
            ) {
                val ink = if (on) palette.pageInk else palette.muted
                Canvas(Modifier.size(26.dp)) { scale(size.width / 24f, pivot = Offset.Zero) { tabIcon(tab, on, ink, palette.page) } }
                (TabLenses[tab] ?: rows[tab.label]?.let { emptyList() })?.let { lenses ->
                    LensList(lensTab == tab, lenses, tab == Tab.Chat, palette, rows[tab.label].orEmpty(), onDismiss = { lensTab = null }) { lens ->
                        lensTab = null
                        onLens?.invoke(when (tab) { Tab.Terminal -> "terminal"; Tab.Agents -> "agents"; Tab.Projects -> "projects"; else -> "chat" }, lens)
                    }
                }
                if (tab == Tab.Agents) NeedsBadge(needs, palette, Modifier.padding(start = 28.dp, bottom = 20.dp))
            }
        }
    }
    }
}

/** What needs the user, on the floor's icon: as tall as it is wide with one digit, on the icon's corner and not over its face. */
@Composable
private fun NeedsBadge(needs: Int, palette: Style.Palette, modifier: Modifier) = Badge(
    "$needs", palette.accent, androidx.compose.foundation.shape.CircleShape,
    androidx.compose.ui.text.TextStyle(fontFamily = Style.caption, fontSize = 10.sp, lineHeight = 15.sp, fontWeight = FontWeight.Bold, color = palette.page, textAlign = androidx.compose.ui.text.style.TextAlign.Center),
    modifier, Modifier.widthIn(min = 15.dp).padding(horizontal = 4.dp),
)

/**
 * Slim vertical left rail for compact phone landscape: all five pages stacked vertically, so landscape reclaims
 * the bottom tab bar.
 */
@Composable
internal fun TabsRail(
    page: Int, needs: Int, palette: Style.Palette, terminal: Boolean = false, onTerminal: (() -> Unit)? = null,
    onLens: ((String, String) -> Unit)? = null,
    rows: Map<String, List<TabRow>> = emptyMap(),
    onPage: (Int) -> Unit,
) {
    val haptics = androidx.compose.ui.platform.LocalHapticFeedback.current
    var lensTab by remember { mutableStateOf<Tab?>(null) }
    Row(Modifier.width(RailWidth).fillMaxHeight().background(palette.page)) {
        Column(
            Modifier.weight(1f).fillMaxHeight().padding(vertical = 4.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            for (tab in Tab.entries) {
                val on = if (terminal) tab == Tab.Terminal else tab.page == page || (tab == Tab.Agents && page in AgentsSections.indices) ||
                    (tab == Tab.Projects && page in Tab.Projects.page!! until Tab.Projects.page + DeskPages)
                Box(
                    Modifier.fillMaxWidth().weight(1f)
                        .combinedClickable(
                            interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() },
                            indication = androidx.compose.material3.ripple(bounded = false, radius = 24.dp),
                            onLongClick = if (onLens != null && (tab in TabLenses || !rows[tab.label].isNullOrEmpty())) ({
                                haptics.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.LongPress)
                                lensTab = tab
                            }) else null,
                        ) {
                            tab.page?.let(onPage)
                            if (tab == Tab.Terminal) onTerminal?.invoke()
                        }
                        .semantics {
                            contentDescription = tab.label
                            role = Role.Tab
                            selected = on
                        },
                    contentAlignment = Alignment.Center,
                ) {
                    val ink = if (on) palette.pageInk else palette.muted
                    Canvas(Modifier.size(24.dp)) { scale(size.width / 24f, pivot = Offset.Zero) { tabIcon(tab, on, ink, palette.page) } }
                    (TabLenses[tab] ?: rows[tab.label]?.let { emptyList() })?.let { lenses ->
                        LensList(lensTab == tab, lenses, tab == Tab.Chat, palette, rows[tab.label].orEmpty(), onDismiss = { lensTab = null }) { lens ->
                            lensTab = null
                            onLens?.invoke(when (tab) { Tab.Terminal -> "terminal"; Tab.Agents -> "agents"; Tab.Projects -> "projects"; else -> "chat" }, lens)
                        }
                    }
                    if (tab == Tab.Agents) NeedsBadge(needs, palette, Modifier.padding(start = 26.dp, bottom = 18.dp))
                }
            }
        }
        Box(Modifier.fillMaxHeight().width(1.dp).background(palette.rule.copy(alpha = 0.5f)))
    }
}

/**
 * The places back (SIDE -1) or forward (1) from MENU, the nearest at the foot, over the bar on that side. Put away,
 * picked from or not, it whisks off toward its own side (Jon, 2026-12-11: the dropdown sank as it went).
 */
@Composable
private fun HistoryList(side: Int, menu: (Int) -> List<MenuEntry>, palette: Style.Palette, onDismiss: () -> Unit, onJump: (Int) -> Unit) {
    val entries = remember(side) { if (side != 0) menu(side) else emptyList() }
    // What was last shown, kept while it leaves.
    var kept by remember { mutableStateOf(-1 to emptyList<MenuEntry>()) }
    if (side != 0 && entries.isNotEmpty() && kept != (side to entries)) kept = side to entries
    val shown = remember { androidx.compose.animation.core.MutableTransitionState(false) }
    shown.targetState = side != 0 && entries.isNotEmpty()
    if (!shown.currentState && !shown.targetState) return
    val (at, list) = kept
    val density = androidx.compose.ui.platform.LocalDensity.current
    val inset = with(density) { 8.dp.roundToPx() }
    androidx.compose.ui.window.Popup(
        alignment = if (at < 0) Alignment.BottomStart else Alignment.BottomEnd,
        offset = androidx.compose.ui.unit.IntOffset(if (at < 0) inset else -inset, -with(density) { TabsHeight.roundToPx() }),
        onDismissRequest = onDismiss,
        properties = androidx.compose.ui.window.PopupProperties(focusable = true),
    ) {
        androidx.compose.animation.AnimatedVisibility(
            visibleState = shown,
            enter = androidx.compose.animation.fadeIn(androidx.compose.animation.core.tween(120)) +
                androidx.compose.animation.slideInVertically(androidx.compose.animation.core.tween(160)) { it / 8 },
            exit = androidx.compose.animation.slideOutHorizontally(androidx.compose.animation.core.tween(180)) { if (at < 0) -it - inset else it + inset } +
                androidx.compose.animation.fadeOut(androidx.compose.animation.core.tween(180)),
        ) {
            val shape = androidx.compose.foundation.shape.RoundedCornerShape(12.dp)
            Column(
                Modifier.widthIn(min = 180.dp, max = 300.dp).heightIn(max = 440.dp)
                    .shadow(8.dp, shape).background(palette.page, shape).border(1.dp, palette.rule, shape).clip(shape)
                    .verticalScroll(androidx.compose.foundation.rememberScrollState()).padding(vertical = 6.dp),
            ) {
                for (e in list) Column(Modifier.fillMaxWidth().clickable { onJump(e.index) }.padding(horizontal = 18.dp, vertical = 10.dp)) {
                    Text(e.title, color = palette.pageInk, fontSize = 15.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                    if (e.detail.isNotEmpty()) Text(e.detail, color = palette.muted, fontSize = 13.sp, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                }
            }
        }
    }
}

/**
 * Each page's lenses, listed by a long press on its tab (Jon, 2026-12-11), as the desktop's NavBar lenses: another way
 * to the floor's and desk's lenses, and to June's chat, search (the calendar and search), plans and settings, and to Emacs.
 */
// Lazy: Tab's entries read AgentsSections, declared further down this file, so naming them while the file's statics
// are first set up found it still null and the app crashed on start (2026-12-11).
private val TabLenses by lazy {
    mapOf(
        Tab.Terminal to listOf("sessions" to "sessions", "emacs" to "emacs"),
        Tab.Agents to listOf("capacity" to "capacity", "activity" to "activity", "clankers" to "clankers"),
        Tab.Chat to listOf("chat" to "chat", "search" to "search", "page" to "plans", "settings" to "settings"),
        Tab.Projects to listOf("projects" to "projects", "agenda" to "agenda", "tasks" to "states"),
    )
}

/** The look, over June's pages in her tab's list (Jon, 2026-12-29; desktop/LookMenu.qml): the settings' own switches, which leave the list up so the page can be seen changing behind it. */
@Composable
private fun Looks(palette: Style.Palette) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val schemes = listOf("", "light", "dark")
    Box(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), contentAlignment = Alignment.Center) {
        LensSwitch(if (palette.console) listOf("system", "light", "dark") else listOf("system", "paper", "neon"), schemes.indexOf(StyleChoice.scheme).coerceAtLeast(0)) { i -> StyleChoice.hold(context, schemes[i]) }
    }
    Row(
        Modifier.fillMaxWidth().semantics { role = Role.Checkbox; selected = StyleChoice.console }.clickable { StyleChoice.set(context, !StyleChoice.console) }.padding(horizontal = 18.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("console style", Modifier.weight(1f), color = palette.pageInk, fontSize = 15.sp, fontWeight = FontWeight.Medium)
        if (StyleChoice.console) Text("✓", color = palette.here, fontSize = 15.sp, fontWeight = FontWeight.Bold)
    }
    Box(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp).height(1.dp).background(palette.rule))
}

/** A tab's lenses, over the tab, under its ROWS, and with LOOKS the look over them; put away, it fades at once rather than sinking. */
@Composable
private fun LensList(open: Boolean, lenses: List<Pair<String, String>>, looks: Boolean, palette: Style.Palette, rows: List<TabRow>, onDismiss: () -> Unit, onPick: (String) -> Unit) {
    val shown = remember { androidx.compose.animation.core.MutableTransitionState(false) }
    shown.targetState = open
    if (!shown.currentState && !shown.targetState) return
    val density = androidx.compose.ui.platform.LocalDensity.current
    androidx.compose.ui.window.Popup(
        alignment = Alignment.BottomCenter,
        offset = androidx.compose.ui.unit.IntOffset(0, -with(density) { 56.dp.roundToPx() }),
        onDismissRequest = onDismiss,
        properties = androidx.compose.ui.window.PopupProperties(focusable = true),
    ) {
        androidx.compose.animation.AnimatedVisibility(
            visibleState = shown,
            enter = androidx.compose.animation.fadeIn(androidx.compose.animation.core.tween(120)) +
                androidx.compose.animation.slideInVertically(androidx.compose.animation.core.tween(160)) { it / 8 },
            exit = androidx.compose.animation.fadeOut(androidx.compose.animation.core.tween(90)),
        ) {
            val shape = androidx.compose.foundation.shape.RoundedCornerShape(12.dp)
            // Opened at its foot, which a phone on its side may have to scroll up from.
            val scroll = androidx.compose.foundation.rememberScrollState(Int.MAX_VALUE)
            Column(
                Modifier.width(if (rows.isNotEmpty()) 288.dp else if (looks) 248.dp else 168.dp).heightIn(max = 480.dp).shadow(8.dp, shape).background(palette.page, shape)
                    .border(1.dp, palette.rule, shape).clip(shape).verticalScroll(scroll).padding(vertical = 6.dp),
            ) {
                // The first of them nearest the bar, as the places back and forward are.
                if (rows.isNotEmpty()) androidx.compose.runtime.CompositionLocalProvider(LocalPalette provides palette) {
                    for (row in rows.asReversed()) TabListRow(row, onDismiss)
                    if (lenses.isNotEmpty()) Box(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp).height(1.dp).background(palette.rule))
                }
                if (looks) androidx.compose.runtime.CompositionLocalProvider(LocalPalette provides palette) { Looks(palette) }
                // The page's own lens at the foot, nearest the bar, and the others above it (Jon, 2026-12-11).
                for ((key, name) in lenses.asReversed()) Text(
                    name, color = palette.pageInk, fontSize = 15.sp, fontWeight = FontWeight.Medium,
                    modifier = Modifier.fillMaxWidth().clickable { onPick(key) }.padding(horizontal = 18.dp, vertical = 13.dp),
                )
            }
        }
    }
}

/** How far the bar rocks to arm a step, and how long it is held there, still, to open the list instead. */
private val ROCKER_REACH = 72.dp
private const val ROCKER_HOLD = 450L

/** The arrow under the rocker: a ring that fills as the bar uncovers it, solid once a release would step. */
@Composable
private fun RockerArrow(back: Boolean, progress: Float, armed: Boolean, usable: Boolean, palette: Style.Palette) {
    val ink = if (usable) palette.pageInk else palette.muted.copy(alpha = 0.35f)
    Canvas(Modifier.size(34.dp).graphicsLayer { alpha = 0.3f + 0.7f * progress; scaleX = 0.75f + 0.25f * progress; scaleY = scaleX }) {
        val r = size.minDimension / 2
        val line = Stroke(1.8.dp.toPx(), cap = StrokeCap.Round, join = androidx.compose.ui.graphics.StrokeJoin.Round)
        if (armed) drawCircle(ink, r)
        else {
            drawCircle(ink.copy(alpha = ink.alpha * 0.25f), r - line.width / 2, style = line)
            drawArc(ink, -90f, 360f * progress, false, Offset(line.width / 2, line.width / 2), Size(size.width - line.width, size.height - line.width), style = line)
        }
        val u = size.width / 24f
        val xs = if (back) floatArrayOf(13.5f, 9.5f, 13.5f) else floatArrayOf(10.5f, 14.5f, 10.5f)
        drawPath(Path().apply { moveTo(xs[0] * u, 8f * u); lineTo(xs[1] * u, 12f * u); lineTo(xs[2] * u, 16f * u) }, if (armed) palette.page else ink, style = line)
    }
}

/**
 * One tab's icon on a 24-unit grid, as desktop/TabIcon.qml draws it: outlined, or solid where it is the page showing.
 * The floor is a round one-eyed clanker, the desk a desk, and the tasks page the asterisk key of a task without a state (Jon, 2027-01-01).
 */
/** The floor's clanker, for other places that mean the clankers; ON as [tabIcon] has it. */
@Composable
internal fun ClankerIcon(on: Boolean, ink: Color, page: Color, modifier: Modifier) = Canvas(modifier) { scale(size.width / 24f, pivot = Offset.Zero) { tabIcon(Tab.Agents, on, ink, page) } }

private fun androidx.compose.ui.graphics.drawscope.DrawScope.tabIcon(tab: Tab, on: Boolean, ink: Color, page: Color) {
    val line = Stroke(1.8f, cap = StrokeCap.Round, join = androidx.compose.ui.graphics.StrokeJoin.Round)
    fun box(l: Float, t: Float, r: Float, b: Float, radius: Float, color: Color, fill: Boolean) =
        drawRoundRect(color, Offset(l, t), Size(r - l, b - t), androidx.compose.ui.geometry.CornerRadius(radius), style = if (fill) androidx.compose.ui.graphics.drawscope.Fill else line)
    fun stroke(color: Color, vararg xy: Float) = drawPath(Path().apply { moveTo(xy[0], xy[1]); for (i in 2 until xy.size step 2) lineTo(xy[i], xy[i + 1]) }, color, style = line)
    when (tab) {
        Tab.Terminal -> glyph(Glyph.Terminal, ink, page, on)
        // A clanker: antenna and tip, a claw each side, a round body with its band, and its one large eye with a glint.
        Tab.Agents -> {
            val mark = if (on) page else ink
            stroke(ink, 12f, 5.6f, 12f, 3.6f)
            drawCircle(ink, 1.4f, Offset(12f, 2.7f))
            drawPath(Path().apply { moveTo(4.4f, 11.2f); quadraticTo(1.4f, 13.4f, 2.6f, 17.6f) }, ink, style = line)
            drawPath(Path().apply { moveTo(19.6f, 11.2f); quadraticTo(22.6f, 13.4f, 21.4f, 17.6f) }, ink, style = line)
            if (on) drawCircle(ink, 7f, Offset(12f, 13f))
            drawCircle(ink, 7f, Offset(12f, 13f), style = line)
            drawPath(Path().apply { moveTo(5.6f, 15.6f); quadraticTo(12f, 19f, 18.4f, 15.6f) }, mark, style = line)
            drawCircle(mark, 3.3f, Offset(12f, 11.6f))
            drawCircle(if (on) ink else page, 1.1f, Offset(11f, 10.6f))
        }
        // June's mark: a moonstone crescent whose belly ends in a speech tail, with a pearl in its hollow.
        // The bite is a second circle; both meet at 8.79 and 267.40 degrees on the moon.
        Tab.Chat -> {
            val moon = androidx.compose.ui.geometry.Rect(4f, 3f, 20.8f, 19.8f)
            val bite = androidx.compose.ui.geometry.Rect(9.8f, 1.4f, 22.8f, 14.4f)
            val mark = Path().apply {
                arcTo(moon, 8.79f, 111.21f, true)
                lineTo(2.8f, 22.2f)
                arcTo(moon, 150f, 117.4f, false)
                arcTo(bite, 228.81f, -181.43f, false)
                close()
            }
            if (on) drawPath(mark, ink)
            drawPath(mark, ink, style = line)
            drawCircle(ink, 1.8f, Offset(17f, 7.2f))
        }
        // A desk: its top, a leg at the left, and a pedestal of two drawers at the right.
        Tab.Projects -> {
            if (on) box(2.5f, 5.5f, 21.5f, 9f, 1.2f, ink, true)
            box(2.5f, 5.5f, 21.5f, 9f, 1.2f, ink, false)
            stroke(ink, 4.5f, 9f, 4.5f, 19f)
            stroke(ink, 12.5f, 9f, 12.5f, 19f, 19.5f, 19f, 19.5f, 9f)
            if (on) drawRect(ink, Offset(12.5f, 9f), Size(7f, 10f))
            if (on) stroke(page, 12.9f, 14f, 19.1f, 14f) else stroke(ink, 12.5f, 14f, 19.5f, 14f)
        }
        // The key of a task without a state: a rounded square and its asterisk of three strokes.
        Tab.Open -> {
            val mark = if (on) page else ink
            if (on) box(3.5f, 3.5f, 20.5f, 20.5f, 3.5f, ink, true)
            box(3.5f, 3.5f, 20.5f, 20.5f, 3.5f, ink, false)
            stroke(mark, 12f, 7.2f, 12f, 16.8f)
            stroke(mark, 7.85f, 9.6f, 16.15f, 14.4f)
            stroke(mark, 7.85f, 14.4f, 16.15f, 9.6f)
        }
    }
}

@Composable
internal fun rememberColours(decisions: Decisions): Colours? {
    val colours by produceState<Colours?>(null, decisions) { value = runCatching { Colours(JSONObject(decisions.call("board.colours"))) }.getOrNull() }
    return colours
}

/** Epoch ms now, moving each minute, so "3 min ago" keeps up. */
@Composable
private fun minute(): Long {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(60_000); now = System.currentTimeMillis() } }
    return now
}

/** A task by key from either board, for its page. */
internal fun Link.task(key: String): JSONObject? = boardTask(key) ?: editedTask(key)

private fun Link.boardTask(key: String): JSONObject? =
    agents?.optJSONObject("tasks")?.optJSONObject(key) ?: agenda?.optJSONObject("tasks")?.optJSONObject(key) ?: movedTask(key)?.also { t ->
        // Read under the ID a reply on its way gave it, before the reply's answer came: the open page moves to that key
        // now, as the answer would move it (Link.kt), so its view, place, draft and files stay.
        val now = t.optString("key")
        if (now.isNotEmpty() && now != key && replying(pending.optJSONObject(key))) {
            PageSlots.moved(key, now)
            LastViews[key]?.let { LastViews[now] = it }
        }
    }

/** As board.mjs movedTask: a task an edit just gave a new key (an ID), found by the key it had until the boards read
 * it again (Link.movedKeys, which outlasts the pending edit), and named by the new one, so its page stays open and the
 * next edit goes to that key. */
private fun Link.editedTask(key: String): JSONObject? {
    val from = (pending.optJSONObject(key)?.optString("from")?.takeIf { it.isNotEmpty() } ?: movedKeys[key])?.takeIf { it != key } ?: return null
    return boardTask(from)?.let { JSONObject(it.toString()).put("key", key) }
}

/** The same heading under a new key, as board.mjs findTask: the dispatcher gives a task an ID when it claims it. */
private fun Link.movedTask(key: String): JSONObject? {
    val tasks = agenda?.optJSONObject("tasks") ?: return null
    for (k in tasks.keys()) {
        val t = tasks.optJSONObject(k) ?: continue
        val path = t.optJSONArray("path").let { a -> (0 until (a?.length() ?: 0)).map { a!!.optString(it) } } + t.optString("title")
        if ("${t.optString("file")}::*${path.joinToString("/")}" == key) return t
    }
    return null
}

/** The roster's clankers a task can be handed to: valid cards on a host the dispatcher launches on (HOSTS, or any). */
private fun recruits(agents: JSONObject?, hosts: List<String>): List<Recruit> =
    agents?.optJSONArray("roster").objects().mapNotNull { e ->
        val c = e.optJSONObject("card") ?: return@mapNotNull null
        val host = c.optString("host")
        val ok = (c.optJSONArray("problems")?.length() ?: 0) == 0 && host.isNotEmpty() && (hosts.isEmpty() || host in hosts)
        if (ok) Recruit(c.optString("slug"), c.optString("name").ifEmpty { c.optString("slug") }, host, c.optString("harness")) else null
    }

internal suspend fun taskDetail(link: Link, decisions: Decisions, key: String): JSONObject? {
    val task = link.task(key)
    val held = landedEntry(task, key, task?.let { link.pending.optJSONObject(it.optString("key")) } ?: link.pending.optJSONObject(key))
    return if (task == null) null else runCatching {
        decisions.callObject("board.taskDetail", task, link.agents?.optString("user") ?: "", link.agenda?.optString("today") ?: "", System.currentTimeMillis(), held, link.agents?.optJSONArray("workers"))
    }.getOrNull()
}

/**
 * One task's page in the sheet risen over its board: board.mjs taskDetail for the ticket, and the heading itself, read
 * whole from the daemon and shaped by desktop/heading.mjs taskPage, for its Task, Sessions and Properties views. FROM
 * is how it was opened ("reply", "needs", "reopen" or ""), which picks the first view; ONFLIP steps to the next task.
 */
@Composable
internal fun TaskPage(link: Link, decisions: Decisions, colours: Colours, key: String, detail: JSONObject?, modifier: Modifier, from: String = "", onFlip: (Int) -> Boolean = { false }, viewPart: String = "", home: String = "task", hasNext: Boolean = false, tabs: SheetTabs = remember { SheetTabs() }, foreground: Boolean = true, onProject: ((String) -> Unit)? = null) {
    val hold = LocalTaskHold.current
    val context = androidx.compose.ui.platform.LocalContext.current
    val outside = LocalUriHandler.current
    // A trip to another app (a file picker, a link) closes the link and empties the boards. The page keeps the copy it
    // had meanwhile, read-only, and until its detail is worked out again on return, so it keeps its view, its place and
    // a picker's answer; only both boards back without the task take it away.
    val kept = remember(PageSlots.of(key)) { arrayOfNulls<JSONObject>(1) }
    val d = detail?.also { kept[0] = it } ?: kept[0].takeIf { link.agents == null || link.agenda == null || link.task(key) != null }
    val dispatch = link.agents?.optJSONObject("dispatch")
    // Edits go to the task's key now, which the dispatcher may have changed since the page opened.
    val k = d?.optString("key")?.ifEmpty { key } ?: key
    val (noticeKey, noticeText) = link.taskNotice
    // The media its thread and its text name (Media.kt): thumbnails there, and a link to one opens it over the page.
    var viewing by remember(PageSlots.of(key)) { mutableStateOf<Pair<List<Previewing>, Int>?>(null) }
    val stamp = link.pictureStamp
    val mediaPath = link.mediaPath
    // The documents the desk reads in place of its task (Trail, Nav.kt; Jon, 2026-12-14: reviewing, he stays on the
    // sheet), part of the place, so the system's back goes up a level. TABS is the sheet's tab now and the one it
    // opened on, so following a link and going back turn it in the same step.
    val nav = LocalNav.current?.takeIf { viewPart.isNotEmpty() }
    val docsPart = viewPart.removeSuffix("View") + "Docs"
    val trail = nav?.parts?.get(docsPart) ?: ""
    val docs = remember(trail) { Trail.docs(trail) }
    val docAt = docs.lastOrNull()
    val docReply = docAt?.let { link.documents[link.documentSlot(it.optString("link"), it.optString("host"))] }
    // Each document as the desk draws it, kept while the page is up: back finds it whole, so its place holds.
    val docPages = remember { androidx.compose.runtime.mutableStateMapOf<String, Pair<JSONObject, JSONObject>>() }
    val docShowing = LocalSheetSlot.current?.cover?.showing != false
    // Read again whenever the sheet comes back on show: the Editor may have changed it.
    LaunchedEffect(trail, link.documentSupported, link.status is LinkStatus.Linked, docShowing) { if (docShowing) docAt?.let { link.fetchDocument(it.optString("link"), it.optString("host")) } }
    LaunchedEffect(docReply) {
        val r = docReply?.takeIf { !it.has("error") } ?: return@LaunchedEffect
        val of = docAt.optString("link")
        if (docPages[of]?.first !== r) runCatching { JSONObject(decisions.call("heading.documentPage", r)) }.getOrNull()?.let { docPages[of] = r to it }
    }
    val turnTab: (String) -> Unit = { to -> if (to == tabs.opening) nav?.parts?.remove(viewPart) else nav?.parts?.put(viewPart, to) }
    val taskHost = docReply?.optString("host")?.ifEmpty { null } ?: d?.optString("host") ?: ""
    val openMedia = LocalOpenMedia.current
    val media = remember(stamp, mediaPath, taskHost, openMedia) {
        if (stamp == null || mediaPath == null) null
        else TaskMedia(Attachments(context, mediaClient, stamp, null, kept = false, media = mediaPath), taskHost) { set, at ->
            if (openMedia != null) openMedia(set, at) else viewing = set to at
        }
    }
    val scope = rememberCoroutineScope()
    val taskbar = LocalTaskbar.current
    val open = remember(media, outside, nav, docsPart, taskHost, openMedia, taskbar) {
        object : androidx.compose.ui.platform.UriHandler {
            override fun openUri(uri: String) {
                if (!uri.startsWith("file:") && !uri.startsWith("id:")) return outside.openUri(uri)
                scope.launch {
                    val doc = if (nav == null || !link.documentSupported) "" else runCatching { JSONArray("[" + decisions.call("heading.documentLink", uri) + "]").optString(0) }.getOrDefault("")
                    if (nav != null && doc.isNotEmpty()) {
                        val was = nav.parts[docsPart]
                        val next = Trail.into(was, doc, taskHost, tabs.at)
                        // A link followed opens at its top; only back returns to a place.
                        if (next != was) tabs.lists.remove(next)
                        nav.parts[docsPart] = next
                        return@launch turnTab("task")
                    }
                    val ref = if (media == null) null else runCatching { JSONArray(decisions.call("board.mediaRefs", "[[$uri]]")).optJSONObject(0) }.getOrNull()
                    if (ref != null && media != null) media.show(listOf(media.previewing(ref)), 0) else outside.openUri(uri)
                }
            }
        }
    }
    viewing?.let { (set, at) -> media?.let { MediaOverlay(remember(set, at) { MediaWindow(set, at) }, it.attachments) { viewing = null } } }
    // The reply being written belongs to the page, not to the board's copy of the task, so it outlasts a trip to another
    // app, a reconnect, and Android ending the process meanwhile.
    var reply by rememberSaveable(PageSlots.of(key)) { mutableStateOf("") }
    // The heading, fetched on opening and again whenever the boards show its revision moved (an edit here or elsewhere).
    // By the task's current key K: one the dispatcher gave it an ID since the page opened reads under that.
    val boardRevision = link.task(k)?.optString("revision") ?: ""
    val fetched = link.headings[k]
    LaunchedEffect(k, boardRevision, link.headingSupported, link.status is LinkStatus.Linked) {
        if (fetched == null || (boardRevision.isNotEmpty() && fetched.optString("revision") != boardRevision)) link.fetchHeading(k)
    }
    val user = link.agents?.optString("user") ?: ""
    val roster = link.agents?.optJSONArray("roster").objects().mapNotNull { it.optJSONObject("card") }
    // Whose heading PAGE holds: the slot of the key it was read under (K), which follows that heading to a new ID.
    // The slot follows the key the fetched heading was read under.
    val readSlot = PageSlots.of(k)
    val pageSlot = remember { arrayOf(readSlot) }
    val page by produceState<JSONObject?>(tabs.page, readSlot, fetched?.optString("revision"), fetched?.optString("text")?.length, user, roster.toString(), link.agenda?.optString("today")) {
        val text = fetched?.optString("text") ?: ""
        // Not read yet under the key the page just moved to (the ID a reply gave it): the copy read under the old key,
        // the same heading, stands in until then, so Dialog keeps its entries and the reader's place instead of
        // falling back to the boards' copy and back. Another task's page never stands in.
        if (fetched == null && value != null && pageSlot[0] == readSlot) return@produceState
        pageSlot[0] = readSlot
        value = if (fetched == null || fetched.has("error") || text.isEmpty()) null else runCatching {
            // Its relative file: links start from its Org file's folder, which the read names (heading.mjs fromHeadingFile).
            decisions.callObject("heading.taskPage", text, user, JSONArray(roster), link.agenda?.optString("today") ?: "", fetched.optString("dir")).also { if (fetched.optBoolean("stale")) it.put("stale", true) }
        }.getOrNull()
    }
    androidx.compose.runtime.SideEffect { tabs.page = page }
    val pageNote = when {
        !link.headingSupported -> "unsupported"
        fetched?.has("error") == true -> "error: " + fetched.optString("error")
        else -> ""
    }
    // Each change is a step of the history, which back undoes (Acts.kt).
    val acts = LocalActs.current
    val change = { to: String, what: JSONObject, undo: JSONObject? -> if (acts != null) acts.edit(to, what, undo) else { link.editTask(to, what, undo); Unit } }
    CompositionLocalProvider(LocalTaskMedia provides media, LocalReader provides link, LocalUriHandler provides open) { TaskSheet(
        d = d, page = page, pageNote = pageNote, gone = link.task(key) == null, colours = colours,
        agents = dispatch?.optJSONArray("agents").strings().ifEmpty { listOf("pi", "claude") },
        clankers = recruits(link.agents, dispatch?.optJSONArray("hosts").strings() ?: emptyList()),
        hosts = dispatch?.optJSONArray("hosts").strings(), defaultHost = dispatch?.optString("host") ?: "",
        notice = if (noticeKey == key || noticeKey == k) noticeText else "", canUndo = link.taskUndo != null,
        readOnly = link.status !is LinkStatus.Linked,
        reply = reply, onReply = { reply = it },
        tabs = tabs, foreground = foreground,
        reading = if (docAt == null || nav == null) null else Reading(
            trail = trail, link = docAt.optString("link"),
            page = if (docReply?.has("error") == true) null else docPages[docAt.optString("link")]?.second, line = docReply?.has("line") == true,
            note = when {
                docReply == null && docAt.optString("link") !in docPages -> if (link.status is LinkStatus.Linked) "Reading it…" else "Reading it needs a connection."
                docReply?.has("error") == true -> "Couldn't read it: " + docReply.optString("error")
                else -> ""
            },
            backTo = if (docs.size > 1) docs[docs.size - 2].optString("link").let { l -> docPages[l]?.second?.optString("title") ?: Trail.name(l) } else (d?.optString("title") ?: ""),
            back = {
                val from = Trail.from(trail)
                val up = Trail.back(trail)
                if (up.isEmpty()) { nav.parts.remove(docsPart); turnTab(from) } else nav.parts[docsPart] = up
            },
            home = if (docs.size > 1) ({ nav.parts.remove(docsPart) }) else null,
            task = docReply?.optString("task")?.takeIf { it.isNotEmpty() }?.let { to -> { outside.openUri(to) } },
            editor = docReply?.optString("edit")?.takeIf { it.isNotEmpty() }?.let { to -> { if (!link.editInTerminal(to)) outside.openUri(to) } },
        ),
        from = from, revision = fetched?.optString("revision") ?: "", onFlip = onFlip, home = home,
        watched = link.watchHeld[k] ?: (d?.optString("id")?.let { it.isNotEmpty() && it in link.watchedIds } ?: false), hasNext = hasNext,
        snoozed = link.agents?.optJSONArray("snoozed").strings().contains(k),
        // Its view, when moved from the one it opened on, is part of the place (Nav.kt, VIEW_PART): a step back or
        // forward through history turns it too (Jon, 2026-12-11).
        shownView = LocalNav.current?.takeIf { viewPart.isNotEmpty() }?.parts?.get(viewPart) ?: "",
        onView = LocalNav.current?.takeIf { viewPart.isNotEmpty() }?.let { nav -> { v: String -> if (v.isEmpty()) nav.parts.remove(viewPart) else nav.parts[viewPart] = v } } ?: { _: String -> },
        actions = TaskSheetActions(
            edit = { _, what, undo -> change(k, what, undo) },
            undo = { link.taskUndo?.let { change(k, it, null) } },
            project = onProject,
            open = { open.openUri(it) },
            editor = { if (!link.editInTerminal(it)) open.openUri(it) },
            watch = { on -> if (acts != null) acts.watch(k, on) else link.watchTask(k, on) },
            // The next review or question in needs you, as the floor shows it, opens over this one and joins the open list.
            nextNeed = {
                val agents = link.agents
                if (agents != null) scope.launch {
                    val next = runCatching {
                        val view = decisions.agentsView(agents, System.currentTimeMillis(), link.agenda?.optString("today") ?: "", agents.optString("user"), link.pending)
                        org.json.JSONTokener(decisions.call("board.nextNeed", view, k)).nextValue() as? String
                    }.getOrNull().orEmpty()
                    if (next.isNotEmpty() && link.task(next) != null) {
                        taskbar.open(next, "floorTask", "needs")
                        link.markSeen(next)
                    }
                }
            },
            snooze = if (link.snoozeSupported) { until -> if (acts != null) acts.edit(k, JSONObject().put("action", "snooze").put("until", until)) else { link.snoozeTask(k, until); Unit } } else null,
            // Done & next: DONE, then the next open task, or with none the sheet goes;
            // DoneFlash says what closed, with undo.
            done = { undo, title ->
                change(k, JSONObject().put("action", "state").put("state", "DONE"), undo)
                link.doneFlash = JSONObject().put("key", k).put("title", title).put("at", System.currentTimeMillis()).apply { if (undo != null) put("undo", undo) }
                // The stamp is seen to land before the task goes; the task is done either way.
                scope.launch {
                    if (android.animation.ValueAnimator.areAnimatorsEnabled()) kotlinx.coroutines.delay(STAMP_MS)
                    if (!onFlip(1)) hold?.dismiss?.invoke()
                }
            },
            threads = Threads(
                supported = { link.threadSupported },
                of = { link.threads[it] },
                fetch = { link.fetchThread(it) },
                activity = { link.activities[it] },
                poll = { link.fetchActivity(it) },
                live = { s, activity, sentAt -> JSONObject(decisions.call("board.liveShow", s, activity, sentAt, System.currentTimeMillis())) },
                say = { t, text, files, done -> link.sayTo(t, text, files, done) },
                suggests = { link.suggestsSessions && link.status is LinkStatus.Linked },
                suggest = link::suggest,
                unsuggested = { link.toast("no suggestions just now") },
                // With its middle's fold (board.mjs threadFold), as the desktop draws it.
                rows = { t, opened, hold, lined -> JSONObject(decisions.call("board.threadRows", t, System.currentTimeMillis(), 400, lined)).let { r -> r.put("fold", JSONObject(decisions.call("board.threadFold", r.optJSONArray("rows") ?: org.json.JSONArray(), opened, hold))) } },
            ),
        ),
        modifier = modifier,
    ) }
}

/** One client for every page's media: it keeps its connections between them. */
internal val mediaClient by lazy { okhttp3.OkHttpClient() }

/** The boards' side margins inside their pages; a sheet spans the page, edge to edge. */
val BoardMargin = 16.dp

/** The projects board's sections, left to right, each a page of the pager right of the strip; agenda, beside it, is the default. */

/** The floor's pages of the pager (Conversation.kt): one, its lenses switched in its masthead (FloorLenses). */
val AgentsSections = listOf("floor")

@Composable
internal fun AgentsBoard(link: Link, decisions: Decisions, palette: Style.Palette, section: String, modifier: Modifier = Modifier, swipe: BarSwipe = rememberBarSwipe(), query: String = "", enter: Int = 0, active: Boolean = true) {
    CompositionLocalProvider(LocalPalette provides palette) {
        FloorPage(link, decisions, modifier, swipe, query, enter, active)
    }
}

/** Shared agentsView provided once per pager so Floor, Desk, and Terminal do not compute 3 duplicate views. */
internal class SharedAgentsView(val view: JSONObject?)
internal val LocalAgentsView = androidx.compose.runtime.compositionLocalOf<SharedAgentsView?> { null }

/** Only the fields deskView reads from `agents` so unrelated 15s worker/host churn does not rebuild Desk. */
internal fun deskAgentsOf(agents: JSONObject?): JSONObject? {
    if (agents == null) return null
    val workers = JSONArray()
    val raw = agents.optJSONArray("workers")
    if (raw != null) for (i in 0 until raw.length()) {
        val w = raw.optJSONObject(i) ?: continue
        val taskKey = w.optString("taskKey")
        if (taskKey.isNotEmpty() && w.optString("status") == "working") {
            workers.put(JSONObject().put("taskKey", taskKey).put("agent", w.optString("agent")).put("status", "working"))
        }
    }
    return JSONObject()
        .put("workers", workers)
        .put("snoozed", agents.optJSONArray("snoozed") ?: JSONArray())
        .put("reviewing", agents.optJSONArray("reviewing") ?: JSONArray())
}

/** The agents board as board.mjs agentsView shapes it, moving with the minute. */
@Composable
internal fun rememberAgentsView(link: Link, decisions: Decisions): JSONObject? {
    val shared = LocalAgentsView.current
    if (shared != null) return shared.view
    return computeAgentsView(link, decisions)
}

@Composable
internal fun computeAgentsView(link: Link, decisions: Decisions): JSONObject? {
    LaunchedEffect(Unit) { link.wantBoards() }
    val now = minute()
    val view by produceState<JSONObject?>(null, link.agents, link.agenda?.optString("today"), now, link.pending, link.status is LinkStatus.Linked) {
        val agents = link.agents
        value = if (agents == null) null else runCatching {
            decisions.agentsView(agents, if (link.status is LinkStatus.Linked) now else link.agentsFetchedAt, link.agenda?.optString("today") ?: "", agents.optString("user"), link.pending, link.status is LinkStatus.Linked, System.currentTimeMillis())
        }.getOrNull()
    }
    return view
}

/** The top of an agents page: nothing once the board has come, the sections being named in the bar below. */
@Composable
private fun AgentsWaiting(link: Link, v: JSONObject?) {
    val p = LocalPalette.current
    val label = when {
        link.status is LinkStatus.Linked -> if (v == null) "asking hc…" else ""
        link.agentsFetchedAt > 0 -> "Last activity as of ${asOf(link.agentsFetchedAt)} · actions need a connection"
        else -> "Nothing saved for the floor"
    }
    if (label.isNotEmpty()) Text(label, Modifier.padding(top = 6.dp), style = p.type.meta.copy(color = p.muted))
}

/** What a sheet shows: KEY while it is open, else the last one, so the sheet keeps its page while it slides away. */
@Composable
internal fun keptWhileClosing(key: String): String {
    var last by remember { mutableStateOf(key) }
    SideEffect { if (key.isNotEmpty()) last = key }
    return key.ifEmpty { last }
}

/**
 * The floor (Jon's redesign of 2026-12-09), as desktop/AgentsBoard.qml draws it from board.mjs agentsView: its name and
 * summary with its lenses, capacity, activity and clankers, switched in its masthead as the desk switches its own; the patrol rail of
 * clankers, fixed over both; then activity (what needs the user, the sessions at work as tiles, the resting ones, what
 * was reported today and what is under agent review) or the clankers' grid, or capacity (each harness's
 * accounts, and the hosts). A task, a clanker or a host opens in a sheet over it.
 */
@Composable
private fun FloorPage(link: Link, decisions: Decisions, modifier: Modifier, swipe: BarSwipe, query: String, enter: Int, active: Boolean) {
    val p = LocalPalette.current
    val v = rememberAgentsView(link, decisions)
    val colours = rememberColours(decisions)
    val open = LocalUriHandler.current
    val linked = link.status is LinkStatus.Linked
    // The lens and the open sheet are parts of the screen's place (Nav.kt), so back and forward put them back.
    val nav = LocalNav.current ?: remember { Nav() }
    var lens by nav.part("floor", "activity")
    var openSections by rememberSaveable { mutableStateOf("needs,working,reviewing,recent") }
    fun sectionOpen(id: String) = hasToken(openSections, id)
    fun toggleSection(id: String) { openSections = toggleToken(openSections, id) }
    // Snooze or wake a task, as its page would: through the acts, so the window's history can put a snooze back.
    val acts = LocalActs.current
    val snoozeTask: (String, String) -> Unit = { task, until -> val change = org.json.JSONObject().put("action", "snooze").put("until", until); if (acts != null) acts.edit(task, change) else link.snoozeTask(task, until) }
    // The task sheet.
    val taskbar = LocalTaskbar.current
    // The clanker sheet: a card, a new one ("+"), or a clone of CLONEOF.
    var clankerSlug by nav.part("floorClanker")
    var clankerCreating by nav.flag("floorNew")
    var clankerEditing by rememberSaveable { mutableStateOf(false) }
    var cloneOf by rememberSaveable { mutableStateOf("") }
    var clankerStarting by rememberSaveable { mutableStateOf(false) }
    val closeClanker = { clankerCreating = false; clankerEditing = false; clankerSlug = ""; cloneOf = "" }
    // The host sheet, and the harness being started from it.
    var hostKey by nav.part("floorHost")
    var starting by rememberSaveable { mutableStateOf("") }
    // An account tapped on the clankers lens ("claude|claude2|work"), and the host picked for it: its sheet asks for the
    // host, then the folder (Jon, 2026-12-19).
    var accountPick by nav.part("floorAccount")
    var accountHost by rememberSaveable { mutableStateOf("") }
    val closeAll = { closeClanker(); hostKey = ""; starting = ""; accountPick = ""; accountHost = "" }
    // The Floor tab tapped again: back to activity, sheets away.
    // June's page asked for a task she follows (Link.openAgents): its page, when the board has it.
    LaunchedEffect(link.requested) {
        link.requested?.takeIf { it.first == "agents" && it.second.isNotEmpty() }?.let { (_, key) ->
            if (link.task(key) != null) taskbar.open(key, "floorTask", "reply")
            link.requested = null
        }
    }
    var seenClankerDone by remember { mutableStateOf(link.clankerDone.first) }
    LaunchedEffect(link.clankerDone) {
        val (seq, slug) = link.clankerDone
        if (seq != seenClankerDone) {
            seenClankerDone = seq
            clankerCreating = false
            clankerEditing = false
            cloneOf = ""
            clankerSlug = slug
        }
    }
    LaunchedEffect(hostKey) { if (hostKey.isEmpty()) starting = "" }
    val clankerOpen = clankerCreating || clankerSlug.isNotEmpty()
    LaunchedEffect(clankerOpen) { if (!clankerOpen) clankerStarting = false }
    // A row with a task opens its page; one without opens where it can.
    fun addToBar(row: JSONObject): (() -> Unit)? = row.optString("task")
        .takeIf { it.isNotEmpty() && link.task(it) != null }?.let { key -> { taskbar.addMinimized(key, "floorTask") } }
    val show: (String, String) -> Unit = { task, target ->
        if (task.isNotEmpty() && link.task(task) != null) {
            taskbar.open(task, "floorTask", if (LastViews[task] != null) "reopen" else "")
            // Opening a page counts as seeing a task's review or question, on every device.
            if (v?.optJSONArray("needs").objects().any { it.optString("task") == task && it.optString("kind") != "blocked" }) link.markSeen(task)
        } else if (target.isNotEmpty() && target != "null") open.openUri(target)
    }
    // A session opens in its terminal: by its Herdr link, else by its host and terminal (the user's own sessions have
    // no link), else its task.
    val visit: (JSONObject) -> Unit = { w ->
        val target = w.optString("link")
        when {
            target.isNotEmpty() && target != "null" -> open.openUri(target)
            w.optString("terminal").isNotEmpty() -> link.openTerminal(TerminalTarget(w.optString("host"), w.optString("terminal")))
            else -> show(w.optString("task"), "")
        }
    }
    // A head on the rail: one asking about a task opens the task; any other its session.
    val pickHead: (JSONObject) -> Unit = { h -> if (h.optString("mood") == "alert" && h.optString("task").isNotEmpty() && h.optString("mark") != "!") show(h.optString("task"), h.optString("link")) else visit(h) }
    val openClanker: (String) -> Unit = { slug -> hostKey = ""; clankerCreating = false; clankerEditing = false; cloneOf = ""; clankerSlug = slug }
    val build = { hostKey = ""; clankerSlug = ""; cloneOf = ""; clankerCreating = true; clankerEditing = true }
    val clone: (String) -> Unit = { slug -> hostKey = ""; clankerSlug = ""; cloneOf = slug; clankerCreating = true; clankerEditing = true }
    val roster = v?.optJSONArray("roster").objects()
    val crew = v?.optJSONObject("crew")
    val needs = v?.optJSONArray("needs").objects()
    // The find in the bottom capsule (Conversation.kt), as the desktop's at the floor's bottom: what answers to its
    // words (board.mjs floorFind) in place of either lens. A session opens its task's floor (else its terminal), a clanker its card, a host its
    // sheet, a task its page; the keyboard's search key (ENTER) opens the one found, or with several puts the keyboard
    // away so they can be chosen (Jon, 2026-12-10, as the desktop's Return hands the keys to them).
    val searching = query.isNotBlank()
    val found by produceState(emptyList<JSONObject>(), v, query) {
        value = if (!searching || v == null) emptyList() else runCatching { org.json.JSONArray(decisions.call("board.floorFind", v, query)).objects() }.getOrDefault(emptyList())
    }
    val openFound: (JSONObject) -> Unit = { r ->
        when (r.optString("kind")) {
            // A session found opens its task's floor, where its words are (Jon, 2026-12-18); one with no task its terminal.
            "working" -> r.optString("task").takeIf { it.isNotEmpty() && link.task(it) != null }?.let { taskbar.open(it, "floorTask", "reply") } ?: visit(r)
            "clanker" -> openClanker(r.optString("slug"))
            "host" -> { closeClanker(); hostKey = r.optString("host") }
            else -> show(r.optString("task"), r.optString("link"))
        }
    }
    val keyboard = androidx.compose.ui.platform.LocalSoftwareKeyboardController.current
    val focus = androidx.compose.ui.platform.LocalFocusManager.current
    var seenEnter by remember { mutableStateOf(enter) }
    LaunchedEffect(enter) {
        if (enter == seenEnter) return@LaunchedEffect
        seenEnter = enter
        if (found.size == 1) openFound(found[0])
        if (found.isNotEmpty()) { keyboard?.hide(); focus.clearFocus() }
    }
    val landscape = LocalLandscape.current
    val patrol = remember { Patrol() }
    val floorAt = remember { arrayOfNulls<androidx.compose.ui.layout.LayoutCoordinates>(1) }
    Box(modifier.clipToBounds().onPlaced { floorAt[0] = it }) {
        Column(Modifier.fillMaxSize().padding(horizontal = BoardMargin)) {
            // The masthead: the floor's name and summary, and its lenses. Compact single-row in landscape.
            if (landscape) {
                Row(Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                    Row(Modifier.weight(1f).padding(end = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text((if (p.console) "$ " else "") + "floor", style = p.type.title.copy(color = p.pageInk), maxLines = 1)
                        val summary = v?.optString("summary") ?: ""
                        if (summary.isNotEmpty()) Text(summary, style = p.type.meta.copy(color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    LensSwitch(FloorLenses, FloorLenses.indexOf(lens), mapOf(FloorLenses.indexOf("activity") to needs.size), swipe = swipe) { i ->
                        if (FloorLenses[i] == lens) closeAll() else { closeAll(); lens = FloorLenses[i] }
                    }
                }
            } else {
                Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.Bottom) {
                    Column(Modifier.weight(1f).padding(end = 8.dp)) {
                        Text((if (p.console) "$ " else "") + "floor", style = p.type.masthead.copy(color = p.pageInk), maxLines = 1, softWrap = false)
                        val summary = v?.optString("summary") ?: ""
                        if (summary.isNotEmpty()) FitLine(listOf(summary, v?.optString("brief") ?: "").map { androidx.compose.ui.text.AnnotatedString(it) }, p.type.meta.copy(color = p.muted))
                    }
                    LensSwitch(FloorLenses, FloorLenses.indexOf(lens), mapOf(FloorLenses.indexOf("activity") to needs.size), swipe = swipe) { i ->
                        if (FloorLenses[i] == lens) closeAll() else { closeAll(); lens = FloorLenses[i] }
                    }
                }
            }
            AgentsWaiting(link, v)
            if (!landscape && v != null && colours != null) Box(Modifier.padding(top = 6.dp)) { FloorRail(v.optJSONObject("rail"), colours, pickHead, active = active, patrol = patrol) }
            // From edge to edge, as the desk's, or the cards' shadows are cut off at the margin.
            LensPages(FloorLenses, lens, swipe, Modifier.weight(1f).layout { page, limits ->
                val spare = BoardMargin.roundToPx()
                val wide = limits.maxWidth + 2 * spare
                val placed = page.measure(limits.copy(minWidth = wide, maxWidth = wide))
                layout(limits.maxWidth, placed.height) { placed.place(-spare, 0) }
            }) { shown, layer ->
            LazyColumn(layer.fillMaxSize().padding(horizontal = BoardMargin), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item { Spacer(Modifier.height(0.dp)) }
                if (landscape && v != null && colours != null && !searching) item(key = "rail") {
                    FloorRail(v.optJSONObject("rail"), colours, pickHead, active = active, patrol = patrol)
                }
                if (v != null && colours != null && searching) {
                    if (found.isEmpty()) item { Text("Nothing on the floor answers to that.", Modifier.padding(top = 2.dp), style = p.type.lettering.copy(color = p.muted)) }
                    for ((group, name) in listOf("sessions" to "TERMINALS", "clankers" to "CLANKERS", "hosts" to "HOSTS", "tasks" to "TODAY'S TASKS")) {
                        val rows = found.filter { it.optString("group") == group }
                        if (rows.isEmpty()) continue
                        item(key = "found|$group") { SectionRule("$name · ${rows.size}") }
                        item(key = "found|$group|rows") {
                            Pad {
                                rows.forEachIndexed { i, r ->
                                    val harness = r.optString("harness")
                                    PadRow(
                                        r.optString("title"), r.optString("meta"), stamp = r.optString("stamp"), quote = r.optString("quote"), first = i == 0,
                                        addToBar = addToBar(r),
                                        art = if (harness.isEmpty()) null else ({ Clanker(harness, colours, 24, claws = false, mood = r.optString("mood")) }),
                                    ) { openFound(r) }
                                }
                            }
                        }
                    }
                }
                if (v != null && colours != null && !searching && shown == "activity") {
                    if (needs.isNotEmpty()) item(key = "rule|needs") { SectionRule("NEEDS YOU · ${needs.size}", alert = true, expanded = sectionOpen("needs"), onClick = { toggleSection("needs") }) }
                    else item(key = "quiet") { Dozing("Nothing needs you.", colours, Modifier.padding(top = 2.dp)) }
                    if (sectionOpen("needs")) for (n in needs) item(key = "need|" + n.optString("key")) { Box(settles()) { NeedCard(n, colours, { show(n.optString("task"), ""); taskbar.current?.from = "needs" }, if (link.answerSupported) link::answerDialog else null, if (link.snoozeSupported) { until -> snoozeTask(n.optString("task"), until) } else null, patrol) { url -> open.openUri(url) } } }
                    // What the user put off: each comes back to needs you at its time, or sooner with a new report or question.
                    val snoozed = v.optJSONArray("snoozed").objects()
                    if (snoozed.isNotEmpty()) item(key = "rule|snoozed") { Box(settles().zIndex(-1f)) { SectionRule("SNOOZED · ${snoozed.size}", expanded = sectionOpen("snoozed"), onClick = { toggleSection("snoozed") }) } }
                    if (sectionOpen("snoozed") && snoozed.isNotEmpty()) item(key = "snoozed") {
                        Box(settles()) { Pad {
                            snoozed.forEachIndexed { i, r -> key(r.optString("task"), r.optString("title")) {
                                PadRow(modifier = Modifier.glides(), title = r.optString("title"), meta = r.optString("meta"), stamp = r.optString("state"), first = i == 0, art = { Clanker(r.optString("harness"), colours, 24, claws = false, mood = "rest") },
                                    action = if (link.snoozeSupported) "Wake" else "", onAction = { snoozeTask(r.optString("task"), "none") }, addToBar = addToBar(r)) { show(r.optString("task"), r.optString("link")) }
                            } }
                        } }
                    }
                    val working = v.optJSONArray("working").objects()
                    if (working.isNotEmpty()) item(key = "rule|working") { Box(settles().zIndex(-1f)) { SectionRule("AT WORK · ${working.size}", expanded = sectionOpen("working"), onClick = { toggleSection("working") }) } }
                    if (sectionOpen("working")) for (w in working) item(key = "work|" + w.optString("key")) { Box(settles()) { WorkTile(w, colours, { visit(w) }) { show(w.optString("task"), "") } } }
                    val idle = v.optJSONArray("idle").objects()
                    if (idle.isNotEmpty()) item(key = "rule|idle") { Box(settles().zIndex(-1f)) { SectionRule("RESTING · ${idle.size}", expanded = sectionOpen("idle"), onClick = { toggleSection("idle") }) } }
                    if (sectionOpen("idle") && idle.isNotEmpty()) item(key = "idle") {
                        Box(settles()) { Pad {
                            idle.forEachIndexed { i, w -> key(w.optString("host"), w.optString("terminal"), w.optString("title")) {
                                PadRow(modifier = Modifier.glides(), title = w.optString("title"), meta = w.optString("where") + " · " + w.optString("waits").ifEmpty { w.optString("status") }, first = i == 0, art = { Clanker(w.optString("harness"), colours, 24, claws = false, mood = "rest") },
                                    action = if (link.settleSupported && w.optBoolean("settles")) "Settle" else "", onAction = { link.settleSession(w.optString("host"), w.optString("terminal")) },
                                    addToBar = addToBar(w), onClick = clickOf(w) { show(w.optString("task"), w.optString("link")) })
                            } }
                        } }
                    }
                    val recent = v.optJSONArray("recent").objects()
                    if (recent.isNotEmpty()) item(key = "rule|recent") { Box(settles().zIndex(-1f)) { SectionRule("LAST 24 HOURS · ${recent.size}", expanded = sectionOpen("recent"), onClick = { toggleSection("recent") }) } }
                    if (sectionOpen("recent") && recent.isNotEmpty()) item(key = "recent") {
                        Box(settles()) { Pad {
                            recent.take(6).forEachIndexed { i, r -> key(r.optString("task"), r.optString("title")) {
                                PadRow(modifier = Modifier.glides(), title = r.optString("title"), meta = r.optString("when").let { if (it.isEmpty()) "" else "$it ago" }, stamp = r.optString("state"), quote = r.optString("line"), first = i == 0, addToBar = addToBar(r)) { show(r.optString("task"), r.optString("link")) }
                            } }
                        } }
                    }
                    val reviewing = v.optJSONArray("reviewing").objects()
                    if (reviewing.isNotEmpty()) item(key = "rule|reviewing") { Box(settles().zIndex(-1f)) { SectionRule("IN AGENT REVIEW · ${reviewing.size}", expanded = sectionOpen("reviewing"), onClick = { toggleSection("reviewing") }) } }
                    if (sectionOpen("reviewing") && reviewing.isNotEmpty()) item(key = "reviewing") {
                        Box(settles()) { Pad { reviewing.forEachIndexed { i, r -> key(r.optString("task"), r.optString("title")) { PadRow(r.optString("title"), r.optString("who"), stamp = "LOOK", first = i == 0, addToBar = addToBar(r)) { show(r.optString("task"), r.optString("link")) } } } } }
                    }
                    val down = v.optJSONArray("down").strings()
                    if (down.isNotEmpty()) item { Text("Out of reach: " + down.joinToString(", "), style = p.type.meta.copy(color = p.muted)) }
                }
                if (v != null && colours != null && !searching && shown == "clankers") {
                    val clankers = crew?.optJSONArray("clankers").objects()
                    item {
                        SectionRule("CLANKERS · ${clankers.size}") { if (linked) PressTab("+ New", build, small = true) }
                    }
                    if (clankers.isEmpty()) item { Text("No clankers yet.", style = p.type.lettering.copy(color = p.muted)) }
                    else item(key = "grid") { ClankerGrid(clankers, colours) { c -> openClanker(c.optString("slug")) } }
                }
                if (v != null && colours != null && !searching && shown == "capacity") {
                    // A harness that spends another's accounts (board.mjs crewView repeats) is that one's row again: left out.
                    val accounts = crew?.optJSONArray("accounts").objects().filter { it.optString("repeats").isEmpty() }
                    if (accounts.isNotEmpty()) {
                        item { SectionRule("ACCOUNTS · WEEKLY QUOTA LEFT") }
                        item(key = "accounts") {
                            AccountsCard(accounts, colours, if (!linked) null else { harness, a ->
                                link.startNotice = ""
                                accountHost = ""
                                accountPick = listOf(harness, a.optString("account"), a.optString("label").ifEmpty { a.optString("account") }).joinToString("|")
                            })
                        }
                    }
                    val hosts = crew?.optJSONArray("hosts").objects()
                    item { SectionRule(crew?.optString("title")?.ifEmpty { null } ?: "HOSTS · ${hosts.size}") }
                    if (hosts.isEmpty()) item { Text("No hosts reported yet.", style = p.type.lettering.copy(color = p.muted)) }
                    for (h in hosts) item(key = "host|" + h.optString("host")) { HostCard(h, colours) { closeClanker(); hostKey = h.optString("host") } }
                    crew?.optJSONObject("fleet")?.let { fleet ->
                        item { SectionRule(fleet.optString("title")) }
                        item(key = "fleet") { FleetCard(fleet.optJSONArray("rows").objects()) }
                    }
                    val services = crew?.optJSONArray("services").objects()
                    if (services.isNotEmpty()) {
                        item { SectionRule("SERVICES") }
                        item(key = "services") { ServicesCard(services) }
                    }
                }
                item { Spacer(Modifier.height(16.dp)) }
            }
            }
        }
        if (colours != null && lens == "activity" && !searching) Messengers(patrol, needs, colours) { floorAt[0]?.takeIf { it.isAttached } }
        if (colours != null) {
            // The clanker sheet: its card, its form, or where it starts.
            val shownClanker = keptWhileClosing(if (clankerCreating) "+" else clankerSlug)
            DetailSheet(clankerOpen, closeClanker) {
                val creating = shownClanker == "+"
                val card = if (creating) null else roster.firstOrNull { it.optString("slug") == shownClanker }
                val template = if (creating && cloneOf.isNotEmpty()) roster.firstOrNull { it.optString("slug") == cloneOf } else null
                val amend = clankerEditing && !creating
                // While editing a card, Back returns to the card; otherwise it puts the sheet away.
                androidx.activity.compose.BackHandler(enabled = clankerOpen && amend) { clankerEditing = false }
                if (clankerStarting && card != null) {
                    StartPicker(link, "${card.optString("name")} on ${card.optString("host")}", v?.optJSONArray("places").strings(), { clankerStarting = false }) { dir ->
                        link.startAgent("", "", card.optString("slug"), dir)
                    }
                    return@DetailSheet
                }
                val orders = card?.optString("instructions") ?: ""
                val directives by produceState(emptyList<JSONObject>(), orders) {
                    value = if (orders.isBlank()) emptyList() else runCatching { org.json.JSONArray(decisions.call("heading.orgRows", orders)).objects() }.getOrDefault(emptyList())
                }
                LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (amend || (!clankerEditing && card != null)) item {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (amend) BackLink("card", { clankerEditing = false }, Modifier.weight(1f)) else Spacer(Modifier.weight(1f))
                            if (!clankerEditing && card != null && linked) {
                                PressTab("Clone", { clone(card.optString("slug")) }, small = true)
                                // A clanker at work is visited, in its terminal; an idle one is started somewhere first.
                                val at = card.optString("terminal")
                                if (at.contains('/')) PressTab("Open terminal", { link.openTerminal(TerminalTarget(at.substringBefore('/'), at.substringAfter('/'))) }, small = true)
                                else PressTab("Start", { link.startNotice = ""; clankerStarting = true }, small = true, enabled = card.optJSONArray("problems").strings().isEmpty())
                                PressTab("Edit card", { clankerEditing = true }, small = true)
                            }
                        }
                    }
                    item {
                        if (clankerEditing) EnlistForm(
                            card, v?.optJSONArray("clankerHosts").strings(), colours, link.clankerBusy, link.clankerNotice,
                            onSave = { e ->
                                val payload = JSONObject().put("action", "save").put("name", e.name).put("host", e.host).put("harness", e.harness)
                                    .put("model", e.model).put("effort", e.effort).put("instructions", e.instructions)
                                if (card != null) payload.put("original", card.optString("slug"))
                                link.editClankerCard(payload)
                            },
                            onDischarge = { card?.let { link.editClankerCard(JSONObject().put("action", "delete").put("slug", it.optString("slug"))) } },
                            template = template,
                        ) else if (card == null) Text("That clanker is gone.", style = p.type.lettering.copy(color = p.muted))
                        else EnlistmentCard(card, colours, directives, link.voice.cast?.takeIf { link.voice.castSupported }) { url -> open.openUri(url) }
                    }
                    item { Spacer(Modifier.height(16.dp)) }
                }
            }
            // The host sheet, its clankers as the crew grid's tiles.
            val hosts = v?.optJSONArray("hosts").objects()
            val shownHost = keptWhileClosing(hostKey)
            DetailSheet(hostKey.isNotEmpty(), { hostKey = "" }) {
                val h = hosts.firstOrNull { it.optString("host") == shownHost }
                val tiles = crew?.optJSONArray("clankers").objects().filter { it.optString("host") == shownHost }
                if (h == null) Text("That host is no longer on the board.", style = p.type.lettering.copy(color = p.muted))
                else if (starting.isNotEmpty()) StartPicker(link, "$starting on $shownHost", v?.optJSONArray("places").strings(), { starting = "" }) { dir -> link.startAgent(shownHost, starting, "", dir) }
                else HostDetail(h, colours, { url -> open.openUri(url) }, linked, tiles, { slug -> openClanker(slug) }) { harness -> link.startNotice = ""; starting = harness }
            }
            // The account sheet: which host, then where.
            val shownAccount = keptWhileClosing(accountPick).split("|")
            DetailSheet(accountPick.isNotEmpty(), { accountPick = ""; accountHost = "" }) {
                val harness = shownAccount.getOrElse(0) { "" }
                val label = shownAccount.getOrElse(2) { "" }
                val what = harness + if (label.isNotEmpty() && label != harness) " · $label" else ""
                if (accountHost.isEmpty()) HostPicker(what, crew?.optJSONArray("hosts").objects(), { accountPick = "" }) { accountHost = it }
                else StartPicker(link, "$what on $accountHost", v?.optJSONArray("places").strings(), { accountHost = "" }, { accountPick = ""; accountHost = "" }) { dir ->
                    link.startAgent(accountHost, harness, "", dir, shownAccount.getOrElse(1) { "" })
                }
            }
        }
    }
}

/**
 * Where to start WHAT ("pi on cog", "cid on cog"): home, for throwaways and chat; a folder where sessions work now
 * or a checkout (PLACES); or one typed in. A pick starts it, and its terminal opens on the Terminal page; until then the
 * picker says so, and says why if it could not.
 */
@Composable
private fun StartPicker(link: Link, what: String, places: List<String>, onBack: () -> Unit, onStarted: () -> Unit = onBack, onPick: (String) -> Unit) {
    val p = LocalPalette.current
    var typed by rememberSaveable(what) { mutableStateOf("") }
    // Once it has started, the picker's work is done.
    var asked by remember(what) { mutableStateOf(false) }
    LaunchedEffect(link.startBusy) { if (asked && !link.startBusy && link.startNotice.isEmpty()) onStarted() }
    val pick: (String) -> Unit = { dir -> if (!link.startBusy) { asked = true; onPick(dir) } }
    androidx.activity.compose.BackHandler(onBack = onBack)
    LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item { BackLink("back", onBack) }
        item {
            Column {
                Text("start $what", style = p.type.title.copy(color = p.pageInk))
                if (link.startBusy) Text("starting…", style = p.type.meta.copy(color = p.muted))
                if (link.startNotice.isNotEmpty()) Text(link.startNotice, style = p.type.meta.copy(color = p.accent, fontWeight = FontWeight.Bold))
            }
        }
        item { SectionRule("WHERE") }
        item(key = "places") {
            Pad {
                PadRow("home", "~ · for throwaways and chat", first = true) { pick("~") }
                for (place in places) PadRow(place.substringAfterLast('/'), place) { pick(place) }
            }
        }
        item {
            Row(Modifier.fillMaxWidth().inked(lift = 2.dp).padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                RuledField(typed, { typed = it }, "Another folder", Modifier.weight(1f), placeholder = "~/src/…", onDone = { if (typed.isNotBlank()) pick(typed) }, mono = true)
                PressTab("Go", { pick(typed) }, small = true, enabled = typed.isNotBlank() && !link.startBusy)
            }
        }
        item { Spacer(Modifier.height(16.dp)) }
    }
}

/**
 * + on the terminal page's list: a session started as from the floor, from a clanker (Boards' clankers lens) or from an account on a
 * host (its capacity lens), in the folder picked. One at work opens where it is. VIEW is the floor's (board.mjs agentsView).
 */
@Composable
internal fun StartSheet(link: Link, view: JSONObject?, colours: Colours, open: Boolean, done: () -> Unit) {
    val p = LocalPalette.current
    // What was picked: a clanker ("clanker|cid|Cid|kit"), or an account as the floor keeps it ("claude|claude2|work").
    var clanker by rememberSaveable { mutableStateOf("") }
    var account by rememberSaveable { mutableStateOf("") }
    var host by rememberSaveable { mutableStateOf("") }
    LaunchedEffect(open) { if (open) { clanker = ""; account = ""; host = "" } }
    val crew = view?.optJSONObject("crew")
    val places = view?.optJSONArray("places").strings()
    DetailSheet(open, done) {
        val card = view?.optJSONArray("roster").objects().firstOrNull { it.optString("slug") == clanker }
        val (harness, id, label) = account.split("|").let { Triple(it[0], it.getOrElse(1) { "" }, it.getOrElse(2) { "" }) }
        val what = harness + if (label.isNotEmpty() && label != harness) " · $label" else ""
        when {
            card != null -> StartPicker(link, "${card.optString("name")} on ${card.optString("host")}", places, { clanker = "" }, done) { dir -> link.startAgent("", "", clanker, dir) }
            account.isNotEmpty() && host.isEmpty() -> HostPicker(what, crew?.optJSONArray("hosts").objects(), { account = "" }) { host = it }
            account.isNotEmpty() -> StartPicker(link, "$what on $host", places, { host = "" }, done) { dir -> link.startAgent(host, harness, "", dir, id) }
            else -> LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item { Text("start a session", Modifier.padding(top = 12.dp), style = p.type.title.copy(color = p.pageInk)) }
                val clankers = crew?.optJSONArray("clankers").objects()
                if (clankers.isNotEmpty()) {
                    item { SectionRule("WITH A CLANKER") }
                    item(key = "clankers") {
                        ClankerGrid(clankers, colours) { c ->
                            val it = view?.optJSONArray("roster").objects().firstOrNull { r -> r.optString("slug") == c.optString("slug") }
                            val at = it?.optString("terminal").orEmpty()
                            val problems = it?.optJSONArray("problems").strings()
                            when {
                                at.contains('/') -> { done(); link.openTerminal(TerminalTarget(at.substringBefore('/'), at.substringAfter('/'))) }
                                problems.isNotEmpty() -> link.toast(problems.first())
                                else -> { link.startNotice = ""; clanker = c.optString("slug") }
                            }
                        }
                    }
                }
                val accounts = crew?.optJSONArray("accounts").objects().filter { it.optString("repeats").isEmpty() }
                if (accounts.isNotEmpty()) {
                    item { SectionRule("OR ON AN ACCOUNT · WEEKLY QUOTA LEFT") }
                    item(key = "accounts") {
                        AccountsCard(accounts, colours) { name, a ->
                            link.startNotice = ""
                            host = ""
                            account = listOf(name, a.optString("account"), a.optString("label").ifEmpty { a.optString("account") }).joinToString("|")
                        }
                    }
                }
                if (clankers.isEmpty() && accounts.isEmpty()) item { Text("The floor has not said who can work yet.", style = p.type.lettering.copy(color = p.muted)) }
                item { Spacer(Modifier.height(16.dp)) }
            }
        }
    }
}

/**
 * Which host to start WHAT on ("claude · work"), the first step after an account is tapped on the clankers lens; StartPicker
 * then asks where. A host that does not answer is listed but cannot be picked.
 */
@Composable
private fun HostPicker(what: String, hosts: List<JSONObject>, onBack: () -> Unit, onPick: (String) -> Unit) {
    val p = LocalPalette.current
    androidx.activity.compose.BackHandler(onBack = onBack)
    LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item { BackLink("back", onBack) }
        item { Text("start $what", style = p.type.title.copy(color = p.pageInk)) }
        item { SectionRule("ON") }
        if (hosts.isEmpty()) item { Text("No hosts reported yet.", style = p.type.lettering.copy(color = p.muted)) }
        else item(key = "hosts") {
            Pad {
                hosts.forEachIndexed { i, h ->
                    val ok = h.optBoolean("ok")
                    val meta = h.optString("state") + if (ok) " · " + h.optString("sessions") else ""
                    Box(Modifier.alpha(if (ok) 1f else 0.5f)) {
                        PadRow(h.optString("host"), meta, first = i == 0, onClick = if (ok) ({ onPick(h.optString("host")) }) else null)
                    }
                }
            }
        }
        item { Spacer(Modifier.height(16.dp)) }
    }
}

/** One host's page in its sheet: whether it answers and its load, its harnesses with the quota each would spend, its
 * sessions (each opens where it runs), and its clankers. */
@Composable
private fun HostDetail(h: JSONObject, colours: Colours, open: (String) -> Unit, linked: Boolean, tiles: List<JSONObject>, onClanker: (String) -> Unit, onStart: (String) -> Unit) {
    val p = LocalPalette.current
    val ok = h.optBoolean("ok")
    val sessions = h.optJSONArray("sessions").objects()
    val clankers = h.optJSONArray("clankers").strings()
    LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Column {
                Text(h.optString("host"), style = p.type.masthead.copy(color = p.pageInk))
                Text(if (ok) "online · ${h.optInt("working")} working" else "offline", style = p.type.meta.copy(color = if (ok) p.muted else p.tone("TODO")))
                val load = h.optString("loadText")
                if (load.isNotEmpty()) Text(load, style = p.type.number.copy(color = p.pageInk))
                val error = h.optString("error")
                if (error.isNotEmpty()) Text(error, style = p.type.meta.copy(color = p.muted), maxLines = 4, overflow = TextOverflow.Ellipsis)
            }
        }
        val harnesses = h.optJSONArray("harnesses").objects()
        if (harnesses.isNotEmpty()) {
            item { SectionRule("HARNESSES · ${harnesses.size}") }
            item(key = "harnesses") {
                Pad {
                    harnesses.forEachIndexed { i, x ->
                        if (i > 0) Box(Modifier.padding(horizontal = 12.dp).fillMaxWidth().height(1.dp).background(p.rule))
                        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 12.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                            Clanker(x.optString("clanker"), colours, 26, claws = false)
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                Text(x.optString("harness"), style = p.type.row.copy(color = p.surfaceInk))
                                EnergyGauge(x.optInt("batteryLevel", -1), x.optString("batteryTone", "unknown"), x.optString("gauge"))
                                val account = x.optString("batteryAccount")
                                // Its pool, level, reset and any wait in full: a narrow screen wraps it between phrases.
                                Text(x.optString("energyText").ifEmpty { "unknown" } + if (account.isNotEmpty()) " · $account" else "", style = p.type.meta.copy(color = p.surfaceMuted), maxLines = 6, overflow = TextOverflow.Ellipsis)
                            }
                            // A raw session of it here: not a clanker, the harness as typed in a new terminal.
                            PressTab("Start", { onStart(x.optString("harness")) }, small = true, enabled = linked)
                        }
                    }
                }
            }
        }
        item { SectionRule("TERMINALS · ${sessions.size}") }
        if (sessions.isEmpty()) item { Text(if (ok) "No sessions." else "Out of reach.", style = p.type.lettering.copy(color = p.muted)) }
        else item(key = "sessions") {
            Pad {
                sessions.forEachIndexed { i, w ->
                    PadRow(w.optString("title"), w.optString("where") + " · " + w.optString("status"), first = i == 0,
                        art = { Clanker(w.optString("harness"), colours, 26, claws = w.optString("status") == "working") },
                        onClick = w.optString("link").takeIf { it.isNotEmpty() && it != "null" }?.let { l -> { open(l) } })
                }
            }
        }
        item { SectionRule("CLANKERS · ${clankers.size}") }
        // As the crew grid draws them, each opening its card.
        if (tiles.isNotEmpty()) item(key = "tiles") { ClankerGrid(tiles, colours) { c -> onClanker(c.optString("slug")) } }
        else item { Text(clankers.joinToString(", ").ifEmpty { "None work here." }, style = p.type.lettering.copy(color = if (clankers.isEmpty()) p.muted else p.pageInk)) }
        item { Spacer(Modifier.height(16.dp)) }
    }
}

/**
 * The desk's lenses, left to right, as board.mjs deskView names them. They are tabs within the desk's one page of the
 * pager (Conversation.kt), so a swipe right from the desk reaches the Editor (Jon, 2026-12-10).
 */
val ProjectsSections = listOf("projects", "agenda", "tasks")
/** The pager pages the desk takes. */
const val DeskPages = 1
val ProjectsLabels = listOf("projects", "agenda", "states")

/**
 * The desk (the projects tab, Jon's redesign of 2026-12-09), as desktop/ProjectsBoard.qml draws it from board.mjs
 * deskView: its name and how many tasks are open and overdue, the lens switch, the lens's rail (the week, the open
 * states as keys, the areas) that filters its list, then its sections, or what the find field (in the bottom capsule,
 * Conversation.kt DeskField) turned up, with a row to capture the words as a TODO for June. ENTER counts the field's
 * Enter: it opens the first task found, or captures the words once the find has answered with nothing.
 */
@Composable
internal fun ProjectsBoard(
    link: Link, decisions: Decisions, palette: Style.Palette, section: String, modifier: Modifier = Modifier, swipe: BarSwipe = rememberBarSwipe(),
    query: String = "", enter: Int = 0, create: Int = 0, onLens: (Int) -> Unit = {}, onCaptured: () -> Unit = {},
) {
    CompositionLocalProvider(LocalPalette provides palette) { DeskPage(link, decisions, section, modifier, swipe, query, enter, create, onLens, onCaptured) }
}

@Composable
private fun DeskPage(link: Link, decisions: Decisions, lens: String, modifier: Modifier, swipe: BarSwipe, query: String, enter: Int, create: Int, onLens: (Int) -> Unit, onCaptured: () -> Unit) {
    val p = LocalPalette.current
    val context = androidx.compose.ui.platform.LocalContext.current
    LaunchedEffect(Unit) { link.wantBoards() }
    val colours = rememberColours(decisions)
    // The rail's pick and the open task are parts of the screen's place (Nav.kt); the lens is Conversation's.
    val nav = LocalNav.current ?: remember { Nav() }
    var day by nav.int("deskDay")
    var pickState by nav.part("deskState")
    var pickArea by nav.part("deskArea")
    var pickProject by nav.part("deskProject")
    var creatingTask by nav.flag("deskNew")
    var lastCreateFile by rememberSaveable { mutableStateOf("") }
    var createSeed by remember { mutableStateOf(JSONObject()) }
    var createSeq by remember { mutableStateOf(0) }
    val canCreate = link.createSupported && link.status is LinkStatus.Linked
    // Whether the agenda's needs-you list shows all of it, not only the newest few (board.mjs deskView needsAll).
    var needsAll by remember { mutableStateOf(false) }
    val user = link.agents?.optString("user") ?: ""
    val now = minute()
    val q = query.trim()
    // The archived or deleted tasks are asked for when picked, each time, so a restore or an archive elsewhere shows.
    LaunchedEffect(pickState, lens, link.status is LinkStatus.Linked) {
        if ((pickState == "ARCHIVED" || pickState == "TRASH") && lens == "tasks") link.fetchArchived(if (pickState == "TRASH") "trash" else "archive")
    }
    val deskAgentsKey = remember(link.agents) { deskAgentsOf(link.agents)?.toString().orEmpty() }
    val deskAgents = remember(deskAgentsKey) { deskAgentsKey.takeIf { it.isNotEmpty() }?.let(::JSONObject) }
    @Composable
    fun viewFor(lens: String): JSONObject? {
        val viewNow = if (lens == "agenda") 0L else now
        val view by produceState<JSONObject?>(null, link.agenda, link.pending, deskAgents, link.found, link.archived, link.archivedShelf, lens, day, pickState, pickArea, pickProject, q, viewNow, needsAll, canCreate) {
            val agenda = link.agenda
            val opts = JSONObject().put("lens", lens).put("day", day).put("state", pickState).put("area", pickArea).put("project", pickProject).put("query", q)
                .put("found", link.found ?: JSONObject.NULL).put("pending", link.pending).put("user", user).put("agents", deskAgents ?: JSONObject.NULL).put("now", if (viewNow == 0L) System.currentTimeMillis() else viewNow).put("needsAll", needsAll)
                .put("archived", link.archived ?: JSONObject.NULL).put("archive", link.archiveSupported)
                .put("trash", link.trashSupported).put("shelf", link.archivedShelf).put("canCreate", canCreate)
            value = if (agenda == null) null else runCatching { decisions.deskView(agenda, opts) }.getOrNull()
        }
        return view
    }
    val open = LocalUriHandler.current
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    val taskbar = LocalTaskbar.current
    val agentsView = rememberAgentsView(link, decisions)
    // The agenda widget or a reminder asked for this task's page; the agenda alone is Conversation.kt's to show.
    LaunchedEffect(link.requested) {
        link.requested?.takeIf { it.first == "projects" && it.second.isNotEmpty() }?.let { (_, key) ->
            taskbar.open(key, "deskTask")
            link.requested = null
        }
    }
    var seenCreated by remember { mutableStateOf(link.createDone.first) }
    LaunchedEffect(link.createDone) {
        val (seq, key) = link.createDone
        if (seq != seenCreated) {
            seenCreated = seq
            if (creatingTask && key.isNotEmpty()) {
                creatingTask = false
                taskbar.open(key, "deskTask")
            }
        }
    }
    val show: (JSONObject) -> Unit = { e ->
        val proj = e.optString("projectFile")
        val task = e.optString("task")
        when {
            proj.isNotEmpty() -> pickProject = proj
            task.isNotEmpty() && link.task(task) != null -> taskbar.open(task, "deskTask", if (LastViews[task] != null) "reopen" else "")
            else -> e.optString("link").takeIf { it.isNotEmpty() && it != "null" }?.let { open.openUri(it) }
        }
    }
    var currentView by remember { mutableStateOf<JSONObject?>(null) }
    val v = currentView
    val openCreate: () -> Unit = {
        if (canCreate) {
            val agenda = link.agenda
            scope.launch {
                val seed = runCatching { decisions.createDefaults(v, agenda, lastCreateFile) }.getOrDefault(JSONObject())
                createSeed = seed
                createSeq++
                link.clearCreateNotice()
                if (q.isNotEmpty()) onCaptured()
                creatingTask = true
            }
        }
    }
    var seenCreateTrigger by remember { mutableStateOf(create) }
    LaunchedEffect(create) {
        if (create != seenCreateTrigger) {
            seenCreateTrigger = create
            openCreate()
        }
    }
    // Kept for June with what the desk showed (board.mjs captureWhere); the field empties once it is kept.
    // One at a time, so a second tap before it is kept does not file it twice.
    var keeping by remember { mutableStateOf(false) }
    val capture: () -> Unit = capture@{
        val words = q
        if (words.isEmpty() || keeping) return@capture
        keeping = true
        val agenda = link.agenda
        scope.launch {
            val where = runCatching { decisions.captureWhere(v, agenda) }.getOrNull()?.takeIf { it.isNotEmpty() } ?: "the desk"
            Delivery.send(context, "capture", words, emptyList(), where = where) { error ->
                keeping = false
                android.widget.Toast.makeText(context, if (error == null) "Captured for June to file" else "Not saved on this phone: ${error.message}", android.widget.Toast.LENGTH_SHORT).show()
                if (error == null) onCaptured()
            }
        }
    }
    var seenEnter by remember { mutableStateOf(enter) }
    LaunchedEffect(enter) {
        if (enter == seenEnter) return@LaunchedEffect
        seenEnter = enter
        val first = v?.optJSONArray("sections").objects().flatMap { it.optJSONArray("rows").objects() }.firstOrNull()
        if (first != null) show(first) else if (v != null && v.optBoolean("searching") && !v.optBoolean("waiting")) capture()
    }
    fun pickRail(id: String) {
        val kind = id.substringBefore(':')
        val value = id.substringAfter(':')
        when (kind) {
            "day" -> day = if (day == value.toInt()) 0 else value.toInt()
            "key" -> pickState = if (pickState == value) "" else value
            "area" -> { pickProject = ""; pickArea = if (pickArea == value) "" else value }
            "needs" -> needsAll = !needsAll
        }
    }
    val landscape = LocalLandscape.current
    Box(modifier.clipToBounds()) {
    Column(Modifier.fillMaxSize()) {
        if (landscape) {
            Row(Modifier.fillMaxWidth().padding(horizontal = BoardMargin).padding(top = 4.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                Row(Modifier.weight(1f).padding(end = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text((if (p.console) "$ " else "") + "desk", style = p.type.title.copy(color = p.pageInk), maxLines = 1)
                    val s = v?.optJSONObject("summary")
                    if (s != null) Text(
                        androidx.compose.ui.text.buildAnnotatedString {
                            append("${s.optInt("open")} open")
                            if (s.optInt("overdue") > 0) withStyle(androidx.compose.ui.text.SpanStyle(color = p.accent, fontWeight = FontWeight.Bold)) { append(" · ${s.optInt("overdue")} overdue") }
                        },
                        style = p.type.meta.copy(color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                }
                LensSwitch(ProjectsLabels, ProjectsSections.indexOf(lens), swipe = swipe, onPick = onLens)
            }
        } else {
            Row(Modifier.fillMaxWidth().padding(horizontal = BoardMargin).padding(top = 8.dp), verticalAlignment = Alignment.Bottom) {
                Column(Modifier.weight(1f).padding(end = 8.dp)) {
                    Text((if (p.console) "$ " else "") + "desk", style = p.type.masthead.copy(color = p.pageInk), maxLines = 1, softWrap = false)
                    val s = v?.optJSONObject("summary")
                    // What is overdue alone, where both do not fit.
                    if (s != null) {
                        val late = androidx.compose.ui.text.buildAnnotatedString {
                            if (s.optInt("overdue") > 0) withStyle(androidx.compose.ui.text.SpanStyle(color = p.accent, fontWeight = FontWeight.Bold)) { append("${s.optInt("overdue")} overdue") }
                        }
                        val open = androidx.compose.ui.text.AnnotatedString("${s.optInt("open")} open")
                        FitLine(if (late.isEmpty()) listOf(open) else listOf(open + androidx.compose.ui.text.AnnotatedString(" · ") + late, late), p.type.meta.copy(color = p.muted))
                    }
                }
                LensSwitch(ProjectsLabels, ProjectsSections.indexOf(lens), swipe = swipe, onPick = onLens)
            }
        }
        val label = when {
            link.status is LinkStatus.Linked -> if (v == null) "asking Emacs…" else ""
            link.agendaFetchedAt > 0 -> "Agenda as of ${asOf(link.agendaFetchedAt)} · changes need a connection"
            else -> "No agenda saved"
        }
        if (label.isNotEmpty()) Text(label, Modifier.padding(horizontal = BoardMargin).padding(top = 6.dp), style = p.type.meta.copy(color = p.muted))
        LensPages(ProjectsSections, lens, swipe, Modifier.weight(1f).fillMaxWidth().padding(top = if (landscape) 2.dp else 10.dp)) { shown, layer ->
            val v = viewFor(shown)
            if (shown == lens && (v != null || link.agenda == null)) androidx.compose.runtime.SideEffect { currentView = v }
            LazyColumn(layer.fillMaxSize().padding(horizontal = BoardMargin), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (v != null && colours != null) {
                    val rail = v.optJSONArray("rail").objects()
                    if (rail.isNotEmpty()) item(key = "rail") { DeskRail(rail) { pickRail(it) } }
                    val proj = v.optJSONObject("project")
                    if (proj != null && !v.optBoolean("searching")) {
                        item(key = "projectHeader") {
                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                                    BackLink("projects", { pickProject = "" })
                                    PressTab("Editor", { open.openUri(proj.optString("link")) }, small = true)
                                }
                                Column {
                                    Text(proj.optString("title"), style = p.type.title.copy(color = p.pageInk), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text(proj.optString("file"), style = p.type.meta.copy(color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                            }
                        }
                        if (v.optJSONArray("sections").objects().isEmpty()) {
                            item(key = "projectEmpty") { Box(settles()) { Dozing("No open tasks in this project.", colours) } }
                        }
                    }
                    for (sec in v.optJSONArray("sections").objects()) {
                        val id = sec.optString("id")
                        val more = sec.optString("more")
                        val pick = sec.optString("pick")
                        item(key = "s|$id") {
                            Box(settles().zIndex(-1f)) { SectionRule(sec.optString("label"), alert = sec.optBoolean("alert")) {
                                if (more.isNotEmpty()) Text(
                                    more, Modifier.then(if (pick.isNotEmpty()) Modifier.heightIn(min = 40.dp).clickable { pickRail(pick) }.padding(start = 8.dp, top = 10.dp, bottom = 10.dp) else Modifier.padding(start = 8.dp)),
                                    style = p.type.meta.copy(color = if (pick.isNotEmpty()) p.pageInk else p.muted),
                                )
                            } }
                        }
                        val rows = sec.optJSONArray("rows").objects()
                        if (rows.isNotEmpty()) item(key = "r|$id") {
                            Box(settles()) { Pad {
                                rows.forEachIndexed { i, e -> key(e.optString("task"), e.optString("title"), e.optString("lead")) {
                                    val harness = e.optString("harness")
                                    val restore = e.optJSONObject("restore")
                                    PadRow(
                                        // Times go to the right end, so every row's key lines up at the left (Jon, 2026-12-10).
                                        title = e.optString("title"), meta = e.optString("meta"), modifier = Modifier.glides(), trail = e.optString("lead"),
                                        stamp = e.optString("state"), stateKey = e.optBoolean("showKey"), working = e.optBoolean("working"), overdue = e.optBoolean("overdue"), first = i == 0,
                                        art = if (harness.isNotEmpty()) ({ Clanker(harness, colours, size = 24, claws = false) }) else null,
                                        addToBar = e.optString("task").takeIf { it.isNotEmpty() && link.task(it) != null }?.let { key -> { taskbar.addMinimized(key, "deskTask") } },
                                        action = if (restore != null) "restore" else "",
                                        onAction = restore?.let { r -> { link.restoreTask(r.optString("file"), r.optString("heading")) } },
                                    ) { show(e) }
                                } }
                            } }
                        }
                    }
                    // While finding: create by hand with the words as title, or capture for June.
                    if (v.optBoolean("searching") && !v.optBoolean("waiting") && canCreate) item(key = "create") {
                        Box(
                            Modifier.fillMaxWidth().heightIn(min = 48.dp).semantics { role = Role.Button }.clickable(onClick = openCreate)
                                .border(1.5.dp, p.line, RoundedCornerShape(if (p.console) 0.dp else 10.dp)).padding(horizontal = 14.dp, vertical = 12.dp),
                        ) { Text("+ new task “$q”", style = p.type.row.copy(color = p.pageInk), maxLines = 2, overflow = TextOverflow.Ellipsis) }
                    }
                    if (v.optBoolean("searching") && !v.optBoolean("waiting")) item(key = "capture") {
                        Box(
                            Modifier.fillMaxWidth().heightIn(min = 48.dp).semantics { role = Role.Button }.clickable(onClick = capture)
                                .dashedBorder(p.line, if (p.console) 0.dp else 10.dp).padding(horizontal = 14.dp, vertical = 12.dp),
                        ) { Text("+ capture “$q”", style = p.type.row.copy(color = p.pageInk), maxLines = 2, overflow = TextOverflow.Ellipsis) }
                    }
                }
                item { Spacer(Modifier.height(16.dp)) }
            }
        }
    }
    if (colours != null) {
        DetailSheet(creatingTask, { creatingTask = false }) {
            TaskCreateSheet(
                seed = createSeed,
                seedKey = createSeq,
                link = link,
                decisions = decisions,
                roster = agentsView?.optJSONArray("roster").objects(),
                colours = colours,
                onBack = { creatingTask = false },
                onCreate = { spec ->
                    lastCreateFile = spec.optString("file")
                    link.createTask(spec)
                },
            )
        }
    }
    }
}

/**
 * New task form sheet over the desk (mirroring desktop/TaskCreate.qml): state key, title, searchable writable project
 * file picker, optional clanker/harness assignment (implying AUTO), and optional Scheduled / Deadline via WhenDialogs.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TaskCreateSheet(
    seed: JSONObject,
    seedKey: Int,
    link: Link,
    decisions: Decisions,
    roster: List<JSONObject>,
    colours: Colours,
    onBack: () -> Unit,
    onCreate: (JSONObject) -> Unit,
) {
    val p = LocalPalette.current
    var fFile by remember(seedKey) { mutableStateOf(seed.optString("file")) }
    var fState by remember(seedKey) { mutableStateOf(seed.optString("state").ifEmpty { "TODO" }) }
    var fTitle by remember(seedKey) { mutableStateOf(seed.optString("title")) }
    var fScheduled by remember(seedKey) { mutableStateOf(seed.optString("scheduled")) }
    var fDeadline by remember(seedKey) { mutableStateOf(seed.optString("deadline")) }
    var fAgent by remember(seedKey) { mutableStateOf(seed.optString("agent")) }
    var fHost by remember(seedKey) { mutableStateOf(seed.optString("host")) }
    var stateOpen by remember(seedKey) { mutableStateOf(false) }
    var fileOpen by remember(seedKey) { mutableStateOf(false) }
    var assignOpen by remember(seedKey) { mutableStateOf(false) }
    var picking by remember(seedKey) { mutableStateOf("") }
    var fileQuery by remember(seedKey) { mutableStateOf("") }

    val agenda = link.agenda
    val today = agenda?.optString("today") ?: ""
    val dispatch = link.agents?.optJSONObject("dispatch")
    val dispatchHosts = dispatch?.optJSONArray("hosts").strings()
    val defaultHost = dispatch?.optString("host").orEmpty().ifEmpty { dispatchHosts.firstOrNull().orEmpty() }
    val bareAgents = dispatch?.optJSONArray("agents").strings().ifEmpty { listOf("pi", "claude") }
    val validClankers = remember(roster, dispatchHosts) {
        roster.filter { c ->
            c.optJSONArray("problems").strings().isEmpty() &&
                c.optString("host").isNotEmpty() &&
                (dispatchHosts.isEmpty() || c.optString("host") in dispatchHosts)
        }
    }
    data class Candidate(val agent: String, val name: String, val host: String, val fixed: Boolean, val harness: String)
    val candidates = remember(validClankers, bareAgents, defaultHost) {
        validClankers.map { c ->
            Candidate(c.optString("slug"), c.optString("name"), c.optString("host"), true, c.optString("clanker").ifEmpty { c.optString("harness") })
        } + bareAgents.map { a -> Candidate(a, a, defaultHost, false, a) }
    }
    val selectedCand = candidates.firstOrNull { it.agent == fAgent }
    val fileChoices by produceState(emptyList<JSONObject>(), agenda, fileQuery) {
        value = if (agenda == null) emptyList() else runCatching { JSONArray(decisions.call("board.createFiles", agenda, fileQuery)).objects() }.getOrDefault(emptyList())
    }
    val allFiles by produceState(emptyList<JSONObject>(), agenda) {
        value = if (agenda == null) emptyList() else runCatching { JSONArray(decisions.call("board.createFiles", agenda, "")).objects() }.getOrDefault(emptyList())
    }
    val selectedFileMeta = allFiles.firstOrNull { it.optString("file") == fFile }
    val canSubmit = fFile.isNotBlank() && fTitle.isNotBlank() && (fState != "AUTO" || (fAgent.isNotEmpty() && fHost.isNotEmpty()))

    fun closePanels() { stateOpen = false; fileOpen = false; assignOpen = false; picking = "" }
    fun submit() {
        if (!canSubmit || link.createBusy) return
        val spec = JSONObject().put("file", fFile.trim()).put("title", fTitle.trim()).put("state", fState)
        if (fScheduled.isNotEmpty()) spec.put("scheduled", fScheduled)
        if (fDeadline.isNotEmpty()) spec.put("deadline", fDeadline)
        if (fState == "AUTO") spec.put("agent", fAgent).put("host", fHost)
        onCreate(spec)
    }

    LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Column(Modifier.fillMaxWidth().inked(lift = 4.dp)) {
                Band("New task", "")
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Box(Modifier.clickable { val w = stateOpen; closePanels(); stateOpen = !w }) {
                        StateKey(fState, 36.dp, pressed = stateOpen)
                    }
                    RuledField(fTitle, { fTitle = it }, "Title", Modifier.weight(1f), placeholder = "What needs doing?", onDone = { submit() })
                }
                if (stateOpen) {
                    FlowRow(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (st in listOf("TODO", "HOLD", "WORK", "AUTO")) {
                            val on = fState == st
                            Row(
                                Modifier.clip(RoundedCornerShape(if (p.console) 0.dp else 8.dp))
                                    .background(if (on) p.chipFill else Color.Transparent)
                                    .border(if (on) 1.5.dp else 1.dp, if (on) p.tone(st) else p.rule, RoundedCornerShape(if (p.console) 0.dp else 8.dp))
                                    .clickable {
                                        fState = st
                                        stateOpen = false
                                        if (st == "AUTO") assignOpen = true else { fAgent = ""; fHost = ""; assignOpen = false }
                                    }
                                    .padding(horizontal = 8.dp, vertical = 5.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                StateKey(st, 22.dp, pressed = on)
                                Text(st, style = p.type.button.copy(color = p.surfaceInk))
                            }
                        }
                    }
                }
                Perforation()
                FieldRow("Project", onClick = { val w = fileOpen; closePanels(); fileOpen = !w }) {
                    Column {
                        Text(selectedFileMeta?.optString("title")?.ifEmpty { fFile } ?: fFile.ifEmpty { "Choose project…" }, style = p.type.value.copy(color = if (fFile.isNotEmpty()) p.surfaceInk else p.surfaceMuted), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (fFile.isNotEmpty()) Text(fFile, style = p.type.meta.copy(color = p.surfaceMuted), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                if (fileOpen) {
                    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        RuledField(fileQuery, { fileQuery = it }, "Filter", placeholder = "project or file path…", onDone = {
                            fileChoices.firstOrNull()?.let { fFile = it.optString("file"); fileOpen = false; fileQuery = "" }
                        })
                        if (fileChoices.isEmpty()) Text("No matching writable file.", style = p.type.meta.copy(color = p.surfaceMuted))
                        else Pad {
                            fileChoices.take(20).forEachIndexed { i, f ->
                                val openCount = f.optInt("open", 0)
                                val meta = f.optString("dir") + if (openCount > 0) " · $openCount open" else ""
                                PadRow(f.optString("title"), meta, first = i == 0) {
                                    fFile = f.optString("file")
                                    fileOpen = false
                                    fileQuery = ""
                                }
                            }
                        }
                    }
                }
                FieldRow("Assign", onClick = { val w = assignOpen; closePanels(); assignOpen = !w }) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (selectedCand != null) Clanker(selectedCand.harness, colours, 20, claws = false)
                        Text(
                            if (selectedCand != null) selectedCand.name + (if (fHost.isNotEmpty()) " on $fHost" else "") + " · AUTO" else "unassigned",
                            style = p.type.value.copy(color = if (selectedCand != null) p.surfaceInk else p.surfaceMuted),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                if (assignOpen) {
                    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            for (c in candidates) {
                                val on = fAgent == c.agent
                                Row(
                                    Modifier.clip(RoundedCornerShape(if (p.console) 0.dp else 15.dp))
                                        .background(if (on) p.chipFill else Color.Transparent)
                                        .border(if (on) 1.5.dp else 1.dp, if (on) p.here else p.rule, RoundedCornerShape(if (p.console) 0.dp else 15.dp))
                                        .clickable {
                                            fAgent = c.agent
                                            fHost = c.host.ifEmpty { defaultHost }
                                            fState = "AUTO"
                                            if (c.fixed) assignOpen = false
                                        }
                                        .padding(horizontal = 10.dp, vertical = 6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                                ) {
                                    Clanker(c.harness, colours, 18, claws = false)
                                    Text(c.name + if (c.fixed) " · ${c.host}" else "", style = p.type.button.copy(color = p.surfaceInk))
                                }
                            }
                            if (fAgent.isNotEmpty()) PressTab("Unassign", {
                                fAgent = ""; fHost = ""; if (fState == "AUTO") fState = "TODO"; assignOpen = false
                            }, kind = Press.Quiet, small = true)
                        }
                        if (selectedCand != null && !selectedCand.fixed && dispatchHosts.isNotEmpty()) {
                            Text("HOST", style = p.type.label.copy(color = p.surfaceMuted))
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                for (h in dispatchHosts) Stamp(h, p.line, on = fHost == h, tilt = 0f, onClick = { fHost = h; assignOpen = false })
                            }
                        }
                    }
                }
                FieldRow("Scheduled", onClick = { closePanels(); picking = "schedule" }) {
                    Text(fScheduled.ifEmpty { "none" }, style = p.type.value.copy(color = if (fScheduled.isNotEmpty()) p.surfaceInk else p.surfaceMuted))
                }
                FieldRow("Deadline", last = true, onClick = { closePanels(); picking = "deadline" }) {
                    Text(fDeadline.ifEmpty { "none" }, style = p.type.value.copy(color = if (fDeadline.isNotEmpty()) p.surfaceInk else p.surfaceMuted))
                }
            }
        }
        if (link.createBusy || link.createNotice.isNotEmpty()) {
            item {
                Text(
                    if (link.createBusy) "creating…" else link.createNotice,
                    style = p.type.meta.copy(color = if (link.createBusy) p.muted else p.accent, fontWeight = FontWeight.Bold),
                )
            }
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PressTab(if (fState == "AUTO") "Create & queue" else "Create", ::submit, kind = Press.Primary, enabled = canSubmit && !link.createBusy)
                PressTab("Cancel", onBack, kind = Press.Quiet, enabled = !link.createBusy)
            }
        }
        item { Spacer(Modifier.height(16.dp)) }
    }

    if (picking == "schedule" || picking == "deadline") {
        val current = if (picking == "deadline") fDeadline else fScheduled
        val start = JSONObject()
            .put("date", current.take(10).ifEmpty { today })
            .put("time", if (current.length > 10) current.drop(11).trim() else "")
        WhenDialogs(
            title = if (picking == "deadline") "Deadline" else "Scheduled",
            start = start,
            canClear = current.isNotEmpty(),
            onPicked = { whenStr ->
                if (picking == "deadline") fDeadline = whenStr else fScheduled = whenStr
                picking = ""
            },
            onClear = {
                if (picking == "deadline") fDeadline = "" else fScheduled = ""
                picking = ""
            },
            onDismiss = { picking = "" },
        )
    }
}

/**
 * The lens's rail (board.mjs deskView rail): the week's days with a dot per entry by state, the open states as keys
 * with their counts, or the areas with their project counts. The one picked is filled; picking it again lets go.
 */
@Composable
private fun DeskRail(cells: List<JSONObject>, onPick: (String) -> Unit) {
    val p = LocalPalette.current
    Column {
        Row(Modifier.fillMaxWidth().height(70.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            for (c in cells) {
                val on = c.optBoolean("on")
                val shape = if (p.console) androidx.compose.ui.graphics.RectangleShape else RoundedCornerShape(topStart = 10.dp, topEnd = 10.dp)
                Column(
                    Modifier.weight(1f).fillMaxSize().clip(shape).background(if (on) (if (p.console) p.pageInk.copy(alpha = 0.08f) else p.chipFill) else Color.Transparent)
                        .semantics { role = Role.Tab; selected = on }.clickable { onPick(c.optString("id")) }.padding(bottom = 7.dp),
                    horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp, Alignment.Bottom),
                ) {
                    when (c.optString("kind")) {
                        "key" -> {
                            // The count as a badge on the key's corner, as an app icon carries one (Jon, 2026-12-10).
                            Box {
                                StateKey(c.optString("state"), 26.dp, pressed = on)
                                val n = c.optString("big")
                                val round = RoundedCornerShape(if (p.console) 0.dp else 8.dp)
                                Badge(
                                    n, p.page, round, p.type.label.copy(letterSpacing = 0.sp, fontSize = 9.sp, fontWeight = androidx.compose.ui.text.font.FontWeight.Bold, color = p.page, textAlign = androidx.compose.ui.text.style.TextAlign.Center),
                                    Modifier.align(Alignment.TopStart).offset(x = 19.dp, y = (-7).dp),
                                    Modifier.padding(1.5.dp).background(p.pageInk, round).widthIn(min = 13.dp).padding(horizontal = 4.dp),
                                )
                            }
                            Text(c.optString("word"), style = p.type.label.copy(letterSpacing = 0.sp, fontSize = 9.sp, color = p.muted), maxLines = 1)
                        }
                        else -> {
                            Text(c.optString("top").uppercase(), style = p.type.label.copy(fontSize = 9.sp, color = p.muted), maxLines = 1)
                            Text(c.optString("big"), style = p.type.title.copy(fontSize = 17.sp, lineHeight = 19.sp, color = p.pageInk, fontWeight = if (c.optBoolean("today")) FontWeight.Bold else null, textDecoration = if (c.optBoolean("today")) TextDecoration.Underline else null))
                            if (c.optString("kind") == "day") Row(Modifier.height(5.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                val dots = c.optJSONArray("dots") ?: JSONArray()
                                for (i in 0 until dots.length()) Box(Modifier.size(5.dp).background(p.tone(dots.optString(i)), androidx.compose.foundation.shape.CircleShape))
                            }
                        }
                    }
                }
            }
        }
        Box(Modifier.fillMaxWidth().height(2.dp).background(if (p.console) p.line else p.rule))
    }
}

/** A dashed outline, for the capture row: what is not yet a task. */
private fun Modifier.dashedBorder(colour: Color, radius: Dp): Modifier = this.then(
    Modifier.drawBehind {
        val w = 1.5.dp.toPx()
        drawRoundRect(colour, Offset(w / 2, w / 2), Size(size.width - w, size.height - w), CornerRadius(radius.toPx()),
            style = Stroke(w, pathEffect = androidx.compose.ui.graphics.PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 4.dp.toPx()))))
    },
)

/** Saveable comma-separated token set helpers for collapsible board sections. */
private fun hasToken(csv: String, key: String): Boolean = csv.split(',').any { it == key }
private fun toggleToken(csv: String, key: String): String {
    val items = csv.split(',').filter { it.isNotEmpty() }.toMutableSet()
    if (!items.remove(key)) items.add(key)
    return items.joinToString(",")
}

/**
 * The desk's find-or-capture field, in the bottom capsule where the compose bar is in the chat: words find tasks in
 * every lens, DONE too; the keyboard's search key (ENTER) opens the first found, or captures the words when the find
 * turned up nothing; × clears them.
 */
@Composable
internal fun DeskField(text: String, onText: (String) -> Unit, palette: Style.Palette, modifier: Modifier = Modifier, placeholder: String = "find or capture…", fieldModifier: Modifier = Modifier, onAdd: (() -> Unit)? = null, tools: (@Composable () -> Unit)? = null, onEnter: () -> Unit) {
    val p = palette
    Row(modifier.fillMaxWidth().heightIn(min = 46.dp).padding(start = 14.dp, end = if (onAdd != null || tools != null) 6.dp else 14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Canvas(Modifier.size(16.dp)) {
            val w = 2.dp.toPx()
            drawCircle(p.muted, size.width * 0.32f, Offset(size.width * 0.44f, size.height * 0.44f), style = Stroke(w))
            drawLine(p.muted, Offset(size.width * 0.68f, size.height * 0.68f), Offset(size.width * 0.95f, size.height * 0.95f), w, StrokeCap.Round)
        }
        Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
            if (text.isEmpty()) Text(placeholder, style = p.type.body.copy(color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
            androidx.compose.foundation.text.BasicTextField(
                text, onText, Modifier.fillMaxWidth().then(fieldModifier).semantics { contentDescription = placeholder.trimEnd('…') },
                singleLine = true,
                textStyle = p.type.body.copy(color = p.pageInk),
                cursorBrush = androidx.compose.ui.graphics.SolidColor(p.pageInk),
                keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(imeAction = androidx.compose.ui.text.input.ImeAction.Search),
                keyboardActions = androidx.compose.foundation.text.KeyboardActions(onSearch = { onEnter() }),
            )
        }
        if (text.isNotEmpty()) Box(Modifier.size(36.dp).semantics { role = Role.Button; contentDescription = "Clear" }.clickable { onText("") }, contentAlignment = Alignment.Center) {
            Text("×", style = p.type.row.copy(color = p.muted, fontSize = 18.sp))
        }
        if (text.isEmpty()) tools?.invoke()
        if (onAdd != null) Box(
            Modifier.size(36.dp)
                .clip(RoundedCornerShape(if (p.console) 0.dp else 18.dp))
                .background(p.chipFill)
                .border(1.dp, p.rule, RoundedCornerShape(if (p.console) 0.dp else 18.dp))
                .semantics { role = Role.Button; contentDescription = "New task" }
                .clickable(onClick = onAdd),
            contentAlignment = Alignment.Center,
        ) {
            Text("+", style = p.type.title.copy(color = p.pageInk, fontSize = 20.sp))
        }
    }
}
