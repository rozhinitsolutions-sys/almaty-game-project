import { City, cityFiles, type TileSource } from './city';
import { inflate, unpackSections, type CityIndex, type Sections } from './format';
import { expand, indexLines, netLines } from './lines';
import type { BlockMesh } from './houses';
import { Net, type NetData } from './net';
import { Land, Region } from './region';
import { grab, progress } from './progress';
import type { TileMesh } from './tile';
import { Builder, type WorkerReply, type WorkerRequest } from './tile.worker';
import { laneStrips, type LaneStrips } from './wear';

const get = async (url: string): Promise<ArrayBuffer> => inflate(await grab(url));

/** Разбор тайлов в отдельном потоке. Если браузер запретил Worker, считаем в основном. */
class BrowserSource implements TileSource {
  private worker: Worker | null = null;
  private next = 1;
  private readonly waiting = new Map<number, { done: (r: WorkerReply) => void; fail: (e: Error) => void; request: WorkerRequest }>();
  private readonly make: () => Builder;
  private builder: Builder | null = null;

  constructor(base: string, index: CityIndex, sections: Sections, strips: LaneStrips) {
    this.make = () => new Builder(base, index, sections, strips);
    try {
      this.worker = new Worker(new URL('./tile.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<WorkerReply>) => {
        const w = this.waiting.get(e.data.id);
        this.waiting.delete(e.data.id);
        if (e.data.error) w?.fail(new Error(e.data.error)); else w?.done(e.data);
      };
      this.worker.onerror = () => {
        // Поток не поднялся: незаконченное считаем сами.
        this.worker?.terminate();
        this.worker = null;
        for (const [id, w] of this.waiting) void this.local(w.request, id).then(w.done, w.fail);
        this.waiting.clear();
      };
      this.worker.postMessage({ type: 'city', base, index: { ...index, graph: { nodes: [], edges: [] } }, sections, strips } satisfies WorkerRequest);
    } catch {
      this.worker = null;
    }
  }

  private async local(m: WorkerRequest, id: number): Promise<WorkerReply> {
    const b = (this.builder ??= this.make());
    if (m.type === 'tile') return { id, tile: await b.tile(m.tx, m.tz) };
    if (m.type === 'block') return { id, block: b.block(m.block) };
    return { id };
  }

  private ask(make: (id: number) => WorkerRequest): Promise<WorkerReply> {
    const id = this.next++;
    const request = make(id);
    if (!this.worker) return this.local(request, id);
    return new Promise((done, fail) => {
      this.waiting.set(id, { done, fail, request });
      this.worker!.postMessage(request);
    });
  }

  async tile(tx: number, tz: number): Promise<TileMesh> { return (await this.ask((id) => ({ type: 'tile', id, tx, tz }))).tile!; }
  async block(block: number): Promise<BlockMesh> { return (await this.ask((id) => ({ type: 'block', id, block }))).block!; }
}

/** at: где игрок оставил машину в прошлый раз. */
export async function loadCity(base: string, at: { x: number; z: number; yaw: number } | null = null): Promise<City> {
  const [index, city, net, far, land] = await Promise.all([
    get(`${base}index.bin`).then((b) => expand<CityIndex>(b, indexLines)), get(`${base}city.bin`).then(unpackSections), get(`${base}net.bin`).then((b) => expand<NetData>(b, netLines)), get(`${base}far.bin`).then(unpackSections), get(`${base}land.bin`).then((b) => new Land(unpackSections(b))),
  ]);
  progress.stage('Строим улицы вокруг вас', 0.15);
  const files = cityFiles(index, city, far.far!, land);
  const model = await City.create(files, new BrowserSource(base, index, city, laneStrips(net)), new Net(net), undefined, at);
  await model.ensureBlocks(model.start.x, model.start.z, 350);
  return model;
}

/** Дома и дороги всего города: играть можно и без них, поэтому они приходят после первого кадра. */
export async function loadRegion(base: string, city: City): Promise<void> {
  if (city.files.land) city.region = new Region(city.files.land, unpackSections(await get(`${base}region.bin`)));
}
