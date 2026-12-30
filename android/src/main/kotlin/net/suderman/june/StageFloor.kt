package net.suderman.june

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.sp
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.sin
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject

/** Four numbers RATE times a second, as desktop/floor.mjs samples them. */
private class Track(spec: JSONArray, private val rate: Float) {
    private val at = FloatArray(spec.length()) { spec.getDouble(it).toFloat() }
    fun value(kind: Int, time: Float): Float {
        val last = at.size / 4 - 1
        val t = (time * rate).coerceIn(0f, last.toFloat())
        val i = t.toInt().coerceAtMost(last - 1)
        val a = at[i * 4 + kind]
        val b = at[i * 4 + 4 + kind]
        return if (kind == 3 && a * b < 0) a else a + (b - a) * (t - i)
    }
}

/** What of [[time, value], ...] holds at a time, "" before the first or LONG after it. */
internal fun JSONArray.during(time: Float, long: Float = Float.MAX_VALUE): String {
    for (i in length() - 1 downTo 0) getJSONArray(i).let { if (time >= it.getDouble(0)) return if (time < it.getDouble(0) + long) it.getString(1) else "" }
    return ""
}

/** A finger on the floor behind June (LivingComic.kt): which clanker is under it, and a poke at one, answered by floor.mjs struck. */
internal class FloorHand {
    /** Which actor is at (x, y) of the floor, as wide as it is and a little more, or -1. REACH is the least there is to hit. */
    var over: (Offset, Float) -> Int = { _, _ -> -1 }
    /** The errand going on and how far in it is, or null. */
    var now: () -> Pair<JSONObject, Float>? = { null }
    /** What a poke made of it, until the floor takes it up. */
    var thrown: JSONObject? = null
}

private class Errand(val spec: JSONObject, was: Errand? = null) {
    class Actor(spec: JSONObject, rate: Float, was: Actor? = null) {
        val track = Track(spec.getJSONArray("track"), rate)
        val size = spec.getDouble("size").toFloat()
        val shows: JSONArray = spec.getJSONArray("shows")
        val sounds: JSONArray = spec.getJSONArray("sounds")
        val art: JSONObject = spec.getJSONObject("art")
        val lit = art.keys().asSequence().mapNotNull { state -> art.getJSONObject(state).optJSONObject("lit")?.let { state to ClankerLight(it) } }.toMap()
        val ink = Style.color(spec.getString("ink"))
        // In pieces, where the art has them, and all it does with them, worked out with the errand; a poke changes only what comes next.
        val kit: Kit? = was?.kit ?: spec.optJSONObject("kit")?.let(::Kit)
        private val plays = spec.optJSONArray("plays")?.let { l -> List(l.length()) { l.getJSONArray(it).let { p -> p.getDouble(0).toFloat() to Act(p.getJSONObject(1)) } } }.orEmpty()
        private var playing: Int = was?.playing?.coerceAtMost(plays.size - 1) ?: -1
        val puppet: Puppet = was?.puppet ?: Puppet()
        fun play(time: Float) { while (kit?.ready == true && playing + 1 < plays.size && plays[playing + 1].first <= time) { playing++; puppet.begin(plays[playing].second, plays[playing].first) } }
    }
    class Prop(spec: JSONObject, rate: Float) {
        val track = Track(spec.getJSONArray("track"), rate)
        val size = spec.getDouble("size").toFloat()
        val kind: String = spec.getString("kind")
        val shape: Path? = spec.optString("path").takeIf { it.isNotEmpty() }?.let { PathParser().parsePathString(it).toPath().apply { fillType = PathFillType.EvenOdd } }
    }
    private val rate = spec.getDouble("rate").toFloat()
    val seconds = spec.getDouble("seconds").toFloat()
    val crash = spec.optDouble("crash", -1.0).toFloat()
    val cues = spec.optJSONArray("cues").cues()
    val actors: List<Actor> = spec.getJSONArray("actors").let { list -> List(list.length()) { Actor(list.getJSONObject(it), rate, was?.actors?.getOrNull(it)) } }
    val props = spec.getJSONArray("props").let { list -> List(list.length()) { Prop(list.getJSONObject(it), rate) } }
}

/**
 * The clankers of workers truly at work, on errands behind June, as desktop/StageFloor.qml. CREW is who is there and ASK
 * works out the next errand (android/js/living.mjs `floor`). They are sized by BACK, from June's own size (stage.mjs layout). It draws only while one of them is about.
 */
@Composable
internal fun StageFloor(back: Float, crew: String, on: Boolean, avatar: Avatar, artVersion: Int, filter: ColorFilter?, dusk: Float, ask: suspend (String) -> JSONObject?, hand: FloorHand, onCrash: (Boolean) -> Unit, onSound: (String) -> Unit, modifier: Modifier) {
    var errand by remember { mutableStateOf<Errand?>(null) }
    var time by remember { mutableFloatStateOf(0f) }
    var tall by remember { mutableFloatStateOf(0f) }
    var broad by remember { mutableFloatStateOf(0f) }
    val unit by rememberUpdatedState(back)
    val art = remember(artVersion) { mutableStateMapOf<String, ImageBitmap>() }
    val crash by rememberUpdatedState(onCrash)
    val next by rememberUpdatedState(ask)
    val sound by rememberUpdatedState(onSound)
    LaunchedEffect(crew, on, artVersion) {
        errand = null
        if (!on || crew == "[]") return@LaunchedEffect
        var wait = 2.0
        while (true) {
            delay((wait * 1000).toLong())
            val spec = next(crew)
            if (spec == null) { wait = 10.0; continue }
            wait = spec.getDouble("wait")
            var now = Errand(spec)
            for (a in now.actors) for (state in a.art.keys()) a.art.getJSONObject(state).let { d ->
                val url = d.getString("url")
                val wide = (a.size * unit / d.getJSONArray("body").getDouble(3)).toInt()
                if (url !in art && wide > 0) avatar.pose(url, IntSize(wide, wide))?.let { art[url] = it }
            }
            for (a in now.actors) a.kit?.let { it.load(avatar, a.size * unit / it.body[3]) }
            time = 0f; hand.thrown = null; errand = now
            var was = 0L
            var crashed = now.crash < 0
            var cues = now.cues
            while (time < now.seconds) {
                delay(30)
                withFrameNanos { at -> time += if (was == 0L) 0.03f else ((at - was) / 1e9f).coerceIn(0f, 0.2f); was = at }
                hand.thrown?.let { now = Errand(it, now); hand.thrown = null; crashed = false; cues = now.cues; errand = now }
                while (cues.isNotEmpty() && time >= cues.first().second) { sound(cues.first().first); cues = cues.drop(1) }
                if (!crashed && time >= now.crash) { crashed = true; crash(now.spec.optString("name") == "struck") }
            }
            errand = null
        }
    }
    androidx.compose.runtime.SideEffect {
        hand.now = { errand?.let { it.spec to time } }
        hand.over = { at, reach ->
            errand?.actors?.indexOfLast { a ->
                val side = max(reach, a.size * unit * abs(a.track.value(3, time)) * 1.2f) / 2
                abs(a.track.value(0, time) * broad - at.x) < side && abs(a.track.value(1, time) * tall - at.y) < side
            } ?: -1
        }
    }
    val measure = rememberTextMeasurer()
    val shade = remember(filter, dusk) { filter ?: ColorFilter.tint(Color.Black.copy(alpha = 0.12f + 0.2f * dusk), androidx.compose.ui.graphics.BlendMode.SrcAtop) }
    Canvas(modifier.fillMaxSize()) {
        tall = size.height; broad = size.width
        val now = errand ?: return@Canvas
        for ((n, a) in now.actors.withIndex()) {
            val shown = a.shows.during(time)
            a.play(time)
            val d = a.art.optJSONObject(shown) ?: continue
            val picture = art[d.getString("url")] ?: continue
            // Further back, it is smaller.
            val wide = a.size * abs(a.track.value(3, time)) * back / d.getJSONArray("body").getDouble(3).toFloat()
            val x = a.track.value(0, time) * size.width
            val y = a.track.value(1, time) * size.height
            withTransform({
                translate(x, y)
                rotate(a.track.value(2, time) * 180 / PI.toFloat(), Offset.Zero)
                // Its drawing faces one way; it goes both.
                scale(if (d.getBoolean("left") == a.track.value(3, time) > 0) -1f else 1f, 1f, Offset.Zero)
            }) {
                val at = Offset(-wide / 2, -wide / 2)
                val kit = a.kit?.takeIf { it.ready }
                if (kit != null) {
                    val side = wide * d.getJSONArray("body").getDouble(3).toFloat() / kit.body[3]
                    withTransform({ translate(-side / 2, -side / 2) }) { a.puppet.run { puppet(kit, shown, side, time + 0.01f, 0f, shade, time + n * 5, 0.8f) } }
                    return@withTransform
                }
                a.lit[shown]?.run { under(at, wide, time + n * 5, 0.8f) }
                drawImage(picture, dstOffset = IntOffset((-wide / 2).toInt(), (-wide / 2).toInt()), dstSize = IntSize(wide.toInt(), wide.toInt()), colorFilter = shade)
                a.lit[shown]?.run { over(at, wide, time + n * 5, 0f) }
            }
            val says = a.sounds.during(time, 1.1f)
            if (says.isNotEmpty()) {
                val words = measure.measure(says, TextStyle(fontFamily = Style.robot, fontWeight = FontWeight.Bold, fontSize = max(13f, back / density * 0.036f).sp, color = a.ink, shadow = Shadow(Color(0xFF0E0B18), blurRadius = 5f)), softWrap = false, maxLines = 1)
                withTransform({ translate(x - words.size.width / 2f, y - wide * 0.55f); rotate(-5f, Offset.Zero) }) { drawText(words) }
            }
        }
        for (p in now.props) {
            val seen = p.track.value(3, time)
            if (seen < 0.01f) continue
            val unit = p.size * back
            withTransform({ translate(p.track.value(0, time) * size.width, p.track.value(1, time) * size.height); rotate(p.track.value(2, time) * 180 / PI.toFloat(), Offset.Zero) }) {
                if (p.kind == "paper") {
                    val sheet = Size(unit * 0.8f, unit)
                    val corner = Offset(-sheet.width / 2, -sheet.height / 2)
                    drawRect(dimmed(Color(0xFFF4EFE2), dusk), corner, sheet, alpha = seen)
                    drawRect(Color(0xFF5B5560), corner, sheet, alpha = seen, style = Stroke(density))
                    for (i in 0..2) drawLine(Color(0xFF8D8791), corner + Offset(sheet.width * 0.18f, sheet.height * (0.25f + i * 0.2f)), corner + Offset(sheet.width * (if (i == 2) 0.58f else 0.82f), sheet.height * (0.25f + i * 0.2f)), density, alpha = seen)
                } else p.shape?.let { shape ->
                    withTransform({ scale(unit / 100, unit / 100, Offset.Zero) }) {
                        drawPath(shape, if (p.kind == "star") Color(0xFFFFD84A) else dimmed(when (p.kind) { "mug" -> Color(0xFFF2E7CF); "puff" -> Color(0xFFE4DCCB); else -> Color(0xFFA9ADB8) }, dusk), seen)
                        drawPath(shape, Color(0xFF221E26), seen, Stroke(5f, join = StrokeJoin.Round))
                    }
                }
            }
        }
    }
}
private fun dimmed(colour: Color, dusk: Float) = androidx.compose.ui.graphics.lerp(colour, Color.Black, 0.1f + 0.24f * dusk)

/** June's wordless reaction beside her head (desktop/marks.mjs), as desktop/StageMark.qml. It takes no room. */
internal class Sign(spec: JSONObject) {
    class Part(spec: JSONObject) {
        val path: Path = PathParser().parsePathString(spec.getString("d")).toPath()
        val ink = Style.color(spec.getString("ink"))
        val line = spec.optDouble("line", 0.0).toFloat()
    }
    val name: String = spec.getString("name")
    /** What it sounds like, "" for nothing (desktop/sounds.mjs). */
    val sound: String = spec.optString("sound")
    val moves: String = spec.getString("moves")
    /** How much bigger than the rest it is. */
    val grows = spec.optDouble("grows", 1.0).toFloat()
    val balloon: Path = PathParser().parsePathString(spec.getString("balloon")).toPath()
    val parts = spec.getJSONArray("parts").let { list -> List(list.length()) { Part(list.getJSONObject(it)) } }
}

/** The cartoon burst where a poke lands (desktop/marks.mjs POW, desktop/StagePow.qml). */
internal object Pow {
    private const val PARTS = 5
    private var star = Path()
    private var core = Path()
    private var inks = emptyList<Color>()
    private var dashes = FloatArray(0)
    private var looks = FloatArray(0)
    private var rate = 60f
    val known get() = looks.isNotEmpty()
    fun learn(spec: JSONObject) {
        star = PathParser().parsePathString(spec.getString("star")).toPath(); core = PathParser().parsePathString(spec.getString("core")).toPath()
        inks = spec.getJSONArray("inks").let { list -> List(list.length()) { Style.color(list.getString(it)) } }
        dashes = spec.getJSONArray("dashes").let { list -> FloatArray(list.length()) { list.getDouble(it).toFloat() } }
        rate = spec.getDouble("rate").toFloat()
        looks = spec.getJSONArray("looks").let { list -> FloatArray(list.length() * PARTS) { list.getJSONArray(it / PARTS).getDouble(it % PARTS).toFloat() } }
    }
    /** How wide it is over a FACE that size in dp, for the Nth poke in a row (marks.mjs powSize). */
    fun size(face: Float, n: Int) = (face * 0.6f).coerceIn(56f, 130f) * (1 + 0.12f * n.coerceAtMost(3))
    /** Draw it with its middle at AT and SIDE wide, T seconds after it landed; false once it is over. */
    fun DrawScope.pow(at: Offset, side: Float, n: Int, t: Float): Boolean {
        val i = (t * rate).toInt().coerceAtLeast(0) * PARTS
        if (i + PARTS > looks.size) return false
        val alpha = looks[i + 2]
        withTransform({ translate(at.x, at.y); scale(side / 100, side / 100, Offset.Zero) }) {
            for (angle in dashes) withTransform({ rotate(angle, Offset.Zero) }) {
                val from = Offset(looks[i + 3], 0f); val to = Offset(max(looks[i + 3], looks[i + 4]), 0f)
                drawLine(Color(0xFF1A171E), from, to, 8.6f, StrokeCap.Round, alpha = alpha); drawLine(Color(0xFFFFFCF3), from, to, 5.4f, StrokeCap.Round, alpha = alpha)
            }
            withTransform({ rotate(looks[i + 1], Offset.Zero); scale(looks[i], looks[i], Offset.Zero); translate(-50f, -50f) }) {
                drawPath(star, inks[n.coerceIn(0, inks.size - 1)], alpha); drawPath(star, Color(0xFF1A171E), alpha, Stroke(4f, join = StrokeJoin.Round)); drawPath(core, Color(0xFFFFFCF3), alpha)
            }
        }
        return true
    }
}

/** Draw a SIGN whose corner is at (x, y) and that is SIDE wide, T seconds after it came up. */
internal fun DrawScope.sign(sign: Sign, x: Float, y: Float, side: Float, t: Float) {
    // Up with a little too much spring.
    val up = (t / 0.26f).coerceIn(0f, 1f).let { val k = it - 1; 1 + 3.4f * k * k * k + 2.4f * k * k }
    val turn = when (sign.moves) { "shake" -> 5 * sin(t * 30) * exp(-t * 2.2f); "bob" -> 3 * sin(t * 4.2f); else -> 0f }
    withTransform({ translate(x, y); rotate(turn, Offset(side, side)); scale(up, up, Offset(side, side)); scale(side / 100, side / 100, Offset.Zero) }) {
        drawPath(sign.balloon, Color(0xFFFFFCF3))
        drawPath(sign.balloon, Color(0xFF1A171E), style = Stroke(4f, join = StrokeJoin.Round))
        val beat = if (sign.moves == "beat") 1 + 0.09f * max(0f, sin(t * 7)) else 1f
        withTransform({ scale(beat, beat, Offset(50f, 50f)); if (sign.moves == "bob") translate(0f, 2.5f * sin(t * 5.4f)) }) {
            sign.parts.forEachIndexed { i, part ->
                // One after another, and round again.
                val seen = if (sign.moves != "wait" || t * 1.7f % 4 > i) 1f else 0.16f
                if (part.line > 0) drawPath(part.path, part.ink, seen, Stroke(part.line, cap = StrokeCap.Round, join = StrokeJoin.Round)) else drawPath(part.path, part.ink, seen)
            }
        }
    }
}
