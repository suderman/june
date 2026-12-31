#version 440
// The static as Radio June is tuned in (StageStatic.qml): grey snow, fine enough that nothing larger than a speck flickers.
// As `amount` goes from 1 to 0 the picture behind comes through it, some rows sooner than others.
// Bake with qsb --qt6 -o stage-static.frag.qsb stage-static.frag.
// The phone's copy is STATIC in Tape.kt.
layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 fragColor;
layout(std140, binding = 0) uniform buf { mat4 qt_Matrix; float qt_Opacity; float time; float amount; vec2 size; };
float hash(vec2 p) { p = fract(p * vec2(0.1031, 0.1130)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 97.31); }
void main() {
    vec2 p = qt_TexCoord0 * size;
    float beat = mod(floor(time * 20.0 + 0.5), 97.0);
    vec2 cell = floor(p / vec2(3.0, 2.0));
    float speck = hash(cell + vec2(beat * 17.0, beat * 31.0));
    float roll = 0.86 + 0.14 * sin(p.y / size.y * 11.0 - time * 5.0);
    float grey = mix(0.06, 0.82, speck * speck) * roll;
    float holds = hash(vec2(floor(p.y / 6.0), beat + 3.0));
    float on = step(hash(cell.yx + vec2(beat * 13.0, beat * 7.0)), amount * 1.5 - 0.5 * holds);
    fragColor = vec4(vec3(0.97, 1.0, 1.04) * grey * on, on) * qt_Opacity;
}
