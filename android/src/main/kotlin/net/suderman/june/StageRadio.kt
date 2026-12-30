package net.suderman.june

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin

// What Workshop Radio draws over June's stage, as the desktop's StageBumper, StageCrawl, StageBurst and StageBoard. Each is
// painted in one canvas by the same measures, so the two look alike.

private val Ink = Color(0xFF1B1A1F)
private val Paper = Color(0xFFFFFCF5)
private val Red = Color(0xFFE5352B)
private val Amber = Color(0xFFFFC93C)
private val Leaf = Color(0xFF5DBB63)
private val Landing = CubicBezierEasing(0.2f, 1.7f, 0.5f, 1f)
/** The headlines, in dp. */
internal const val CrawlHeight = 28f

/** The colours of a story's part of the programme (desktop/radio.mjs TONES). */
internal class Livery(raw: JSONObject?) {
    val ground = Style.color(raw?.optString("ground")?.ifEmpty { null } ?: "#53b1e6")
    val deep = Style.color(raw?.optString("deep")?.ifEmpty { null } ?: "#1d4f91")
    val pop = Style.color(raw?.optString("pop")?.ifEmpty { null } ?: "#ffc93c")
}

/** Printed dots over AREA, large along its foot and gone further up. */
private fun DrawScope.dots(area: Rect, ink: Color, pitch: Float) = clipRect(area.left, area.top, area.right, area.bottom) {
    val up = pitch / 2
    var row = 0
    while (row * up < area.height + pitch) {
        val r = pitch * 0.46f * (1 - row * up / max(1f, area.height * 0.8f))
        if (r < 0.5f) break
        var x = area.left + row % 2 * up
        while (x < area.right + pitch) { drawCircle(ink, r, Offset(x, area.bottom - row * up)); x += pitch }
        row++
    }
}
/** What a card stands on: a broad slant of its shade across its colour. */
internal fun DrawScope.ground(tone: Livery, unit: Float) {
    drawRect(tone.ground)
    rotate(-14f, Offset(size.width / 2, size.height * 0.61f)) { drawRect(tone.deep.copy(alpha = 0.9f), Offset(-size.width * 0.3f, size.height * 0.36f), Size(size.width * 1.6f, size.height * 0.5f)) }
    dots(Rect(Offset.Zero, size), tone.deep.copy(alpha = 0.6f), 17 * unit)
}

// ---- The announcement ----

/** How it goes from one story to the next: ON sweeps the stage, its name lands, and it sweeps off as the voice begins. */
@Composable
internal fun Bumper(on: JSONObject?, moving: Boolean, head: Float, modifier: Modifier) {
    var last by remember { mutableStateOf(on) }
    // 0 is not here yet, 1 covers the stage, 2 is past it.
    val way = remember { Animatable(if (on == null) 0f else 1f) }
    val land = remember { Animatable(if (on == null) 0f else 1f) }
    LaunchedEffect(on?.optLong("at"), moving) {
        if (on != null) {
            last = on
            if (!moving) { way.snapTo(1f); land.snapTo(1f); return@LaunchedEffect }
            if (way.value >= 1f) { way.snapTo(0f); land.snapTo(0f) }
            launch { delay(130); land.animateTo(1f, tween(340, easing = Landing)) }
            way.animateTo(1f, tween(260, easing = LinearOutSlowInEasing))
        } else if (way.value > 0f && way.value < 2f) {
            if (moving) way.animateTo(2f, tween(300, easing = FastOutLinearInEasing))
            way.snapTo(0f); land.snapTo(0f)
        }
    }
    val shown = last ?: return
    if (way.value <= 0f || way.value >= 2f) return
    val tone = remember(shown) { Livery(shown.optJSONObject("tone")) }
    val name = shown.optString("name")
    val foot = LocalFoot.current
    val measurer = rememberTextMeasurer()
    Canvas(modifier.clipToBounds().semantics { contentDescription = name }) {
        val lean = size.height * 0.28f
        val span = size.width + 2 * lean
        fun slab(late: Float): Pair<Path, Float> {
            val cover = (way.value * (1 + late) - late).coerceIn(0f, 1f)
            val gone = ((way.value - 1) * (1 + late)).coerceIn(0f, 1f)
            val x = -lean + span * (cover - 1) + span * gone
            return Path().apply { moveTo(x + lean, 0f); lineTo(x + span, 0f); lineTo(x + span - lean, size.height); lineTo(x, size.height); close() } to x
        }
        drawPath(slab(0f).first, Ink)
        drawPath(slab(0.18f).first, tone.deep)
        val (front, x) = slab(0.4f)
        drawPath(front, tone.ground)
        dots(Rect(max(0f, x + lean), 0f, min(size.width, x + span - lean), size.height).let { if (it.right <= it.left) Rect.Zero else it }, tone.deep.copy(alpha = 0.55f), 15 * density)
        if (land.value <= 0f) return@Canvas
        val room = size.height - (head * density) - foot.toPx()
        val grand = shown.optInt("ms") > 2000
        val big = max(22 * density, min(size.width * (if (name.length > 14) 0.085f else 0.115f), room * 0.2f))
        val words = lay(measurer, name, Style.display, big, (size.width * 0.86f).toInt(), lines = 2, align = TextAlign.Center, tight = 1.02f)
        val station = if (grand && name != "Workshop Radio") lay(measurer, "Workshop Radio, with June", Style.lettering, max(min(15 * density, size.width * 0.052f), size.width * 0.036f), size.width.toInt(), FontWeight.Bold) else null
        val pad = big * 0.3f
        val high = words.size.height + 2 * pad
        val more = station?.let { it.size.height + 12 * density } ?: 0f
        val middle = Offset(size.width / 2, head * density + room / 2 - more / 2)
        val gone = (way.value - 1).coerceAtLeast(0f)
        val seen = (1 - gone * 2.4f).coerceIn(0f, 1f)
        translate(gone * size.width * 0.6f, 0f) {
            rotate(-5f, middle) {
                val across = size.width * 1.2f * min(1f, land.value)
                val top = middle.y - high / 2
                drawRect(Ink.copy(alpha = seen), Offset(-size.width * 0.1f, top), Size(across, high))
                drawRect(tone.pop.copy(alpha = seen), Offset(-size.width * 0.1f, top + high), Size(across, max(4 * density, size.height * 0.012f)))
                scale(1.9f - 0.9f * land.value, middle) { drawText(words, Paper, Offset(middle.x - words.size.width / 2, top + pad), alpha = min(seen, land.value * 2.5f).coerceIn(0f, 1f)) }
                if (station != null) {
                    val wide = station.size.width + 24 * density
                    val at = Offset(middle.x - wide / 2, top + high + min(size.height * 0.05f, room * 0.06f))
                    drawRect(tone.pop.copy(alpha = seen), at, Size(wide, more))
                    drawRect(Ink.copy(alpha = seen), at, Size(wide, more), style = Stroke(2.5f * density))
                    // The one shade its words cannot be white on.
                    drawText(station, if (tone.pop == Red) Paper else Ink, at + Offset(12 * density, 6 * density), alpha = seen)
                }
            }
        }
    }
}

// ---- The headlines ----

/** What is on the go, what has a question and what is next, in a line along the top, with the time. Where little is to move, one stands at a time. */
@Composable
internal fun Crawl(headlines: String, tone: Livery, moving: Boolean, runs: Boolean, modifier: Modifier) {
    // A new list waits for the old one to have run through.
    var shown by remember { mutableStateOf(headlines) }
    val coming = remember { arrayOf(headlines) }
    coming[0] = headlines
    val lines = remember(shown) { JSONArray(shown).let { l -> List(l.length()) { l.getJSONObject(it).let { h -> h.optString("tag") to h.optString("text") } } } }
    val measurer = rememberTextMeasurer(64)
    var at by remember { mutableStateOf(0f) }
    var nth by remember { mutableStateOf(0) }
    var time by remember { mutableStateOf(LocalTime.now()) }
    val run = remember { floatArrayOf(1f) }
    LaunchedEffect(Unit) { while (true) { time = LocalTime.now(); delay(5000) } }
    LaunchedEffect(moving, runs) {
        if (!runs) return@LaunchedEffect
        if (!moving) { while (true) { delay(5000); nth++; if (nth % max(1, lines.size) == 0) shown = coming[0] } }
        var was = 0L
        while (true) {
            delay(24)
            withFrameNanos { now ->
                if (was != 0L) at += min(0.1f, (now - was) / 1e9f) * 46
                was = now
                if (at >= run[0]) { at = 0f; shown = coming[0] }
            }
        }
    }
    Canvas(modifier.clipToBounds().semantics { contentDescription = lines.joinToString(". ") { "${it.first}: ${it.second}" } }) {
        drawRect(Ink)
        val clock = lay(measurer, "${time.hour}:${"%02d".format(time.minute)}", Style.display, 14 * density, 400 * density.toInt())
        val edge = size.width - clock.size.width - 18 * density
        clipRect(0f, 0f, edge, size.height) {
            var x = if (moving) -at * density else 0f
            fun one(tag: String, text: String) {
                val asks = tag == "Question"
                val name = lay(measurer, tag, Style.caption, 12 * density, 2000, FontWeight.Bold)
                val wide = name.size.width + 12 * density
                if (x + wide > 0 && x < edge) {
                    val tall = 19 * density
                    drawRect(if (asks) Red else tone.ground, Offset(x, (size.height - tall) / 2), Size(wide, tall))
                    drawText(name, if (asks) Paper else Ink, Offset(x + 6 * density, (size.height - name.size.height) / 2))
                }
                x += wide + 8 * density
                val says = lay(measurer, text, Style.caption, 14 * density, 6000, FontWeight.Medium)
                if (x + says.size.width > 0 && x < edge) drawText(says, Paper, Offset(x, (size.height - says.size.height) / 2))
                x += says.size.width + 24 * density
            }
            if (lines.isEmpty()) return@clipRect
            if (!moving) lines[nth % lines.size].let { one(it.first, it.second) }
            else {
                val from = x
                for ((tag, text) in lines) one(tag, text)
                run[0] = (x - from) / density
                // The same again until the stage is full.
                while (x < edge) for ((tag, text) in lines) one(tag, text)
            }
        }
        drawRect(tone.ground, Offset(edge, 0f), Size(size.width - edge, size.height))
        drawText(clock, Ink, Offset(edge + 9 * density, (size.height - clock.size.height) / 2))
        drawRect(tone.ground, Offset(0f, size.height - 2 * density), Size(size.width, 2 * density))
    }
}

// ---- A word as a line ends ----

/** A word that bursts in beside her face, in a comic's jagged balloon, and is gone. */
@Composable
internal fun Pop(pop: JSONObject?, tone: Livery, moving: Boolean, face: Offset, tall: Float, head: Float) {
    val id = pop?.optString("id").orEmpty()
    val word = pop?.optString("word").orEmpty()
    // One that was said before this came on screen is over.
    val first = remember { arrayOf<String?>(id) }
    val near = remember { Animatable(0f) }
    var said by remember { mutableStateOf("") }
    LaunchedEffect(id) {
        if (id == first[0] || word.isEmpty() || !moving) { near.snapTo(0f); return@LaunchedEffect }
        first[0] = null
        said = word
        near.snapTo(0f); near.animateTo(1f, tween(240, easing = CubicBezierEasing(0.2f, 2.2f, 0.5f, 1f)))
        delay(1250); near.animateTo(0f, tween(150))
    }
    if (near.value <= 0.02f || said.isEmpty()) return
    val measurer = rememberTextMeasurer()
    Canvas(Modifier.fillMaxSize()) {
        val big = (size.width * 0.055f).coerceIn(22 * density, 40 * density)
        val text = lay(measurer, said, Style.display, big, size.width.toInt())
        val w = text.size.width + big * 2.6f
        val h = text.size.height + big * 1.9f
        val beside = if (face.x > size.width / 2) face.x - tall * 0.8f - w else face.x + tall * 0.8f
        val at = Offset(beside.coerceIn(6 * density, max(6 * density, size.width - w - 6 * density)) + w / 2, max((head + 10) * density + h / 2, face.y - tall * 0.5f))
        rotate(-9f, at) {
            scale(near.value, at) {
                val star = Path()
                val n = 15
                for (i in 0 until 2 * n) {
                    val a = i * PI.toFloat() / n
                    val r = if (i % 2 == 1) 0.74f else 0.93f + 0.07f * sin(i * 2.3f)
                    val p = Offset(at.x + w / 2 * r * cos(a), at.y + h / 2 * r * sin(a))
                    if (i == 0) star.moveTo(p.x, p.y) else star.lineTo(p.x, p.y)
                }
                star.close()
                drawPath(star, tone.pop)
                drawPath(star, Ink, style = Stroke(3 * density, join = StrokeJoin.Miter, miter = 6f))
                drawText(text, if (tone.pop == Red) Paper else Ink, Offset(at.x - text.size.width / 2, at.y - text.size.height / 2))
            }
        }
    }
}

// ---- What is held up ----

/** TEXT in FAMILY, PX high, at most WIDE pixels across and cut short after LINES. */
private fun DrawScope.lay(measurer: TextMeasurer, text: String, family: FontFamily, px: Float, wide: Int, weight: FontWeight = FontWeight.Normal, lines: Int = 1, align: TextAlign = TextAlign.Start, tight: Float = 1.1f): TextLayoutResult =
    measurer.measure(text, TextStyle(fontFamily = family, fontWeight = weight, fontSize = (px / density / fontScale).sp, lineHeight = (px * tight / density / fontScale).sp, textAlign = align), TextOverflow.Ellipsis, maxLines = lines, constraints = Constraints(maxWidth = max(1, wide)), density = Density(density, fontScale))

/** The high of each picture's inside, of 556 across (desktop/StageBoard.qml). */
private val Highs = mapOf("clock" to 236f, "letter" to 278f, "gauge" to 216f, "sky" to 262f, "count" to 244f, "note" to 262f)
private val Skies = mapOf("clear-night" to "Clear night", "cloudy" to "Cloudy", "fog" to "Fog", "hail" to "Hail", "lightning" to "Storm", "lightning-rainy" to "Storm", "partlycloudy" to "Partly cloudy", "pouring" to "Pouring", "rainy" to "Rain", "snowy" to "Snow", "snowy-rainy" to "Sleet", "sunny" to "Sunny", "windy" to "Windy", "windy-variant" to "Windy")

/**
 * One graphic of the radio's (src/radio-desk.ts Show), WIDE dp across: a clock with the time that is coming, a running order,
 * a letter, a fuel gauge, the sky, one large number, or a note pinned up. It fills in as it comes up.
 */
@Composable
internal fun Board(card: JSONObject, wide: Float, palette: Style.Palette, moving: Boolean, time: () -> Float) {
    val show = card.getJSONObject("show")
    val look = show.optString("look")
    val tone = remember(card) { Livery(card.optJSONObject("tone")) }
    val grown = remember { Animatable(if (moving) 0f else 1f) }
    LaunchedEffect(Unit) { grown.animateTo(1f, tween(1100, easing = LinearEasing)) }
    val measurer = rememberTextMeasurer(48)
    val rows = remember(card) { show.optJSONArray("rows").let { l -> List(l?.length() ?: 0) { l!!.getJSONObject(it).let { r -> r.optString("when") to r.optString("what") } } } }
    val more = show.optInt("more")
    // A line of the running order may take two: as high as the longest of them would be.
    val each = rows.map { if (it.second.length > (if (rows.any { r -> r.first.isNotEmpty() }) 27 else 36)) 66f else 56f }
    val high = (if (look == "list") each.sum() + 10 * (rows.size - 1) + (if (more > 0) 38 else 0) else Highs[look] ?: 244f) + 56
    val shape = RoundedCornerShape(5.dp)
    Box(Modifier.size(wide.dp, (high * wide / 620).dp).background(palette.surface, shape).border(2.5.dp, if (palette.neon) palette.line else Ink, shape)) {
        Canvas(Modifier.fillMaxSize()) {
            val by = size.width / 620
            // Everything below is in the desktop's own measures.
            Pen(this, measurer, by, tone, palette, { grown.value }, if (moving) time() else 0f, moving).run {
                scope.translate(32 * by, 28 * by) {
                    when (look) {
                        "clock" -> clock(show); "list" -> list(rows, each, more); "letter" -> letter(show); "gauge" -> gauge(show)
                        "sky" -> sky(show); "count" -> count(show); "note" -> note(show)
                    }
                }
            }
        }
    }
}

private class Pen(val scope: DrawScope, val measurer: TextMeasurer, val by: Float, val tone: Livery, val palette: Style.Palette, val whole: () -> Float, val time: Float, val moving: Boolean) {
    val ink = palette.surfaceInk
    /** How far something has come that sets off at FROM of the whole and takes FOR of it, with a little spring. */
    fun part(from: Float, takes: Float): Float { val x = ((whole() - from) / takes).coerceIn(0f, 1f); return if (x >= 1) 1f else 1 + 2.4f * (x - 1).pow(3) + 1.4f * (x - 1).pow(2) }
    fun at(x: Float, y: Float) = Offset(x * by, y * by)
    fun box(x: Float, y: Float, w: Float, h: Float, fill: Color, line: Color = Color.Transparent, thick: Float = 0f, round: Float = 0f) {
        scope.drawRoundRect(fill, at(x, y), Size(w * by, h * by), CornerRadius(round * by))
        if (thick > 0) scope.drawRoundRect(line, at(x + thick / 2, y + thick / 2), Size((w - thick) * by, (h - thick) * by), CornerRadius(max(0f, round - thick / 2) * by), Stroke(thick * by))
    }
    fun disc(x: Float, y: Float, r: Float, fill: Color, thick: Float = 0f) { scope.drawCircle(if (thick > 0) Ink else fill, r * by, at(x, y)); if (thick > 0) scope.drawCircle(fill, (r - thick) * by, at(x, y)) }
    fun words(text: String, family: FontFamily, px: Float, wide: Float, weight: FontWeight = FontWeight.Bold, lines: Int = 1, align: TextAlign = TextAlign.Start) = scope.lay(measurer, text, family, px * by, (wide * by).toInt(), weight, lines, align)
    /** A large figure, made smaller where MOST, what it counts up to, would not fit WIDE. */
    fun figure(text: String, px: Float, wide: Float, most: String = text): TextLayoutResult {
        val full = wide(words(most, Style.display, px, 4000f, FontWeight.Normal))
        return words(text, Style.display, px * min(1f, wide / max(1f, full)), 4000f, FontWeight.Normal)
    }
    fun put(it: TextLayoutResult, color: Color, x: Float, y: Float, alpha: Float = 1f) = scope.drawText(it, color, at(x, y), alpha = alpha)
    fun wide(it: TextLayoutResult) = it.size.width / by
    fun high(it: TextLayoutResult) = it.size.height / by
    /** Texts one under another, GAP apart, about the middle of HIGH. */
    fun column(x: Float, high: Float, gap: Float, vararg texts: Pair<TextLayoutResult, Color>) {
        var y = (high - texts.sumOf { high(it.first).toDouble() }.toFloat() - gap * (texts.size - 1)) / 2
        for ((text, color) in texts) { put(text, color, x, y); y += high(text) + gap }
    }
    fun turned(degrees: Float, x: Float, y: Float, near: Float = 1f, draw: () -> Unit) = scope.rotate(degrees, at(x, y)) { scale(near, at(x, y)) { draw() } }
    /** A rubber stamp, struck as the last thing, its right end at X and its foot at Y. */
    fun stamp(says: String, color: Color, x: Float, y: Float) {
        val text = words(says, Style.display, 24f, 400f, FontWeight.Normal)
        val struck = part(0.62f, 0.2f); val w = wide(text) + 24; val h = high(text) + 10
        val seen = (struck * 1.2f).coerceIn(0f, 0.92f)
        if (says.isNotEmpty() && seen > 0) turned(-8f, x - w / 2, y - h / 2, 2 - struck) { box(x - w, y - h, w, h, Color.Transparent, color.copy(alpha = seen), 4f, 4f); put(text, color, x - w + 12, y - h + 5, seen) }
    }

    fun clock(show: JSONObject) {
        // As it is said, which where the phone is may be another hour.
        val time = show.optString("time").ifEmpty { Instant.ofEpochMilli(show.optLong("at")).atZone(ZoneId.systemDefault()).run { "$hour:${"%02d".format(minute)}" } }
        val (hour, minute) = time.split(":").mapNotNull { it.toIntOrNull() }.let { if (it.size == 2) it else listOf(0, 0) }
        val minutes = ((show.optLong("at") - System.currentTimeMillis()) / 60000f).roundToInt()
        disc(118f, 118f, 118f, Paper, 7f)
        // From now until then, where that is less than an hour.
        if (minutes in 1..59) scope.drawArc(tone.ground, minute * 6f - 90 - minutes * 6, minutes * 6 * max(0.01f, part(0.1f, 0.6f)), true, at(18f, 18f), Size(200 * by, 200 * by))
        for (i in 0 until 12) turned(i * 30f, 118f, 118f) { val w = if (i % 3 == 0) 9f else 5f; box(118 - w / 2, 15f, w, if (i % 3 == 0) 23f else 13f, Ink) }
        turned((hour % 12 + minute / 60f) * 30 * part(0f, 0.7f), 118f, 118f) { box(111.5f, 62f, 13f, 66f, Ink, round = 5f) }
        turned(minute * 6 * part(0f, 0.7f), 118f, 118f) { box(113.5f, 30f, 9f, 98f, Ink, round = 4f) }
        disc(118f, 118f, 12.5f, tone.pop, 4f)
        val big = figure(time, 88f, 290f)
        val soon = if (minutes in 1..89) "in $minutes min" else if (minutes < 0) "since then" else ""
        val tag = words(soon, Style.caption, 24f, 280f)
        val what = words(show.optString("what"), Style.caption, 32f, 290f, lines = 3)
        val middle = if (soon.isEmpty()) 0f else high(tag) + 16
        var y = (236 - high(big) - middle - high(what) - 4) / 2
        put(big, ink, 266f, y); y += high(big) + 2
        if (soon.isNotEmpty()) { turned(0f, 266f, y + high(tag) / 2, part(0.4f, 0.3f)) { box(266f, y, wide(tag) + 22, high(tag) + 8, tone.ground, Ink, 3f); put(tag, Ink, 277f, y + 4) }; y += middle }
        put(what, ink, 266f, y + 2)
    }
    fun list(rows: List<Pair<String, String>>, each: List<Float>, more: Int) {
        val timed = rows.any { it.first.isNotEmpty() }
        val left = if (timed) 138f else 0f
        var y = 0f
        for ((i, row) in rows.withIndex()) {
            val come = part(0.06f + i * 0.13f, 0.34f)
            val seen = (come * 1.6f).coerceIn(0f, 1f)
            val x = (1 - come) * -90
            if (timed) {
                val says = row.first.ifEmpty { "all day" }
                box(x, y, 122f, each[i], (if (i == 0) tone.deep else tone.ground).copy(alpha = seen), Ink.copy(alpha = seen), 3f)
                val tag = words(says, Style.display, if (says.length > 5) 19f else 25f, 112f, FontWeight.Normal)
                put(tag, if (i == 0) Paper else Ink, x + 61 - wide(tag) / 2, y + (each[i] - high(tag)) / 2, seen)
            }
            val what = words(row.second, Style.caption, 27f, 556 - left, lines = 2)
            put(what, ink, x + left, y + (each[i] - high(what)) / 2, seen)
            y += each[i] + 10
        }
        if (more > 0) put(words("and $more more", Style.caption, 22f, 400f), palette.surfaceMuted, left, y)
    }
    fun letter(show: JSONObject) {
        box(0f, 0f, 556f, 274f, Color(0xFFFFF6DF), round = 4f)
        // Airmail's stripes, along its foot.
        scope.clipRect(4 * by, 253 * by, 552 * by, 270 * by) {
            for (i in 0 until 16 step 2) { val x = 4f + i * 36; drawPath(Path().apply { moveTo(x * by, 253 * by); lineTo((x + 36) * by, 253 * by); lineTo((x + 26) * by, 270 * by); lineTo((x - 10) * by, 270 * by); close() }, if (i % 4 == 0) tone.ground else tone.deep) }
        }
        // Its flap, folding down as it lands.
        scope.drawPath(Path().apply { moveTo(4 * by, 4 * by); lineTo(278 * by, (4 + 104 * part(0f, 0.4f)) * by); lineTo(552 * by, 4 * by) }, Ink.copy(alpha = 0.4f), style = Stroke(3 * by))
        box(0f, 0f, 556f, 274f, Color.Transparent, Ink, 4f, 4f)
        turned(4f, 478f, 82f, part(0.3f, 0.25f)) {
            box(426f, 24f, 104f, 116f, Paper); box(433f, 31f, 90f, 102f, tone.ground)
            scope.dots(Rect(at(433f, 31f), at(523f, 133f)), tone.deep.copy(alpha = 0.8f), 11 * by)
            box(424f, 22f, 108f, 120f, Color.Transparent, Ink, 2f)
            val by = show.optString("by").replace(Regex("^(on|by) "), "").replace("in a message", "post")
            val text = words(by, Style.display, if (by.length > 6) 16f else 21f, 90f, FontWeight.Normal)
            turned(-8f, 478f, 82f) { put(text, Ink, 478 - wide(text) / 2, 82 - high(text) / 2) }
        }
        put(words("From", Style.lettering, 23f, 200f, FontWeight.Medium), Color(0xFF5B5560), 34f, 92f)
        val from = show.optString("from")
        put(words(from, Style.lettering, if (from.length > 18) 34f else 48f, 366f, lines = 2), Ink, 34f, 122f)
        val waits = max(1, ((System.currentTimeMillis() - show.optLong("at", System.currentTimeMillis())) / 60000f).roundToInt())
        stamp(if (show.optBoolean("late")) "Still waiting" else if (waits < 90) "Waiting $waits min" else if (waits < 36 * 60) "Waiting ${(waits / 60f).roundToInt()} h" else "Waiting ${(waits / 1440f).roundToInt()} days", Color(0xFFC2281D), 526f, 234f)
    }
    fun gauge(show: JSONObject) {
        val value = show.optDouble("value").toFloat().coerceIn(0f, 100f)
        // What there is too little of is red when low, what there is too much of when high.
        val lasts = show.optBoolean("left")
        fun ring(from: Float, sweep: Float, color: Color, thick: Float, out: Float) = scope.drawArc(color, from, sweep, false, at(out + thick / 2, out + thick / 2), Size((340 - 2 * out - thick) * by, (340 - 2 * out - thick) * by), style = Stroke(thick * by))
        ring(180f, 180f, Ink, 58f, 0f)
        ring(181f, 53f, if (lasts) Red else Leaf, 46f, 6f); ring(235f, 70f, Amber, 46f, 6f); ring(306f, 53f, if (lasts) Leaf else Red, 46f, 6f)
        // It overshoots, and trembles where it stops.
        turned(-90 + 180 * value / 100 * part(0.05f, 0.75f) + if (moving && whole() >= 1) sin(time * 23) * 0.9f else 0f, 170f, 170f) { box(164f, 22f, 12f, 158f, ink, palette.surface, 2f, 6f) }
        disc(170f, 170f, 22f, tone.pop, 5f)
        var y = 6f
        figure("${(value * min(1f, whole() * 1.3f)).roundToInt()}%", 76f, 186f, "${value.roundToInt()}%").let { put(it, ink, 366f, y); y += high(it) + 2 }
        words(show.optString("what"), Style.caption, 27f, 190f, lines = 2).let { put(it, ink, 366f, y); y += high(it) + 4 }
        put(words(show.optString("under"), Style.caption, 21f, 190f, FontWeight.Medium, 2), palette.surfaceMuted, 366f, y)
        put(words(if (lasts) "empty" else "idle", Style.lettering, 20f, 120f), ink, 8f, 188f)
        words(if (lasts) "full" else "flat out", Style.lettering, 20f, 120f).let { put(it, ink, 338 - wide(it), 188f) }
    }
    fun sky(show: JSONObject) {
        val sort = show.optString("sky")
        val night = sort == "clear-night"
        val snow = Regex("snow|hail").containsMatchIn(sort); val rain = Regex("rain|pour|lightning").containsMatchIn(sort)
        val clouds = snow || rain || Regex("cloud|fog|wind").containsMatchIn(sort)
        val partly = sort == "partlycloudy"
        box(0f, 0f, 300f, 258f, if (night) Color(0xFF26305C) else if (clouds && !partly) Color(0xFF9DB7C9) else Color(0xFF7ECBF0))
        scope.clipRect(6 * by, 6 * by, 294 * by, 252 * by) {
            dots(Rect(at(6f, 6f), at(294f, 252f)), Color.White.copy(alpha = 0.35f), 15 * by)
            if (!clouds || partly) disc((if (clouds) 40f else 100f) + 53, 127 + 90 * (1 - part(0f, 0.6f)), 53f, if (night) Color(0xFFF4ECD0) else Amber, 5f)
            if (clouds) {
                val x = 58 + (1 - part(0f, 0.5f)) * -220 + if (moving) sin(time * 0.8f) * 7 else 0f
                val puffs = listOf(Triple(0f, 36f, 80f), Triple(46f, 6f, 104f), Triple(112f, 30f, 84f))
                for ((px, py, w) in puffs) disc(x + px + w / 2, 66 + py + w / 2, w / 2 + 5, Ink)
                box(x + 25, 141f, 146f, 46f, Ink, round = 20f)
                for ((px, py, w) in puffs) disc(x + px + w / 2, 66 + py + w / 2, w / 2, Paper)
                box(x + 30, 136f, 136f, 46f, Paper, round = 20f)
            }
            if (snow || rain) for (i in 0 until 16) {
                val fall = ((if (moving) time * (if (snow) 0.35f else 1.5f) else 0f) + i * 0.317f) % 1
                val x = 24 + i * 67 % 246 + if (snow) sin(time * 2 + i) * 6 else -fall * 14
                val color = (if (snow) Color.White else tone.deep).copy(alpha = min(1f, (1 - fall) * 5))
                if (snow) disc(x, 150 + fall * 92, 4.5f, color) else turned(10f, x, 150 + fall * 92) { box(x, 150 + fall * 92, 4f, 19f, color, round = 2f) }
            }
        }
        box(0f, 0f, 300f, 258f, Color.Transparent, Ink, 6f)
        val name = words(Skies[sort].orEmpty(), Style.caption, 30f, 230f, lines = 2)
        if (show.has("degrees")) column(326f, 262f, 2f, figure("${(show.optDouble("degrees") * min(1f, whole() * 1.4f)).roundToInt()}°".replace("-", "−"), 96f, 226f, "${show.optDouble("degrees").roundToInt()}°") to ink, name to ink)
        else column(326f, 262f, 0f, name to ink)
    }
    fun count(show: JSONObject) {
        val figure = words("${(show.optInt("count") * min(1f, whole() * 1.5f)).roundToInt()}", Style.display, 150f, 500f, FontWeight.Normal)
        val w = max(230f, wide(figure) + 60)
        turned(-2f, w / 2, 120f) {
            box(0f, 0f, w, 240f, tone.ground)
            scope.dots(Rect(at(6f, 6f), at(w - 6, 234f)), tone.deep.copy(alpha = 0.55f), 15 * by)
            box(0f, 0f, w, 240f, Color.Transparent, Ink, 6f)
            turned(0f, w / 2, 120f, 0.6f + 0.4f * part(0f, 0.5f)) {
                val corner = at(w / 2 - wide(figure) / 2, 120 - high(figure) / 2)
                scope.drawText(figure, Ink, corner, drawStyle = Stroke(5 * by, join = StrokeJoin.Round)); scope.drawText(figure, Paper, corner, drawStyle = androidx.compose.ui.graphics.drawscope.Fill)
            }
        }
        words(show.optString("what"), Style.caption, 42f, 526 - w, lines = 3).let { put(it, ink, w + 30, 120 - high(it) / 2) }
    }
    fun note(show: JSONObject) {
        turned(2.5f + (1 - part(0f, 0.8f)) * 24, 278f, 6f) {
            box(43f, 6f, 470f, 250f, Color(0xFFFFE27A), Ink, 4f)
            val what = show.optString("what")
            words(what, Style.lettering, if (what.length > 44) 32f else 42f, 410f, lines = 3, align = TextAlign.Center).let { put(it, Ink, 278 - wide(it) / 2, 120 - high(it) / 2) }
            disc(278f, 12f, 18f, tone.pop, 4f)
            stamp(show.optString("when").replaceFirstChar { it.uppercase() }, if (show.optBoolean("late")) Color(0xFFB3201A) else Color(0xFF1C4F8F), 495f, 242f)
        }
    }
}
