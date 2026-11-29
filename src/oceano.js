// ===== Mar isométrico =====
const SIZE = 200, HALF = SIZE / 2, DEPTH = 46, SEG = 256;
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputEncoding = THREE.sRGBEncoding;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.setClearColor(0x000000, 0);
document.getElementById("view").appendChild(renderer.domElement);
const scene = new THREE.Scene();

// ---- cámara isométrica ----
let zoom = 1.6, azim = Math.PI / 4, elev = Math.atan(1 / Math.SQRT2);
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -2000, 4000);
const target = new THREE.Vector3();
function fitCamera() {
  const a = innerWidth / innerHeight, s = 150 / zoom;
  camera.left = -s * a; camera.right = s * a; camera.top = s; camera.bottom = -s;
  camera.updateProjectionMatrix();
}
function placeCamera() {
  const d = 600;
  camera.position.set(target.x + d * Math.cos(elev) * Math.sin(azim), target.y + d * Math.sin(elev), target.z + d * Math.cos(elev) * Math.cos(azim));
  camera.lookAt(target);
}
fitCamera(); placeCamera();

// ---- olas de Gerstner (mismo cálculo en GPU y CPU) ----
const NW = 8;
const BASE = [ // longitud de onda, ángulo relativo al viento, peso
  [62, 0.0, 1.0], [41, 0.35, 0.8], [29, -0.45, 0.65], [19, 0.8, 0.5],
  [13, -0.9, 0.42], [8.5, 0.25, 0.35], [6.1, -0.2, 0.3], [4.3, 1.1, 0.25]
];
const waves = BASE.map(() => new THREE.Vector4());
let wind = 0.55, windDir = 0.6;
function updateWaves() {
  const tot = BASE.reduce((s, b) => s + b[2], 0);
  BASE.forEach((b, i) => {
    const ang = windDir + b[1], steep = (0.12 + 0.85 * wind) * b[2] / tot * 0.95;
    waves[i].set(Math.cos(ang), Math.sin(ang), steep, b[0] * (0.7 + 0.6 * wind));
  });
}
updateWaves();
function gerstner(x, z, t, out) {
  let dx = 0, dy = 0, dz = 0;
  for (const w of waves) {
    const k = 2 * Math.PI / w.w, c = Math.sqrt(9.8 / k), a = w.z / k;
    const f = k * (w.x * x + w.y * z - c * t);
    dx += w.x * a * Math.cos(f); dz += w.y * a * Math.cos(f); dy += a * Math.sin(f);
  }
  out.set(dx, dy, dz); return out;
}
const _d = new THREE.Vector3();
function surfaceAt(x, z, t) { // altura del agua en (x,z) invirtiendo el desplazamiento horizontal
  let px = x, pz = z;
  for (let i = 0; i < 4; i++) { gerstner(px, pz, t, _d); px = x - _d.x; pz = z - _d.z; }
  gerstner(px, pz, t, _d); return _d.y + hfAt(x, z);
}

const GLSL_WAVES = `
uniform vec4 uW[${NW}]; uniform float uTime; uniform sampler2D uHF; uniform float uHalf;
float hf(vec2 p){ return texture2D(uHF, (p + uHalf) / (2.*uHalf)).r; }
vec3 gerst(vec2 p, out vec3 T, out vec3 B, out float J){
  vec3 d = vec3(0.); T = vec3(1.,0.,0.); B = vec3(0.,0.,1.);
  float jxx=1., jzz=1., jxz=0.;
  for(int i=0;i<${NW};i++){
    vec4 w = uW[i]; float k = 6.28318/w.w; float c = sqrt(9.8/k); float a = w.z/k;
    float f = k*(dot(w.xy,p) - c*uTime); float s = sin(f), co = cos(f);
    d.x += w.x*a*co; d.z += w.y*a*co; d.y += a*s;
    T += vec3(-w.x*w.x*w.z*s, w.x*w.z*co, -w.x*w.y*w.z*s);
    B += vec3(-w.x*w.y*w.z*s, w.y*w.z*co, -w.y*w.y*w.z*s);
    jxx -= w.x*w.x*w.z*s; jzz -= w.y*w.y*w.z*s; jxz -= w.x*w.y*w.z*s;
  }
  J = jxx*jzz - jxz*jxz;
  return d;
}`;

const GLSL_COMMON = `
uniform vec3 uSun; uniform vec3 uSunCol; uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uView;
vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.,1.); }
vec3 sky(vec3 r){
  float h = clamp(r.y, 0., 1.);
  vec3 s = mix(uHorizon, uZenith, pow(h, 0.55));
  float sd = max(dot(r, uSun), 0.);
  s += uSunCol * (pow(sd, 900.)*30. + pow(sd, 12.)*0.35);
  return s;
}
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float v=0., a=.5; for(int i=0;i<5;i++){ v+=a*noise(p); p=p*2.03+vec2(1.7,9.2); a*=.5; } return v; }
`;

// ---- campo de ondas interactivo (ecuación de onda en CPU) ----
const HFN = 192, CELL = SIZE / HFN;
const hH = new Float32Array(HFN * HFN), hV = new Float32Array(HFN * HFN);
const hfData = new Uint16Array(HFN * HFN);
const hfTex = new THREE.DataTexture(hfData, HFN, HFN, THREE.RedFormat, THREE.HalfFloatType);
hfTex.magFilter = hfTex.minFilter = THREE.LinearFilter; hfTex.needsUpdate = true;
function hfStep() {
  const N = HFN;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i;
    const l = hH[i > 0 ? k - 1 : k], r = hH[i < N - 1 ? k + 1 : k], u = hH[j > 0 ? k - N : k], d = hH[j < N - 1 ? k + N : k];
    hV[k] += ((l + r + u + d) * 0.25 - hH[k]) * 0.9;
    hV[k] *= 0.992;
  }
  let m = 0, mv = 0;
  for (let k = 0; k < N * N; k++) { hH[k] += hV[k]; m += hH[k]; mv += hV[k]; }
  m /= N * N; mv /= N * N;
  for (let k = 0; k < N * N; k++) { // sin deriva: el agua ni aparece ni desaparece
    let h = (hH[k] - m) * 0.998; hV[k] -= mv;
    hH[k] = h > 4 ? 4 : h < -4 ? -4 : h;
  }
}
function hfUpload() {
  const t = THREE.DataUtils.toHalfFloat;
  for (let k = 0; k < HFN * HFN; k++) hfData[k] = t(hH[k]);
  hfTex.needsUpdate = true;
}
function hfAt(x, z) {
  const fx = (x + HALF) / CELL - 0.5, fz = (z + HALF) / CELL - 0.5;
  const i = Math.max(0, Math.min(HFN - 2, Math.floor(fx))), j = Math.max(0, Math.min(HFN - 2, Math.floor(fz)));
  const tx = Math.min(1, Math.max(0, fx - i)), tz = Math.min(1, Math.max(0, fz - j)), k = j * HFN + i;
  return (hH[k] * (1 - tx) + hH[k + 1] * tx) * (1 - tz) + (hH[k + HFN] * (1 - tx) + hH[k + HFN + 1] * tx) * tz;
}
function disturb(x, z, radius, amount) { // amount>0 levanta, <0 hunde (impulso de velocidad)
  const ci = (x + HALF) / CELL, cj = (z + HALF) / CELL, rc = radius / CELL;
  const i0 = Math.max(1, Math.floor(ci - rc)), i1 = Math.min(HFN - 2, Math.ceil(ci + rc));
  const j0 = Math.max(1, Math.floor(cj - rc)), j1 = Math.min(HFN - 2, Math.ceil(cj + rc));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const d = Math.hypot(i - ci, j - cj) / rc; if (d >= 1) continue;
    hV[j * HFN + i] += amount * 0.5 * (1 + Math.cos(Math.PI * d));
  }
}

const uniforms = {
  uW: { value: waves }, uTime: { value: 0 },
  uSun: { value: new THREE.Vector3() }, uSunCol: { value: new THREE.Color() },
  uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() },
  uView: { value: new THREE.Vector3() }, uHalf: { value: HALF }, uDepth: { value: DEPTH }, uHF: { value: hfTex }
};

// ---- superficie del mar ----
const oceanGeo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG); oceanGeo.rotateX(-Math.PI / 2);
const oceanMat = new THREE.ShaderMaterial({
  uniforms,
  vertexShader: GLSL_WAVES + `
  varying vec3 vPos; varying vec3 vN; varying float vJ; varying float vH; varying vec2 vBase;
  void main(){
    vec2 p = position.xz; vec3 T,B; float J;
    vec3 d = gerst(p, T, B, J);
    float edge = smoothstep(uHalf, uHalf-6., abs(p.x)) * smoothstep(uHalf, uHalf-6., abs(p.y));
    float hi = hf(p);
    vec3 pos = vec3(p.x + d.x*edge, d.y + hi, p.y + d.z*edge);
    vPos = pos; vN = normalize(cross(B, T)); vJ = J; vH = d.y + hi; vBase = p;
    gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.);
  }`,
  fragmentShader: GLSL_COMMON + `
  uniform float uTime; uniform sampler2D uHF; uniform float uHalf;
  float hf(vec2 p){ return texture2D(uHF, (p + uHalf) / (2.*uHalf)).r; }
  varying vec3 vPos; varying vec3 vN; varying float vJ; varying float vH; varying vec2 vBase;
  void main(){
    vec3 N = normalize(vN);
    float he = 2.*uHalf/${HFN}.;
    float hc = hf(vBase);
    float hdx = (hf(vBase+vec2(he,0.)) - hf(vBase-vec2(he,0.)))/(2.*he);
    float hdz = (hf(vBase+vec2(0.,he)) - hf(vBase-vec2(0.,he)))/(2.*he);
    N = normalize(N + vec3(-hdx, 0., -hdz)*1.4);
    // rizado fino
    vec2 q = vBase*0.35; float e = 0.06;
    float n0 = fbm(q + vec2(uTime*0.35, uTime*0.22)) + 0.6*fbm(q*2.3 - vec2(uTime*0.4, -uTime*0.3));
    float nx = fbm(q + vec2(e,0.) + vec2(uTime*0.35, uTime*0.22)) + 0.6*fbm((q+vec2(e,0.))*2.3 - vec2(uTime*0.4, -uTime*0.3));
    float nz = fbm(q + vec2(0.,e) + vec2(uTime*0.35, uTime*0.22)) + 0.6*fbm((q+vec2(0.,e))*2.3 - vec2(uTime*0.4, -uTime*0.3));
    N = normalize(N + vec3(-(nx-n0), 0., -(nz-n0)) * 2.2);
    vec3 V = normalize(uView);
    vec3 L = normalize(uSun);
    float fres = 0.02 + 0.98*pow(1. - max(dot(N, V), 0.), 5.);
    vec3 R = reflect(-V, N); R.y = abs(R.y);
    vec3 refl = sky(R);
    vec3 deep = vec3(0.004, 0.032, 0.07), shallow = vec3(0.02, 0.19, 0.24);
    float h = clamp(vH*0.12 + 0.5, 0., 1.);
    vec3 body = mix(deep, shallow, h*h) * (0.35 + 0.65*max(L.y,0.)) ;
    float sss = pow(max(dot(V, -L) , 0.) , 3.) * max(vH,0.) * 0.08 + max(vH,0.)*0.012;
    body += vec3(0.0, 0.32, 0.28) * sss * uSunCol;
    body += vec3(0.0,0.06,0.07) * max(dot(N,L),0.) * 0.6;
    vec3 col = mix(body, refl, fres);
    vec3 Hh = normalize(L + V);
    col += uSunCol * pow(max(dot(N, Hh), 0.), 420.) * 6.0;
    col += uSunCol * pow(max(dot(N, Hh), 0.), 60.) * 0.12;
    // espuma en las crestas
    float fm = smoothstep(0.62, 0.15, vJ);
    float fn = fbm(vBase*0.9 + vec2(uTime*0.5, 0.)) * fbm(vBase*2.7 - vec2(0., uTime*0.6));
    float foam = clamp(fm * smoothstep(0.08, 0.32, fn) * 1.6, 0., 1.);
    float ripF = smoothstep(0.5, 1.4, length(vec2(hdx,hdz))*2.0 + abs(hc)*0.25);
    foam = max(foam, ripF * smoothstep(0.05, 0.4, fn+0.15) * 0.85);
    vec3 foamCol = vec3(0.9, 0.94, 0.95) * (0.45 + 0.55*max(dot(N, L), 0.)) * (0.4+0.6*uSunCol);
    col = mix(col, foamCol, foam*0.9);
    col = aces(col*1.15);
    gl_FragColor = vec4(pow(col, vec3(1./2.2)), 1.);
  }`
});
const ocean = new THREE.Mesh(oceanGeo, oceanMat); scene.add(ocean);

// ---- paredes laterales (corte del agua) ----
const wallMat = new THREE.ShaderMaterial({
  uniforms, side: THREE.DoubleSide,
  vertexShader: GLSL_WAVES + `
  uniform float uDepth;
  varying float vY; varying vec2 vXZ; varying float vTop;
  void main(){
    vec3 p = position; vec3 T,B; float J;
    float top = uv.y;
    vec3 d = gerst(p.xz, T, B, J);
    float hi = hf(p.xz);
    p.y = mix(-uDepth, d.y + hi, top);
    vY = p.y; vXZ = p.xz; vTop = d.y + hi;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
  }`,
  fragmentShader: GLSL_COMMON + `
  uniform float uDepth; uniform float uTime;
  varying float vY; varying vec2 vXZ; varying float vTop;
  void main(){
    float t = clamp((vTop - vY) / uDepth, 0., 1.);
    vec3 top = vec3(0.03, 0.30, 0.34), bot = vec3(0.004, 0.025, 0.06);
    vec3 col = mix(top, bot, pow(t, 0.6));
    float lb = smoothstep(0.0, 1.2, vTop - vY);
    col = mix(vec3(0.55,0.8,0.82), col, lb);        // línea brillante de la superficie
    float ca = fbm(vec2(vXZ.x + vXZ.y, vY*1.3)*0.18 + vec2(uTime*0.15, -uTime*0.1));
    col += vec3(0.02,0.07,0.07) * pow(ca, 3.) * (1.-t) * 2.5;  // luz difusa
    float l = 0.45 + 0.55*max(uSun.y, 0.15);
    col *= l * (0.5 + 0.5*uSunCol);
    col = aces(col*1.2);
    gl_FragColor = vec4(pow(col, vec3(1./2.2)), 1.);
  }`
});
function wall(x1, z1, x2, z2) {
  const g = new THREE.PlaneGeometry(1, 1, SEG, 1), pos = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const u = uv.getX(i);
    pos.setXYZ(i, x1 + (x2 - x1) * u, 0, z1 + (z2 - z1) * u);
  }
  scene.add(new THREE.Mesh(g, wallMat));
}
wall(-HALF, HALF, HALF, HALF); wall(HALF, HALF, HALF, -HALF); wall(HALF, -HALF, -HALF, -HALF); wall(-HALF, -HALF, -HALF, HALF);

// ---- fondo de arena y base ----
const sandMat = new THREE.MeshStandardMaterial({ color: 0xc2a878, roughness: 1 });
const sand = new THREE.Mesh(new THREE.BoxGeometry(SIZE, 4, SIZE), sandMat); sand.position.y = -DEPTH - 2; scene.add(sand);
const baseMat = new THREE.MeshStandardMaterial({ color: 0x2a2f36, roughness: 0.9 });
const base = new THREE.Mesh(new THREE.BoxGeometry(SIZE + 2, 6, SIZE + 2), baseMat); base.position.y = -DEPTH - 7; scene.add(base);

// ---- luces para los objetos ----
const hemi = new THREE.HemisphereLight(0xbfd8ff, 0x203040, 0.6); scene.add(hemi);
const sunLight = new THREE.DirectionalLight(0xffffff, 1.6); scene.add(sunLight);

