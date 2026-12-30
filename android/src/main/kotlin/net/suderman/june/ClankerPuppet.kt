package net.suderman.june

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Matrix
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject

private fun JSONArray.numbers() = FloatArray(length()) { getDouble(it).toFloat() }
private fun JSONArray.names() = List(length()) { getString(it) }

/** How a clanker's pieces go together (desktop/clanker-acts.mjs RIG), from the shared rules (android/js/living.mjs `rig`). */
internal object Rig {
    const val RATE = 30f
    var joints = emptyList<String>(); private set
    var hands = emptyList<String>(); private set
    var places = emptyList<String>(); private set
    var shapes = mapOf<String, Pair<Path, Color>>(); private set
    private var stills = mapOf<String, FloatArray>()
    private lateinit var spec: JSONObject
    private val spots = HashMap<String, FloatArray>()
    private var held = mapOf<String, List<String>>()
    private var grown = emptyList<Pair<String, FloatArray>>()
    private var number = mapOf<String, Int>()
    var tilt = 2; private set
    val known get() = places.isNotEmpty()

    fun learn(from: JSONObject) {
        spec = from.getJSONObject("rig")
        joints = from.getJSONArray("joints").names(); hands = from.getJSONArray("hands").names()
        number = joints.withIndex().associate { it.value to it.index }; tilt = number.getValue("tilt")
        for (name in listOf("far", "near", "upper", "raised", "hanging", "head", "middle", "lens", "spring", "pop")) spots[name] = spec.getJSONArray(name).numbers()
        held = spec.getJSONObject("held").let { h -> h.keys().asSequence().associateWith { h.getJSONArray(it).names() } }
        grown = spec.getJSONObject("grown").let { g -> g.keys().asSequence().map { it to g.getJSONArray(it).numbers() }.toList() }
        shapes = from.getJSONObject("shapes").let { s -> s.keys().asSequence().associateWith { k ->
            s.getJSONArray(k).let { PathParser().parsePathString(it.getString(0)).toPath().apply { fillType = PathFillType.EvenOdd } to Style.color(it.getString(1)) }
        } }
        stills = from.getJSONObject("stills").let { s -> s.keys().asSequence().associateWith { s.getJSONArray(it).numbers() } }
        places = from.getJSONArray("places").names()
    }
    fun still(mood: String) = stills[mood] ?: stills.getValue("idle")
    /** One hand is not half another. */
    fun whole(joint: Int) = joints[joint] == "lh" || joints[joint] == "rh"

    /** a, b, c, d, e, f, as clanker-acts.mjs `placed`: takes (X, Y) to (TOX, TOY), turned by DEGREES and stretched by (SX, SY) first. */
    private fun placed(x: Float, y: Float, toX: Float, toY: Float, degrees: Float, sx: Float, sy: Float): FloatArray {
        val r = degrees * PI.toFloat() / 180; val c = cos(r); val s = sin(r)
        val m = floatArrayOf(c * sx, s * sx, -s * sy, c * sy, 0f, 0f)
        m[4] = toX - m[0] * x - m[2] * y; m[5] = toY - m[1] * x - m[3] * y
        return m
    }
    private fun coil(ax: Float, ay: Float, bx: Float, by: Float, wide: Float): FloatArray {
        val s = spots.getValue("spring"); val dx = bx - ax; val dy = by - ay
        return placed(s[0], s[1], ax, ay, atan2(-dx, dy) * 180 / PI.toFloat(), wide, hypot(dx, dy) / s[2])
    }

    /** Where the whole of it is with its joints at J, and into PIECES what is seen of `places`: its a to f and then how plain. */
    fun assembled(j: FloatArray, pieces: HashMap<String, FloatArray>): FloatArray {
        pieces.clear()
        fun now(name: String) = j[number.getValue(name)]
        fun add(place: String, m: FloatArray, alpha: Float = 1f) { if (alpha > 0.01f) pieces[place] = m.copyOf(7).also { it[6] = min(1f, alpha) } }
        val still = floatArrayOf(1f, 0f, 0f, 1f, 0f, 0f)
        for ((name, first, side) in listOf(Triple("l.", "lu", 1f), Triple("r.", "ru", -1f))) {
            val k = number.getValue(first); val at = spots.getValue(if (side > 0) "far" else "near"); val up = spots.getValue("upper")
            val hand = hands.getOrElse(j[k + 3].roundToInt()) { "claw" }
            val upper = placed(up[0], up[1], at[0], at[1], side * (j[k] - up[4]), if (side < 0) 1f else -1f, j[k + 2])
            val ex = upper[0] * up[2] + upper[2] * up[3] + upper[4]; val ey = upper[1] * up[2] + upper[3] * up[3] + upper[5]
            val a = j[k + 1] * PI.toFloat() / 180; val off = j[k + 4] * 1024
            val wx = ex - side * sin(a) * off; val wy = ey + cos(a) * off
            if (hand != "list") add(name + "upper", upper)
            if (off > 4) add(name + "spring", coil(ex, ey, wx, wy, 1.15f))
            val by = spots.getValue(if (hand == "claw") "hanging" else "raised")
            val m = placed(by[0], by[1], wx, wy, side * (j[k + 1] - by[2]), if (side == by[3]) 1f else -1f, 1f)
            for (piece in held.getValue(hand)) add(name + piece, m)
        }
        for ((place, g) in grown) now(place).let { if (it > 0.01f) add(place, placed(g[0], g[1], g[2], g[3], g[4], g[5] * it, g[5] * it), it * 8) }
        val head = spots.getValue("head")
        add("top", placed(head[0], head[1], head[0], head[1] + 3, now("top"), now("spin"), 1f))
        add("body", still); add("eye", still); add("hurt", still, now("hurt")); add("shatter", still, now("shatter"))
        val pop = now("pop")
        if (pop > 0.02f) {
            val lens = spots.getValue("lens"); val p = spots.getValue("pop")
            val x = lens[0] + p[0] * pop; val y = lens[1] + p[1] * pop; val big = 1 + p[2] * pop
            add("socket", still); add("spring", coil(lens[0], lens[1], x, y, p[3])); add("lens", placed(lens[0], lens[1], x, y, 0f, big, big))
        }
        val middle = spots.getValue("middle"); val tall = now("tall")
        return placed(middle[0], middle[1], middle[0] + now("x") * 1024, middle[1] + now("y") * 1024, now("tilt"), 1 / sqrt(max(0.2f, tall)), tall)
    }
}

/** One harness's clanker in pieces (clankers.mjs clankerPuppet), from living.mjs `kit`. */
internal class Kit(spec: JSONObject) {
    class Piece(val url: String, val box: FloatArray)
    val pieces = spec.getJSONObject("pieces").let { p -> p.keys().asSequence().associateWith { k -> p.getJSONObject(k).let { Piece(it.getString("url"), it.getJSONArray("box").numbers()) } } }
    val body = spec.getJSONArray("body").numbers()
    val left = spec.getBoolean("left")
    val light = ClankerLight(spec.getJSONObject("lit"))
    val art = mutableStateMapOf<String, ImageBitmap>()
    /** Its painted pieces, for a drawing WIDE pixels across. */
    suspend fun load(avatar: Avatar, wide: Float) {
        for ((name, p) in pieces) if (name !in art) avatar.pose(p.url, IntSize(max(1f, p.box[2] * wide).toInt(), max(1f, p.box[3] * wide).toInt()))?.let { art[name] = it }
    }
    val ready get() = Rig.known && art.containsKey("body")
}

/** One thing it does (clanker-acts.mjs `perform`), from living.mjs `perform`. */
internal class Act(spec: JSONObject) {
    private class Bit(spec: JSONObject) { val kind: String = spec.getString("kind"); val size = spec.getDouble("size").toFloat(); val from = spec.getDouble("from").toFloat(); val track = spec.getJSONArray("track").numbers() }
    val name: String = spec.getString("name")
    val mood: String = spec.getString("state")
    val seconds = spec.getDouble("seconds").toFloat()
    val says: JSONArray = spec.getJSONArray("says")
    val eyes: JSONArray = spec.getJSONArray("eyes")
    val heard = spec.getJSONArray("heard").let { l -> List(l.length()) { l.getJSONArray(it).let { one -> one.getString(1) to one.getDouble(0).toFloat() } } }
    private val joints = spec.getJSONArray("joints").let { l -> List(l.length()) { i -> l.optJSONArray(i)?.numbers() ?: floatArrayOf(l.getDouble(i).toFloat()) } }
    private val bits = spec.getJSONArray("bits").let { l -> List(l.length()) { Bit(l.getJSONObject(it)) } }

    fun at(t: Float) = FloatArray(joints.size) { k ->
        val list = joints[k]; val at = (t * Rig.RATE).coerceIn(0f, list.size - 1f); val i = at.toInt().coerceAtMost(max(0, list.size - 2))
        if (list.size == 1) list[0] else if (Rig.whole(k)) list[at.roundToInt()] else list[i] + (list[i + 1] - list[i]) * (at - i)
    }
    /** What flies off it, over a drawing WIDE across with its corner at the origin. */
    fun DrawScope.bits(kit: Kit, wide: Float, t: Float, filter: ColorFilter?) {
        for (b in bits) {
            val at = (t - b.from) * Rig.RATE; val last = b.track.size / 5 - 1
            if (at < 0 || at > last || last < 1) continue
            val i = at.toInt().coerceAtMost(last - 1)
            val now = FloatArray(5) { b.track[i * 5 + it] + (b.track[i * 5 + 5 + it] - b.track[i * 5 + it]) * (at - i) }
            val side = b.size * now[3] * wide
            if (now[4] < 0.01f || side <= 0) continue
            withTransform({ translate(now[0] * wide, now[1] * wide); rotate(now[2] * 180 / PI.toFloat(), Offset.Zero) }) {
                val shape = Rig.shapes[b.kind]
                if (shape != null) withTransform({ scale(side / 100, side / 100, Offset.Zero) }) {
                    drawPath(shape.first, shape.second, now[4]); drawPath(shape.first, Color(0xFF221E26), now[4], Stroke(7f, join = StrokeJoin.Round))
                } else kit.art[b.kind]?.let { picture ->
                    val across = side * picture.width / picture.height
                    drawImage(picture, dstOffset = IntOffset((-across / 2).toInt(), (-side / 2).toInt()), dstSize = IntSize(across.toInt(), side.toInt()), alpha = now[4].coerceIn(0f, 1f), colorFilter = filter)
                }
            }
        }
    }
}

/** From joints FROM to TO by U, as clanker-acts.mjs `between`. */
private fun between(from: FloatArray, to: FloatArray, u: Float): FloatArray {
    val k = u.coerceIn(0f, 1f).let { it * it * (3 - 2 * it) }
    return FloatArray(to.size) { i ->
        if (Rig.whole(i)) (if (k < 0.5f) from[i] else to[i])
        else (if (i == Rig.tilt) from[i] - 360 * round((from[i] - to[i]) / 360) else from[i]).let { it + (to[i] - it) * k }
    }
}

/** What a clanker is doing: one act after another, each taken up from wherever the last had it (desktop/ClankerPuppet.qml). */
internal class Puppet {
    var act by mutableStateOf<Act?>(null); private set
    var since = 0f; private set
    private var was: FloatArray? = null
    private val pieces = HashMap<String, FloatArray>()
    private val matrix = Matrix()
    fun begin(next: Act, time: Float, still: Boolean = false) { was = if (still) null else act?.let { joints(time) }; act = next; since = time }
    private fun joints(time: Float): FloatArray? {
        val now = act?.at(time - since) ?: return null; val u = (time - since) / 0.28f
        return was?.takeIf { u < 1 }?.let { between(it, now, u) } ?: now
    }
    fun says(time: Float) = act?.says?.during(time - since, 1.1f).orEmpty()

    /** KIT's clanker in MOOD over a drawing WIDE across with its corner at the origin, LEVEL loud. TIME 0 stands still. */
    fun DrawScope.puppet(kit: Kit, mood: String, wide: Float, time: Float, level: Float, filter: ColorFilter?, light: Float = time, dim: Float = 1f) {
        val doing = act.takeIf { time > 0 }
        val body = Rig.assembled((if (doing == null) null else joints(time)) ?: Rig.still(mood), pieces)
        val unit = wide / 1024
        fun set(m: FloatArray): Matrix { matrix.reset(); val v = matrix.values; v[0] = m[0]; v[1] = m[1]; v[4] = m[2]; v[5] = m[3]; v[12] = m[4] * unit; v[13] = m[5] * unit; return matrix }
        kit.light.mood = doing?.eyes?.during(time - since)?.ifEmpty { null } ?: mood
        withTransform({ transform(set(body)) }) {
            kit.light.run { under(Offset.Zero, wide, light, dim) }
            for (place in Rig.places) {
                val m = pieces[place] ?: continue
                withTransform({ transform(set(m)) }) {
                    if (place == "eye") kit.light.run { over(Offset.Zero, wide, light, level) }
                    else {
                        val name = place.substringAfter('.'); val picture = kit.art[name]; val box = kit.pieces[name]?.box
                        if (picture != null && box != null) drawImage(picture, dstOffset = IntOffset((box[0] * wide).roundToInt(), (box[1] * wide).roundToInt()), dstSize = IntSize((box[2] * wide).roundToInt(), (box[3] * wide).roundToInt()), alpha = m[6], colorFilter = filter)
                    }
                }
            }
        }
        doing?.run { bits(kit, wide, time - since, filter) }
    }
}

/**
 * The clanker at June's side, in pieces and moving, or null where its art has none: ASK is living.mjs `kit` and `perform`, by name. A poke
 * counts up POKES, and each is answered worse than the last.
 */
internal class Lively(val kit: Kit, val puppet: Puppet) {
    var pokes by mutableIntStateOf(0)
    var pokedAt = -100f
    fun poke(time: Float): Int { val n = if (time > pokedAt + 6) 0 else pokes % 100; pokes = (pokes / 100 + 1) * 100 + n + 1; pokedAt = time; return n }
}

@Composable
internal fun rememberLively(harness: String, mood: String, talking: Boolean, wide: Float, moving: Boolean, avatar: Avatar, artVersion: Int, time: () -> Float, sound: (String) -> Unit, ask: suspend (String, Array<out Any>) -> JSONObject?): Lively? {
    val lively by produceState<Lively?>(null, harness, artVersion) {
        value = null
        if (!Rig.known) ask("rig", emptyArray())?.let { Rig.learn(it) }
        val kit = ask("kit", arrayOf(harness))?.let(::Kit) ?: return@produceState
        kit.load(avatar, wide)
        if (kit.ready) value = Lively(kit, Puppet())
    }
    val now by rememberUpdatedState(time)
    val hear by rememberUpdatedState(sound)
    val one = lively ?: return null
    val done = remember(one) { ArrayDeque<String>() }
    LaunchedEffect(one, mood, talking, one.pokes, moving) {
        if (!moving) return@LaunchedEffect
        // A poke is answered at once; what comes after it is up to the clanker again.
        var named = if (one.pokes > 0 && now() < one.pokedAt + 0.2f) "poked:${one.pokes % 100 - 1}" else ""
        var first = true
        while (true) {
            val wait = if (named.isNotEmpty()) 0.0 else if (talking) 0.15 else 0.5 + Math.random() * 2
            val next = ask("perform", arrayOf(mood, named, talking, JSONArray(done), Math.random(), wait))?.let(::Act) ?: return@LaunchedEffect
            while (!first && now() < one.puppet.since + (one.puppet.act?.seconds ?: 0f)) delay(40)
            first = false; named = ""
            one.puppet.begin(next, now())
            done.addLast(next.name); if (done.size > 5) done.removeFirst()
            for ((name, at) in next.heard) { while (now() < one.puppet.since + at) delay(30); hear(name) }
        }
    }
    return one
}
