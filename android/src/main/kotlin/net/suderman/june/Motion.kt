package net.suderman.june

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.lazy.LazyItemScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.PI
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The small motions the boards share, as the desktop's (Jon, 2027-01-01): badges that arrive, rows that make room, a stamp, words that
 * leave the box. With the system's animations off, what is asked for is simply there.
 */

/** Past the end a little and back. */
internal val OutBack = CubicBezierEasing(0.34f, 1.56f, 0.64f, 1f)

/** Whether things move: the system's animations are on, and the page is the one on show. */
@Composable
internal fun moves(): Boolean = remember { android.animation.ValueAnimator.areAnimatorsEnabled() } && LocalMotionActive.current

/**
 * A count or a mark, as desktop/Badge.qml: a new one pops in, a changed one thumps, one that goes shrinks away first. Empty or "0" is none.
 * One that was there when its page opened is just there.
 */
@Composable
internal fun Badge(text: String, colour: Color, shape: Shape, style: TextStyle, modifier: Modifier = Modifier, inner: Modifier = Modifier.padding(horizontal = 5.dp)) {
    val moving = moves()
    val want = if (text == "0") "" else text
    var held by remember { mutableStateOf(want) }
    val size = remember { Animatable(if (want.isEmpty()) 0f else 1f) }
    LaunchedEffect(want) {
        if (want == held && size.targetValue == (if (want.isEmpty()) 0f else 1f)) return@LaunchedEffect
        val was = held
        if (!moving) { held = want; size.snapTo(if (want.isEmpty()) 0f else 1f); return@LaunchedEffect }
        if (want.isEmpty()) { size.animateTo(0f, tween(180, easing = FastOutLinearInEasing)); held = ""; return@LaunchedEffect }
        held = want
        if (was.isEmpty()) { size.snapTo(0f); size.animateTo(1f, tween(420, 90, OutBack)) }
        else { if (was != want) size.snapTo(1.4f); size.animateTo(1f, tween(320, easing = OutBack)) }
    }
    if (held.isNotEmpty()) Text(held, modifier.graphicsLayer { scaleX = size.value.coerceAtLeast(0f); scaleY = scaleX }.background(colour, shape).then(inner), style = style, maxLines = 1, softWrap = false)
}

/** A row of a lazy list that glides to its new place when the list changes, and comes and goes without fading. A rule, which can be seen through, goes under the cards (zIndex). */
internal fun LazyItemScope.settles(): Modifier = Modifier.animateItem(fadeInSpec = null, placementSpec = tween(300, easing = FastOutSlowInEasing), fadeOutSpec = null)

/** A row of a pad, keyed by what it shows, that glides to its new place among the others. */
@Composable
internal fun Modifier.glides(): Modifier {
    val moving = moves()
    val scope = rememberCoroutineScope()
    val off = remember { mutableFloatStateOf(0f) }
    val at = remember { floatArrayOf(Float.NaN) }
    val run = remember { arrayOfNulls<Job>(1) }
    return onPlaced { c ->
        val now = c.positionInParent().y
        val was = at[0]
        at[0] = now
        if (!moving || was.isNaN() || was == now) return@onPlaced
        // Before it is drawn at the new place, it is put back at the old one.
        off.floatValue += was - now
        run[0]?.cancel()
        run[0] = scope.launch { Animatable(off.floatValue).animateTo(0f, tween(300, easing = FastOutSlowInEasing)) { off.floatValue = value } }
    }.graphicsLayer { translationY = off.floatValue }
}

/** An empty list's clanker, as desktop/Dozing.qml: awake when its page opens, it nods off, and a few Zs rise before all is still. */
@Composable
internal fun Dozing(words: String, colours: Colours, modifier: Modifier = Modifier, size: Int = 34) {
    val p = LocalPalette.current
    val moving = moves()
    if (p.console) { Text(words, modifier, style = p.type.lettering.copy(color = p.muted)); return }
    var asleep by remember { mutableStateOf(!moving) }
    val sleep = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        if (!moving) return@LaunchedEffect
        delay(900); asleep = true
        delay(900); sleep.animateTo(1f, tween(9000, easing = LinearEasing))
    }
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        Box {
            Clanker("other", colours, size, claws = false, mood = if (asleep) "rest" else "work")
            if (sleep.value > 0f && sleep.value < 1f) for (i in 0 until 5) Text(
                if (i % 2 == 0) "z" else "Z", Modifier.align(Alignment.TopEnd).graphicsLayer {
                    val t = ((sleep.value * 9000 - i * 1500) / 2600).coerceIn(0f, 1f)
                    alpha = if (t <= 0f || t >= 1f) 0f else minOf(1f, 3 * (1 - t))
                    translationX = (4 + 6 * t + 3 * sin(t * 2 * PI.toFloat())).dp.toPx(); translationY = (-20 * t).dp.toPx()
                },
                style = p.type.lettering.copy(color = p.muted, fontSize = 12.sp),
            )
        }
        Text(words, style = p.type.lettering.copy(color = p.muted))
    }
}

/** How long Done & next waits, so the stamp is seen to land. */
internal const val STAMP_MS = 620L

/** DONE, thumped on the sheet when its task is done while it is on show (THUMPS counts up), and gone again. */
@Composable
internal fun DoneStamp(thumps: Int, modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    val moving = moves()
    val size = remember { Animatable(0f) }
    LaunchedEffect(thumps) {
        if (thumps == 0 || !moving) return@LaunchedEffect
        size.snapTo(3.6f); size.animateTo(1.7f, tween(130, easing = FastOutLinearInEasing))
        delay(1500); size.animateTo(0f, tween(180, easing = FastOutLinearInEasing))
    }
    if (size.value > 0f) Box(modifier.graphicsLayer { scaleX = size.value; scaleY = size.value }) {
        Stamp("DONE", p.tone("DONE"), Modifier.background(p.surface.copy(alpha = 0.9f), RoundedCornerShape(3.dp)), tilt = -9f, big = true)
    }
}

/** What the user just sent, on its way (desktop/SentBalloon.qml). */
internal object SentWords {
    var count by mutableIntStateOf(0); private set
    var words by mutableStateOf(""); private set
    var up by mutableStateOf(false)
    fun go(text: String) { if (text.isBlank() || text.startsWith("/") || !android.animation.ValueAnimator.areAnimatorsEnabled()) return; words = text.trim(); up = true; count++ }
}

/** The words leave the message box under this as the user's balloon, float over it until June has heard them, and go up to her. It takes no room. */
@Composable
internal fun SentBalloon() {
    val p = LocalPalette.current
    val seen = remember { intArrayOf(SentWords.count) }
    val t = remember { Animatable(0f) }
    val out = remember { Animatable(1f) }
    LaunchedEffect(SentWords.count) {
        if (SentWords.count == seen[0]) return@LaunchedEffect
        seen[0] = SentWords.count
        try {
            out.snapTo(1f); t.snapTo(0f)
            t.animateTo(1f, tween(420, easing = OutBack))
            delay(1500)
            out.animateTo(0f, tween(180, easing = FastOutLinearInEasing))
        } finally { SentWords.up = false }
    }
    if (!SentWords.up) return
    Box(Modifier.fillMaxWidth().height(0.dp).wrapContentSize(Alignment.BottomEnd, unbounded = true)) {
        Text(
            SentWords.words,
            Modifier.graphicsLayer {
                transformOrigin = TransformOrigin(1f, 1f)
                translationY = (54 - 120 * t.value).dp.toPx()
                scaleX = out.value; scaleY = out.value
            }.widthIn(max = 290.dp).background(p.noteFill, RoundedCornerShape(16.dp)).border(1.5.dp, p.noteLine, RoundedCornerShape(16.dp)).padding(horizontal = 14.dp, vertical = 9.dp),
            style = p.type.body.copy(color = p.noteInk), maxLines = 4, overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * Who on the floor is where: the heads on the patrol rail and the clankers on the cards, by who each is. When a new card asks for the user,
 * its clanker leaves the rail and flies down to it (desktop AgentsBoard.qml), and comes up again on the rail.
 */
internal class Patrol {
    val heads = HashMap<String, LayoutCoordinates>()
    val cards = HashMap<String, LayoutCoordinates>()
    /** On the way, and how far (0 to 1). */
    val away = mutableStateMapOf<String, Animatable<Float, androidx.compose.animation.core.AnimationVector1D>>()
    private var seen: Set<String>? = null

    /** Who of NOW is new since the last time. */
    fun fresh(now: Set<String>): Set<String> { val was = seen; seen = now; return if (was == null) emptySet() else now - was }

    companion object {
        /** A card's clanker, as the rail names it (board.mjs railView). */
        fun figure(need: org.json.JSONObject): String = need.optString("task").let { if (it.isNotEmpty()) "task|$it" else "session|" + need.optString("key").removePrefix("blocked|") }
    }
}

/** The ones on the way, over the floor whose place is ROOT. */
@Composable
internal fun Messengers(patrol: Patrol, needs: List<org.json.JSONObject>, colours: Colours, root: () -> LayoutCoordinates?) {
    val moving = moves()
    val scope = rememberCoroutineScope()
    LaunchedEffect(needs, moving) {
        val fresh = patrol.fresh(needs.map { Patrol.figure(it) }.toSet())
        if (!moving) return@LaunchedEffect
        for (f in fresh) scope.launch {
            // Its card may still be on its way into the list; one out of sight calls nobody.
            var tries = 0
            while (patrol.cards[f]?.isAttached != true && tries++ < 12) delay(16)
            if (patrol.cards[f]?.isAttached != true || patrol.heads[f]?.isAttached != true || f in patrol.away) return@launch
            val t = Animatable(0f)
            patrol.away[f] = t
            try { t.animateTo(1f, tween(860, easing = FastOutSlowInEasing)) } finally { patrol.away.remove(f) }
        }
    }
    for (n in needs) {
        val f = Patrol.figure(n)
        val t = patrol.away[f] ?: continue
        androidx.compose.runtime.key(f) {
            val from = remember { root()?.let { r -> patrol.heads[f]?.takeIf { it.isAttached }?.let { r.localPositionOf(it, Offset.Zero) } } }
            var last by remember { mutableStateOf(from) }
            if (from != null) Box(Modifier.offset {
                val now = t.value
                val to = root()?.takeIf { it.isAttached }?.let { r -> patrol.cards[f]?.takeIf { it.isAttached }?.let { r.localPositionOf(it, Offset.Zero) } } ?: last ?: from
                // A little out to the side and round.
                val swing = sin(now * PI.toFloat()) * 26.dp.toPx()
                IntOffset((from.x + (to.x - from.x) * now + swing).roundToInt(), (from.y + (to.y - from.y) * now).roundToInt())
            }.graphicsLayer { rotationZ = sin(t.value * PI.toFloat()) * 10f }) { Clanker(n.optString("harness"), colours, 38, mood = "alert") }
        }
    }
}
