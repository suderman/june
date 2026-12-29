#version 440
// Bake with qsb --qt6 -o clanker-hover.frag.qsb clanker-hover.frag.
// The light a clanker hovers on: a soft glow from under its disc, with slow rings falling through it. The disc's middle is
// the middle of the item's top half; lengths are in its half width, and the item reaches 1.6 of them each way across, 0.6 up and 2.2 down.
layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 colour;
layout(std140, binding = 0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    vec4 light;
    float time;
    float thrust;
    float flat_; // the disc's height for its width
};

void main() {
    vec2 p = vec2((qt_TexCoord0.x * 2.0 - 1.0) * 1.6, qt_TexCoord0.y * 2.8 - 0.6);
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
        float k = length(vec2(p.x, (p.y - s * reach) / (flat_ * 1.25)) / w);
        float d = abs(k - 1.0) * w * mix(1.0, 0.35, clamp(abs(p.y - s * reach) / (flat_ * w), 0.0, 1.0));
        a += 0.26 * exp(-d * d / 0.011) * smoothstep(0.0, 0.12, s) * (1.0 - s) * (1.0 - s);
    }
    // And its shine round the disc itself.
    float halo = length(vec2(p.x, p.y / 0.42) / 1.25);
    a += 0.30 * exp(-halo * halo * 2.6);
    a = clamp(a * thrust, 0.0, 1.0);
    vec3 lit = mix(light.rgb, vec3(1.0), 0.35 * a);
    // Part of it adds to what is behind, as light does.
    colour = qt_Opacity * vec4(lit * a, a * 0.5);
}
