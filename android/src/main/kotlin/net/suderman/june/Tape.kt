package net.suderman.june

import android.graphics.RenderEffect
import android.graphics.RuntimeShader
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.asComposeRenderEffect
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** The height of the living comic's media keys, which stand on the foot of the page. */
internal val DeckHeight = 58.dp
/** What June's stage leaves clear along its foot: the keys' place, or next to nothing where there are none (Afloat.kt). */
internal val LocalFoot = androidx.compose.runtime.compositionLocalOf { DeckHeight }

/** desktop/stage-tape.frag in Android's shading language: the picture rolls past twice, squiggling, torn and snowed under. */
private const val TAPE = """
uniform shader source;
uniform float2 size; uniform float roll; uniform float way; uniform float dp;
float hash(float2 p) { p = fract(p * float2(0.1031, 0.1130)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 97.31); }
half4 main(float2 at) {
    float2 uv = at / size;
    float2 lines = size / dp;
    float on = smoothstep(0.0, 0.1, roll) * (1.0 - smoothstep(0.74, 1.0, roll));
    float run = way * roll * roll * (3.0 - 2.0 * roll);
    float beat = floor(roll * 26.0);
    float row = floor(uv.y * lines.y / 3.0);
    float shift = 0.030 * sin(uv.y * 21.0 + run * 55.0) + 0.014 * sin(uv.y * 67.0 - run * 90.0) + 0.012 * (hash(float2(row, beat)) - 0.5);
    float torn = 0.0;
    for (int i = 0; i < 3; i++) {
        float d = uv.y - fract(float(i) * 0.37 + 0.1 + run * (2.3 + float(i) * 0.7));
        torn += exp(-d * d * 700.0);
    }
    shift += torn * 0.22 * (hash(float2(row, beat + 7.0)) - 0.35) * way;
    float x = clamp(uv.x + shift * on, 0.001, 0.999);
    float seam = fract(uv.y - run * 2.0);
    float bleed = 0.007 * on;
    float3 c = float3(source.eval(float2(min(x + bleed, 0.999), seam) * size).r, source.eval(float2(x, seam) * size).g, source.eval(float2(max(x - bleed, 0.001), seam) * size).b);
    c = mix(c, float3(dot(c, float3(0.3, 0.59, 0.11))) * float3(0.96, 1.0, 1.05), 0.5 * on);
    c *= 1.0 - on * 0.16 * step(0.5, fract(uv.y * lines.y / 4.0));
    c *= 1.0 - on * (1.0 - smoothstep(0.0, 0.05, min(seam, 1.0 - seam))) * 0.85;
    float snow = step(0.62, hash(float2(floor(uv.x * lines.x / 11.0 + beat * 3.0), row))) * clamp(torn, 0.0, 1.0);
    c = mix(c, float3(0.95), snow * on * 0.8);
    return half4(half3(c), 1.0);
}
"""

/** The tape running to another scene, as desktop/StageTape.qml: `way` is -1 back, 1 on and 0 at rest. */
internal class Tape {
    var way by mutableIntStateOf(0)
        private set
    val roll = Animatable(0f)
    /** The day and minute it left, for the clock to run from. */
    var date = ""
        private set
    private var minute = 0
    private var turn = 0
    private val shader = RuntimeShader(TAPE)

    suspend fun run(to: Int, date: String, minute: Int) {
        val mine = ++turn
        this.date = date; this.minute = minute
        way = to
        try { roll.snapTo(0f); roll.animateTo(1f, tween(480, easing = LinearEasing)) } finally { if (mine == turn) way = 0 }
    }
    /** The clock on its way to MINUTE of DATE, as talk.clock writes it, or null where it does not run. */
    fun clock(date: String, minute: Int): String? {
        if (way == 0 || date != this.date) return null
        val at = Math.round(this.minute + (minute - this.minute) * roll.value)
        return "${(at / 60 + 11) % 12 + 1}:${(at % 60).toString().padStart(2, '0')}"
    }
    /** What it does to the picture; with animations off, nothing. */
    fun over(moving: Boolean): Modifier = if (!moving) Modifier else Modifier.graphicsLayer {
        renderEffect = if (way == 0 || size.minDimension <= 0f) null else {
            shader.setFloatUniform("size", size.width, size.height)
            shader.setFloatUniform("roll", roll.value)
            shader.setFloatUniform("way", way.toFloat())
            shader.setFloatUniform("dp", density)
            RenderEffect.createRuntimeShaderEffect(shader, "source").asComposeRenderEffect()
        }
        clip = way != 0
    }
}

/**
 * The living comic's sounds (desktop/StageClicks.qml), as much of them as the setting has. The deck's own are a key going down
 * and the tape winding. They go by the media volume, as June's voice does: a phone on vibrate still plays its tapes. The effects are June's and the
 * clankers' (desktop/sounds.mjs), and keep to what holds for her voice: none in a call or Do Not Disturb, none while someone is
 * being recorded, and none that nobody asked for from a phone that is not to ring.
 */
internal class Clicks(private val context: android.content.Context) {
    private val manager = context.getSystemService(android.media.AudioManager::class.java)
    private val notices = context.getSystemService(android.app.NotificationManager::class.java)
    private val pool = android.media.SoundPool.Builder().setMaxStreams(5).setAudioAttributes(
        android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_MEDIA).setContentType(android.media.AudioAttributes.CONTENT_TYPE_SONIFICATION).build(),
    ).build()
    // By name, and those with more takes than one (NAME-2.wav) together, to be played by turns.
    private val made = context.assets.list("sounds").orEmpty().sorted().groupBy({ it.removeSuffix(".wav").replace(Regex("-\\d$"), "") }) { file -> runCatching { context.assets.openFd("sounds/$file").use { pool.load(it, 1) } }.getOrDefault(0) }
    private val turns = HashMap<String, Int>()
    // Her own voice without words, from her private set, and the one she is uttering.
    private var voices = emptyMap<String, List<Int>>()
    private val loaded = HashMap<String, Int>()
    private var uttering = 0
    /** The clips there are of her wordless sounds. */
    fun voices(files: Map<String, List<java.io.File>>) { voices = files.mapValues { (_, takes) -> takes.map { loaded.getOrPut(it.name) { pool.load(it.path, 1) } } } }
    private fun sound(name: String, volume: Float = 1f): Boolean {
        val hers = voices[name]
        val takes = (hers ?: made[name]).orEmpty().filter { it != 0 }.ifEmpty { return false }
        val turn = ((turns[name] ?: takes.indices.random()) + 1) % takes.size
        turns[name] = turn
        // She has one mouth.
        if (hers != null) hush()
        val stream = pool.play(takes[turn], volume, volume, 1, 0, 1f)
        if (hers != null) uttering = stream
        return stream != 0
    }
    /** Her words begin: whatever else she was uttering ends. */
    fun hush() { if (uttering != 0) pool.stop(uttering); uttering = 0 }
    fun play(name: String) { if (StyleChoice.sounds != "off") sound("tape-$name") }
    /** Whether something lies over June. */
    var under: () -> Boolean = { false }
    /** One of the effects, none of them but a message going heard while she is covered; ANSWER says it comes of something the user did, as sounds.mjs `may` has it. Whether it is heard. */
    fun effect(name: String, answer: Boolean, volume: Float = 1f): Boolean {
        if (name != "send" && under()) return false
        if (when (StyleChoice.sounds) { "everything" -> false; "answers" -> !answer; "clicks" -> name != "poke" && name != "send"; else -> true }) return false
        if (manager.mode != android.media.AudioManager.MODE_NORMAL || Dictation.recording) return false
        if (notices.currentInterruptionFilter != android.app.NotificationManager.INTERRUPTION_FILTER_ALL) return false
        if (!answer && manager.ringerMode != android.media.AudioManager.RINGER_MODE_NORMAL) return false
        return sound(name, volume)
    }
    fun release() = pool.release()
}

internal val LocalClicks = androidx.compose.runtime.staticCompositionLocalOf<Clicks?> { null }

private val BALLOON = floatArrayOf(2.5f, 3f, 21.5f, 3f, 21.5f, 17f, 12.5f, 17f, 7f, 22f, 7f, 17f, 2.5f, 17f)
private val PLUS = floatArrayOf(10.75f, 5.75f, 10.75f, 8.75f, 7.75f, 8.75f, 7.75f, 11.25f, 10.75f, 11.25f, 10.75f, 14.25f, 13.25f, 14.25f, 13.25f, 11.25f, 16.25f, 11.25f, 16.25f, 8.75f, 13.25f, 8.75f, 13.25f, 5.75f)

/** The transport's symbols on the state keys' 24-unit square (StateKey.kt), as desktop/StageGlyph.qml has them. */
internal fun DrawScope.transport(kind: String, tone: Color) {
    fun bar(x: Float, w: Float) = drawRoundRect(tone, Offset(x, 5f), Size(w, 14f), CornerRadius(0.8f))
    fun arrow(from: Float, to: Float, top: Float = 5f) = drawPath(Path().apply { moveTo(from, top); lineTo(to, 12f); lineTo(from, 24f - top); close() }, tone)
    when (kind) {
        "float" -> drawPath(Path().apply {
            fillType = androidx.compose.ui.graphics.PathFillType.EvenOdd
            addRect(androidx.compose.ui.geometry.Rect(1.5f, 4f, 22.5f, 20f)); addRect(androidx.compose.ui.geometry.Rect(4f, 6.5f, 20f, 17.5f)); addRect(androidx.compose.ui.geometry.Rect(11f, 11f, 18.5f, 16f))
        }, tone)
        "stop" -> drawRoundRect(tone, Offset(6f, 6f), Size(12f, 12f), CornerRadius(1.2f))
        "live" -> drawCircle(tone, 6.5f, Offset(12f, 12f))
        "play" -> arrow(7f, 20f, 4.5f)
        "pause" -> { bar(6f, 4f); bar(14f, 4f) }
        "back" -> { arrow(12f, 1.5f); arrow(22.5f, 12f) }
        "on" -> { arrow(1.5f, 12f); arrow(12f, 22.5f) }
        "first" -> { bar(1.5f, 3f); arrow(13.5f, 5f); arrow(22.5f, 13.5f) }
        "more" -> drawPath(Path().apply {
            fillType = androidx.compose.ui.graphics.PathFillType.EvenOdd
            for (line in listOf(BALLOON, PLUS)) { moveTo(line[0], line[1]); for (i in 2 until line.size step 2) lineTo(line[i], line[i + 1]); close() }
        }, tone)
        "newest" -> { bar(19.5f, 3f); arrow(10.5f, 19f); arrow(1.5f, 10.5f) }
        else -> {
            val (tip, end) = if (kind == "up") 8.5f to 15.5f else 15.5f to 8.5f
            drawLine(tone, Offset(5f, end), Offset(12f, tip), 3f, StrokeCap.Round); drawLine(tone, Offset(19f, end), Offset(12f, tip), 3f, StrokeCap.Round)
        }
    }
}

@Composable
internal fun Transport(kind: String, tone: Color, size: Dp, modifier: Modifier = Modifier) =
    Canvas(modifier.size(size)) { scale(this.size.width / 24f, this.size.width / 24f, Offset.Zero) { transport(kind, tone) } }

/** One square key of the deck, raised as a state's key is. One with nothing to do lies flat and dim where it is. */
@Composable
internal fun DeckKey(kind: String, does: String, across: Dp, p: Style.Palette, enabled: Boolean = true, tone: Color = p.surfaceInk, count: Int = 0, onClick: () -> Unit) {
    val touch = remember { MutableInteractionSource() }
    val pressed by touch.collectIsPressedAsState()
    val clicks = LocalClicks.current
    // Each press as it comes: one let go at once would never be seen as held down.
    androidx.compose.runtime.LaunchedEffect(touch, clicks) { touch.interactions.collect { if (it is androidx.compose.foundation.interaction.PressInteraction.Press) clicks?.play("key") } }
    Box(Modifier.size(across, 50.dp).clickable(touch, null, enabled, role = Role.Button, onClick = onClick).semantics { contentDescription = does }, Alignment.Center) {
        val side = minOf(38.dp, across - 4.dp)
        Canvas(Modifier.size(side + 2.dp).alpha(if (enabled) 1f else 0.55f)) {
            keyFace(side.toPx(), pressed, !enabled, p, p.surfaceInk) { transport(kind, tone.copy(alpha = if (enabled) 1f else 0.4f)) }
        }
        if (count > 0 && enabled) Text(
            "$count", Modifier.align(Alignment.TopEnd).background(p.accent, RoundedCornerShape(9.dp)).widthIn(min = 18.dp).padding(horizontal = 5.dp).clearAndSetSemantics { },
            style = TextStyle(fontFamily = Style.caption, fontWeight = FontWeight.Bold, fontSize = 12.sp, color = Color.White, textAlign = androidx.compose.ui.text.style.TextAlign.Center), maxLines = 1,
        )
    }
}

/**
 * The living comic's media keys, as desktop/StageKeys.qml: one row in one place just above the bottom bar, whether June is
 * live, the reader is back among what was said, or something is replayed. Nothing in it moves or changes size (Jon,
 * 2026-12-28). On the left is the tape's counter, a light for live, or the time it stands at, which opens the day's messages to choose another (LIST draws them). It is not drawn as a key. DOING is what the tape does: live, pause, play, back or on. TALKING is "playing" or "paused" while June says something live, which the play key then holds. ACT also handles the radio’s "stop" and "tell" keys.
 */
@Composable
internal fun Deck(doing: String, time: String, before: Boolean, waiting: Int, open: Boolean, folds: Boolean, blinks: Boolean, share: () -> Float, p: Style.Palette, modifier: Modifier = Modifier, talking: String = "", airs: Boolean = false, mine: Boolean = true, again: Boolean = false, held: Boolean = false, tells: Boolean = false, asked: Boolean = false, turns: Boolean = false, list: @Composable () -> Unit = {}, act: (String) -> Unit) {
    val live = doing == "live"
    // Live, the counter opens too where there is something else to turn to.
    val opens = !live || turns
    val hold = androidx.compose.ui.platform.LocalHapticFeedback.current
    BoxWithConstraints(modifier.fillMaxWidth().height(DeckHeight)) {
        // On the air June has no need to be folded away, and that key's place is for asking to be told more. With the phone on
        // its side there is no such place, and it has the last key's, but while that one has something to go back to.
        val asks = airs && live
        val tuck = if (folds) 46.dp else 0.dp
        val more: @Composable (Dp) -> Unit = { wide -> DeckKey("more", if (asked) "More on that is coming" else "Tell me more", wide, p, tells && !asked) { act("tell") } }
        val status = (maxWidth - tuck - 218.dp).coerceIn(34.dp, 98.dp)
        val across = ((maxWidth - status - tuck - 14.dp) / 5).coerceIn(38.dp, 50.dp)
        Row(Modifier.fillMaxSize().padding(horizontal = 5.dp), verticalAlignment = Alignment.CenterVertically) {
            val glow = if (live && blinks && !held && (!airs || mine)) rememberInfiniteTransition(label = "live").animateFloat(1f, 1f, infiniteRepeatable(keyframes { durationMillis = 1400; 1f at 0; 1f at 700; 0.12f at 820; 0.12f at 1280; 1f at 1400 }, RepeatMode.Restart), label = "light") else null
            val shape = RoundedCornerShape(5.dp)
            Box { list(); Row(
                Modifier.width(status).height(38.dp).clip(shape).background(Color(0xD91B1820))
                    .combinedClickable(enabled = opens, onClickLabel = if (live) "What else is on" else "The day's messages", role = if (opens) Role.Button else null, onLongClickLabel = if (!turns) null else if (airs) "Just June" else "Radio June", onLongClick = if (turns) ({ hold.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.LongPress); act("swap") }) else null) { act("list") }
                    .semantics(mergeDescendants = true) { contentDescription = when (doing) { "live" -> if (airs) "Radio June" else "Just June"; "play" -> "Playing $time"; "back" -> "Rewinding to $time"; "on" -> "Going on to $time"; else -> "Paused at $time" } }
                    .padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp, Alignment.CenterHorizontally),
            ) {
                val room = status >= 60.dp
                val compact = asks && room && status < 88.dp
                if (live && !compact) Transport("live", if (airs && !mine) p.muted else Color(0xFFFF2D2D), 18.dp, Modifier.graphicsLayer { alpha = glow?.value ?: 1f })
                // Where there is little room, the clock without its day.
                if (room || !live) Text(if (live && airs) (if (mine) "On air" else "Radio") else if (live) "Live" else if (room) time else time.substringAfterLast(' '), Modifier.clearAndSetSemantics { }, style = TextStyle(fontFamily = Style.caption, fontWeight = FontWeight.Bold, fontSize = if (!room) 11.sp else if (compact) 13.sp else 15.sp, fontFeatureSettings = "tnum", color = Color(0xFFF7F1E3)), maxLines = 1, softWrap = false, overflow = TextOverflow.Clip)
                if (opens && room) Transport("up", Color(0xFFB9B0C4), 11.dp)
            } }
            Box(Modifier.weight(1f))
            val playing = doing == "play" || talking == "playing"
            DeckKey("first", if (airs) "The first story of the day again" else "To the beginning of the day", across, p, !airs || mine) { act("day") }
            DeckKey("back", if (airs) "This story again, or the one before" else if (live) "The last exchange" else "The exchange before", across, p, before && (!airs || mine)) { act("before") }
            DeckKey(if (playing) "pause" else "play", if (playing) "Pause" else "Play from here", across, p, airs || !live || talking == "playing" || talking == "paused", p.keyTone(if (playing) "HOLD" else "WORK")) { act("press") }
            DeckKey("on", if (airs) "The next story" else "The exchange after", across, p, if (airs) mine else !live) { act("after") }
            if (asks && !folds && !again) more(across)
            else if (asks && mine && !again) DeckKey("stop", "Turn Radio June off", across, p) { act("stop") }
            else DeckKey("newest", if (airs) "Back to the programme" else if (waiting > 0) "$waiting new from June. Go to the first" else "To live", across, p, !live || waiting > 0 || again, count = waiting) { act("now") }
            Box(Modifier.weight(1f))
            if (asks && folds) more(tuck) else if (folds) DeckKey(if (open || live) "down" else "up", if (open) "Fold June away" else "Bring June up", tuck, p, !live) { act("fold") }
        }
        Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(3.dp).graphicsLayer { transformOrigin = TransformOrigin(0f, 0f); scaleX = share() }.background(p.accent))
    }
}
