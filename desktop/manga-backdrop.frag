#version 440
layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 colour;
layout(std140, binding = 0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    vec4 printGrade;
    float gradeAmount;
};
layout(binding = 1) uniform sampler2D source;
void main() {
    vec4 texel = texture(source, qt_TexCoord0);
    vec3 grade = mix(vec3(1.0), printGrade.rgb, gradeAmount);
    colour = qt_Opacity * vec4(texel.rgb * grade, texel.a);
}
