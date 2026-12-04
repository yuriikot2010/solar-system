import * as THREE from 'three';
import { OrbitControls } from './OrbitControls.js?v=35';
import { BODIES, MOONS, MINOR_MOONS, MOON_INFO } from './data.js?v=35';
import { heliocentric, toScene, nowUTC, moonPhase, fmt, DEG, TAU } from './astro.js?v=35';

// ─────────────────────────────────────────────────────────────
//  СЦЕНА
// ─────────────────────────────────────────────────────────────
const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.0;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x030408);

const camera = new THREE.PerspectiveCamera(48, innerWidth / innerHeight, 0.002, 4000);
camera.position.set(-7, 9, 12);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 0.05;
controls.maxDistance = 120;
controls.maxPolarAngle = Math.PI;
controls.zoomSpeed = 1.2;
controls.enablePan = true;
controls.panSpeed = 0.8;
controls.screenSpacePanning = true;
controls.target.set(0, 0, 0);

// ─────────────────────────────────────────────────────────────
//  ЗАВАНТАЖЕННЯ ТЕКСТУР
// ─────────────────────────────────────────────────────────────
const texLoader = new THREE.TextureLoader();
const texCache = new Map();
const pending = new Set();
let totalTex = 0, loadedTex = 0;
const progressEl = document.getElementById('loader-progress');

function tex(file, opts = {}) {
  const key = file + JSON.stringify(opts);
  if (texCache.has(key)) return texCache.get(key);
  const t = texLoader.load(`./assets/${file}`, () => { loadedTex++; progressEl.style.width = `${Math.round(loadedTex / totalTex * 100)}%`; });
  totalTex++;
  t.colorSpace = opts.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  if (opts.wrapT) t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  texCache.set(key, t);
  return t;
}

// Procedural Saturn ring texture (radial rings with Cassini division)
function saturnRingTexture() {
  const w = 1024, h = 8;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  // Radial profile from inner (left) to outer (right). C ring faint, B ring bright, Cassini gap, A ring, Encke gap
  const stops = [
    [0.00, [60, 50, 40, 0]], [0.06, [120, 100, 80, 70]], [0.20, [160, 140, 110, 120]],
    [0.22, [200, 180, 140, 200]], [0.50, [220, 200, 160, 235]], [0.58, [150, 130, 100, 170]],
    [0.61, [40, 35, 30, 30]], [0.635, [40, 35, 30, 30]], [0.65, [170, 150, 120, 180]],
    [0.88, [150, 130, 105, 160]], [0.895, [60, 50, 40, 60]], [0.91, [140, 125, 100, 140]], [1.00, [90, 80, 65, 0]],
  ];
  for (let x = 0; x < w; x++) {
    const u = x / w;
    let i = 0; while (i < stops.length - 2 && stops[i + 1][0] < u) i++;
    const [u0, c0] = stops[i], [u1, c1] = stops[i + 1];
    const t = (u - u0) / (u1 - u0 || 1);
    const noise = 1 - 0.12 * Math.abs(Math.sin(x * 1.7) * Math.sin(x * 0.31));
    const col = c0.map((v, k) => (v + (c1[k] - v) * t) * (k === 3 ? 1 : noise));
    g.fillStyle = `rgba(${col[0] | 0},${col[1] | 0},${col[2] | 0},${col[3] / 255})`;
    g.fillRect(x, 0, 1, h);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.ClampToEdgeWrapping;
  return t;
}

function uranusRingTexture() {
  const w = 512, h = 4;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  for (let x = 0; x < w; x++) {
    const u = x / w;
    const bands = [[0.55, 0.58], [0.7, 0.72], [0.9, 0.97]];
    let a = 0;
    for (const [s, e] of bands) if (u >= s && u <= e) a = 0.35;
    g.fillStyle = `rgba(160, 210, 225, ${a})`; g.fillRect(x, 0, 1, h);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// ─────────────────────────────────────────────────────────────
//  МАСШТАБИ
// ─────────────────────────────────────────────────────────────
// Distances: 1 AU = 1 scene unit (compressed for outer planets for readability).
// ── Масштаб ──────────────────────────────────────────────────
// 'overview' (за замовч.): відстані стиснуті, планети збільшені — зручно оглядати.
// 'real': 1 а.о. = 10 одиниць, розміри тіл у справжній пропорції до орбіт
//         (Земля ≈ 0.0043 — тобто на екрані ледь видимий; так і має бути).
let scaleMode = 'overview';
const DIST_SCALE_COMPRESSED = d => Math.pow(d, 0.58) * 1.25 + 0.35;
const DIST_SCALE_REAL = d => d * 10;
let DIST_SCALE = DIST_SCALE_COMPRESSED;
const SUN_R_OVERVIEW = 0.8, SUN_R_REAL = 10 * 0.00465; // 696 340 км / 1 а.о.
let SUN_R = SUN_R_OVERVIEW;
const R_SCALE_OVERVIEW = r => 0.07 + Math.pow(r / 6371, 0.5) * 0.17;
const R_SCALE_REAL = r => Math.max((r / 149597870.7) * 10, 0.0012); // floor ≈ 18 000 km so small moons/comet are not sub-pixel
let R_SCALE = R_SCALE_OVERVIEW;
const SUN_RADIUS_KM = 696340;

// ─────────────────────────────────────────────────────────────
//  ОСВІТЛЕННЯ
// ─────────────────────────────────────────────────────────────
scene.add(new THREE.HemisphereLight(0x8fa3c8, 0x1a1f2e, 0.55));
scene.add(new THREE.AmbientLight(0x4a5a78, 0.35));
// decay=0: in our compressed scale (Neptune ≈ 9 units) an inverse-square light would leave outer planets pitch black. Constant falloff gives every planet equal sunlight, which is what the viewer expects.
const sunLight = new THREE.PointLight(0xfff2d8, 3.2, 0, 0);
scene.add(sunLight);

// ─────────────────────────────────────────────────────────────
//  ЗІРКИ
// ─────────────────────────────────────────────────────────────
function makeStars(count, radius, size, color) {
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const v = new THREE.Vector3().randomDirection().multiplyScalar(radius * (0.85 + Math.random() * 0.3));
    pos.set([v.x, v.y, v.z], i * 3);
    const temp = Math.random();
    c.setHSL(temp < 0.12 ? 0.08 : temp < 0.3 ? 0.6 : 0.0, temp < 0.3 ? 0.5 : 0.1, 0.75 + Math.random() * 0.25);
    col.set([c.r, c.g, c.b], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const m = new THREE.PointsMaterial({ size, vertexColors: true, sizeAttenuation: false, transparent: true, opacity: 0.95, depthWrite: false });
  return new THREE.Points(g, m);
}
scene.add(makeStars(6500, 900, 1.4, 0xffffff));
scene.add(makeStars(900, 900, 2.6, 0xffffff));

// Milky Way band (faint, procedural)
(function milkyWay() {
  const c = document.createElement('canvas'); c.width = 2048; c.height = 1024;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, c.height);
  grad.addColorStop(0.30, 'rgba(0,0,0,0)'); grad.addColorStop(0.46, 'rgba(140,150,190,0.10)');
  grad.addColorStop(0.5, 'rgba(190,200,230,0.22)'); grad.addColorStop(0.54, 'rgba(140,150,190,0.10)'); grad.addColorStop(0.70, 'rgba(0,0,0,0)');
  g.fillStyle = grad; g.fillRect(0, 0, c.width, c.height);
  for (let i = 0; i < 5000; i++) {
    const x = Math.random() * c.width, y = c.height / 2 + (Math.random() + Math.random() + Math.random() - 1.5) * c.height * 0.16;
    g.fillStyle = `rgba(255,255,255,${Math.random() * 0.5})`; g.fillRect(x, y, 1, 1);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({ map: t, side: THREE.BackSide, transparent: true, opacity: 0.55, depthWrite: false });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(950, 48, 24), mat);
  sky.rotation.set(Math.PI / 2, 0, 0.5);
  scene.add(sky);
})();

// ─────────────────────────────────────────────────────────────
//  СОНЦЕ
// ─────────────────────────────────────────────────────────────
const sunGroup = new THREE.Group();
const sunMat = new THREE.MeshBasicMaterial({ map: tex('2k_sun.jpg'), color: 0xe8c27a });
const sunMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 64), sunMat);
sunMesh.scale.setScalar(SUN_R);
sunMesh.userData.bodyId = 'sun';
sunGroup.add(sunMesh);
// Corona / glow sprite
function glowSprite(color, size, intensity = 1) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  grad.addColorStop(0, `rgba(${color},${0.9 * intensity})`); grad.addColorStop(0.25, `rgba(${color},${0.35 * intensity})`);
  grad.addColorStop(0.6, `rgba(${color},${0.08 * intensity})`); grad.addColorStop(1, `rgba(${color},0)`);
  g.fillStyle = grad; g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.SpriteMaterial({ map: t, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const s = new THREE.Sprite(m); s.scale.set(size, size, 1); return s;
}
const sunGlow = glowSprite('255,180,80', 4.5, 0.75); sunGlow.userData.k = 4.5; sunGroup.add(sunGlow);
const sunGlow2 = glowSprite('255,230,190', 2.4, 0.6); sunGlow2.userData.k = 2.4; sunGroup.add(sunGlow2);
scene.add(sunGroup);

// ─────────────────────────────────────────────────────────────
//  ПЛАНЕТИ
// ─────────────────────────────────────────────────────────────
const bodies = {};    // id -> runtime object
const pickables = []; // meshes for raycasting
pickables.push(sunMesh);
// Invisible click proxies: in real scale bodies are sub-pixel, so give every
// body a minimum click radius (invisible material still raycasts).
const proxyMat = new THREE.MeshBasicMaterial({ visible: false });
const proxyGeo = new THREE.SphereGeometry(1, 12, 8);
function makePickProxy(id, parentGroup) {
  const p = new THREE.Mesh(proxyGeo, proxyMat);
  p.userData.bodyId = id; parentGroup.add(p); pickables.push(p);
  return p;
}
const sunProxy = makePickProxy('sun', sunGroup);
function sizeSunProxy() { sunProxy.scale.setScalar(Math.max(SUN_R * 2, scaleMode === 'real' ? 0.5 : SUN_R * 2)); }
const orbitLines = new THREE.Group(); scene.add(orbitLines);
const planetGroup = new THREE.Group(); scene.add(planetGroup);
const moonGroup = new THREE.Group(); scene.add(moonGroup);

const ECLIPTIC = 23.44 * DEG;
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);

function createBody(id) {
  const d = BODIES[id];
  const rt = { id, data: d, group: new THREE.Group(), tiltGroup: new THREE.Group(), spinGroup: new THREE.Group() };
  const R = id === 'sun' ? SUN_R : R_SCALE(d.radius);
  rt.R = R; rt.radiusKm = d.radius; rt.baseR = R;
  if (id === 'sun') { bodies[id] = rt; return rt; }

  // Orbit line (sampled with real elements so eccentric/inclined orbits look right)
  // Orbit ellipse sampled geometrically from the elements
  const [a, e, inc, O, w] = d.orbit;
  const ellipse = [];
  for (let k = 0; k <= 360; k += 2) {
    const E = k * DEG;
    const xp = a * (Math.cos(E) - e), yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
    const om = (id === 'halley' ? w : w - O) * DEG, node = O * DEG, I = inc * DEG;
    const cw = Math.cos(om), sw = Math.sin(om), cO = Math.cos(node), sO = Math.sin(node), ci = Math.cos(I), si = Math.sin(I);
    const x = (cw * cO - sw * sO * ci) * xp + (-sw * cO - cw * sO * ci) * yp;
    const y = (cw * sO + sw * cO * ci) * xp + (-sw * sO + cw * cO * ci) * yp;
    const z = (sw * si) * xp + (cw * si) * yp;
    const s = toScene({ x, y, z });
    ellipse.push(new THREE.Vector3(s.x, s.y, s.z)); // raw AU
  }
  const og = new THREE.BufferGeometry().setFromPoints(ellipse);
  const om = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.42, vertexColors: true });
  rt.orbitLine = new THREE.Line(og, om);
  rt.orbitEllipse = ellipse; // unscaled unit vectors (real AU direction × ratio) — rebuilt on scale change
  rt.buildOrbitPoints = () => {
    const pts = rt.orbitEllipse.map(v => { const rr = Math.hypot(v.x, v.y, v.z) || 1; const dd = DIST_SCALE(rr) / rr; return new THREE.Vector3(v.x * dd, v.y * dd, v.z * dd); });
    rt.orbitLine.geometry.setFromPoints(pts);
    rt.orbitLine.geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(pts.length * 3).fill(1), 3));
  };
  // Brighten the orbit near the planet, fade to dim far away (comet-trail effect)
  rt.updateOrbitGradient = () => {
    const g = rt.orbitLine.geometry; const pos = g.attributes.position, col = g.attributes.color; if (!col) return;
    const p = rt.group.position; const base = new THREE.Color(d.css); const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const dx = pos.getX(i) - p.x, dy = pos.getY(i) - p.y, dz = pos.getZ(i) - p.z; const dist = Math.hypot(dx, dy, dz);
      const k = Math.max(0.25, 1 - dist / 2.5);
      c.copy(base).multiplyScalar(k); col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
  };
  rt.orbitLine.userData.bodyId = id;
  orbitLines.add(rt.orbitLine);

  // Planet mesh
  const mat = new THREE.MeshStandardMaterial({
    map: d.texture ? tex(d.texture) : null,
    bumpMap: d.bump ? tex(d.bump, { srgb: false }) : null, bumpScale: d.bumpScale || 0,
    roughness: 0.9, metalness: 0.0,
  });
  mat.color.set(d.tint || 0xffffff);
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(R, 64, 48), mat);
  mesh.userData.bodyId = id;
  rt.mesh = mesh; rt.mat = mat;
  rt.spinGroup.add(mesh);
  pickables.push(mesh);
  rt.pickProxy = makePickProxy(id, rt.group);
  rt.pickProxy.scale.setScalar(R * 1.5);

  // Earth extras: specular ocean + clouds + night lights
  if (id === 'earth') {
    mat.roughnessMap = tex('earthspec1k.jpg', { srgb: false }); mat.roughness = 1; mat.metalness = 0.05;
    const clouds = new THREE.Mesh(new THREE.SphereGeometry(R * 1.012, 64, 48), new THREE.MeshStandardMaterial({ map: tex('2k_earth_clouds.jpg'), transparent: true, opacity: 0.75, depthWrite: false, roughness: 1, color: 0xdfe6ee }));
    rt.clouds = clouds; rt.spinGroup.add(clouds);
    const lights = new THREE.Mesh(new THREE.SphereGeometry(R * 1.004, 64, 48), new THREE.MeshBasicMaterial({ map: tex('2k_earth_nightmap.jpg'), blending: THREE.AdditiveBlending, transparent: true, opacity: 0.85, depthWrite: false }));
    rt.lights = lights; rt.spinGroup.add(lights);
    const atm = new THREE.Mesh(new THREE.SphereGeometry(R * 1.05, 48, 32), new THREE.MeshBasicMaterial({ color: 0x4a90ff, transparent: true, opacity: 0.10, side: THREE.BackSide, blending: THREE.AdditiveBlending, depthWrite: false }));
    rt.spinGroup.add(atm);
  }
  if (id === 'venus') {
    const atm = new THREE.Mesh(new THREE.SphereGeometry(R * 1.04, 48, 32), new THREE.MeshBasicMaterial({ color: 0xe8c993, transparent: true, opacity: 0.10, side: THREE.BackSide, blending: THREE.AdditiveBlending, depthWrite: false }));
    rt.spinGroup.add(atm);
  }
  if (id === 'mars') {
    const atm = new THREE.Mesh(new THREE.SphereGeometry(R * 1.04, 48, 32), new THREE.MeshBasicMaterial({ color: 0xd9623a, transparent: true, opacity: 0.07, side: THREE.BackSide, blending: THREE.AdditiveBlending, depthWrite: false }));
    rt.spinGroup.add(atm);
  }

  // Rings
  if (d.ring) {
    const inner = R * d.ring.inner, outer = R * d.ring.outer;
    const geo = new THREE.RingGeometry(inner, outer, 180, 1);
    // remap UVs so u goes radially (needed by our 1D ring texture)
    const pos = geo.attributes.position, uv = geo.attributes.uv;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      uv.setXY(i, (v.length() - inner) / (outer - inner), 0.5);
    }
    const rtex = id === 'uranus' ? uranusRingTexture() : saturnRingTexture();
    const rmat = new THREE.MeshStandardMaterial({ map: rtex, transparent: true, side: THREE.DoubleSide, roughness: 0.9, alphaTest: 0.02, depthWrite: false });
    if (d.ring.color) rmat.color.set(d.ring.color);
    const ring = new THREE.Mesh(geo, rmat);
    ring.rotation.x = -Math.PI / 2;
    ring.userData.bodyId = id;
    rt.spinGroup.add(ring);
    rt.ring = ring;
    pickables.push(ring);
  }

  // Axis tilt (rotate the whole spin group)
  rt.tiltGroup.rotation.z = -(d.tilt || 0) * DEG;
  rt.tiltGroup.add(rt.spinGroup);
  rt.tiltGroup.scale.setScalar(1);
  rt.group.add(rt.tiltGroup);
  planetGroup.add(rt.group);

  // Highlight ring (shown on hover/selection)
  const hl = new THREE.Mesh(new THREE.RingGeometry(R * 1.5, R * 1.54, 96), new THREE.MeshBasicMaterial({ color: new THREE.Color(d.css), transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
  hl.rotation.x = -Math.PI / 2; hl.visible = false;
  rt.highlight = hl; rt.group.add(hl);

  bodies[id] = rt;
  return rt;
}
function makeHighlight(rt, R) {
  const hl = new THREE.Mesh(new THREE.RingGeometry(R * 1.18, R * 1.22, 96), new THREE.MeshBasicMaterial({ color: 0xffc76b, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
  hl.rotation.x = -Math.PI / 2; hl.visible = false; rt.group.add(hl); rt.highlight = hl;
}

// Halley: comet with tail
function createComet() {
  const rt = createBody('halley');
  rt.mesh.geometry.dispose();
  rt.mesh.geometry = new THREE.IcosahedronGeometry(rt.R * 0.9, 1);
  rt.mat.map = null; rt.mat.color.set(0xb8c8d8); rt.mat.roughness = 1;
  // Tail: two cones (dust + ion) pointing anti-sunward, length by distance
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xd8e8ff, transparent: true, opacity: 0.35, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
  const tail = new THREE.Mesh(new THREE.ConeGeometry(rt.R * 1.2, 1, 24, 1, true), tailMat);
  tail.geometry.translate(0, 0.5, 0); // base at origin, tip at +y
  const tail2 = new THREE.Mesh(new THREE.ConeGeometry(rt.R * 0.5, 1, 16, 1, true), tailMat.clone());
  tail2.material.opacity = 0.6; tail2.geometry.translate(0, 0.5, 0);
  const tails = new THREE.Group(); tails.add(tail, tail2); tails.rotation.x = Math.PI; rt.tailBaseR = rt.R;
  rt.tail = tail; rt.tail2 = tail2;
  rt.tiltGroup.add(tails); rt.tails = tails;
  const glow = glowSprite('190,220,255', rt.R * 6, 0.8); rt.tiltGroup.add(glow); rt.cometGlow = glow;
  return rt;
}

// ─────────────────────────────────────────────────────────────
//  СУПУТНИКИ
// ─────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────
//  ПРОЦЕДУРНІ ТЕКСТУРИ СУПУТНИКІВ (для тих, кого немає в наборах)
//  Io — сірчано-жовтий з вулканами; Європа — лід з лінеями;
//  Ганімед — темний кратерований + світлі борозни; Каллісто —
//  щільно кратерований; Енцелад — білий з «тигровими смугами»;
//  Тритон — рожевий азотний лід; Харон — сірий з червоною шапкою.
// ─────────────────────────────────────────────────────────────
function moonTexture(id) {
  const w = 1024, h = 512;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  let seed = 7; for (const ch of id) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const blob = (x, y, r, col, a) => {
    g.globalAlpha = a; g.fillStyle = col;
    const rx = r * (0.7 + rnd() * 0.6), ry = r * (0.5 + rnd() * 0.5), rot = rnd() * Math.PI;
    for (const ox of (x < r ? [0, w] : x > w - r ? [0, -w] : [0])) {
      g.beginPath(); g.ellipse(x + ox, y, rx, ry, rot, 0, TAU); g.fill();
    }
    g.globalAlpha = 1;
  };
  const speckle = (n, rMin, rMax, cols, aMax) => {
    for (let i = 0; i < n; i++) blob(rnd() * w, rnd() * h, rMin + rnd() * (rMax - rMin), cols[(rnd() * cols.length) | 0], 0.05 + rnd() * aMax);
  };
  const crater = (x, y, r) => {
    blob(x, y, r, 'rgba(20,15,10,0.30)', 1);
    g.strokeStyle = 'rgba(255,250,240,0.35)'; g.lineWidth = Math.max(1, r * 0.2);
    g.beginPath(); g.arc(x, y, r * 0.8, 0, TAU); g.stroke();
  };
  const curve = (y0, amp, col, lw, alpha) => {
    g.globalAlpha = alpha; g.strokeStyle = col; g.lineWidth = lw; g.beginPath();
    const ph = rnd() * TAU, f = 1 + rnd() * 3;
    for (let x = 0; x <= w; x += 8) { const y = y0 + Math.sin(x / w * TAU * f + ph) * amp; x === 0 ? g.moveTo(x, y) : g.lineTo(x, y); }
    g.stroke(); g.globalAlpha = 1;
  };
  g.fillStyle = '#888'; g.fillRect(0, 0, w, h);
  if (id === 'io') {
    g.fillStyle = '#d9b23c'; g.fillRect(0, 0, w, h);
    speckle(500, 4, 28, ['#c99a2e', '#e8cf6a', '#b8792a', '#e2c74d', '#a8641e'], 0.30);
    for (let i = 0; i < 45; i++) { const x = rnd() * w, y = h * 0.15 + rnd() * h * 0.7, r = 2 + rnd() * 8;
      blob(x, y, r * 2.2, '#f0e6a0', 0.35); blob(x, y, r, '#2e2010', 0.85); }
    speckle(30, 6, 20, ['#f2ead0', '#fff8e0'], 0.4);
  } else if (id === 'europa') {
    g.fillStyle = '#e9e2d2'; g.fillRect(0, 0, w, h);
    speckle(220, 3, 16, ['#ded4c0', '#f4eee2', '#d8ccb8'], 0.18);
    for (let i = 0; i < 70; i++) {
      const y0 = rnd() * h, amp = 8 + rnd() * 50, lw = 0.6 + rnd() * 2.6;
      curve(y0, amp, i % 3 ? '#9a6248' : '#b8785a', lw, 0.18 + rnd() * 0.4);
      if (rnd() < 0.3) curve(y0 + 1.5, amp, '#f6f0e4', lw * 0.5, 0.35);
    }
    for (let i = 0; i < 12; i++) crater(rnd() * w, rnd() * h, 2 + rnd() * 5);
  } else if (id === 'ganymede') {
    g.fillStyle = '#8a7f72'; g.fillRect(0, 0, w, h);
    speckle(60, 40, 130, ['#5f564c', '#6e6459', '#57504a'], 0.45);
    for (let i = 0; i < 14; i++) { const y0 = rnd() * h, amp = 5 + rnd() * 20;
      for (let k = 0; k < 7; k++) curve(y0 + k * 3, amp, '#b8ac9c', 1.2, 0.22); }
    speckle(160, 2, 9, ['#9c9184', '#a89c8d'], 0.3);
    for (let i = 0; i < 90; i++) crater(rnd() * w, rnd() * h, 1.5 + rnd() * 6);
  } else if (id === 'callisto') {
    g.fillStyle = '#6b6058'; g.fillRect(0, 0, w, h);
    speckle(500, 2, 12, ['#574e46', '#7d7269', '#4e463f'], 0.35);
    for (let i = 0; i < 320; i++) crater(rnd() * w, rnd() * h, 1 + rnd() * 5);
    for (let i = 0; i < 14; i++) { const x = rnd() * w, y = rnd() * h; blob(x, y, 7 + rnd() * 10, '#c8bca8', 0.5); crater(x, y, 5 + rnd() * 6); }
  } else if (id === 'enceladus') {
    g.fillStyle = '#f4f7f9'; g.fillRect(0, 0, w, h);
    speckle(180, 3, 18, ['#e8eef2', '#ffffff', '#dfe8ee'], 0.2);
    const gr = g.createLinearGradient(0, h * 0.7, 0, h); gr.addColorStop(0, 'rgba(180,210,220,0)'); gr.addColorStop(1, 'rgba(160,200,215,0.35)');
    g.fillStyle = gr; g.fillRect(0, h * 0.7, w, h * 0.3);
    for (let k = 0; k < 4; k++) curve(h * (0.84 + k * 0.035), 6 + rnd() * 8, '#5a8c96', 2.5 + rnd() * 2, 0.5);
    for (let i = 0; i < 40; i++) crater(rnd() * w, rnd() * h * 0.7, 1 + rnd() * 4);
  } else if (id === 'triton') {
    g.fillStyle = '#e8d8d0'; g.fillRect(0, 0, w, h);
    speckle(200, 4, 16, ['#dcc8c0', '#f0e4dc', '#d8bcb4'], 0.22);
    for (let i = 0; i < 240; i++) blob(rnd() * w * 0.55, rnd() * h, 6 + rnd() * 14, '#cbb4ac', 0.22);
    for (let i = 0; i < 35; i++) { const x = w * 0.5 + rnd() * w * 0.5, y = rnd() * h;
      g.globalAlpha = 0.35; g.fillStyle = '#6b5a52'; g.beginPath(); g.ellipse(x, y, 2 + rnd() * 3, 8 + rnd() * 22, 0.2, 0, TAU); g.fill(); g.globalAlpha = 1; }
    const gr = g.createLinearGradient(0, 0, 0, h * 0.2); gr.addColorStop(0, 'rgba(240,230,225,0.5)'); gr.addColorStop(1, 'rgba(240,230,225,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h * 0.2);
  } else if (id === 'charon') {
    g.fillStyle = '#9a948e'; g.fillRect(0, 0, w, h);
    speckle(280, 3, 16, ['#8a847e', '#a8a29c', '#7e7872'], 0.3);
    for (let i = 0; i < 110; i++) crater(rnd() * w, rnd() * h, 1.5 + rnd() * 6);
    const gr = g.createLinearGradient(0, 0, 0, h * 0.22); gr.addColorStop(0, 'rgba(112,66,50,0.85)'); gr.addColorStop(1, 'rgba(112,66,50,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h * 0.22);
    speckle(20, 4, 12, ['#b0aaa4'], 0.3);
  } else {
    g.fillStyle = '#9a948e'; g.fillRect(0, 0, w, h);
    speckle(250, 3, 14, ['#8a847e', '#a8a29c'], 0.3);
    for (let i = 0; i < 100; i++) crater(rnd() * w, rnd() * h, 1.5 + rnd() * 6);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return t;
}

const moons = {};
function createMoon(id, cfg) {
  const parent = bodies[cfg.parent];
  if (!parent) return;
  const R = Math.max(parent.R * 0.12, 0.006 + Math.pow(cfg.radiusKm / 6371, 0.5) * 0.07);
  const Rreal = (cfg.radiusKm / 149597870.7) * 10;
  // Distance: compress real distance relative to parent radius; keep ordering and period correct
  const realRatio = cfg.distKm / BODIES[cfg.parent].radius;
  const distK = 2.2 + Math.pow(realRatio, 0.5) * 0.5;
  const dist = parent.R * distK;
  const mat = new THREE.MeshStandardMaterial({
    map: cfg.texture ? tex(cfg.texture) : moonTexture(id),
    roughness: 1, color: cfg.texture ? (cfg.tint || 0xffffff) : 0xffffff,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(R, 32, 24), mat);
  mesh.userData.bodyId = id; mesh.userData.moonOf = cfg.parent;
  pickables.push(mesh);
  // Orbit ring
  const pts = []; for (let k = 0; k <= 96; k++) pts.push(new THREE.Vector3(Math.cos(k / 96 * TAU) * dist, 0, Math.sin(k / 96 * TAU) * dist));
  const orbit = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.18 }));
  orbit.visible = false;
  parent.group.add(orbit);
  const m = { id, cfg, mesh, orbit, R, Rreal, dist, distK, baseScale: 1, phase: Math.random() * TAU, parent: cfg.parent };
  m.buildOrbit = () => { const pts = []; for (let k = 0; k <= 96; k++) pts.push(new THREE.Vector3(Math.cos(k / 96 * TAU) * m.dist, 0, Math.sin(k / 96 * TAU) * m.dist)); m.orbit.geometry.setFromPoints(pts); };
  parent.group.add(mesh);
  moons[id] = m;
  return m;
}

function createMinorMoon(cfg, parent) {
  const p = bodies[parent];
  const R = Math.max(0.01, Math.pow(cfg.r / 6371, 0.5) * 0.09);
  const dist = p.R * (1.6 + Math.pow(cfg.distKm / BODIES[parent].radius, 0.55) * 0.45);
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(R, 16, 12), new THREE.MeshStandardMaterial({ map: cfg.tex ? tex(cfg.tex) : null, color: cfg.color, roughness: 1 }));
  mesh.userData.minorMoon = true;
  p.group.add(mesh);
  return { mesh, R, dist, periodDays: cfg.periodDays, phase: Math.random() * TAU };
}

// ─────────────────────────────────────────────────────────────
//  АСТЕРОЇДИ
// ─────────────────────────────────────────────────────────────
const asteroidGroup = new THREE.Group(); scene.add(asteroidGroup);
let asteroidMesh;
function createAsteroids() {
  const N = 2600;
  const geo = new THREE.IcosahedronGeometry(1, 0);
  // distort vertices for irregular rocks
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) { const v = new THREE.Vector3().fromBufferAttribute(pos, i).multiplyScalar(0.7 + Math.random() * 0.5); pos.setXYZ(i, v.x, v.y, v.z); }
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: 0x6f675f, roughness: 1, metalness: 0 });
  asteroidMesh = new THREE.InstancedMesh(geo, mat, N);
  asteroidMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const rocks = [];
  for (let i = 0; i < N; i++) {
    const belt = i < 2200 ? 'main' : 'trojan';
    const a = belt === 'main' ? 2.1 + Math.random() * 1.2 : 5.2 + (Math.random() - 0.5) * 0.6;
    rocks.push({
      a, e: Math.random() * 0.18, inc: (Math.random() - 0.5) * 16 * DEG, node: Math.random() * TAU, peri: Math.random() * TAU, M: Math.random() * TAU,
      n: Math.sqrt(1.32712440018e11 / Math.pow(a * 149597870.7, 3)) * 86400, // rad/day
      size: 0.0025 + Math.pow(Math.random(), 3) * 0.011, spin: Math.random() * TAU, spinRate: (Math.random() - 0.5) * 2,
      trojanOffset: belt === 'trojan' ? (i % 2 ? 60 : -60) * DEG : 0, // L4/L5 (approx)
    });
  }
  asteroidMesh.userData.rocks = rocks;
  asteroidGroup.add(asteroidMesh);
}

// Kuiper belt hint (faint ring of points 38–48 AU)
(function kuiper() {
  const N = 1400; const pos = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const r = DIST_SCALE(38 + Math.random() * 10), th = Math.random() * TAU;
    pos.set([Math.cos(th) * r, (Math.random() - 0.5) * 0.5, Math.sin(th) * r], i * 3);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const m = new THREE.PointsMaterial({ color: 0x7fa6c9, size: 1.3, sizeAttenuation: false, transparent: true, opacity: 0.16, depthWrite: false });
  const p = new THREE.Points(g, m); p.name = 'kuiper'; scene.add(p);
  p.userData.rebuild = (scale) => { const arr = g.attributes.position.array; for (let i = 0; i < N; i++) { const r = scale(38 + ((i * 7919) % 1000) / 100), th = (i * 0.618) % 1 * TAU; arr[i*3] = Math.cos(th) * r; arr[i*3+1] = (((i * 31) % 100) / 100 - 0.5) * (scale === DIST_SCALE_REAL ? 4 : 0.5); arr[i*3+2] = Math.sin(th) * r; } g.attributes.position.needsUpdate = true; };
})();

// ─────────────────────────────────────────────────────────────
//  ПОБУДОВА
// ─────────────────────────────────────────────────────────────
const ORDER = ['sun', 'mercury', 'venus', 'earth', 'mars', 'ceres', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto', 'halley'];
for (const id of ORDER) if (id !== 'halley') createBody(id); // halley is built by createComet() below
makeHighlight(bodies.sun, 1.0);
createComet();
const moonIds = Object.keys(MOONS);
for (const id of moonIds) createMoon(id, MOONS[id]);
const minorMoons = [];
for (const [parent, list] of Object.entries(MINOR_MOONS)) for (const cfg of list) minorMoons.push(createMinorMoon(cfg, parent));
createAsteroids();

// Give moons orbit lines visibility tied to parent selection
function setMoonOrbitsVisible(parentId, on) {
  for (const m of Object.values(moons)) if (m.parent === parentId) m.orbit.visible = on;
}

// ─────────────────────────────────────────────────────────────
//  ПЕРЕМИКАННЯ МАСШТАБУ: огляд ↔ реальні пропорції
// ─────────────────────────────────────────────────────────────
function setScaleMode(mode) {
  scaleMode = mode;
  const real = mode === 'real';
  DIST_SCALE = real ? DIST_SCALE_REAL : DIST_SCALE_COMPRESSED;
  R_SCALE = real ? R_SCALE_REAL : R_SCALE_OVERVIEW;
  SUN_R = real ? SUN_R_REAL : SUN_R_OVERVIEW;
  // Sun
  sunMesh.scale.setScalar(SUN_R);
  sunGlow.scale.setScalar(SUN_R * sunGlow.userData.k); sunGlow2.scale.setScalar(SUN_R * sunGlow2.userData.k);
  bodies.sun.R = SUN_R; bodies.sun.highlight.scale.setScalar(SUN_R / 1.0);
  sizeSunProxy();
  // Planets: mesh geometry was built at baseR (overview) → scale group to new R
  for (const id of ORDER) {
    if (id === 'sun') continue;
    const rt = bodies[id];
    const newR = R_SCALE(rt.radiusKm); rt.R = newR;
    rt.tiltGroup.scale.setScalar(newR / rt.baseR);
    rt.highlight.scale.setScalar(newR / rt.baseR);
    rt.pickProxy.scale.setScalar(Math.max(newR * 1.5, real ? 0.3 : newR * 1.5));
    rt.buildOrbitPoints();
  }
  // Moons: display floor keeps tiny moons renderable; orbit floor keeps them
  // outside the (floored) planet disc so Phobos/Deimos never hide inside Mars.
  const moonsByParent = {};
  for (const m of Object.values(moons)) {
    const parent = bodies[m.parent];
    const newR = real ? Math.max(m.Rreal, parent.R * 0.03) : m.R;
    m.baseScale = newR / m.R;
    m.dispR = newR;
    m.mesh.scale.setScalar(m.baseScale);
    m.dist = real ? (m.cfg.distKm / 149597870.7) * 10 : parent.R * m.distK;
    (moonsByParent[m.parent] = moonsByParent[m.parent] || []).push(m);
  }
  if (real) for (const list of Object.values(moonsByParent)) {
    const pR = bodies[list[0].parent].R;
    list.sort((a, b) => a.dist - b.dist);
    let prevD = 0, prevR = 0;
    for (const m of list) {
      m.dist = Math.max(m.dist, pR + m.dispR + pR * 0.15, prevD + (prevR + m.dispR) * 1.8);
      prevD = m.dist; prevR = m.dispR;
    }
  }
  for (const m of Object.values(moons)) { m.buildOrbit(); if (real) m.orbit.visible = false; }
  for (const mm of minorMoons) { mm.mesh.visible = !real; }
  scene.getObjectByName('kuiper').userData.rebuild(DIST_SCALE);
  scene.getObjectByName('kuiper').visible = asteroidGroup.visible && !real;
  // Asteroids & Kuiper: distances
  asteroidMesh.userData.real = real;
  // Camera limits
  controls.minDistance = real ? 0.00005 : 0.05;
  controls.maxDistance = real ? 900 : 120;
  // Re-anchor camera
  updatePositions(new Date(simTime));
  if (selectedId) { const cur = selectedId; selectedId = null; setSelected(cur); }
  else { camera.position.set(-7, 9, 12).multiplyScalar(real ? 9 : 1); controls.target.set(0, 0, 0); }
}

// ─────────────────────────────────────────────────────────────
//  МАСШТАБ ЧАСУ
// ─────────────────────────────────────────────────────────────
let simTime = nowUTC().getTime();
let lastTick = performance.now();
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ─────────────────────────────────────────────────────────────
//  ОНОВЛЕННЯ ПОЗИЦІЙ
// ─────────────────────────────────────────────────────────────
const live = {}; // id -> {r, speed, toEarth, elong}
function updatePositions(date) {
  // Sun: real sidereal rotation (~25.05 days at equator), driven by sim date — freezes on pause
  sunMesh.rotation.y = (date.getTime() / 3600000 / 601.2) * TAU;
  const earthP = heliocentric('earth', BODIES.earth.orbit, date);
  for (const id of ORDER) {
    if (id === 'sun') continue;
    const rt = bodies[id]; const p = heliocentric(id, rt.data.orbit, date);
    const s = toScene(p); const d = DIST_SCALE(p.r);
    const len = Math.hypot(s.x, s.y, s.z) || 1;
    rt.group.position.set(s.x / len * d, s.y / len * d, s.z / len * d);
    live[id] = { r: p.r, speed: p.speed, toEarth: Math.hypot(p.x - earthP.x, p.y - earthP.y, p.z - earthP.z), elong: 0 };
    // Axial rotation (real periods; sky-side sign kept)
    const hours = (date.getTime() / 3600000);
    const spin = (hours / rt.data.rotationHours) * TAU;
    rt.spinGroup.rotation.y = spin;
    if (rt.clouds) rt.clouds.rotation.y = spin * 1.04;
    // Halley tail: anti-sunward, length by distance (active near the Sun)
    if (rt.tails) {
      const dir = rt.group.position.clone().normalize();
      rt.tails.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
      const L = Math.max(0.2, 9 / Math.max(p.r, 0.6));
      rt.tail.scale.set(1, L, 1); rt.tail2.scale.set(1, L * 1.8, 1);
      const act = THREE.MathUtils.clamp(2.2 / p.r, 0.05, 1);
      rt.tail.material.opacity = 0.4 * act; rt.tail2.material.opacity = 0.7 * act;
      rt.cometGlow.material.opacity = 0.3 + act * 0.7;
    }
  }
  // Moons: circular approximation with real periods; Moon phase real
  const days = date.getTime() / 86400000;
  for (const m of Object.values(moons)) {
    const ang = (days / m.cfg.periodDays) * TAU + m.phase;
    m.mesh.position.set(Math.cos(ang) * m.dist, 0, Math.sin(ang) * m.dist);
    m.mesh.rotation.y = -ang; // tidally locked
    m.orbit.position.set(0, 0, 0);
  }
  for (const mm of minorMoons) {
    const ang = (days / mm.periodDays) * TAU + mm.phase;
    mm.mesh.position.set(Math.cos(ang) * mm.dist, 0, Math.sin(ang) * mm.dist);
  }
  // Asteroids (Kepler-ish: advance mean anomaly, place on ellipse)
  const rocks = asteroidMesh.userData.rocks;
  const dummy = new THREE.Object3D();
  const T = days; // days since epoch (ok for angular rate)
  for (let i = 0; i < rocks.length; i++) {
    const k = rocks[i];
    const M = k.M + k.n * T + k.trojanOffset;
    const E = M + k.e * Math.sin(M);
    const xp = k.a * (Math.cos(E) - k.e), yp = k.a * Math.sqrt(1 - k.e * k.e) * Math.sin(E);
    // Full 3D rotation (node, inc, peri)
    const cw = Math.cos(k.peri), sw = Math.sin(k.peri), cO = Math.cos(k.node), sO = Math.sin(k.node), ci = Math.cos(k.inc), si = Math.sin(k.inc);
    const X = (cw * cO - sw * sO * ci) * xp + (-sw * cO - cw * sO * ci) * yp;
    const Y = (cw * sO + sw * cO * ci) * xp + (-sw * sO + cw * cO * ci) * yp;
    const Z = (sw * si) * xp + (cw * si) * yp;
    const rr = Math.hypot(X, Y, Z); const d = DIST_SCALE(rr);
    dummy.position.set(X / rr * d, Z / rr * d, -Y / rr * d);
    dummy.rotation.set(k.spin, k.spin * 0.7, 0);
    const s = k.size; dummy.scale.set(s, s * (0.6 + (i % 5) * 0.1), s);
    dummy.updateMatrix(); asteroidMesh.setMatrixAt(i, dummy.matrix);
  }
  asteroidMesh.instanceMatrix.needsUpdate = true;
}

// ─────────────────────────────────────────────────────────────
//  ПІДПИСИ (HTML overlay)
// ─────────────────────────────────────────────────────────────
const labelsEl = document.getElementById('labels');
const labels = {};
for (const id of ORDER) {
  const el = document.createElement('div'); el.className = 'plabel'; el.textContent = BODIES[id].name; el.dataset.id = id;
  el.style.color = BODIES[id].css; labelsEl.appendChild(el); labels[id] = el;
}
for (const [id, cfg] of Object.entries(MOONS)) {
  const el = document.createElement('div'); el.className = 'plabel plabel-moon'; el.textContent = cfg.name; el.dataset.id = id;
  el.style.color = '#' + cfg.color.toString(16).padStart(6, '0'); labelsEl.appendChild(el); labels[id] = el;
}
let labelsOn = true;
const tmpV = new THREE.Vector3(), tmpW = new THREE.Vector3();
const PRIORITY = { sun: 0, jupiter: 1, saturn: 2, uranus: 3, neptune: 4, earth: 5, mars: 6, venus: 7, pluto: 8, halley: 9, mercury: 10, ceres: 11 };
function updateLabels() {
  const w = innerWidth, h = innerHeight;
  const placed = [];
  const order = Object.entries(labels).sort((a, b) => (PRIORITY[a[0]] ?? 99) - (PRIORITY[b[0]] ?? 99));
  for (const [id, el] of order) {
    const rt = bodies[id]; const mn = moons[id];
    let pos, rad;
    if (rt) { pos = rt.group.position; rad = rt.R; if (id === 'sun') { tmpW.set(0, 0, 0); pos = tmpW; } }
    else if (mn) {
      // moon labels: when selected, when its parent is selected, or when camera is near the parent
      const par = bodies[mn.parent];
      const near = camera.position.distanceTo(par.group.position) < par.R * 100;
      if (!(selectedId === id || selectedId === mn.parent || near)) { el.style.opacity = 0; continue; }
      pos = mn.mesh.getWorldPosition(tmpW); rad = mn.R * mn.baseScale;
    } else continue;
    // project the body centre; place the label just above its top edge
    tmpV.copy(pos);
    tmpV.project(camera);
    let vis = labelsOn && tmpV.z < 1 && Math.abs(tmpV.x) < 0.98 && Math.abs(tmpV.y) < 0.98;
    if (vis) {
      // projected pixel radius of the body
      const dist = camera.position.distanceTo(pos);
      const pxPerUnit = (h / 2) / (Math.tan(camera.fov * DEG / 2) * Math.max(dist, 0.000001));
      const rPx = Math.min(rad * pxPerUnit, h * 0.4);
      const px = (tmpV.x + 1) / 2 * w, py = (1 - tmpV.y) / 2 * h - rPx - 14;
      // hide if it would overlap an already-placed (more important) label
      for (const q of placed) if (Math.abs(q[0] - px) < 130 && Math.abs(q[1] - py) < 22) { vis = false; break; }
      if (vis) {
        placed.push([px, py]);
        el.style.transform = `translate(${px}px, ${py}px) translate(-50%, -50%)`;
      }
    }
    el.style.opacity = vis ? 1 : 0;
  }
}

// ─────────────────────────────────────────────────────────────
//  UI: ІНФОРМАЦІЙНА ПАНЕЛЬ
// ─────────────────────────────────────────────────────────────
const info = document.getElementById('info');
const el = id => document.getElementById(id);
let selectedId = null, hoveredId = null;
let cameraAnim = null;
// Camera follow: while a body is selected, the camera rides along with it
const followPos = new THREE.Vector3(); let followActive = false;

function showInfo(id) {
  let d, type, name, tagline, desc, facts, moonsList, links;
  if (BODIES[id]) {
    d = BODIES[id];
    type = d.type; name = d.name; tagline = d.tagline; desc = d.desc; facts = d.facts;
    moonsList = d.moons; links = d.links;
  } else if (MOONS[id]) {
    const m = MOONS[id], mi = MOON_INFO[id] || {};
    type = `Супутник · ${BODIES[m.parent].name}`; name = m.name; tagline = mi.tagline || `Супутник ${BODIES[m.parent].name}`;
    desc = mi.desc || ''; facts = mi.facts || [['Діаметр', `${fmt(m.radiusKm * 2)} км`], ['Період', `${Math.abs(m.periodDays).toFixed(2)} доби`], ['Відстань', `${fmt(m.distKm)} км`]];
    links = [[BODIES[m.parent].name, m.parent]];
    for (const [sid, sc] of Object.entries(MOONS)) if (sc.parent === m.parent && sid !== id) links.push([sc.name, sid]);
  } else return;
  el('info-type').textContent = type;
  el('info-title').textContent = name;
  el('info-title').style.color = d ? d.css : (MOONS[id] ? '#' + MOONS[id].color.toString(16).padStart(6, '0') : '#fff');
  el('info-tagline').textContent = tagline || '';
  el('info-desc').textContent = desc || '';
  // facts
  const fl = el('info-facts'); fl.innerHTML = '';
  for (const [k, v] of facts) { fl.insertAdjacentHTML('beforeend', `<dt>${k}</dt><dd>${v}</dd>`); }
  // live
  const liveEl = el('info-live'); liveEl.innerHTML = '';
  if (d && d.live) for (const [label, fn, fn2] of d.live) {
    const v = safeCall(fn, live[id]); const v2 = fn2 ? safeCall(fn2, live[id]) : '';
    liveEl.insertAdjacentHTML('beforeend', `<dt>${label}</dt><dd>${v}${v2 ? `<small>${v2}</small>` : ''}</dd>`);
  } else if (MOONS[id]) {
    const m = MOONS[id]; const pid = m.parent;
    liveEl.insertAdjacentHTML('beforeend', `<dt>Обертається навколо</dt><dd>${BODIES[pid].name}</dd>`);
    if (id === 'moon') liveEl.insertAdjacentHTML('beforeend', `<dt>Фаза (зараз)</dt><dd>${moonPhaseText()}</dd>`);
    liveEl.insertAdjacentHTML('beforeend', `<dt>Відстань до ${BODIES[pid].name}</dt><dd>${fmt(m.distKm)} км</dd>`);
  }
  // moons chips
  const ms = el('info-moons-section'), mc = el('info-moons');
  mc.innerHTML = '';
  if (moonsList && moonsList.length) {
    ms.hidden = false;
    for (const [n, mid, rKm, per] of moonsList) {
      mc.insertAdjacentHTML('beforeend', `<button class="chip" data-target="${mid}"><span class="chip-dot" style="background:#${MOONS[mid].color.toString(16).padStart(6, '0')}"></span>${n} <span class="chip-metric">Ø ${fmt(rKm * 2)} км</span></button>`);
    }
  } else ms.hidden = true;
  // links chips (mind map edges)
  const ls = el('info-connections'), lc = el('info-links');
  lc.innerHTML = '';
  if (links && links.length) {
    ls.hidden = false;
    for (const [n, target] of links) {
      lc.insertAdjacentHTML('beforeend', `<button class="chip" data-target="${target}">${n} <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg></button>`);
    }
  } else ls.hidden = true;

  info.classList.add('open'); info.setAttribute('aria-hidden', 'false');
}
function safeCall(fn, ctx) { try { return fn(ctx); } catch (e) { return '—'; } }
function hideInfo() { info.classList.remove('open'); info.setAttribute('aria-hidden', 'true'); }

// Selection: highlight + camera fly
function liveTargetOf(id) {
  if (MOONS[id]) return moons[id].mesh.getWorldPosition(new THREE.Vector3());
  return bodies[id] ? bodies[id].group.position : new THREE.Vector3();
}
function setSelected(id, fly = true) {
  selectedId = id;
  if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
  document.querySelectorAll('.node, .node-moon').forEach(n => n.classList.toggle('active', n.dataset.id === id));
  document.querySelectorAll('.node').forEach(n => n.classList.toggle('parent-active', !!(MOONS[id] && MOONS[id].parent === n.dataset.id)));
  for (const [bid, rt] of Object.entries(bodies)) {
    const on = bid === id || (MOONS[id] && MOONS[id].parent === bid);
    rt.highlight.visible = on;
    rt.highlight.material.opacity = on ? 0.9 : 0;
  }
  for (const m of Object.values(moons)) {
    const on = m.id === id;
    m.mesh.scale.setScalar(m.baseScale * (on ? 1.5 : 1));
  }
  showInfo(id);
  setMoonOrbitsVisible(MOONS[id] ? MOONS[id].parent : id, true);
  const prevParent = MOONS[id] ? MOONS[id].parent : id;
  for (const p of Object.values(moons)) if (p.parent !== prevParent) p.orbit.visible = false;
  // camera fly-to
  const target = liveTargetOf(id);
  const R = MOONS[id] ? moons[id].R * moons[id].baseScale : bodies[id].R;
  const real = scaleMode === 'real';
  let dist;
  if (id === 'sun') dist = SUN_R * 5;
  else if (MOONS[id]) dist = real ? R * 8 : Math.max(R * 8, 0.08); // object ≈ 30% of viewport height
  else {
    dist = real ? R * 4.2 : Math.max(R * 4.2, 0.45);
    if (real) {
      // frame the whole moon system so moons are actually visible (real distances!)
      let maxD = 0;
      for (const m of Object.values(moons)) if (m.parent === id) maxD = Math.max(maxD, m.dist);
      if (maxD > 0) dist = Math.max(dist, maxD * 2.6);
    }
  }
  // Camera direction: for Mercury/Venus (which can sit between us and the Sun) look from Earth's side,
  // since that's the only side where they're not a black silhouette against the disc.
  // For everything else: Sun-facing side + sideways + elevated for depth.
  let dir;
  const earth = bodies.earth.group.position;
  if (MOONS[id]) {
    const par = bodies[MOONS[id].parent].group.position;
    const awayP = target.clone().sub(par);
    if (awayP.lengthSq() < 1e-12) awayP.set(0, 0, 1);
    awayP.normalize();
    const sunward = target.clone().negate().normalize();
    dir = awayP.multiplyScalar(0.55).add(sunward.multiplyScalar(0.75));
    if (dir.lengthSq() < 0.05) dir.set(-awayP.z, 0, awayP.x);
    dir.y += 0.3; dir.normalize();
  } else if (id === 'mercury' || id === 'venus') {
    dir = earth.clone().sub(target); dir.y = 0; 
    if (dir.lengthSq() < 0.05) dir.set(0, 0, 1);
    dir.normalize().multiplyScalar(0.8).add(new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(0.5)); dir.y = 0.45; dir.normalize();
  } else {
    const away = target.lengthSq() > 1e-6 ? target.clone().normalize() : new THREE.Vector3(-0.4, 0.5, 0.8);
    const side = new THREE.Vector3(-away.z, 0, away.x).normalize();
    dir = away.clone().multiplyScalar(-0.75).add(side.multiplyScalar(0.65)); dir.y = 0.4; dir.normalize();
  }
  const endPos = target.clone().add(dir.multiplyScalar(dist));
  cameraAnim = { from: camera.position.clone(), fromT: controls.target.clone(), to: endPos, toT: target, id, t: 0, dur: reduceMotion ? 0.01 : 1.8, dist, R };
}
function clearSelection() {
  selectedId = null; hideInfo();
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  document.querySelectorAll('.node, .node-moon').forEach(n => n.classList.remove('active', 'parent-active'));
  for (const rt of Object.values(bodies)) rt.highlight.visible = false;
  for (const m of Object.values(moons)) { m.mesh.scale.setScalar(m.baseScale); m.orbit.visible = false; }
}

// ─────────────────────────────────────────────────────────────
//  КАМЕРА: АНІМАЦІЯ ПЕРЕЛЬОТУ
// ─────────────────────────────────────────────────────────────
function animateCamera(dt) {
  if (!cameraAnim) return;
  const a = cameraAnim; a.t += dt / a.dur;
  const k = Math.min(1, a.t); const e = 1 - Math.pow(1 - k, 3); // easeOutCubic
  // Target keeps moving (planet orbits) — re-anchor the end position relative to the live target
  const tNow = liveTargetOf(a.id); // live position (planet/moon keeps moving)
  const delta = tNow.clone().sub(a.toT0 || (a.toT0 = tNow.clone()));
  camera.position.lerpVectors(a.from, a.to.clone().add(delta), e);
  controls.target.lerpVectors(a.fromT, tNow, e);
  if (k >= 1) cameraAnim = null;
}

// ─────────────────────────────────────────────────────────────
//  ВВЕДЕННЯ: RAYCAST / HOVER / CLICK
// ─────────────────────────────────────────────────────────────
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let pointerDownAt = null;
function pick(ev) {
  pointer.set(ev.clientX / innerWidth * 2 - 1, -(ev.clientY / innerHeight) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(pickables, false);
  return hits.length ? hits[0].object : null;
}
canvas.addEventListener('pointerdown', () => { pointerDownAt = performance.now(); });
canvas.addEventListener('pointerup', ev => {
  if (performance.now() - pointerDownAt > 250) return; // was a drag
  const obj = pick(ev);
  if (obj) { const id = obj.userData.bodyId; if (id) setSelected(id); }
  else if (selectedId) clearSelection();
});
let hoverRaf = 0;
canvas.addEventListener('pointermove', ev => {
  if (hoverRaf) return;
  hoverRaf = requestAnimationFrame(() => {
    hoverRaf = 0;
    const obj = pick(ev);
    const id = obj ? obj.userData.bodyId : null;
    if (id !== hoveredId) {
      hoveredId = id; canvas.style.cursor = id ? 'pointer' : 'grab';
      for (const rt of Object.values(bodies)) if (rt.id !== selectedId) rt.highlight.visible = rt.id === hoveredId;
      if (hoveredId) { const rt = bodies[hoveredId]; if (rt) rt.highlight.material.opacity = 0.5; }
      for (const m of Object.values(moons)) if (m.id !== selectedId) m.mesh.scale.setScalar(m.baseScale * (m.id === hoveredId ? 1.4 : 1));
    }
  });
});

// Keyboard: Esc closes, arrows navigate
addEventListener('keydown', e => {
  if (e.key === 'Escape') { clearSelection(); }
  if (!selectedId) return;
  const idx = ORDER.indexOf(selectedId);
  if (idx >= 0 && (e.key === 'ArrowRight' || e.key === 'ArrowDown')) { e.preventDefault(); setSelected(ORDER[(idx + 1) % ORDER.length]); }
  if (idx >= 0 && (e.key === 'ArrowLeft' || e.key === 'ArrowUp')) { e.preventDefault(); setSelected(ORDER[(idx - 1 + ORDER.length) % ORDER.length]); }
});

// ─────────────────────────────────────────────────────────────
//  UI: КНОПКИ
// ─────────────────────────────────────────────────────────────
document.querySelectorAll('.node').forEach((btn, i) => {
  btn.addEventListener('click', () => setSelected(btn.dataset.id));
  const idx = btn.querySelector('.node-idx'); if (idx && !idx.textContent) idx.textContent = String(i).padStart(2, '0');
  const dot = btn.querySelector('.node-dot'); const d = BODIES[btn.dataset.id]; if (dot && d) dot.style.background = d.css;
});
// ── Супутники в меню: прямий доступ, без вибору планети-батька ──
{
  const byParent = {};
  for (const [mid, cfg] of Object.entries(MOONS)) (byParent[cfg.parent] = byParent[cfg.parent] || []).push([mid, cfg]);
  for (const [pid, list] of Object.entries(byParent)) {
    const parentNode = document.querySelector(`.node[data-id="${pid}"]`);
    if (!parentNode) continue;
    let anchor = parentNode;
    for (const [mid, cfg] of list) {
      const b = document.createElement('button');
      b.className = 'node-moon'; b.dataset.id = mid;
      b.setAttribute('aria-label', `${cfg.name} — супутник, перейти`);
      b.innerHTML = `<span class="nm-dot" style="background:#${cfg.color.toString(16).padStart(6, '0')}"></span><span class="nm-name">${cfg.name}</span>`;
      b.addEventListener('click', () => setSelected(mid));
      anchor.insertAdjacentElement('afterend', b);
      anchor = b;
    }
  }
}
document.getElementById('info-close').addEventListener('click', clearSelection);
info.addEventListener('click', e => { const c = e.target.closest('[data-target]'); if (c) setSelected(c.dataset.target); });
// ── Жива перемотка: напрямок + швидкість ────────────────────
let ffDir = 0;            // 0 = вимкнено (реальний час), +1 вперед, −1 назад
let paused = false;       // пауза часу
const btnPause = document.getElementById('btn-pause');
function syncPause() {
  btnPause.classList.toggle('active', paused);
  btnPause.setAttribute('aria-pressed', String(paused));
  btnPause.title = paused ? 'Відновити час (пробіл)' : 'Пауза часу (пробіл)';
  btnPause.querySelector('.ic-pause').style.display = paused ? 'none' : '';
  btnPause.querySelector('.ic-play').style.display = paused ? '' : 'none';
  document.querySelector('.clock').classList.toggle('paused', paused);
}
function setPaused(v) {
  if (paused === v) return;
  paused = v; syncPause();
  toast(paused ? 'Час на паузі' : 'Час відновлено');
}
btnPause.addEventListener('click', () => setPaused(!paused));
let ffRate = 86400;       // 1 доба за секунду (за замовчуванням)
const btnFFb = document.getElementById('btn-ff-back');
const btnFFf = document.getElementById('btn-ff-fwd');
const rateNames = { 86400: '1 доба/с', 604800: '1 тиждень/с', 2629800: '1 місяць/с', 31557600: '1 рік/с' };
function syncFF() {
  btnFFb.classList.toggle('active', ffDir === -1);
  btnFFf.classList.toggle('active', ffDir === 1);
  btnFFb.setAttribute('aria-pressed', String(ffDir === -1));
  btnFFf.setAttribute('aria-pressed', String(ffDir === 1));
}
function setFF(dir) {
  ffDir = ffDir === dir ? 0 : dir; // повторний клік по активному — стоп
  if (ffDir !== 0 && paused) { paused = false; syncPause(); }
  syncFF();
  toast(ffDir === 0 ? 'Реальний час' : `Перемотка ${ffDir === 1 ? 'вперед' : 'назад'}: ${rateNames[ffRate]}`);
}
btnFFb.addEventListener('click', () => setFF(-1));
btnFFf.addEventListener('click', () => setFF(1));
document.querySelectorAll('[data-ff-rate]').forEach(b => b.addEventListener('click', () => {
  ffRate = +b.dataset.ffRate;
  document.querySelectorAll('[data-ff-rate]').forEach(x => x.classList.toggle('active', x === b));
  if (ffDir === 0) { ffDir = 1; syncFF(); } // клік по швидкості одразу запускає вперед
  toast(`Перемотка ${ffDir === 1 ? 'вперед' : 'назад'}: ${rateNames[ffRate]}`);
}));

// ── Дата спостереження ──────────────────────────────────────
const dateInput = document.getElementById('date-input');
const datePicker = document.getElementById('date-picker');
const dateBar = document.querySelector('.datebar');
const btnNow = document.getElementById('btn-now');
function dateToInput(d) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function dateToDMY(d) {
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
}
// accepts ДД.ММ.РРРР (also / separators or ISO); returns ISO or null
function parseUserDate(str) {
  if (!str) return null;
  str = str.trim();
  let m = str.match(/^(\d{1,2})[.\/](\d{1,2})[.\/](\d{4})$/);
  if (m) { const dd = +m[1], mm = +m[2], yy = +m[3];
    if (mm < 1 || mm > 12 || dd < 1 || dd > 31 || yy < 1 || yy > 9999) return null;
    return `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`; }
  m = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return null;
}
let rewinding = false, rewindHeld = 0;
function syncDateUI() {
  const d = new Date(simTime);
  if (document.activeElement !== dateInput) dateInput.value = dateToDMY(d); // не заважати введенню
  datePicker.value = dateToInput(d);
  const past = Math.abs(simTime - Date.now()) > 12 * 3600 * 1000;
  btnNow.classList.toggle('past', past);
  dateBar.classList.toggle('rewind', rewinding);
}
function setSimDate(str, keepTime = false) {
  if (!str) return;
  const [y, m, dd] = str.split('-').map(Number);
  if (!y || !m || !dd) return;
  const cur = new Date(simTime);
  const d = keepTime ? new Date(y, m - 1, dd, cur.getHours(), cur.getMinutes(), cur.getSeconds()) : new Date(y, m - 1, dd, 12, 0, 0);
  simTime = d.getTime();
  rewinding = false;
  syncDateUI();
  updatePositions(new Date(simTime));
  refreshLive();
  toast(`Система станом на ${d.toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', year: 'numeric' })}`);
}
dateInput.addEventListener('change', () => {
  const iso = parseUserDate(dateInput.value);
  if (iso) setSimDate(iso, true);
  else { dateInput.value = dateToDMY(new Date(simTime)); toast('Формат дати: ДД.ММ.РРРР'); }
});
datePicker.addEventListener('change', () => setSimDate(datePicker.value, true));
document.querySelector('.datefield svg').addEventListener('click', e => {
  e.preventDefault();
  try { datePicker.showPicker(); } catch (_) { dateInput.focus(); }
});
document.getElementById('btn-step-back').addEventListener('click', () => { simTime -= 86400000; syncDateUI(); updatePositions(new Date(simTime)); refreshLive(); });
document.getElementById('btn-step-fwd').addEventListener('click', () => { simTime += 86400000; syncDateUI(); updatePositions(new Date(simTime)); refreshLive(); });
btnNow.addEventListener('click', () => { simTime = Date.now(); rewinding = false; ffDir = 0; paused = false; syncPause(); syncFF(); syncDateUI(); updatePositions(new Date(simTime)); refreshLive(); toast('Повернулись до поточного часу'); });
// Hold-to-rewind: the longer you hold, the faster it goes back
const btnRewind = document.getElementById('btn-rewind');
function rewindStart(e) { e.preventDefault(); if (paused) { paused = false; syncPause(); } rewinding = true; rewindHeld = 0; btnRewind.classList.add('holding'); }
function rewindEnd() { if (!rewinding) return; rewinding = false; btnRewind.classList.remove('holding'); syncDateUI(); }
btnRewind.addEventListener('pointerdown', rewindStart);
addEventListener('pointerup', rewindEnd);
addEventListener('pointercancel', rewindEnd);
btnRewind.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { rewinding = !rewinding; btnRewind.classList.toggle('holding', rewinding); } });
function toggleBtn(id, fn) { const b = document.getElementById(id); b.addEventListener('click', () => { b.classList.toggle('active'); fn(b.classList.contains('active')); }); }
toggleBtn('btn-orbits', on => { orbitLines.visible = on; });
toggleBtn('btn-labels', on => { labelsOn = on; });
toggleBtn('btn-asteroids', on => { asteroidGroup.visible = on; scene.getObjectByName('kuiper').visible = on && scaleMode !== 'real'; });
{
  const bo = document.getElementById('btn-scale-over'), br = document.getElementById('btn-scale-real');
  bo.addEventListener('click', () => { if (scaleMode !== 'overview') { setScaleMode('overview'); bo.classList.add('active'); br.classList.remove('active'); toast('Оглядовий масштаб — відстані стиснуті для зручності'); } });
  br.addEventListener('click', () => { if (scaleMode !== 'real') { setScaleMode('real'); br.classList.add('active'); bo.classList.remove('active'); toast('Реальні пропорції: 1 а.о. = 10 одиниць. Планети — крихітні, як насправді'); } });
}

let toastTimer;
function toast(msg) { const t = document.getElementById('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2200); }

// ─────────────────────────────────────────────────────────────
//  ГОДИННИК
// ─────────────────────────────────────────────────────────────
const clockDate = document.getElementById('clock-date'), clockTime = document.getElementById('clock-time');
const dateFmt = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat('uk-UA', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
function updateClock(d) {
  clockDate.textContent = dateFmt.format(d);
  if (document.activeElement !== clockTime) clockTime.value = timeFmt.format(d);
}

// Введення часу в годиннику: ГГ:ХХ або ГГ:ХХ:СС
clockTime.addEventListener('focus', () => clockTime.select());
clockTime.addEventListener('change', () => {
  const m = clockTime.value.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  const hh = m && +m[1], mm = m && +m[2], ss = m && m[3] ? +m[3] : 0;
  if (!m || hh > 23 || mm > 59 || ss > 59) {
    clockTime.value = timeFmt.format(new Date(simTime));
    toast('Формат часу: ГГ:ХХ або ГГ:ХХ:СС');
    return;
  }
  const d = new Date(simTime);
  d.setHours(hh, mm, ss, 0);
  simTime = d.getTime();
  syncDateUI(); updatePositions(new Date(simTime)); refreshLive();
  clockTime.value = timeFmt.format(new Date(simTime));
  toast(`Час встановлено: ${clockTime.value}`);
});
// Пробіл — пауза/відновлення (коли фокус не на полі/кнопці)
addEventListener('keydown', e => {
  if (e.key !== ' ') return;
  const t = e.target.tagName;
  if (t === 'INPUT' || t === 'TEXTAREA' || t === 'BUTTON') return;
  e.preventDefault();
  setPaused(!paused);
});

// ─────────────────────────────────────────────────────────────
//  ГОЛОВНИЙ ЦИКЛ
// ─────────────────────────────────────────────────────────────
let frame = 0, lastLiveUpdate = 0;
function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.1, (now - lastTick) / 1000); lastTick = now;
  if (!paused) {
    if (rewinding) {
      rewindHeld += dt;
      const rate = rewindHeld > 10 ? 31557600 : rewindHeld > 6 ? 2629800 : rewindHeld > 3 ? 604800 : 86400;
      simTime -= dt * 1000 * rate;
      if (frame % 30 === 0) syncDateUI();
    } else if (ffDir !== 0) {
      simTime += dt * 1000 * ffRate * ffDir;
      if (frame % 30 === 0) syncDateUI();
    } else {
      simTime += dt * 1000; // реальний час
      if (frame % 600 === 0) syncDateUI();
    }
  }
  const date = new Date(simTime);
  updatePositions(date);
  // Follow the selected body so time-lapse never leaves it behind
  if (selectedId && !cameraAnim) {
    const p = liveTargetOf(selectedId);
    if (followActive) {
      const dx = p.x - followPos.x, dy = p.y - followPos.y, dz = p.z - followPos.z;
      camera.position.x += dx; camera.position.y += dy; camera.position.z += dz;
      controls.target.x += dx; controls.target.y += dy; controls.target.z += dz;
    }
    followPos.copy(p); followActive = true;
  } else {
    followActive = false;
    if (selectedId) followPos.copy(liveTargetOf(selectedId)); // seed for when the fly-in ends
  }
  animateCamera(dt);
  controls.update();
  // adaptive near plane: tiny real-scale bodies must not be clipped
  const cd = controls.getDistance();
  const near = THREE.MathUtils.clamp(cd * 0.02, 0.00001, 0.5);
  if (Math.abs(near - camera.near) / camera.near > 0.2) { camera.near = near; camera.updateProjectionMatrix(); }
  // Update live rows every ~0.5 s
  if (selectedId && now - lastLiveUpdate > 500) { lastLiveUpdate = now; refreshLive(); }
  if (frame++ % 2 === 0) updateLabels();
  if (frame % 15 === 0) updateClock(date);
  if (frame % 6 === 0) for (const id of ORDER) { const rt = bodies[id]; if (rt && rt.updateOrbitGradient) rt.updateOrbitGradient(); }
  // follow selected body with camera target
  if (selectedId && !cameraAnim) {
    const t = liveTargetOf(selectedId);
    controls.target.lerp(t, Math.min(1, dt * 6));
  }
  renderer.render(scene, camera);
}

function updateOrbitBar(id) {
  const fill = document.getElementById('orbit-bar-fill'), mk = document.querySelector('.orbit-bar-marker'), lab = document.getElementById('orbit-bar-label');
  if (!fill) return;
  const p = live[id];
  if (!p || id === 'sun' || !BODIES[id] || !BODIES[id].orbit) { fill.parentElement.style.display = 'none'; return; }
  fill.parentElement.style.display = '';
  const [a, e] = BODIES[id].orbit; const rmin = a * (1 - e), rmax = a * (1 + e);
  const frac = Math.min(1, Math.max(0, (p.r - rmin) / (rmax - rmin || 1)));
  fill.style.width = `${frac * 100}%`; mk.style.left = `${frac * 100}%`;
  lab.innerHTML = `<span>перигелій ${rmin.toFixed(2)} а.о.</span><span>поточна позиція · ${p.r.toFixed(3)} а.о.</span><span>афелій ${rmax.toFixed(2)} а.о.</span>`;
}
function refreshLive() {
  const id = selectedId; if (!id) return;
  const liveEl = el('info-live'); if (!liveEl) return;
  if (BODIES[id] && BODIES[id].live) {
    let html = '';
    for (const [label, fn, fn2] of BODIES[id].live) { const v = safeCall(fn, live[id]); const v2 = fn2 ? safeCall(fn2, live[id]) : ''; html += `<dt>${label}</dt><dd>${v}${v2 ? `<small>${v2}</small>` : ''}</dd>`; }
    liveEl.innerHTML = html;
  } else if (id === 'moon') {
    liveEl.innerHTML = `<dt>Обертається навколо</dt><dd>Земля</dd><dt>Фаза (зараз)</dt><dd>${moonPhaseText()}</dd><dt>Відстань до Землі</dt><dd>${fmt(384400)} км</dd>`;
  }
  updateOrbitBar(id);
}

// Resize
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

// Hide loader after first frames & textures (max 6 s fallback)
function hideLoader() { document.getElementById('loader').classList.add('hidden'); }
let tries = 0;
const waitTex = setInterval(() => {
  tries++;
  if (loadedTex >= totalTex || tries > 60) { clearInterval(waitTex); setTimeout(hideLoader, 250); }
}, 100);

// Deep link: #earth / #saturn / #moon …
function applyHash() {
  const id = decodeURIComponent(location.hash.slice(1));
  if (id && (BODIES[id] || MOONS[id])) setSelected(id);
}
addEventListener('hashchange', applyHash);

// Debug/automation hook (read-only)
syncDateUI();
sizeSunProxy();
// Keep panels above the controls bar even when it wraps into two rows
const controlsBar = document.querySelector('.controls');
new ResizeObserver(() => {
  document.documentElement.style.setProperty('--controls-real-h', controlsBar.offsetHeight + 'px');
}).observe(controlsBar);
setScaleMode('real'); // стандартний вигляд — реальний масштаб
window.__ss = { bodies, moons, sunMesh, pick, raycaster, pickables, get scaleMode() { return scaleMode; }, DIST_SCALE: () => DIST_SCALE, SUN_R: () => SUN_R, camera, controls };

// Boot
console.info('%cСОНЯЧНА СИСТЕМА%c — інтерактивна 3D-ментальна карта', 'font-weight:bold;font-size:14px;color:#60a5fa', 'color:#9db0ca');
console.info('%cПасхалка для тих, хто читає код: відкрийте опис Землі 😉', 'color:#f5b341');
console.info('Керування: стрілки — планети, пробіл — пауза часу, #earth в адресі — прямий перехід.');
updatePositions(new Date(simTime));
requestAnimationFrame(animate);
// Open on the Sun by default (or deep-linked object) after a moment
setTimeout(() => { if (!selectedId) { if (location.hash) applyHash(); else setSelected('sun'); } }, 600);
