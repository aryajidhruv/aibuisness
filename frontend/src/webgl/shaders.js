export const vertexShader = /* glsl */ `
  uniform float uBend;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec3 p = position;
    p.z -= p.x * p.x * uBend;          // bend toward the edges
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`

// RGB split + vertical stretch scale with scroll velocity; off-centre cards (uDim) darken and soften.
export const fragmentShader = /* glsl */ `
  uniform sampler2D tMap;
  uniform float uVel;
  uniform float uDim;
  uniform float uAlpha;
  varying vec2 vUv;

  vec3 split(vec2 uv) {
    float o = uVel * 0.014;
    return vec3(texture2D(tMap, uv + vec2(0.0, o)).r, texture2D(tMap, uv).g, texture2D(tMap, uv - vec2(0.0, o)).b);
  }
  void main() {
    vec2 uv = vUv;
    uv.y = (uv.y - 0.5) * (1.0 - min(abs(uVel) * 0.06, 0.14)) + 0.5;
    float r = uDim * 0.006;
    vec3 c = split(uv) * 0.4;
    c += split(uv + vec2(r, 0.0)) * 0.15 + split(uv - vec2(r, 0.0)) * 0.15;
    c += split(uv + vec2(0.0, r)) * 0.15 + split(uv - vec2(0.0, r)) * 0.15;
    c *= mix(1.0, 0.3, uDim);
    gl_FragColor = vec4(c, uAlpha);
    #include <colorspace_fragment>
  }
`
