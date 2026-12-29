// Скачивает исходные данные карты в tools/raw. Запускается один раз: npm run map:fetch
// Источник: Overture Maps на AWS (дороги, вода, деревья из OpenStreetMap; дома из OSM и открытых наборов).
// Лишние поля отбрасываются сразу, координаты переводятся в метры от центра: так исходники весят в пять раз меньше.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { parquetMetadata, parquetReadObjects } from 'hyparquet';
import { compressors } from 'hyparquet-compressors';
import { fromUrl } from 'geotiff';
import { CENTER, FETCH as INNER, REGION, RELEASE, metersToLonLat, packLine } from './map-config.ts';

const HOST = 'https://overturemaps-us-west-2.s3.amazonaws.com/';
const TYPES = ['transportation/segment', 'buildings/building', 'buildings/building_part', 'base/water', 'base/land', 'base/land_use', 'base/infrastructure'];
// `region` первым словом: весь город с аэропортом, только то, что нужно для вида с воздуха.
const wide = process.argv[2] === 'region', FETCH = wide ? REGION : INNER;
const OUT = process.env.OUT ?? (wide ? 'tools/raw/region' : 'tools/raw');
const [west, south] = metersToLonLat(FETCH.x0, FETCH.z1);
const [east, north] = metersToLonLat(FETCH.x1, FETCH.z0);
const only = process.argv.slice(wide ? 3 : 2);
mkdirSync(OUT, { recursive: true });

async function range(url, start, end) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(url, { headers: { Range: `bytes=${start}-${end - 1}` } });
      if (r.status !== 206) throw new Error(`${r.status} ${url}`);
      return await r.arrayBuffer();
    } catch (e) {
      if (attempt >= 3) throw e;
      await new Promise((ok) => setTimeout(ok, 500 * 2 ** attempt));
    }
  }
}

async function pool(items, size, work) {
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (next < items.length) await work(items[next++]); }));
}

function geometry(g) {
  const c = g.coordinates;
  switch (g.type) {
    case 'Point': return packLine([c]);
    case 'LineString': return packLine(c);
    case 'Polygon': case 'MultiLineString': return c.map(packLine);
    case 'MultiPolygon': return c.map((p) => p.map(packLine));
    default: return null;
  }
}
const TAGS = ['crossing', 'tunnel', 'covered', 'intermittent', 'fountain', 'leaf_type', 'genus', 'species', 'height', 'sport', 'surface', 'man_made', 'highway', 'aerialway', 'power', 'barrier', 'lit', 'lamp_type', 'natural', 'tower:type', 'building', 'layer', 'location'];
const name = (r) => r.names?.common?.ru ?? r.names?.primary ?? undefined;
const drop = (o) => { for (const k of Object.keys(o)) if (o[k] === null || o[k] === undefined || o[k] === false || (Array.isArray(o[k]) && !o[k].length)) delete o[k]; return o; };
const tagsOf = (r) => { const t = {}; for (const k of TAGS) if (r.source_tags?.[k] !== undefined) t[k] = r.source_tags[k]; return Object.keys(t).length ? t : undefined; };
const osm = (r) => (r.sources ?? []).some((s) => s.dataset === 'OpenStreetMap') || undefined;
/** Короткие номера вместо длинных идентификаторов. */
const ids = new Map();
const short = (id) => { let n = ids.get(id); if (n === undefined) ids.set(id, (n = ids.size)); return n; };

const PRUNE = {
  segment: (r) => ({
    id: short(r.id), subtype: r.subtype, class: r.class, subclass: r.subclass, name: name(r),
    connectors: r.connectors.map((c) => [short(c.connector_id), +c.at.toFixed(7)]),
    surface: r.road_surface?.map((s) => s.value).join(','), flags: r.road_flags?.flatMap((f) => f.values),
    levels: r.level_rules?.map((l) => [l.value, l.between?.[0] ?? 0, l.between?.[1] ?? 1]),
    width: r.width_rules?.[0]?.value, speed: r.speed_limits?.[0]?.max_speed?.value,
    oneway: (r.access_restrictions ?? []).some((a) => a.access_type === 'denied' && a.when?.heading === 'backward' && !a.when.mode && !a.when.vehicle) || undefined,
    banned: (r.prohibited_transitions ?? []).filter((t) => t.sequence.length === 1 && t.sequence[0].segment_id !== r.id && !t.when?.mode && !t.when?.vehicle).map((t) => short(t.sequence[0].segment_id)),
  }),
  building: (r) => ({
    id: short(r.id), subtype: r.subtype, class: r.class, name: name(r), height: r.height, min: r.min_height, floors: r.num_floors, minFloor: r.min_floor,
    level: r.level, under: r.is_underground, parts: r.has_parts, osm: osm(r), wall: r.facade_color, wallMat: r.facade_material, roof: r.roof_shape, roofColor: r.roof_color, roofMat: r.roof_material, roofH: r.roof_height,
  }),
  other: (r) => ({ subtype: r.subtype, class: r.class, name: name(r), level: r.level, height: r.height, surface: r.surface, tags: tagsOf(r) }),
};
if (wide) {
  const { segment, building, other } = PRUNE;
  PRUNE.segment = (r) => { const s = segment(r); return r.subtype === 'road' && !/footway|steps|path|cycleway|pedestrian|track|bridleway/.test(r.class) || r.subtype === 'rail' ? { subtype: s.subtype, class: s.class, name: s.name, width: s.width, levels: s.levels, oneway: s.oneway } : null; };
  PRUNE.building = (r) => { const b = building(r); return b.under || (b.level ?? 0) < 0 ? null : { subtype: b.subtype, class: b.class, name: b.name, height: b.height, floors: b.floors, roof: b.roof, wall: b.wall, roofColor: b.roofColor, osm: b.osm }; };
  PRUNE.other = (r) => { const o = other(r); return { subtype: o.subtype, class: o.class, name: o.name, level: o.level, height: o.height, surface: o.surface }; };
}
PRUNE.building_part = (r) => ({ ...PRUNE.building(r), of: short(r.building_id), osm: undefined });

async function fetchType(type) {
  const [theme, kind] = type.split('/');
  const t0 = Date.now();
  const list = await (await fetch(`${HOST}?list-type=2&prefix=release/${RELEASE}/theme=${theme}/type=${kind}/`)).text();
  const files = [...list.matchAll(/<Key>([^<]*)<\/Key>.*?<Size>(\d+)/g)].map((m) => ({ url: HOST + m[1], size: +m[2] }));
  const rows = [];
  let groups = 0;
  await pool(files, 8, async (f) => {
    const tail = await range(f.url, f.size - 8, f.size);
    const footer = await range(f.url, f.size - 8 - new DataView(tail).getUint32(0, true), f.size);
    const metadata = parquetMetadata(footer);
    let rowStart = 0;
    for (const g of metadata.row_groups) {
      const count = Number(g.num_rows);
      const stat = (k) => g.columns.find((c) => c.meta_data.path_in_schema.join('.') === `bbox.${k}`).meta_data.statistics;
      const hit = stat('xmin').min_value <= east && stat('xmax').max_value >= west && stat('ymin').min_value <= north && stat('ymax').max_value >= south;
      if (hit) {
        groups++;
        const file = { byteLength: f.size, slice: (a, b = f.size) => range(f.url, a, b) };
        const part = await parquetReadObjects({ file, metadata, compressors, rowStart, rowEnd: rowStart + count });
        for (const r of part) if (r.bbox.xmin <= east && r.bbox.xmax >= west && r.bbox.ymin <= north && r.bbox.ymax >= south) rows.push(r);
      }
      rowStart += count;
    }
  });
  rows.sort((a, b) => (a.id < b.id ? -1 : 1));
  const prune = PRUNE[kind] ?? PRUNE.other;
  const out = [];
  for (const r of rows) { const p = prune(r), g = p && geometry(r.geometry); if (g) out.push(drop({ ...p, t: r.geometry.type, g })); }
  const json = JSON.stringify(out, (_, v) => (typeof v === 'bigint' ? Number(v) : v));
  const gz = gzipSync(json, { level: 9 });
  writeFileSync(`${OUT}/${kind}.json.gz`, gz);
  console.log(`${type}: ${out.length} объектов, групп ${groups}, ${(gz.length / 1e6).toFixed(2)} МБ, ${((Date.now() - t0) / 1000).toFixed(0)} с`);
}

const DEM = 'https://copernicus-dem-30m.s3.amazonaws.com/';
const demUrl = (lat, lon) => { const n = `Copernicus_DSM_COG_10_N${lat}_00_E0${lon}_00_DEM`; return `${DEM}${n}/${n}.tif`; };
async function fetchDem() {
  if (wide) return fetchWideDem();
  const image = await (await fromUrl(demUrl(43, 76))).getImage();
  const [ox, oy] = image.getOrigin();
  const [rx, ry] = image.getResolution();
  // Запас 20 ячеек нужен сглаживанию на краях.
  const x0 = Math.floor((west - ox) / rx) - 20;
  const x1 = Math.min(image.getWidth(), Math.ceil((east - ox) / rx) + 20);
  const y0 = Math.floor((north - oy) / ry) - 20;
  const y1 = Math.ceil((south - oy) / ry) + 20;
  const [data] = await image.readRasters({ window: [x0, y0, x1, y1] });
  // Дециметры разностями по строке: сжимается втрое лучше.
  const w = x1 - x0, h = y1 - y0, d = [];
  for (let j = 0; j < h; j++) { let p = 0; for (let i = 0; i < w; i++) { const v = Math.round(data[j * w + i] * 10); d.push(v - p); p = v; } }
  const out = { lon0: ox + (x0 + 0.5) * rx, lat0: oy + (y0 + 0.5) * ry, dLon: rx, dLat: ry, width: w, height: h, data: d };
  writeFileSync(`${OUT}/dem.json.gz`, gzipSync(JSON.stringify(out), { level: 9 }));
  console.log(`рельеф: ${w}×${h}, ${data.reduce((a, b) => Math.min(a, b), 1e9).toFixed(0)}–${data.reduce((a, b) => Math.max(a, b), 0).toFixed(0)} м`);
}

/** Рельеф всего города: четыре соседних листа, шаг около 30 м. */
async function fetchWideDem() {
  const pad = 0.01, lonA = west - pad, lonB = east + pad, latA = south - pad, latB = north + pad;
  const sheets = await Promise.all([42, 43].flatMap((la) => [76, 77].map(async (lo) => {
    const image = await (await fromUrl(demUrl(la, lo))).getImage(), [ox, oy] = image.getOrigin(), [rx, ry] = image.getResolution();
    const x0 = Math.max(0, Math.floor((lonA - ox) / rx)), x1 = Math.min(image.getWidth(), Math.ceil((lonB - ox) / rx)), y0 = Math.max(0, Math.floor((latB - oy) / ry)), y1 = Math.min(image.getHeight(), Math.ceil((latA - oy) / ry));
    if (x1 <= x0 || y1 <= y0) return null;
    return { ox, oy, rx, ry, x0, y0, w: x1 - x0, h: y1 - y0, data: (await image.readRasters({ window: [x0, y0, x1, y1] }))[0] };
  })));
  const list = sheets.filter(Boolean), { rx, ry } = list[0], w = Math.floor((lonB - lonA) / rx), h = Math.floor((latA - latB) / ry), d = [];
  let lo = 1e9, hi = -1e9;
  for (let j = 0; j < h; j++) for (let i = 0, p = 0; i < w; i++) {
    const lon = lonA + i * rx, lat = latB + j * ry;
    let v = 0;
    for (const s of list) { const c = Math.round((lon - s.ox) / rx - 0.5) - s.x0, r = Math.round((lat - s.oy) / ry - 0.5) - s.y0; if (c >= 0 && r >= 0 && c < s.w && r < s.h) { v = Math.round(s.data[r * s.w + c] * 10); break; } }
    d.push(v - p); p = v; lo = Math.min(lo, v / 10); hi = Math.max(hi, v / 10);
  }
  writeFileSync(`${OUT}/dem.json.gz`, gzipSync(JSON.stringify({ lon0: lonA, lat0: latB, dLon: rx, dLat: ry, width: w, height: h, data: d }), { level: 9 }));
  console.log(`рельеф города: ${w}×${h}, ${lo}–${hi} м`);
}

/** Горы вокруг города: уменьшенная копия того же рельефа, один отсчёт примерно на 120 м. */
async function fetchFar() {
  const LON = [76.35, 77.75], LAT = [42.85, 43.55], step = 4;
  const rows = new Map();
  let lon0 = 0, lat0 = 0, dLon = 0, dLat = 0;
  const tiles = [];
  for (const la of [42, 43]) for (const lo of [76, 77]) tiles.push([la, lo]);
  const parts = await Promise.all(tiles.map(async ([la, lo]) => {
    const tiff = await fromUrl(demUrl(la, lo));
    const full = await tiff.getImage(0);
    const [rx, ry] = full.getResolution();
    const image = await tiff.getImage(2); // вторая ступень пирамиды: вчетверо мельче
    return { la, lo, rx: rx * full.getWidth() / image.getWidth(), ry: ry * full.getHeight() / image.getHeight(), ox: full.getOrigin()[0], oy: full.getOrigin()[1], w: image.getWidth(), h: image.getHeight(), data: (await image.readRasters())[0] };
  }));
  dLon = parts[0].rx; dLat = parts[0].ry; lon0 = LON[0]; lat0 = LAT[1];
  const w = Math.round((LON[1] - LON[0]) / dLon), h = Math.round((LAT[0] - LAT[1]) / dLat), d = [];
  for (let j = 0; j < h; j++) {
    let p = 0;
    for (let i = 0; i < w; i++) {
      const lon = lon0 + i * dLon, lat = lat0 + j * dLat;
      const t = parts.find((q) => q.la === Math.floor(lat - 1e-9) && q.lo === Math.floor(lon + 1e-9)) ?? parts[0];
      const c = Math.min(t.w - 1, Math.max(0, Math.round((lon - t.ox) / t.rx - 0.5))), r = Math.min(t.h - 1, Math.max(0, Math.round((lat - t.oy) / t.ry - 0.5)));
      const v = Math.round(t.data[r * t.w + c]);
      d.push(v - p); p = v;
    }
  }
  void rows; void step;
  const gz = gzipSync(JSON.stringify({ lon0, lat0, dLon, dLat, width: w, height: h, data: d }), { level: 9 });
  writeFileSync(`${OUT}/mountains.json.gz`, gz);
  console.log(`горы: ${w}×${h}, ${(gz.length / 1e6).toFixed(2)} МБ`);
}

console.log('центр', CENTER, 'выпуск Overture', RELEASE, 'прямоугольник', FETCH);
const jobs = [...TYPES.filter((t) => !wide || t !== 'buildings/building_part').map((t) => [t.split('/')[1], () => fetchType(t)]), ['dem', fetchDem], ...(wide ? [] : [['mountains', fetchFar]])];
await Promise.all(jobs.filter(([n]) => (only.length ? only.includes(n) : !existsSync(`${OUT}/${n}.json.gz`))).map(([, run]) => run()));
