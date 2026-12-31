package net.suderman.june

import android.graphics.BitmapShader
import android.graphics.Matrix
import android.graphics.RenderEffect
import android.graphics.RuntimeShader
import android.graphics.Shader
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.asComposeRenderEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.MutatePriority
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.sin

/** The living comic's subtitles and dusk, the same in both schemes, as desktop/Stage.qml has them. */
private val Dusk = Color(0xFF100C18)
/** The day she was last found asleep: once a morning, however often the app is opened. */
private var foundAsleep: java.time.LocalDate? = null

private fun JSONArray?.floats(): FloatArray = FloatArray(this?.length() ?: 0) { this!!.getDouble(it).toFloat() }

/** A drawing of June's: its file and size, her face in it (fractions), and the cels laid over her eyes and mouth. */
private class Drawing(spec: JSONObject) {
    val id: String = spec.optString("id")
    val url: String = spec.optString("url")
    val size = spec.optJSONArray("size").floats()
    val face = spec.optJSONArray("face").floats()
    val cels: String = spec.optString("cels")
    val eyes = spec.optJSONObject("eyes")
    val mouth = spec.optJSONObject("mouth")
    override fun equals(other: Any?) = other is Drawing && other.url == url && other.cels == cels
    override fun hashCode() = url.hashCode()

    /** A cel's file and box: `eyes` half or shut, or a mouth level from 1 to 4. */
    fun cel(part: JSONObject?, frame: String): Pair<String, FloatArray>? {
        val file = part?.optJSONObject("frames")?.optString(frame).orEmpty()
        return if (cels.isEmpty() || file.isEmpty()) null else cels + file to part!!.optJSONArray("box").floats()
    }
}

/** One movement of hers, drawn on a sheet: living.mjs `way`. Played backward where it was drawn the other way. */
private class Leg(spec: JSONObject) {
    val url: String = spec.getString("url")
    val size = spec.getJSONArray("size").floats()
    val columns = spec.getInt("columns")
    val frames = spec.getInt("frames")
    /** The middle of her face and its height, in one drawing's pixels. */
    val face = spec.getJSONArray("face").floats()
    val back = spec.optBoolean("back")
    val each = spec.getDouble("each").toFloat()
}
/** Her way from one drawing to another by drawings of her moving. Until BY to find them and have them loaded, else ELSE is done instead. */
private class Going(val from: Drawing, val to: Drawing, val jump: Boolean, val by: Float, val instead: () -> Unit) {
    var legs: List<Leg>? = null
    var none = false
    /** Whether the next shot is cut to as she sets off. */
    var early = false
    var there = false
    var at = -1f
    /** The drawing up now: which movement's, and which. */
    fun now(time: Float): Pair<Leg, Int>? {
        var t = time - at
        for (leg in legs.orEmpty()) {
            val n = kotlin.math.floor(t / leg.each + 1e-4f).toInt()
            if (n < leg.frames) return leg to if (leg.back) leg.frames - 1 - n else n
            t -= leg.frames * leg.each
        }
        return null
    }
}

/** Where her face is and how large, and how near the room, in dp: desktop/direct.mjs `frame`. */
private class Frame(spec: JSONObject) {
    val shot: String = spec.getString("shot")
    val face = spec.getDouble("face").toFloat()
    val x = spec.getDouble("faceX").toFloat()
    val y = spec.getDouble("faceY").toFloat()
    val zoom = spec.getDouble("zoom").toFloat()
    /** Where a reaction goes beside her: across, down and its side. */
    val sign = spec.getJSONObject("sign").let { floatArrayOf(it.getDouble("x").toFloat(), it.getDouble("y").toFloat(), it.getDouble("size").toFloat()) }
}

/** One thing she does, as living.mjs `direct` has it. */
private class Step(spec: JSONObject) {
    /** She sleeps through it, or nearly: a poke wakes her. */
    val asleep = spec.optBoolean("asleep")
    val drawing = Drawing(spec.getJSONObject("drawing"))
    val frame = Frame(spec.getJSONObject("frame"))
    val sign = spec.optJSONObject("sign")?.let(::Sign)
    val seconds = spec.optDouble("s", 0.0).toFloat()
    val hidden = spec.optDouble("hidden", 0.0).toFloat()
    val cut: String = spec.optString("cut", "blink")
    val from: String = spec.optString("from")
    val to: String = spec.optString("to")
    val eyes: String = spec.optString("eyes")
    val nod = spec.optDouble("nod", 0.0).toFloat()
    /** What sounds in it, how many seconds in (desktop/sounds.mjs), and whether it all answers something the user did. */
    val cues = spec.optJSONArray("cues").cues()
    val answer = spec.optBoolean("answer")
    /** What she utters ahead of a line, and for how many seconds. */
    val utters = spec.optJSONObject("utters")?.let { it.getString("name") to it.getDouble("s").toFloat() }
    /** The room she is in from here on, "" for the same one. */
    val room: String = spec.optString("room")
    /** One round of her movement, 32 times { across, down, tilt, head }, and how many seconds it takes. */
    private val curve = spec.optJSONArray("curve")?.let { c -> FloatArray(c.length()) { c.getDouble(it).toFloat() } } ?: FloatArray(0)
    private val every = spec.optDouble("every", 0.0).toFloat()
    val moves get() = curve.isNotEmpty() && every > 0
    /** What her mouth does all the while, a level a frame, twelve a second. */
    private val says = spec.optJSONArray("says")?.let { c -> IntArray(c.length()) { c.getInt(it) } } ?: IntArray(0)
    fun says(into: Float): Int? = if (says.isEmpty()) null else says[(into.coerceAtLeast(0f) * 12).toInt() % says.size]
    fun move(kind: Int, time: Float): Float {
        val at = time / every % 1f * 32
        val i = at.toInt().coerceIn(0, 31)
        return curve[i * 4 + kind] + (curve[(i + 1) % 32 * 4 + kind] - curve[i * 4 + kind]) * (at - i)
    }
}
/** [[sound, seconds], ...] as sounds.mjs has them. */
internal fun JSONArray?.cues(): List<Pair<String, Float>> = if (this == null) emptyList() else List(length()) { getJSONArray(it).let { cue -> cue.getString(0) to cue.getDouble(1).toFloat() } }
private fun JSONObject.steps(): List<Step> = getJSONArray("steps").let { list -> List(list.length()) { Step(list.getJSONObject(it)) } }

/** The least time between two cuts, and how long a poke is held against you (direct.mjs CUT_EVERY, FORGIVEN, WORK_EVERY). */
private const val CutEvery = 7f
private const val Forgiven = 60f
private const val WorkEvery = 14_000L
/** How long since her last line before she utters something ahead of one, as RESTS in desktop/sounds.mjs. */
private const val UtterRests = 8f
/** How long a reaction stays beside what she says, as desktop/marks.mjs. */
private const val SignSeconds = 2.4f

/** How long she goes on breathing and blinking on a phone with nothing said, about three blinks. */
private const val IdleSeconds = 10f

private val Mouths = listOf("", "small", "teeth", "mid", "wide")

/** A damped spring toward 0, as desktop/stage.mjs `spring`. */
private class Spring(var x: Float = 0f, var v: Float = 0f) {
    fun step(to: Float, stiffness: Float, damping: Float, dt: Float) {
        v += ((to - x) * stiffness - v * damping) * dt
        x += v * dt
    }
}

/**
 * June acting on the phone's stage: what desktop/Stage.qml does with a line, on twos and apart from drawing. The drawing
 * changes behind a blink, her mouth goes with each subtitle, and she breathes and sways between.
 */
private class Acting {
    var tick by mutableIntStateOf(0)
    var drawing by mutableStateOf<Drawing?>(null)
    /** How brightly a clanker's eye shines with its voice, to 1. */
    var glow = 0f
    var eyes = ""
    var mouth = 0
    var breath = 0f
    var sway = 0f
    var drift = 0f
    var headAngle = 0f
    var headX = 0f
    var headY = 0f
    var hopY = 0f
    var stretch = 1f
    var crewX = 0f
    var crewY = 0f
    var time = 0f
    private var pending: Drawing? = null
    /** Her way to the pending drawing, and the drawing of it that is up (desktop/Stage.qml `going`). */
    var going by mutableStateOf<Going?>(null)
    var passing: Pair<Leg, Int>? = null
    /** Something she does within her drawing (moves.mjs nextAct): the one she would like something for, what she is doing and since when, when she next may, and what she did last. */
    var wishes by mutableStateOf<Drawing?>(null)
    private var doing: Leg? = null
    private var doneFrom = 0f
    private var doAt = 4f
    var did = ""
    private var next: Pair<Drawing, Leg>? = null
    fun offer(within: Drawing, act: Leg?) { if (act != null) next = within to act else { wishes = null; doAt = time + 3f } }
    private fun fiddle(quiet: Boolean, idle: Drawing?, rest: Drawing?) {
        val waiting = gag.isEmpty() && !quietly
        doing?.let { act ->
            val n = ((time - doneFrom) / act.each).toInt()
            if (quiet && n < act.frames) { passing = act to n; return }
            doing = null; passing = null; blinkAt = max(blinkAt, time + 0.8f)
            // As moves.mjs pause: seldom in the pose of a line she has said.
            val roll = Math.random().toFloat()
            doAt = time + if (!waiting) 0.4f + roll * 1.1f else if (drawing != rest) 9f + roll * 18f else 3f + roll * 8f
            return
        }
        if (!quiet || absent || going != null || pending != null || lids.isNotEmpty() || time < doAt || waiting && drawing != idle) return
        val now = steps.getOrNull(step)
        if (now != null && now.eyes.isNotEmpty()) return
        val act = next?.takeIf { it.first == drawing }?.second
        if (act == null) { wishes = drawing; return }
        if (gag.isNotEmpty() && stepAt - time < act.frames * act.each) { doAt = time + 0.3f; return }
        doing = act; doneFrom = time; did = act.url; next = null; wishes = null
    }
    /** At work, she goes on doing what she is at rather than waiting. */
    var quietly = false
    /** The two drawings she goes between after this one, to have their movements ready. */
    fun ahead(idle: Drawing?): Pair<Drawing, Drawing>? = if (gag.isEmpty()) null else (steps.getOrNull(step)?.drawing ?: pending ?: drawing)?.let { now -> (steps.getOrNull(step + 1)?.drawing ?: idle)?.takeIf { it != now }?.let { now to it } }

    // ---- The camera, and what she gets up to by herself (desktop/Stage.qml) ----
    var frame by mutableStateOf<Frame?>(null)
    private var nextFrame: Frame? = null
    /** The frame she will be in once she is there. */
    val coming get() = nextFrame?.takeIf { mayCut(it) } ?: frame
    private fun mayCut(to: Frame) = frame == null || to.shot == frame?.shot || to.shot == "anchor" || to.shot == "two" || time >= cutAt + CutEvery
    private var cutAt = -100f
    /** The routine she is in, "" for none, and its step. */
    var gag by mutableStateOf("")
    var step = -1
    /** Her wordless reaction, when it came up, and when it goes. */
    var sign by mutableStateOf<Sign?>(null)
    var signAt = 0f
    var signTill = 0f
    /** When she last began a line, for what she utters ahead of one. */
    var performed = -100f
    fun react(to: Sign?, seconds: Float) { if (to == null || to.name != sign?.name) signAt = time; sign = to; signTill = time + seconds }
    /** The room she idles in (direct.mjs whereabouts); "" is her study, where everything is said. */
    var where by mutableStateOf("")
    /** What is heard of her: its name, and whether it answers something the user did. Whether it was. */
    var sound: (String, Boolean) -> Boolean = { _, _ -> false }
    private var cues = emptyList<Triple<String, Float, Boolean>>()
    private var steps = emptyList<Step>()
    private var stepAt = 0f
    var absent by mutableStateOf(false)
    var offX = 0f
    var offY = 0f
    var shiftX = 0f
    private val slideX = Spring()
    private val slideY = Spring()
    private val sink = Spring()
    private var toX = 0f
    private var toY = 0f
    private var toNod = 0f
    private var stirred = 0f
    private var stir: Step? = null
    var tilt = 0f
    val asleep get() = steps.getOrNull(step)?.asleep == true

    /** Cut to a frame, if the last cut was long enough ago or FREELY. The anchor shot is always allowed. */
    fun cut(to: Frame?, freely: Boolean = false) {
        if (to == null) return
        if (freely || mayCut(to)) {
            if (to.shot != frame?.shot) cutAt = time
            frame = to
        }
    }
    fun perform(name: String, does: List<Step>) { stop(); gag = name; steps = does; step = -1; stepAt = time; drop() }
    /** What her hands sound like from here on; at work nobody else keeps count of it. */
    fun hands(now: Step?) { cues = now?.cues.orEmpty().map { (name, at) -> Triple(name, time + at, now!!.answer) } }
    fun stop() {
        cues = emptyList(); sign = null; gag = ""; steps = emptyList(); step = -1; absent = false; toX = 0f; toY = 0f; toNod = 0f; offX = 0f; offY = 0f
        for (s in listOf(slideX, slideY, sink)) { s.x = 0f; s.v = 0f }
    }
    private fun direct(ready: (Drawing) -> Boolean) {
        if (gag.isEmpty() || time < stepAt || pending != null) return
        val now = steps.getOrNull(step + 1) ?: return stop()
        if (!ready(now.drawing)) return
        step++
        stepAt = time + now.seconds + now.hidden
        cues = cues + now.cues.map { (name, at) -> Triple(name, time + at, now.answer) }
        absent = now.hidden > 0
        if (now.room.isNotEmpty()) where = now.room
        toNod = now.nod
        react(now.sign, now.seconds)
        val side = { way: String -> if (way == "left") -1f else if (way == "right") 1f else 0f }
        if (now.from.isNotEmpty()) { slideX.x = side(now.from); slideX.v = 0f; slideY.x = if (now.from == "below") 1f else 0f; slideY.v = 0f }
        toX = side(now.to); toY = if (now.to == "below") 1f else 0f
        val snap = {
            drop(); drawing = now.drawing; eyes = ""; cut(now.frame, true)
            if (now.cut == "snap" && now.from.isEmpty()) { tall.x = 0.05f; hop.v = -4f; hair.v = 7f }
        }
        if (drawing == null || drawing == now.drawing || now.from.isNotEmpty() || now.hidden > 0 && now.cut != "blink") snap()
        else if (now.cut == "blink") { turn(now.drawing, true); nextFrame = now.frame; cutAt = -100f }
        else { set(now.drawing, now.frame, now.cut == "snap", snap); cutAt = -100f }
    }
    /** Let go of whatever change she was in. */
    private fun drop() { pending = null; lids.clear(); going = null; doing = null; passing = null }
    private fun set(to: Drawing, frame: Frame?, jump: Boolean, instead: () -> Unit) {
        drop(); pending = to; nextFrame = frame
        going = Going(drawing!!, to, jump, time + 0.7f, instead)
    }
    /** Eyes close on the old drawing and open on the new one, so the change of drawing falls behind the blink. */
    private fun blink() { lids = ArrayDeque(listOf("half" to time + 0.05f, "shut" to time + 0.13f, "swap" to time + 0.13f, "shut" to time + 0.2f, "half" to time + 0.27f)) }
    private fun swap(to: Drawing) { drawing = to; pending = null; cut(nextFrame); nextFrame = null }
    /** One drawing on, on her way to another pose. */
    private fun pass(ready: (Drawing) -> Boolean) {
        val going = going ?: return
        if (going.at < 0) {
            if (going.legs != null && ready(going.to)) {
                going.at = time
                if (going.early) { going.there = true; swap(going.to) }
            } else { if (going.none || time > going.by) { this.going = null; going.instead() }; return }
        }
        passing = going.now(time)
        if (passing != null) return
        this.going = null
        if (!going.there) swap(going.to)
        blinkAt = max(blinkAt, time + 0.8f)
        doAt = time + if (gag.isEmpty() && !quietly) 3.4f else 0.35f
    }
    private var lids = ArrayDeque<Pair<String, Float>>()
    private var blinkAt = 2.5f
    private var quietFrom = 0f
    private val hop = Spring()
    private val tall = Spring()
    private val hair = Spring()
    private val nod = Spring()
    private val flight = Spring()

    /** Change to a drawing: behind a blink when something is acted, else at once. */
    fun turn(to: Drawing?, act: Boolean, frame: Frame? = null, freely: Boolean = false) {
        if (freely) cutAt = -100f
        if (to == null || to == (pending ?: drawing)) { if (pending == null) cut(frame) else if (frame != null) nextFrame = frame; return }
        if (!act || drawing == null) { drop(); drawing = to; eyes = ""; cut(frame, true); return }
        set(to, frame, false, ::blink)
    }
    /** Nothing is on its way: she can stop where she is, eyes open. */
    val restful get() = pending == null && going == null && doing == null && sign == null && lids.isEmpty() && mouth == 0 && gag.isEmpty()
    fun fly() { flight.x = 1f; flight.v = 0f }
    fun rest() {
        stop()
        pending?.let { drawing = it; cut(nextFrame, true) }
        drop(); eyes = ""; mouth = 0; breath = 0f; sway = 0f; drift = 0f; headAngle = 0f; headX = 0f; headY = 0f; hopY = 0f; stretch = 1f; crewX = 0f; crewY = 0f; glow = 0f
        for (s in listOf(hop, tall, hair, nod, flight)) { s.x = 0f; s.v = 0f }
        tick++
    }

    /**
     * One drawing of the clock: DT seconds on, her mouth at LEVEL, a clanker's eye going to SHINE, FACE her face's height; READY says a drawing can be cut to.
     * HELD seconds after the last BUSY one she relaxes into IDLE.
     */
    fun play(dt: Float, level: Int, shine: Float, face: Float, busy: Boolean, idle: Drawing?, rest: Drawing?, held: Float, speaking: Boolean, ready: (Drawing) -> Boolean) {
        time += dt
        direct(ready)
        val due = cues.filter { it.second <= time }
        if (due.isNotEmpty()) { cues = cues - due.toSet(); due.forEach { sound(it.first, it.third) } }
        if (sign != null && gag.isEmpty() && time > signTill) sign = null
        if (busy) quietFrom = time else if (gag.isEmpty() && time > quietFrom + held && lids.isEmpty() && going == null) turn(idle, true)
        pass(ready)
        fiddle(level == 0 && !speaking, idle, rest)
        if (lids.isEmpty() && going == null && doing == null && time > blinkAt) {
            lids = ArrayDeque(listOf("half" to time + 0.05f, "shut" to time + 0.14f, "half" to time + 0.2f))
            blinkAt = time + if (Math.random() < 0.15) 0.45f else (2.4 + Math.random() * 3.6).toFloat()
        }
        while (lids.isNotEmpty() && time >= lids.first().second) {
            if (lids.first().first == "swap") {
                val to = pending
                if (to != null) {
                    if (!ready(to)) break
                    swap(to)
                    hop.x = 0.05f; hop.v = -0.3f; hair.v = 3.5f; tall.x = -0.018f
                }
            }
            lids.removeFirst()
        }
        eyes = lids.firstOrNull()?.first?.let { if (it == "swap") "shut" else it } ?: ""
        // A routine may keep them half or wholly shut.
        if (gag.isNotEmpty() && pending == null) steps.getOrNull(step)?.eyes?.takeIf { it.isNotEmpty() }?.let { eyes = it }
        mouth = if (pending != null) 0 else (if (gag.isNotEmpty()) steps.getOrNull(step)?.let { it.says(time - (stepAt - it.seconds - it.hidden)) } else null) ?: level
        glow += (shine - glow) * minOf(1f, dt * 14)
        // A phone too busy to draw every step still gets there on time.
        val steps = max(2, kotlin.math.ceil(dt / 0.02f).toInt())
        val d = dt / steps
        repeat(steps) {
            hop.step(0f, 260f, 17f, d); tall.step(0f, 330f, 15f, d)
            nod.step(if (level >= 3) 0.018f else 0f, 190f, 15f, d)
            hair.step(-hop.v * 0.5f - nod.v * 1.6f, 60f, 6.5f, d)
            flight.step(0f, 90f, 13f, d)
            slideX.step(toX, if (toX != 0f) 26f else 90f, if (toX != 0f) 9f else 14f, d)
            slideY.step(toY, if (toY != 0f) 40f else 120f, if (toY != 0f) 11f else 13f, d)
            // A head falls slowly and comes up at once.
            if (toNod > sink.x) sink.step(toNod, 1.6f, 2.6f, d) else sink.step(toNod, 160f, 15f, d)
        }
        val air = 0.5f - 0.5f * cos(time * 2 * PI.toFloat() / 4.4f)
        breath = face * 0.011f * air
        // A still with no cels has no chest of its own to move, so the whole of her rises, a very little.
        stretch = 1 + tall.x + if (drawing?.cels.isNullOrEmpty()) 0.005f * air else 0f
        // Into a movement and out of it, not from one instant to the next.
        val now = if (pending == null) this.steps.getOrNull(step)?.takeIf { it.moves } else null
        stirred += ((if (now != null) 1f else 0f) - stirred) * minOf(1f, dt * 7)
        if (now != null) stir = now
        val m = { kind: Int -> (stir?.move(kind, time) ?: 0f) * stirred }
        hopY = face * (hop.x + m(1)); tilt = m(2)
        headAngle = 0.007f * sin(time * 0.83f) + nod.x * 0.35f + sink.x * 0.2f + m(3)
        headY = face * (nod.x + sink.x * 0.16f)
        offX = slideX.x; offY = slideY.x; shiftX = face * m(0)
        headX = face * 0.004f * sin(time * 0.61f + 1)
        sway = face * 0.02f * hair.x
        drift = face * 0.012f * sin(time * 1.35f)
        crewX = -flight.x
        crewY = 0.035f * sin(time * 2.3f)
        tick++
    }
}

/**
 * desktop/stage-figure.frag in Android's shading language, over the whole stage: `motion` says how much of each spot
 * follows her head (red), sways as hair (green) and rises with a breath (blue). All in the stage's own pixels.
 */
private const val BEND = """
uniform shader source;
uniform shader motion;
uniform float2 origin; uniform float2 size; uniform float2 pivot; uniform float2 headShift; uniform float2 bounds;
uniform float headAngle; uniform float breath; uniform float sway; uniform float drift;
half4 main(float2 at) {
    float2 p = at - origin;
    float2 uv = p / size;
    float3 m = motion.eval(p).rgb;
    p.x -= m.g * (sway + drift * sin(6.2831853 * (uv.y * 1.7 - 0.15 * uv.x) + drift));
    p.y += breath * m.b;
    p -= headShift * m.r;
    float a = -headAngle * m.r;
    float2 q = p - pivot;
    p = pivot + float2(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a));
    return source.eval(clamp(p + origin, float2(0.5), bounds - 0.5));
}
"""

/** How high the headlines stand along the top of the radio's picture, where there is the room. */
private fun headOf(stand: JSONObject) = if (stand.getJSONObject("place").getJSONObject("slot").getDouble("y") >= 160 && Workshop.now.headlines != "[]") CrawlHeight else 0f

/**
 * June in her room, acting out the line TELLING is on (living.mjs scene), with its words under her as subtitles: read, or lit
 * as they are heard. ART holds her pictures, which outlast one place for the stage. FRESH while what she said is recent or
 * replayed: she holds it, with the FILES she shows beside her, and after that she idles alone. MORE shows those that do not fit.
 */
@Composable
private fun Stage(puppets: suspend (String, Array<out Any>) -> JSONObject?, floorCrew: String, floor: suspend (String) -> JSONObject?, struck: suspend (JSONObject, Int, Float, JSONObject, Float, Float, Offset) -> JSONObject?, telling: Telling, art: MutableMap<String, ImageBitmap>, working: String, stand: JSONObject, acting: Acting, avatar: Avatar, artVersion: Int, palette: Style.Palette, moving: Boolean, fresh: Boolean, direct: suspend (JSONObject) -> JSONObject?, way: suspend (JSONObject) -> JSONObject?, act: suspend (JSONObject) -> JSONObject?, lull: suspend (Double, JSONObject) -> Double, roams: Boolean, whereabouts: suspend (Double, JSONObject) -> String, frameSlide: suspend (JSONObject, Double, Double, Double, Double) -> JSONObject?, files: JSONArray, more: () -> Unit, modifier: Modifier, afloat: Boolean = false) {
    val scene = telling.scene ?: return
    val density = LocalDensity.current.density
    // Her voice has the floor to itself, but for a slide, which is part of what she says and stays under it. Until she is
    // heard it is still free: that is where her first reaction goes.
    val clicks = LocalClicks.current
    val sounds: (String, Boolean) -> Boolean = { name, answer -> val speaking = telling.speaking; (!speaking || name == "slide") && clicks?.effect(name, answer, if (speaking) 0.5f else 1f) == true }
    androidx.compose.runtime.SideEffect { acting.sound = sounds }
    LaunchedEffect(telling.speaking) { if (telling.speaking) clicks?.hush() }
    val place = stand.getJSONObject("place")
    val room = stand.getJSONObject("scene")
    val anchor = place.getDouble("face").toFloat() * density
    // The shot she is in, on this stage; another size of stage has its own.
    val size3 = stand.getJSONArray("size").toString()
    LaunchedEffect(size3) { acting.frame = null }
    val frame = acting.frame
    val face = (frame?.face ?: place.getDouble("face").toFloat()) * density
    val faceX = (frame?.x ?: place.getDouble("faceX").toFloat()) * density
    // Until a frame is made for this size: clear of the words while there are none (direct.mjs frame, QUIET).
    val still = !fresh && !scene.optBoolean("play") && working.isEmpty()
    val faceY = (frame?.y ?: place.getDouble(if (still) "freeY" else "faceY").toFloat()) * density
    val listening = remember(scene.optJSONObject("listening")?.toString()) { scene.optJSONObject("listening")?.let(::Drawing) }
    val idle = remember(scene.optJSONObject("idle")?.toString()) { scene.optJSONObject("idle")?.let(::Drawing) }
    val wanted = remember(scene.optJSONObject("pose")?.toString()) { scene.optJSONObject("pose")?.let(::Drawing) }
    // By url: the stills of the drawings in use, and the cels and motion map of those that have them.
    var props by remember { mutableStateOf(emptyList<Drawing>()) }
    val want = (listOfNotNull(listening, wanted, idle, acting.drawing) + props).distinct()
    LaunchedEffect(want, anchor, artVersion) {
        for (d in want) {
            // Large enough for a close shot, too.
            val unit = anchor * 1.25f / (d.face[3] * d.size[1])
            if (d.url !in art) avatar.pose(d.url, IntSize((d.size[0] * unit).toInt(), (d.size[1] * unit).toInt()))?.let { art[d.url] = it }
            if (d.cels.isEmpty()) continue
            val files = listOf(d.eyes, d.mouth).flatMap { part -> part?.optJSONObject("frames")?.let { f -> f.keys().asSequence().map { d.cels + f.getString(it) }.toList() } ?: emptyList() } + "${d.cels}motion.png"
            for (file in files) if (file !in art) avatar.whole(file)?.let { art[file] = it }
        }
        // Those no longer in use are let go.
        val keep = want.flatMap { d -> listOf(d.url, d.cels) }.filter { it.isNotEmpty() }
        art.keys.toList().forEach { key -> if (keep.none { key == it || key.startsWith(it) }) art.remove(key) }
    }
    val ready: (Drawing) -> Boolean = { it.url in art }
    // The sheets of her moving, the last few asked for, and what there is between two of her drawings.
    val sheets = remember(artVersion) { LinkedHashMap<String, ImageBitmap>() }
    val between: suspend (Drawing, Drawing, Boolean, Frame?, Frame?) -> Pair<List<Leg>, Boolean>? = { from, to, jump, now, next ->
        val shows = { f: Frame? -> JSONObject().put("faceY", (f?.y ?: (faceY / density)).toDouble()).put("face", (f?.face ?: (face / density)).toDouble()) }
        way(JSONObject().put("from", from.id).put("to", to.id).put("jump", jump).put("height", stand.getJSONArray("size").getDouble(1)).put("now", shows(now)).put("next", shows(next)))?.let { spec ->
            val legs = spec.getJSONArray("legs").let { l -> List(l.length()) { Leg(l.getJSONObject(it)) } }
            for (leg in legs) (sheets.remove(leg.url) ?: avatar.sheet(leg.url))?.let { sheets[leg.url] = it }
            while (sheets.size > 3) sheets.remove(sheets.keys.first())
            (legs to spec.getBoolean("there")).takeIf { legs.all { it.url in sheets } }
        }
    }
    LaunchedEffect(acting.going) {
        val going = acting.going?.takeIf { it.legs == null } ?: return@LaunchedEffect
        val found = between(going.from, going.to, going.jump, acting.frame, acting.coming)
        going.early = found?.second == true; going.legs = found?.first; going.none = found == null
    }
    // Something for her to do where she is.
    LaunchedEffect(acting.wishes) {
        val within = acting.wishes ?: return@LaunchedEffect
        val now = JSONObject().put("faceY", (acting.frame?.y ?: (faceY / density)).toDouble()).put("face", (acting.frame?.face ?: (face / density)).toDouble())
        val act = act(JSONObject().put("pose", within.id).put("last", acting.did).put("height", stand.getJSONArray("size").getDouble(1)).put("now", now).put("roll", Math.random()))?.let(::Leg)
        // Said full length, but drawn moving only to the waist: the camera steps in.
        if (act == null && fresh && acting.frame?.shot == "full") acting.turn(within, true, direct(JSONObject().put("wants", within.id).put("shot", "waist").put("quietly", still))?.steps()?.first()?.frame)
        if (act != null) (sheets.remove(act.url) ?: avatar.sheet(act.url))?.let { sheets[act.url] = it }
        while (sheets.size > 3) sheets.remove(sheets.keys.first())
        acting.offer(within, act?.takeIf { it.url in sheets })
    }
    // What a routine comes to next is loaded before it is due.
    LaunchedEffect(acting.gag, acting.going == null) { if (acting.going == null) acting.ahead(listening)?.let { (from, to) -> between(from, to, false, acting.frame, acting.frame) } }
    val line = scene.optString("line")
    val playing = scene.optBoolean("play")
    var acted by remember { mutableStateOf("") }
    // How she is seen with nothing to act: clear of a clanker beside her.
    val calm = if (fresh && scene.optJSONObject("crew") != null && (files.length() == 0 || scene.optBoolean("airs"))) "two" else "anchor"
    val anchored = remember(scene.optString("wants"), still, calm) { JSONObject().put("wants", scene.optString("wants")).put("shot", calm).put("quietly", still) }
    var crewed by remember { mutableStateOf("") }
    val june = scene.optString("who") == "june"
    LaunchedEffect(line, wanted) {
        // Stepped to another line of a held replay, she is found in it: her clock stands, so she could not get there.
        val act = playing && moving && acted.isNotEmpty() && !(scene.held() && !scene.optBoolean("airs"))
        acted = line
        // A line she is only found with, not seen to say, has already passed: she idles.
        acting.stop()
        val seen = if (fresh && (act || playing) && moving) direct(JSONObject().put("wants", scene.optString("wants")).put("shot", scene.optString("shot")).put("act", act && june))?.steps()?.first() else direct(anchored)?.steps()?.first()
        acting.turn(if (!fresh) listening else if (act || playing || !moving) wanted else idle, act, seen?.frame)
        // What she feels as she begins to say it.
        if (act && june) { acting.react(seen?.sign, SignSeconds); seen?.sign?.sound?.takeIf { it.isNotEmpty() }?.let { acting.sound(it, true) }; if (acting.time - acting.performed > UtterRests) seen?.utters?.let { (name, s) -> if (acting.sound(name, true)) telling.utter(s) }; acting.performed = acting.time }
        val crew = scene.optJSONObject("crew")?.optString("name").orEmpty() + scene.optJSONObject("crew")?.optString("harness").orEmpty()
        if (act && crew.isNotEmpty() && crew != crewed) acting.fly()
        crewed = crew
    }
    LaunchedEffect(fresh) { if (!fresh && acted.isNotEmpty()) acting.turn(listening, moving, direct(anchored)?.steps()?.first()?.frame) }
    val cue = telling.cues.getOrNull(telling.up)
    val dots by remember { androidx.compose.runtime.derivedStateOf { 1 + (acting.tick / 8) % 3 } }
    val level = androidx.compose.runtime.rememberUpdatedState { since: Float ->
        telling.level ?: if (june) cue?.murmur?.getOrNull((since * 12).toInt()) ?: 0 else 0
    }
    // Her words begin: a drawing with no mouth to move gives way to one that has it, as on the desktop (Stage.qml).
    val begun by remember(telling) { androidx.compose.runtime.derivedStateOf { telling.level != null || telling.up >= 0 } }
    LaunchedEffect(line, begun) { if (begun && moving && june && scene.optJSONObject("speaks") != null) acting.turn(listening, true) }
    val speaks = androidx.compose.runtime.rememberUpdatedState(scene.optBoolean("crewSpeaks"))
    var since by remember { mutableStateOf(0f) }
    LaunchedEffect(telling.up, line) { since = acting.time }
    // On a phone she idles for a while and then holds still, until something is said or she comes into view again.
    var seen by remember { mutableStateOf(false) }
    val up by androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle.currentStateFlow.collectAsState()
    val there = seen && up.isAtLeast(androidx.lifecycle.Lifecycle.State.STARTED)
    // The picture is held (Tape.kt Paused): her clock stands, and she goes on from there.
    val held = scene.held()
    val awake = there && !held
    val busy = playing || working.isNotEmpty()
    // At work she goes from one thing to the next; with nothing to do she has her routines, and a poke gets an answer.
    var runs by remember { mutableIntStateOf(0) }
    val toiling = moving && awake && working.isNotEmpty() && !playing
    val idling = moving && awake && !busy && !fresh
    val hour = { java.time.LocalTime.now().let { it.hour + it.minute / 60.0 } }
    androidx.compose.runtime.SideEffect { acting.quietly = toiling }
    LaunchedEffect(toiling, working, size3) {
        if (!toiling) return@LaunchedEffect
        acting.stop()
        var n = 0
        var before = ""
        try {
            while (true) {
                direct(JSONObject().put("words", working).put("n", n++).put("before", before))?.steps()?.first()?.let { props = listOf(it.drawing); before = it.drawing.id; acting.hands(it); acting.turn(it.drawing, true, it.frame, true); acting.react(it.sign, WorkEvery / 1000f + 1) }
                delay(WorkEvery)
            }
        } finally { props = emptyList() }
    }
    LaunchedEffect(toiling) { if (!toiling) { acting.sign = null; acting.hands(null) }; if (!toiling && acted.isNotEmpty() && moving && !playing) acting.turn(if (fresh) idle else listening, true, direct(anchored)?.steps()?.first()?.frame) }
    val did = remember { mutableListOf<String>() }
    val perform: suspend (JSONObject) -> Boolean = { what ->
        val does = direct(what)
        if (does == null) false else {
            val steps = does.steps()
            props = steps.map { it.drawing }.distinct()
            acting.perform(does.getString("name"), steps); runs++
            true
        }
    }
    // Whatever is said, she says at her desk.
    LaunchedEffect(idling) { if (!idling) acting.where = "" }
    LaunchedEffect(idling, size3, roams) {
        if (!idling) return@LaunchedEffect
        val from = System.currentTimeMillis()
        val alone = { JSONObject().put("done", JSONArray((if (foundAsleep == java.time.LocalDate.now()) listOf("morning") else emptyList()) + did.filter { it != "morning" })).put("quiet", (System.currentTimeMillis() - scene.optLong("said", from).coerceAtMost(from)) / 1000) }
        var first = true
        // Out of sight she has moved on by herself, and is found where she is.
        val belongs: suspend () -> String = { if (roams) whereabouts(hour(), alone()) else "study" }
        acting.where = belongs()
        try {
            while (true) {
                delay((lull(hour(), if (first) alone() else JSONObject()) * 1000).toLong()); first = false
                while (acting.gag.isNotEmpty()) delay(500)
                val to = belongs()
                if (to != acting.where && perform(JSONObject().put("gag", "to-$to"))) { while (acting.gag.isNotEmpty()) delay(300); continue }
                if (perform(alone().put("roll", Math.random()).put("hour", hour()).put("where", acting.where))) {
                    if (acting.gag == "morning") foundAsleep = java.time.LocalDate.now()
                    did.add(acting.gag); if (did.size > 24) did.removeAt(0)
                    while (acting.gag.isNotEmpty()) delay(300)
                }
            }
        } finally { acting.stop(); props = emptyList() }
    }
    // Once a routine or the answer to a poke is over, she is back where she was.
    LaunchedEffect(acting.gag) { if (acting.gag.isEmpty() && idling && acted.isNotEmpty()) acting.turn(listening, true, direct(anchored)?.steps()?.first()?.frame) }
    val pokes = remember { floatArrayOf(0f, -100f) }
    val poking = androidx.compose.runtime.rememberCoroutineScope()
    // Where the finger came down, in the picture, and the bursts still showing: where, when and which in a row.
    val finger = remember { floatArrayOf(-1f, -1f) }
    val pows = remember { mutableListOf<FloatArray>() }
    val poke: () -> Unit = {
        acting.sound("poke", true)
        if (acting.time > pokes[1] + Forgiven) pokes[0] = 0f
        pows.add(floatArrayOf(if (finger[0] < 0) faceX else finger[0], if (finger[0] < 0) faceY else finger[1], acting.time, pokes[0])); if (pows.size > 4) pows.removeAt(0)
        finger[0] = -1f
        val asleep = acting.asleep
        val n = pokes[0].toInt()
        pokes[1] = acting.time; if (!asleep) pokes[0]++
        poking.launch { perform(JSONObject().put("poke", n).put("asleep", asleep).put("roll", Math.random())) }
    }
    // What a poke on the room behind her sets going (RoomLife.kt). It is put straight as she leaves the room, or has something to say.
    val life = remember { RoomLife { acting.tick; acting.time } }
    LaunchedEffect(idling, acting.where, palette.neon) { life.clear() }
    val reach: (Offset, IntSize) -> Unit = { at, size ->
        val zoom = frame?.zoom ?: 1.06f
        val how = JSONObject().put("where", acting.where).put("dark", palette.neon).put("width", size.width / density.toDouble()).put("height", size.height / density.toDouble())
            .put("x", (faceX + (at.x - faceX) / zoom) / density.toDouble()).put("y", (faceY + (at.y - faceY) / zoom) / density.toDouble())
            .put("t", acting.time.toDouble()).put("hour", hour()).put("moment", System.currentTimeMillis()).put("falling", room.optJSONObject("sky")?.optString("falling").orEmpty())
            .put("her", if (acting.absent) JSONObject.NULL else JSONObject().put("x", faceX / density.toDouble()).put("half", face * 0.95 / density))
            .put("was", life.was()).put("visiting", life.visiting).put("seen", JSONArray(life.seen)).put("did", JSONArray(life.did)).put("notices", !acting.asleep && !acting.absent && !acting.gag.startsWith("to-") && acting.time > pokes[1] + 4).put("rolls", JSONArray(List(3) { Math.random() }))
        poking.launch {
            val found = puppets("touch", arrayOf(how)) ?: return@launch
            acting.sound("poke", true)
            pows.add(floatArrayOf(at.x, at.y, acting.time, 0f)); if (pows.size > 4) pows.removeAt(0)
            life.begin(found, avatar.sheet(found.getString("url")) ?: return@launch)
            runs++
            val cues = found.getJSONArray("cues")
            for (i in 0 until cues.length()) launch { delay((cues.getJSONArray(i).getDouble(1) * 1000).toLong()); if (idling) acting.sound(cues.getJSONArray(i).getString(0), true) }
            val notice = found.optString("notice")
            if (notice.isNotEmpty()) { delay(700); if (perform(JSONObject().put("gag", notice))) { life.did.add(notice); if (life.did.size > 3) life.did.removeAt(0) } }
        }
    }
    val minded = remember { mutableListOf<String>() }
    // What she makes of a clanker's mishap: not in the middle of a routine of her own, nor every time; but one Jon threw she always hears, unless she is asleep.
    val mishap: (Boolean) -> Unit = { thrown ->
        if (idling && (if (thrown) !acting.asleep else acting.gag.isEmpty() && Math.random() > 0.2)) poking.launch {
            if (perform(JSONObject().put("crash", Math.random()).put("minded", JSONArray(minded)))) { minded.add(acting.gag); if (minded.size > 3) minded.removeAt(0) }
        }
    }
    LaunchedEffect(moving, face, awake, held, busy, line, wanted, fresh, runs) {
        if (!moving) { acting.rest(); return@LaunchedEffect }
        var was = 0L
        val from = acting.time
        // Held, she still gets her drawing, if she was only now found.
        var settles = if (held && there) 40 else 0
        while (settles > 0 || awake && (busy || acting.time < from + IdleSeconds || !acting.restful || life.lively)) {
            // Twenty-four drawings a second, however fast the screen is, and none while it is off.
            delay(38)
            withFrameNanos { now ->
                val dt = if (was == 0L) 0.041f else ((now - was) / 1e9f).coerceIn(0f, 0.5f)
                was = now
                if (held && acting.drawing?.let(ready) != false) settles--
                val open = level.value(acting.time - since)
                acting.play(if (held) 0f else dt, if (june) open else 0, if (!june && telling.level != null && speaks.value) 0.25f + open * 0.19f else 0f, face, busy, if (fresh) idle else listening, listening, scene.optDouble("held").toFloat(), playing, ready)
            }
        }
    }
    // A tap on a clanker behind her sends it flying (Jon, 2026-12-29), and goes no further. She stands before them.
    val hand = remember { FloorHand() }
    val near = max(1f, frame?.zoom ?: 1f)
    // The one at her side stands before those behind her, and takes its own pokes.
    val beside = remember { BooleanArray(1) }
    val clankerAt by androidx.compose.runtime.rememberUpdatedState { at: Offset ->
        val crew = place.getDouble("crew").toFloat() * density
        val besideIt = beside[0] && abs(at.x - place.getDouble("crewX").toFloat() * density) < crew / 2 && abs(at.y - place.getDouble("crewY").toFloat() * density) < crew / 2
        val across = abs(at.x - faceX) / face; val down = (at.y - faceY) / face
        if (held || besideIt || !acting.absent && down > -0.75f && across < (if (down < 0.5f) 0.6f else 1.1f)) -1
        else hand.over(Offset(faceX + (at.x - faceX) / near, faceY + (at.y - faceY) / near), 48 * density / near)
    }
    val onSomeone by androidx.compose.runtime.rememberUpdatedState { at: Offset -> !acting.absent && ((at.y - faceY) / face).let { dy -> dy > -0.9f && abs(at.x - faceX) < face * (0.68f + (dy - 0.8f) * 0.5f).coerceIn(0.68f, 1f) } }
    val idlingNow by androidx.compose.runtime.rememberUpdatedState(idling)
    val reaches by androidx.compose.runtime.rememberUpdatedState(reach)
    val strike by androidx.compose.runtime.rememberUpdatedState { which: Int, at: Offset, size: IntSize ->
        hand.now()?.let { (errand, t) ->
            acting.sound("poke", true)
            val hits = errand.getJSONArray("actors").getJSONObject(which).optInt("hits")
            pows.add(floatArrayOf(at.x, at.y, acting.time, hits.toFloat())); if (pows.size > 4) pows.removeAt(0)
            val view = JSONObject().put("faceX", faceX).put("faceY", faceY).put("face", face).put("zoom", near).put("back", place.getDouble("back") * density).put("absent", acting.absent)
            poking.launch { struck(errand, which, t, view, size.width.toFloat(), size.height.toFloat(), at)?.let { hand.thrown = it } }
        }
    }
    Box(modifier.onGloballyPositioned { seen = it.boundsInWindow().height > it.size.height / 4f }.pointerInput(Unit) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial).position
            val which = clankerAt(down)
            if (which < 0) {
                // The room behind her, where neither she nor the clanker beside her is; a tap goes on to whatever else would have it.
                if (!idlingNow || onSomeone(down)) return@awaitEachGesture
                val up = waitForUpOrCancellation(PointerEventPass.Initial) ?: return@awaitEachGesture
                if ((up.position - down).getDistance() <= viewConfiguration.touchSlop) reaches(down, size)
                return@awaitEachGesture
            }
            val up = waitForUpOrCancellation(PointerEventPass.Initial) ?: return@awaitEachGesture
            if ((up.position - down).getDistance() > viewConfiguration.touchSlop) return@awaitEachGesture
            up.consume(); strike(which, down, size)
        }
    }.clipToBounds().background(Style.color(room.getString("ground")))) {
        // The pictures her words bring up, and which is up at this word.
        val slides = remember(scene.optJSONArray("slides")?.toString()) { slidesOf(scene.optJSONArray("slides")) }
        val slide = if (slides.isEmpty() || telling.late || stand.optBoolean("low")) -1 else slideAt(slides.map { it.word }, telling.cues.map { it.words }, telling.up, telling.lit)
        LaunchedEffect(slide) { if (slide >= 0) acting.sound("slide", true) }
        val sliding = slides.getOrNull(slide)?.let { it.file >= 0 } == true
        val her = androidx.compose.ui.graphics.rememberGraphicsLayer()
        val figure = room.getJSONObject("figure")
        val filter = remember(room.getString("grade"), figure.toString()) { figureFilter(room) }
        Box(Modifier.fillMaxSize().then(if (slides.isEmpty()) Modifier else Modifier.drawWithContent { her.record { this@drawWithContent.drawContent() }; drawLayer(her) })) {
        // One room dissolves into the next: the one she left stays over it, its pictures still loaded, until it has faded.
        val shown = room.optJSONObject("room")?.optString("url").orEmpty()
        val rooms = remember { arrayOfNulls<Pair<String, JSONObject>>(2) }
        if (rooms[0]?.first != shown) rooms[1] = rooms[0].takeIf { moving }
        rooms[0] = shown to room
        val leaving = remember(shown) { androidx.compose.animation.core.Animatable(if (rooms[1] == null) 0f else 1f) }
        LaunchedEffect(shown) {
            if (rooms[1] != null) avatar.image(shown)
            delay(120); leaving.animateTo(0f, tween(480)); rooms[1] = null
        }
        val left by remember(shown) { androidx.compose.runtime.derivedStateOf { leaving.value > 0f } }
        Box(Modifier.fillMaxSize().graphicsLayer { val near = frame?.zoom ?: 1.06f; scaleX = near; scaleY = near; transformOrigin = TransformOrigin(faceX / size.width.coerceAtLeast(1f), faceY / size.height.coerceAtLeast(1f)) }) {
            for ((name, look) in listOfNotNull(rooms[0], rooms[1].takeIf { left })) androidx.compose.runtime.key(name) {
                Box(Modifier.fillMaxSize().graphicsLayer { alpha = if (name == shown) 1f else leaving.value }) { SceneView(look, avatar, artVersion, life.takeIf { name == shown }) }
            }
        }
        // The floor going on behind her, as near as the camera has the room.
        StageFloor(place.getDouble("back").toFloat() * density, floorCrew, moving && there && files.length() == 0, held, avatar, artVersion, filter, 0.5f, floor, hand, mishap, { acting.sound(it, false) }, Modifier.graphicsLayer { val near = max(1f, frame?.zoom ?: 1f); scaleX = near; scaleY = near; transformOrigin = TransformOrigin(faceX / size.width.coerceAtLeast(1f), faceY / size.height.coerceAtLeast(1f)) })
        val shader = remember { RuntimeShader(BEND) }
        val drawing = acting.drawing ?: wanted
        val still = drawing?.let { art[it.url] }
        val map = drawing?.takeIf { it.cels.isNotEmpty() }?.let { art["${it.cels}motion.png"] }
        if (drawing != null && still != null && !acting.absent) {
            val unit = face / (drawing.face[3] * drawing.size[1])
            val w = drawing.size[0] * unit
            val h = drawing.size[1] * unit
            val x = faceX - (drawing.face[0] + drawing.face[2] / 2) * w
            val y = faceY - (drawing.face[1] + drawing.face[3] / 2) * h
            if (map != null) remember(map, w, h) {
                shader.setInputBuffer("motion", BitmapShader(map.asAndroidBitmap(), Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).apply {
                    filterMode = BitmapShader.FILTER_MODE_LINEAR
                    setLocalMatrix(Matrix().apply { setScale(w / map.width, h / map.height) })
                })
            }
            Canvas(
                Modifier.fillMaxSize().graphicsLayer {
                    acting.tick
                    clip = true
                    transformOrigin = TransformOrigin(faceX / size.width, 1f)
                    scaleX = 2 - acting.stretch; scaleY = acting.stretch; translationY = acting.hopY + acting.offY * size.height * 0.9f; translationX = acting.offX * size.width * 0.95f + acting.shiftX; rotationZ = acting.tilt * 180 / PI.toFloat()
                    renderEffect = if (map == null || !moving || acting.passing != null) null else {
                        shader.setFloatUniform("origin", x, y)
                        shader.setFloatUniform("size", w, h)
                        shader.setFloatUniform("bounds", size.width, size.height)
                        // The base of her neck, where her head turns.
                        shader.setFloatUniform("pivot", (drawing.face[0] + drawing.face[2] / 2) * w, (drawing.face[1] + drawing.face[3] * 1.25f) * h)
                        shader.setFloatUniform("headShift", acting.headX, acting.headY)
                        shader.setFloatUniform("headAngle", acting.headAngle)
                        shader.setFloatUniform("breath", acting.breath)
                        shader.setFloatUniform("sway", acting.sway)
                        shader.setFloatUniform("drift", acting.drift)
                        RenderEffect.createRuntimeShaderEffect(shader, "source").asComposeRenderEffect()
                    }
                },
            ) {
                acting.tick
                val pass = acting.passing
                val sheet = pass?.let { sheets[it.first.url] }
                if (sheet == null) {
                    drawImage(still, dstOffset = IntOffset(x.toInt(), y.toInt()), dstSize = IntSize(w.toInt(), h.toInt()), colorFilter = filter)
                    for (cel in listOf(drawing.cel(drawing.eyes, acting.eyes), drawing.cel(drawing.mouth, Mouths[acting.mouth]))) {
                        val (file, box) = cel ?: continue
                        art[file]?.let { drawImage(it, dstOffset = IntOffset((x + box[0] * unit).toInt(), (y + box[1] * unit).toInt()), dstSize = IntSize((box[2] * unit).toInt(), (box[3] * unit).toInt()), colorFilter = filter) }
                    }
                } else {
                    // Her face where the still's is.
                    val (leg, n) = pass
                    val near = face / leg.face[2]
                    val each = IntSize(leg.size[0].toInt(), leg.size[1].toInt())
                    drawImage(
                        sheet, IntOffset(n % leg.columns * each.width, n / leg.columns * each.height), each,
                        IntOffset((faceX - leg.face[0] * near).toInt(), (faceY - leg.face[1] * near).toInt()), IntSize((each.width * near).toInt(), (each.height * near).toInt()),
                        colorFilter = filter,
                    )
                }
            }
        }
        }
        acting.sign?.let { sign ->
            val at = frame?.sign ?: stand.getJSONObject("sign").let { floatArrayOf(it.getDouble("x").toFloat(), it.getDouble("y").toFloat(), it.getDouble("size").toFloat()) }
            val more = at[2] * (sign.grows - 1)
            Canvas(Modifier.fillMaxSize()) { acting.tick; sign(sign, max(8f, at[0] - more) * density, max(8f, at[1] - more * 0.35f) * density, at[2] * sign.grows * density, acting.time - acting.signAt) }
        }
        // Only on her, and only while she has nothing better to do.
        val pokeX = (faceX - face * 0.9f).toInt(); val pokeY = (faceY - face * 0.9f).toInt().coerceAtLeast(0)
        if (idling && !acting.absent) Box(
            Modifier.offset { IntOffset(pokeX, pokeY) }.size((face * 1.8f / density).dp, (face * 2.4f / density).dp)
                .pointerInput(pokeX, pokeY) { awaitEachGesture { val down = awaitFirstDown(requireUnconsumed = false).position; finger[0] = pokeX + down.x; finger[1] = pokeY + down.y } }
                .clickable(remember { androidx.compose.foundation.interaction.MutableInteractionSource() }, null, onClickLabel = "Poke June", role = Role.Button, onClick = poke),
        )
        Canvas(Modifier.fillMaxSize()) { acting.tick; with(Pow) { pows.removeAll { !pow(Offset(it[0], it[1]), Pow.size(face / density, it[3].toInt()) * density, it[3].toInt(), acting.time - it[2]) } } }
        val slot = place.getJSONObject("slot")
        val airs = scene.optBoolean("airs")
        val foot = LocalFoot.current
        val head = if (airs) headOf(stand) else 0f
        if (files.length() > 0 && fresh && june && !airs) Shown(
            files, palette, moving, more,
            Modifier.offset(16.dp, 56.dp).size((place.getDouble("faceX") - place.getDouble("face") * 0.62 - 16).coerceIn(96.0, 260.0).dp, (slot.getDouble("y") - 56 - 12).coerceAtLeast(60.0).dp),
        ) else if (fresh) scene.optJSONObject("crew")?.let { crew ->
            val size = place.getDouble("crew").toFloat()
            val speaks = scene.optBoolean("crewSpeaks")
            val lively = rememberLively(crew.optString("harness"), crew.optString("mood", "idle"), speaks, size * density / 0.6f, moving && there, avatar, artVersion, { acting.time }, { if (!speaks) acting.sound(it, false) }, puppets)
            androidx.compose.runtime.DisposableEffect(lively) { beside[0] = lively != null && moving; onDispose { beside[0] = false } }
            // Hovering where it was put, by its middle, or flying in from the left.
            Box(Modifier.offset((place.getDouble("crewX") - size * 0.75).dp, (place.getDouble("crewY") - size * 0.7).dp).graphicsLayer {
                acting.tick
                translationX = acting.crewX * size * 2.2f * density; translationY = (acting.crewY * size + acting.crewX * 40) * density
            }) {
                Clanker(crew, size, speaks, avatar, palette, filter, true, { acting.tick; if (moving) acting.time else 0f }, lively) { acting.tick; acting.glow }
                // A poke at it, each one worse than the last, as with those behind her.
                if (lively != null && moving && !held) Box(Modifier.offset((size * 0.25f).dp, (size * 0.18f).dp).size(size.dp).pointerInput(lively) {
                    detectTapGestures { at ->
                        acting.sound("poke", true)
                        val corner = Offset((place.getDouble("crewX") - size * 0.5).toFloat() * density, (place.getDouble("crewY") - size * 0.52).toFloat() * density)
                        pows.add(floatArrayOf(corner.x + at.x, corner.y + at.y, acting.time, lively.poke(acting.time).toFloat())); if (pows.size > 4) pows.removeAt(0)
                    }
                }.semantics { contentDescription = "Poke the clanker"; role = Role.Button })
            }
        }
        val size = place.getDouble("size").toFloat()
        if (slides.isNotEmpty()) StageSlides(slides, slide, files, moving, her, Offset(faceX, faceY), face, frameSlide, Modifier.fillMaxSize(), size, head) { ticket, wide ->
            if (ticket.optJSONObject("show") != null) Board(ticket, wide, palette, moving) { acting.tick; if (moving) acting.time else 0f }
            else Ticket(ticket, wide, palette) { crew, across -> Clanker(crew, across, false, avatar, palette, null, false, { acting.tick; if (moving) acting.time else 0f }) }
        }
        val third = scene.optJSONObject("third")
        // On a stage too low for all of it above the words, as with the phone on its side, one line says what it is about.
        val low = slot.getDouble("y") < 160
        if (showStageCaption(airs, afloat, sliding, third, scene.optJSONObject("crew") != null)) StageCaption(third!!, palette, low, Workshop.now.asked, Modifier.padding(start = if (low) 8.dp else 14.dp, top = if (low) 8.dp else (14 + head).dp).widthIn(max = if (low) 190.dp else 184.dp))
        if (airs) Pop(Workshop.now.pop, Workshop.now.tone, moving, Offset(faceX, faceY), face, head)
        val words = if (airs && Workshop.now.bumper != null) "" else if (telling.late) "…" else if (scene.optString("on") == "done") "" else cue?.words.orEmpty()
        if (airs) Bumper(Workshop.now.bumper, moving, head, Modifier.fillMaxSize())
        if (head > 0) Crawl(Workshop.now.headlines, Workshop.now.tone, moving, awake && !Workshop.now.paused, Modifier.align(Alignment.TopCenter).fillMaxWidth().height(head.dp))
        if (words.isNotEmpty() || working.isNotEmpty() && !(airs && Workshop.now.bumper != null)) {
            Box(
                Modifier.align(Alignment.BottomCenter).fillMaxWidth().height((place.getDouble("size") + slot.getDouble("h") + 12).dp + foot)
                    .background(Brush.verticalGradient(0f to Dusk.copy(alpha = 0f), 0.4f to Dusk.copy(alpha = if (sliding) 0.66f else 0.35f), 1f to Dusk.copy(alpha = if (sliding) 0.88f else 0.65f))),
            )
            val at = Modifier.align(Alignment.BottomCenter).padding(bottom = foot + 4.dp).widthIn(max = slot.getDouble("w").dp)
            if (words.isNotEmpty()) {
                val style = when (scene.optString("who")) {
                    "clanker" -> TextStyle(fontFamily = Style.robot, fontSize = (size * 1.28f).sp, color = Style.color(scene.getJSONObject("crew").getString("subtitle")))
                    "user" -> TextStyle(fontFamily = Style.caption, fontSize = size.sp, fontWeight = FontWeight.Bold, color = Color(0xFFB4CCFF))
                    else -> TextStyle(fontFamily = Style.lettering, fontSize = size.sp, fontWeight = FontWeight.SemiBold, color = Color(0xFFFFF6E4))
                }
                // Being said, and still to come.
                val (now, next) = when (scene.optString("who")) {
                    "clanker" -> Color.White to Color(0xFFCFC8CF)
                    "user" -> Color.White to Color(0xFFC3CCE3)
                    else -> Color(0xFFFFD363) to Color(0xFFCBC2CB)
                }
                // A press on them is on to the next words.
                Lettered(words, style, at.clickable(remember { androidx.compose.foundation.interaction.MutableInteractionSource() }, null, onClickLabel = "Skip") { telling.skip() }.padding(vertical = 8.dp), if (telling.late) 0 else telling.lit, now, next)
            } else Lettered(working + " " + ".".repeat(dots), TextStyle(fontFamily = Style.lettering, fontSize = (size * 0.86f).sp, fontStyle = FontStyle.Italic, color = Color(0xFFD6CFDC)), at.padding(vertical = 8.dp))
        }
        Box(Modifier.fillMaxSize().border(3.dp, if (palette.neon) palette.balloonLine else Style.ink))
    }
}

/** The picture is held on pause (Tape.kt Paused): the radio's, or a replay's in Chat. June live is not. */
private fun JSONObject.held() = if (optBoolean("airs")) Workshop.still else optBoolean("band") && optString("on") == "paused"

/** What June shows, pinned up beside her like prints, each opening large, as desktop/StageShown.qml. */
@Composable
private fun Shown(files: JSONArray, palette: Style.Palette, moving: Boolean, more: () -> Unit, modifier: Modifier) {
    val pictures = LocalPictures.current
    val all = (0 until files.length()).map { files.getJSONObject(it) }
    val set = all.map { Previewing(it.optString("preview", "file"), it.getString("path"), it.optString("name").ifEmpty { "picture" }) }
    BoxWithConstraints(modifier, contentAlignment = Alignment.CenterStart) {
        val most = ((maxHeight.value + 10) / 96).toInt().coerceIn(1, 3)
        val up = all.take(most)
        val wide = maxWidth
        val tall = minOf(wide * 0.74f, (maxHeight - 10.dp * (up.size - 1)) / up.size)
        Box {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                up.forEachIndexed { i, file ->
                    val drawn = file.optString("preview") == "picture"
                    val pin = remember(set[i].path) { Animatable(if (moving) 0f else 1f) }
                    LaunchedEffect(pin) { if (pin.value < 1f) { delay(i * 130L); pin.animateTo(1f, tween(240, easing = androidx.compose.animation.core.CubicBezierEasing(0.34f, 1.5f, 0.64f, 1f))) } }
                    val shape = RoundedCornerShape(3.dp)
                    Box(
                        Modifier.width(if (drawn) minOf(wide, tall / 0.74f) else wide).height(if (drawn) tall else 44.dp)
                            .graphicsLayer { rotationZ = if (i % 2 == 0) -2.2f else 1.8f; alpha = pin.value.coerceIn(0f, 1f); scaleX = 1.25f - 0.25f * pin.value; scaleY = scaleX }
                            .background(if (drawn) Color(0xFFFFFDF6) else palette.fileCardFill, shape).border(2.dp, Style.ink, shape)
                            .clickable(enabled = !file.optBoolean("expired"), onClickLabel = "Open") { pictures?.open?.invoke(set, i) },
                    ) {
                        if (drawn) {
                            val image by produceState<ImageBitmap?>(null, set[i].path, pictures?.attachments) { value = pictures?.attachments?.image(set[i].path) }
                            image?.let { androidx.compose.foundation.Image(it, set[i].name, Modifier.fillMaxSize().padding(6.dp), contentScale = ContentScale.Crop) }
                        } else FileLine(file, palette, Modifier.fillMaxSize().padding(horizontal = 10.dp))
                    }
                }
            }
            if (all.size > up.size) Text(
                "+${all.size - up.size}", Modifier.align(Alignment.BottomEnd).offset(6.dp, 6.dp).background(palette.surface, RoundedCornerShape(14.dp)).border(2.dp, Style.ink, RoundedCornerShape(14.dp))
                    .clickable(onClickLabel = "See all ${all.size}", role = Role.Button, onClick = more).padding(horizontal = 10.dp, vertical = 5.dp),
                style = TextStyle(fontFamily = Style.caption, fontWeight = FontWeight.Bold, fontSize = 13.sp, color = palette.surfaceInk),
            )
        }
    }
}

/** A file by its sign, name and size. */
@Composable
private fun FileLine(file: JSONObject, palette: Style.Palette, modifier: Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        PageMark(palette.fileCardLine)
        Text(file.optString("name"), Modifier.weight(1f, fill = false), style = TextStyle(fontFamily = Style.caption, fontWeight = FontWeight.Medium, fontSize = 14.sp, color = palette.balloonInk), maxLines = 2, overflow = TextOverflow.Ellipsis)
        Text(if (file.optBoolean("expired")) "no longer kept" else file.optString("size"), style = TextStyle(fontFamily = Style.caption, fontSize = 12.sp, color = palette.muted), maxLines = 1)
    }
}

/**
 * Words outlined in dusk, so they read over anything, on lines of about the same length. LIT is how many of them have been
 * said, the last in the colour NOW and those to come in NEXT, or -1 when nobody is heard.
 */
@Composable
private fun Lettered(words: String, style: TextStyle, modifier: Modifier, lit: Int = -1, now: Color = style.color, next: Color = style.color) {
    val text = if (lit < 0) androidx.compose.ui.text.AnnotatedString(words) else androidx.compose.ui.text.buildAnnotatedString {
        words.split(" ").forEachIndexed { i, word ->
            if (i > 0) append(" ")
            pushStyle(androidx.compose.ui.text.SpanStyle(color = if (i == lit - 1) now else if (i < lit) style.color else next)); append(word); pop()
        }
    }
    val even = style.copy(textAlign = TextAlign.Center, lineBreak = LineBreak.Heading, lineHeight = style.fontSize * 1.32f)
    Box(modifier) {
        Text(words, style = even.copy(color = Dusk, drawStyle = Stroke(width = 5f, join = androidx.compose.ui.graphics.StrokeJoin.Round)), maxLines = 2, modifier = Modifier.clearAndSetSemantics { })
        Text(text, style = even, maxLines = 2)
    }
}

/** A clanker's drawing SIZE dp wide in the body, mirrored to face June, over its name; live, with its noise. */
@Composable
private fun Clanker(crew: JSONObject, size: Float, noisy: Boolean, avatar: Avatar, palette: Style.Palette, filter: ColorFilter? = null, staged: Boolean = false, time: () -> Float = { 0f }, lively: Lively? = null, glow: (() -> Float)? = null) {
    val density = LocalDensity.current.density
    val url = crew.optString("url")
    val full = crew.optJSONArray("size").floats()
    val body = crew.optJSONArray("body").floats()
    val unit = size / body[2]
    val tall = unit * full[1] / full[0]
    val image by produceState<ImageBitmap?>(null, avatar, url) { value = if (url.isEmpty()) null else avatar.pose(url, IntSize((unit * density).toInt(), (tall * density).toInt())) }
    val turned = crew.optBoolean("turned")
    val lit = crew.optJSONObject("lit")?.toString()
    val live = remember(lit) { lit?.let { ClankerLight(JSONObject(it)) } }
    // Its arms and rotor reach past its body, by a quarter each side and a fifth above.
    Column(Modifier.width((size * 1.5f).dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size((size * 1.5f).dp, (size * 0.18f + tall * body[3]).dp)) {
            Canvas(Modifier.fillMaxSize()) {
                if (lively != null) {
                    val kit = lively.kit; val wide = size / kit.body[2] * density
                    val x = size * 0.25f * density - (if (turned) 1 - kit.body[0] - kit.body[2] else kit.body[0]) * wide
                    withTransform({ translate(x, size * 0.18f * density - kit.body[1] * wide); if (turned) scale(-1f, 1f, Offset(wide / 2, 0f)) }) { lively.puppet.run { puppet(kit, crew.optString("mood", "idle"), wide, time(), glow?.invoke() ?: 0f, filter) } }
                    return@Canvas
                }
                val picture = image ?: return@Canvas
                val left = (size * 0.25f - (if (turned) 1 - body[0] - body[2] else body[0]) * unit) * density
                val top = (size * 0.18f - body[1] * tall) * density
                val dst = IntSize((unit * density).toInt(), (tall * density).toInt())
                drawContext.transform.scale(if (turned) -1f else 1f, 1f, Offset(left + dst.width / 2f, 0f))
                val at = Offset(left, top)
                live?.run { under(at, dst.width.toFloat(), time()) }
                drawImage(picture, dstOffset = IntOffset(left.toInt(), top.toInt()), dstSize = dst, colorFilter = filter)
                live?.run { over(at, dst.width.toFloat(), time(), glow?.invoke() ?: 0f) }
            }
            val eye = crew.optJSONArray("eyeAt").floats()
            // Its eye brightens with its voice, since it has no mouth; this is for art without the measures for a live eye.
            if (glow != null && eye.size == 2 && live?.seesLive != true && lively == null) Canvas(Modifier.fillMaxSize()) {
                val shine = glow()
                if (shine < 0.02f) return@Canvas
                val at = Offset((size * 0.25f + size * (if (turned) body[0] + body[2] - eye[0] else eye[0] - body[0]) / body[2]) * density, (size * 0.18f + tall * (eye[1] - body[1])) * density)
                val colour = Style.color(crew.optString("eye"))
                val across = size * 0.31f * density
                drawCircle(Brush.radialGradient(0f to androidx.compose.ui.graphics.lerp(colour, Color.White, 0.35f), 0.45f to colour.copy(alpha = 0.6f), 1f to Color.Transparent, center = at, radius = across), across, at, alpha = (shine * 0.62f).coerceIn(0f, 1f))
            }
            var letting by remember(lively) { mutableStateOf("") }
            if (lively != null) LaunchedEffect(lively) { while (true) { letting = lively.puppet.says(time()); delay(80) } }
            val sound = letting.ifEmpty { if (noisy) crew.optString("sound") else "" }
            if (sound.isNotEmpty()) Text(
                sound, Modifier.align(Alignment.BottomCenter).graphicsLayer(rotationZ = -5f), maxLines = 1, softWrap = false,
                style = TextStyle(fontFamily = Style.robot, fontWeight = FontWeight.Bold, fontSize = (size * 0.3f).coerceIn(18f, 44f).sp, color = Style.color(crew.getJSONObject("look").optString("sound", "#555555")),
                    shadow = androidx.compose.ui.graphics.Shadow(if (palette.neon) Color(0xFF0E0B18) else Color(0xFFFFFCF5), blurRadius = 4f)),
            )
        }
        // Its name is under its disc: lettered in its light on the stage, plain in the list (clankers.mjs clankerName).
        val called = crew.optJSONObject("called")
        val drop = called?.let { (it.getDouble("y").toFloat() * unit - tall * body[3]).coerceAtLeast(0f) } ?: 0f
        val put = Modifier.padding(top = (drop + 1).dp).offset(x = ((called?.getDouble("x")?.toFloat() ?: 0f) * unit).dp)
        val hand = TextStyle(fontFamily = Style.robot, fontSize = if (staged) (size * 0.16f).coerceIn(15f, 24f).sp else 14.sp, color = palette.pageInk)
        if (staged) Lettered(crew.optString("name"), hand.copy(color = androidx.compose.ui.graphics.lerp(Style.color(crew.optJSONObject("lit")?.optString("light") ?: crew.optString("subtitle")), Color.White, 0.12f)), put)
        else Text(crew.optString("name"), put, style = hand, maxLines = 1)
    }
}

/**
 * June's conversation as the living comic, in the strip's place while this phone's setting is on. The rules are the
 * desktop's (android/js/living.mjs), and so is the page (desktop/StageScroll.qml): June live over the whole of it, a pull away
 * what was said, yesterday and today, and over that list a sheet a replay raises her on. The media keys (Tape.kt) keep one
 * place at its foot. In landscape she stands beside the list instead. HOLD tells the bars around it which of the two shows
 * and takes what they ask; the page reaches BLEED past its place on either side, and COVERED says a search lies over it.
 * Where this phone has a voice of its own, lines are heard and news waits for a reader who is elsewhere; without one a replay is read.
 * AFLOAT it is only her picture, in the small window over other apps (Afloat.kt).
 */
@Composable
internal fun LivingComic(link: Link, decisions: Decisions, avatar: Avatar, palette: Style.Palette, hold: LivingHold, bleed: androidx.compose.ui.unit.Dp, covered: Boolean, modifier: Modifier = Modifier, afloat: Boolean = false) {
    val stamp = link.pictureStamp
    val base = link.attachedPath
    val attachments = remember(avatar, stamp, base, link.keepPictures, link.mediaPath) { stamp?.let { avatar.attachments(it, base, link.keepPictures, link.mediaPath) } }
    val art = rememberArt(link, decisions, avatar)
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val moving = remember { android.animation.ValueAnimator.areAnimatorsEnabled() }
    val acting = remember { Acting() }
    var filter by remember { mutableStateOf("") }
    var ids by remember { mutableStateOf(listOf<String>()) }
    val rows = remember { androidx.compose.runtime.mutableStateMapOf<String, JSONObject>() }
    var working by remember { mutableStateOf("") }
    // Lines that have just been said, each with its turn among those that came together.
    val coming = remember { androidx.compose.runtime.mutableStateMapOf<String, Int>() }
    // The reader is with Just June, or in the list. A hand on the page or a key decides, nothing else.
    val reader = remember { Reader(list, hold.reading) }
    val landscape = LocalLandscape.current
    val tape = remember { Tape() }
    // The still of a held replay, kept while her sheet is folded away.
    val kept = remember { Kept() }
    val context = androidx.compose.ui.platform.LocalContext.current
    val clicks = remember { Clicks(context) }
    androidx.compose.runtime.DisposableEffect(clicks) { onDispose { clicks.release() } }
    // A sheet of June's own, a task or something shown lies over her: what she does under it is not heard.
    val sheets = LocalSheetCover.current
    val tasks = LocalTaskbar.current
    // A message gone into the outbox, from here or spoken.
    val before = remember { Delivery.kept }
    LaunchedEffect(Delivery.kept) { if (Delivery.kept != before) clicks.effect("send", true) }
    var lit by remember { mutableStateOf("") }
    val sorting = filter.isNotEmpty()
    // The day's messages, while the counter has them open.
    var moments by remember { mutableStateOf<JSONObject?>(null) }
    val focus = androidx.compose.ui.platform.LocalFocusManager.current
    // The whole talk again. Focus lets go first, or a menu gives it back to a line, which scrolls itself into view.
    fun whole() { focus.clearFocus(); filter = "" }

    LaunchedEffect(art) { if (art > 0) avatar.cels()?.let { decisions.callOrNull("living.setCels", it); clicks.voices(avatar.voices(it)) } }
    androidx.compose.runtime.DisposableEffect(link) { link.scrollWanted = true; onDispose { link.scrollWanted = false } }
    val days = link.scrollDays
    val pictures = remember(avatar, art) { androidx.compose.runtime.mutableStateMapOf<String, ImageBitmap>() }
    // This screen's own place in the engine, 0 until it has one.
    var screen by remember(decisions) { mutableIntStateOf(0) }
    LaunchedEffect(decisions) {
        try { screen = decisions.callOrNull("living.open")?.toIntOrNull() ?: 0; kotlinx.coroutines.awaitCancellation() }
        finally { kotlinx.coroutines.withContext(kotlinx.coroutines.NonCancellable) { if (screen > 0) decisions.callOrNull("living.close", screen) } }
    }
    val past = link.past
    // Radio June has her stage, and what was heard of it her list (Workshop.kt); her chat is as it was when it is back.
    // Both channels use the same actor and voice. Keep just the departing picture while the
    // next scene loads, then move the two pictures together.
    val channel = Workshop.airs && past == null
    var airs by remember { mutableStateOf(channel) }
    val frame = androidx.compose.ui.graphics.rememberGraphicsLayer()
    var departing by remember { mutableStateOf<ImageBitmap?>(null) }
    val travel = remember { Animatable(0f) }
    LaunchedEffect(channel) {
        if (channel == airs) return@LaunchedEffect
        val slide = moving && !afloat && reader.atFoot && past == null && !covered && frame.size != IntSize.Zero
        val picture = if (slide) try {
            frame.toImageBitmap()
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (_: Exception) {
            null // A lost surface must not prevent changing channels.
        } else null
        travel.snapTo(0f)
        departing = picture
        airs = channel
    }
    // A direct jump to Chat can remove the stage before the new scene arrives.
    LaunchedEffect(departing, reader.atFoot, past) {
        if (departing != null) {
            if (reader.atFoot && past == null) delay(2000)
            departing = null
        }
    }
    val nowAirs by androidx.compose.runtime.rememberUpdatedState(airs)
    var viewing by remember { mutableStateOf<Pair<List<Previewing>, Int>?>(null) }
    // Anything but the present, with nothing over it: what comes then waits.
    var replaying by remember { mutableStateOf(false) }
    val away = !reader.atFoot || sorting || replaying || viewing != null || covered
    val under = androidx.compose.runtime.rememberUpdatedState(covered || viewing != null)
    androidx.compose.runtime.SideEffect { clicks.under = { under.value || sheets?.open?.isNotEmpty() == true || tasks.active != null } }
    val nowAway by androidx.compose.runtime.rememberUpdatedState(away)
    // One thing at a time goes to the rules, and what they answer is taken up in that order.
    val order = remember { kotlinx.coroutines.sync.Mutex() }
    val telling = remember(decisions, screen, link, airs) {
        lateinit var made: Telling
        val tell: (String) -> Unit = if (airs) ({ what -> radio(what, made.scene) }) else ({ what -> scope.launch { order.withLock { decisions.callOrNull("living.act", screen, what, nowAway)?.let {
            val was = made.scene?.optBoolean("band") == true
            made.take(if (it == "null") null else JSONObject(it))
            // On past the newest line is live.
            if (what == "after" && was && made.scene?.optBoolean("band") == false) reader.asked = "live"
        } } } })
        // The radio does not wait for her to be ready: its words are up as they are heard.
        made = Telling(scope, if (airs) Workshop.seen else link.speech.teller, if (moving && !airs) 380 else 60, tell) { parts, mouth -> decisions.callOrNull("living.words", screen, parts, mouth)?.let(::JSONObject) }
        made to tell
    }
    val act = telling.second
    val stage = telling.first
    val scene = stage.scene
    val band = scene?.optBoolean("band") == true
    replaying = band
    androidx.compose.runtime.SideEffect { if (airs || scene?.held() != true) kept.picture = null }
    // The tape stands at the replay's own line. One that is held lets go of it once the reader scrolls on: the tape goes with them.
    val holding = band && (scene?.optString("on") == "playing" || reader.following)
    LaunchedEffect(art, stage) { if (art > 0) stage.chime = avatar.chime() }
    // In sight with a voice, it says its own lines and asks for the news. Closed or swiped away, June goes on without it.
    var seen by remember { mutableStateOf(false) }
    val can = seen && screen > 0 && (airs || link.speech.stages && link.status is LinkStatus.Linked)
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    androidx.compose.runtime.DisposableEffect(stage, lifecycle, can, past == null) {
        val watch = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == androidx.lifecycle.Lifecycle.Event.ON_START && can) stage.attach(news = past == null)
            if (event == androidx.lifecycle.Lifecycle.Event.ON_STOP) stage.detach()
        }
        lifecycle.addObserver(watch)
        if (!can) stage.detach()
        onDispose { lifecycle.removeObserver(watch) }
    }
    androidx.compose.runtime.DisposableEffect(stage) { onDispose { stage.detach() } }
    LaunchedEffect(away, scene?.optInt("waiting")) { if (!away && scene != null && past == null) act("reach") }
    val auto = !airs && link.speech.mode != SpeechMode.Manual && past == null
    // What a whole new view brings, or was there when the scroll came into sight, is no news.
    var looked by remember { mutableStateOf(-1 to -1) }
    val how = JSONObject().put("past", past?.date ?: "").put("today", link.today).put("attached", "").put("dark", palette.neon)
        .put("filter", filter)
    if (airs) Workshop.now.let { how.put("air", JSONObject().put("line", it.line).put("turn", Workshop.turn).put("stands", it.stands).put("mine", it.mine).put("mute", it.mute).put("reason", it.reason).put("state", it.state)) }
    var sentDays by remember(decisions, screen) { mutableStateOf<Map<String, JSONArray>?>(null) }
    val items = link.shownItems
    val aired = Workshop.heard
    val state = link.shownState
    val landing = link.landing
    var displayedRadio by remember { mutableStateOf(false) }
    var displayed by remember { mutableIntStateOf(-1) }
    LaunchedEffect(art, stage, days, if (airs) aired else items, state, landing, stage.near, auto, scene?.optInt("met"), how.toString()) {
        // What a read hands over it does not hand over again, so one begun is seen through though a newer one waits.
        if (art > 0 && screen > 0) kotlinx.coroutines.withContext(kotlinx.coroutines.NonCancellable) { order.withLock read@{
            val look = link.resets to stage.arrivals
            how.put("voiced", stage.near).put("auto", auto).put("away", nowAway).put("fresh", look == looked)
            // A read between clearing and refilling the days would shrink the list to the live tail.
            val snapshot = if (sentDays == days) null else JSONObject(days)
            how.put("now", System.currentTimeMillis()).put("state", state.raw)
            val text = decisions.callOrNull("living.read", screen, if (airs) aired else JSONArray(items.map { it.raw }), how, snapshot) ?: return@read
            sentDays = days
            looked = look
            val read = JSONObject(text)
            val changed = read.getJSONObject("rows")
            val lines = read.getJSONArray("ids").let { a -> List(a.length()) { a.getString(it) } }
            val had = ids
            for (id in changed.keys()) rows[id] = changed.getJSONObject(id)
            // A few new lines at the end come in one after another; a whole stretch of talk is simply there.
            val added = if (had.isEmpty() || sorting) emptyList() else lines.takeLastWhile { it != had.last() }
            // Upright the live stage hides every row. A queued entrance there would grow only
            // after the pull into Chat, pushing the newest message below the deck.
            if (landscape && moving && reader.atFoot && added.size in 1..6 && had.last() in lines) added.forEachIndexed { i, id -> coming[id] = i }
            // LazyColumn only tracks keys near the viewport. A whole day can appear before the reader.
            if (!reader.atFoot && displayed == landing && had != lines) {
                for (seat in list.layoutInfo.visibleItemsInfo) {
                    val index = lines.indexOf(seat.key as? String ?: continue) + 1
                    if (index < 1) continue
                    if (index != seat.index || seat.index != list.firstVisibleItemIndex) list.requestScrollToItem(index, -seat.offset)
                    break
                }
            }
            displayedRadio = airs
            displayed = landing
            ids = lines
            rows.keys.toList().forEach { if (it !in changed.keys().asSequence().toSet() && it !in lines.toHashSet()) rows.remove(it) }
            stage.take(read.optJSONObject("stage"))
            working = read.optString("working")
            // On its way down to her, the list gets there by itself.
            if (reader.atFoot && reader.placing == 0 || had.isEmpty()) list.requestScrollToItem(lines.size + 1)
        } }
    }
    // The page's two resting places, and what a hand on it does (Reader).
    LaunchedEffect(list) { list.interactionSource.interactions.collect { if (it is androidx.compose.foundation.interaction.DragInteraction.Start) reader.touch(list.canScrollForward) else if (it is androidx.compose.foundation.interaction.DragInteraction.Stop || it is androidx.compose.foundation.interaction.DragInteraction.Cancel) reader.release() } }
    // Turned to another programme, she is live there.
    LaunchedEffect(airs) {
        if (airs || !reader.atFoot && Workshop.now.on) { whole(); reader.live(); reader.snap(false) }
    }
    // Only the Chat button asks for a bookmark. Wait for chat rows to replace Radio's.
    suspend fun resumeChat(mark: ChatPlace?) {
        reader.leave()
        reader.following = false
        val index = if (mark == null) -1 else ids.indexOf(mark.id)
        if (mark != null && index >= 0) reader.place { list.scrollToItem(index + 1, -mark.offset) }
        else reader.snap(false)
    }
    LaunchedEffect(hold.list, airs, displayedRadio, displayed, landing) {
        val show = hold.list ?: return@LaunchedEffect
        if (airs || displayedRadio || displayed != landing || Workshop.airs) return@LaunchedEffect
        val mark = hold.bookmark
        if (mark != null && mark.id !in ids && mark.date.isNotEmpty() && mark.date != link.today) {
            link.restoreDay(mark)
        }
        show()
        hold.list = null
        resumeChat(mark)
    }
    fun live() { val runs = !reader.raised; hold.savePlace(); whole(); reader.live(); if (band) act("close"); scope.launch { reader.snap(moving, runs = runs) } }
    val haptics = androidx.compose.ui.platform.LocalHapticFeedback.current
    fun tick() = haptics.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.TextHandleMove)
    /** Her sheet has the whole page already: she is live under it without the page moving. */
    fun risen() { hold.savePlace(); if (past != null) link.backToToday() else { whole(); reader.live(); if (band) act("close"); scope.launch { reader.snap(false) } } }
    fun leave() {
        if (!reader.atFoot) return
        reader.leave()
        scope.launch { reader.snap(moving) }
    }
    LaunchedEffect(list, landscape, past == null) {
        snapshotFlow { listOf(reader.top, list.isScrollInProgress, reader.rest, list.canScrollForward, reader.hand, reader.held, reader.placing) }.collectLatest {
            // Between a finger's lift and its throw the page stands still for an instant. That is not yet its end.
            if (!list.isScrollInProgress) delay(48)
            // A rebound can take over a fling, but must yield to the next finger.
            if (reader.settle(reader.top, list.isScrollInProgress, list.canScrollForward, landscape, past != null, replaying, list.lastScrolledBackward)) scope.launch { reader.snap(moving, MutatePriority.Default) }
        }
    }
    // A replay brings each line it says into sight over the sheet, until the reader scrolls.
    LaunchedEffect(band, scene?.optString("line"), reader.rest) {
        if (!band || !reader.following) return@LaunchedEffect
        delay(80)
        // Once the list has come in from June live, if no finger has taken it meanwhile.
        snapshotFlow { reader.placing }.first { it == 0 }
        if (!reader.following) return@LaunchedEffect
        val at = ids.indexOf(scene?.optString("line")) + 1
        val seat = list.layoutInfo.visibleItemsInfo.find { it.index == at }
        val foot = if (landscape) list.layoutInfo.viewportEndOffset else reader.rest
        if (at > 0 && (seat == null || seat.offset < reader.bar || seat.offset + minOf(seat.size, foot - reader.bar) > foot)) reader.place { if (moving) list.animateScrollToItem(at, -reader.bar - 24) else list.scrollToItem(at, -reader.bar - 24) }
    }
    /** The present, by the button: what was missed is said there. */
    fun toNow() { hold.savePlace(); if (past != null) { link.backToToday(); return }; val runs = !reader.raised; act("now"); whole(); reader.live(); scope.launch { reader.snap(moving, runs = runs) } }
    LaunchedEffect(reader.asked) { if (reader.asked == "live") { reader.asked = ""; if (past != null) link.backToToday() else live() } }
    // The replay has caught up: with June up, on to June live. Folded away, the reader is somewhere of their own.
    LaunchedEffect(band, scene?.optString("on")) { if (band && scene?.optString("on") == "done" && reader.raised && past == null) toNow() }
    val waiting = if (stage.near) scene?.optInt("waiting") ?: 0 else 0
    // The line the tape stands at, and Play begins from: the one being said, the one the reader was brought to, or the topmost in sight, with half of it showing or half the page of it.
    val spot by remember(stage) { androidx.compose.runtime.derivedStateOf {
        val s = stage.scene
        val foot = if (reader.rest > 0) reader.rest else list.layoutInfo.viewportEndOffset
        if (reader.atFoot || s?.optBoolean("band") == true && (s.optString("on") == "playing" || reader.following)) s?.optString("line").orEmpty()
        else if (reader.cursor in ids) reader.cursor
        else list.layoutInfo.visibleItemsInfo.firstOrNull { rows[it.key]?.optBoolean("plays") == true && minOf(it.offset + it.size, foot) - maxOf(it.offset, reader.bar) >= minOf(it.size, foot - reader.bar) / 2 }?.key as? String ?: ids.lastOrNull().orEmpty()
    } }
    /** Replay WHAT over the list, on the sheet. */
    fun play(what: String) { if (airs) return act(what); act(what); val live = reader.atFoot; reader.begin(); if (live && !landscape) scope.launch { reader.snap(moving) } }
    fun wind(way: Int) { clicks.play(if (way < 0) "back" else "on"); scope.launch { tape.run(way, scene?.optString("date").orEmpty(), scene?.optInt("clock") ?: 0) } }
    val news = if (waiting > 0) "$waiting new" else "Now"
    // How the exchange that is said stands, by the line that opens it.
    val replays = if (stage.near) Replays(scene?.optString("opener").orEmpty(), scene?.optString("on") == "paused") { play("replay:$it") } else null
    // Back steps through where the tape has been (Conversation.kt); with no steps to take it closes the replay, then goes live.
    val steps = hold.steps && hold.visitOn(past?.date).isNotEmpty()
    androidx.activity.compose.BackHandler(seen && !steps && !reader.atFoot && past == null) { live() }
    androidx.activity.compose.BackHandler(seen && !steps && band) { if (reader.raised && !landscape) reader.raised = false else act("close") }
    // Back leaves a list of finds before it leaves June, and a day opens whole.
    if (sorting) androidx.activity.compose.BackHandler { whole() }
    LaunchedEffect(link.landing) { whole() }
    var landed by remember { mutableIntStateOf(-1) }
    val opened = remember { landing }
    var goingTo by remember { mutableStateOf("") }
    fun land(id: String, visits: Boolean = true) {
        val at = ids.indexOf(id)
        if (at < 0) return
        reader.land(id); lit = id
        if (visits) hold.visited(id, false, past?.date)
        // At the top, where the tape finds it.
        scope.launch { reader.place { list.scrollToItem(at + 1, -reader.bar) }; delay(2600); if (lit == id) lit = "" }
    }
    // From a list of finds or the day's messages: once the whole talk is back.
    LaunchedEffect(goingTo, ids, sorting) { if (goingTo.isNotEmpty() && !sorting && goingTo in ids && ids.size > 1) { val to = goingTo; goingTo = ""; land(to) } }
    // Land once on each day the link opens: on its end, or on the moment that was asked for.
    LaunchedEffect(landing, displayed, ids) {
        if (displayed != landing || landed == landing || ids.isEmpty()) return@LaunchedEffect
        val moment = past?.at.orEmpty()
        if (moment.isNotEmpty() && moment !in ids) return@LaunchedEffect
        landed = landing
        past?.bookmark?.let { return@LaunchedEffect resumeChat(it) }
        if (moment.isNotEmpty()) return@LaunchedEffect land(moment, visits = false)
        // Back from a page over this one, the reader is where they were: in the list, or with June.
        if (past != null || hold.reading && landing == opened) { reader.leave(); reader.snap(false) } else { reader.live(); reader.snap(false) }
    }

    /** What a key of the deck does, wherever the reader is. */
    fun press(what: String) {
        if (what == "swap") return Workshop.swap()
        if (airs) return when (what) {
            "list" -> { scope.launch { moments = decisions.callOrNull("living.moments", screen, spot)?.takeIf { it != "null" }?.let(::JSONObject) ?: JSONObject().put("day", "").put("list", JSONArray()) }; Unit }
            // The last key goes back to where the programme was, and folding her away only leaves the list for her.
            "now", "fold" -> if (reader.atFoot) { wind(1); Workshop.skip() } else toNow()
            "press" -> if (Workshop.now.mine) Workshop.press() else Workshop.start(context)
            "stop" -> Workshop.off()
            "tell" -> Workshop.more(seen = true)
            else -> { wind(if (what == "after") 1 else -1); act(what) }
        }
        when (what) {
            "now" -> { if (past == null && (!reader.atFoot || waiting > 0)) wind(1); if (reader.atFoot && past == null) act("more") else toNow() }
            "press" -> if (holding) { reader.following = true; act("pause") } else if (reader.atFoot && past == null) act("pause") else play("replay:$spot")
            "list" -> scope.launch { moments = decisions.callOrNull("living.moments", screen, spot)?.takeIf { it != "null" }?.let(::JSONObject) ?: JSONObject().put("day", "").put("list", JSONArray()) }
            "fold" -> if (reader.raised) reader.raised = false else if (holding) { reader.raised = true; reader.following = true } else play("hold:$spot")
            else -> {
                val way = if (what == "after") 1 else -1
                if (holding) { reader.following = true; wind(way); act(what) }
                else if (reader.atFoot) { wind(way); play(what) }
                else scope.launch {
                    val to = decisions.callOrNull("living.beside", screen, spot, if (what == "day") "day" else way).orEmpty()
                    if (to in ids) land(to) else if (way > 0) { if (past == null) wind(1); toNow() }
                }
            }
        }
    }
    /** One of the day's messages: there, or on the tape while it holds a line. */
    fun pick(to: JSONObject) {
        moments = null
        val id = to.getString("id")
        if (airs && !Workshop.now.mine) android.widget.Toast.makeText(context, "Press Play before choosing an earlier story", android.widget.Toast.LENGTH_SHORT).show()
        else if (airs) act("replay:$id")
        else if (!holding) { whole(); goingTo = id }
        else if (!to.optBoolean("on")) { reader.following = true; wind(if (ids.indexOf(id) < ids.indexOf(spot)) -1 else 1); act((if (scene?.optString("on") == "paused") "hold:" else "replay:") + id) }
    }
    // A clanker's report opens the task it came from (Jon, 2026-12-28).
    val open = androidx.compose.ui.platform.LocalUriHandler.current
    val task: (JSONObject) -> Unit = { report -> scope.launch {
        val tasks = JSONObject()
        for (board in listOf(link.agenda, link.agents)) board?.optJSONObject("tasks")?.let { t -> t.keys().forEach { k -> tasks.put(k, t.get(k)) } }
        val key = decisions.callOrNull("strip.taskOfReport", report, tasks)?.let { JSONArray("[$it]").optString(0) }.orEmpty()
        if (key.isNotEmpty()) open.openUri(key) else android.widget.Toast.makeText(context, "That report's task is not on the boards", android.widget.Toast.LENGTH_SHORT).show()
    } }
    val doTask by androidx.compose.runtime.rememberUpdatedState(task)
    LaunchedEffect(Unit) { Flags.open(context) }
    var quoted by remember { mutableStateOf<JSONObject?>(null) }
    LaunchedEffect(quoted) { quoted?.let { re -> decisions.callOrNull("living.whence", screen, re)?.takeIf { it.isNotEmpty() }?.let { whole(); goingTo = it }; quoted = null } }
    val held = remember(act) { Picked({ play("replay:$it") }, { doTask(it) }) { quoted = it } }
    // What the bars around the page know of it, and ask of it.
    androidx.compose.runtime.SideEffect {
        hold.reading = !reader.atFoot
        hold.savePlace = {
            if (!airs && !reader.atFoot && reader.placing == 0 && displayed == link.landing) {
                val seat = list.layoutInfo.visibleItemsInfo.firstOrNull { it.key in rows && it.offset + it.size > reader.bar }
                if (seat != null) hold.bookmark = ChatPlace(seat.key.toString(), seat.offset, past?.date ?: rows[seat.key]?.optString("date").orEmpty())
            }
        }
        hold.leave = ::leave; hold.live = { if (past == null) live() }
        hold.filter = filter
        hold.sift = { kind -> val next = if (filter == kind) "" else kind; whole(); filter = next; reader.leave(); scope.launch { delay(60); reader.snap(false) } }
        hold.at = if (past != null || reader.atFoot) "" else rows[spot]?.optString("date").orEmpty()
        hold.toDay = { date -> val id = if (past != null) null else ids.firstOrNull { rows[it]?.optString("date") == date }; if (id != null) { whole(); goingTo = id }; id != null }
        hold.land = { id -> (past == null && id in ids).also { if (it) { whole(); land(id) } } }
    }
    held.rest = { if (landscape) null else reader.rest }
    LaunchedEffect(reader.atFoot) { if (reader.atFoot) held.choose("") }
    LaunchedEffect(list.isScrollInProgress) { if (list.isScrollInProgress) held.choose("") }
    // The bars under the page grew, for what is being answered: the message marked stays over them, as does the last line.
    var foot by remember { mutableIntStateOf(0) }
    LaunchedEffect(reader.rest) {
        val grew = reader.rest < foot
        if (grew && !landscape && !reader.atFoot && !(band && reader.raised) && !reader.held && reader.placing == 0) {
            val line = list.layoutInfo.visibleItemsInfo.filter { Flags.has(it.key.toString()) }.map { it.offset + it.size }.filter { it <= foot + reader.give }.maxOrNull() ?: 0
            val last = if (reader.top != Int.MAX_VALUE && reader.top <= foot + reader.give) reader.top else 0
            val over = maxOf(line, last) - reader.rest
            if (over > 0) reader.place { list.scrollBy(over.toFloat()) }
        }
        foot = reader.rest
    }
    // The visits, for back and forward: each time a key, a time or the counter takes the tape somewhere. Live is none.
    val visits = scene?.optInt("visits") ?: 0
    LaunchedEffect(stage, visits) { if (visits > 0) hold.visited(scene?.optString("visit").orEmpty(), true, past?.date) }
    LaunchedEffect(reader.atFoot, past == null) { if (reader.atFoot && past == null) hold.visited("", false, null) }
    LaunchedEffect(hold.visit, rows[hold.visit]) {
        val row = rows[hold.visit]
        hold.visitLine = if (row == null) "" to "" else {
            val day = row.optString("date")
            row.optString("time") to (if (day.isEmpty() || day == link.today) "" else Nav.dayName(day) + " · ") + row.optString("text").ifEmpty { "a file" }.replace(Regex("\\s+"), " ").take(80)
        }
    }
    // A step's visit: on the tape there, playing only if it plays now, or in the list.
    LaunchedEffect(hold.wanted, ids, sorting, landed, displayed) {
        val (id, tape) = hold.wanted ?: return@LaunchedEffect
        if (displayed != landing || landed != landing || ids.isEmpty()) return@LaunchedEffect
        when {
            id == hold.visitOn(past?.date) -> Unit
            id.isEmpty() -> { hold.visited("", false, past?.date); if (past != null) act("close") else if (!reader.atFoot) live() }
            sorting -> { whole(); return@LaunchedEffect }
            id !in ids -> return@LaunchedEffect
            !tape -> { act("close"); land(id) }
            else -> {
                val folded = band && !reader.raised
                wind(if (ids.indexOf(id) < ids.indexOf(spot)) -1 else 1)
                if (!(holding && scene?.optString("on") == "playing")) play("hold:$id") else if (scene?.optString("line") != id) play("replay:$id")
                if (folded) reader.raised = false
                hold.visited(id, true, past?.date)
            }
        }
        hold.wanted = null
    }

    val openMedia = LocalOpenMedia.current
    CompositionLocalProvider(
        LocalPictures provides Pictures(attachments) { set, at ->
            val item = set.getOrNull(at)
            if (openMedia != null && item != null && item.note == null && item.kind in setOf("picture", "pdf", "video", "audio", "file")) openMedia(set, at) else viewing = set to at
        },
        LocalArtifactPreview provides { viewing = listOf(it) to 0 },
        LocalPalette provides palette,
        LocalClicks provides clicks,
    ) {
        val minute by produceState(System.currentTimeMillis()) { while (true) { delay(20_000); value = System.currentTimeMillis() } }
        val fresh = scene != null && (scene.optBoolean("play") || minute < scene.optLong("until"))
        val shows = scene?.optJSONArray("files") ?: JSONArray()
        val at = rows[spot]
        val deck: @Composable (Modifier) -> Unit = { mod ->
            Deck(
                if (reader.atFoot && past == null) "live" else if (tape.way != 0) (if (tape.way < 0) "back" else "on") else if (band && scene?.optString("on") == "playing") "play" else "pause",
                (if (holding) tape.clock(scene?.optString("date").orEmpty(), scene?.optInt("clock") ?: 0) else null) ?: at?.optString("at").orEmpty().ifEmpty { scene?.optString("time").orEmpty() },
                airs = airs, mine = Workshop.now.mine, again = airs && Workshop.now.again, held = airs && Workshop.now.paused, tells = Workshop.tells, asked = Workshop.now.asked, turns = Workshop.able && past == null,
                before = (if (airs) Workshop.now.any else if (reader.atFoot) scene != null else if (holding) scene?.optBoolean("first") != true else spot != ids.firstOrNull()),
                waiting = waiting, open = reader.raised, folds = !landscape, blinks = moving && seen, share = { if (holding || airs) stage.share else 0f }, p = palette, modifier = mod,
                talking = if (airs) (if (Workshop.now.mine) (if (Workshop.now.paused) "paused" else "playing") else "") else if (reader.atFoot && !band && scene?.optBoolean("aloud") == true) scene.optString("on") else "", list = { moments?.let { Moments(it, palette, if (past == null) channels { moments = null } else emptyList(), { moments = null }) { m -> pick(m) } } }, act = { press(it) },
            )
        }
        val sky = link.state.raw.optJSONObject("sky")
        // The moment the room shows: when the line of a replay was said (Jon, 2026-12-28), noon of a day opened alone, or now.
        val moment = if (band) scene?.optLong("said") ?: minute
            else past?.let { runCatching { java.time.LocalDate.parse(it.date).atTime(12, 0).atZone(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli() }.getOrNull() } ?: (minute / 60_000 * 60_000)
        val foot = LocalFoot.current
        val standing: suspend (Float, Float) -> JSONObject? = { w, h ->
            if (art > 0 && screen > 0) decisions.callOrNull("living.stand", screen, w.toDouble(), h.toDouble(), moment.toDouble(), sky, palette.neon, foot.value.toDouble(), minute.toDouble(), acting.where.ifEmpty { "study" })?.let(::JSONObject) else null
        }
        val app = androidx.compose.ui.platform.LocalContext.current.applicationContext
        LaunchedEffect(Unit) {
            if (Pow.known) return@LaunchedEffect
            val picture = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { runCatching { app.assets.open("pow.webp").use { android.graphics.BitmapFactory.decodeStream(it) } }.getOrNull() }
            if (picture != null) decisions.callOrNull("living.pow")?.let { Pow.learn(JSONObject(it), picture.asImageBitmap()) }
        }
        LaunchedEffect(Unit) { if (!Habits.known) decisions.callOrNull("living.habits")?.let { Habits.learn(JSONObject(it)) } }
        LaunchedEffect(Unit) { if (!Rig.known) decisions.callOrNull("living.rig")?.let { Rig.learn(JSONObject(it)) } }
        // The clankers truly at work, on errands behind her; a replay has the room to itself.
        LaunchedEffect(Unit) { link.wantBoards() }
        val floorCrew by produceState("[]", link.agents, link.agentsCurrent, link.past, band, screen) {
            value = if (link.past != null || band || screen <= 0) "[]" else link.agents?.let { decisions.callOrNull("living.onFloor", it, link.agentsCurrent) } ?: "[]"
        }
        val errands = remember { mutableListOf<String>() }
        val turns = remember { intArrayOf(0) }
        val sent: suspend (String) -> JSONObject? = { crew ->
            decisions.callOrNull("living.floor", JSONArray(crew), JSONArray(errands), JSONArray(List(3) { Math.random() }), turns[0])?.takeIf { it != "null" }?.let(::JSONObject)?.also {
                errands.add(it.getString("name")); if (errands.size > 6) errands.removeAt(0)
                turns[0] = (turns[0] + it.getJSONArray("actors").length()) % 60
            }
        }
        val struck: suspend (JSONObject, Int, Float, JSONObject, Float, Float, Offset) -> JSONObject? = { e, which, t, view, w, h, at ->
            decisions.callOrNull("living.struck", e, which, t.toDouble(), view, w.toDouble(), h.toDouble(), at.x.toDouble(), at.y.toDouble(), Math.random())?.takeIf { it != "null" }?.let(::JSONObject)
        }
        val june: @Composable (JSONObject?, Modifier) -> Unit = { stand, mod ->
            // On the stage a stroke selects one adjacent lens. Within Chat the list handles its own scrolling.
            val swipe = Modifier.lensDrag(!afloat && reader.atFoot && past == null && Workshop.able, airs, moving) { up ->
                tick()
                if (up) Workshop.watch() else if (airs) Workshop.chat() else leave()
            }
            if (departing != null && stand != null && scene != null) LaunchedEffect(departing) {
                travel.animateTo(1f, tween(320, easing = androidx.compose.animation.core.LinearOutSlowInEasing))
                departing = null
            }
            Box(mod.then(swipe)) {
                if (airs && Workshop.silent) NoSignal(Modifier.fillMaxSize())
                else if (scene != null && stand != null) Paused(if (airs) Workshop.still else scene.held(), moving, seen || afloat, listOf(stand.getJSONArray("size"), scene.optString("line"), palette.neon, tape.way, afloat), { acting.drawing?.let { it.url in pictures } != false }, kept.takeIf { !airs }, if (airs) 0f else stand.getJSONObject("place").getJSONObject("slot").getDouble("y").toFloat()) { Stage({ what, with -> decisions.callOrNull("living.$what", *with)?.takeIf { it != "null" }?.let(::JSONObject) }, floorCrew, sent, struck, stage, pictures, working, stand, acting, avatar, art, palette, moving, fresh, { what -> stand.getJSONArray("size").let { decisions.callOrNull("living.direct", what, it.getDouble(0), it.getDouble(1), it.getDouble(2)) }?.takeIf { it != "null" }?.let(::JSONObject) }, { what -> decisions.callOrNull("living.way", what)?.takeIf { it != "null" }?.let(::JSONObject) }, { what -> decisions.callOrNull("living.fiddle", what)?.takeIf { it != "null" }?.let(::JSONObject) }, { hour, alone -> decisions.callOrNull("living.lull", Math.random(), hour, alone)?.toDoubleOrNull() ?: 90.0 }, past == null && !band, { hour, alone -> decisions.callOrNull("living.whereabouts", System.currentTimeMillis().toDouble(), hour, alone)?.trim('"') ?: "study" }, { one, pw, ph, width, height -> decisions.callOrNull("living.slide", one, pw, ph, width, height, DeckHeight.value.toDouble(), stand.getJSONObject("place").getDouble("size"))?.takeIf { it != "null" }?.let(::JSONObject) }, shows, { if (airs) Workshop.chat() else if (reader.atFoot) leave() else reader.raised = false }, Modifier.fillMaxSize().then(tape.over(moving)), afloat = afloat) }
                if (airs) Static(Workshop.silent, Workshop.now.bumper != null, Workshop.now.phase == "saying" || Workshop.now.phase == "paused", moving, Modifier.fillMaxSize())
                // Its picture in a window over the other apps (Afloat.kt), where the desktop has the same key.
                if (stand != null) LocalAfloat.current?.let { if (airs && Workshop.now.mine && !it.on) FloatKey(Modifier.align(Alignment.TopEnd).padding(top = headOf(stand).dp + 2.dp, end = 4.dp), it.enter) }
                if (tape.way != 0) Transport(if (tape.way < 0) "back" else "on", Color.White, 88.dp, Modifier.align(Alignment.Center))
            }
        }
        val line: @Composable (String, Float) -> Unit = { id, width ->
            rows[id]?.let { row ->
                Entering(coming[id], row.optString("who"), moving, done = { coming.remove(id) }, grown = { if (reader.atFoot) list.requestScrollToItem(ids.size + 1) }) {
                    Box {
                        Line(row, link, decisions, avatar, palette, lit == id, !reader.atFoot && spot == id, width, replays, held)
                        // In a list of finds, a line goes to where it was said, but a report to its task.
                        if (sorting && row.optString("who") != "clanker") Box(Modifier.matchParentSize().semantics { contentDescription = row.optString("text") }.clickable(onClickLabel = "Go to where this was said") { goingTo = id; whole() })
                    }
                }
            }
        }
        val now: @Composable (Modifier) -> Unit = { mod -> if (!reader.atFoot && !reader.raised && past == null) Key(news, strong = true, palette, mod, waiting > 0) { toNow() } }
        // Slide the whole lens. Studio extends into the side margins in portrait and
        // includes the chat beside June in landscape. Radio keeps its own margins.
        val previous = departing
        val lens = if (afloat || !moving || !reader.atFoot || past != null) modifier else modifier.drawWithContent {
            val margin = bleed.roundToPx()
            val bounds = IntSize(size.width.toInt() + 2 * margin, size.height.toInt())
            frame.clip = true
            // Record the composite so a reversal starts from exactly what was visible.
            frame.record(size = bounds) {
                var incoming = 0
                if (previous != null) {
                    // Join the two pictures without stretching either one.
                    val height = if (airs) previous.height else bounds.height
                    val y = ((if (airs) -height else height) * travel.value).toInt()
                    drawImage(previous, dstOffset = IntOffset(0, y))
                    incoming = if (airs) y + height else y - height
                }
                withTransform({ translate(margin.toFloat(), incoming.toFloat()) }) { this@drawWithContent.drawContent() }
            }
            withTransform({ translate(-margin.toFloat(), 0f) }) { drawLayer(frame) }
        }
        val floats = LocalAfloat.current
        if (afloat) Picture(listOf(art, screen, minute / 60_000, moment, palette.neon, acting.where), standing, june, lens.onGloballyPositioned { seen = true })
        else if (airs) Box(lens.onGloballyPositioned {
            val page = it.boundsInWindow()
            seen = page.width > it.size.width / 2f
            floats?.from = page
        }) {
            // Keep the radio rows for the corner picker, without putting them in the scrollable chat.
            Picture(listOf(art, screen, minute / 60_000, moment, palette.neon, acting.where), standing, june, Modifier)
            deck(Modifier.align(Alignment.BottomCenter))
        }
        else if (landscape) BesideHer(list, ids, reader, standing, june, deck, line, now, listOf(art, screen, minute / 60_000, moment, palette.neon, past?.date, acting.where), lens.onGloballyPositioned { val page = it.boundsInWindow(); seen = page.width > it.size.width / 2f; held.shows(page) })
        else Page(list, ids, reader, band, bleed, palette, moving, past == null, standing, june, deck, line, now, sorting && ids.isEmpty(), { if (!holding) { play("hold:$spot"); reader.raised = false } }, { tick(); leave() }, { tick() }, { risen() }, listOf(art, screen, minute / 60_000, moment, palette.neon, past?.date, acting.where), lens.onGloballyPositioned { val page = it.boundsInWindow(); seen = page.width > it.size.width / 2f; held.shows(page); floats?.from = page })
    }
    viewing?.let { (set, at) -> Preview(set, at, attachments) { viewing = null } }
}

/** What the reader or the stage does while Radio June is on it, SCENE being the stage as it is. It goes on by itself: that a line ended is no news to it. */
private fun radio(what: String, scene: JSONObject?) {
    val id = what.substringAfter(':')
    when {
        what == "pause" -> Workshop.press()
        what == "skip" -> Workshop.pass()
        what == "before" -> Workshop.back()
        what == "after" -> Workshop.skip()
        what == "day" -> Workshop.first()
        what.startsWith("replay:") || what.startsWith("hold:") -> if (scene?.optString("line") == id && scene.optString("on") != "done") Workshop.press() else Workshop.replay(id)
    }
}

/** What the bars around the living comic know of it, and ask of it (Conversation.kt). */
internal class LivingHold {
    /** The reader is among what was said, rather than with Just June. */
    var reading by mutableStateOf(false)
    var live: () -> Unit = {}
    var leave: () -> Unit = {}
    /** Pending Chat lens tap. Radio must give the list back before the reader can return. */
    var list by mutableStateOf<(() -> Unit)?>(null)
    var bookmark: ChatPlace? = null
    var savePlace: () -> Unit = {}
    /** Which lines alone show, "files", "crew" or "" for all, and the key that changes it. */
    var filter by mutableStateOf("")
    var sift: (String) -> Unit = {}
    /** The day the reader has scrolled to, "" with June live or on a past day; and to the beginning of one, false when the list does not hold it. */
    var at by mutableStateOf("")
    var toDay: (String) -> Boolean = { false }
    /**
     * Where the tape was last taken by hand, by line, "" for none: a step of back and forward (Nav.kt), as the desktop's
     * StageScroll.qml visit. Whether it was played or held there rather than gone to in the list, and its time and words.
     */
    var visit by mutableStateOf("")
        private set
    var visitHeld by mutableStateOf(false)
        private set
    // The past day it was on, "" for the talk itself: on another day it is no visit.
    private var visitDay by mutableStateOf("")
    fun visited(id: String, held: Boolean, day: String?) { visitHeld = held; visitDay = day.orEmpty(); visit = id }
    fun visitOn(day: String?) = if (visitDay == day.orEmpty()) visit else ""
    var visitLine by mutableStateOf("" to "")
    /** A step's visit to put back, and whether held, once the page that has it shows. */
    var wanted by mutableStateOf<Pair<String, Boolean>?>(null)
    /** The back gesture steps through the visits, where the screen has places to step to. */
    var steps by mutableStateOf(false)
    /** Go to a line by id; false when the list does not hold it. */
    var land: (String) -> Boolean = { false }
}

/**
 * Where the reader is on the living comic's page. It rests in two places: on June live, whose item fills the page, and in the
 * list, whose last line rests on the sheet (`rest` px down). Only a fresh pull from either resting place crosses over. On its
 * side the page shows both, and the list's end is live with nothing to pull against (Jon, 2026-12-30).
 */
private class Reader(private val list: androidx.compose.foundation.lazy.LazyListState, reading: Boolean) {
    var atFoot by mutableStateOf(!reading)
        private set
    var raised by mutableStateOf(false)
    /** How high her sheet stands, dp, as a hand last left it; 0 before one has (Jon, 2026-12-29). */
    var size by mutableStateOf(0f)
    /** Her sheet was drawn to the top of the page, and goes on to be June live. */
    var rising by mutableStateOf(false)
    /** The list follows the line being said, until the reader scrolls it. */
    var following by mutableStateOf(false)
    var cursor by mutableStateOf("")
    var asked by mutableStateOf("")
    var rest by mutableIntStateOf(0)
    var bar by mutableIntStateOf(0)
    var give = 60
    /** A hand has the page, or its throw has not run out. */
    var hand by mutableStateOf(false)
        private set
    /** The finger is still down. */
    var held by mutableStateOf(false)
        private set
    private var far = false
    var placing by mutableIntStateOf(0)
        private set

    /** How far down the page June's place begins; out of sight, further than any. */
    val top: Int get() = list.layoutInfo.visibleItemsInfo.lastOrNull()?.takeIf { it.key == "stage" }?.offset ?: Int.MAX_VALUE

    fun release() { held = false }
    /** MORE of the list lies below where the finger came down. */
    fun touch(more: Boolean) { hand = true; held = true; far = more; following = false }
    fun live() { atFoot = true; raised = false; cursor = "" }
    fun leave() { atFoot = false; raised = false; cursor = "" }
    fun land(id: String) { atFoot = false; cursor = id }
    fun begin() { atFoot = false; raised = true; following = true }

    /** Upright a throw can reach the newest line, never switch to live. */
    fun settle(top: Int, scrolling: Boolean, more: Boolean, landscape: Boolean, past: Boolean, band: Boolean, older: Boolean): Boolean {
        if (placing > 0) return false
        if (hand && scrolling && !atFoot) cursor = ""
        if (landscape && hand && scrolling && more && atFoot) atFoot = false
        // A replay is not left by a throw from further up: that stops on the newest line.
        else if (landscape && hand && !more && !atFoot && !past && !(band && far)) { hand = false; asked = "live"; return false }
        // A fling can keep running against the edge for seconds. Spring back as soon as it hits. One toward OLDER lines, from a
        // page caught before it had landed, is on its way out of there by itself.
        if (held || scrolling && (older || !(hand && !landscape && !atFoot && top < rest))) return false
        hand = false
        return !landscape && (atFoot && top != 0 || !atFoot && top < rest)
    }
    /** Down the list, faster and faster, until June's place is in sight. What is too far to pass in that time is skipped at full speed. */
    private suspend fun run(priority: MutatePriority) {
        val page = list.layoutInfo.viewportSize.height
        list.scroll(priority) {
            var was = withFrameNanos { it }
            var t = 0f
            while (top == Int.MAX_VALUE && t < RUN) {
                val now = withFrameNanos { it }
                val dt = minOf((now - was) / 1e6f, 25f)
                was = now
                t += dt
                if (scrollBy(page * RUNS * dt * minOf(1f, t / RUN)) == 0f) break
            }
        }
        if (top == Int.MAX_VALUE) { list.scrollToItem(list.layoutInfo.totalItemsCount - 1); list.scroll(priority) { scrollBy(top - page * 0.9f) } }
    }
    suspend fun place(change: suspend () -> Unit) { placing++; try { change() } finally { placing-- } }
    /**
     * Over to where the reader is now. What is left of the gesture that did it goes no further, but the list on its way in
     * gives way to the next finger: its spring runs on for half a second after it looks landed, and a stroke refused at its
     * beginning is lost whole. From lines far above June live it RUNS down to her, so that she comes up from where she is
     * (Jon, 2026-12-30). With her picture up already there is nothing to come.
     */
    suspend fun snap(moving: Boolean, priority: MutatePriority = MutatePriority.PreventUserInput, runs: Boolean = false) = place {
        hand = false
        val end = list.layoutInfo.totalItemsCount - 1
        if (end < 0) return@place
        val to = if (atFoot) 0 else rest
        if (moving && runs && atFoot && top == Int.MAX_VALUE) run(priority)
        if (top == Int.MAX_VALUE) { list.scrollToItem(end); if (to > 0) { withFrameNanos { }; list.scrollBy(-to.toFloat()) }; return@place }
        if (!atFoot && priority == MutatePriority.PreventUserInput) list.scroll(priority) { }
        val by = (top - to).toFloat()
        list.scroll(if (atFoot) priority else MutatePriority.Default) {
            if (!moving) scrollBy(by)
            else {
                var gone = 0f
                val motion = if (atFoot) tween<Float>(320, easing = androidx.compose.animation.core.LinearOutSlowInEasing) else FLIES
                androidx.compose.animation.core.animate(0f, by, animationSpec = motion) { v, _ ->
                    // Chat's date tabs can change the resting edge during the slide from Studio.
                    val shift = if (atFoot) 0 else to - rest
                    gone += scrollBy(v + shift - gone)
                }
            }
        }
    }
}

/** How long the list gathers speed on its way to June live, ms, and the speed she then comes up with, in pages a ms. */
private const val RUN = 110f
private const val RUNS = 0.014f

/** Whether her sheet, UP dp high, is at the top of a page TALL dp high, where letting go of it goes live. */
internal fun tops(up: Float, tall: Float) = up > tall - 16f

/** Pulled this many times `give`, the page goes over (StageScroll.qml resistance). */
internal const val PULLS = 5f

/** One finger stroke. Positive deltas pull live June down, negative ones pull the newest chat up. */
internal class StagePull(private val give: Float) {
    private var live = false
    private var ready = false
    private var pulled = 0f
    private var crossed = false
    /** How far past the newest line it was taken hold of, as when the page was still on its way in: it can be put back there. */
    private var least = -give

    fun start(atFoot: Boolean, gap: Int, previousHeld: Boolean = false) {
        live = atFoot
        // Compose can deliver the tail of a drag after the next down. It cannot earn a lens change.
        ready = live || gap <= 1 && !previousHeld
        pulled = 0f
        crossed = false
        least = if (live) -give else minOf(-give, gap.toFloat())
    }

    /** Distance left for the list to move, or null to switch once. Gap is the distance to the newest line. */
    fun move(by: Float, gap: Int, direct: Boolean): Float? {
        if (crossed) return 0f
        if (!live && gap > 1) ready = false
        // A throw or a stroke from higher up gets only a small bounce, even on a single large frame.
        if (!ready || !direct) return if (live) 0f else by.coerceAtLeast(-maxOf(0f, gap - least))
        val sign = if (live) 1f else -1f
        val before = pulled
        pulled = (before + sign * by).coerceAtLeast(0f)
        if (pulled >= give * PULLS) { crossed = true; return null }
        val back = if (live) 0f else (by - before).coerceAtLeast(0f)
        if (back > 0f) ready = false
        return sign * (stretch(pulled, give) - stretch(before, give)) + back
    }

    val stopFling: Boolean get() = live || crossed || pulled > 0f
}

@Composable
private fun Modifier.stageScroll(reader: Reader, present: Boolean, leave: () -> Unit): Modifier {
    if (!present) return this
    val give = with(LocalDensity.current) { 24.dp.toPx() }
    val pull = remember(reader, give) { StagePull(give) }
    val leaveNow by androidx.compose.runtime.rememberUpdatedState(leave)
    fun gap() = reader.top - reader.rest
    val holds = remember(pull) {
        object : androidx.compose.ui.input.nestedscroll.NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: androidx.compose.ui.input.nestedscroll.NestedScrollSource): Offset {
                if (reader.placing > 0) return Offset.Zero
                val direct = source == androidx.compose.ui.input.nestedscroll.NestedScrollSource.UserInput
                val moves = pull.move(available.y, gap(), direct) ?: run {
                    if (reader.atFoot) leaveNow() else reader.asked = "live"
                    return Offset(0f, available.y)
                }
                return Offset(0f, available.y - moves)
            }
            override suspend fun onPreFling(available: androidx.compose.ui.unit.Velocity): androidx.compose.ui.unit.Velocity =
                if (pull.stopFling) available else androidx.compose.ui.unit.Velocity.Zero
        }
    }
    return pointerInput(pull) {
        awaitEachGesture {
            awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            pull.start(reader.atFoot, gap(), reader.held)
        }
    }.nestedScroll(holds)
}

/** Keep the deck still. Stretch the picture away from the edge the finger left. */
@Composable
private fun Modifier.lensDrag(enabled: Boolean, airs: Boolean, moving: Boolean, cross: (Boolean) -> Unit): Modifier {
    val scope = rememberCoroutineScope()
    val crossNow by androidx.compose.runtime.rememberUpdatedState(cross)
    var distance by remember(airs) { mutableStateOf(0f) }
    var returnTrip by remember(airs) { mutableStateOf<kotlinx.coroutines.Job?>(null) }
    LaunchedEffect(enabled) {
        if (!enabled && distance != 0f && returnTrip?.isActive != true) {
            if (moving) returnTrip = scope.launch {
                androidx.compose.animation.core.animate(distance, 0f, animationSpec = FLIES) { v, _ -> distance = v }
            } else distance = 0f
        }
    }
    val gesture = if (!enabled) this else pointerInput(airs, moving) {
        val threshold = minOf(120.dp.toPx(), size.height * 0.4f)
        var dy = 0f
        fun release() {
            if (distance != 0f) returnTrip = scope.launch {
                androidx.compose.animation.core.animate(distance, 0f, animationSpec = FLIES) { v, _ -> distance = v }
            }
        }
        detectVerticalDragGestures(
            onDragStart = { returnTrip?.cancel(); dy = 0f },
            onDragCancel = { release() },
            onDragEnd = {
                release()
                if (dy >= threshold || !airs && dy <= -threshold) crossNow(dy < 0f)
            },
        ) { _, by ->
            // A regrab inherits the picture's position, never credit toward a switch.
            dy += by
            if (moving) distance += by
        }
    }
    return gesture.drawWithContent {
        if (distance == 0f || size.height == 0f) drawContent()
        else {
            val extra = stretch(abs(distance), minOf(24.dp.toPx(), size.height * 0.08f))
            val edge = if (distance > 0) 0f else size.height
            withTransform({ clipRect(); scale(1f, 1f + extra / size.height, Offset(0f, edge)) }) { this@drawWithContent.drawContent() }
        }
    }
}

/** How far June's place comes for a pull of PULLED px: six tenths of it at first, then ever less (StageScroll.qml stretch). */
internal fun stretch(pulled: Float, give: Float): Float { val far = give * 6.5f; return far * (1 - 1 / (pulled * 0.6f / far + 1)) }
/** She flies out of the way, a little too far, and the list settles. */
private val FLIES = androidx.compose.animation.core.spring<Float>(dampingRatio = 0.78f, stiffness = 260f, visibilityThreshold = 0.5f)

/** The page upright: June live over all of it, or the list with the sheet over its foot. */
@Composable
private fun Page(
    list: androidx.compose.foundation.lazy.LazyListState, ids: List<String>, reader: Reader, band: Boolean, bleed: androidx.compose.ui.unit.Dp, palette: Style.Palette, moving: Boolean, present: Boolean,
    standing: suspend (Float, Float) -> JSONObject?, june: @Composable (JSONObject?, Modifier) -> Unit, deck: @Composable (Modifier) -> Unit, line: @Composable (String, Float) -> Unit,
    now: @Composable (Modifier) -> Unit, none: Boolean, hold: () -> Unit, snap: () -> Unit, tick: () -> Unit, reach: () -> Unit, keys: List<Any?>, modifier: Modifier,
) {
    val density = LocalDensity.current
    BoxWithConstraints(modifier.layout { measurable, constraints ->
        val margin = bleed.roundToPx()
        val placeable = measurable.measure(constraints.copy(minWidth = constraints.maxWidth + 2 * margin, maxWidth = constraints.maxWidth + 2 * margin))
        layout(constraints.maxWidth, placeable.height) { placeable.place(-margin, 0) }
    }.clipToBounds()) {
        val width = maxWidth.value
        val tall = maxHeight.value
        val top = 8f
        // June live is drawn here whatever a replay or a filter still says: nothing else has this place.
        val here = reader.atFoot && present
        // Most of the page, leaving the line being said in sight over it.
        val full = minOf(tall * 0.76f, tall - top - 84f).coerceAtLeast(DeckHeight.value + 110f)
        // Her sheet stays where a hand leaves it; near the top it goes over to June live.
        val least = DeckHeight.value + 110f
        val most = (tall - top - 48f).coerceAtLeast(least)
        val size = if (reader.size == 0f) full else reader.size.coerceIn(least, most)
        val goal = if (reader.atFoot && present) 0f else if (reader.rising) tall else if (reader.raised && band) size else DeckHeight.value
        with(density) { reader.rest = ((tall - (if (reader.atFoot && present) DeckHeight.value else if (reader.rising) size else goal)).dp).roundToPx(); reader.bar = top.dp.roundToPx(); reader.give = 24.dp.roundToPx() }
        var pulled by remember { mutableStateOf(0f) }
        val up by androidx.compose.animation.core.animateFloatAsState((goal - pulled).coerceIn(if (goal == 0f) 0f else DeckHeight.value, tall), if (moving && pulled == 0f) tween(240) else androidx.compose.animation.core.snap(), label = "sheet")
        val live by produceState<JSONObject?>(null, width, tall, keys) { standing(width, tall)?.let { value = it } }
        // What she is laid out for: her words keep over the keys at any height, under a hand as well.
        val stands = if (reader.raised && pulled != 0f) (size - pulled).coerceIn(least, most) else size
        val laid by androidx.compose.runtime.rememberUpdatedState(stands)
        val raised by produceState<JSONObject?>(null, width, keys) { snapshotFlow { laid }.collect { h -> standing(width, h)?.let { value = it } } }
        val reached by androidx.compose.runtime.rememberUpdatedState(reach)
        val today by androidx.compose.runtime.rememberUpdatedState(present)
        LaunchedEffect(reader.rising) {
            if (!reader.rising) return@LaunchedEffect
            // However this ends, the sheet can be taken hold of again.
            try {
                if (moving) delay(250)
                reached()
                // Another day's page gives way to today's first.
                kotlinx.coroutines.withTimeoutOrNull(3000) { snapshotFlow { today && reader.atFoot }.first { it } }
            } finally { reader.rising = false }
        }
        LazyColumn(Modifier.fillMaxSize().stageScroll(reader, present, snap), state = list) {
            item(key = "bar") { Box(Modifier.height(top.dp)) }
            items(ids, key = { it }) { id -> Box(Modifier.padding(horizontal = bleed)) { line(id, width - 2 * bleed.value) } }
            // June's place, live: the whole page.
            if (present) item(key = "stage") { if (here || !band && !none) june(live, Modifier.fillMaxWidth().fillParentMaxHeight()) else Box(Modifier.fillMaxWidth().fillParentMaxHeight()) }
            else item(key = "stage") { Box(Modifier.fillMaxWidth().height(DeckHeight)) }
        }
        if (none && !here) Text("Nothing here.", Modifier.align(Alignment.Center), color = palette.muted, style = palette.type.body)
        // A hand on the sheet, or on the keys at its foot, moves it. The keys keep their taps until it has moved.
        var begun by remember { mutableStateOf(false) }
        val pull = Modifier.draggable(
            rememberDraggableState { d ->
                if (!reader.rising) {
                    val was = tops(goal - pulled, tall)
                    pulled = (pulled + d / density.density).coerceAtLeast(goal - tall)
                    if (!begun && pulled < 0f) { begun = true; hold() }
                    if (tops(goal - pulled, tall) != was) tick()
                }
            }, androidx.compose.foundation.gestures.Orientation.Vertical,
            onDragStarted = { begun = false },
            onDragStopped = { v ->
                val at = goal - pulled
                if (reader.rising) Unit
                // Let go at the very top, and only there, it goes on to June live (Jon, 2026-12-29).
                else if (tops(at, tall)) reader.rising = true
                // Only a hard throw, or all but the keys gone, folds it.
                else if (reader.raised) { if (at < DeckHeight.value + 60 || v > 1400 * density.density) reader.raised = false else reader.size = at.coerceIn(least, most) }
                // Thrown back down, it stays folded, however far up it was.
                else if (pulled < -40 && v < 900 || v < -900) { if (at >= least) reader.size = at.coerceIn(least, most); reader.raised = true; reader.following = true }
                pulled = 0f
            },
        )
        if (up > 0f && !here) {
            // Folded, the keys stand on the page itself, with nothing drawn round them. The corners are the raised picture's.
            val corner = (14f * ((up - DeckHeight.value) / 60f).coerceIn(0f, 1f)).dp
            val round = RoundedCornerShape(topStart = corner, topEnd = corner)
            // Gone from under a hand, it keeps nothing of the pull.
            androidx.compose.runtime.DisposableEffect(Unit) { onDispose { pulled = 0f } }
            Box(
                Modifier.align(Alignment.TopStart).offset(0.dp, (tall - up).dp).fillMaxWidth().height(maxOf(stands, up).dp).clip(round).background(palette.page)
                    // What is done on the sheet stays on it, not on the lines behind.
                    .pointerInput(Unit) { detectTapGestures { } }.then(pull),
            ) {
                if (band && up > DeckHeight.value + 2) {
                    june(raised, Modifier.fillMaxWidth().height(stands.dp).graphicsLayer {
                        alpha = ((up - DeckHeight.value) / 60f).coerceIn(0f, 1f)
                        // Drawn higher than she was laid out for, she grows with it.
                        transformOrigin = TransformOrigin(0.5f, 0f); scaleX = maxOf(1f, up / stands); scaleY = scaleX
                    })
                    Box(Modifier.align(Alignment.TopCenter).padding(top = 7.dp).size(36.dp, 4.dp).background(if (pulled != 0f && tops(up, tall)) palette.accent else Color.White.copy(alpha = 0.75f), RoundedCornerShape(2.dp)))
                }
            }
        }
        deck(Modifier.align(Alignment.BottomCenter).then(if (here) Modifier else pull))
        // Not over the picture a hand is drawing up, whose words are there.
        if (up <= DeckHeight.value + 2) now(Modifier.align(Alignment.BottomEnd).padding(end = 12.dp + bleed, bottom = DeckHeight + 10.dp))
    }
}

/** The page on its side: June and her keys beside the list (Jon, 2026-12-28: it works well there). */
@Composable
private fun BesideHer(
    list: androidx.compose.foundation.lazy.LazyListState, ids: List<String>, reader: Reader, standing: suspend (Float, Float) -> JSONObject?, june: @Composable (JSONObject?, Modifier) -> Unit, deck: @Composable (Modifier) -> Unit,
    line: @Composable (String, Float) -> Unit, now: @Composable (Modifier) -> Unit, keys: List<Any?>, modifier: Modifier,
) {
    BoxWithConstraints(modifier) {
        val width = maxWidth.value
        val tall = maxHeight.value.coerceAtLeast(150f)
        val stageW = landscapeStageWidth(width)
        val chatW = (width - stageW - 10f).coerceAtLeast(220f)
        reader.bar = 0
        val stand by produceState<JSONObject?>(null, stageW, tall, keys) { standing(stageW, tall)?.let { value = it } }
        Row(Modifier.fillMaxSize()) {
            Box(Modifier.width((stageW + 10).dp).fillMaxHeight().padding(end = 10.dp)) {
                june(stand, Modifier.fillMaxSize().clip(RoundedCornerShape(10.dp)))
                deck(Modifier.align(Alignment.BottomCenter))
            }
            Column(Modifier.weight(1f).fillMaxHeight()) {
                Box(Modifier.weight(1f).fillMaxWidth()) {
                    LazyColumn(Modifier.fillMaxSize().onSizeChanged { if (reader.atFoot) list.requestScrollToItem(ids.size + 1) }, state = list) {
                        item(key = "bar") { Box(Modifier.height(1.dp)) }
                        items(ids, key = { it }) { id -> line(id, chatW) }
                        item(key = "stage") { Box(Modifier.fillMaxWidth().height(1.dp)) }
                    }
                    now(Modifier.align(Alignment.BottomEnd).padding(8.dp))
                }
            }
        }
    }
}

/** A new line makes its own room, so the page slides up for it, and pops out of its speaker's own corner. TURN is null for one already there. */
@Composable
private fun Entering(turn: Int?, who: String, moving: Boolean, done: () -> Unit, grown: () -> Unit, content: @Composable () -> Unit) {
    val room = remember { Animatable(if (turn != null && moving) 0f else 1f) }
    val pop = remember { Animatable(if (turn != null && moving) 0f else 1f) }
    LaunchedEffect(Unit) {
        if (room.value == 1f) return@LaunchedEffect
        delay(turn!! * 160L)
        launch { pop.animateTo(1f, tween(380, easing = androidx.compose.animation.core.CubicBezierEasing(0.34f, 1.7f, 0.64f, 1f))) }
        room.animateTo(1f, tween(if (who == "clanker") 460 else 260)) { grown() }
        grown(); done()
    }
    Box(
        Modifier.layout { measurable, constraints ->
            val placeable = measurable.measure(constraints)
            layout(placeable.width, (placeable.height * room.value).toInt()) { placeable.place(0, 0) }
        }.then(if (who == "clanker" && room.value < 1f) Modifier.clipToBounds() else Modifier).graphicsLayer {
            val v = pop.value
            if (who != "clanker" && who != "note") { transformOrigin = TransformOrigin(if (who == "user") 1f else 0f, 1f); scaleX = 0.7f + 0.3f * v; scaleY = scaleX }
            alpha = (v * 2.4f).coerceIn(0f, 1f)
        },
    ) { content() }
}

@Composable
private fun Key(label: String, strong: Boolean, palette: Style.Palette, modifier: Modifier = Modifier, news: Boolean = false, onClick: () -> Unit) {
    val shape = RoundedCornerShape(6.dp)
    Text(
        label, modifier.clip(shape).background(if (news) palette.accent else if (strong) palette.pageInk else palette.surface).border(1.5.dp, palette.line, shape).clickable(role = Role.Button, onClick = onClick).padding(horizontal = 11.dp, vertical = 7.dp),
        style = TextStyle(fontFamily = Style.caption, fontWeight = FontWeight.Bold, fontSize = 13.sp, color = if (news) Color.White else if (strong) palette.page else palette.surfaceInk), maxLines = 1,
    )
}

/** The day's messages, over the counter that opens them: DAY names it, LIST holds talk.moments. One pressed is gone to. */
@Composable
private fun Moments(moments: JSONObject, palette: Style.Palette, channels: List<Tuned>, away: () -> Unit, pick: (JSONObject) -> Unit) {
    val list = moments.getJSONArray("list")
    val now = (0 until list.length()).firstOrNull { list.getJSONObject(it).optBoolean("on") } ?: 0
    val up = with(LocalDensity.current) { (DeckHeight - 8.dp).roundToPx() }
    val shape = RoundedCornerShape(8.dp)
    androidx.compose.ui.window.Popup(Alignment.BottomStart, IntOffset(0, -up), onDismissRequest = away, properties = androidx.compose.ui.window.PopupProperties(focusable = true)) {
        Column(Modifier.widthIn(max = 380.dp).fillMaxWidth(0.94f).heightIn(max = 460.dp).background(palette.surface, shape).border(2.dp, palette.line, shape).padding(horizontal = 6.dp, vertical = 6.dp)) {
            for (one in channels) ChannelRow(one, palette)
            if (moments.optString("day").isNotEmpty()) Text(moments.optString("day"), Modifier.padding(horizontal = 8.dp, vertical = 6.dp), style = TextStyle(fontFamily = Style.caption, fontWeight = FontWeight.Bold, fontSize = 15.sp, color = palette.surfaceInk))
            LazyColumn(state = rememberLazyListState(maxOf(0, now - 3))) {
                items(list.length()) { i ->
                    val m = list.getJSONObject(i)
                    val who = m.optString("who")
                    val words = m.optString("text").ifEmpty { m.optInt("files").let { if (it > 1) "$it files" else "a file" } }
                    Row(
                        Modifier.fillMaxWidth().clip(RoundedCornerShape(6.dp)).background(if (i == now) palette.chipFill else Color.Transparent).clickable(role = Role.Button) { pick(m) }.padding(horizontal = 8.dp, vertical = 12.dp),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Text(m.optString("time"), Modifier.width(44.dp), style = TextStyle(fontFamily = Style.caption, fontWeight = FontWeight.Bold, fontSize = 14.sp, fontFeatureSettings = "tnum", color = palette.surfaceInk), maxLines = 1)
                        Text((if (who.isEmpty()) "" else "$who: ") + words, style = TextStyle(fontFamily = Style.caption, fontSize = 15.sp, color = if (who.isEmpty()) palette.surfaceInk else palette.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }
}

/** One line of the scroll: the user's note, June's words or a clanker's printout, with its files and its time. */
@Composable
private fun Line(row: JSONObject, link: Link, decisions: Decisions, avatar: Avatar, palette: Style.Palette, lit: Boolean, marked: Boolean, width: Float, replays: Replays?, held: Picked) {
    val who = row.optString("who")
    val his = who == "user"
    val text = row.optString("text")
    val most = minOf(560f, width * if (his) 0.76f else 0.86f)
    Column(Modifier.fillMaxWidth().padding(bottom = 10.dp)) {
        row.optString("day").takeIf { it.isNotEmpty() }?.let { day ->
            Row(Modifier.fillMaxWidth().height(38.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(Modifier.weight(1f).height(1.5.dp).background(palette.rule))
                Text(day, style = TextStyle(fontFamily = Style.caption, fontWeight = FontWeight.Bold, fontSize = 14.sp, color = palette.pageInk))
                Box(Modifier.weight(1f).height(1.5.dp).background(palette.rule))
            }
        }
        if (who == "note") {
            Text((if (row.optBoolean("failed")) "June's reply failed: " else "") + text, Modifier.fillMaxWidth().padding(horizontal = 20.dp), textAlign = TextAlign.Center,
                style = TextStyle(fontFamily = Style.caption, fontSize = 13.sp, color = if (row.optBoolean("failed")) palette.accent else palette.muted))
            return@Column
        }
        val id = row.getString("id")
        val haptic = androidx.compose.ui.platform.LocalHapticFeedback.current
        // While he is answering, a tap marks one more or lets it go.
        val flag = remember(row.optJSONObject("flag")?.toString()) { row.optJSONObject("flag")?.let(::Flag) }
        val flagged = Flags.has(id)
        val hold = if (held.selecting == id) Modifier else Modifier.pointerInput(id) {
            detectTapGestures(onLongPress = { haptic.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.LongPress); held.choose(id) }, onTap = { if (Flags.answering && flag != null && held.chosen.isEmpty()) Flags.toggle(flag) else held.choose("") })
        }.semantics { onLongClick("What to do with this message") { held.choose(id); true } }
        Row(Modifier.fillMaxWidth().then(hold), horizontalArrangement = if (his) Arrangement.End else Arrangement.Start, verticalAlignment = Alignment.Bottom) {
            if (his) Time(row, link, palette, replays, marked)
            val selects = held.selecting == id
            val artifact = row.optJSONObject("artifact")
            // One outline, its own: his picked message, one marked to be answered, or the one just gone to.
            val picked = held.chosen == id
            val edge = if (picked) palette.pageInk else if (flagged) palette.accent else if (lit) palette.noteLine else null
            Box(Modifier.weight(1f, fill = false)) {
            when {
                artifact != null -> Box(Modifier.widthIn(max = most.dp).heightIn(max = 300.dp)) { ArtifactBalloon(artifact, Modifier.fillMaxWidth(), edge) }
                who == "clanker" -> Row(
                    (if (selects) Modifier else Modifier.combinedClickable(
                        remember { androidx.compose.foundation.interaction.MutableInteractionSource() }, null, onClickLabel = "Open its task", onLongClickLabel = "What to do with this message",
                        onLongClick = { haptic.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.LongPress); held.choose(id) },
                    ) { if (Flags.answering && flag != null && held.chosen.isEmpty()) return@combinedClickable Flags.toggle(flag); held.choose(""); row.optJSONObject("report")?.let(held.task) }), verticalAlignment = Alignment.Bottom,
                ) {
                    Clanker(row.getJSONObject("crew"), 40f, false, avatar, palette)
                    Printed(text, row.getJSONObject("crew").getJSONObject("look"), decisions, selects, edge, Modifier.padding(start = 2.dp).weight(1f, fill = false))
                }
                else -> Column(
                    Modifier.widthIn(max = most.dp).background(if (his) palette.noteFill else palette.balloon, RoundedCornerShape(16.dp))
                        .border(if (his) (if (edge != null) 2.5.dp else 1.5.dp) else 2.5.dp, edge ?: if (his) palette.noteLine else palette.balloonLine, RoundedCornerShape(16.dp)).padding(horizontal = 15.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    // What this answers: a line of each, which goes to where it was said.
                    row.optJSONArray("re")?.let { re -> for (i in 0 until re.length()) re.getJSONObject(i).let { q ->
                        Row(Modifier.height(androidx.compose.foundation.layout.IntrinsicSize.Min).combinedClickable(
                            onClickLabel = "Go to it", role = Role.Button, onLongClickLabel = "What to do with this message",
                            onLongClick = { haptic.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.LongPress); held.choose(id) },
                        ) { held.quoted(q) }, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Box(Modifier.width(3.dp).fillMaxHeight().background(palette.noteInk.copy(alpha = 0.45f), RoundedCornerShape(2.dp)))
                            Column {
                                Text("${q.optString("name")} · ${q.optString("time")}", style = TextStyle(fontFamily = Style.caption, fontWeight = FontWeight.Bold, fontSize = 13.sp, color = palette.noteInk.copy(alpha = 0.8f)))
                                Text(q.optString("text"), maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis, style = TextStyle(fontFamily = Style.caption, fontSize = 14.sp, color = palette.noteInk.copy(alpha = 0.8f)))
                            }
                        }
                    } }
                    if (text.isNotEmpty()) Selectable(selects) {
                        if (his) Text(text, style = TextStyle(fontFamily = Style.caption, fontWeight = FontWeight.Medium, fontSize = 16.sp, color = palette.noteInk))
                        else Text(juneText(row, palette), style = TextStyle(fontFamily = Style.lettering, fontWeight = FontWeight.Medium, fontSize = 17.sp, color = palette.balloonInk))
                    }
                    row.optJSONArray("files")?.let { Files(it, palette) }
                }
            }
            Pennant(flagged, palette, Modifier.align(if (his) Alignment.TopStart else Alignment.TopEnd).offset(x = if (his) (-9).dp else 9.dp, y = (-9).dp))
            if (picked) {
                val context = androidx.compose.ui.platform.LocalContext.current
                Options(his, held, palette, buildList {
                    if (flag != null) add(Option(if (flagged) "Unmark" else "Answer", FlagIcon) { Flags.toggle(flag) })
                    add(Option("Replay", PlayIcon) { held.replay(id) })
                    if (text.isNotEmpty()) {
                        add(Option("Copy", CopyIcon) { context.getSystemService(android.content.ClipboardManager::class.java)?.setPrimaryClip(android.content.ClipData.newPlainText("June", text)) })
                        add(Option("Select", SelectIcon) { held.selecting = id })
                    }
                })
            }
            }
            if (!his) Time(row, link, palette, replays, marked)
        }
    }
}

/** The flag on the corner of a message marked to be answered. It lies over the edge, so marking moves nothing. */
@Composable
private fun Pennant(on: Boolean, palette: Style.Palette, modifier: Modifier) {
    val up by androidx.compose.animation.core.animateFloatAsState(if (on) 1f else 0f, spring(dampingRatio = 0.55f, stiffness = 700f), label = "pennant")
    if (up > 0.01f) Box(modifier.graphicsLayer { scaleX = up; scaleY = up }.size(24.dp).background(palette.page, androidx.compose.foundation.shape.CircleShape).padding(2.dp).background(palette.accent, androidx.compose.foundation.shape.CircleShape), contentAlignment = Alignment.Center) {
        Icon(FlagIcon, "Marked to answer", Modifier.size(12.dp), tint = Color.White)
    }
}

private class Option(val label: String, val icon: androidx.compose.ui.graphics.vector.ImageVector, val act: () -> Unit)

/**
 * What to do with the message picked out, in one strip floating by it (Jon, 2026-12-29): over it, or under it where there is
 * no room, always within the part of the page that shows, and nothing on the page moves for it. A tap elsewhere, Back or a
 * scroll puts it away.
 */
@Composable
private fun Options(his: Boolean, held: Picked, palette: Style.Palette, options: List<Option>) {
    val gap = with(LocalDensity.current) { 8.dp.roundToPx() }
    val place = remember(his, held) { object : androidx.compose.ui.window.PopupPositionProvider {
        override fun calculatePosition(anchorBounds: androidx.compose.ui.unit.IntRect, windowSize: IntSize, layoutDirection: androidx.compose.ui.unit.LayoutDirection, popupContentSize: IntSize): IntOffset =
            IntOffset((if (his) anchorBounds.right - popupContentSize.width else anchorBounds.left).coerceIn(0, maxOf(0, windowSize.width - popupContentSize.width)), beside(anchorBounds.top, anchorBounds.bottom, popupContentSize.height, held.top, held.foot, gap))
    } }
    val shown = remember { Animatable(0f) }
    LaunchedEffect(Unit) { shown.animateTo(1f, tween(130)) }
    val shape = RoundedCornerShape(14.dp)
    // It takes that tap itself, so nothing under it is pressed.
    androidx.compose.ui.window.Popup(place, onDismissRequest = { held.choose("") }, properties = androidx.compose.ui.window.PopupProperties(focusable = true)) {
        Row(
            Modifier.graphicsLayer { alpha = shown.value; val v = 0.92f + 0.08f * shown.value; scaleX = v; scaleY = v; transformOrigin = TransformOrigin(if (his) 1f else 0f, 1f) }
                .background(palette.surface, shape).border(2.dp, palette.line, shape).padding(4.dp),
        ) {
            for ((i, option) in options.withIndex()) Column(
                Modifier.clip(RoundedCornerShape(10.dp)).clickable(role = Role.Button) { held.choose(""); option.act() }.width(66.dp).padding(top = 9.dp, bottom = 7.dp),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Icon(option.icon, null, Modifier.size(20.dp), tint = if (i == 0 && option.icon === FlagIcon) palette.accent else palette.surfaceInk)
                Text(option.label, style = TextStyle(fontFamily = Style.caption, fontWeight = FontWeight.Bold, fontSize = 13.sp, color = palette.surfaceInk), maxLines = 1)
            }
        }
    }
}

/** Where a strip HIGH tall goes by a message from TOP to BOTTOM, within FROM and TO: over it, else under it, else as low as it can over a message taller than both. */
internal fun beside(top: Int, bottom: Int, high: Int, from: Int, to: Int, gap: Int): Int =
    if (top - gap - high >= from) minOf(top - gap - high, to - gap - high) else if (bottom + gap + high <= to) maxOf(bottom + gap, from) else maxOf(from, to - gap - high)

/** The message a long press picked out, with its actions under it, and the one whose words are being selected. REPLAY starts at one, TASK opens a report's, and QUOTED goes to what one of his answers. */
private class Picked(val replay: (String) -> Unit, val task: (JSONObject) -> Unit, val quoted: (JSONObject) -> Unit) {
    var chosen by mutableStateOf("")
        private set
    var selecting by mutableStateOf("")
    fun choose(id: String) { chosen = id; selecting = "" }
    /** The part of the page that shows, down the window, and what lies over its foot. */
    var top = 0
    private var end = 0
    var rest: () -> Int? = { null }
    val foot get() = rest()?.let { top + it } ?: end
    fun shows(page: androidx.compose.ui.geometry.Rect) { top = page.top.toInt(); end = page.bottom.toInt() }
}

/** Words to select while ON: a long press on a message is otherwise for the message. */
@Composable
private fun Selectable(on: Boolean, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    if (on) androidx.compose.foundation.text.selection.SelectionContainer(modifier) { content() } else Box(modifier) { content() }
}

/** A clanker's report as it prints it, on torn paper sized to its words. */
@Composable
private fun Printed(text: String, look: JSONObject, decisions: Decisions, selects: Boolean, edge: Color?, modifier: Modifier) {
    val density = LocalDensity.current.density
    var size by remember { mutableStateOf(IntSize.Zero) }
    var line by remember { mutableStateOf(0f) }
    val sheet by produceState<JSONObject?>(null, size, line, look.toString()) {
        if (size.width > 0) decisions.callOrNull("living.printout", (size.width / density).toDouble(), (size.height / density).toDouble(), line.toDouble(), look.optString("stripe").isNotEmpty())?.let { value = JSONObject(it) }
    }
    Box(modifier.onSizeChanged { size = it }) {
        val at = sheet
        Box(Modifier.matchParentSize()) {
            if (at == null) Box(Modifier.fillMaxSize().background(Style.color(look.optString("fill")), RoundedCornerShape(6.dp)))
            else { Outline(at.getString("path"), Style.color(look.optString("fill")), if (edge != null) 3.5f else 2.5f, edge ?: Style.color(look.optString("line"))); at.optJSONObject("paper")?.let { Printout(it, look) } }
        }
        Selectable(selects, Modifier.padding(horizontal = 24.dp, vertical = 15.dp)) {
            Text(text, style = TextStyle(fontFamily = Style.robot, fontSize = 20.sp, color = Style.color(look.optString("ink"))), onTextLayout = { line = (it.getLineBottom(0) - it.getLineTop(0)) / density })
        }
    }
}

/** Which exchange is being said, by the line that OPENS it, whether it is PAUSED, and what replays one. */
private class Replays(val opens: String, val paused: Boolean, val play: (String) -> Unit)

/** The time that opens an exchange, which replays it on the stage; and the time of the line MARKED, where Play begins. */
@Composable
private fun Replay(row: JSONObject, replays: Replays, palette: Style.Palette, marked: Boolean) {
    if (!row.optBoolean("plays") || !row.optBoolean("opens") && !marked) return
    val id = row.getString("id")
    val on = replays.opens == id
    val does = if (!on) "Replay from here" else if (replays.paused) "Go on" else "Pause"
    Text(
        (if (on && !replays.paused) "❚❚ " else "▶ ") + row.optString("time"),
        Modifier.semantics { contentDescription = does + ", " + row.optString("time") }.clickable(role = Role.Button) { replays.play(id) }.padding(horizontal = 6.dp, vertical = 8.dp),
        style = TextStyle(fontFamily = Style.caption, fontWeight = FontWeight.Bold, fontSize = 13.sp, color = if (marked) palette.keyTone("WORK") else if (on || row.optBoolean("missed")) palette.accent else palette.muted), maxLines = 1, softWrap = false,
    )
}

/** A line's time; where this phone can say the line, the button that does, and stops it. */
@Composable
private fun Time(row: JSONObject, link: Link, palette: Style.Palette, replays: Replays?, marked: Boolean) {
    if (replays != null) return Replay(row, replays, palette, marked)
    val gesture = if (row.optString("who") == "user") null else speechGesture(link, row.optString("id"))
    val sounding = gesture != null && gesture.active
    Text(
        (if (gesture == null) "" else if (gesture.action == "Pause") "❚❚ " else if (gesture.action == "Stop") "■ " else "▸ ") + row.optString("time"),
        Modifier.then(if (gesture == null) Modifier else Modifier.semantics { contentDescription = "${gesture.action} reply" }.clickable(role = Role.Button) { link.speech.replay(gesture) }).padding(horizontal = 6.dp, vertical = 8.dp),
        style = TextStyle(fontFamily = Style.caption, fontWeight = FontWeight.Bold, fontSize = 13.sp, color = if (sounding) palette.accent else if (marked) palette.pageInk else palette.muted), maxLines = 1, softWrap = false,
    )
}

/** What came with a message: its pictures side by side, and a card for each other file. */
@Composable
private fun Files(files: JSONArray, palette: Style.Palette) {
    val pictures = LocalPictures.current
    val all = (0 until files.length()).map { files.getJSONObject(it) }
    val set = all.map { Previewing(it.optString("preview", "file"), it.getString("path"), it.optString("name").ifEmpty { "picture" }) }
    val shots = all.indices.filter { all[it].optString("preview") == "picture" }
    if (shots.isNotEmpty()) @OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class) androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (i in shots) {
            val image by produceState<ImageBitmap?>(null, set[i].path, pictures?.attachments) { value = pictures?.attachments?.image(set[i].path) }
            Box(Modifier.size(if (shots.size == 1) 180.dp else 96.dp).clip(RoundedCornerShape(8.dp)).background(palette.field).clickable(onClickLabel = "Open the picture") { pictures?.open?.invoke(set, i) }) {
                image?.let { androidx.compose.foundation.Image(it, all[i].optString("name").ifEmpty { "picture" }, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
            }
        }
    }
    for (i in all.indices) if (i !in shots) FileLine(
        all[i], palette,
        Modifier.heightIn(min = 44.dp).clip(RoundedCornerShape(8.dp)).background(palette.fileCardLine.copy(alpha = 0.13f))
            .clickable(enabled = !all[i].optBoolean("expired"), onClickLabel = "Open the file") { pictures?.open?.invoke(set, i) }.padding(horizontal = 12.dp, vertical = 8.dp),
    )
}
