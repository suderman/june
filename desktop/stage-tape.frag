#version 440
// The living comic's picture while its tape runs to another scene (StageTape.qml): it rolls past twice, squiggling, its rows
// torn and snowed under where the heads lose them, and stands still again. `way` is -1 back and 1 on; `roll` goes 0 to 1.
// Bake with qsb --qt6 -o stage-tape.frag.qsb stage-tape.frag.
// The phone's copy is TAPE in Tape.kt.
layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 fragColor;
layout(std140, binding = 0) uniform buf { mat4 qt_Matrix; float qt_Opacity; float roll; float way; vec2 size; };
layout(binding = 1) uniform sampler2D source;
float hash(vec2 p) { p = fract(p * vec2(0.1031, 0.1130)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 97.31); }
void main() {
    vec2 uv = qt_TexCoord0;
    float on = smoothstep(0.0, 0.1, roll) * (1.0 - smoothstep(0.74, 1.0, roll));
    float run = way * roll * roll * (3.0 - 2.0 * roll);
    float beat = floor(roll * 26.0);
    float row = floor(uv.y * size.y / 3.0);
    float shift = 0.030 * sin(uv.y * 21.0 + run * 55.0) + 0.014 * sin(uv.y * 67.0 - run * 90.0) + 0.012 * (hash(vec2(row, beat)) - 0.5);
    float torn = 0.0;
    for (int i = 0; i < 3; i++) {
        float d = uv.y - fract(float(i) * 0.37 + 0.1 + run * (2.3 + float(i) * 0.7));
        torn += exp(-d * d * 700.0);
    }
    shift += torn * 0.22 * (hash(vec2(row, beat + 7.0)) - 0.35) * way;
    float x = clamp(uv.x + shift * on, 0.001, 0.999);
    float y = uv.y - run * 2.0;
    float seam = fract(y);
    y = seam;
    float bleed = 0.007 * on;
    vec3 c = vec3(texture(source, vec2(min(x + bleed, 0.999), y)).r, texture(source, vec2(x, y)).g, texture(source, vec2(max(x - bleed, 0.001), y)).b);
    c = mix(c, vec3(dot(c, vec3(0.3, 0.59, 0.11))) * vec3(0.96, 1.0, 1.05), 0.5 * on);
    c *= 1.0 - on * 0.16 * step(0.5, fract(uv.y * size.y / 4.0));
    c *= 1.0 - on * (1.0 - smoothstep(0.0, 0.05, min(seam, 1.0 - seam))) * 0.85;
    float snow = step(0.62, hash(vec2(floor(uv.x * size.x / 11.0 + beat * 3.0), row))) * clamp(torn, 0.0, 1.0);
    c = mix(c, vec3(0.95), snow * on * 0.8);
    fragColor = vec4(c, 1.0) * qt_Opacity;
}
