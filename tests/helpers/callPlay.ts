import { beforeAll, expect, it } from 'vitest';
import { CONFIG } from '../../src/config';
import { initPhysics } from '../../src/sim/physics';
import { Simulation } from '../../src/sim/simulation';
import type { City } from '../../src/world/city';
import { loadTestCity } from './city';
import { tell } from './pair';
import { Rescuer } from './rescuer';

// Проверка самой идеи: одному вызов посилен, а вместе, с разными ролями, выходит больше.
const C = CONFIG.calls, KINDS = Object.keys(C.kinds).length, SLOT = 3000 * KINDS;
/** У каждого робота своя карта: игроки далеко друг от друга, а карта держит в памяти только место вокруг одного. */
const towns: City[] = [];

async function play(slot: number, crew: readonly ('car' | 'heli')[]): Promise<{ done: number; level: number; time: number }> {
  const team = crew.map((kind, i) => {
    const sim = new Simulation(towns[i]!, 3 + i), r = new Rescuer(sim, 16), q = sim.calls!;
    sim.career!.begin(); sim.onFoot = false; sim.density = 0.25; q.me = i + 1; q.build(slot); sim.restart(q.base, true);
    if (kind === 'heli') { sim.stepOut(); sim.toHeli(); r.air = true; } r.trace = !!process.env.TRACE;
    q.now = slot * C.every + 1; q.slot = -1; q.step(sim, false); q.join(); return r;
  });
  let now = 1000, n = 0;
  for (; n < C.live * 60 && team.some((r) => r.sim.calls!.on); n++) {
    now += 1000 / 60;
    if (n % 5 === 0) team.forEach((a, i) => team.forEach((b, k) => { if (i !== k) tell(a.sim, b.sim, `p${i}`, i + 1, now); }));
    for (const r of team) { r.sim.calls!.now = slot * C.every + 1 + n / 60; if (team.length > 1) r.sim.friends.sync(now); await r.work(n); }
  }
  for (const r of team) { r.sim.calls!.now = slot * C.every + C.live + 1; r.sim.calls!.step(r.sim, false); }
  if (process.env.TRACE) for (const r of team) console.log(r.log.join('\n'));
  for (const r of team) if (r.rescued) console.log(`«На дорогу» понадобилось раз: ${r.rescued}`);
  const { done, level } = team[0]!.sim.calls!.result!;
  for (const r of team) expect(r.sim.calls!.result!.done, 'счёт у всех одинаковый').toBe(done);
  return { done, level, time: n / 60 };
}

/** Вызов вида k (по порядку в CONFIG.calls.kinds) проходит один робот, затем двое. */
export function playCall(k: number, second: 'car' | 'heli'): void {
  beforeAll(async () => { await initPhysics(); for (let i = 0; i < 2; i++) towns.push(await loadTestCity(true, null, true)); }, 90000);
  it(`«${Object.values(C.kinds)[k]!.title}»: один справляется, вдвоём лучше`, async () => {
    const one = await play(SLOT + k, ['car']), two = process.env.SOLO ? one : await play(SLOT + k, ['car', second]);
    console.log(`${Object.keys(C.kinds)[k]}: один ${one.done} за ${one.time.toFixed(0)} с, ${one.level}★; вдвоём ${two.done} за ${two.time.toFixed(0)} с, ${two.level}★`);
    expect(one.level).toBeGreaterThan(0);
    expect(two.done > one.done || (two.done === one.done && two.time < one.time)).toBe(true);
  }, 480000);
}
