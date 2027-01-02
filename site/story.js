// The film of the landing page. The scroll moves its time: messages pile up, the coconut lands on them, the phone stands up,
// its widgets lift and turn, and an agent makes a new one. Everything is drawn here with WebGL2 and no library.
// The captions and the widgets are plain HTML in index.html. Without WebGL2, and with reduced motion, index.html shows pictures.
// Units are those of the film (a phone is 3.4 high), z is up, and the camera looks from -y. Times are seconds of the film.

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, k) => a + (b - a) * k;
const seg = (t, a, b) => (t - a) / (b - a);
const ease = (x) => { x = clamp(x); return x * x * x * (x * (6 * x - 15) + 10); };
const back = (x, s = 1.1) => { x = clamp(x) - 1; return 1 + (s + 1) * x ** 3 + s * x * x; };
const rad = (d) => d * Math.PI / 180;
// A curve through keys [time, [values]], smooth and with no overshoot.
const track = (keys) => {
  const n = keys.length, size = keys[0][1].length, h = keys.slice(1).map((k, i) => k[0] - keys[i][0]);
  const d = h.map((w, i) => keys[i][1].map((v, c) => (keys[i + 1][1][c] - v) / w));
  const m = keys.map((_, i) => d[0].map((_, c) => {
    if (!i || i === n - 1 || d[i - 1][c] * d[i][c] <= 0) return 0;
    const a = 2 * h[i] + h[i - 1], b = h[i] + 2 * h[i - 1];
    return (a + b) / (a / d[i - 1][c] + b / d[i][c]);
  }));
  return (t) => {
    if (t <= keys[0][0]) return keys[0][1];
    if (t >= keys[n - 1][0]) return keys[n - 1][1];
    let i = n - 2;
    while (keys[i][0] > t) i--;
    const s = (t - keys[i][0]) / h[i], r = 1 - s, out = new Array(size);
    for (let c = 0; c < size; c++) {
      out[c] = (1 + 2 * s) * r * r * keys[i][1][c] + s * r * r * h[i] * m[i][c]
        + s * s * (3 - 2 * s) * keys[i + 1][1][c] - s * s * r * h[i] * m[i + 1][c];
    }
    return out;
  };
};

// ---- turns, as [x, y, z, w]
const axis = (x, y, z, a) => { const s = Math.sin(a / 2); return [x * s, y * s, z * s, Math.cos(a / 2)]; };
const mul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const turn = (q, v) => {
  const [x, y, z, w] = q, a = 2 * (y * v[2] - z * v[1]), b = 2 * (z * v[0] - x * v[2]), c = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * a + y * c - z * b, v[1] + w * b + z * a - x * c, v[2] + w * c + x * b - y * a];
};
const euler = (x, y, z) => mul(axis(0, 0, 1, z), mul(axis(0, 1, 0, y), axis(1, 0, 0, x)));
const on = (base, p, q) => ({ p: turn(base.q, p).map((v, i) => v + base.p[i]), q: mul(base.q, q) });
const linear = (hex) => [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; });
const srgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

// ---- times and places
const HIT = 7.6, GONE = 9.3, STAND = [9.95, 11.05], WAKE = 10.75, TYPE = 21.3, CARD = 23.55, END = 26.8;
const TOP = .3, R = 1.1;                                           // height of the round stands, radius of the coconut
const PHONE = { w: 1.62, h: 3.416, d: .17, r: .262, sw: 1.53, sh: 3.326 };
// The three widgets that lift: place on the screen in its pixels (1206 x 2622), when they come up, turn and go down, and to where.
const LIFTS = [
  { px: [79, 270, 1049, 492], up: 14.75, turn: 15.35, down: 16.35, lift: 1.6, to: [0, -.13], side: '#14392d' },
  { px: [636, 872, 492, 492], up: 16.55, turn: 17.05, down: 17.85, lift: 2.1, to: [-.11, .30], side: '#0c3840' },
  { px: [79, 1474, 1049, 492], up: 18.05, turn: 18.6, down: 19.6, lift: 1.6, to: [0, .74], side: '#1a2a63' },
  { px: [79, 872, 492, 492], up: 1e9, turn: 1e9, down: 1e9, lift: 0, to: [0, 0], side: '#3a1c08' },
];

// ---------------------------------------------------------------- shaders
// Light: one wide sun with soft shadows (wider the further the shadow falls), a pale sky, and less sky in the gaps of the pile.
const LIGHT = `
uniform sampler2D uShade, uHigh;
uniform mat4 uLamp;
uniform vec3 uSunDir, uSunX, uSunY, uSun, uSky, uAir, uEye;
uniform vec4 uHighBox, uBall; // the coconut: its middle and its radius, 0 when it is not there
uniform vec2 uLampSize;
uniform float uSeed;
const mat2 GOLD = mat2(-.7374, .6755, -.6755, -.7374);
float shadow(vec3 P, vec3 N, float spin) {
  vec3 q = (uLamp * vec4(P + N * .012, 1.)).xyz * .5 + .5;
  if (min(q.x, q.y) < .01 || max(q.x, q.y) > .99 || q.z > 1.) return 1.;
  float size = .5 / uLampSize.x, sum = 0., hits = 0., lit = 0.;
  vec2 lean = vec2(dot(N, uSunX), dot(N, uSunY)) / (size * uLampSize.y * max(dot(N, uSunDir), .2)), d = vec2(cos(spin), sin(spin)), o;
  for (int i = 0; i < 9; i++) {
    d = GOLD * d; o = d * sqrt((float(i) + .5) / 9.) * .5 * size;
    float gap = q.z + dot(lean, o) - textureLod(uShade, q.xy + o, 0.).r;
    if (gap * uLampSize.y > .035) { sum += gap; hits += 1.; }
  }
  if (hits < .5) return 1.;
  float wide = clamp(sum / hits * uLampSize.y * .2126, .012, .8) * size;
  for (int i = 0; i < 16; i++) {
    d = GOLD * d; o = d * sqrt((float(i) + .5) / 16.) * wide;
    lit += step(q.z + dot(lean, o) - .024 / uLampSize.y, textureLod(uShade, q.xy + o, 0.).r);
  }
  return lit / 16.;
}
float high(vec2 p, float lod) { // 0 outside the map
  vec2 u = (p - uHighBox.xy) * uHighBox.z, e = smoothstep(.5, .45, abs(u));
  return textureLod(uHigh, u + .5, lod).r * uHighBox.w * e.x * e.y;
}
float sky(vec3 P, vec3 N, float spin) {
  float dark = 0., step1 = .07 + .05 * fract(spin * 1.7);
  vec2 d = vec2(cos(spin / 6.), sin(spin / 6.));
  for (int i = 0; i < 6; i++) {
    float top = 0., r = step1;
    for (int k = 0; k < 4; k++) {
      float rise = high(P.xy + N.xy * .03 + d * r, float(k)) - P.z - .015;
      top = max(top, rise / r * exp(-max(rise - .35, 0.) * 1.3));
      r *= 2.1;
    }
    dark += top * top / (1. + top * top) * clamp(N.z + dot(N.xy, d), 0., 1.4);
    d = mat2(.5, .866, -.866, .5) * d;
  }
  vec3 b = (uBall.xyz - P) / max(uBall.w, 1e-4);
  return clamp(1. - dark / 6., .06, 1.) * (1. - pow(clamp(.5 * (dot(N, b) + 1.) / dot(b, b), 0., 1.), 1.5));
}
// What a flat glass shows: the backdrop, and the coconut in front of it.
vec3 mirror(vec3 P, vec3 d) {
  vec3 b = uBall.xyz - P;
  float ahead = dot(b, d), miss = sqrt(max(dot(b, b) - ahead * ahead, 0.)) / max(uBall.w, 1e-4);
  return ahead > 0. ? mix(uAir, uAir * vec3(.3, .17, .1) * (.15 + .85 * miss * miss), smoothstep(1.16, .84, miss)) : uAir;
}
// What a shiny face sees: the backdrop, the stand below, one big soft lamp and the sun.
vec3 room(vec3 d, float soft) {
  vec3 c = mix(uSky * vec3(1.5, 1.25, .95), uAir, smoothstep(-.3, .3, d.z));
  float lamp = dot(d, normalize(vec3(.5, -.46, .73)));
  return c + uSun * (2.6 * smoothstep(.9 - soft, .97 + soft * .03, lamp) + 1.3 * smoothstep(.93 - soft, 1., dot(d, uSunDir)));
}
vec3 code(vec3 c) { c = clamp(c, 0., 1.); return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c)); }
vec3 decode(vec3 c) { return mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c)); }
float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715))) + uSeed); }
`;
const HEAD = '#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\n';
const TURN = 'vec3 turn(vec4 q, vec3 v) { return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v); }\n';

// A box with round corners and a soft edge. One mesh serves each size: the vertices hold directions, the numbers come with each box.
const SLAB_V = HEAD + TURN + `
layout(location = 0) in vec4 aCorner; // which corner, and the direction from it
layout(location = 1) in vec4 aEdge;   // the soft edge (cos, sin), front or back half, face: 1 front, -1 back, 0 side
layout(location = 2) in vec3 iPlace;
layout(location = 3) in vec4 iTurn;
layout(location = 4) in vec4 iSize;   // half width, half height, half depth, corner
layout(location = 5) in vec4 iFront;  // where its picture is
layout(location = 6) in vec4 iBack;
layout(location = 7) in vec4 iSide;   // color of the side, soft edge
uniform mat4 uSee;
out vec3 vP, vN, vSide;
out vec2 vUV;
out float vFace;
void main() {
  float b = iSide.w, r = iSize.w;
  vec3 p = vec3(aCorner.xy * (iSize.xy - r) + aCorner.zw * (r - b + b * aEdge.x), aEdge.z * (iSize.z - b) + b * aEdge.y);
  vec3 n = aEdge.w == 0. ? vec3(aCorner.zw * aEdge.x, aEdge.y) : vec3(0., 0., aEdge.w);
  vec2 uv = p.xy / iSize.xy * .5;
  vUV = aEdge.w < 0. ? iBack.xy + (.5 + uv) * iBack.zw : iFront.xy + vec2(.5 + uv.x, .5 - uv.y) * iFront.zw;
  vP = iPlace + turn(iTurn, p); vN = turn(iTurn, n); vSide = iSide.rgb; vFace = aEdge.w;
  gl_Position = uSee * vec4(vP, 1.);
}`;
const SLAB_F = HEAD + LIGHT + `
in vec3 vP, vN, vSide;
in vec2 vUV;
in float vFace;
uniform sampler2D uPicture;
uniform vec4 uKind;  // picture, shine, metal, glow
uniform vec3 uGlass; // blur of the picture, place of the band of light, how awake
out vec4 color;
void main() {
  vec3 N = normalize(vN), V = normalize(uEye - vP), base = vSide;
  bool face = abs(vFace) > .5;
  if (face && uKind.x > .5) base = texture(uPicture, vUV, uGlass.x).rgb;
  float spin = grain(gl_FragCoord.xy) * 6.2832, sun = dot(N, uSunDir), glow = face ? uKind.w : 0.;
  vec3 c = vec3(0.);
  if (glow < .99) {
    float open = sky(vP, N, spin);
    c = base * (1. - uKind.z) * (uSun * max(sun, 0.) * (sun > 0. ? shadow(vP, N, spin) : 0.) + uSky * open * (.86 + .14 * N.z));
    float edge = pow(1. - clamp(dot(N, V), 0., 1.), 5.);
    vec3 way = reflect(-V, N), shine = (face && uKind.y > .9 ? mirror(vP, way) : room(way, uKind.y > .9 ? .03 : .3)) * (.35 + .65 * open);
    c += shine * mix(vec3(uKind.y * (.035 + .6 * edge)), base, uKind.z);
  }
  c = mix(c, base, glow);
  if (uGlass.z >= 0. && face) {
    float d = (vUV.x + (1. - vUV.y) * .55 - uGlass.y) / .17;
    c = base * uGlass.z + vec3(.8, 1., .97) * exp(-d * d) * .1 + mirror(vP, reflect(-V, N)) * .045 * (1. - .8 * uGlass.z);
  }
  color = vec4(code(c) + (grain(gl_FragCoord.yx) - .5) / 255., 1.);
}`;
const DEPTH_F = HEAD + 'void main() {}';
const HIGH_F = HEAD + 'in vec3 vP;\nuniform float uTall;\nout vec4 color;\nvoid main() { if (vP.z > uTall) discard; color = vec4(max(vP.z / uTall, 0.)); }';

// The coconut: a shell with three eyes, and its fibres.
const SHELL_V = HEAD + TURN + `
layout(location = 0) in vec3 aPlace;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aColor; // and how much it shines
uniform mat4 uSee;
uniform vec4 uTurn;
uniform vec3 uPlace, uScale;
out vec3 vP, vN, vSide, vAt;
out float vFace;
void main() {
  vP = uPlace + turn(uTurn, aPlace) * uScale; vN = turn(uTurn, aNormal) / uScale; vSide = aColor.rgb; vFace = aColor.a; vAt = aPlace;
  gl_Position = uSee * vec4(vP, 1.);
}`;
const SHELL_F = HEAD + TURN + LIGHT + `
in vec3 vP, vN, vSide, vAt;
in float vFace;
uniform vec4 uTurn;
out vec4 color;
float rand(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float noise(vec3 p) {
  vec3 i = floor(p), f = p - i, o = vec3(0., 1., 0.);
  f *= f * (3. - 2. * f);
  return mix(mix(mix(rand(i), rand(i + o.yxx), f.x), mix(rand(i + o.xyx), rand(i + o.yyx), f.x), f.y),
    mix(mix(rand(i + o.xxy), rand(i + o.yxy), f.x), mix(rand(i + o.xyy), rand(i + 1.), f.x), f.y), f.z);
}
float bark(vec3 p) { return noise(p * 9.) * .35 + noise(p * 21.) * .35 + noise(p * 44.) * .3; }
void main() {
  vec3 N = normalize(vN), V = normalize(uEye - vP), base = vSide, e = vec3(.012, 0., 0.);
  if (vFace < .5) { // pores and bumps
    float h = bark(vAt);
    vec3 g = turn(uTurn, vec3(bark(vAt + e), bark(vAt + e.yxz), bark(vAt + e.yzx)) - h) / e.x;
    N = normalize(N - .035 * (g - N * dot(g, N))); base *= mix(.62, 1.12, smoothstep(.28, .66, h));
  }
  float spin = grain(gl_FragCoord.xy) * 6.2832, sun = dot(N, uSunDir);
  vec3 c = base * (uSun * max(sun, 0.) * (sun > 0. ? shadow(vP, N, spin) : 0.) + uSky * (.8 + .2 * N.z));
  if (vFace > .5) {
    float edge = pow(1. - clamp(dot(N, V), 0., 1.), 4.);
    vec3 way = reflect(-V, N);
    c += mix(uSky, uAir, smoothstep(-.2, .5, way.z)) * (.006 + .25 * edge) + uSun * .15 * pow(max(dot(way, normalize(vec3(.06, -.62, .78))), 0.), 14.);
  }
  color = vec4(code(c), 1.);
}`;
const HAIR_V = HEAD + TURN + LIGHT + `
layout(location = 0) in vec2 aAlong;  // along the fibre 0-1, side -1 or 1
layout(location = 1) in vec4 aRoot;   // direction of the root, radius there
layout(location = 2) in vec4 aWay;    // which way it runs, radius at its tip
layout(location = 3) in vec4 aShape;  // length, curl, lift, half width
layout(location = 4) in vec3 aColor;
uniform mat4 uSee;
uniform vec4 uTurn;
uniform vec3 uPlace, uScale;
uniform float uDot;                   // size of a pixel at a distance of 1
out vec3 vColor;
void main() {
  float u = aAlong.x;
  vec3 s = cross(aRoot.xyz, aWay.xyz), c = normalize(aRoot.xyz + aWay.xyz * aShape.x * u + s * aShape.y * u * u);
  vec3 P = uPlace + turn(uTurn, c * (mix(aRoot.w, aWay.w, u) + .004 + aShape.z * u * u)) * uScale;
  vec3 N = turn(uTurn, c), T = turn(uTurn, normalize(aWay.xyz + s * 2. * aShape.y * u)), V = uEye - P;
  float far = length(V), w = max(aShape.w * (1. - .75 * u), .45 * uDot * far);
  V /= far;
  P += normalize(cross(T, V)) * w * aAlong.y;
  float sun = clamp(dot(N, uSunDir) * .85 + .15, 0., 1.);
  vec3 H = normalize(uSunDir + V);
  float glint = pow(max(1. - dot(T, H) * dot(T, H), 0.), 30.) * .12;
  float lit = sun > 0. ? shadow(P + N * .05, N, fract(dot(aRoot.xyz, vec3(12.9, 78.2, 37.7)) + uSeed) * 6.28) : 0.;
  vColor = aColor * vec3(.93, 1., 1.07) * (uSun * sun * lit + uSky * (.9 + .1 * N.z)) * mix(.45, 1.12, u) + uSun * glint * sun * lit * u;
  gl_Position = uSee * vec4(P, 1.);
}`;
const HAIR_F = HEAD + LIGHT + 'in vec3 vColor;\nout vec4 color;\nvoid main() { color = vec4(code(vColor), 1.); }';

// The ground: the colors of the page with the shadows on them, so nobody sees where the picture ends.
const GROUND_V = HEAD + `
out vec2 vAt;
void main() { vAt = vec2(float((gl_VertexID & 1) << 2), float((gl_VertexID & 2) << 1)) - 1.; gl_Position = vec4(vAt, .99999, 1.); }`;
const GROUND_F = HEAD + LIGHT + `
in vec2 vAt;
uniform vec3 uTopColor, uLowColor;
uniform mat3 uRay;
out vec4 color;
void main() {
  vec3 c = mix(uLowColor, uTopColor, vAt.y * .5 + .5), d = uRay * vec3(vAt, 1.);
  float far = -uEye.z / d.z;
  if (d.z < 0. && far < 60.) {
    vec3 P = uEye + d * far, N = vec3(0., 0., 1.);
    float sun = uSunDir.z, lit = mix(1., shadow(P, N, grain(gl_FragCoord.xy) * 6.2832), smoothstep(4.5, 3., distance(P.xy, uHighBox.xy)));
    vec3 full = uSun * sun + uSky;
    c = code(decode(c) * (uSun * sun * lit + uSky * sky(P, N, grain(gl_FragCoord.yx) * 6.2832)) / full);
  }
  color = vec4(c + (grain(gl_FragCoord.yx) - .5) / 255., 1.);
}`;
// One frame more in the sum of frames, or (uPart below 1) the sum as a picture.
const SUM_F = HEAD + LIGHT + `
in vec2 vAt;
uniform sampler2D uPicture;
uniform float uPart;
out vec4 color;
void main() { color = texture(uPicture, vAt * .5 + .5) * uPart + (uPart < 1. ? (grain(gl_FragCoord.xy) - .5) / 255. : 0.); }`;


// ---------------------------------------------------------------- shapes
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v) => { const n = Math.sqrt(dot(v, v)) || 1; return [v[0] / n, v[1] / n, v[2] / n]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dice = (seed) => () => { // the same numbers on each visit
  seed = (seed + 0x6D2B79F5) | 0;
  let h = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  h = (h + Math.imul(h ^ (h >>> 7), 61 | h)) ^ h;
  return ((h ^ (h >>> 14)) >>> 0) / 4294967296;
};

// A box with round corners: n steps around each corner, b steps across the soft edge.
const boxShape = (n, b) => {
  const data = [], index = [], ring = 4 * (n + 1), way = [];
  for (let c = 0; c < 4; c++) for (let i = 0; i <= n; i++) {
    const a = (c + i / n) * Math.PI / 2;
    way.push([[1, -1, -1, 1][c], [1, 1, -1, -1][c], Math.cos(a), Math.sin(a)]);
  }
  for (const half of [-1, 1]) for (let k = 0; k <= b; k++) {
    const a = (half < 0 ? b - k : k) / b * Math.PI / 2;
    for (const d of way) data.push(...d, Math.cos(a), half * Math.sin(a), half, 0);
  }
  for (let r = 0; r < 2 * b + 1; r++) for (let i = 0; i < ring; i++) {
    const a = r * ring + i, c = r * ring + (i + 1) % ring;
    index.push(a, c, a + ring, c, c + ring, a + ring);
  }
  for (const face of [-1, 1]) {
    const first = data.length / 8;
    data.push(0, 0, 0, 0, 0, face, face, face);
    for (const d of way) data.push(...d, 0, face, face, face);
    for (let i = 0; i < ring; i++) {
      const a = first + 1 + i, c = first + 1 + (i + 1) % ring;
      index.push(first, face > 0 ? a : c, face > 0 ? c : a);
    }
  }
  return { data: new Float32Array(data), index: new Uint16Array(index) };
};

const noise = (x, y, z) => {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), f = [x - i, y - j, z - k].map((v) => v * v * (3 - 2 * v));
  const at = (a, b, c) => {
    let h = Math.imul(i + a, 374761393) ^ Math.imul(j + b, 668265263) ^ Math.imul(k + c, 1440662683);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
  };
  const row = (b, c) => lerp(at(0, b, c), at(1, b, c), f[0]);
  return lerp(lerp(row(0, 0), row(1, 0), f[1]), lerp(row(0, 1), row(1, 1), f[1]), f[2]);
};

// The coconut looks along -y: a rough shell, a dent at each of its three eyes, and fibres that run from the face to the back.
const EYES = [[-.36, -.87, .20], [.36, -.87, .20], [0, -.90, -.40]].map(unit);
const near = (d) => EYES.map((e) => Math.acos(clamp(dot(d, e), -1, 1))), close = (d, a) => EYES.some((e) => dot(d, e) > Math.cos(a));
const husk = (d) => R * (1 + .035 * Math.abs(d[1]) + .018 * noise(d[0] * 3 + 9, d[1] * 3, d[2] * 3) + .010 * noise(d[0] * 11, d[1] * 11, d[2] * 11 + 5)
  - near(d).reduce((sum, a) => sum + .05 * Math.exp(-((a / .2) ** 4)), 0));
const ball = (data, index, lat, lon, place) => {
  const first = data.length / 10, at = [], ring = lon + 1;
  for (let i = 0; i <= lat; i++) for (let j = 0; j <= lon; j++) {
    const a = i / lat * Math.PI, b = j / lon * 2 * Math.PI;
    at.push(place([Math.sin(a) * Math.cos(b), -Math.cos(a), Math.sin(a) * Math.sin(b)]));
  }
  for (let i = 0; i <= lat; i++) for (let j = 0; j <= lon; j++) {
    const v = at[i * ring + j], lo = at[Math.max(i - 1, 0) * ring + j].p, hi = at[Math.min(i + 1, lat) * ring + j].p;
    const le = at[i * ring + (j + lon - 1) % lon].p, ri = at[i * ring + (j + 1) % lon].p;
    const n = v.n || unit(cross(hi.map((x, c) => x - lo[c]), ri.map((x, c) => x - le[c])));
    data.push(...v.p, ...(i && i < lat ? n : unit(v.n || v.d)), ...v.c);
  }
  for (let i = 0; i < lat; i++) for (let j = 0; j < lon; j++) {
    const a = first + i * ring + j;
    index.push(a, a + ring, a + 1, a + 1, a + ring, a + ring + 1);
  }
};
const coconutShape = (count) => {
  const data = [], index = [], deep = linear('#5b3218'), pale = linear('#a8703f'), ink = linear('#0d0704');
  ball(data, index, 72, 108, (d) => {
    const k = clamp(seg(Math.min(...near(d)), .46, .27));
    const r = husk(d);
    return { p: d.map((x) => x * r), d, c: [...deep.map((x, i) => lerp(x, pale[i], k)), 0] };
  });
  for (const e of EYES) {
    const x = unit(cross([0, 0, 1], e)), y = cross(e, x), r = husk(e) + .005;
    const to = (v) => e.map((w, i) => v[0] * x[i] + v[2] * y[i] - v[1] * w);
    ball(data, index, 20, 32, (d) => {
      const p = to([d[0] * .2585, d[1] * .0825, d[2] * .2585]), n = unit(to([d[0] / .2585, d[1] / .0825, d[2] / .2585]));
      return { p: p.map((v, i) => v + e[i] * r), n, d: n, c: [...ink, 1] };
    });
  }
  const roll = dice(7), bell = () => Math.sqrt(-2 * Math.log(1 - roll())) * Math.cos(2 * Math.PI * roll()), hair = [];
  const colors = ['#8d5a32', '#8d5a32', '#6d411f', '#6d411f', '#b98452'].map(linear);
  for (let k = 0; k < count; k++) {
    const z = roll() * 2 - 1, a = roll() * 2 * Math.PI, q = Math.sqrt(1 - z * z), d = [q * Math.cos(a), z, q * Math.sin(a)];
    const along = unit([-d[0] * d[1], 1 - d[1] * d[1], -d[2] * d[1]]), side = cross(d, along), lean = bell() * .3;
    const way = unit(along.map((v, i) => v + side[i] * lean)), s = cross(d, way);
    const long = lerp(.16, .42, roll()) * (d[1] < -.55 ? .7 : 1), wide = lerp(.003, .0066, roll());
    const lift = roll() * .055 + (roll() < .06 ? roll() * .1 : 0), curl = bell() * .1;
    const at = (u) => unit(d.map((v, i) => v + way[i] * long * u + s[i] * curl * u * u)), tip = at(1);
    if (close(d, .3) || close(tip, .26) || [.25, .5, .75].some((u) => close(at(u), .26))) continue;
    hair.push(...d, husk(d), ...way, husk(tip), long, curl, lift, wide, ...colors[Math.floor(roll() * 5)]);
  }
  return { data: new Float32Array(data), index: new Uint16Array(index), hair: new Float32Array(hair) };
};

// ---------------------------------------------------------------- the picture
const SUN = unit([-.55, -.62, 1.15]), SUN_X = unit(cross([0, 0, 1], SUN)), SUN_Y = cross(SUN, SUN_X);
const ITEM = 23; // numbers of one box: place, turn, size and corner, front picture, back picture, side color and soft edge
const engine = async (canvas, { shade, fibres, breathe }) => {
  const gl = canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: true, antialias: true, alpha: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  const program = (v, f) => {
    const p = gl.createProgram();
    for (const [kind, text] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) {
      const s = gl.createShader(kind);
      gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    return p;
  };
  const ready = (p) => {
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) + gl.getAttachedShaders(p).map((s) => gl.getShaderInfoLog(s)).join('\n'));
    const names = {};
    for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) {
      const u = gl.getActiveUniform(p, i);
      names[u.name] = { at: gl.getUniformLocation(p, u.name), type: u.type };
    }
    return { p, names };
  };
  const set = (program, values) => {
    for (const k in values) {
      const u = program.names[k], v = values[k];
      if (!u) continue;
      if (u.type === gl.FLOAT) gl.uniform1f(u.at, v);
      else if (u.type === gl.FLOAT_VEC2) gl.uniform2fv(u.at, v);
      else if (u.type === gl.FLOAT_VEC3) gl.uniform3fv(u.at, v);
      else if (u.type === gl.FLOAT_VEC4) gl.uniform4fv(u.at, v);
      else if (u.type === gl.FLOAT_MAT3) gl.uniformMatrix3fv(u.at, false, v);
      else if (u.type === gl.FLOAT_MAT4) gl.uniformMatrix4fv(u.at, false, v);
      else gl.uniform1i(u.at, v);
    }
  };
  const texts = { box: [SLAB_V, SLAB_F], boxDepth: [SLAB_V, DEPTH_F], boxHigh: [SLAB_V, HIGH_F], shell: [SHELL_V, SHELL_F], shellDepth: [SHELL_V, DEPTH_F],
    hair: [HAIR_V, HAIR_F], ground: [GROUND_V, GROUND_F], sum: [GROUND_V, SUM_F] };
  const made = Object.entries(texts).map(([k, t]) => [k, program(...t)]);
  await breathe(); // the graphics process makes the programs while this one makes the coconut
  const nut = coconutShape(fibres);
  await breathe();
  const P = Object.fromEntries(made.map(([k, p]) => [k, ready(p)]));

  const buffer = (data, kind = gl.ARRAY_BUFFER) => { const b = gl.createBuffer(); gl.bindBuffer(kind, b); gl.bufferData(kind, data, gl.STATIC_DRAW); return b; };
  const wire = (sizes, stride, at = 0, first = 0, each = 0) => sizes.forEach((n, i) => {
    gl.enableVertexAttribArray(first + i); gl.vertexAttribPointer(first + i, n, gl.FLOAT, false, stride * 4, at * 4); gl.vertexAttribDivisor(first + i, each);
    at += n;
  });
  // The boxes of a frame go into one buffer.
  const items = gl.createBuffer();
  const shape = ({ data, index }, sizes) => {
    const a = gl.createVertexArray(), stride = sizes.reduce((x, y) => x + y);
    gl.bindVertexArray(a); buffer(data); wire(sizes, stride); buffer(index, gl.ELEMENT_ARRAY_BUFFER); gl.bindVertexArray(null);
    return { a, n: index.length };
  };
  const boxes = { plank: shape(boxShape(4, 2), [4, 4]), fine: shape(boxShape(12, 4), [4, 4]), round: shape(boxShape(30, 5), [4, 4]) };
  const shell = shape(nut, [3, 3, 4]), hair = gl.createVertexArray(), strand = [];
  for (let i = 0; i < 5; i++) strand.push(i / 4, -1, i / 4, 1);
  gl.bindVertexArray(hair); buffer(new Float32Array(strand)); wire([2], 2); buffer(nut.hair); wire([4, 4, 4, 3], 15, 0, 1, 1); gl.bindVertexArray(null);
  const hairs = nut.hair.length / 15, empty = gl.createVertexArray();

  const texture = (unit, format, w, h, from, type, filter, levels = 1) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, levels, format, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter === gl.NEAREST ? filter : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };
  const target = (at, t) => {
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, at, gl.TEXTURE_2D, t, 0);
    return f;
  };
  const shadeMap = texture(0, gl.DEPTH_COMPONENT24, shade, shade, 0, 0, gl.NEAREST), shadeTo = target(gl.DEPTH_ATTACHMENT, shadeMap);
  gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
  // A picture from above: how high the scene is, in gray. Its smaller copies are the heights of wider places.
  const fine = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
  const HIGH = 256, highMap = texture(1, fine ? gl.R16F : gl.R8, HIGH, HIGH, 0, 0, gl.LINEAR_MIPMAP_LINEAR, 9), highTo = target(gl.COLOR_ATTACHMENT0, highMap);
  const highDepth = gl.createRenderbuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, highDepth); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, HIGH, HIGH);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, highDepth);
  const sharp = gl.getExtension('EXT_texture_filter_anisotropic');

  // A picture that a canvas paints. It can be painted again.
  const picture = (w, h) => {
    const t = texture(2, gl.SRGB8_ALPHA8, w, h, 0, 0, gl.LINEAR_MIPMAP_LINEAR, Math.floor(Math.log2(Math.max(w, h))) + 1);
    if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    return { t, w, h, load(from) {
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, t); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, from); gl.generateMipmap(gl.TEXTURE_2D);
    } };
  };

  let pack = new Float32Array(ITEM * 200), packed = null;
  gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE);
  // scene: groups of boxes { shape, items, picture, kind, glass }, nut { p, q, s }, view, lamp { at, half, up, down }, high { at, half, tall }, colors
  const draw = (scene) => {
    const { view, lamp, high, nut: coco } = scene, w = canvas.width, h = canvas.height;
    let count = 0;
    for (const g of scene.groups) count += g.items.length;
    if (count * ITEM > pack.length) pack = new Float32Array(count * ITEM * 2);
    let o = 0;
    for (const g of scene.groups) {
      g.at = o;
      for (const b of g.items) {
        pack.set(b.p, o); pack.set(b.q, o + 3); pack[o + 7] = b.w / 2; pack[o + 8] = b.h / 2; pack[o + 9] = b.d / 2; pack[o + 10] = b.r;
        pack.set(b.front || WHOLE, o + 11); pack.set(b.back || b.front || WHOLE, o + 15); pack.set(b.side, o + 19); pack[o + 22] = b.b;
        o += ITEM;
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, items);
    if (packed !== pack) { gl.bufferData(gl.ARRAY_BUFFER, pack.byteLength, gl.DYNAMIC_DRAW); packed = pack; }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, pack, 0, o);
    const drawBoxes = (prog, look) => {
      for (const g of scene.groups) {
        if (!g.items.length || (!look && g.noShade)) continue;
        if (look) {
          set(prog, { uKind: g.kind, uGlass: g.glass || NO_GLASS });
          if (g.picture) { gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, g.picture.t); }
        }
        gl.bindVertexArray(boxes[g.shape].a); gl.bindBuffer(gl.ARRAY_BUFFER, items); wire([3, 4, 4, 4, 4, 4], ITEM, g.at, 2, 1);
        gl.drawElementsInstanced(gl.TRIANGLES, boxes[g.shape].n, gl.UNSIGNED_SHORT, 0, g.items.length);
      }
    };
    const drawShell = (prog, see) => {
      if (!coco) return;
      gl.useProgram(prog.p); set(prog, { uSee: see, uTurn: coco.q, uPlace: coco.p, uScale: coco.s });
      gl.bindVertexArray(shell.a); gl.drawElements(gl.TRIANGLES, shell.n, gl.UNSIGNED_SHORT, 0);
    };

    // 1. What the sun sees.
    const range = lamp.up + lamp.down, row = (v, k, c) => [v[0] * k, v[1] * k, v[2] * k, c];
    const a = row(SUN_X, 1 / lamp.half, -dot(SUN_X, lamp.at) / lamp.half), b = row(SUN_Y, 1 / lamp.half, -dot(SUN_Y, lamp.at) / lamp.half);
    const c = row(SUN, -2 / range, 2 * (lamp.up + dot(SUN, lamp.at)) / range - 1);
    const uLamp = [a[0], b[0], c[0], 0, a[1], b[1], c[1], 0, a[2], b[2], c[2], 0, a[3], b[3], c[3], 1];
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadeTo); gl.viewport(0, 0, shade, shade); gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(P.boxDepth.p); set(P.boxDepth, { uSee: uLamp }); drawBoxes(P.boxDepth); drawShell(P.shellDepth, uLamp);

    // 2. How high the scene is.
    const k = 1 / high.half, uHighSee = [k, 0, 0, 0, 0, k, 0, 0, 0, 0, -2 / (high.tall + 1), 0, -high.at[0] * k, -high.at[1] * k, 1 - 2 / (high.tall + 1), 1];
    gl.bindFramebuffer(gl.FRAMEBUFFER, highTo); gl.viewport(0, 0, HIGH, HIGH); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(P.boxHigh.p); set(P.boxHigh, { uSee: uHighSee, uTall: high.tall }); drawBoxes(P.boxHigh);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, highMap); gl.generateMipmap(gl.TEXTURE_2D);

    // 3. What the reader sees. The target of the camera lands on the point (cx, cy) of the canvas; f pixels are one unit at a distance of 1.
    const q = mul(axis(0, 0, 1, rad(view.yaw)), axis(1, 0, 0, rad(90 - view.pitch))), X = turn(q, [1, 0, 0]), Y = turn(q, [0, 1, 0]), Z = turn(q, [0, 0, 1]);
    const eye = view.at.map((v, i) => v + Z[i] * view.far), n = .4, f = 90, A = 2 * view.f / w, B = 2 * view.f / h, ax = 1 - 2 * view.cx / w, by = 2 * view.cy / h - 1;
    const C = (f + n) / (n - f), E = 2 * f * n / (n - f), tx = -dot(X, eye), ty = -dot(Y, eye), tz = -dot(Z, eye), uSee = [];
    for (let i = 0; i < 3; i++) uSee.push(A * X[i] + ax * Z[i], B * Y[i] + by * Z[i], C * Z[i], -Z[i]);
    uSee.push(A * tx + ax * tz, B * ty + by * tz, C * tz + E, -tz);
    const uRay = [...X.map((v) => v / A), ...Y.map((v) => v / B), ...Z.map((v, i) => X[i] * ax / A + Y[i] * by / B - v)];
    const all = { uShade: 0, uHigh: 1, uPicture: 2, uLamp, uSunDir: SUN, uSunX: SUN_X, uSunY: SUN_Y, uSun: scene.sun, uSky: scene.sky, uAir: scene.air, uEye: eye, uBall: coco ? [...coco.p, R * 1.02] : [0, 0, -99, 0], uHighBox: [...high.at, .5 * k, high.tall],
      uLampSize: [lamp.half, range], uSeed: scene.seed || 0, uSee };
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h); gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(P.box.p); set(P.box, all); drawBoxes(P.box, true);
    if (coco) {
      gl.useProgram(P.shell.p); set(P.shell, all); drawShell(P.shell, uSee);
      gl.disable(gl.CULL_FACE); gl.useProgram(P.hair.p); set(P.hair, { ...all, uTurn: coco.q, uPlace: coco.p, uScale: coco.s, uDot: 1 / view.f });
      gl.bindVertexArray(hair); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 10, hairs); gl.enable(gl.CULL_FACE);
    }
    gl.depthFunc(gl.LEQUAL); gl.useProgram(P.ground.p); set(P.ground, { ...all, uTopColor: scene.top, uLowColor: scene.low, uRay });
    gl.bindVertexArray(empty); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null); gl.depthFunc(gl.LESS);
  };

  // A scene at rest: frame n joins the frames before it. Each one has another grain and moves by a part of a pixel, so shadows and edges get smooth.
  const deep = fine && (gl.getExtension('EXT_float_blend') && gl.getExtension('EXT_color_buffer_float') ? gl.RGBA32F : gl.RGBA16F);
  const halton = (n, base) => { let v = 0, k = 1; while (n) { k /= base; v += k * (n % base); n = Math.floor(n / base); } return v; };
  let one, all, allTo, size;
  const still = (scene, n) => {
    const w = canvas.width, h = canvas.height, { view } = scene;
    draw({ ...scene, seed: n * .618 % 1, view: n ? { ...view, cx: view.cx + halton(n, 2) - .5, cy: view.cy + halton(n, 3) - .5 } : view });
    if (size !== `${w} ${h}`) {
      if (one) { gl.deleteTexture(one); gl.deleteTexture(all); gl.deleteFramebuffer(allTo); }
      size = `${w} ${h}`; one = texture(2, gl.RGB8, w, h, 0, 0, gl.NEAREST); all = texture(2, deep, w, h, 0, 0, gl.NEAREST); allTo = target(gl.COLOR_ATTACHMENT0, all);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl.disable(gl.DEPTH_TEST); gl.useProgram(P.sum.p); gl.bindVertexArray(empty);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, one); gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, allTo);
    if (n) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); }
    set(P.sum, { uPicture: 2, uPart: 1 }); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindTexture(gl.TEXTURE_2D, all);
    set(P.sum, { uPart: 1 / (n + 1.0001) }); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null); gl.enable(gl.DEPTH_TEST);
  };
  return { gl, draw, picture, still: deep && still };
};
const WHOLE = [0, 0, 1, 1], NO_GLASS = [0, -9, -1];

// ---------------------------------------------------------------- what the canvas paints: messages, the Home Screen, widgets, the terminal
// t = terminal: title, then lines (> asks, . answers, ! needs you). w = window: title, heading, line, mark, badge. n = notification: sender, text.
const PAPERS = `t|Claude Code|>Fix the checkout bug|.Found it in 2 files|!Can I change both?
t|Codex|>Clean up billing|!Delete 40 files?
t|Claude Code|>Write the launch post|!Which title do you like?
n|Codex|I have a question
t|Claude Code|>Answer support|!Refund this customer?
w|Email|Re: Re: Re: quick sync|14 unread||14
t|Codex|>Run the tests|.211 passed, 1 failed|!Fix it and run again?
n|Claude Code|Waiting for your answer
w|Support|Where is my refund?|Waiting 3 hours|amber:Needs a reply|9
t|Claude Code|>Update the pricing page|!Is $29 right?
n|Calendar|Your call starts now
t|Codex|>Make the site faster|!Can I remove the video?
w|Payments|Card declined|A customer needs help|red:Urgent|1
n|Claude Code|Done. Please check my work
t|Claude Code|>Plan next week|!What comes first?
n|Chat|got a sec?
t|Codex|>Fix the signup form|!Allow this command?
w|Email|URGENT (not urgent)|From: the whole team||31
n|Codex|Can you approve this?
t|Claude Code|>Call the bank|!I cannot call. Can you?
w|Tasks|Button is 1 px off|Assigned to you|red:Urgent
n|Claude Code|I am stuck. Help?
t|Codex|>Sort the feedback|.1,204 messages|!Read them all?
w|Docs|Launch plan (draft 9)|12 new comments||12
n|Chat|@you @you @you
t|Claude Code|>Ship it|!Are you sure?
n|Codex|Yours or theirs?
w|Support|Hello? Anyone there?|Waiting 5 hours|amber:Needs a reply|6
t|Codex|>Send the invoices|!Send 38 emails now?
n|Claude Code|One more question
n|Calendar|Lunch (moved 4 times)
t|Claude Code|>Test the new app|!It asks for a password
w|Email|Your trial ends today|Which trial?||58
n|Codex|Finished. What is next?
t|Codex|>Rename the project|!To what?
w|Design|Logo_final_FINAL|"Can it pop more?"||5
n|Claude Code|Waiting for your OK
t|Claude Code|>Find the slow page|!All of them. Start where?
n|Chat|who owns this?
w|Payments|Refund request: $9|Order 5512|amber:Needs an answer|2
t|Codex|>Undo that|!Undo which part?
n|Claude Code|Are you there?
w|Tasks|Undo the button fix|Assigned to you|red:Urgent
t|Claude Code|>Update the help page|!Publish it now?
n|Codex|I need a password
n|Email|Invoice 1042 is late
t|Codex|>Back up the files|!Disk is full. Delete some?
w|Docs|Notes to self|Unread
n|Claude Code|Which one do you want?
t|Claude Code|>Reply to the press|!Want to read it first?
w|Support|Please add everything|Feature request|amber:Needs a reply|12
n|Codex|Still waiting for you
t|Codex|>Check the numbers|!Which numbers?
n|Calendar|Dentist in 5 min
w|Email|Did you see my email?|Sent 2 minutes ago||77
n|Claude Code|Can I continue?
t|Claude Code|>Make it pop|!Pop how?
w|Design|Home page v7 (copy) (2)|9 new comments||9
n|Codex|Please check my work
t|Codex|>Try again|!Same error. Try again?
n|Chat|48 new messages
w|Tasks|Everything|Assigned to you|red:Urgent
n|Claude Code|Yes or no?
t|Claude Code|>Keep going|!Waiting for your answer
n|Codex|Approve?
n|Voice note|7:42, from your cofounder
n|Claude Code|Hello?`.split('\n').map((line) => line.split('|'));
const SANS = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'; // the family of the page, and no other
const sheet = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c.getContext('2d', { alpha: false }); };
const block = (c, x, y, w, h, color, r = 0) => { c.fillStyle = color; c.beginPath(); if (r) c.roundRect(x, y, w, h, r); else c.rect(x, y, w, h); c.fill(); };
const disc = (c, x, y, r, color) => { c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); };
// One line of text whose middle is at y.
const word = (c, text, x, y, [weight, size, family], color, { max, side = 'left', gap = 0 } = {}) => {
  c.font = `${weight} ${size}px ${family || SANS}`; c.fillStyle = color; c.textAlign = side;
  if ('letterSpacing' in c) c.letterSpacing = `${gap * size}px`;
  c.fillText(text, x, y + size * .355, max);
};
const PAPER = {
  t(c, [, title, ...lines], w, h) {
    block(c, -9, -9, w + 18, h + 18, '#1f140d'); block(c, -9, -9, w + 18, 71, '#3a2a1f');
    bar(c, title, w, '#cbbcad');
    lines.forEach((line, i) => {
      const y = 80 + 56.6 * (i + .5), kind = line[0];
      if (kind === '>') word(c, '>', 28, y - 1, [600, 44], '#9fdacf'); else disc(c, 39, y + .5, 7.5, kind === '!' ? '#ffcb63' : '#8c7d6f');
      word(c, line.slice(1), 68, y, [kind === '.' ? 400 : 600, 44], { '>': '#f1e7dc', '.': '#b8a999', '!': '#ffcb63' }[kind], { max: w - 88, gap: -.012 });
    });
  },
  w(c, [, title, head, line, mark, badge], w, h) {
    block(c, -9, -9, w + 18, h + 18, '#fffdf9'); block(c, -9, -9, w + 18, 71, '#ecdfcb');
    bar(c, title, w, '#5a493c');
    if (badge) { c.font = `700 28px ${SANS}`; const b = Math.max(44, c.measureText(badge).width + 24); block(c, w - 24 - b, 9, b, 44, '#dc3d43', 22); word(c, badge, w - 24 - b / 2, 31, [700, 28], '#fff', { side: 'center' }); }
    word(c, head, 30, 111.5, [700, 50], '#271910', { max: w - 50, gap: -.025 }); word(c, line, 30, 167.5, [400, 34], '#5a493c', { max: w - 50 });
    if (mark) {
      const [kind, text] = mark.split(':');
      c.font = `700 29px ${SANS}`;
      block(c, 30, 203, c.measureText(text).width + 40, 48, { red: '#dc3d43', amber: '#ffcb63' }[kind], 24); word(c, text, 50, 227, [700, 29], kind === 'red' ? '#fff' : '#271910');
    }
  },
  n(c, [, from, text], w, h) {
    block(c, -9, -9, w + 18, h + 18, '#fff'); block(c, 24, h / 2 - 40, 80, 80, '#d9c7ae', 21);
    word(c, from, 126, h / 2 - 27, [600, 29], '#8a5a36', { max: w - 146 }); word(c, text, 126, h / 2 + 20, [600, 44], '#271910', { max: w - 150, gap: -.02 });
  },
};
const bar = (c, title, w, color) => {
  c.globalAlpha = .5; for (const x of [32, 53, 74]) disc(c, x, 31, 8, color);
  c.globalAlpha = 1; word(c, title, 98, 31, [600, 30], color, { max: w - 130 });
};
// All messages on one sheet, as large as they fit.
const paintPapers = (sizes, width, height) => {
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[b].h - sizes[a].h), at = [];
  for (let k = 1.7; ; k *= .98) {
    let x = 0, y = 0, tall = 0;
    for (const i of order) {
      const w = Math.ceil(sizes[i].w * k) + 12, h = Math.ceil(sizes[i].h * k) + 12;
      if (x + w > width) { x = 0; y += tall; tall = 0; }
      at[i] = [x + 6, y + 6]; x += w; tall = Math.max(tall, h);
    }
    if (y + tall > height) continue;
    const c = sheet(width, height);
    sizes.forEach(({ w, h }, i) => {
      c.save(); c.beginPath(); c.rect(at[i][0] - 6, at[i][1] - 6, w * k + 12, h * k + 12); c.clip();
      c.translate(...at[i]); c.scale(k, k); PAPER[PAPERS[i][0]](c, PAPERS[i], w, h); c.restore();
    });
    return { c, at: sizes.map(({ w, h }, i) => [at[i][0] / width, at[i][1] / height, w * k / width, h * k / height]) };
  }
};

// A widget as it stands in index.html, painted at (x, y): its colors, its text and its bars.
const paintFace = (c, el, [x, y, w, h]) => {
  const css = getComputedStyle(el), color = (k) => css.getPropertyValue(`--${k}`).trim(), text = (k) => { const e = el.querySelector(`.${k}`); return e ? e.textContent.trim() : ''; };
  const ground = c.createLinearGradient(0, 0, 0, h), bars = [...el.querySelectorAll('.bars i')].map((i) => parseFloat(i.style.height) / 100), max = bars.length ? 510 : w - 90;
  c.save(); c.translate(x, y); c.beginPath(); c.rect(-7, -7, w + 14, h + 14); c.clip();
  ground.addColorStop(0, color('high')); ground.addColorStop(1, color('low')); block(c, -7, -7, w + 14, h + 14, ground);
  word(c, text('label'), 48, 68, [600, 38], color('strong'), { max });
  word(c, text('number'), 45, 160, [700, 94], color('ink'), { max, gap: -.025 });
  word(c, text('line'), 48, 246, [600, 37], color('soft'), { max });
  word(c, text('age'), 48, h - 62, [400, 34], color('soft'), { max });
  const step = 411 / bars.length;
  bars.forEach((b, i) => { const tall = Math.max(10, b * 330); block(c, 590 + i * step, 400 - tall, step * .66, tall, color(i === bars.length - 1 ? 'strong' : 'rest'), Math.min(12, step * .2)); });
  c.restore();
};

// The Home Screen without its widgets: a beach at dusk, the clock, the names of the widgets and the dock.
const paintHome = (k) => {
  const c = sheet(1206 * k, 2622 * k), sky = c.createLinearGradient(0, 0, 0, 2060), sea = c.createLinearGradient(0, 2060, 0, 2622), roll = dice(3);
  c.scale(k, k);
  [[0, '#0a2f33'], [.36, '#135049'], [.66, '#4f7f66'], [.86, '#d99a58'], [1, '#ffc66b']].forEach(([at, color]) => sky.addColorStop(at, color)); block(c, 0, 0, 1206, 2062, sky);
  for (let i = 0; i < 46; i++) { c.globalAlpha = .15 + roll() * .5; disc(c, roll() * 1206, 140 + roll() * 700, 1.5 + roll() * 2, '#e9fff8'); }
  c.globalAlpha = .22; disc(c, 800, 2040, 330, '#ffdf9a'); c.globalAlpha = 1; disc(c, 800, 2040, 205, '#ffe9b4');
  [[0, '#c98a50'], [.16, '#3d6f63'], [1, '#08282b']].forEach(([at, color]) => sea.addColorStop(at, color)); block(c, 0, 2060, 1206, 562, sea);
  for (let i = 0; i < 26; i++) { const y = 2072 + i * i * .75, w = (150 - i * 3.4) * (.5 + roll()); c.globalAlpha = .75 - i * .026; block(c, 800 - w / 2 + (roll() - .5) * 120, y, w, 5 + i * .28, '#ffdf9a', 4); }
  c.globalAlpha = 1;
  // Two palms, dark against the sky.
  const palm = (x, y, size, lean, color) => {
    c.strokeStyle = color; c.lineCap = 'round';
    if (lean) for (let i = 0; i < 24; i++) { const u = i / 24; c.lineWidth = size * lerp(.085, .045, u); c.beginPath(); c.moveTo(x - lean * (1 - u) ** 2, y + size * 2.6 * (1 - u)); c.lineTo(x - lean * (1 - u - 1 / 24) ** 2, y + size * 2.6 * (1 - u - 1 / 24)); c.stroke(); }
    [-172, -148, -118, -84, -52, -22, 8, 34, 150, 176].forEach((angle, n) => {
      const a = rad(angle), long = size * (1 - .1 * (n % 3)), ex = Math.cos(a) * long, ey = Math.sin(a) * long * .62, sag = size * .55;
      for (let i = 1; i < 30; i++) {
        const u = i / 30, px = x + ex * u, py = y + ey * u + sag * u * u, leaf = size * .34 * Math.sin(Math.PI * Math.min(1, u * 1.06 + .05)) + 6, dir = Math.sign(ex) || 1;
        c.lineWidth = size * .018;
        for (const side of [1, -.55]) { c.beginPath(); c.moveTo(px, py); c.quadraticCurveTo(px + dir * leaf * .3, py + side * leaf * .3, px + dir * leaf * .42, py + side * leaf + leaf * .22); c.stroke(); }
      }
    });
  };
  palm(150, 1830, 330, 90, '#0b2a2b'); palm(1240, 250, 470, 0, '#0a3036');
  // The clock, the signal and the battery.
  const white = '#fff';
  word(c, '9:41', 238, 101, [600, 51], white, { side: 'center' });
  [14, 20, 27, 34].forEach((h, i) => block(c, 888 + i * 15, 118 - h, 10, h, white, 3));
  c.strokeStyle = white; c.lineCap = 'butt'; [30, 19].forEach((r) => { c.lineWidth = 7; c.beginPath(); c.arc(987, 119, r, -Math.PI * .75, -Math.PI * .25); c.stroke(); }); disc(c, 987, 114, 6, white);
  c.globalAlpha = .45; c.lineWidth = 3; c.beginPath(); c.roundRect(1032, 84, 70, 35, 11); c.stroke(); block(c, 1105, 95, 5, 13, white, 2); c.globalAlpha = 1; block(c, 1037, 89, 52, 25, white, 7);
  for (const [x, y] of [[603.5, 798], [325, 1400], [882, 1400], [603.5, 2002]]) word(c, 'Coconuts', x, y, [500, 33], white, { side: 'center' });
  // The dock.
  c.globalAlpha = .26; block(c, 36, 2322, 1134, 264, '#d9fff4', 92); c.globalAlpha = 1;
  const icon = (n, top, low) => { const x = 84 + n * 290, g = c.createLinearGradient(0, 2370, 0, 2538); g.addColorStop(0, top); g.addColorStop(1, low); block(c, x, 2370, 168, 168, g, 40); return x + 84; };
  let x = icon(0, '#8fe3a9', '#2f9a63'); c.beginPath(); c.ellipse(x, 2448, 50, 42, 0, 0, 7); c.fillStyle = white; c.fill(); c.beginPath(); c.moveTo(x - 38, 2470); c.lineTo(x - 48, 2504); c.lineTo(x - 8, 2486); c.fill();
  x = icon(1, '#fffdf9', '#f1e7dc'); word(c, '1', x, 2466, [300, 104], '#271910', { side: 'center' }); word(c, 'Fri', x, 2400, [650, 30], '#dc3d43', { side: 'center' });
  x = icon(2, '#d0efea', '#9fdacf'); disc(c, x, 2456, 58, '#6f4427'); for (const [dx, dy, r] of [[-20, -12, 12], [20, -12, 12], [0, 21, 11]]) disc(c, x + dx, 2456 + dy, r, '#1f120b');
  x = icon(3, '#ffe08f', '#ffc24a'); for (const [dy, w] of [[-34, 96], [-6, 96], [22, 60]]) block(c, x - 48, 2448 + dy, w, 12, '#7a4b14', 6);
  return c;
};

const paintTerminal = (c, title, text, blink) => {
  block(c, 0, 0, 1000, 330, '#1f140d');
  c.globalAlpha = .45; for (const x of [56, 84, 112]) disc(c, x, 54, 10.5, '#cbbcad'); c.globalAlpha = 1; word(c, title, 146, 54, [600, 32], '#cbbcad');
  const size = 56, rows = ['']; c.font = `600 ${size}px ${SANS}`; if ('letterSpacing' in c) c.letterSpacing = `${-.012 * size}px`;
  for (const w of text.match(/\S+ */g) || []) { if (c.measureText(rows.at(-1) + w.trimEnd()).width > 858) rows.push(''); rows[rows.length - 1] += w; }
  const wide = c.measureText(rows.at(-1).trimEnd()).width;
  word(c, '>', 46, 147, [600, size], '#9fdacf'); rows.forEach((row, i) => word(c, row, 102, 148 + i * 74, [600, size], '#f1e7dc', { gap: -.012 }));
  if (blink) block(c, 110 + wide, 119 + (rows.length - 1) * 74, 5, size * 1.04, '#9fdacf', 2.5);
};

// ---------------------------------------------------------------- the pile
// pile.bin holds how 120 messages fall, made with real physics in Blender: a head, then the keys of all messages by column.
const readPile = (bin) => {
  const [n, fps, zero, pauses, hit, keys] = new Uint16Array(bin, 0, 6), marks = [...new Uint16Array(bin, 12, pauses + n)], bytes = new Uint8Array(bin, 12 + 2 * (pauses + n), 4 * n);
  let at = 12 + 2 * (pauses + n) + 4 * n; at += -at & 3;
  const turns = new Uint32Array(bin, at, keys), frames = new Uint16Array(bin, at + 4 * keys, keys), P = [6, 8, 10].map((k) => new Int16Array(bin, at + k * keys, keys));
  const Q = new Float32Array(4 * keys), first = [0], sec = (f) => (f + zero - 1000) / fps, frame = (k) => frames[k] & 32767;
  for (let k = 0; k < keys; k++) { // the largest part of a turn is left out of the file
    const big = turns[k] >>> 30, parts = [20, 10, 0].map((s) => ((turns[k] >>> s & 1023) / 511.5 - 1) / Math.SQRT2);
    parts.splice(big, 0, Math.sqrt(Math.max(0, 1 - parts.reduce((sum, v) => sum + v * v, 0))));
    Q.set([parts[1], parts[2], parts[3], parts[0]], 4 * k);
  }
  for (let i = 0; i < n; i++) first.push(first[i] + bytes[i]);
  const planks = Array.from({ length: n }, (_, i) => ({ text: bytes[n + i], w: bytes[2 * n + i] / 50, h: bytes[3 * n + i] / 50 }));
  return {
    planks, rests: marks.slice(0, pauses).map(sec),
    landed: (t) => marks.slice(pauses).filter((f) => sec(f) <= t).length,
    // Where message i is at a time, or null. After the hit the messages fly off 2.4 times as fast, so that the caption has a clean sky.
    at(i, t) {
      let f = t * fps + 1000 - zero, a = first[i], b = first[i + 1] - 1;
      if (f > hit + 3) f = hit + 3 + (f - hit - 3) * 2.4;
      if (f < frame(a) || f > frame(b)) return null;
      while (b - a > 1) { const m = (a + b) >> 1; if (frame(m) <= f) a = m; else b = m; }
      const u = a === b ? 0 : (f - frame(a)) / (frame(b) - frame(a)), dt = (frame(b) - frame(a)) / fps, p = P.map((v) => lerp(v[a], v[b], u) / 1000);
      if (frames[a] >> 15) p[2] += 13 * dt * dt * (u - u * u);
      const A = Q.subarray(4 * a, 4 * a + 4), B = Q.subarray(4 * b, 4 * b + 4), c = A[0] * B[0] + A[1] * B[1] + A[2] * B[2] + A[3] * B[3], w = Math.acos(Math.min(1, Math.abs(c)));
      const ka = w < .001 ? 1 - u : Math.sin((1 - u) * w) / Math.sin(w), kb = (w < .001 ? u : Math.sin(u * w) / Math.sin(w)) * Math.sign(c || 1);
      return { p, q: [0, 1, 2, 3].map((j) => A[j] * ka + B[j] * kb) };
    },
  };
};

// ---------------------------------------------------------------- who stands where at a time
const REST = TOP + R - .03; // the coconut at rest on a stand
// The path of the coconut: it lands on the pile, hops back to let the phone stand up, rolls on to the next stand, looks over the terminal, and ends alone.
const coconut = (t, gap) => {
  if (t < 7.1) return null;
  const s = (a, b) => clamp(seg(t, a, b)), hop = (a, b, h) => 4 * h * s(a, b) * (1 - s(a, b)), wave = (from, size, speed, fade) => size * Math.sin(speed * (t - from)) * Math.exp(-fade * (t - from));
  const press = (from, long, by) => 1 - by * Math.sin(Math.PI * s(from, from + long)), B = gap, C = 2 * gap, more = Math.round((gap - 7.2) / 5.6) * 360;
  let x = 0, y = 2.42, z = REST, pitch = 50, roll = 0, flat = 1;
  if (t < HIT) { const k = s(7.18, HIT); y = .1; z = lerp(13, REST + .17, k ** 1.5); roll = -30 * (1 - k); }
  else if (t < 8.25) { const k = s(HIT, 8.25); y = lerp(.1, 2.42, k); z += .17 * (1 - k) + hop(HIT, 8.25, .95); flat = press(HIT, .1, .16); }
  else if (t < 8.6) { z += hop(8.25, 8.6, .28); flat = press(8.25, .12, .1); }
  else if (t < 10.05) { pitch += 17 * (ease(s(9.72, 10)) - ease(s(8.98, 9.22))); roll = wave(8.6, 7, 9, 3.2); flat = press(8.6, .1, .04); }
  else if (t < 10.55) { const k = ease(s(10.05, 10.55)); x = 1.42 * k; y = lerp(2.42, 1.55, k); z += hop(10.05, 10.55, .55); pitch = lerp(50, 4, k); roll = 10 * k; }
  else if (t < 19.7) { x = 1.42; y = 1.55; pitch = 4; roll = 10 + wave(10.55, 5, 8, 3); flat = press(10.55, .12, .06); }
  else if (t < 20.32) { const k = s(19.7, 20.32); x = lerp(1.42, B - 1.85, k); y = lerp(1.55, 1.62, k); z += hop(19.7, 20.32, .85); pitch = 4; roll = lerp(10, 262 + more, k); }
  else if (t < 20.72) { const k = s(20.32, 20.72); x = B - 1.85 * (1 - k); y = 1.62; z += hop(20.32, 20.72, .3); pitch = lerp(4, 2, k); roll = lerp(262, 368, k); flat = press(20.32, .1, .08); }
  else if (t < 23.62) { x = B; y = 1.62; pitch = 2 - 8 * ease(s(21.2, 21.6)); roll = 8 + wave(20.72, 6, 8, 3) - 9 * ease(s(21.9, 22.4)) + 13 * ease(s(22.8, 23.3)); flat = press(20.72, .12, .06); }
  else if (t < 26) { const k = seg(t, 23.62, 24.2); x = B + 3.9 * k; y = lerp(1.62, 2.4, clamp(k)); z += hop(23.62, 24.2, .75) - 4 * Math.max(0, k - 1); pitch = lerp(-6, 2, clamp(k)); roll = 12 + 200 * k; if (k > 2) return null; }
  else {
    const a = END - .12; y = 0; pitch = 5;
    if (t < a + .42) { const k = s(a - .12, a + .42); x = lerp(C - 3.3, C, k); y = lerp(1.2, 0, k); z += 5.2 * k * (1 - k); roll = lerp(-240, 38, k); if (t < a - .12) return null; }
    else {
      x = C;
      if (t < a + .8) { z += hop(a + .42, a + .8, .42); roll = lerp(38, -16, ease(s(a + .42, a + .8))); flat = press(a + .42, .1, .12); }
      else if (t < a + 1.02) { z += hop(a + .8, a + 1.02, .1); roll = lerp(-16, -9, s(a + .8, a + 1.02)); flat = press(a + .8, .1, .07); }
      else roll = -9 * Math.cos(6.5 * (t - a - 1.02)) * Math.exp(-2.2 * (t - a - 1.02));
    }
  }
  const tip = axis(1, 0, 0, rad(-pitch)), spin = axis(0, 1, 0, rad(roll)), wide = 1 + (1 - flat) * .5;
  return { p: [x, y, z - R * (1 - flat)], q: t > 10.05 ? mul(spin, tip) : mul(tip, spin), s: [wide, wide, flat] };
};
const phoneYaw = track([[9.95, [0]], [10.5, [26]], [11.7, [-20]], [13.15, [20]], [14.45, [4]], [16, [0]], [19.9, [-3]]]);
const phone = (t) => {
  const k = ease(seg(t, ...STAND));
  return { p: [0, 0, lerp(TOP + PHONE.d / 2, TOP + PHONE.h / 2 + .004, k) + .46 * Math.sin(Math.PI * clamp(seg(t, 9.95, 11.02))) ** 2], q: euler(rad(87 * k), 0, rad(phoneYaw(t)[0])) };
};
// The camera: time, stand, target, width of the film there (how far it is), how much it looks down, and from which side.
// Then the room that must fit, on a tall and on a wide screen: width, height, and how far its middle is from the target.
const CAMERA = [
  [-13.6, 0, 0, .05, .5, 4.75, 57, -5, [4.4, 4.8, 0, .25], [7.3, 6.0, 0, .1]],
  [-7.2, 0, 0, .05, .6, 5.0, 55, 9, [4.7, 5.0, 0, .1], [7.3, 6.2, 0, .2]],
  [-1.3, 0, 0, .05, .75, 5.5, 58, -9, [5.1, 5.2, 0, .2], [7.5, 6.4, 0, .3]],
  [2.9, 0, 0, .05, .95, 5.9, 54, 7, [5.4, 5.4, 0, .2], [7.7, 6.8, 0, .4]],
  [7.0, 0, 0, .1, 1.0, 6.2, 56, 0, [5.6, 5.6, 0, .2], [7.8, 7.0, 0, .5]],
  [7.75, 0, 0, .9, .7, 6.15, 54, 2, [4.6, 5.4, 0, .2], [6.0, 5.8, 0, .2]],
  [9.75, 0, 0, .95, .7, 5.75, 52, 0, [3.6, 5.2, 0, .2], [5.0, 5.6, 0, .2]],
  [11.25, 0, 0, 0, 1.99, 3.92, 8, -9, [2.9, 4.0, .35, 0], [4.4, 4.3, .5, 0]],
  [14.35, 0, 0, 0, 2.02, 3.2, 5, 8, [2.35, 3.9, .15, 0], [3.8, 3.9, .4, 0]],
  [15.3, 0, 0, 0, 2.4, 2.44, 3, 4, [2.38, 3.3, -.08, 0], [2.9, 3.0, 0, 0]],
  [16.5, 0, 0, 0, 2.5, 2.44, 3, 1, [2.38, 3.3, 0, 0], [2.9, 3.0, 0, 0]],
  [18.0, 0, .02, 0, 2.5, 2.44, 3, -2, [2.38, 3.3, 0, 0], [2.9, 3.0, 0, 0]],
  [19.6, 0, 0, 0, 2.4, 2.44, 3, -4, [2.38, 3.3, 0, 0], [2.9, 3.0, 0, 0]],
  [20.75, 1, 0, 0, 1.30, 3.62, 6, -4, [3.45, 3.2, 0, -.2], [4.6, 3.6, 0, .1]],
  [23.4, 1, 0, 0, 1.36, 3.52, 6, 0, [3.45, 3.2, 0, -.2], [4.6, 3.6, 0, .1]],
  [24.6, 1, 0, 0, 1.72, 3.56, 5, 3, [3.5, 3.4, 0, 0], [4.4, 3.5, 0, 0]],
  [26.45, 1, 0, 0, 1.73, 3.48, 5, 4, [3.5, 3.4, 0, 0], [4.4, 3.5, 0, 0]],
  [27.25, 2, 0, 0, 1.38, 4.75, 8, 0, [4.0, 3.2, 0, -.3], [5.0, 3.3, 0, -.42]],
  [30.6, 2, 0, 0, 1.38, 4.5, 8, 0, [4.0, 3.2, 0, -.3], [5.0, 3.3, 0, -.42]],
];
const camera = track(CAMERA.map(([t, ...k]) => [t, k.flat()]));

// ---------------------------------------------------------------- the page
// The scroll, in eighths of the film, and the time of the film it asks for. In the pile (up to PILE) each step lets one more group fall.
const PILE = [.1, 1.6], SCROLL = [[1.7, 9.6], [2.6, 9.6], [2.6, 9.9], [3.9, 14.4], [5.6, 19.6], [5.6, 19.7], [7.1, 26.0], [7.1, 26.8], [8, 30]];
// A fall, a hop or a walk is never left half done: these times run at their own speed, from one end to the other.
const WHOLES = [[7.18, 9.0], [9.9, 11.1], [19.65, 21.0], [23.3, 24.4], [26.6, 28.6]];
const SIDES = { t: '#2b1d13', w: '#e3d3b8', n: '#f2ece2' }, STILL = [0, 0, 0, 1], LENS = 1.944;

const play = async (film, signal, stop) => {
  const stage = film.querySelector('.stage'), canvas = stage.querySelector('canvas'), css = getComputedStyle(film), small = Math.min(screen.width, screen.height) < 700;
  const fall = await window.pile; // index.html starts to load it
  if (!fall) throw new Error('pile.bin did not load');
  // Between two long steps of the start, the page answers a tap or a key.
  const breathe = async () => { await new Promise((go) => setTimeout(go)); signal.throwIfAborted(); };
  const pile = readPile(fall), look = await engine(canvas, { shade: small ? 1536 : 2048, fibres: small ? 15000 : 20000, breathe });
  if (!look) throw new Error('No WebGL2');
  const { gl, draw, picture, still } = look, REST_FRAMES = 24;

  // ---- pictures
  const big = (i) => (i < 3 ? 1.12 : i < 18 ? 1 : .92), limit = gl.getParameter(gl.MAX_TEXTURE_SIZE), sheetSize = small || limit < 4096 ? [2048, 4096] : [4096, 4096];
  const papers = paintPapers(PAPERS.map((_, i) => ({ w: pile.planks[i].w * 215 / big(i), h: pile.planks[i].h * 215 / big(i) })), ...sheetSize);
  const load = (c) => { const p = picture(c.canvas.width, c.canvas.height); p.load(c.canvas); return p; };
  await breathe();
  const paperPicture = load(papers.c);
  papers.c.canvas.width = 0;
  await breathe();
  const homePicture = load(paintHome(small ? .6 : 1));
  await breathe();
  const planks = pile.planks.map(({ text, w, h }, i) => ({ w, h, d: .115, b: .022, r: (PAPERS[text][0] === 'n' ? .15 : .11) * big(i), side: linear(SIDES[PAPERS[text][0]]), front: papers.at[text] }));
  // The faces of the widgets, from the widgets in index.html: what each one showed before, and what it shows now.
  const widgets = [...film.querySelectorAll('.home .widget')], fresh = film.querySelector('.fresh .widget'), SHEET = [2130, 2032], faces = [];
  const spot = (slot) => [[0, 0, 1049, 492], [1065, 0, 1049, 492], [1065, 1016, 492, 492], [1573, 1016, 492, 492], [0, 508, 1049, 492], [1065, 508, 1049, 492], [0, 1524, 492, 492], [0, 1524, 492, 492], [0, 1016, 1049, 492]][slot];
  const faceSheet = sheet(...SHEET.map((v) => Math.round(v * (small ? .9 : 1.4)))), facePicture = picture(faceSheet.canvas.width, faceSheet.canvas.height);
  const paintFaces = () => {
    [...widgets, fresh].forEach((w, i) => {
      const now = w.querySelector('.now') || w, was = w.querySelector('.was') || now, k = faceSheet.canvas.width / SHEET[0];
      faceSheet.setTransform(k, 0, 0, k, 0, 0);
      faces[i] = [[was, 2 * i], [now, 2 * i + (i < 4 ? 1 : 0)]].map(([el, slot]) => { const at = spot(slot); paintFace(faceSheet, el, at); return [at[0] / SHEET[0], at[1] / SHEET[1], at[2] / SHEET[0], at[3] / SHEET[1]]; });
    });
    facePicture.load(faceSheet.canvas);
  };
  paintFaces();
  const ask = film.querySelector('.ask'), askTitle = ask.dataset.title, termScale = small ? 1 : 1.6, term = sheet(1000 * termScale, 330 * termScale), termPicture = picture(term.canvas.width, term.canvas.height);
  let typed = '';
  const type = (t) => {
    const all = ask.textContent.trim(), n = clamp(Math.floor((t - TYPE) / (CARD - .25 - TYPE) * all.length), 0, all.length), blink = t < CARD - .1, key = `${n}${blink}${all}`;
    if (key === typed) return;
    typed = key; term.setTransform(termScale, 0, 0, termScale, 0, 0); paintTerminal(term, askTitle, all.slice(0, n), blink); termPicture.load(term.canvas);
  };

  // ---- the size of the stage, and the room that the text leaves for the picture
  let wide, gap, W, H, tall, eighth, hidden, own, ratio, cut = 1, rooms, top, low, sun, sky, air;
  const hero = film.querySelector('.hero'), says = [...film.querySelectorAll('.say')], end = film.querySelector('.end'), count = film.querySelector('.count b'), frame = film.querySelector('.frame');
  const broad = matchMedia('(min-width: 560px) and (min-aspect-ratio: 21/20)'); // the same words as in the styles: text at the left, the scene at the right
  const measure = () => {
    W = canvas.clientWidth; H = canvas.clientHeight; tall = frame.clientHeight; eighth = (film.offsetHeight - H - tall) / 8; wide = broad.matches;
    gap = W > tall * .62 ? Math.max(13, 3.4 * W / (tall - 124) + 2.8) : 7.2; // from one stand to the next: the other stands stay out of the picture
    // At most two dots for each point of the page, or more when the window holds few points, such as on a page that is zoomed in.
    own = devicePixelRatio;
    const most = Math.max(2, Math.sqrt((small ? 1.3e6 : 4e6) / (W * H)));
    ratio = Math.max(Math.min(own, 1), Math.min(own, most) * cut);
    canvas.width = Math.round(W * ratio); canvas.height = Math.round(H * ratio);
    hidden = film.offsetHeight - tall + 30; // from here on, the rest of the page is over the film, with its round corners above the window
    const foot = (el) => el.offsetTop + el.offsetHeight;
    const reach = (el) => { // where the words of a block end at the right: its letters and its buttons, not its box
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), range = document.createRange();
      let x = Math.max(0, ...[...el.querySelectorAll('.button')].map((b) => b.getBoundingClientRect().right));
      for (let n = walk.nextNode(); n; n = walk.nextNode()) { range.selectNodeContents(n); for (const r of range.getClientRects()) x = Math.max(x, r.right); }
      return x - stage.getBoundingClientRect().left;
    };
    if (wide ? hero.offsetHeight > tall - 84 : foot(hero) > tall - 150) return stop(); // the letters are so large that no room is left for the scene
    // A wide window: the scene stands at the right of the words. The first screen has the longest line, and the messages
    // fall while it stands: a falling message reaches past the stand. So the room of the first screen starts well after
    // the last letter, and no message passes behind a word.
    const side = { x: W * .46, y: 84, w: W * .51, h: tall - 124 }, left = clamp(reach(hero) + W * .045, side.x, W * .56), first = { ...side, x: left, w: side.x + side.w - left };
    const text = Math.max(...says.map(foot)), under = (y) => ({ x: 0, y, w: W, h: tall - 16 - y });
    film.style.setProperty('--veil', `${text}px`); film.style.setProperty('--veil-hero', `${foot(hero)}px`); // the air behind the words ends a little under them
    rooms = wide ? [first, side, end.offsetWidth < W * .6 ? side : { x: W * .2, y: 76, w: W * .6, h: end.offsetTop - 88 }] : [under(foot(hero) + 22), under(text + 22), { x: 0, y: 64, w: W, h: end.offsetTop - 72 }];
  };
  const paint = () => { // the colors of the page, light or dark
    const color = (k) => css.getPropertyValue(`--${k}`).trim(), list = (k) => color(k).split(/[ ,]+/).map(Number);
    top = srgb(color('film-top')); low = srgb(color('film-low')); air = linear(color('film-top')); sun = list('film-sun'); sky = list('film-sky');
  };
  const viewAt = (t, s) => {
    const [stand, x, y, z, width, pitch, yaw, ...fit] = camera(t), [w, h, ox, oy] = fit.slice(wide ? 4 : 0), a = ease(seg(s, .24, .7)), b = ease(seg(t, 26.6, 27.3));
    const r = ['x', 'y', 'w', 'h'].map((k) => lerp(lerp(rooms[0][k], rooms[1][k], a), rooms[2][k], b)), scale = Math.min(r[2] / w, r[3] / h) * ratio, far = LENS * width;
    return { at: [stand * gap + x, y, z], stand, yaw: yaw + sway[0] * 4, pitch: pitch + sway[1] * 2, far, f: scale * far, cx: (r[0] + r[2] / 2) * ratio - ox * scale, cy: (r[1] + r[3] / 2) * ratio + oy * scale };
  };

  // ---- the scene at a time
  const SAND = linear('#fae5c2'), TITAN = [.12, .115, .11], BLACK = [.004, .004, .005], VIOLET = linear('#35205f'), TERM = linear('#2b1d13');
  const stand = (x, y, w, r) => ({ p: [x, y, TOP / 2], q: STILL, w, h: w, d: TOP, r, b: .07, side: SAND });
  const sceneAt = (t, s) => {
    const view = viewAt(t, s), groups = [{ shape: 'round', kind: [0, .2, 0, 0], items: [stand(0, 0, 6.9, 3.44), stand(gap, .85, 4.3, .5), stand(2 * gap, 0, 3.7, 1.84)] }];
    if (t < 9.9) groups.push({ shape: 'plank', kind: [1, .45, 0, .1], picture: paperPicture, items: planks.map((b, i) => { const at = pile.at(i, t); return at && Object.assign(b, at); }).filter(Boolean) });
    if (t < 20.8) {
      const P = PHONE, body = phone(t), part = (x, y, z, w, h, d, r, b, side, q = STILL) => ({ ...on(body, [x, y, z], q), w, h, d, r, b, side });
      const wake = ease(seg(t, WAKE, WAKE + .35)), ups = LIFTS.map((l) => ease(seg(t, l.up, l.up + .5)) * (1 - ease(seg(t, l.down, l.down + .42)))), lift = Math.max(...ups);
      const band = t < 12.3 ? lerp(-.5, 2.2, seg(t, 10.4, 12.2)) : lerp(-.5, 2.2, seg(t, 12.5, 14.1)), key = (x, y, l) => part(x * (P.w / 2 + .004), y, 0, .05, l, .07, .024, .012, TITAN);
      groups.push({ shape: 'round', kind: [0, 1, .8, 0], items: [part(0, 0, 0, P.w, P.h, P.d, P.r, .05, TITAN)] }, { shape: 'fine', kind: [0, 1, .8, 0], items: [key(-1, .98, .2), key(-1, .62, .32), key(-1, .22, .32), key(1, .5, .52)] },
        { shape: 'round', kind: [0, 1, 0, 0], items: [part(0, 0, P.d / 2 - .004, P.w - .036, P.h - .036, .02, .244, .008, BLACK)] },
        { shape: 'round', kind: [1, 1, 0, 1], picture: homePicture, glass: [lift * 2.5, band, wake * (1 - .62 * lift)], noShade: true, items: [part(0, 0, P.d / 2 + .007, P.sw, P.sh, .002, .222, .0005, BLACK)] },
        { shape: 'fine', kind: [0, .08, 0, 0], noShade: true, items: [part(0, P.sh * (.5 - .0332), P.d / 2 + .011, P.sw * .3, P.sh * .0415, .004, P.sh * .0207, .001, BLACK)] });
      if (wake > .01) {
        groups.push({ shape: 'fine', kind: [1, .5, 0, 1], picture: facePicture, glass: [0, -9, wake], items: LIFTS.map((l, i) => {
          const [X, Y, w, h] = l.px, a = ups[i], flip = back(seg(t, l.turn - .18, l.turn + .34));
          return { ...part(((X + w / 2) / 1206 - .5) * P.sw + l.to[0] * a, (.5 - (Y + h / 2) / 2622) * P.sh + l.to[1] * a, P.d / 2 + .012 - .0375 + l.lift * a, w / 1206 * P.sw, h / 2622 * P.sh, .075, .125, .01, linear(l.side),
            axis(1, 0, 0, -Math.PI * flip)), front: faces[i][0], back: faces[i][1] };
        }) });
      }
    }
    if (t > 19.6 && t < 27.4) {
      const TH = 1.056, CH = 1.501, rise = back(seg(t, CARD - .25, CARD + .45)), lean = 88 - 3 * Math.sin(Math.PI * clamp(seg(t, CARD - .25, CARD + .5)));
      type(t);
      groups.push({ shape: 'fine', kind: [1, .4, 0, 1], picture: termPicture, items: [{ p: [gap, 0, TOP + TH / 2 + .002 + rise * (CH + .13)], q: euler(rad(lean), 0, 0), w: 3.2, h: TH, d: .17, r: .14, b: .025, side: TERM }] });
      if (t > CARD - .1) {
        const c = seg(t, CARD - .05, CARD + .6), k = lerp(.62, 1, ease(1.1 * c)), z = lerp(TOP + TH / 2 + 1.05, TOP + CH / 2 + .002, ease(c)) + .07 * Math.abs(Math.sin(Math.PI * clamp(seg(t, CARD + .6, CARD + .85))));
        groups.push({ shape: 'fine', kind: [1, .5, 0, 1], picture: facePicture, items: [{ p: [gap, lerp(.32, -.1, ease(1.05 * c)), z], q: euler(rad(lerp(72, 87, ease(c))), 0, 0), w: 3.2 * k, h: CH * k, d: .2 * k, r: .3 * k, b: .028 * k, side: VIOLET, front: faces[4][0] }] });
      }
    }
    const x = view.at[0], pan = Math.sin(Math.PI * (view.stand % 1)), pileUp = t < 9.9;
    return { groups, nut: coconut(t, gap), view, top, low, sun, sky, air, seed: 0, lamp: { at: [x, .6, 1], half: (pileUp ? 5 : 3.8) + 5 * pan, up: pileUp ? 16 : 6, down: 7 + 4 * pan }, high: { at: [x, .5], half: pileUp ? 4.4 : 3.6, tall: 4.2 } };
  };

  // ---- the clock
  const aimAt = (s) => {
    if (s < SCROLL[0][0]) return pile.rests[s < PILE[0] ? 0 : Math.min(9, 1 + Math.floor((s - PILE[0]) / (PILE[1] - PILE[0]) * 9))];
    let i = 0;
    while (i < SCROLL.length - 2 && SCROLL[i + 1][0] <= s) i++;
    const t = lerp(SCROLL[i][1], SCROLL[i + 1][1], clamp(seg(s, SCROLL[i][0], SCROLL[i + 1][0]) || 0)), zone = WHOLES.find(([a, b]) => t > a && t < b);
    return zone ? zone[t * 2 > zone[0] + zone[1] ? 1 : 0] : t;
  };
  let T = -13.57, aim = T, scroll = 0, last = 0, asked = 0, dirty = true, seen = true, held = false, sway = [0, 0], lean = [0, 0], rest = 0, going = false;
  const step = (dt) => {
    const d = aim - T, way = Math.sign(d);
    if (!d) return;
    if (T < 9 || WHOLES.some(([a, b]) => (way > 0 ? T >= a && T < b : T > a && T <= b))) {
      const next = T + way * Math.min(Math.abs(d), Math.max(1.2, (Math.abs(d) - 1.5) * 2) * dt), stop = WHOLES.flat().concat(9).find((v) => (T - v) * (next - v) < 0);
      T = stop ?? next;
    } else { T += d * (1 - Math.exp(-dt / .12)); if (Math.abs(aim - T) < .002) T = aim; }
  };
  const show = () => {
    const s = scroll, on = (e, yes) => { if (e.classList.toggle('on', yes)) here = e; };
    on(hero, s < .3);
    for (const e of [...says, end]) on(e, T >= e.dataset.from && T < (e.dataset.to || 99) && (e !== says[0] || s > .36));
    frame.classList.toggle('opens', s < .3); frame.classList.toggle('told', s < .3 || says.some((e) => e.classList.contains('on')));
    const down = pile.landed(Math.min(T, HIT)), pill = count.parentElement, middle = (r) => r.x + r.w / 2, under = `${Math.round(lerp(middle(rooms[0]), middle(rooms[1]), ease(seg(s, .24, .7))))}px`;
    pill.classList.toggle('on', down > 1 && T < 7.55); count.textContent = down;
    if (pill.style.left !== under) pill.style.left = under; // under the middle of the pile, which moves a little when the first screen leaves
  };
  // When the frames come too slowly, they get fewer pixels. When that does not help, something else holds them, and the pixels come back.
  let frames = 0, spent = 0, slow = 0, full = 0;
  const pace = (ms) => {
    spent += Math.min(ms, 100);
    if (full < 0 || ++frames < 30) return;
    const mean = spent / frames;
    frames = spent = 0;
    if (slow && mean > slow * .9) { cut = full; full = -1; } else if (mean > 21 && ratio > 1) { slow = mean; full = cut; cut *= .8; } else { slow = 0; return; }
    measure();
  };
  const redraw = () => { if (signal.aborted) return; dirty = false; rest = 0; show(); draw(sceneAt(T, scroll)); };
  const tick = (now) => {
    asked = 0;
    if (devicePixelRatio !== own) return refit(); // the window stands on another display now
    const ms = now - last, dt = Math.min(.05, ms / 1000 || .016), before = T, rush = Math.max(...sway.map((v, i) => Math.abs(lean[i] - v)));
    last = now;
    if (!held) step(dt);
    if (rush > .002) sway = sway.map((v, i) => lerp(v, lean[i], 1 - Math.exp(-dt / .25)));
    const moves = T !== before || dirty || rush > .002;
    if (moves) { if (going) pace(ms); redraw(); } else if (still && rest < REST_FRAMES) still(sceneAt(T, scroll), rest++);
    if (T !== aim || rush > .002 || (still && rest < REST_FRAMES)) later();
    going = moves && asked > 0; // the time of a pause does not count as a slow frame
  };
  const later = () => { if (!asked && seen && !document.hidden && !signal.aborted) asked = requestAnimationFrame(tick); };
  const wake = () => { dirty = true; later(); };
  // Under the rest of the page the film stands still, with its last picture ready for the way back.
  const follow = () => {
    if (held) return;
    const y = scrollY - film.offsetTop, was = seen;
    scroll = Math.max(0, y / eighth); aim = aimAt(scroll); seen = y < hidden;
    if (seen !== was) T = aim;
    if (seen) wake(); else if (was) redraw();
  };
  // A new size empties the canvas, so the picture is made again at once, before the browser shows the page.
  const refit = () => { if (signal.aborted) return; measure(); follow(); redraw(); };
  measure();
  if (signal.aborted) return;
  paint(); follow();
  if (scroll > .1) T = aim;
  const watch = [new ResizeObserver(refit), new MutationObserver(() => { paintFaces(); typed = ''; wake(); })];
  watch[0].observe(stage);
  for (const e of [...widgets, fresh, ask]) watch[1].observe(e, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['style'] });
  addEventListener('scroll', follow, { passive: true, signal });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { paint(); wake(); }, { signal });
  document.addEventListener('visibilitychange', wake, { signal });
  document.fonts.ready.then(refit);
  if (matchMedia('(hover: hover)').matches) addEventListener('pointermove', (e) => { lean = [(e.clientX / innerWidth - .5) * -2, (e.clientY / innerHeight - .5) * 2]; later(); }, { passive: true, signal });
  signal.addEventListener('abort', () => { cancelAnimationFrame(asked); for (const w of watch) w.disconnect(); delete window.story; });
  film.classList.add('ready');
  // For tests and pictures: stand still at a time of the film, with n frames in the picture.
  window.story = {
    at(t, s = scroll, n = 1) {
      held = true; T = aim = t; scroll = s; rest = REST_FRAMES; show();
      const scene = sceneAt(T, s);
      if (n > 1) for (let i = 0; i < n; i++) still(scene, i); else draw(scene);
      gl.finish();
      return { T, W, H, wide, rooms, ratio };
    },
    go() { held = false; follow(); }, get time() { return T; }, get ratio() { return ratio; }, rests: pile.rests,
  };
};

const film = document.getElementById('film'), page = document.documentElement, calm = matchMedia('(prefers-reduced-motion: reduce)');
let here; // the words that came last
// Without the 3D picture, each scene stands in the page as a picture with its words. The page gets much shorter, and the reader keeps the place.
const flat = () => {
  const after = film.nextElementSibling, was = after.getBoundingClientRect().top, far = scrollY > innerHeight / 3;
  film.querySelector('canvas')?.remove();
  page.classList.remove('film');
  if (was < innerHeight / 2) scrollBy({ top: after.getBoundingClientRect().top - was, behavior: 'instant' });
  else if (far && here) here.closest('.scene').scrollIntoView({ behavior: 'instant' });
};
const start = () => {
  if (!page.classList.contains('film')) return;
  if (calm.matches) return flat(); // the setting can change while the graphics are away
  const leave = new AbortController(), canvas = film.querySelector('canvas');
  const stop = () => { leave.abort(); canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext(); flat(); }; // the memory of the graphics is free again
  calm.addEventListener('change', () => { if (calm.matches) stop(); }, { signal: leave.signal });
  canvas.addEventListener('webglcontextlost', (e) => { // the browser takes the graphics away, most of the time to give them back
    e.preventDefault(); leave.abort(); film.classList.remove('ready');
    let left = 5;
    const wait = setInterval(() => { if (!document.hidden && left-- < 1) { clearInterval(wait); flat(); } }, 1000);
    canvas.addEventListener('webglcontextrestored', () => { clearInterval(wait); start(); }, { once: true });
  }, { once: true, signal: leave.signal });
  play(film, leave.signal, stop).catch((e) => { if (!leave.signal.aborted) { console.error(e); stop(); } });
};
if (film) start();
