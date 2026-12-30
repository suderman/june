package net.suderman.june

import android.graphics.Bitmap
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** A picture June's words bring up (desktop/slides.mjs slidesOf): from which WORD, which of her FILES (-1 for herself), and RAW for its frame. */
internal class Slide(val word: Int, val file: Int, val raw: JSONObject)

internal fun slidesOf(all: JSONArray?): List<Slide> = List(all?.length() ?: 0) { i -> all!!.getJSONObject(i).let { Slide(it.getInt("word"), it.getInt("file"), it) } }

/** Which slide is up with subtitle UP of CUES, LIT words of it heard or -1 for one that is read: desktop/slides.mjs slideAt. */
internal fun slideAt(starts: List<Int>, cues: List<String>, up: Int, lit: Int): Int {
    if (starts.isEmpty() || up !in cues.indices) return -1
    val words = { text: String -> if (text.isEmpty()) 0 else text.split(" ").size }
    val said = cues.take(up).sumOf(words) + if (lit < 0) (words(cues[up]) + 1) / 2 else maxOf(1, lit + 1)
    return starts.indexOfLast { it < said }
}

private val Glide = tween<Float>(780, easing = FastOutSlowInEasing)
private val Pop = CubicBezierEasing(0.34f, 1.5f, 0.64f, 1f)
private val RingInk = Color(0xFFFFD363)

/**
 * June's pictures over the stage while she talks them through, as desktop/StageSlides.qml: the one her words are on fills it,
 * and she looks on from a corner, HER being the stage behind with her FACE at that place and size, in pixels. FRAME has the
 * shared rules say where a picture of some size stands, in dp.
 */
@Composable
internal fun StageSlides(
    slides: List<Slide>, at: Int, files: JSONArray, moving: Boolean, her: GraphicsLayer, face: Offset, tall: Float,
    frame: suspend (JSONObject, Double, Double, Double, Double) -> JSONObject?, modifier: Modifier,
    /** How large the words under it are, and what draws a job card of Workshop Radio's so many dp wide. */
    lettering: Float = 0f, head: Float = 0f, ticket: @Composable (JSONObject, Float) -> Unit = { _, _ -> },
) {
    val pictures = LocalPictures.current
    val set = remember(files.toString()) { List(files.length()) { files.getJSONObject(it) }.map { Previewing(it.optString("preview", "file"), it.getString("path"), it.optString("name").ifEmpty { "picture" }) } }
    val tickets = remember(files.toString()) { List(files.length()) { files.getJSONObject(it).optJSONObject("ticket") } }
    val images = remember(set) { mutableStateMapOf<Int, Pair<ImageBitmap, ImageBitmap>>() }
    // All of them before their words come round.
    LaunchedEffect(set, slides.map { it.file }) {
        for (file in slides.map { it.file }.filter { it in set.indices }.distinct()) if (file !in images) {
            if (tickets[file] != null) continue
            val image = pictures?.attachments?.image(set[file].path) ?: continue
            images[file] = image to withContext(Dispatchers.Default) { image.asAndroidBitmap().let { Bitmap.createScaledBitmap(it, 14, maxOf(1, 14 * it.height / it.width), true) }.asImageBitmap() }
        }
    }
    val slide = slides.getOrNull(at)
    // A photo of a throwback may be out of reach by then, and June keeps the stage.
    val on = slide != null && slide.file in set.indices && (slide.file in images || !set[slide.file].path.startsWith("media/"))
    val shown by animateFloatAsState(if (on) 1f else 0f, if (moving) tween(260) else snap(), label = "slides")
    // The one up now, over the one before it while it comes in.
    var stack by remember(set) { mutableStateOf(emptyList<Slide>()) }
    var place by remember { mutableStateOf<JSONObject?>(null) }
    LaunchedEffect(slide, on) { if (on) stack = (if (stack.lastOrNull()?.file == slide.file) stack.dropLast(1) else stack.takeLast(1)) + slide }
    if (shown == 0f && !on) return
    BoxWithConstraints(modifier.graphicsLayer { alpha = shown }.clipToBounds()) {
        val w = maxWidth
        val h = maxHeight
        stack.forEachIndexed { i, one ->
            key(one.file) {
                val name = set[one.file].name
                val card = tickets[one.file]
                if (card != null) HeldUp(name, w.value, h.value, lettering, head, card.optJSONObject("tone"), { if (i == stack.lastIndex) place = it }) { wide -> ticket(card, wide) }
                else {
                val enter = remember { Animatable(if (moving && i > 0) 1f else 0f) }
                LaunchedEffect(Unit) { enter.animateTo(0f, tween(420, easing = LinearOutSlowInEasing)); if (stack.lastOrNull()?.file == one.file) stack = stack.takeLast(1) }
                Card(one, images[one.file], moving, { pw, ph -> frame(one.raw, pw, ph, w.value.toDouble(), h.value.toDouble()).also { if (i == stack.lastIndex) place = it } },
                    Modifier.fillMaxSize().graphicsLayer { translationX = enter.value * size.width }.semantics { contentDescription = name }.clickable(onClickLabel = "Open") { pictures?.open?.invoke(set, one.file) })
                }
            }
        }
        // June, looking on: on the radio in a frame of the story's own colour.
        val framed = stack.lastOrNull()?.let { tickets[it.file]?.optJSONObject("tone") }?.let { remember(it.toString()) { Livery(it) } }
        place?.optJSONObject("corner")?.let { spot ->
            val x by animateFloatAsState(spot.getDouble("x").toFloat(), if (moving) tween(420, easing = Pop) else snap(), label = "x")
            val y by animateFloatAsState(spot.getDouble("y").toFloat(), if (moving) tween(420, easing = Pop) else snap(), label = "y")
            Box(Modifier.offset(x.dp, y.dp).size(spot.getDouble("w").dp, spot.getDouble("h").dp).graphicsLayer { rotationZ = if (x < w.value / 2) -2.5f else 2.5f; val near = 0.6f + 0.4f * shown; scaleX = near; scaleY = near }.then(if (framed == null) Modifier else Modifier.background(Style.ink).padding(2.dp).background(framed.pop).padding(3.dp)).background(Style.ink).padding(3.dp)) {
                Canvas(Modifier.fillMaxSize().clipToBounds()) {
                    // Her crown may be past the top of the stage, where there is nothing to see.
                    val near = size.width / (tall * 1.9f)
                    withTransform({ scale(near, near, Offset.Zero); translate(tall * 0.95f - face.x, minOf(0f, tall - face.y)) }) { drawLayer(her) }
                }
            }
        }
    }
}

/** A job card of Workshop Radio's on a stage W by H dp, held up under the corner June looks on from (PLACED), clear of words LETTERING high. */
@Composable
private fun HeldUp(name: String, w: Float, h: Float, lettering: Float, head: Float, tone: JSONObject?, placed: (JSONObject) -> Unit, card: @Composable (Float) -> Unit) {
    val her = minOf(150f, minOf(w, h) * 0.25f).coerceAtLeast(76f)
    // Where the stage is too low for them both, as with the phone on its side, she leaves it to the card.
    val foot = LocalFoot.current
    val low = h - foot.value - lettering * 3.1f - 24 - head - her * 0.72f < 130
    LaunchedEffect(w, h, head, low) { placed(if (low) JSONObject() else JSONObject().put("corner", JSONObject().put("x", w - her - 14.0).put("y", 14.0 + head).put("w", her.toDouble()).put("h", her * 1.08))) }
    val colours = remember(tone?.toString()) { Livery(tone) }
    Canvas(Modifier.fillMaxSize()) { ground(colours, density) }
    Box(Modifier.fillMaxSize().padding(top = (if (low) 10 + head else 14 + head + her * 0.72f).dp, bottom = foot + (lettering * 3.1f + 10).dp).semantics { contentDescription = name }, contentAlignment = Alignment.Center) {
        // On a short stage, with the keyboard up or files waiting, the whole card is smaller rather than cut off.
        Box(Modifier.layout { measurable, room ->
            val it = measurable.measure(room.copy(minHeight = 0, maxHeight = androidx.compose.ui.unit.Constraints.Infinity))
            val by = minOf(1f, room.maxHeight.toFloat() / it.height.coerceAtLeast(1))
            layout((it.width * by).toInt(), (it.height * by).toInt()) { it.placeWithLayer(0, 0) { scaleX = by; scaleY = by; transformOrigin = androidx.compose.ui.graphics.TransformOrigin(0f, 0f) } }
        }) { card(minOf(w * 0.88f, 460f)) }
    }
}

/** One picture as ONE has it: moved in on, ringed or whole, over its own colours. */
@Composable
private fun Card(one: Slide, image: Pair<ImageBitmap, ImageBitmap>?, moving: Boolean, frame: suspend (Double, Double) -> JSONObject?, modifier: Modifier) {
    var from by remember { mutableStateOf<FloatArray?>(null) }
    var to by remember { mutableStateOf<FloatArray?>(null) }
    var made by remember { mutableStateOf<JSONObject?>(null) }
    val glide = remember { Animatable(1f) }
    val drift = remember { Animatable(1f) }
    val ring = remember { Animatable(0f) }
    fun now(): FloatArray? { val b = to ?: return null; val a = from ?: b; return FloatArray(4) { a[it] + (b[it] - a[it]) * glide.value } }
    LaunchedEffect(one, image) {
        val picture = image?.first ?: return@LaunchedEffect
        val next = frame(picture.width.toDouble(), picture.height.toDouble()) ?: return@LaunchedEffect
        val place = floatArrayOf(next.getDouble("x").toFloat(), next.getDouble("y").toFloat(), next.getDouble("w").toFloat(), next.getDouble("h").toFloat())
        val before = now()
        ring.snapTo(0f); drift.snapTo(1f)
        from = before; to = place; made = next
        glide.snapTo(if (before == null || !moving) 1f else 0f)
        if (!moving) { ring.snapTo(1f); return@LaunchedEffect }
        // It never quite stands still.
        launch { drift.animateTo(1.045f, tween(12000, easing = LinearOutSlowInEasing)) }
        launch { delay(620); ring.animateTo(1f, tween(480, easing = FastOutSlowInEasing)) }
        glide.animateTo(1f, Glide)
    }
    Box(modifier.background(Color(0xFF17131D))) {
        if (image == null) return@Box
        androidx.compose.foundation.Image(image.second, null, Modifier.fillMaxSize(), alpha = 0.42f, contentScale = ContentScale.Crop)
        Canvas(Modifier.fillMaxSize().graphicsLayer {
            val part = made?.optJSONObject("part")
            transformOrigin = if (part == null) TransformOrigin(0.5f, 0.4f) else TransformOrigin(((part.getDouble("x") + part.getDouble("w") / 2) * density / size.width).toFloat(), ((part.getDouble("y") + part.getDouble("h") / 2) * density / size.height).toFloat())
            scaleX = drift.value; scaleY = drift.value
        }) {
            val (x, y, w, h) = now()?.map { it * density } ?: return@Canvas
            drawRect(Style.ink, Offset(x - 3 * density, y - 3 * density), Size(w + 6 * density, h + 6 * density))
            withTransform({ translate(x, y); scale(w / image.first.width, h / image.first.height, Offset.Zero) }) { drawImage(image.first, filterQuality = androidx.compose.ui.graphics.FilterQuality.Medium) }
            val line = made?.optJSONArray("loop") ?: return@Canvas
            val drawn = kotlin.math.ceil(line.length() * ring.value).toInt()
            if (drawn < 2) return@Canvas
            val path = Path()
            for (i in 0 until drawn) line.getJSONArray(i).let { p -> val px = p.getDouble(0).toFloat() * density; val py = p.getDouble(1).toFloat() * density; if (i == 0) path.moveTo(px, py) else path.lineTo(px, py) }
            drawPath(path, Style.ink.copy(alpha = 0.7f), style = Stroke(8 * density, cap = StrokeCap.Round, join = StrokeJoin.Round))
            drawPath(path, RingInk, style = Stroke(4.5f * density, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
    }
}
