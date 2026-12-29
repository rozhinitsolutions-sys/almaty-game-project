// Карта поверхностей для вида издалека: дорога, трава, плитка, кроны. Четыре канала, остальное — грунт.
import { QUANT } from '../src/world/format.ts';
import { buffer, toPath, touches, type Paths, type Pt } from './geo.ts';
import { lineOf, load, polysOf, WORLD } from './map-source.ts';

const FINE = 2, TEXEL = 4;
interface Layers { road: Paths; paving: Paths; grass: Paths; wet: Paths; trees: Float64Array }
const WIDTH: Record<string, number> = { trunk: 15, motorway: 15, primary: 14, secondary: 12, tertiary: 10, residential: 7, unclassified: 7, living_street: 6, service: 4.5 };

export function paintFar(blocks: Layers[], log: (...a: unknown[]) => void): { data: Uint8Array<ArrayBuffer>; w: number; h: number; texel: number } {
  const W = Math.ceil((WORLD.x1 - WORLD.x0) / FINE), D = Math.ceil((WORLD.z1 - WORLD.z0) / FINE);
  const cls = new Uint8Array(W * D), crown = new Uint8Array(W * D);
  /** Заливка построчно: середина строки внутри контура. */
  const fill = (polys: Paths, value: number, to = cls) => {
    const rows = new Map<number, number[]>();
    for (const p of polys) for (let i = 0; i < p.length; i++) {
      const a = p[i]!, b = p[(i + 1) % p.length]!;
      const [x0, z0, x1, z1] = [(a.X / QUANT - WORLD.x0) / FINE, (a.Y / QUANT - WORLD.z0) / FINE, (b.X / QUANT - WORLD.x0) / FINE, (b.Y / QUANT - WORLD.z0) / FINE];
      if (z0 === z1) continue;
      const dir = z1 > z0 ? 1 : -1, lo = Math.max(0, Math.ceil(Math.min(z0, z1) - 0.5)), hi = Math.min(D - 1, Math.ceil(Math.max(z0, z1) - 0.5) - 1);
      for (let r = lo; r <= hi; r++) { const l = rows.get(r) ?? rows.set(r, []).get(r)!; l.push(x0 + ((r + 0.5 - z0) / (z1 - z0)) * (x1 - x0), dir); }
    }
    for (const [r, l] of rows) {
      const at = Array.from({ length: l.length / 2 }, (_, i) => i).sort((a, b) => l[a * 2]! - l[b * 2]!);
      let w = 0;
      for (let k = 0; k < at.length - 1; k++) {
        w += l[at[k]! * 2 + 1]!;
        if (w) to.fill(value, r * W + Math.max(0, Math.ceil(l[at[k]! * 2]! - 0.5)), r * W + Math.min(W, Math.ceil(l[at[k + 1]! * 2]! - 0.5)));
      }
    }
  };
  const seen = (r: { box: { x0: number; z0: number; x1: number; z1: number } }) => touches(r.box, WORLD);
  // Окраины: прямо из OSM, без тротуаров и арыков.
  const land = load('land').filter(seen), use = load('land_use').filter(seen);
  fill(polysOf([...use.filter((r) => /grass|park|garden|flowerbed|pitch|playground|orchard|cemetery|golf/.test(r.class ?? '')), ...land.filter((r) => /Polygon/.test(r.t) && /wood|forest|grass|scrub|shrub|heath|tree_row|wetland/.test(r.class ?? ''))]), 1);
  fill(polysOf(land.filter((r) => /wood|forest/.test(r.class ?? '') && /Polygon/.test(r.t))), 1, crown);
  const lines = new Map<number, Pt[][]>();
  for (const s of load('segment')) {
    const w = s.subtype === 'road' ? WIDTH[s.class!] : undefined;
    if (!w || !seen(s) || (s.levels ?? []).some((l: number[]) => l[0]! < 0)) continue;
    (lines.get(w) ?? lines.set(w, []).get(w)!).push(lineOf(s));
  }
  for (const [w, l] of lines) fill(buffer(l.map(toPath), w / 2, false), 3);
  for (const b of blocks) { fill(b.grass, 1); fill(b.paving, 2); fill(b.road, 3); fill(b.wet, 0); }
  for (const { trees } of blocks) for (let i = 0; i < trees.length; i += 6) {
    const cx = (trees[i + 3]! - WORLD.x0) / FINE, cz = (trees[i + 4]! - WORLD.z0) / FINE, r = 1.6 * trees[i + 5]!;
    for (let k = Math.floor(cz - r); k <= cz + r; k++) for (let n = Math.floor(cx - r); n <= cx + r; n++) if ((n + 0.5 - cx) ** 2 + (k + 0.5 - cz) ** 2 < r * r && n >= 0 && k >= 0 && n < W && k < D) crown[k * W + n] = 1;
  }
  const s = TEXEL / FINE, w = Math.ceil(W / s), h = Math.ceil(D / s), data = new Uint8Array(w * h * 4);
  for (let k = 0; k < D; k++) for (let i = 0; i < W; i++) {
    const o = (Math.floor(k / s) * w + Math.floor(i / s)) * 4, c = cls[k * W + i]!, v = 255 / (s * s);
    if (c === 3) data[o] = Math.min(255, data[o]! + v); else if (c === 1) data[o + 1] = Math.min(255, data[o + 1]! + v); else if (c === 2) data[o + 2] = Math.min(255, data[o + 2]! + v);
    if (crown[k * W + i]) data[o + 3] = Math.min(255, data[o + 3]! + v);
  }
  log(`карта издалека ${w}×${h}`);
  return { data, w, h, texel: TEXEL };
}
