import * as THREE from 'three/webgpu';
import { attribute, float, texture, uv, vec2 } from 'three/tsl';
import type { Felled } from '../sim/felled';
import { PLATE } from '../sim/physics';
import type { City } from '../world/city';
import { box, merge, tint } from './geometry';
import { instances, propMaterial } from './cityThings';
import { fallenMatrix } from './fallen';
import { U } from './light';

const COLS = 4, ROWS = 48, W = 512, H = 42, NEAR = 260, MAX = 120;
/** Указатели с названиями улиц на углах: столбики и таблички одной отрисовкой каждая, надписи на общем листе. */
export class PlatesView {
  readonly group = new THREE.Group();
  private readonly city: City;
  private readonly poles: THREE.InstancedMesh;
  private readonly signs: THREE.InstancedMesh;
  private readonly cell: THREE.InstancedBufferAttribute;
  private x = 1e9;
  private z = 1e9;
  private version = 0;
  private readonly m = new THREE.Matrix4();
  private readonly r = new THREE.Matrix4();

  constructor(city: City, noise: THREE.Texture) {
    this.city = city;
    this.poles = instances(merge([tint(new THREE.CylinderGeometry(0.03, 0.034, 3.1, 10).translate(0, 1.55, 0), 0x7f8587), tint(new THREE.SphereGeometry(0.045, 10, 6).translate(0, 3.12, 0), 0x4a5052), tint(new THREE.CylinderGeometry(0.09, 0.1, 0.05, 12).translate(0, 0.025, 0), 0x4a5052), box(0.07, 0.3, 0.07, 0, 2.86, 0, 0x4a5052)]), propMaterial(noise), MAX);
    // Табличка двусторонняя: лицо и оборот читаются одинаково.
    const g = new THREE.PlaneGeometry(1.32, 0.25).translate(0.72, 0, 0.012), back = new THREE.PlaneGeometry(1.32, 0.25).rotateY(Math.PI).translate(0.72, 0, -0.012), both = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'uv'] as const) { const a = g.getAttribute(k), b = back.getAttribute(k), s = a.itemSize; both.setAttribute(k, new THREE.Float32BufferAttribute([...a.array, ...b.array], s)); }
    both.setIndex([...g.index!.array, ...[...back.index!.array].map((i) => i + 4)]);
    this.cell = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 2), 1); both.setAttribute('iCell', this.cell);
    const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.38, metalness: 0 }), c = attribute<'float'>('iCell', 'float'), map = texture(this.sheet(), uv().add(vec2(c.mod(COLS), float(ROWS - 1).sub(c.div(COLS).floor()))).div(vec2(COLS, ROWS)));
    mat.colorNode = map.rgb; mat.emissiveNode = map.rgb.mul(U.night.mul(0.22));
    this.signs = instances(both, mat, MAX * 2, false); this.group.add(this.poles, this.signs);
  }

  private sheet(): THREE.CanvasTexture {
    const c = document.createElement('canvas'), { names } = this.city.plates; c.width = COLS * W; c.height = ROWS * H; const g = c.getContext('2d')!;
    g.textBaseline = 'middle'; g.textAlign = 'center';
    names.forEach((n, i) => {
      const x = (i % COLS) * W, y = Math.floor(i / COLS) * H * 1;
      g.fillStyle = '#1b4276'; g.fillRect(x, y, W, H); g.strokeStyle = '#e8ebee'; g.lineWidth = 2.5; g.strokeRect(x + 5, y + 4, W - 10, H - 8);
      g.fillStyle = '#f4f6f7'; g.font = '600 25px "Avenir Next", "Segoe UI", system-ui, sans-serif'; g.fillText(n, x + W / 2, y + H / 2 + 1, W - 40);
    });
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
  }

  update(x: number, z: number, felled: Felled): void {
    if (Math.hypot(x - this.x, z - this.z) < 20 && felled.version === this.version && !felled.moving) return;
    this.x = x; this.z = z; this.version = felled.version;
    const { list } = this.city.plates, { m, r } = this; let n = 0;
    for (let i = 0; i < list.length && n < MAX; i++) {
      const p = list[i]!; if (Math.abs(p.x - x) > NEAR || Math.abs(p.z - z) > NEAR) continue;
      const f = felled.list.find((q) => q.kind === PLATE && q.yaw === i);
      if (f) fallenMatrix(f, m, 0); else m.makeTranslation(p.x, this.city.topAt(p.x, p.z), p.z);
      this.poles.setMatrixAt(n, m);
      for (let k = 0; k < 2; k++) { r.makeRotationY(k ? p.turn : p.yaw).setPosition(0, 2.72 + k * 0.28, 0).premultiply(m); this.signs.setMatrixAt(n * 2 + k, r); this.cell.setX(n * 2 + k, k ? p.b : p.a); }
      n++;
    }
    this.poles.count = n; this.signs.count = n * 2; this.poles.visible = this.signs.visible = n > 0;
    this.poles.instanceMatrix.needsUpdate = this.signs.instanceMatrix.needsUpdate = this.cell.needsUpdate = true;
  }
}
