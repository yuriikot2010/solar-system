// ─────────────────────────────────────────────────────────────
//  ASTRONOMY — кеплерівські орбіти (JPL J2000 elements, 1800–2050)
//  Позиції геліоцентричні, екліптика J2000. Одиниця сцени: 1 а.о.
// ─────────────────────────────────────────────────────────────

export const AU_KM = 149_597_870.7;
export const DEG = Math.PI / 180;
export const TAU = Math.PI * 2;

/** Juilian centuries since J2000 for a JS Date (UTC) */
export function julianCenturies(date) {
  const jd = date.getTime() / 86400000 + 2440587.5;
  return (jd - 2451545.0) / 36525;
}

export function nowUTC() { return new Date(); }

/** Unix ms for a Julian date */
export function jdToDate(jd) { return new Date((jd - 2440587.5) * 86400000); }

/** Resolve a mean anomaly M into eccentric anomaly E (Newton) */
function solveKepler(M, e) {
  M = ((M % TAU) + TAU) % TAU;
  let E = e < 0.8 ? M : Math.PI;
  for (let i = 0; i < 12; i++) {
    const d = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= d;
    if (Math.abs(d) < 1e-9) break;
  }
  return E;
}

/**
 * Heliocentric ecliptic position (in AU) of a body at `date`.
 * Elements array: [a (AU), e, i°, Ω°, ϖ°, L°] + optional rates per century.
 * Rates (JPL Table 1) are applied so positions remain accurate 1800–2050.
 */
const RATES = { // [da, de, di, dΩ, dϖ, dL] per Julian century
  mercury: [0.00000066, 0.00002527, -23.51, -0.12547, 0.160476, 149472.67411175],
  venus:   [0.00000390, -0.0000683, -0.27769, -0.27769, 0.00268329, 58517.81538729],
  earth:   [-0.00000003, -0.00003804, -0.01267, -0.00810, 0.00196035, 35999.37244981],
  mars:    [0.00001847, 0.00007882, -0.00813131, -0.29257343, 0.44441088, 19140.30268499],
  jupiter: [-0.00011607, -0.00013253, -0.00183714, 0.24272979, 0.21252668, 3034.74612775],
  saturn:  [-0.00125060, -0.00050991, 0.00193609, -0.41897216, -0.41897216, 1222.49362201],
  uranus:  [-0.00196176, -0.00004397, -0.00242939, 0.40805281, -0.28867794, 428.48202785],
  neptune: [0.00026291, 0.00005105, 0.00035372, -0.00508664, -0.00508664, 218.45945325],
  pluto:   [-0.00031592, 0.00005170, 0.00004818, -0.01183482, -0.04062942, 145.20780532],
};

// Halley: osculating elements (ω = 111.33° directly, not ϖ). Linear JPL rates
// are invalid for a 75-yr comet, so propagate the mean anomaly piecewise between
// KNOWN perihelion passages: 1910-04-20, 1986-02-09, 2061-07-28.
const HALLEY_PERI = [Date.UTC(1910, 3, 20), Date.UTC(1986, 1, 9), Date.UTC(2061, 6, 28)];
function halleyMeanAnomaly(date) {
  const t = date.getTime();
  let i = 0;
  while (i < HALLEY_PERI.length - 2 && t >= HALLEY_PERI[i + 1]) i++;
  const M = 360 * (t - HALLEY_PERI[i]) / (HALLEY_PERI[i + 1] - HALLEY_PERI[i]);
  return ((M % 360) + 360) % 360;
}

export function heliocentric(id, el, date) {
  const T = julianCenturies(date);
  let [a, e, i, O, w, L] = el;
  const r = RATES[id];
  if (r) {
    a += r[0] * T; e += r[1] * T; i += r[2] * T; O += r[3] * T; w += r[4] * T; L += r[5] * T;
  }
  const argumentPerihelion = (id === 'halley' ? w : w - O) * DEG; // Halley: w is ω itself
  const meanAnomaly = (id === 'halley' ? halleyMeanAnomaly(date) : ((L - w) % 360 + 360) % 360) * DEG;
  const node = O * DEG, inc = i * DEG;
  const E = solveKepler(meanAnomaly, e);
  const xp = a * (Math.cos(E) - e);                 // orbital plane
  const yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const cosw = Math.cos(argumentPerihelion), sinw = Math.sin(argumentPerihelion);
  const cosO = Math.cos(node), sinO = Math.sin(node);
  const ci = Math.cos(inc), si = Math.sin(inc);
  const x = (cosw * cosO - sinw * sinO * ci) * xp + (-sinw * cosO - cosw * sinO * ci) * yp;
  const y = (cosw * sinO + sinw * cosO * ci) * xp + (-sinw * sinO + cosw * cosO * ci) * yp;
  const z = (sinw * si) * xp + (cosw * si) * yp;
  const dist = Math.hypot(x, y, z);
  const n = Math.sqrt(1.32712440018e11 / Math.pow(a * AU_KM, 3)); // rad/s, GM_sun
  const speed = Math.sqrt(1.32712440018e11 * (2 / (dist * AU_KM) - 1 / (a * AU_KM)));
  return { x, y, z, r: dist, speed, // km/s
           trueAnomaly: Math.atan2(yp, xp) };
}

/** Sun → 3D (scene: y-up). Ecliptic plane maps to xz-plane; +z is south of ecliptic. */
export function toScene(p) { return { x: p.x, y: p.z, z: -p.y }; }

/** Current geometric Moon phase (0 = new, 0.5 = full), simplified Meeus */
export function moonPhase(date) {
  const synodic = 29.530588853;
  const ref = Date.UTC(2000, 0, 6, 18, 14); // known new moon
  const days = (date.getTime() - ref) / 86400000;
  let ph = (days / synodic) % 1; if (ph < 0) ph += 1;
  return ph;
}
export function moonPhaseText(date = new Date()) {
  const ph = moonPhase(date);
  const names = ['Молодик', 'Воскова серп', 'Перша чверть', 'Воскова бомба', 'Повний місяць', 'Спадна бомба', 'Остання чверть', 'Спадна серп'];
  const idx = Math.round(ph * 8) % 8;
  const pct = Math.round((1 - Math.cos(ph * TAU)) / 2 * 100);
  return `${names[idx]} · ${pct}%`;
}

/** Format numbers in Ukrainian style: "149 597 871 км" */
export function fmt(n, unit = '', digits = 0) {
  const s = Math.abs(n).toLocaleString('uk-UA', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const u = unit ? ` ${unit}` : '';
  return `${n < 0 ? '−' : ''}${s}${u}`;
}

/** 3D ecliptic longitudes/latitudes -> scene angle info for "elongation" live row */
export function elongation(bodyPos, earthPos) {
  const dx = bodyPos.x - earthPos.x, dy = bodyPos.y - earthPos.y;
  const sx = -earthPos.x, sy = -earthPos.y;
  const ang = Math.acos(Math.min(1, Math.max(-1, (dx * sx + dy * sy) / (Math.hypot(dx, dy) * Math.hypot(sx, sy) || 1))));
  return ang / DEG;
}
