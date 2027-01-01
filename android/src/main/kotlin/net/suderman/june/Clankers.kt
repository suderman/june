package net.suderman.june

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.background
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.roundToInt
import org.json.JSONArray
import org.json.JSONObject

/**
 * The squad: the roster's enlisted clankers, each on an enlistment card (board.mjs clankersView). The list shows a
 * compact landscape card, the clanker's own page the full portrait one, and enlisting or editing fills in a blank.
 */

internal fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else (0 until length()).map { getJSONObject(it) }
internal fun JSONArray?.strings(): List<String> = if (this == null) emptyList() else (0 until length()).map { optString(it) }

/** The chip and clanker colours, read once from board.mjs. */
internal class Colours(json: JSONObject) {
    private val chips = json.optJSONObject("chips") ?: JSONObject()
    private val harness = json.getJSONObject("harness")
    private val tones = json.getJSONObject("harnessTones")
    private val aliases = json.getJSONObject("aliases")
    val harnesses: List<String> = json.getJSONArray("harnesses").strings()
    val efforts: List<String> = json.optJSONArray("efforts").strings().ifEmpty { listOf("", "low", "medium", "high", "xhigh", "max") }
    fun named(name: String): String = aliases.optString(name, name)
    fun chip(state: String): Pair<Color, Color>? = chips.optJSONObject(state)?.let { Style.color(it.optString("fill")) to Style.color(it.optString("ink")) }
    fun clanker(name: String): Pair<Color, Color> = (harness.optJSONObject(name) ?: harness.getJSONObject("other"))
        .let { Style.color(it.getString("eye")) to Style.color(it.getString("band")) }
    fun frame(name: String, palette: Style.Palette): Color {
        if (palette.console) return palette.line
        val set = tones.getJSONObject(if (palette.neon) "neon" else "paper")
        return Style.color(set.optString(aliases.optString(name, name), set.getString("other")))
    }
}

/**
 * The small painted clankers of the daemon's set, for every board (desktop/clankers.mjs smallClanker): each a file per harness,
 * mood, arms and the way it faces, since a mirrored one would have the mark on its chest backwards. Loaded as they are first
 * drawn: the copy kept on the phone at once, then the daemon's if it has changed.
 */
internal object SmallClankers {
    private var avatar: Avatar? = null
    private var starts by mutableStateOf<Map<String, String>>(emptyMap())
    private var turns by mutableStateOf<Map<String, List<Int>>>(emptyMap())
    private var moves by mutableStateOf<Map<String, Int>>(emptyMap())
    /** Counts the sets used, so what is on the screen asks again when the daemon is reached. */
    var set by mutableIntStateOf(0); private set
    /** What has loaded; null for one that could not be. */
    val pictures = mutableStateMapOf<String, ImageBitmap?>()

    fun use(from: Avatar, manifest: JSONObject?) {
        val small = manifest?.optJSONObject("clankers")?.optJSONObject("small")
        if (avatar !== from) pictures.clear()
        avatar = from
        starts = small?.keys()?.asSequence()?.associateWith { small.getString(it) } ?: emptyMap()
        val drawn = manifest?.optJSONObject("clankers")?.optJSONObject("turns")
        turns = drawn?.keys()?.asSequence()?.associateWith { name -> drawn.optJSONArray(name).let { n -> List(n?.length() ?: 0) { n!!.optInt(it) } } } ?: emptyMap()
        val more = manifest?.optJSONObject("clankers")?.optJSONObject("moves")
        moves = more?.keys()?.asSequence()?.associateWith { more.optInt(it) } ?: emptyMap()
        set++
    }

    private fun nameOf(harness: String): String? = harness.takeIf { it in starts } ?: "generic".takeIf { it in starts }
    private fun held(mood: String, arms: Boolean) = "-" + (if (mood == "alert" || mood == "rest") mood else "work") + (if (arms) "-arms" else "") + "-"

    /** FACING right (1), left (-1), or the viewer (0) where the set draws it turning. */
    fun file(harness: String, mood: String, arms: Boolean, facing: Int): String? {
        val name = nameOf(harness) ?: return null
        return starts[name] + held(mood, arms) + (if (facing > 0) "right" else if (facing == 0 && turns[name]?.size == 2) "front" else "left") + ".webp"
    }

    /** How one gets from how it stands (or from AT, a move and how far in) to TO, or null where the set does not draw it. */
    fun route(harness: String, arms: Boolean, at: Pair<Reel, Float>?, stood: String, to: String): List<Reel>? {
        val name = nameOf(harness) ?: return null
        return clankerRoute(starts.getValue(name), turns[name]?.takeIf { it.size == 2 } ?: return null, moves[name] ?: 0, arms, at, stood, to)
    }

    /** All its moves onto the phone, so none has to wait for the network when its time comes. */
    suspend fun fetch(harness: String) {
        val from = avatar ?: return
        val name = nameOf(harness) ?: return
        val drawn = turns[name]?.takeIf { it.size == 2 } ?: return
        for (file in clankerMoves(starts.getValue(name), drawn, moves[name] ?: 0, false).map { it.file }.distinct()) if (file !in pictures && from.kept(file) == null) from.whole(file)
    }

    suspend fun load(file: String) {
        val from = avatar ?: return
        if (pictures[file] == null) from.kept(file)?.let { if (avatar === from) pictures[file] = it }
        val fresh = from.whole(file)
        if (avatar === from && (fresh != null || file !in pictures)) pictures[file] = fresh
    }
}

/** How a small clanker stands, as MOOD:WAY (desktop/clankers.mjs clankerPose): wanting the user it faces them, and asleep it never faces right. */
internal fun clankerPose(mood: String, way: Int) = when (mood) { "alert" -> "alert:0"; "rest" -> "rest:" + (if (way == 0) 0 else -1); else -> "work:$way" }

/** One of its moves: drawings side by side in FILE, from one pose to another, played between two places in it (0 to 1). */
internal data class Reel(val file: String, val drawings: Int, val ms: Int, val start: String, val end: String, val from: Float, val to: Float) {
    val time get() = ms * abs(to - from)
}
private class Drawn(val file: String, val from: String, val to: String, val ms: Int, val count: Int)
private val DRAWN = listOf(
    Drawn("work%-turn", "work:-1", "work:1", 560, 0), Drawn("work%-look", "work:-1", "work:0", 420, 1), Drawn("rest%-look", "rest:-1", "rest:0", 420, 1),
    Drawn("look-right", "work:1", "work:0", 420, 2), Drawn("nod%", "work:-1", "rest:-1", 820, 2), Drawn("nod-front%", "work:0", "rest:0", 820, 2), Drawn("raise%", "work:0", "alert:0", 380, 2),
)

/** All that is drawn for one that begins at START, each move and its way back. */
internal fun clankerMoves(start: String, turns: List<Int>, more: Int, arms: Boolean): List<Reel> {
    val counts = listOf(turns[0], turns[1], more)
    return DRAWN.filter { counts[it.count] > 0 && !(arms && it.file == "look-right") }.flatMap {
        val file = "$start-" + it.file.replace("%", if (arms) "-arms" else "") + ".webp"
        listOf(Reel(file, counts[it.count], it.ms, it.from, it.to, 0f, 1f), Reel(file, counts[it.count], it.ms, it.to, it.from, 1f, 0f))
    }
}

/**
 * How a small clanker gets from how it stands to TO by what its set draws, as desktop/clankers.mjs clankerRoute: never by squeezing a flat
 * picture (Jon, 2027-01-01: "I don't want them to ever flip like paper"). Part way through a move (AT), it finishes it or takes it back,
 * whichever is sooner. Empty when it is there, null where there is no way.
 */
internal fun clankerRoute(start: String, turns: List<Int>, more: Int, arms: Boolean, at: Pair<Reel, Float>?, stood: String, to: String): List<Reel>? {
    val ways = clankerMoves(start, turns, more, arms)
    fun time(route: List<Reel>) = route.sumOf { it.time.toDouble() }
    fun find(from: String, seen: Set<String>): List<Reel>? = if (from == to) emptyList() else
        ways.filter { it.start == from && it.end !in seen }.mapNotNull { w -> find(w.end, seen + from)?.let { listOf(w) + it } }.minByOrNull(::time)
    if (at == null) return find(stood, emptySet())
    val (m, place) = at
    return listOf(m.copy(from = place), m.copy(start = m.end, end = m.start, from = place, to = if (m.from > m.to) 1f else 0f))
        .mapNotNull { first -> find(first.end, emptySet())?.let { listOf(first) + it } }.minByOrNull(::time)
}

/**
 * A small clanker: the set's painted one, or where there is none, drawn here: round body, one large eye in its harness's colour,
 * claws, antenna, hover glow. It faces the way it goes (FACING, 1 right and -1 left), and the user when it wants them or is the one on
 * show (CHOSEN, null where none is). It turns, nods off, wakes and puts its hand up in the set's drawings of that. CHEERING it holds its
 * hand up and hops. In neon it is drawn in light lines on a dark body; the console has no art, only a glyph.
 */
@Composable
internal fun Clanker(harness: String, colours: Colours, size: Int = 40, mark: String = "", markColour: Color = Color(0xFFB3311F), claws: Boolean = true, mood: String = "", facing: Int = -1, walks: Boolean = false, chosen: Boolean? = null, before: Boolean? = chosen, cheering: Boolean = false, modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    if (p.console) {
        // The glyph follows its mood, as desktop/Clanker.qml's: (!) wanting the user, (-) at rest.
        Text(if (mood == "alert" || mark.isNotEmpty()) "(!)" else if (mood == "rest") "(-)" else "(o)", style = p.type.number.copy(color = if (mood == "alert" || mark.isNotEmpty()) markColour else p.muted), modifier = modifier.widthIn(min = size.dp), maxLines = 1, softWrap = false)
        return
    }
    val (eye, band) = colours.clanker(harness)
    val ink = if (p.neon) colours.frame(harness, p) else Style.ink
    val body = if (p.neon) Color(0xFF2A2347) else Color(0xFFF3E3D3)
    val named = colours.named(harness)
    val feels = if (mark.isNotEmpty() || cheering) "alert" else mood
    val way = if (chosen == true || feels == "alert") 0 else facing
    val pose = clankerPose(feels, way)
    // The drawings of the move it may make next are there before it makes it.
    if (walks || chosen != null) SmallClankers.route(named, claws, null, clankerPose(feels, -1), clankerPose(feels, if (walks) 1 else 0))?.forEach { LaunchedEffect(it.file, SmallClankers.set) { SmallClankers.load(it.file) } }
    // New on the page but there on the last one (BEFORE, whether it was on show there), it turns from how it stood.
    var stood by remember { mutableStateOf(clankerPose(feels, if (before == chosen || feels == "alert") way else if (before == true) 0 else facing)) }
    var reel by remember { mutableStateOf<Reel?>(null) }
    val turn = remember { Animatable(0f) }
    val moving = moves()
    fun still(of: String) = SmallClankers.file(named, of.substringBefore(":"), claws, of.substringAfter(":").toInt())
    LaunchedEffect(pose, moving) {
        if (stood == pose && reel == null) return@LaunchedEffect
        val route = if (!moving) null else SmallClankers.route(named, claws, reel?.let { it to turn.value }, stood, pose)
        // It stays as it is until what it does next has loaded.
        if (!route.isNullOrEmpty()) kotlinx.coroutines.withTimeoutOrNull(1500) {
            for (file in route.map { it.file }.distinct() + listOfNotNull(still(pose))) if (SmallClankers.pictures[file] == null) SmallClankers.load(file)
        }
        if (route != null && route.all { SmallClankers.pictures[it.file] != null }) for (r in route) {
            turn.snapTo(r.from)
            reel = r
            turn.animateTo(r.to, tween(r.time.roundToInt(), easing = LinearEasing))
            stood = r.end
        }
        stood = pose
        reel = null
    }
    val hop = remember { Animatable(0f) }
    LaunchedEffect(cheering) { if (cheering && moving) { kotlinx.coroutines.delay(300); repeat(2) { hop.animateTo(1f, tween(130)); hop.animateTo(0f, tween(150, easing = androidx.compose.animation.core.FastOutLinearInEasing)) } } }
    val file = still(stood)
    if (file != null) LaunchedEffect(file, SmallClankers.set) { SmallClankers.load(file) }
    // Until this pose's has loaded it keeps one it has.
    val painted = file?.let { SmallClankers.pictures[it] ?: listOf(-1, 0, 1).firstNotNullOfOrNull { other -> SmallClankers.pictures[SmallClankers.file(named, feels, claws, other)] } }
    val film = reel?.let { SmallClankers.pictures[it.file] }
    Box(modifier.size(size.dp).graphicsLayer { translationY = -hop.value * 7.dp.toPx() }) {
        if (film != null) Canvas(Modifier.size(size.dp)) {
            val drawings = reel?.drawings ?: 1
            val wide = film.width / drawings
            val at = (turn.value * (drawings - 1)).roundToInt()
            drawImage(film, IntOffset(at * wide, 0), IntSize(wide, film.height), dstSize = IntSize(this.size.width.roundToInt(), this.size.height.roundToInt()), filterQuality = FilterQuality.High)
        }
        else if (painted != null) Image(painted, null, Modifier.size(size.dp), filterQuality = FilterQuality.High)
        // Nothing for the moment one is loading; drawn when there is none.
        else if (file == null || file in SmallClankers.pictures) Canvas(Modifier.size(size.dp)) {
            scale(this.size.width / 64f, this.size.height / 64f, pivot = Offset.Zero) {
                val line = Stroke(2.5f, cap = StrokeCap.Round)
                drawOval(eye.copy(alpha = if (p.neon) 0.55f else 0.4f), Offset(17f, 56f), Size(30f, 6f))
                drawLine(ink, Offset(32f, 11f), Offset(32f, 5f), 2.5f, StrokeCap.Round)
                drawCircle(eye, 3f, Offset(32f, 5f)); drawCircle(ink, 3f, Offset(32f, 5f), style = line)
                if (claws) {
                    drawPath(Path().apply { moveTo(13f, 30f); quadraticTo(6f, 35f, 9f, 44f) }, ink, style = line)
                    drawPath(Path().apply { moveTo(51f, 30f); quadraticTo(58f, 35f, 55f, 44f) }, ink, style = line)
                }
                if (p.neon) drawCircle(ink.copy(alpha = 0.18f), 23f, Offset(32f, 31f), style = Stroke(5f))
                drawCircle(body, 20f, Offset(32f, 31f)); drawCircle(ink, 20f, Offset(32f, 31f), style = line)
                drawOval(band, Offset(17f, 40.5f), Size(30f, 9f)); drawOval(ink, Offset(17f, 40.5f), Size(30f, 9f), style = line)
                // At rest its lid is down: the eye a closed line.
                if (mood == "rest") drawLine(ink, Offset(26f, 29f), Offset(42f, 29f), 2.5f, StrokeCap.Round)
                else { drawCircle(if (p.neon) Color(0xFF0E0B18) else ink, 10f, Offset(34f, 28f)); drawCircle(eye, 7f, Offset(34f, 28f)); drawCircle(Style.balloon, 2.2f, Offset(31f, 25f)) }
            }
        }
        Badge(mark, markColour, androidx.compose.foundation.shape.RoundedCornerShape(50), p.type.label.copy(color = Style.balloon, letterSpacing = p.type.number.letterSpacing), Modifier.align(Alignment.TopEnd))
    }
}

/** A status stamp's colour: working in the in-progress colour, an invalid card in the alarm's, the rest muted. */
private fun Style.Palette.statusTone(stamp: String) = when (stamp) { "WORKING" -> tone("WORK"); "INVALID" -> tone("TODO"); else -> muted }

/**
 * The clanker's portrait window: a frame in its harness colour over a screentone wash of the same, the clanker in
 * it, and its status stamped across it when it is not idle. The console shows a framed glyph.
 */
@Composable
internal fun Portrait(harness: String, colours: Colours, stamp: String, modifier: Modifier, art: Int) {
    val p = LocalPalette.current
    val frame = colours.frame(harness, p)
    val shape = p.corner(4.dp)
    Box(
        modifier.inked(shape, frame, frame.copy(alpha = if (p.neon) 0.10f else 0.10f).compositeOver(p.surface), lift = 0.dp, width = 2.5.dp)
            .screentone(shape, if (p.neon) 0.22f else 0.20f, frame),
        contentAlignment = Alignment.Center,
    ) {
        Clanker(harness, colours, art)
        if (stamp.isNotEmpty()) Stamp(stamp, p.statusTone(stamp), Modifier.align(Alignment.BottomCenter).padding(bottom = 6.dp), tilt = -3f)
    }
}

/**
 * Energy (quota) as a gauge of ten cells, filled in its tone: high, mid, low or unknown. The console prints
 * GAUGE, "[######----]".
 */
@Composable
internal fun EnergyGauge(level: Int, tone: String, gauge: String, cell: Dp = 7.dp) {
    val p = LocalPalette.current
    // A stale level (the last good read, kept over a failed one) is grey, as an unknown one is.
    val colour = when (tone) { "high" -> p.tone("DONE"); "mid" -> p.tone("HOLD"); "low" -> p.tone("TODO"); else -> p.surfaceMuted }
    if (p.console) {
        Text(gauge.ifEmpty { "[??????????]" }, style = p.type.number.copy(color = colour))
        return
    }
    val cells = if (level < 0) 0 else Math.round(level / 10f).coerceIn(if (level > 0) 1 else 0, 10)
    Canvas(Modifier.size(width = cell * 10 + 2.dp * 9 + 8.dp, height = cell * 2)) {
        val c = cell.toPx()
        val gap = 2.dp.toPx()
        val pad = 3.dp.toPx()
        val w = (if (p.neon) 1.25f else 2f).dp.toPx()
        drawRoundRect(p.surfaceInk.copy(alpha = if (p.neon) 0.45f else 1f), Offset(w / 2, w / 2), Size(size.width - w - 3.dp.toPx(), size.height - w), CornerRadius(3.dp.toPx()), style = Stroke(w))
        drawRoundRect(p.surfaceInk.copy(alpha = if (p.neon) 0.45f else 1f), Offset(size.width - 3.dp.toPx(), size.height * 0.3f), Size(3.dp.toPx(), size.height * 0.4f), CornerRadius(1.dp.toPx()))
        val h = size.height - 2 * pad
        for (i in 0 until 10) {
            val x = pad + i * (c + gap) - 0.5.dp.toPx()
            val on = i < cells
            if (on && p.neon) drawRoundRect(colour.copy(alpha = 0.25f), Offset(x - 1.5f, pad - 1.5f), Size(c + 3f, h + 3f), CornerRadius(2.dp.toPx()))
            // Unknown is not empty: every cell greyed, so an unread quota never looks spent.
            drawRoundRect(if (level < 0) p.surfaceMuted.copy(alpha = 0.35f) else if (on) colour else p.rule, Offset(x, pad), Size(c, h), CornerRadius(1.dp.toPx()))
        }
    }
}

/** The class (harness) in its colour, then the loadout, on one line. */
@Composable
private fun ClassLine(card: JSONObject, colours: Colours, modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    val harness = card.optString("harness")
    val loadout = card.optString("loadout")
    Text(
        buildAnnotatedString {
            withStyle(SpanStyle(color = if (p.console) p.surfaceInk else colours.frame(card.optString("clanker"), p), fontWeight = FontWeight.Bold, letterSpacing = p.type.label.letterSpacing)) {
                append(harness.ifEmpty { "no harness" }.uppercase())
            }
            if (loadout.isNotEmpty()) append("  ·  $loadout")
        },
        style = p.type.meta.copy(color = p.surfaceMuted), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = modifier,
    )
}

/** A ticket's or card's header band: a small-caps LABEL on screentone, and a number at the right. */
@Composable
internal fun Band(label: String, number: String, modifier: Modifier = Modifier, trailing: @Composable () -> Unit = {}) {
    val p = LocalPalette.current
    val top = if (p.console) androidx.compose.ui.graphics.RectangleShape else androidx.compose.foundation.shape.RoundedCornerShape(topStart = 6.dp, topEnd = 6.dp)
    Column(modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().screentone(top, 0.13f).padding(start = 12.dp, end = 6.dp).heightIn(min = 36.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(if (p.console) "┌─ ${label.lowercase()}" else label.uppercase(), Modifier.weight(1f), style = p.type.label.copy(color = p.surfaceInk.copy(alpha = 0.85f)), maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (number.isNotEmpty()) Text(if (p.console) number else "Nº $number", Modifier.padding(end = 6.dp), style = p.type.number.copy(color = p.surfaceMuted))
            trailing()
        }
        Box(Modifier.fillMaxWidth().height(if (p.neon || p.console) 1.dp else 1.5.dp).background(if (p.neon) p.line.copy(alpha = 0.6f) else p.line))
    }
}

/** One printed row of a card or ticket: a LABEL column, then its value or controls, ruled off below. */
@Composable
internal fun FieldRow(label: String, modifier: Modifier = Modifier, last: Boolean = false, onClick: (() -> Unit)? = null, content: @Composable () -> Unit) {
    val p = LocalPalette.current
    Column(modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp)
                .then(if (onClick != null) Modifier.semantics { role = Role.Button }.clickable(onClick = onClick) else Modifier)
                .padding(horizontal = 12.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(if (p.console) label.lowercase() else label.uppercase(), Modifier.width(88.dp), style = p.type.label.copy(color = p.surfaceMuted))
            Box(Modifier.weight(1f)) { content() }
            if (onClick != null) Text("›", style = p.type.row.copy(color = p.surfaceMuted), modifier = Modifier.padding(start = 6.dp))
        }
        if (!last) Box(Modifier.padding(horizontal = 12.dp).fillMaxWidth().height(1.dp).background(p.rule))
    }
}

/** A value in a field row. */
@Composable
internal fun FieldValue(text: String, muted: Boolean = false, mono: Boolean = false, maxLines: Int = 2) {
    val p = LocalPalette.current
    Text(text, style = (if (mono) p.type.number else p.type.value).copy(color = if (muted) p.surfaceMuted else p.surfaceInk), maxLines = maxLines, overflow = TextOverflow.Ellipsis)
}

/** The clanker's full card: portrait, name, host, harness, model, quota, directives, history. */
@Composable
internal fun EnlistmentCard(card: JSONObject, colours: Colours, directives: List<JSONObject> = emptyList(), cast: JSONObject? = null, open: (String) -> Unit = {}) {
    val p = LocalPalette.current
    Column(Modifier.fillMaxWidth().inked(lift = 4.dp)) {
        Band("Clanker card", card.optString("serviceNo"))
        Column(Modifier.padding(12.dp)) {
            if (p.console) Text("(o)  ${card.optString("stamp").ifEmpty { "idle" }.lowercase()}", style = p.type.number.copy(color = p.muted))
            else Portrait(card.optString("clanker"), colours, card.optString("stamp"), Modifier.fillMaxWidth().height(172.dp), 116)
            Spacer(Modifier.height(10.dp))
            Text(card.optString("name"), style = p.type.masthead.copy(color = p.surfaceInk), maxLines = 1, overflow = TextOverflow.Ellipsis)
            ClassLine(card, colours)
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(p.rule))
        FieldRow("Host") {
            Column {
                FieldValue(card.optString("unit").ifEmpty { "none" }, muted = card.optString("unit").isEmpty())
                // Its host's load, as the hosts tab shows it.
                val load = card.optString("hostLoad")
                if (load.isNotEmpty()) Text(load, style = p.type.meta.copy(color = p.surfaceMuted))
            }
        }
        FieldRow("Harness") { FieldValue(card.optString("harness").ifEmpty { "none" }) }
        FieldRow("Model") { FieldValue(listOf(card.optString("model").ifEmpty { "harness default" }, card.optString("effort").ifEmpty { "default effort" }).joinToString(" · ")) }
        // Chosen on the desktop.
        if (cast != null) FieldRow("Voice") {
            val voice = VoiceSync.of(cast, card.optString("slug"), card.optString("harness"))
            Column {
                FieldValue(voice?.first?.optString("name") ?: "none", muted = voice == null)
                if (voice != null && voice.second.isNotEmpty()) Text(voice.second, style = p.type.meta.copy(color = p.surfaceMuted))
            }
        }
        val energy = card.optString("energyText")
        FieldRow("Quota", last = card.optString("terminal").isEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                EnergyGauge(card.optInt("batteryLevel", -1), card.optString("batteryTone", "unknown"), card.optString("gauge"))
                val account = card.optString("batteryAccount")
                FieldValue(energy.ifEmpty { "unknown" } + if (account.isNotEmpty()) " · $account" else "", muted = card.optInt("batteryLevel", -1) < 0, maxLines = 6)
                val detail = card.optString("energyDetail")
                if (detail.isNotEmpty()) Text(detail, style = p.type.meta.copy(color = p.surfaceMuted))
            }
        }
        val term = card.optString("terminal")
        if (term.isNotEmpty()) FieldRow("Terminal", last = true) { FieldValue(term, mono = true) }
        val problems = card.optJSONArray("problems").strings()
        if (problems.isNotEmpty()) Text(problems.joinToString("; "), Modifier.padding(12.dp), style = p.type.meta.copy(color = p.tone("TODO"), fontWeight = FontWeight.Bold))
    }
    Spacer(Modifier.height(4.dp))
    SectionRule("DIRECTIVES")
    val orders = card.optString("instructions")
    val style = (if (orders.length > 280) p.type.body else p.type.lettering)
    // As Org reads them (heading.mjs orgRows; Jon, 2026-12-10): headings, paragraphs with their markup, lists, blocks.
    if (directives.isNotEmpty()) Column(Modifier.fillMaxWidth().inked(lift = 2.dp).padding(horizontal = 12.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (r in directives) {
            if (r.optString("kind") == "heading") Text(r.optString("title"), Modifier.padding(top = 4.dp), style = p.type.row.copy(color = p.surfaceInk))
            else r.optJSONObject("block")?.let { OrgBlocks(listOf(it), p.surfaceInk, p.surfaceMuted, style, open, null) }
        }
    } else Text(
        orders.ifEmpty { "No directives." },
        Modifier.fillMaxWidth().inked(lift = 2.dp).padding(horizontal = 12.dp, vertical = 10.dp),
        style = style.copy(color = if (orders.isEmpty()) p.surfaceMuted else p.surfaceInk),
    )
    if (card.optInt("runs", 0) > 0) {
        SectionRule("HISTORY")
        Column(Modifier.fillMaxWidth().inked(lift = 2.dp).padding(vertical = 4.dp)) {
            val parts = listOf(card.optString("statsLine")) +
                listOfNotNull(card.optInt("handoffs", 0).takeIf { it > 0 }?.let { "$it handed off" }, card.optInt("parked", 0).takeIf { it > 0 }?.let { "$it parked" })
            Text(parts.joinToString(" · "), Modifier.padding(horizontal = 12.dp, vertical = 8.dp), style = p.type.meta.copy(color = p.surfaceInk, fontWeight = FontWeight.Bold))
            for (r in card.optJSONArray("recentRuns").objects()) {
                val outcome = r.optString("outcome")
                val tone = when (outcome) { "done" -> p.tone("DONE"); "look" -> p.tone("LOOK"); "handoff", "parked" -> p.tone("TODO"); "running" -> p.tone("WORK"); else -> p.surfaceMuted }
                Row(Modifier.fillMaxWidth().heightIn(min = 36.dp).padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Stamp(outcome.ifEmpty { "run" }, tone, Modifier.width(70.dp), tilt = 0f)
                    Text(r.optString("taskTitle"), Modifier.weight(1f), style = p.type.meta.copy(color = p.surfaceInk), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(r.optString("duration"), style = p.type.number.copy(color = p.surfaceMuted))
                }
            }
        }
    }
}

/** What the clanker form sends: the card's fields, as Link.editClankerCard's "save" takes them. */
internal data class Enlistment(val name: String, val host: String, val harness: String, val model: String, val effort: String, val instructions: String)

/**
 * A blank clanker card to fill in, or a clanker's card to edit: name, host, harness and effort as stamp rows, model and
 * directives. Destroying asks once more before it archives the clanker's folder.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun EnlistForm(card: JSONObject?, hosts: List<String>, colours: Colours, busy: Boolean, notice: String, onSave: (Enlistment) -> Unit, onDischarge: () -> Unit, template: JSONObject? = null) {
    val p = LocalPalette.current
    // A clone (TEMPLATE, with no CARD): a new card with its fields filled in but the name, which the new clanker needs its own of.
    val from = card ?: template
    val key = card?.optString("slug") ?: template?.optString("slug")?.let { "__clone__$it" } ?: "__new__"
    var name by remember(key) { mutableStateOf(card?.optString("name") ?: "") }
    var host by remember(key) { mutableStateOf(from?.optString("host")?.ifEmpty { null } ?: hosts.firstOrNull().orEmpty()) }
    var harness by remember(key) { mutableStateOf(from?.optString("harness")?.takeIf { it in colours.harnesses } ?: "claude") }
    var model by remember(key) { mutableStateOf(from?.optString("model") ?: "") }
    var effort by remember(key) { mutableStateOf(from?.optString("effort") ?: if (from == null) "high" else "") }
    var orders by remember(key) { mutableStateOf(from?.optString("instructions") ?: "") }
    var discharging by remember(key) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().inked(lift = 4.dp)) {
        Band(if (card != null) "Clanker card · edit" else if (template != null) "Clanker card · clone of ${template.optString("name")}" else "Clanker card · new", card?.optString("serviceNo") ?: "")
        Row(Modifier.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            if (!p.console) Portrait(harness, colours, "", Modifier.size(64.dp), 50)
            Column(Modifier.weight(1f)) {
                RuledField(name, { name = it }, "Name", placeholder = "e.g. pax")
            }
        }
        FieldRow("Host") {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) { for (h in hosts) Stamp(h, p.line, on = host == h, tilt = 0f) { host = h } }
        }
        if (host !in hosts) Box(Modifier.padding(horizontal = 12.dp)) { RuledField(host, { host = it }, "Other host", placeholder = "host name", mono = true) }
        FieldRow("Harness") {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) { for (h in colours.harnesses) Stamp(h, colours.frame(h, p), on = harness == h, tilt = 0f) { harness = h } }
        }
        Box(Modifier.padding(horizontal = 12.dp, vertical = 4.dp)) { RuledField(model, { model = it }, "Model", placeholder = "harness default", mono = true) }
        FieldRow("Effort") {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) { for (e in colours.efforts) Stamp(e.ifEmpty { "default" }, p.line, on = effort == e, tilt = 0f) { effort = e } }
        }
        Spacer(Modifier.height(8.dp))
    }
    SectionRule("DIRECTIVES")
    MemoField(orders, { orders = it }, "Role, skills, voice…", lines = 4)
    if (busy || notice.isNotEmpty()) Text(
        if (busy) "saving…" else notice, Modifier.padding(top = 8.dp),
        style = p.type.meta.copy(color = if (busy || notice == "saved") p.muted else p.accent, fontWeight = FontWeight.Bold),
    )
    FlowRow(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        PressTab(if (card == null) "Create" else "Save card", { onSave(Enlistment(name, host, harness, model, effort, orders)) }, kind = Press.Primary, enabled = !busy)
        if (card != null && !discharging) PressTab("Destroy", { discharging = true }, kind = Press.Danger, enabled = !busy)
        if (card != null && discharging) {
            PressTab("Confirm destroy", onDischarge, kind = Press.Danger, enabled = !busy)
            PressTab("Keep", { discharging = false }, kind = Press.Quiet)
        }
    }
}

