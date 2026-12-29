/** Второй поток: видимость неба и длинные тени на весь город. Не задерживает загрузку улиц. */
import { cityFiles } from './city';
import type { CityIndex, Sections } from './format';
import { Relief, treeSpots } from './skyview';

export type SkyRequest = { type: 'city'; index: CityIndex; sections: Sections } | { type: 'shade'; x: number; y: number; z: number };
export interface SkyReply { open?: Uint8Array<ArrayBuffer>; shade?: Uint8Array<ArrayBuffer>; w: number; h: number; x0: number; z0: number }

const scope = globalThis as unknown as { WorkerGlobalScope?: unknown; onmessage: unknown; postMessage(m: SkyReply, t: Transferable[]): void };
if (scope.WorkerGlobalScope) {
  let r: Relief;
  scope.onmessage = (e: MessageEvent<SkyRequest>) => {
    const m = e.data;
    if (m.type === 'city') {
      const f = cityFiles(m.index, m.sections), d = m.index.detail;
      r = new Relief(f.houses, f.grid, treeSpots(f.trees.from, f.trees.xz, f.trees.kind, d.x0, d.z0, d.x1 - d.x0 + 1));
      const open = r.openness();
      scope.postMessage({ open, w: r.w, h: r.h, x0: r.x0, z0: r.z0 }, [open.buffer]);
    } else {
      const shade = r.shade(m.x, m.y, m.z);
      scope.postMessage({ shade, w: r.w, h: r.h, x0: r.x0, z0: r.z0 }, [shade.buffer]);
    }
  };
}
