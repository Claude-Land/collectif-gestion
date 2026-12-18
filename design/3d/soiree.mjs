// Maquette de soirée NØCTRA : socle, scène, l'œil en arche au-dessus du DJ, enceintes, public. Or et bleu clair.
const GOLD = '#e2bd76', DEEP = '#173847', STEEL = '#2d5566', BLUE = '#5fa9c6', LIGHT = '#9fd8e8', PALE = '#d6eef5', CREAM = '#f1e2c2';
const P = (col, metal, prim) => ({ ...prim, col, metal });
function fig(col, x, z, s, arms, y0 = 0) {
  const pr = [P(col, 0.12, { t: 'cone', pos: [x, y0, z], a: [0, 0.26 * s, 0], b: [0, 0.72 * s, 0], r1: 0.26 * s, r2: 0.17 * s }), P(col, 0.12, { t: 'sph', pos: [x, y0 + 0.98 * s, z], r: 0.2 * s })];
  if (arms) [-1, 1].forEach((g) => pr.push(P(col, 0.12, { t: 'cone', pos: [x, y0, z], a: [g * 0.15 * s, 0.66 * s, 0], b: [g * 0.38 * s, 1.22 * s, 0.05 * s], r1: 0.075 * s, r2: 0.06 * s })));
  return { k: 0.1 * s, prims: pr };
}
const eye = (rx, ry, r) => `float sdArch(vec3 q){ vec2 e=vec2(${rx.toFixed(3)},${ry.toFixed(3)}); float k0=length(q.xy/e); float k1=length(q.xy/(e*e)); float d=k0*(k0-1.0)/max(k1,1e-4); return 0.9*(length(vec2(d,q.z))-${r.toFixed(3)}); }\n`;
export function scene() {
  const O = [];
  O.push({ k: 0, prims: [P('#0b2430', 0.12, { t: 'ell', pos: [0, -0.55, 0.5], r: [11.2, 0.45, 7.0] })] });
  O.push({ k: 0.08, prims: [P(STEEL, 0.12, { t: 'box', pos: [0, 0.75, -3.2], b: [6.2, 0.75, 2.4], r: 0.3 })] });
  // l'œil en arche, pointes, boule
  const RX = 4.2, RY = 3.1, cy = 6.1, cz = -4.2;
  const arch = [P(GOLD, 1, { t: 'fn', fn: 'sdArch', reach: 4.6, pos: [0, cy, cz] })];
  [[90, 2.4, 0.5], [35, 2.3, 0.45], [145, 2.3, 0.45], [0, 1.6, 0.4], [180, 1.6, 0.4]].forEach(([deg, len, r1]) => {
    const a = (deg * Math.PI) / 180, dx = Math.cos(a), dy = Math.sin(a), x = RX * dx, y = RY * dy;
    arch.push(P(GOLD, 1, { t: 'cone', pos: [0, 0, 0], a: [x - dx * 0.2, cy + y - dy * 0.2, cz], b: [x + dx * len, cy + y + dy * len, cz], r1, r2: 0.04 }));
  });
  [[-3.3, 0.9], [-2.5, 1.5], [2.45, 1.3], [3.3, 0.8]].forEach(([x, len]) => {
    const y = cy - RY * Math.sqrt(1 - (x / RX) ** 2);
    arch.push(P(LIGHT, 0.12, { t: 'cone', pos: [0, 0, 0], a: [x, y, cz + 0.1], b: [x, y - len, cz + 0.12], r1: 0.24, r2: 0.15 }));
    arch.push(P(LIGHT, 0.12, { t: 'sph', pos: [x, y - len - 0.03, cz + 0.12], r: 0.23 }));
  });
  O.push({ k: 0.35, prims: arch });
  O.push({ k: 0, prims: [P(PALE, 1, { t: 'sph', pos: [0, cy + 0.2, cz], r: 0.85 })] });
  // cabine DJ + platines
  O.push({ k: 0.06, prims: [P(BLUE, 0.12, { t: 'box', pos: [0, 2.15, -2.6], b: [1.9, 0.65, 0.7], r: 0.22 }),
    P(GOLD, 1, { t: 'cyl', pos: [-0.95, 2.86, -2.6], r: 0.52, h: 0.07, rr: 0.04 }), P(GOLD, 1, { t: 'cyl', pos: [0.95, 2.86, -2.6], r: 0.52, h: 0.07, rr: 0.04 })] });
  O.push(fig(CREAM, 0, -3.45, 1.25, true, 1.5));
  // enceintes en J de chaque côté + caissons
  [-1, 1].forEach((g) => {
    const pr = [P(STEEL, 0.12, { t: 'cone', pos: [0, 0, 0], a: [g * 7.6, 1.4, -2.8], b: [g * 7.6, 9.4, -2.8], r1: 0.12, r2: 0.12 })];
    for (let i = 0; i < 5; i++) pr.push(P(LIGHT, 0.12, { t: 'box', pos: [g * 7.6, 8.6 - i * 0.95, -2.5 + i * 0.12], rot: [-0.05 * i, 0, 0], b: [0.95, 0.4, 0.55], r: 0.18 }));
    O.push({ k: 0.08, prims: pr });
    O.push({ k: 0.06, prims: [P(BLUE, 0.12, { t: 'box', pos: [g * 7.4, 1.15, 0.6], b: [1.05, 1.15, 0.85], r: 0.22 }),
      P(PALE, 0.12, { t: 'tor', pos: [g * 7.4, 1.2, 1.47], rot: [Math.PI / 2, 0, 0], R: 0.52, r: 0.12 })] });
  });
  // public
  const tones = [PALE, LIGHT, CREAM, PALE, LIGHT];
  let n = 0;
  for (let row = 0; row < 3; row++) for (let i = 0; i < 9 - row; i++) {
    const x = -5.2 + i * (10.4 / (8 - row)) + (row % 2) * 0.35 + Math.sin(i * 2.3 + row) * 0.25, z = 2.2 + row * 1.6 + Math.cos(i * 1.7) * 0.2;
    O.push(fig(tones[(i + row) % 5], x, z, 1 - row * 0.02, (i + row * 2) % 4 === 1));
    n++;
  }
  return { extra: eye(RX, RY, 0.42), objects: O, top: 13, floor: -99, shadowK: 0, camera: { pos: [0, 19, 32], target: [0, 4.2, 0], tan: 0.25 } };
}
