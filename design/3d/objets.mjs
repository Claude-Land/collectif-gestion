// Objets isolés pour les écrans vides : platine, enceinte, cadeau d'idée (ampoule molle).
const GOLD = '#e2bd76', STEEL = '#2d5566', BLUE = '#5fa9c6', LIGHT = '#9fd8e8', PALE = '#d6eef5', CREAM = '#f1e2c2';
const P = (col, metal, prim) => ({ ...prim, col, metal });
export function scene(v) {
  const O = [];
  let cam = { pos: [0, 4.2, 9], target: [0, 0.7, 0], tan: 0.27 }, top = 3;
  if (v === 'platine') {
    O.push({ k: 0.06, prims: [P(BLUE, 0.12, { t: 'box', pos: [0, 0.35, 0], b: [2.0, 0.35, 1.55], r: 0.28 })] });
    O.push({ k: 0.04, prims: [P(GOLD, 1, { t: 'cyl', pos: [-0.35, 0.8, 0.05], r: 1.2, h: 0.1, rr: 0.06 }), P(PALE, 1, { t: 'cyl', pos: [-0.35, 0.95, 0.05], r: 0.22, h: 0.07, rr: 0.04 })] });
    O.push({ k: 0.08, prims: [P(LIGHT, 0.12, { t: 'cyl', pos: [1.45, 0.85, -0.95], r: 0.22, h: 0.18, rr: 0.08 }),
      P(PALE, 1, { t: 'cone', pos: [0, 0, 0], a: [1.45, 1.02, -0.95], b: [0.9, 1.05, 0.75], r1: 0.07, r2: 0.06 }),
      P(PALE, 1, { t: 'box', pos: [0.82, 0.98, 0.9], b: [0.12, 0.06, 0.2], r: 0.05 })] });
    O.push({ k: 0.05, prims: [P(CREAM, 0.12, { t: 'cyl', pos: [1.4, 0.78, 0.9], r: 0.14, h: 0.08, rr: 0.05 })] });
  } else if (v === 'enceinte') {
    cam = { pos: [2.6, 3.2, 9.5], target: [0, 1.5, 0], tan: 0.27 }; top = 3.4;
    O.push({ k: 0.06, prims: [P(STEEL, 0.12, { t: 'box', pos: [0, 1.5, 0], b: [1.15, 1.5, 0.95], r: 0.3 }),
      P(LIGHT, 0.12, { t: 'tor', pos: [0, 2.25, 0.95], rot: [Math.PI / 2, 0, 0], R: 0.38, r: 0.11 }),
      P(LIGHT, 0.12, { t: 'tor', pos: [0, 0.95, 0.95], rot: [Math.PI / 2, 0, 0], R: 0.62, r: 0.14 })] });
    O.push({ k: 0, prims: [P(GOLD, 1, { t: 'sph', pos: [0, 2.25, 0.82], r: 0.22 }), P(GOLD, 1, { t: 'sph', pos: [0, 0.95, 0.74], r: 0.34 })] });
  } else { // idée : ampoule molle
    cam = { pos: [1.5, 2.6, 9], target: [0, 1.6, 0], tan: 0.27 }; top = 3.6;
    O.push({ k: 0.25, prims: [P(LIGHT, 0.12, { t: 'sph', pos: [0, 2.1, 0], r: 1.15 }), P(LIGHT, 0.12, { t: 'cone', pos: [0, 0, 0], a: [0, 1.3, 0], b: [0, 0.75, 0], r1: 0.6, r2: 0.42 })] });
    O.push({ k: 0.05, prims: [0, 1, 2].map((i) => P(GOLD, 1, { t: 'cyl', pos: [0, 0.68 - i * 0.2, 0], r: 0.44 - i * 0.03, h: 0.08, rr: 0.07 })).concat([P(GOLD, 1, { t: 'sph', pos: [0, 0.12, 0], r: 0.2 })]) });
  }
  return { objects: O, top, floor: -99, shadowK: 0, camera: cam };
}
