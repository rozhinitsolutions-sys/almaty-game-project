import * as THREE from 'three/webgpu';
import { CONFIG } from '../config';
import { TILE, TREE } from '../world/format';
import type { City } from '../world/city';
import type { Region } from '../world/region';
import { treeLook, TREE_VARIANTS, type TreeShape } from '../world/treeShapes';
import type { Trees } from './trees';

/** Клетка посадки и наибольшее число деревьев в ней. */
const CELL = 400, MAX = 1100;
interface Plot { key: number; mesh: THREE.Mesh<THREE.InstancedBufferGeometry>; tree: THREE.InstancedBufferAttribute; look: THREE.InstancedBufferAttribute; size: THREE.InstancedBufferAttribute }

/** Деревья за подробной картой: рассыпаны по карте крон, всегда в одних и тех же местах. */
export class RegionTrees {
  readonly group = new THREE.Group();
  private readonly region: Region;
  private readonly city: City;
  private readonly shapes: TreeShape[];
  private readonly plots: Plot[] = [];
  private readonly live = new Map<number, Plot>();
  private readonly free: Plot[] = [];
  private readonly own = { yaw: 0, tint: 0, variant: 0 };
  private readonly quad = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  private readonly material: THREE.Material;

  constructor(region: Region, city: City, trees: Trees) {
    this.region = region; this.city = city;
    ({ material: this.material, shapes: this.shapes } = trees.aerial(CONFIG.region.trees));
  }

  private plot(): Plot {
    const g = new THREE.InstancedBufferGeometry(), make = (name: string, n: number) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX * n), n); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; };
    g.setAttribute('position', this.quad.getAttribute('position')); g.setIndex(this.quad.getIndex());
    g.boundingSphere = new THREE.Sphere();
    const p: Plot = { key: -1, tree: make('tree', 4), look: make('look', 4), size: make('size', 2), mesh: new THREE.Mesh(g, this.material) };
    p.mesh.renderOrder = 4; p.mesh.matrixAutoUpdate = false;
    this.plots.push(p); this.group.add(p.mesh);
    return p;
  }

  private fill(p: Plot, i: number, k: number): void {
    const { land } = this.region, { info } = land, x0 = info.x0 + i * CELL, z0 = info.z0 + k * CELL, d = this.city.files.index.detail, { own, shapes } = this, step = 25;
    let n = 0, low = 1e9, high = -1e9, seed = (i * 73856093) ^ (k * 19349663);
    // Свой счётчик случайностей на клетку: деревья не меняются, когда камера возвращается.
    const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return ((seed >>> 8) & 0xffff) / 65536; };
    for (let z = z0; z < z0 + CELL; z += step) for (let x = x0; x < x0 + CELL; x += step) {
      const want = land.crownAt(x + 1, z + 1) * 11 + rnd();
      for (let q = 1; q <= want && n < MAX; q++) {
        const px = x + rnd() * step, pz = z + rnd() * step;
        if (px > d.x0 * TILE && px < (d.x1 + 1) * TILE && pz > d.z0 * TILE && pz < (d.z1 + 1) * TILE) continue;
        if (land.gorge.cellAt(px, pz) >= 0 || land.roadAt(px, pz) > 0.35 || this.region.roofAt(px, pz) > -1e6) continue;
        const y = land.heightAt(px, pz), r = rnd(), kind = y > 520 ? (r < 0.6 ? TREE.spruce : TREE.birch) : r < 0.1 ? TREE.poplar : r < 0.45 ? TREE.elm : r < 0.66 ? TREE.oak : r < 0.76 ? TREE.birch : TREE.apple, scale = 0.55 + rnd() * 0.5;
        treeLook(px, pz, own);
        const s = shapes[kind * TREE_VARIANTS + own.variant]!;
        p.tree.setXYZW(n, px, y, pz, scale); p.look.setXYZW(n, own.yaw, own.tint, kind, own.variant); p.size.setXY(n++, s.half * 2, s.height);
        low = Math.min(low, y); high = Math.max(high, y + 26);
      }
    }
    const g = p.mesh.geometry;
    g.instanceCount = n; p.mesh.visible = n > 0;
    g.boundingSphere!.center.set(x0 + CELL / 2, n ? (low + high) / 2 : 0, z0 + CELL / 2); g.boundingSphere!.radius = Math.hypot(CELL * 0.71 + 8, n ? (high - low) / 2 : 0);
    if (n) for (const a of [p.tree, p.look, p.size]) { a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; }
  }

  update(c: THREE.Vector3, budget = 1): void {
    const { info } = this.region.land, R = CONFIG.region.trees, up = Math.max(0, c.y - this.region.land.heightAt(c.x, c.z)), r = up < R ? Math.sqrt(R * R - up * up) : 0, cols = Math.ceil((info.x1 - info.x0) / CELL), rows = Math.ceil((info.z1 - info.z0) / CELL);
    const gone = r + CELL * 1.5;
    for (const [key, p] of this.live) { const x = info.x0 + ((key % cols) + 0.5) * CELL, z = info.z0 + (Math.floor(key / cols) + 0.5) * CELL; if (!r || Math.hypot(x - c.x, z - c.z) > gone) { this.live.delete(key); p.mesh.visible = false; this.free.push(p); } }
    if (!r) return;
    for (let left = budget; left > 0; left--) {
      let best = -1, bd = r + CELL * 0.71;
      for (let k = Math.max(0, Math.floor((c.z - r - info.z0) / CELL)); k <= Math.min(rows - 1, Math.floor((c.z + r - info.z0) / CELL)); k++) for (let i = Math.max(0, Math.floor((c.x - r - info.x0) / CELL)); i <= Math.min(cols - 1, Math.floor((c.x + r - info.x0) / CELL)); i++) {
        if (this.live.has(k * cols + i)) continue;
        const dist = Math.hypot(info.x0 + (i + 0.5) * CELL - c.x, info.z0 + (k + 0.5) * CELL - c.z);
        if (dist < bd) { bd = dist; best = k * cols + i; }
      }
      if (best < 0) return;
      const p = this.free.pop() ?? this.plot();
      this.live.set((p.key = best), p);
      this.fill(p, best % cols, Math.floor(best / cols));
    }
  }
}
