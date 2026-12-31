package net.suderman.june

import android.graphics.RenderEffect
import android.graphics.RuntimeShader
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animate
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.asComposeRenderEffect
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull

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

/** desktop/stage-pause.frag in Android's shading language: a still, and over it only the tracking of a tape on pause. */
private const val PAUSE = """
uniform shader source;
uniform float2 size; uniform float time; uniform float dp; uniform float span;
float hash(float2 p) { p = fract(p * float2(0.1031, 0.1130)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 97.31); }
float noise(float x, float seed) { float i = floor(x); float f = x - i; return mix(hash(float2(i, seed)), hash(float2(i + 1.0, seed)), f * f * (3.0 - 2.0 * f)); }
half4 main(float2 at) {
    float2 all = size / dp;
    float2 p = at / dp;
    float row = floor(p.y / 2.0);
    float torn = 0.0;
    float shift = 0.0;
    for (int i = 0; i < 4; i++) {
        float n = float(i);
        float middle = i == 3 ? all.y : span * (0.15 + 0.25 * n + 0.030 * sin(time * (0.37 + 0.08 * n) + n * 2.1) + 0.008 * sin(time * (1.9 + 0.5 * n) + n * 4.0));
        float reach = clamp(all.y * 0.016, 4.0, 13.0) * (0.7 + 0.8 * noise(time * 0.8, 40.0 + n));
        float within = 1.0 - smoothstep(0.55, 1.0, abs(p.y - middle) / reach + 0.5 * (noise(time * 3.0, row + 300.0 * n) - 0.5));
        float pull = 0.6 * sin(p.y * 0.16 + time * (4.0 + n) + n * 2.0) + 1.5 * (noise(time * 5.0, row + 700.0 + 300.0 * n) - 0.5);
        shift += within * pull * min(0.035, 22.0 / all.x);
        torn = max(torn, within);
    }
    float x = at.x / size.x + shift;
    float bleed = 0.0012 + 0.004 * torn;
    float3 c = float3(source.eval(float2(clamp(x + bleed, 0.001, 0.999) * size.x, at.y)).r, source.eval(float2(clamp(x, 0.001, 0.999) * size.x, at.y)).g, source.eval(float2(clamp(x - bleed, 0.001, 0.999) * size.x, at.y)).b);
    c = mix(c, float3(dot(c, float3(0.3, 0.59, 0.11))) * float3(0.96, 1.0, 1.05), 0.22 + 0.4 * torn);
    c *= 1.0 - 0.07 * step(0.5, fract(p.y / 4.0));
    float streak = smoothstep(0.56, 0.8, noise(p.x / 26.0 + time * (5.0 + 4.0 * hash(float2(row, 5.0))) + 90.0 * hash(float2(row, 9.0)), row));
    c = mix(c, float3(0.9, 0.92, 0.95), torn * (0.14 + 0.62 * streak));
    return half4(half3(c), 1.0);
}
"""

/** A still of a held picture and what it is of, kept while the picture itself is away. */
internal class Kept { var picture: ImageBitmap? = null; var of = "" }

/**
 * Radio June's PICTURE or a replay's, held while it is ON pause as a video recorder holds a tape, as desktop/StagePause.qml: a
 * still of it is taken and stays, with only the tracking wriggling over it. Come upon already paused, or with one of HOLDS another, it is
 * watched until that has settled and she is READY, and taken then. Without motion the tracking stands still as well.
 * What was taken is KEPT, if anywhere, for when it is put away and brought back. The bands wander over the top CLEAR dp, above
 * the words, or over all of it for 0.
 */
@Composable
internal fun Paused(on: Boolean, moves: Boolean, seen: Boolean, holds: List<Any?>, ready: () -> Boolean, kept: Kept? = null, clear: Float = 0f, picture: @Composable () -> Unit) {
    val live = rememberGraphicsLayer()
    val shown = rememberGraphicsLayer()
    val shader = remember { RuntimeShader(PAUSE) }
    val of = holds.joinToString("|")
    var still by remember { mutableStateOf(kept?.takeIf { on && it.of == of }?.picture) }
    var time by remember { mutableFloatStateOf(0f) }
    var size by remember { mutableStateOf(IntSize.Zero) }
    // What it was last seen playing with: a pause over just that is taken at once.
    val played = remember { arrayOfNulls<Any>(1) }
    val now = holds.map { it.toString() } + size.toString()
    SideEffect { if (!on) played[0] = now }
    LaunchedEffect(on, now) {
        if (kept != null && size == IntSize.Zero) return@LaunchedEffect
        still = kept?.takeIf { on && it.of == of }?.picture?.takeIf { it.width == size.width && it.height == size.height }
        if (!on || still != null) return@LaunchedEffect
        if (played[0] != now) { delay(1500); while (!ready()) delay(100) }
        played[0] = null
        // Once it has been drawn into its layer.
        repeat(2) { withFrameNanos { } }
        still = runCatching { live.toImageBitmap() }.getOrNull()
        kept?.let { it.picture = still; it.of = of }
    }
    LaunchedEffect(on, moves, seen) { if (on && moves && seen) while (true) { delay(40); withFrameNanos { }; time += 0.05f } }
    Box(Modifier.fillMaxSize().onSizeChanged { size = it }.drawWithContent {
        if (!on || this.size.minDimension <= 0f) return@drawWithContent drawContent()
        val taken = still?.takeIf { it.width == size.width && it.height == size.height }
        if (taken == null) live.record { this@drawWithContent.drawContent() }
        shader.setFloatUniform("size", this.size.width, this.size.height)
        shader.setFloatUniform("time", time)
        shader.setFloatUniform("dp", density)
        shader.setFloatUniform("span", if (clear > 0f) minOf(clear, this.size.height / density) else this.size.height / density)
        shown.renderEffect = RenderEffect.createRuntimeShaderEffect(shader, "source").asComposeRenderEffect()
        shown.record { if (taken == null) drawLayer(live) else drawImage(taken) }
        drawLayer(shown)
    }) { picture() }
}

private val Bars = listOf(
    0.693f to longArrayOf(0xFFFFFFFF, 0xFFFFFF00, 0xFF00FFFF, 0xFF00FF00, 0xFFFF00FF, 0xFFFF0000, 0xFF0000FF),
    0.776f to longArrayOf(0xFF0000FF, 0xFF000000, 0xFFFFFF00, 0xFFFF00FF, 0xFF00FFFF, 0xFF525252, 0xFFFFFFFF),
    1f to longArrayOf(0xFF000000, 0xFFC1C1C1, 0xFF9296B1, 0xFFB8B8B8, 0xFFEAEAEA, 0xFFB8B8B8, 0xFF525252),
)
private val Letters = listOf(
    "##...##..#####...........#####...######...#####.##...##...###...##....",
    "###..##.##...##.........##...##....##....##.....###..##..##.##..##....",
    "####.##.##...##.........##.........##...##......####.##.##...##.##....",
    "##.####.##...##..........#####.....##...##..###.##.####.##...##.##....",
    "##..###.##...##..............##....##...##...##.##..###.#######.##....",
    "##...##.##...##.........##...##....##....##..##.##...##.##...##.##....",
    "##...##..#####...........#####...######...#####.##...##.##...##.######",
)

/**
 * The test card on Radio June's stage while nothing is broadcast (Jon, 2026-12-30), as desktop/StageNoSignal.qml: the bars
 * take the stage's shape, and the letters are whole pixels, never stretched.
 */
@Composable
internal fun NoSignal(modifier: Modifier) = Canvas(modifier.semantics { contentDescription = "No signal. Radio June is stopped" }) {
    var top = 0f
    for ((to, inks) in Bars) {
        val foot = Math.round(size.height * to).toFloat()
        inks.forEachIndexed { i, ink ->
            val left = Math.round(size.width * i / 7).toFloat()
            drawRect(Color(ink), Offset(left, top), Size(Math.round(size.width * (i + 1) / 7) - left, foot - top))
        }
        top = foot
    }
    // One square of a letter; the panel is 84 by 17 of them, and wider on a narrow stage.
    val unit = kotlin.math.floor(minOf(maxOf(size.width * 0.54f, minOf(300 * density, size.width * 0.8f)) / 84, size.height * 0.3f / 17)).coerceAtLeast(1f)
    val x = Math.round((size.width - 84 * unit) / 2).toFloat()
    val y = Math.round(size.height * 0.488f - 17 * unit / 2).toFloat()
    drawRect(Color.Black, Offset(x, y), Size(84 * unit, 17 * unit))
    Letters.forEachIndexed { row, line -> for (run in Regex("#+").findAll(line)) drawRect(Color.White, Offset(x + (7 + run.range.first) * unit, y + (5 + row) * unit), Size(run.value.length * unit, unit)) }
}

/** desktop/stage-static.frag in Android's shading language. */
private const val STATIC = """
uniform float2 size; uniform float time; uniform float amount; uniform float dp;
float hash(float2 p) { p = fract(p * float2(0.1031, 0.1130)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 97.31); }
half4 main(float2 at) {
    float2 p = at / dp;
    float beat = mod(floor(time * 20.0 + 0.5), 97.0);
    float2 cell = floor(p / float2(3.0, 2.0));
    float speck = hash(cell + float2(beat * 17.0, beat * 31.0));
    float roll = 0.86 + 0.14 * sin(at.y / size.y * 11.0 - time * 5.0);
    float grey = mix(0.06, 0.82, speck * speck) * roll;
    float holds = hash(float2(floor(p.y / 6.0), beat + 3.0));
    float on = step(hash(cell.yx + float2(beat * 13.0, beat * 7.0)), amount * 1.5 - 0.5 * holds);
    return half4(half3(float3(0.97, 1.0, 1.04) * grey * on), on);
}
"""

/**
 * The static between the test card and the broadcast (Jon, 2026-12-30), as desktop/StageStatic.qml: from the moment it is no
 * longer SILENT until the first story is ANNOUNCED or already SAID, and then the picture comes through it. Off again, a moment
 * of it before the card. It is heard for as long as it is seen, and there is none for what went on or off with June put away.
 */
@Composable
internal fun Static(silent: Boolean, announced: Boolean, said: Boolean, moves: Boolean, modifier: Modifier) {
    val was = remember { arrayOfNulls<Boolean>(1) }
    val shown = remember { longArrayOf(0L) }
    // There from the very frame the card goes, or comes.
    val amount = remember(silent) { mutableFloatStateOf(if (was[0] == !silent && android.os.SystemClock.uptimeMillis() - shown[0] > 300) 1f else 0f) }
    SideEffect { was[0] = silent }
    var time by remember { mutableFloatStateOf(0f) }
    val shader = remember { RuntimeShader(STATIC) }
    val named by rememberUpdatedState(announced)
    val saying by rememberUpdatedState(said)
    val snow by rememberUpdatedState(amount)
    val clicks = LocalClicks.current
    val screen = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    // Nothing is drawn once June is put away, so nothing would end it then.
    androidx.compose.runtime.DisposableEffect(screen, clicks) {
        val watch = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == androidx.lifecycle.Lifecycle.Event.ON_START) shown[0] = android.os.SystemClock.uptimeMillis()
            if (event == androidx.lifecycle.Lifecycle.Event.ON_STOP) { snow.floatValue = 0f; clicks?.snow(0f) }
        }
        screen.addObserver(watch)
        onDispose { screen.removeObserver(watch); clicks?.snow(0f) }
    }
    LaunchedEffect(clicks) { snapshotFlow { if (clicks?.under?.invoke() != false) 0f else snow.floatValue * if (saying) 0.5f else 1f }.collect { clicks?.snow(it) } }
    LaunchedEffect(silent) {
        if (amount.floatValue == 0f) return@LaunchedEffect
        if (silent) delay(350) else withTimeoutOrNull(4000) {
            val from = android.os.SystemClock.uptimeMillis()
            snapshotFlow { named || saying }.first { it }
            // An announcement takes a moment to cover the stage (StageRadio.kt Bumper).
            if (named) delay(300)
            delay(700 - (android.os.SystemClock.uptimeMillis() - from))
        }
        if (moves) animate(1f, 0f, animationSpec = tween(if (silent) 250 else 450)) { it, _ -> amount.floatValue = it }
        amount.floatValue = 0f
    }
    if (amount.floatValue <= 0f) return
    LaunchedEffect(moves) { if (moves) while (true) { delay(40); withFrameNanos { }; time += 0.05f } }
    Canvas(modifier.semantics { contentDescription = if (silent) "Signal lost" else "Tuning in" }) {
        shader.setFloatUniform("size", size.width, size.height)
        shader.setFloatUniform("time", time)
        shader.setFloatUniform("amount", amount.floatValue)
        shader.setFloatUniform("dp", density)
        drawRect(ShaderBrush(shader))
    }
}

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
 * The living comic's sounds (desktop/StageClicks.qml), as much of them as the setting has. The deck's own are a key going down,
 * the tape winding and the hiss of Radio June's static. They go by the media volume, as June's voice does: a phone on vibrate still plays its tapes. The effects are June's and the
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
    // The static's stream while it is heard.
    private var hiss = 0
    /** The static, at SHARE of what it was made at, until that is nothing: as the tape's sounds, but never in a call or a recording. */
    fun snow(share: Float) {
        if (share <= 0f || StyleChoice.sounds == "off" || Dictation.recording || manager.mode != android.media.AudioManager.MODE_NORMAL) { if (hiss != 0) pool.stop(hiss); hiss = 0; return }
        if (hiss == 0) hiss = pool.play(made["tape-static"]?.firstOrNull() ?: return, share, share, 2, -1, 1f) else pool.setVolume(hiss, share, share)
    }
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
