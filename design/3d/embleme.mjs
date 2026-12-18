// L'emblème NØCTRA en 3D : anneau en œil, pointes, coulures et Ø au centre.
const TAU = Math.PI * 2;
const GOLD = '#e2bd76', CREAM = '#f1e2c2', BLUE = '#9fd8e8', DEEP = '#6fb8d0';
function ellChain(rx, ry, r, n, z, col, metal, off = 0) {
  const pts = []; for (let i = 0; i < n; i++) { const a = off + (i / n) * TAU; pts.push([rx * Math.cos(a), ry * Math.sin(a), z]); }
  return pts.map((p, i) => { const q = pts[(i + 1) % n]; return { t: 'cone', pos: [0, 0, 0], a: p, b: q, r1: r, r2: r, col, metal }; });
}
const tube = (name, rx, ry, r) => `float ${name}(vec3 q){ vec2 e=vec2(${rx.toFixed(3)},${ry.toFixed(3)}); float k0=length(q.xy/e); float k1=length(q.xy/(e*e)); float d=k0*(k0-1.0)/max(k1,1e-4); return 0.9*(length(vec2(d,q.z))-${r.toFixed(3)}); }\n`;
const EXTRA = tube('sdEye', 1.75, 1.32, 0.3) + tube('sdOh', 0.6, 0.76, 0.16);
export function scene(v) {
  const or = !v.endsWith('bleu');
  const main = or ? GOLD : BLUE, mm = or ? 1 : 0.12, acc = or ? BLUE : GOLD, am = or ? 0.12 : 1;
  const RX = 1.75, RY = 1.32;
  const ring = [{ t: 'fn', fn: 'sdEye', reach: 2.2, pos: [0, 0, 0], col: main, metal: mm }];
  const on = (deg) => { const a = (deg * Math.PI) / 180; return [RX * Math.cos(a), RY * Math.sin(a)]; };
  const spike = (deg, len, r1) => { const [x, y] = on(deg); const a = (deg * Math.PI) / 180; const dx = Math.cos(a), dy = Math.sin(a);
    return { t: 'cone', pos: [0, 0, 0], a: [x - dx * 0.1, y - dy * 0.1, 0], b: [x + dx * len, y + dy * len, 0], r1, r2: 0.02, col: main, metal: mm }; };
  const spikes = [spike(90, 1.75, 0.36), spike(38, 1.85, 0.34), spike(142, 1.85, 0.34), spike(0, 1.35, 0.3), spike(180, 1.35, 0.3), spike(-38, 1.7, 0.28), spike(218, 1.7, 0.28)];
  const drips = [];
  [[-1.25, 0.55], [-0.78, 0.95], [-0.35, 0.7], [0.0, 1.55], [0.42, 0.85], [0.85, 1.1], [1.28, 0.5]].forEach(([x, len], i) => {
    const y0 = -RY * Math.sqrt(Math.max(0, 1 - (x / RX) ** 2));
    const col = i % 2 ? acc : main, met = i % 2 ? am : mm;
    drips.push({ t: 'cone', pos: [0, 0, 0], a: [x, y0, 0], b: [x, y0 - len, 0.02], r1: 0.15, r2: 0.085, col, metal: met });
    drips.push({ t: 'sph', pos: [x, y0 - len - 0.02, 0.02], r: 0.14, col, metal: met });
  });
  const O = [{ k: 0.22, prims: [...ring, ...spikes, ...drips] }];
  // Ø
  const oo = [{ t: 'fn', fn: 'sdOh', reach: 0.9, pos: [0, 0, 0.05], col: or ? CREAM : GOLD, metal: or ? 0.55 : 1 }];
  oo.push({ t: 'cone', pos: [0, 0, 0], a: [-0.6, -0.9, 0.05], b: [0.6, 0.9, 0.05], r1: 0.115, r2: 0.115, col: or ? CREAM : GOLD, metal: or ? 0.55 : 1 });
  oo.push({ t: 'cone', pos: [0, 0, 0], a: [-0.12, -0.72, 0.05], b: [-0.12, -1.02, 0.06], r1: 0.09, r2: 0.06, col: acc, metal: am });
  oo.push({ t: 'sph', pos: [-0.12, -1.05, 0.06], r: 0.08, col: acc, metal: am });
  if (!v.startsWith('vide')) O.push({ k: 0.12, prims: oo });
  return { extra: EXTRA, objects: O, top: 4.2, floor: -99, shadowK: 0, camera: v.startsWith('vide') ? { pos: [0, 0.4, 15], target: [0, 0.1, 0], tan: 0.27 } : { pos: [1.2, 0.9, 15], target: [0, 0.1, 0], tan: 0.27 }, pins: [{ n: 0, p: [0, 0, 0] }] };
}
