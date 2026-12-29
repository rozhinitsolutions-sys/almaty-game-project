import { beforeAll, describe, expect, it } from 'vitest';
import { unpackSections } from '../src/world/format';
import { emptyBox, Land, Region } from '../src/world/region';
import { readBin, loadTestCity } from './helpers/city';

let land: Land, region: Region;
beforeAll(async () => {
  land = new Land(unpackSections(await readBin('land.bin')));
  region = new Region(land, unpackSections(await readBin('region.bin')));
}, 60000);

describe('Весь город с воздуха', () => {
  it('Рельеф: аэропорт ниже центра, на юге горы', () => {
    const [m] = land.info.airfield.runways;
    expect(land.heightAt(m!.ax, m!.az)).toBeLessThan(-80);
    expect(land.heightAt(0, 13000)).toBeGreaterThan(400);
    expect(Math.abs(land.heightAt(0, 0))).toBeLessThan(6);
  });
  it('На краю подробной карты высоты сходятся с городом', async () => {
    const city = await loadTestCity(), { grid } = city.files;
    let worst = 0;
    for (let x = -3000; x <= 2750; x += 50) for (const z of [-1750, 6250]) {
      const i = (z - grid.z0) / 10 * (grid.nx + 1) + (x - grid.x0) / 10;
      worst = Math.max(worst, Math.abs(land.heightAt(x, z) - grid.data[i]!));
    }
    expect(worst).toBeLessThan(0.08);
  });
  it('Полоса ровная: на ней нет ям и горбов', () => {
    for (const r of land.info.airfield.runways) {
      const n = 200;
      let worst = 0;
      const at = (i: number) => land.heightAt(r.ax + ((r.bx - r.ax) * i) / n, r.az + ((r.bz - r.az) * i) / n), step = Math.hypot(r.bx - r.ax, r.bz - r.az) / n;
      for (let i = 1; i < n; i++) worst = Math.max(worst, Math.abs(at(i + 1) - 2 * at(i) + at(i - 1)) / step);
      expect(worst).toBeLessThan(0.012);
    }
  });
  it('Дома стоят на своих местах: у каждого есть крыша, на полосах пусто', () => {
    const b = emptyBox();
    let missed = 0, n = 0;
    for (const set of [region.big, region.small]) for (let i = 0; i < set.count; i += 997) { set.read(i, b); n++; if (region.roofAt(b.x, b.z) < land.heightAt(b.x, b.z) + b.top - 0.01) missed++; expect(land.inside(b.x, b.z)).toBe(true); }
    expect(n).toBeGreaterThan(300);
    expect(missed).toBe(0);
    for (const r of land.info.airfield.runways) for (let i = 0; i <= 60; i++) expect(region.roofAt(r.ax + ((r.bx - r.ax) * i) / 60, r.az + ((r.bz - r.az) * i) / 60)).toBe(-Infinity);
  });
});
