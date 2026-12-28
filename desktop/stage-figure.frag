#version 440
// Bake with qsb --qt6 -o stage-figure.frag.qsb stage-figure.frag.
// June's still with her cels laid on it, bent a little: `motion` says how much of each spot follows her head (red), sways
// as hair (green) and rises with a breath (blue). All offsets are in the figure's own pixels, `size`.
layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 colour;
layout(std140, binding = 0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    vec2 size;
    vec2 pivot;
    vec2 headShift;
    float headAngle;
    float breath;
    float sway;
    float drift;
};
layout(binding = 1) uniform sampler2D source;
layout(binding = 2) uniform sampler2D motion;

void main() {
    vec3 m = texture(motion, qt_TexCoord0).rgb;
    vec2 p = qt_TexCoord0 * size;
    // Hair follows late and travels down its length.
    p.x -= m.g * (sway + drift * sin(6.2831853 * (qt_TexCoord0.y * 1.7 - 0.15 * qt_TexCoord0.x) + drift));
    p.y += breath * m.b;
    p -= headShift * m.r;
    float a = -headAngle * m.r;
    vec2 q = p - pivot;
    p = pivot + vec2(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a));
    colour = texture(source, p / size) * qt_Opacity;
}
