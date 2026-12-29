import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { loadTestCity } from './helpers/city';
import { wrapAngle } from '../src/world/math';

/** Проезжает кольцо за рулём настоящей машины: держит середину своей дороги и тормозит перед поворотами. */
function lap(sim: Simulation, pace: number, stop = Infinity): number {
  const race = sim.race!, { track, start } = race, { car } = sim, at = { x: 0, y: 0, z: 0, yaw: 0 }, input = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  let s = 46, ghosts = 0;
  car.teleport({ x: start.x, y: start.y, z: start.z, yaw: start.yaw });
  for (let i = 0; i < 30; i++) sim.step({ ...input, handbrake: true });
  expect(race.ready).toBe(true);
  expect(race.begin()).toBe(true);
  for (let i = 0; i < 60 * 400 && race.on && race.done < stop; i++) {
    s = track.follow(car.pos.x, car.pos.z, s);
    track.at(s + 5 + car.speed * 0.42, at);
    const a = wrapAngle(Math.atan2(at.x - car.pos.x, at.z - car.pos.z) - car.yaw);
    let bend = 0;
    for (let k = 6; k < 12 + car.speed * 2; k += 5) { track.at(s + k, at); const y0 = at.yaw; track.at(s + k + 7, at); bend = Math.max(bend, Math.abs(wrapAngle(at.yaw - y0)) / 7); }
    const want = Math.min(pace, Math.sqrt(4.6 / Math.max(bend, 0.004)));
    input.steer = Math.max(-1, Math.min(1, a * 2.6)); input.throttle = car.vx < want ? 1 : 0; input.brake = car.vx > want + 1 ? 0.7 : 0;
    sim.step(input);
    if (race.ghost.on) ghosts++;
  }
  return ghosts;
}

describe('Серпантин на Медеу', () => {
  beforeAll(initPhysics);

  it('круг засчитывается, призрак едет во второй раз, рекорд и приз честные', async () => {
    const sim = new Simulation(await loadTestCity(false, null, true)), race = sim.race!;
    expect(race.length).toBeGreaterThan(3200);
    expect(lap(sim, 15)).toBe(0);
    const first = race.result!;
    console.log('круг', first.time.toFixed(1), 'с, занос', first.drift, 'медаль', first.medal);
    expect(first.record).toBe(true);
    expect(race.best!.path!.length / 4).toBeGreaterThan(first.time * 4.5);
    // Быстрее прежнего: призрак рядом, отрыв отрицательный, новый рекорд.
    const ghosts = lap(sim, 24), second = race.result!;
    console.log('второй', second.time.toFixed(1), 'отрыв', race.gap.toFixed(1), 'медаль', second.medal, 'приз', second.prize);
    expect(ghosts).toBeGreaterThan(60 * 30);
    expect(second.time).toBeLessThan(first.time);
    expect(race.gap).toBeCloseTo(second.time - first.time, 0);
    expect(second.record).toBe(true);
    // Сохранённый призрак восстанавливает отметки времени.
    const copy = { ...race.best!, path: race.best!.path!.slice() };
    race.recall(copy, race.medal);
    lap(sim, 15, 900);
    expect(race.gap).toBeGreaterThan(1);
    race.stop();
  }, 120_000);

  it('съезд далеко с дороги прерывает заезд, из машины старта нет', async () => {
    const sim = new Simulation(await loadTestCity(false, null, true)), race = sim.race!;
    lap(sim, 15, 60);
    expect(race.phase).toBe('run');
    sim.car.teleport({ x: race.start.x - 120, y: sim.model.heightAt(race.start.x - 120, race.start.z), z: race.start.z, yaw: 0 });
    for (let i = 0; i < 5; i++) sim.step({ throttle: 0, brake: 0, steer: 0, handbrake: true });
    expect(race.phase).toBe('idle');
    expect(race.broken).not.toBe('');
  }, 60_000);
});
