import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { blockOf, City, cityFiles, packOf, type TileSource } from '../../src/world/city';
import { unpackSections, type CityIndex, type Sections } from '../../src/world/format';
import { buildBlock, facadeDetails } from '../../src/world/houses';
import { expand, indexLines, netLines } from '../../src/world/lines';
import { Net, type NetData } from '../../src/world/net';
import { Land, Region } from '../../src/world/region';
import type { Pose } from '../../src/world/types';
import { buildTile } from '../../src/world/tile';

const DIR = 'public/data/';
export const readBin = async (name: string): Promise<ArrayBuffer> => {
  const b = gunzipSync(await readFile(DIR + name));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

export async function loadNet(): Promise<Net> { return new Net(expand<NetData>(await readBin('net.bin'), netLines)); }

/** Тот же город, что в игре, но тайлы читаются с диска. Без live на улицах пусто: так едет автопилот. sky: ещё и земля всего города, как для полёта. */
export async function loadTestCity(live = false, at: Pose | null = null, sky = false): Promise<City> {
  const [index, sections, net, land] = await Promise.all([readBin('index.bin').then((b) => expand<CityIndex>(b, indexLines)), readBin('city.bin').then(unpackSections), loadNet(), sky ? readBin('land.bin').then((b) => new Land(unpackSections(b))) : null]);
  const files = cityFiles(index, sections, null, land), packs = new Map<string, Promise<Sections>>();
  const source: TileSource = {
    tile: async (tx, tz) => {
      const { name, slot } = packOf(index.detail, tx, tz);
      const pack = packs.get(name) ?? packs.set(name, readBin(name).then(unpackSections)).get(name)!;
      return buildTile(await pack, slot, tx, tz, files.grid, facadeDetails(files.houses, files.houses.tile(tx, tz)));
    },
    block: async (id) => { const b = blockOf(files.houses, id); return buildBlock(files.houses, b.tiles, index, b.x, b.z); },
  };
  const city = await City.create(files, source, live ? net : null, net.data.signals, at);
  if (land) city.region = new Region(land, unpackSections(await readBin('region.bin')));
  return city;
}
