import { blockOf, cityFiles, packOf, type CityFiles } from './city';
import { inflate, unpackSections, type CityIndex, type Sections } from './format';
import { blockBuffers, buildBlock, facadeDetails, type BlockMesh } from './houses';
import { buildTile, tileTransfers, type TileMesh } from './tile';
import { buildWear, type LaneStrips } from './wear';

export type WorkerRequest =
  | { type: 'city'; base: string; index: CityIndex; sections: Sections; strips: LaneStrips }
  | { type: 'tile'; id: number; tx: number; tz: number }
  | { type: 'block'; id: number; block: number };
export type WorkerReply = { id: number; tile?: TileMesh; block?: BlockMesh; error?: string };

/** Собирает куски карты. Работает и в потоке, и без него. */
export class Builder {
  private readonly files: CityFiles;
  private readonly base: string;
  private readonly strips: LaneStrips;
  /** Распакованные файлы: соседние тайлы лежат в одном. */
  private readonly packs = new Map<string, Promise<Sections>>();

  constructor(base: string, index: CityIndex, sections: Sections, strips: LaneStrips) { this.base = base; this.strips = strips; this.files = cityFiles(index, sections); }

  private pack(name: string): Promise<Sections> {
    let p = this.packs.get(name);
    if (p) this.packs.delete(name);
    else p = fetch(this.base + name).then(async (r) => { if (!r.ok) throw new Error(`${r.status} ${name}`); return unpackSections(await inflate(await r.arrayBuffer())); });
    p.catch(() => this.packs.delete(name));
    this.packs.set(name, p);
    for (const old of this.packs.keys()) { if (this.packs.size <= 10) break; this.packs.delete(old); }
    return p;
  }
  async tile(tx: number, tz: number): Promise<TileMesh> {
    const { index, houses, grid } = this.files, { name, slot } = packOf(index.detail, tx, tz);
    const t = buildTile(await this.pack(name), slot, tx, tz, grid, facadeDetails(houses, houses.tile(tx, tz)));
    t.wear = buildWear(tx, tz, grid, t.marks, t, this.strips.get((tx + 512) * 1024 + tz + 512));
    return t;
  }
  block(id: number): BlockMesh {
    const b = blockOf(this.files.houses, id);
    return buildBlock(this.files.houses, b.tiles, this.files.index, b.x, b.z);
  }
}

const scope = globalThis as unknown as Worker & { WorkerGlobalScope?: unknown };
if (scope.WorkerGlobalScope !== undefined) {
  let builder: Builder;
  const post = (m: WorkerReply, transfer: ArrayBuffer[] = []) => scope.postMessage(m, transfer);
  scope.onmessage = async (e: MessageEvent<WorkerRequest>) => {
    const m = e.data;
    if (m.type === 'city') { builder = new Builder(m.base, m.index, m.sections, m.strips); return; }
    try {
      if (m.type === 'tile') { const tile = await builder.tile(m.tx, m.tz); post({ id: m.id, tile }, tileTransfers(tile)); }
      else { const block = builder.block(m.block); post({ id: m.id, block }, blockBuffers(block)); }
    } catch (error) {
      post({ id: m.id, error: String(error) });
    }
  };
}
