#version 440
// Bake with qsb --qt6 -o clanker-eye.frag.qsb clanker-eye.frag.
// A clanker's eye, drawn live over its drawing: dark glass, a light on it, and the lid (clanker-life.mjs). Lengths are in the
// eye opening's half width; the item reaches 1.5 of them each way, for the light it throws while it speaks.
layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 colour;
layout(std140, binding = 0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    vec4 light;
    vec4 opening; // its height and tilt; then the glass's middle
    vec4 eye; // x, y, wide, tall
    vec4 shape; // lid, arc, spiral (0 or 1), spin
    float glass; // the glass's radius
    float level; // how loud it speaks
    float bare; // 1 where the drawing has a lid of its own to cover
};

void main() {
    vec2 p = (qt_TexCoord0 * 2.0 - 1.0) * 1.5;
    float c = cos(opening.y), s = sin(opening.y);
    vec2 turned = vec2(p.x * c + p.y * s, -p.x * s + p.y * c);
    float out_ = length(turned / vec2(1.0, opening.x));
    float inside = 1.0 - smoothstep(0.955, 0.985, out_);
    vec2 q = p - opening.zw;
    float r = length(q) / glass;
    vec2 at = q - eye.xy * glass;

    // How far a spot is from the light's edge, in each shape.
    vec2 ab = 0.47 * (1.0 + 0.1 * level) * eye.zw;
    float k = length(at / ab);
    float d = k * (k - 1.0) / max(length(at / (ab * ab)), 1e-4);
    float x = clamp(at.x, -0.55, 0.55);
    float bow = 0.86 * x * x - 0.22;
    float smile = length(vec2(at.x - x, (at.y - bow) / sqrt(1.0 + 2.96 * x * x))) - 0.082;
    d = mix(d, smile, shape.y);
    float a = atan(at.y, at.x) / 6.2831853, far = length(at);
    float coil = abs(fract(far / 0.21 - a - shape.w) - 0.5) * 0.21;
    float spiral = max(0.105 - coil - 0.062, far - 0.46);
    spiral = min(spiral, far - 0.07);
    d = mix(d, spiral, shape.z);

    float open = (1.0 - shape.y) * (1.0 - shape.z) * smoothstep(0.1, 0.8, eye.w);
    vec3 dark = mix(vec3(0.150, 0.154, 0.180), vec3(0.105, 0.112, 0.122), smoothstep(0.2, 1.0, r));
    // Light run through the glass, and a little up from its lower edge.
    vec3 lens = dark + light.rgb * (0.10 + 0.50 * open) * (1.0 - 0.25 * r) + light.rgb * 0.10 * smoothstep(0.75, 0.97, r) * smoothstep(-0.2, 0.8, q.y / glass);
    lens += light.rgb * exp(-max(d, 0.0) / 0.075) * (0.55 + 0.25 * level);
    lens = mix(lens, mix(vec3(1.0), light.rgb, 0.10), 1.0 - smoothstep(-0.055, 0.045, d));
    float lensOn = 1.0 - smoothstep(0.965, 1.0, r);
    vec3 recess = mix(vec3(0.075, 0.085, 0.085), vec3(0.03, 0.035, 0.03), smoothstep(0.93, 1.0, out_));
    vec3 seen = mix(recess, lens, lensOn);
    float cover = max(lensOn, bare);

    // The lid: a gray plate down over the opening, slanted as drawn, with its shadow under it.
    float edge = mix(-1.15, 1.15, shape.x) + 0.19 * p.x;
    float lid = shape.x < 0.01 ? 0.0 : 1.0 - smoothstep(-0.012, 0.012, p.y - edge);
    seen *= shape.x < 0.01 ? 1.0 : mix(0.55, 1.0, smoothstep(0.0, 0.09, p.y - edge));
    vec3 plate = mix(vec3(0.205), vec3(0.262), smoothstep(-1.0, 0.4, p.y)) + 0.16 * (1.0 - smoothstep(0.0, 0.035, edge - p.y));
    seen = mix(seen, plate, lid);
    cover = max(cover, lid) * inside;

    // What it throws on its own rim while it speaks.
    float bloom = level * 0.42 * exp(-max(out_ - 0.9, 0.0) * 5.0) * (1.0 - smoothstep(1.2, 1.5, out_)) * (1.0 - inside);
    colour = qt_Opacity * (vec4(seen, 1.0) * cover + vec4(light.rgb * bloom, bloom * 0.5) * (1.0 - cover));
}
