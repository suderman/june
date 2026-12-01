#version 440
// Bake with qsb --qt6 -o foreground-desk.frag.qsb foreground-desk.frag.
layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 colour;
layout(std140, binding = 0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    vec4 roomGrade;
    float gradeAmount;
};
layout(binding = 1) uniform sampler2D source;

void main() {
    // Crop off the 16 clear rows. Clamp to solid texel centres to keep filtering inside the crop.
    float y = clamp(16.0 + qt_TexCoord0.y * 192.0, 16.5, 207.5) / 208.0;
    vec4 texel = texture(source, vec2(qt_TexCoord0.x, y));
    vec3 grade = mix(vec3(1.0), roomGrade.rgb, gradeAmount);
    colour = qt_Opacity * vec4(texel.rgb * grade, texel.a);
}
