package net.suderman.june

import android.graphics.RuntimeShader
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.rotate
import kotlin.math.PI
import org.json.JSONObject

/** desktop/clanker-eye.frag in Android's shading language: `origin` is the opening's middle and `unit` its half width, in pixels. */
private const val EYE = """
uniform float2 origin; uniform float unit; uniform float alpha;
uniform float3 light; uniform float4 opening; uniform float4 eye; uniform float4 shape;
uniform float glass; uniform float level; uniform float bare;
half4 main(float2 at_) {
    float2 p = (at_ - origin) / unit;
    float c = cos(opening.y), s = sin(opening.y);
    float2 turned = float2(p.x * c + p.y * s, -p.x * s + p.y * c);
    float out_ = length(turned / float2(1.0, opening.x));
    float inside = 1.0 - smoothstep(0.955, 0.985, out_);
    float2 q = p - opening.zw;
    float r = length(q) / glass;
    float2 at = q - eye.xy * glass;

    // How far a spot is from the light's edge, in each shape.
    float2 ab = 0.47 * (1.0 + 0.1 * level) * eye.zw;
    float k = length(at / ab);
    float d = k * (k - 1.0) / max(length(at / (ab * ab)), 1e-4);
    float x = clamp(at.x, -0.55, 0.55);
    float bow = 0.86 * x * x - 0.22;
    float smile = length(float2(at.x - x, (at.y - bow) / sqrt(1.0 + 2.96 * x * x))) - 0.082;
    d = mix(d, smile, shape.y);
    float a = atan(at.y, at.x) / 6.2831853, far = length(at);
    float coil = abs(fract(far / 0.21 - a - shape.w) - 0.5) * 0.21;
    float spiral = max(0.105 - coil - 0.062, far - 0.46);
    spiral = min(spiral, far - 0.07);
    d = mix(d, spiral, shape.z);

    float open = (1.0 - shape.y) * (1.0 - shape.z) * smoothstep(0.1, 0.8, eye.w);
    float3 dark = mix(float3(0.150, 0.154, 0.180), float3(0.105, 0.112, 0.122), smoothstep(0.2, 1.0, r));
    // Light run through the glass, and a little up from its lower edge.
    float3 lens = dark + light * (0.10 + 0.50 * open) * (1.0 - 0.25 * r) + light * 0.10 * smoothstep(0.75, 0.97, r) * smoothstep(-0.2, 0.8, q.y / glass);
    lens += light * exp(-max(d, 0.0) / 0.075) * (0.55 + 0.25 * level);
    lens = mix(lens, mix(float3(1.0), light, 0.10), 1.0 - smoothstep(-0.055, 0.045, d));
    float lensOn = 1.0 - smoothstep(0.965, 1.0, r);
    float3 recess = mix(float3(0.075, 0.085, 0.085), float3(0.03, 0.035, 0.03), smoothstep(0.93, 1.0, out_));
    float3 seen = mix(recess, lens, lensOn);
    float cover = max(lensOn, bare);

    // The lid: a gray plate down over the opening, slanted as drawn, with its shadow under it.
    float edge = mix(-1.15, 1.15, shape.x) + 0.19 * p.x;
    float lid = shape.x < 0.01 ? 0.0 : 1.0 - smoothstep(-0.012, 0.012, p.y - edge);
    seen *= shape.x < 0.01 ? 1.0 : mix(0.55, 1.0, smoothstep(0.0, 0.09, p.y - edge));
    float3 plate = mix(float3(0.205), float3(0.262), smoothstep(-1.0, 0.4, p.y)) + 0.16 * (1.0 - smoothstep(0.0, 0.035, edge - p.y));
    seen = mix(seen, plate, lid);
    cover = max(cover, lid) * inside;

    // What it throws on its own rim while it speaks.
    float bloom = level * 0.42 * exp(-max(out_ - 0.9, 0.0) * 5.0) * (1.0 - smoothstep(1.2, 1.5, out_)) * (1.0 - inside);
    return half4(alpha * (float4(seen, 1.0) * cover + float4(light * bloom, bloom) * (1.0 - cover)));
}
"""

/** desktop/clanker-hover.frag likewise: `origin` is the disc's middle and `unit` its half width. */
private const val HOVER = """
uniform float2 origin; uniform float unit; uniform float alpha;
uniform float3 light; uniform float time; uniform float thrust; uniform float flat_;
half4 main(float2 at_) {
    float2 p = (at_ - origin) / unit;
    float reach = 1.15 + 0.55 * thrust;
    float down = p.y / reach;
    // The column: as wide as the disc, drawn in a little as it falls, soft at its sides and gone before the floor.
    float wide = mix(0.93, 0.62, clamp(down, 0.0, 1.0));
    float across = abs(p.x) / wide;
    float side = exp(-across * across * 2.2) * (1.0 - smoothstep(0.75, 1.5, across));
    float fall = smoothstep(-0.10, 0.10, p.y) * exp(-max(down, 0.0) * 2.4) * (1.0 - smoothstep(0.55, 1.0, down));
    float ripple = 1.0 + 0.10 * sin(p.x * 9.0 + 1.7 * sin(time * 1.3)) * sin(p.x * 5.0 - time * 1.9);
    float a = 0.62 * side * fall * ripple;
    // Rings of it, falling and fading.
    for (int i = 0; i < 3; i++) {
        float s = fract(float(i) / 3.0 + time * 0.36);
        float w = mix(0.90, 0.58, s);
        float k = length(float2(p.x, (p.y - s * reach) / (flat_ * 1.25)) / w);
        float d = abs(k - 1.0) * w * mix(1.0, 0.35, clamp(abs(p.y - s * reach) / (flat_ * w), 0.0, 1.0));
        a += 0.26 * exp(-d * d / 0.011) * smoothstep(0.0, 0.12, s) * (1.0 - s) * (1.0 - s);
    }
    // And its shine round the disc itself.
    float halo = length(float2(p.x, p.y / 0.42) / 1.25);
    a += 0.30 * exp(-halo * halo * 2.6);
    a = clamp(a * thrust, 0.0, 1.0);
    float3 lit = mix(light, float3(1.0), 0.35 * a);
    // Android holds a colour to its alpha, so what adds light here is the blend it is drawn with.
    return half4(alpha * float4(lit * a, a));
}
"""

/** A round of every state's habits, as the shared rules sample them (desktop/clanker-life.mjs `track`, by android/js/living.mjs `habits`). */
internal object Habits {
    private const val PARTS = 8
    @Volatile private var tracks = mapOf<String, FloatArray>()
    private var loop = 16f
    private var rate = 20f

    val known get() = tracks.isNotEmpty()
    fun learn(spec: JSONObject) {
        loop = spec.getDouble("loop").toFloat(); rate = spec.getDouble("rate").toFloat()
        val states = spec.getJSONObject("states")
        tracks = states.keys().asSequence().associateWith { state -> states.getJSONArray(state).let { list -> FloatArray(list.length()) { list.getDouble(it).toFloat() } } }
    }

    /** Fill OUT with what MOOD's eye and hover do at TIME: x, y, wide, tall, lid, arc, spin, thrust. */
    fun at(mood: String, time: Float, out: FloatArray): Boolean {
        val track = tracks[mood] ?: return false
        val spot = (time.mod(loop) * rate).coerceIn(0f, track.size / PARTS - 1.001f)
        val i = spot.toInt()
        for (n in 0 until PARTS) out[n] = track[i * PARTS + n].let { it + (track[(i + 1) * PARTS + n] - it) * (spot - i) }
        return true
    }
}

/** What is live in a clanker's drawing, as desktop/ClankerLight.qml: its eye, and the light it hovers on. SPEC is living.mjs `lit`. */
internal class ClankerLight(spec: JSONObject) {
    private val mood: String = spec.getString("mood")
    private val bare = if (spec.getString("state") == "sheepish") 1f else 0f
    private val light = Style.color(spec.getString("light"))
    private val glass = spec.optJSONArray("glass")?.let { list -> FloatArray(list.length()) { list.getDouble(it).toFloat() } }
    private val disc = spec.optJSONArray("disc")?.let { list -> FloatArray(list.length()) { list.getDouble(it).toFloat() } }
    private val now = FloatArray(8)
    private val eye = RuntimeShader(EYE)
    private val hover = RuntimeShader(HOVER)
    val seesLive get() = glass != null && Habits.known

    /** The light it hovers on, before its drawing WIDE pixels across with its corner at AT; TIME 0 stands still. */
    fun DrawScope.under(at: Offset, wide: Float, time: Float, alpha: Float = 1f) {
        val d = disc ?: return
        if (!Habits.at(mood, time, now)) return
        val middle = at + Offset(d[0], d[1]) * wide
        val half = d[2] * wide
        hover.setFloatUniform("origin", middle.x, middle.y); hover.setFloatUniform("unit", half); hover.setFloatUniform("alpha", alpha)
        hover.setFloatUniform("light", light.red, light.green, light.blue)
        hover.setFloatUniform("time", time); hover.setFloatUniform("thrust", now[7]); hover.setFloatUniform("flat_", d[3] / d[2])
        rotate(d[4], middle) { drawRect(ShaderBrush(hover), middle + Offset(-1.6f, -0.6f) * half, Size(3.2f, 2.8f) * half, blendMode = BlendMode.Screen) }
    }

    /** Its eye, over the same drawing; LEVEL is how loud it speaks. */
    fun DrawScope.over(at: Offset, wide: Float, time: Float, level: Float) {
        val g = glass ?: return
        if (!Habits.at(mood, time, now)) return
        val middle = at + Offset(g[0], g[1]) * wide
        val half = g[2] * wide
        eye.setFloatUniform("origin", middle.x, middle.y); eye.setFloatUniform("unit", half); eye.setFloatUniform("alpha", 1f)
        eye.setFloatUniform("light", light.red, light.green, light.blue)
        eye.setFloatUniform("opening", g[3] / g[2], g[4] * PI.toFloat() / 180, (g[5] - g[0]) / g[2], (g[6] - g[1]) / g[2])
        eye.setFloatUniform("eye", now[0], now[1], now[2], now[3])
        eye.setFloatUniform("shape", now[4], now[5], if (mood == "dizzy") 1f else 0f, now[6])
        eye.setFloatUniform("glass", g[7] / g[2]); eye.setFloatUniform("level", level); eye.setFloatUniform("bare", bare)
        drawRect(ShaderBrush(eye), middle - Offset(1.5f, 1.5f) * half, Size(3f, 3f) * half)
    }
}
