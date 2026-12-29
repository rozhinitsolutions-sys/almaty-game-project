import type * as THREE from 'three/webgpu';
import type { City } from '../world/city';
import { CELL } from '../world/format';
import { RELIEF_TEXEL } from '../world/skyview';
import type { SkyReply, SkyRequest } from '../world/sky.worker';
import { reserveSky, setGround, setOpen, setShade } from './light';

/** Держит карты всего города: высоту земли, видимость неба, длинные тени. Считает их отдельный поток. */
export class Occlusion {
  private worker: Worker | null = null;
  busy = true;
  private readonly asked = { x: 9, y: 9, z: 9 };
  private open: { data: Uint8Array; w: number; h: number } | null = null;
  private readonly x0: number;
  private readonly z0: number;
  /** Первая карта готова: можно показывать город. */
  readonly ready: Promise<void>;

  constructor(city: City) {
    const { grid, index, sections } = city.files;
    this.x0 = grid.x0; this.z0 = grid.z0;
    setGround(grid.data, grid.nx + 1, grid.nz + 1, grid.x0, grid.z0, CELL);
    reserveSky(Math.ceil((grid.nx * CELL) / RELIEF_TEXEL), Math.ceil((grid.nz * CELL) / RELIEF_TEXEL), RELIEF_TEXEL);
    this.ready = new Promise((done) => {
      try {
        this.worker = new Worker(new URL('../world/sky.worker.ts', import.meta.url), { type: 'module' });
      } catch { done(); return; }
      // Без карты город просто светлее: игра из-за неё не останавливается.
      this.worker.onerror = () => { this.worker?.terminate(); this.worker = null; done(); };
      this.worker.onmessage = (e: MessageEvent<SkyReply>) => {
        const m = e.data;
        if (m.open) { setOpen(m.open, m.w, m.h, RELIEF_TEXEL); this.open = { data: m.open, w: m.w, h: m.h }; done(); }
        if (m.shade) setShade(m.shade, m.w, m.h);
        this.busy = false;
      };
      this.send({ type: 'city', index: { ...index, graph: { nodes: [], edges: [] } }, sections });
    });
  }

  private send(m: SkyRequest): void { this.worker?.postMessage(m); }

  /** Доля неба над точкой, без высоты: для привыкания глаза. */
  openAt(x: number, z: number): number {
    const o = this.open;
    if (!o) return 1;
    const i = Math.floor((x - this.x0) / RELIEF_TEXEL), k = Math.floor((z - this.z0) / RELIEF_TEXEL);
    return i < 0 || k < 0 || i >= o.w || k >= o.h ? 1 : o.data[(k * o.w + i) * 2]! / 255;
  }

  /** Солнце сдвинулось: длинные тени пора пересчитать. */
  update(dir: THREE.Vector3): void {
    const a = this.asked;
    if (this.busy || !this.worker || (a.x - dir.x) ** 2 + (a.y - dir.y) ** 2 + (a.z - dir.z) ** 2 < 3e-5) return;
    this.busy = true;
    a.x = dir.x; a.y = dir.y; a.z = dir.z;
    this.send({ type: 'shade', x: dir.x, y: dir.y, z: dir.z });
  }

  dispose(): void { this.worker?.terminate(); this.worker = null; }
}
