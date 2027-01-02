package net.suderman.june

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import kotlin.math.roundToInt
import org.json.JSONObject

/**
 * The floor's parts on the phone, as desktop/AgentsBoard.qml, FloorRail.qml, ClankerTile.qml, AccountBars.qml and
 * CrewView.qml draw them from board.mjs agentsView: the patrol rail, an at-work tile, a clanker's tile in the crew grid,
 * a harness's accounts, and a host's card. The page that puts them together is Boards.kt FloorPage.
 */

/** The rails under the floor's and the desk's heads share one height, as the desktop's do (Theme.railHeight). */
internal val RailHeight = 70.dp

/** The floor's lenses, as its masthead switches them; activity, beside the chat, is the default. */
internal val FloorLenses = listOf("capacity", "activity", "clankers")

/**
 * The patrol rail: who wants the user at its left with their marks, who works pacing the middle, named clankers at rest
 * on the right with their eyes shut. Each opens what it is for (PICK). With animations off, the walkers stand still.
 */
@Composable
internal fun FloorRail(rail: JSONObject?, colours: Colours, onPick: (JSONObject) -> Unit, active: Boolean = true, patrol: Patrol? = null) {
    val p = LocalPalette.current
    val move = rail?.optJSONArray("move").objects()
    val walk = rail?.optJSONArray("walk").objects()
    val rest = rail?.optJSONArray("rest").objects()
    val moving = remember { android.animation.ValueAnimator.areAnimatorsEnabled() } && active
    val kinds = (move + walk + rest).map { it.optString("harness") }.distinct()
    if (moving) LaunchedEffect(kinds, SmallClankers.set) { for (k in kinds) SmallClankers.fetch(colours.named(k)) }
    val head = 46.dp
    // Who was here before: one new to the row comes up from under the rule, and one no longer of it goes down there.
    val last = remember { HashMap<String, Pair<JSONObject, Float>>() }
    val gone = remember { androidx.compose.runtime.mutableStateListOf<Triple<String, JSONObject, Float>>() }
    val here = (move + rest + walk).map { it.optString("figure", it.optString("key")) }
    val fresh = remember(here) {
        val before = last.keys.toSet()
        for (k in before - here.toSet()) { val (h, x) = last.remove(k)!!; if (moving && here.isNotEmpty()) gone.add(Triple(k, h, x)) }
        gone.removeAll { it.first in here }
        if (before.isEmpty() || !moving) emptySet() else here.toSet() - before
    }
    // Who is under the rule or on the way up from there: until then the row is cut off at it.
    val low = remember { androidx.compose.runtime.mutableStateMapOf<String, Boolean>() }
    Column {
        BoxWithConstraints(Modifier.fillMaxWidth().height(RailHeight - 2.dp).then(if (low.isNotEmpty() || gone.isNotEmpty() || patrol?.away?.isNotEmpty() == true) Modifier.clipToBounds() else Modifier)) {
            for (g in gone) key("gone|" + g.first) {
                val down = remember { Animatable(0f) }
                LaunchedEffect(Unit) { down.animateTo(1f, tween(240, easing = androidx.compose.animation.core.FastOutLinearInEasing)); gone.remove(g) }
                Box(Modifier.align(Alignment.BottomStart).offset { IntOffset(g.third.dp.roundToPx(), (down.value * RailHeight.toPx()).roundToInt()) }) { RailHead(g.second, colours, head, {}, false) }
            }
            // Where each fits, as board.mjs railFit: crowded, the sides fan together, names put away, so each walker
            // keeps a lane; walkers still without one stand side by side in the middle.
            val fit = railFit(maxWidth.value, head.value, 4f, 8f, move.size, walk.size, rest.size)
            val end = maxWidth.value - head.value
            // One keyed loop so a change of group keeps the figure, its turn and its exact position.
            (move + rest + walk).forEachIndexed { index, h ->
                key(h.optString("figure", h.optString("key"))) {
                    val waiting = index < move.size
                    val i = index - move.size - rest.size
                    val working = i >= 0
                    val base = when {
                        waiting -> fit.step * index
                        !working -> end + fit.restStep * (i + 1)
                        fit.pace -> fit.laneStart + fit.lane * i
                        else -> fit.walkStart + fit.walkStep * i
                    }
                    val travel = if (working && fit.pace) fit.lane - head.value else 0f
                    val centre = base + travel / 2
                    val x = remember { Animatable(if (working && moving) end else centre) }
                    var arriving by remember { mutableStateOf(false) }
                    var facing by remember { mutableIntStateOf(if (working) -1 else 0) }
                    val figure = h.optString("figure", h.optString("key"))
                    val group = if (waiting) 0 else if (working) 1 else 2
                    var was by remember { mutableIntStateOf(group) }
                    val flying = patrol != null && figure in patrol.away
                    val under = remember { Animatable(if (figure in fresh) 1f else 0f) }
                    LaunchedEffect(flying) {
                        if (flying || under.value > 0f) low[figure] = true
                        if (flying) under.snapTo(1f)
                        else { if (under.value > 0f) under.animateTo(0f, tween(420, easing = OutBack)); low.remove(figure) }
                    }
                    androidx.compose.runtime.DisposableEffect(figure) { onDispose { low.remove(figure) } }
                    // A refresh changes the pick payload, never the clock. Retarget from the last rendered frame.
                    LaunchedEffect(moving, working, base, travel, i.takeIf { working }) {
                        if (!moving) {
                            arriving = false
                            x.snapTo(centre)
                            facing = if (working) -1 else 0
                            return@LaunchedEffect
                        }
                        var way = if (x.value < centre) 1 else -1
                        if (x.value != centre) {
                            arriving = true
                            if (working || facing != 0 || was != group) facing = way
                            // One asleep wakes first.
                            if (was == 2 && group != 2) kotlinx.coroutines.delay(620)
                            x.animateTo(centre, tween(720))
                        }
                        arriving = false
                        was = group
                        facing = if (working) way else 0
                        // Continue through the centre. The first leg is half a lane.
                        val leg = 5200 + i * 900
                        var duration = leg / 2
                        while (travel > 0f && android.animation.ValueAnimator.areAnimatorsEnabled()) {
                            facing = way
                            val target = if (way > 0) base + travel else base
                            x.animateTo(target, tween(duration, easing = FastOutSlowInEasing)) {
                                if (kotlin.math.abs(target - value) < travel * 0.002f) facing = -way
                            }
                            duration = leg
                            way = -way
                        }
                    }
                    val depth = if (working || facing != 0) 1f else if (waiting) -index.toFloat() else 0f
                    Box(Modifier.zIndex(depth).align(Alignment.BottomStart).offset {
                        val across = x.value.coerceIn(0f, end.coerceAtLeast(0f))
                        last[figure] = h to across
                        IntOffset(across.dp.toPx().roundToInt(), (under.value * RailHeight.toPx()).roundToInt())
                    }) { RailHead(h, colours, head, onPick, !arriving && (if (working) fit.walkNamed else fit.named), facing, patrol?.let { at -> Modifier.onPlaced { c -> if (!flying) at.heads[figure] = c }.alpha(if (flying) 0f else 1f) } ?: Modifier) }
                }
            }
        }
        Box(Modifier.fillMaxWidth().height(if (p.console) 1.dp else 2.dp).background(if (p.console) p.line else p.rule))
    }
}

/** The crew rail's room, as board.mjs railFit (its tests state it), in dp. */
internal data class RailFit(val step: Float, val restStep: Float, val named: Boolean, val laneStart: Float, val laneEnd: Float, val lane: Float, val pace: Boolean, val walkStep: Float, val walkStart: Float, val walkNamed: Boolean)

internal fun railFit(width: Float, head: Float, gap: Float, margin: Float, move: Int, walk: Int, rest: Int): RailFit {
    val full = head + gap / 2
    val roomy = maxOf(full, head * 1.6f)
    fun side(n: Int, step: Float) = if (n > 0) head + (n - 1) * step else 0f
    val walkers = walk * roomy
    // The resting ones closest: the waiting ones hold a hand up beside them.
    val fanned = 1.4f * maxOf(0, move - 1) + maxOf(0, rest - 1)
    var step = full
    var restStep = full
    if (fanned > 0f && side(move, full) + side(rest, full) + walkers + 2 * margin > width) {
        val room = width - walkers - 2 * margin - (if (move > 0) head else 0f) - (if (rest > 0) head else 0f)
        restStep = maxOf(head * 0.45f, minOf(full, room / fanned))
        step = maxOf(head * 0.45f, minOf(full, 1.4f * room / fanned))
    }
    val laneStart = side(move, step) + if (move > 0) margin else 0f
    val laneEnd = width - side(rest, restStep) - if (rest > 0) margin else 0f
    val span = maxOf(0f, laneEnd - laneStart)
    val lane = if (walk > 0) span / walk else 0f
    val pace = walk > 0 && lane >= full
    val walkStep = if (pace) lane else maxOf(head * 0.45f, if (walk > 1) minOf(full, (span - head) / (walk - 1)) else full)
    val group = if (walk > 0) head + (walk - 1) * walkStep else 0f
    return RailFit(step, restStep, step >= full && restStep >= full, laneStart, laneEnd, lane, pace, walkStep, if (pace) laneStart else laneStart + (span - group) / 2, (if (pace) lane else walkStep) >= roomy)
}

@Composable
private fun RailHead(h: JSONObject, colours: Colours, width: Dp, onPick: (JSONObject) -> Unit, named: Boolean = true, facing: Int = 0, figure: Modifier = Modifier) {
    val p = LocalPalette.current
    val mood = if (facing != 0) "work" else h.optString("mood")
    val mark = if (facing != 0) "" else h.optString("mark")
    Column(
        Modifier.width(width).semantics { role = Role.Button }.clickable { onPick(h) }.padding(bottom = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Clanker(h.optString("harness"), colours, 34, mark, if (mark == "!") p.tone("TODO") else p.accent, claws = false, mood = mood, facing = if (facing == 0) -1 else facing, walks = facing != 0, modifier = figure)
        Text(
            if (named) h.optString("name") else "", style = p.type.label.copy(letterSpacing = 0.sp, fontSize = 9.sp, color = if (mood == "rest") p.muted else p.pageInk, fontWeight = if (mood == "alert") FontWeight.Bold else FontWeight.Medium),
            maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * A session at work: its clanker, name, harness and terminal, how long it has worked, its task's title, its own last
 * words and its screen's last lines, then a strip with the task's key that opens the task. The tile opens the session
 * (OPEN); the strip opens the task (TASK).
 */
@Composable
internal fun WorkTile(w: JSONObject, colours: Colours, open: () -> Unit, task: () -> Unit) {
    val p = LocalPalette.current
    val taskbar = LocalTaskbar.current
    val harness = w.optString("harness")
    Column(Modifier.fillMaxWidth().inked(lift = 3.dp).semantics { role = Role.Button }.clickable(onClick = open)) {
        Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Clanker(harness, colours, 22, claws = false, mood = "work")
            Text(w.optString("name").ifEmpty { w.optString("agent") }, style = p.type.number.copy(color = if (p.console) p.surfaceInk else colours.frame(harness, p)), maxLines = 1)
            Text("· ${w.optString("agent")} · ${w.optString("host")}/${w.optString("terminal")}", Modifier.weight(1f), style = p.type.number.copy(color = p.surfaceMuted), maxLines = 1, overflow = TextOverflow.Ellipsis)
            val age = w.optString("age")
            if (age.isNotEmpty()) Text((if (p.console) "" else "● ") + age, style = p.type.number.copy(color = p.tone("WORK")), maxLines = 1)
        }
        Text(w.optString("title"), Modifier.padding(horizontal = 12.dp, vertical = 6.dp), style = p.type.row.copy(color = p.surfaceInk), maxLines = 3, overflow = TextOverflow.Ellipsis)
        val line = w.optString("line")
        if (line.isNotEmpty()) Text(
            "“$line”", Modifier.padding(horizontal = 12.dp).padding(bottom = 6.dp), maxLines = 3, overflow = TextOverflow.Ellipsis,
            style = p.type.lettering.copy(color = p.surfaceInk.copy(alpha = 0.9f)),
        )
        // Its screen's last lines, in the terminal's own face, a line each cut at the box's edge.
        val tail = w.optJSONArray("tail").strings().takeLast(4)
        if (tail.isNotEmpty()) Column(
            Modifier.padding(horizontal = 12.dp).padding(bottom = 8.dp).fillMaxWidth().clip(p.corner(6.dp))
                .background(if (p.console) p.surfaceInk.copy(alpha = 0.06f) else if (p.neon) Color(0xFF0E0B18) else Color(0xFF1B1A1F)).padding(horizontal = 8.dp, vertical = 6.dp),
        ) {
            for (t in tail) Text(t, style = p.type.number.copy(fontSize = 10.sp, lineHeight = 13.sp, fontWeight = FontWeight.Normal, letterSpacing = 0.sp, color = if (p.console) p.surfaceMuted else Color(0xFFC9C3DA)), maxLines = 1, overflow = TextOverflow.Clip, softWrap = false)
        }
        if (w.optString("task").isNotEmpty()) {
            Box(Modifier.fillMaxWidth().height(1.dp).background(p.rule))
            Row(
                Modifier.fillMaxWidth().heightIn(min = 40.dp).semantics { role = Role.Button }.combinedClickable(onClick = task, onLongClickLabel = "Keep in open", onLongClick = { taskbar.addMinimized(w.optString("task"), "floorTask") }).padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                StateKey(w.optString("state"), 18.dp, working = w.optString("status") == "working")
                Text(w.optString("project"), Modifier.weight(1f), style = p.type.number.copy(color = p.surfaceMuted), maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text("task ›", style = p.type.label.copy(color = p.link))
            }
        } else Spacer(Modifier.height(4.dp))
    }
}

/** A clanker in the crew grid (crewView clankers): its figure, name and place, ringed when broken or PICKED. */
@Composable
internal fun ClankerTile(c: JSONObject, colours: Colours, modifier: Modifier, picked: Boolean = false, onClick: () -> Unit) {
    val p = LocalPalette.current
    val mood = c.optString("mood")
    Column(
        modifier.height(84.dp).inked(edge = if (picked) p.here else if (c.optBoolean("problem")) p.tone("TODO") else null, lift = 1.dp, width = if (picked) 2.5.dp else 1.5.dp)
            .semantics { role = Role.Button }.clickable(onClick = onClick).padding(horizontal = 3.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
    ) {
        Clanker(c.optString("harness"), colours, 34, if (mood == "alert") "!" else "", p.tone("TODO"), claws = false, mood = mood)
        Text(c.optString("name"), style = p.type.label.copy(letterSpacing = 0.sp, color = p.pageInk), maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
        Text(c.optString("where"), style = p.type.number.copy(fontSize = 9.sp, color = p.surfaceMuted), maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
    }
}

/** Clanker tiles four to a row, the last row's room kept so every tile has one width. */
@Composable
internal fun ClankerGrid(cards: List<JSONObject>, colours: Colours, onOpen: (JSONObject) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (row in cards.chunked(4)) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            for (c in row) ClankerTile(c, colours, Modifier.weight(1f)) { onOpen(c) }
            repeat(4 - row.size) { Spacer(Modifier.weight(1f)) }
        }
    }
}

/**
 * A harness's signed-in accounts side by side, each a bar of its weekly quota left with its name and level, the one a
 * new session would spend ringed; under each a thin strip of its five-hour window as heat. One the window has stopped
 * is cooling: its bar dims and its label says for how long. With ONPICK, tapping an account starts a session on it.
 */
@Composable
internal fun AccountBars(accounts: List<JSONObject>, onPick: ((JSONObject) -> Unit)? = null) {
    val p = LocalPalette.current
    val shape = if (p.console) RectangleShape else RoundedCornerShape(2.dp)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        for (a in accounts) {
            val level = a.optInt("level", -1)
            val cooling = a.optString("cooling")
            val tone = when (a.optString("tone")) { "high" -> p.tone("WORK"); "mid" -> p.tone("HOLD"); "low" -> p.tone("TODO"); else -> p.muted }
            Column(Modifier.weight(1f).then(if (onPick != null) Modifier.semantics { role = Role.Button }.clickable { onPick(a) } else Modifier), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Box(
                    Modifier.fillMaxWidth().height(8.dp).clip(shape).background(p.surfaceInk.copy(alpha = 0.12f))
                        .then(if (a.optBoolean("next")) Modifier.border(1.5.dp, p.surfaceInk, shape) else Modifier),
                ) {
                    if (level > 0) Box(Modifier.fillMaxWidth(level / 100f).fillMaxSize().padding(if (a.optBoolean("next")) 1.5.dp else 0.dp).background(tone.copy(alpha = if (cooling.isNotEmpty()) 0.35f else 1f), shape))
                }
                val heat = a.optInt("heat", -1)
                if (heat >= 0) Box(Modifier.fillMaxWidth().height(3.dp).clip(shape).background(p.surfaceInk.copy(alpha = 0.08f))) {
                    val hot = when (a.optString("heatTone")) { "hot" -> p.tone("TODO"); "warm" -> p.tone("HOLD"); else -> p.tone("AUTO") }
                    if (heat > 0) Box(Modifier.fillMaxWidth(heat / 100f).fillMaxSize().background(hot, shape))
                }
                // The longest caption that fits (board.mjs accountCaptions), so a cooling account keeps its wait.
                val style = p.type.number.copy(fontSize = 9.sp, color = if (cooling.isNotEmpty() || a.optString("tone") == "low") p.tone("TODO") else p.surfaceMuted)
                val measurer = androidx.compose.ui.text.rememberTextMeasurer()
                androidx.compose.foundation.layout.BoxWithConstraints(Modifier.fillMaxWidth()) {
                    val captions = a.optJSONArray("captions")?.let { c -> (0 until c.length()).map { c.optString(it) } }?.takeIf { it.isNotEmpty() }
                        ?: listOf(a.optString("label") + if (level >= 0) " $level%" else " ?")
                    val room = constraints.maxWidth
                    val caption = captions.firstOrNull { measurer.measure(it, style, maxLines = 1).size.width <= room } ?: captions.last()
                    Text(caption, style = style, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

/** Each harness's accounts in one card, with what the ring and the strip mean under it; ONPICK starts on one tapped. */
@Composable
internal fun AccountsCard(rows: List<JSONObject>, colours: Colours, onPick: ((String, JSONObject) -> Unit)? = null) {
    val p = LocalPalette.current
    Column(Modifier.fillMaxWidth().inked(lift = 2.dp, width = 1.5.dp).padding(horizontal = 12.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        rows.forEachIndexed { i, r ->
            if (i > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(p.rule))
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(r.optString("harness"), style = p.type.number.copy(fontWeight = FontWeight.Bold, color = if (p.console) p.surfaceInk else colours.frame(r.optString("clanker"), p)))
                Text(r.optString("note"), Modifier.weight(1f).padding(start = 10.dp), style = p.type.number.copy(color = p.surfaceMuted), maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.End)
            }
            AccountBars(r.optJSONArray("accounts").objects(), onPick?.let { pick -> { a: JSONObject -> pick(r.optString("harness"), a) } })
        }
    }
    Text(
        "Ringed: the account a new session would use. The strip under each: its five-hour window used; full, it cools until that resets." + if (onPick != null) " Tap an account to start a session on it." else "",
        Modifier.padding(top = 6.dp), style = p.type.meta.copy(color = p.muted),
    )
}

@Composable
internal fun ServicesCard(rows: List<JSONObject>) {
    val p = LocalPalette.current
    Column(Modifier.fillMaxWidth().inked(lift = 2.dp, width = 1.5.dp).padding(horizontal = 12.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        rows.forEachIndexed { i, r ->
            if (i > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(p.rule))
            Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    val status = r.optString("status")
                    val tone = when (status) {
                        "down" -> p.tone("TODO")
                        "degraded" -> p.tone("HOLD")
                        "healthy" -> p.tone("WORK")
                        else -> p.surfaceMuted
                    }
                    Box(Modifier.size(8.dp).background(tone, CircleShape))
                    Text(r.optString("name"), Modifier.weight(1f), style = p.type.row.copy(color = p.surfaceInk))
                    Text(status, style = p.type.number.copy(color = p.surfaceInk, fontWeight = FontWeight.Bold))
                    Text(r.optString("age"), style = p.type.number.copy(color = p.surfaceMuted))
                }
                Text(r.optString("detail"), Modifier.padding(start = 16.dp), style = p.type.meta.copy(color = p.surfaceMuted))
            }
        }
    }
}

@Composable
internal fun FleetCard(rows: List<JSONObject>) {
    val p = LocalPalette.current
    val label = p.type.meta.copy(color = p.surfaceMuted)
    val value = p.type.number.copy(color = p.surfaceInk)
    Column(Modifier.fillMaxWidth().inked(lift = 2.dp, width = 1.5.dp).padding(horizontal = 12.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth()) {
            Text("Host", Modifier.fillMaxWidth(0.23f), style = label)
            Text("Tailnet", Modifier.weight(1f), style = label)
            Text("Uptime", style = label)
        }
        rows.forEach { r ->
            Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, verticalAlignment = Alignment.CenterVertically) {
                Text(r.optString("host"), Modifier.fillMaxWidth(0.23f).padding(end = 4.dp), style = p.type.row.copy(color = p.surfaceInk))
                Box(Modifier.size(8.dp).background(if (r.optBoolean("online")) p.tone("WORK") else p.surfaceMuted, CircleShape))
                Text(r.optString("presence"), Modifier.weight(1f).padding(horizontal = 6.dp), style = value)
                Text(r.optString("uptime"), style = value)
            }
        }
    }
}

/** A host's card (crewView hosts): whether it answers, its sessions, its load, and the clankers that live there. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun HostCard(h: JSONObject, colours: Colours, onClick: () -> Unit) {
    val p = LocalPalette.current
    Column(
        Modifier.fillMaxWidth().inked(lift = 2.dp, width = 1.5.dp).semantics { role = Role.Button }.clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.size(8.dp).background(if (h.optBoolean("ok")) p.tone("WORK") else p.tone("HOLD"), CircleShape))
            Text(h.optString("host"), style = p.type.row.copy(color = p.surfaceInk))
            Text(h.optString("state"), style = p.type.number.copy(color = p.surfaceMuted), maxLines = 1)
            Text(h.optString("sessions"), Modifier.weight(1f), style = p.type.number.copy(color = p.surfaceMuted), maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.End)
        }
        if (h.optBoolean("ok")) {
            val cpu = h.optInt("cpu", -1)
            if (cpu >= 0) Meter("cpu", cpu, "$cpu%", h.optString("cpuTone"))
            val mem = h.optInt("memLevel", -1)
            if (mem >= 0) Meter("mem", mem, h.optString("memText"), h.optString("memTone"))
            val gpu = h.optInt("gpu", -1)
            if (gpu >= 0) Meter("gpu", gpu, "$gpu%", h.optString("gpuTone"))
            val vram = h.optInt("vramLevel", -1)
            if (vram >= 0) Meter("vram", vram, h.optString("vramText"), h.optString("vramTone"))
        }
        val crew = h.optJSONArray("crew").objects()
        if (crew.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            for (c in crew) {
                val shape = if (p.console) RectangleShape else RoundedCornerShape(50)
                Text(
                    c.optString("name"), Modifier.border(1.dp, p.rule, shape).padding(horizontal = 7.dp, vertical = 2.dp),
                    style = p.type.number.copy(color = if (p.console) p.surfaceInk else colours.frame(c.optString("harness"), p)),
                )
            }
        }
    }
}

@Composable
private fun Meter(label: String, level: Int, text: String, tone: String) {
    val p = LocalPalette.current
    // By how full it is (board.mjs loadTone): green, then yellow, red near full.
    val fill = p.tone(when (tone) { "full" -> "TODO"; "busy" -> "HOLD"; else -> "WORK" })
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(label, Modifier.width(36.dp), style = p.type.number.copy(color = p.surfaceMuted), maxLines = 1)
        Box(Modifier.weight(1f).height(5.dp).clip(RoundedCornerShape(if (p.console) 0.dp else 3.dp)).background(p.surfaceInk.copy(alpha = 0.12f))) {
            if (level > 0) Box(Modifier.fillMaxWidth(level.coerceAtMost(100) / 100f).fillMaxSize().background(fill))
        }
        Text(text, Modifier.widthIn(min = 72.dp), style = p.type.number.copy(color = p.surfaceMuted), textAlign = TextAlign.End, maxLines = 1)
    }
}

// Interpolate the two edges separately: labels and badges have different widths.
internal fun lensEdge(widths: Map<Int, Int>, position: Float, edge: Int): Float {
    val index = position.toInt()
    val end = index + edge
    return (0 until end).sumOf { widths[it] ?: 0 } + (position - index) * (widths[end] ?: 0)
}

/** The first of LINES that fits on one line, or the last, cut off. */
@Composable
internal fun FitLine(lines: List<androidx.compose.ui.text.AnnotatedString>, style: androidx.compose.ui.text.TextStyle) = androidx.compose.foundation.layout.BoxWithConstraints {
    val ruler = androidx.compose.ui.text.rememberTextMeasurer()
    Text(lines.firstOrNull { ruler.measure(it, style, softWrap = false, maxLines = 1).size.width <= constraints.maxWidth } ?: lines.last(), style = style, maxLines = 1, overflow = TextOverflow.Ellipsis)
}

/**
 * The floor's or the desk's lens switch in its masthead: the lenses by name, the one showing filled; BADGES puts a count
 * beside a lens (what needs the user, beside activity), and DOT marks one where something goes on, in no room of its own.
 */
@Composable
internal fun LensSwitch(labels: List<String>, at: Int, badges: Map<Int, Int> = emptyMap(), swipe: BarSwipe? = null, dot: Int = -1, onPick: (Int) -> Unit) {
    val p = LocalPalette.current
    val shape = if (p.console) RectangleShape else RoundedCornerShape(17.dp)
    val widths = remember(labels.size) { mutableStateMapOf<Int, Int>() }
    val shift = if (swipe == null) 0f else pageShift(swipe.shift, swipe.width)
    val following = shift != 0f || swipe?.turned == true
    val tapped by animateFloatAsState(at.toFloat(), tween(if (following) 0 else 220), label = "Lens position")
    val position = (if (following) at - shift else tapped).coerceIn(0f, labels.lastIndex.toFloat())
    val fill = if (p.neon && !p.console) p.chipFill else p.pageInk
    val left = lensEdge(widths, position, 0)
    val width = lensEdge(widths, position, 1) - left
    val radius = if (p.console) 0.dp else 17.dp
    // The console's letters are wide, and leave the page's name its room.
    val pad = if (p.console) 5.dp else 11.dp
    Row(Modifier.clip(shape).border(1.dp, if (p.console) p.line else p.rule, shape).drawBehind {
        drawRoundRect(fill, Offset(left, 0f), Size(width, size.height), CornerRadius(radius.toPx()))
    }) {
        labels.forEachIndexed { i, word ->
            val on = i == at
            val start = lensEdge(widths, i.toFloat(), 0)
            Row(
                Modifier.heightIn(min = 40.dp).onSizeChanged { widths[i] = it.width }.drawWithContent {
                    drawContent()
                    if (i == dot) drawCircle(p.here, 3.dp.toPx(), Offset(size.width - 7.dp.toPx(), size.height / 2 - 7.dp.toPx()))
                }.semantics { role = Role.Tab; selected = on }.clickable { onPick(i) }
                    .padding(horizontal = pad),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                Text(
                    if (p.console && on) "[$word]" else word,
                    style = p.type.label.copy(letterSpacing = 0.sp, fontSize = if (p.console) 11.sp else 12.sp, color = p.muted),
                    // Tint only the part of the lettering covered by the moving highlight.
                    modifier = Modifier.graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen).drawWithContent {
                        drawContent()
                        val height = 40.dp.toPx().coerceAtLeast(size.height)
                        drawRoundRect(if (p.neon) p.chipInk else p.page,
                            Offset(left - start - pad.toPx(), (size.height - height) / 2f),
                            Size(width, height), CornerRadius(radius.toPx()), blendMode = BlendMode.SrcAtop)
                    },
                )
                val n = badges[i] ?: 0
                Badge("$n", p.accent, if (p.console) RectangleShape else CircleShape, p.type.label.copy(letterSpacing = 0.sp, fontSize = 9.sp, fontWeight = FontWeight.Bold, color = p.page))
            }
        }
    }
}
