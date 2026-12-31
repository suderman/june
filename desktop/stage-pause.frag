#version 440
// Radio June's picture or a replay's while it is paused (StagePause.qml), as a video recorder holds a tape: `source` is a still, and stays
// one. Only the tracking moves over it, in three narrow ragged bands that wander, and a sliver along the foot, whose rows
// are pulled aside and streaked. Nothing in them flashes: every change is eased, and they never cover much of the picture.
// Bake with qsb --qt6 -o stage-pause.frag.qsb stage-pause.frag.
// The phone's copy is PAUSE in Tape.kt.
layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 fragColor;
layout(std140, binding = 0) uniform buf { mat4 qt_Matrix; float qt_Opacity; float time; vec2 size; float span; };
layout(binding = 1) uniform sampler2D source;
float hash(vec2 p) { p = fract(p * vec2(0.1031, 0.1130)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 97.31); }
float noise(float x, float seed) { float i = floor(x), f = x - i; return mix(hash(vec2(i, seed)), hash(vec2(i + 1.0, seed)), f * f * (3.0 - 2.0 * f)); }
void main() {
    vec2 uv = qt_TexCoord0;
    float y = uv.y * size.y;
    float row = floor(y / 2.0);
    float torn = 0.0;
    float shift = 0.0;
    for (int i = 0; i < 4; i++) {
        float n = float(i);
        float at = i == 3 ? size.y : span * (0.15 + 0.25 * n + 0.030 * sin(time * (0.37 + 0.08 * n) + n * 2.1) + 0.008 * sin(time * (1.9 + 0.5 * n) + n * 4.0));
        float reach = clamp(size.y * 0.016, 4.0, 13.0) * (0.7 + 0.8 * noise(time * 0.8, 40.0 + n));
        float in_ = 1.0 - smoothstep(0.55, 1.0, abs(y - at) / reach + 0.5 * (noise(time * 3.0, row + 300.0 * n) - 0.5));
        float pull = 0.6 * sin(y * 0.16 + time * (4.0 + n) + n * 2.0) + 1.5 * (noise(time * 5.0, row + 700.0 + 300.0 * n) - 0.5);
        shift += in_ * pull * min(0.035, 22.0 / size.x);
        torn = max(torn, in_);
    }
    float x = uv.x + shift;
    float bleed = 0.0012 + 0.004 * torn;
    vec3 c = vec3(texture(source, vec2(clamp(x + bleed, 0.001, 0.999), uv.y)).r, texture(source, vec2(clamp(x, 0.001, 0.999), uv.y)).g, texture(source, vec2(clamp(x - bleed, 0.001, 0.999), uv.y)).b);
    // The held picture is a little washed out and lined, always the same.
    c = mix(c, vec3(dot(c, vec3(0.3, 0.59, 0.11))) * vec3(0.96, 1.0, 1.05), 0.22 + 0.4 * torn);
    c *= 1.0 - 0.07 * step(0.5, fract(y / 4.0));
    float streak = smoothstep(0.56, 0.8, noise(uv.x * size.x / 26.0 + time * (5.0 + 4.0 * hash(vec2(row, 5.0))) + 90.0 * hash(vec2(row, 9.0)), row));
    c = mix(c, vec3(0.9, 0.92, 0.95), torn * (0.14 + 0.62 * streak));
    fragColor = vec4(c, 1.0) * qt_Opacity;
}
