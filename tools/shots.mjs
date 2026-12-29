// Скриншоты готовой сборки с разных точек. Перед запуском: npm run build.
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { preview } from 'vite';

mkdirSync('shots', { recursive: true });
const port = Number(process.env.PORT) || (process.argv.includes('testground') ? 4180 : 4179);
const server = await preview({ preview: { port, strictPort: true } });
const executablePath = process.env.CHROMIUM_PATH || undefined;
const browser = await chromium.launch({ executablePath, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
// Машина без видеокарты всегда пишет это; к игре не относится.
const NO_GPU = /No available adapters|running under WebGL2 backend|GL Driver Message/;
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !NO_GPU.test(m.text())) errors.push(m.text()); });

const t0 = Date.now();
await page.goto(`http://localhost:${port}/?test${process.argv.includes('testground') ? '&map=testground' : ''}`, { waitUntil: 'load' });
await page.waitForSelector('body[data-ready]', { timeout: 120000 });
console.log('загрузка, мс:', Date.now() - t0);

/** Точка: где стоит машина, что она делает, как повёрнута камера. */
const TESTGROUND = [
  { name: '1-start', pose: [5, -78, 0], play: [[1, {}]] },
  { name: '2-drift', pose: [-10, -70, 0], speed: 22, play: [[0.2, { steer: 1 }], [0.35, { steer: 1, handbrake: true }], [1.5, { steer: 1, throttle: 1 }]] },
  { name: '3-drift-side', pose: [-10, -70, 0], speed: 22, orbit: [1.9, 0.12], play: [[0.2, { steer: 1 }], [0.35, { steer: 1, handbrake: true }], [1.5, { steer: 1, throttle: 1 }]] },
  { name: '4-track', road: 40, speed: 18, play: [[0.7, { throttle: 0.5 }]] },
  { name: '4b-skids', pose: [-10, -70, 0], speed: 22, orbit: [2.4, 0.5], play: [[0.2, { steer: 1 }], [0.35, { steer: 1, handbrake: true }], [1.5, { steer: 1, throttle: 1 }], [3, { brake: 0.4 }]] },
  { name: '5-jump', pose: [-44, -34, 0], speed: 22, orbit: [-0.9, 0], play: [[1.95, { throttle: 0.7 }]] },
  { name: '6-crates', pose: [5, 50, 0], speed: 26, play: [[1.75, { throttle: 1 }]] },
  { name: '7-front', pose: [5, -78, 0], orbit: [2.5, 0.05], play: [[1, {}]] },
  { name: '8-grass', pose: [-90, -70, 3.0], speed: 20, orbit: [0.5, 0.1], play: [[1.2, { throttle: 1, steer: 0.5 }]] },
];
/** Город: место, час и взгляд. eye и look: [вперёд, вверх, влево] от машины. Без eye снимает игровая камера. */
const CITY = [
  { name: 'c01-start', hour: 10 },
  { name: 'c02-arbat', pose: [-120, 20, 1.62], hour: 15, foot: true, orbit: [0.5, 0.05] },
  { name: 'c03-nazarbayev', pose: [333, 1115, 0.09], hour: 9, speed: 13, play: [[0.6, { throttle: 0.5 }]] },
  { name: 'c04-abay', pose: [220, 2181, -1.47], hour: 16.5, eye: [-9, 2.2, -2.5], look: [20, 2.5, 1] },
  { name: 'c05-timiryazev', pose: [104, 2954, -1.48], hour: 11, eye: [-8, 2.6, 3], look: [20, 3, 0] },
  { name: 'c06-al-farabi', pose: [169, 3794, 1.55], hour: 18.6, speed: 18, play: [[0.6, { throttle: 0.6 }]] },
  { name: 'c07-al-farabi-night', pose: [1315, 3674, -1.47], hour: 21.5, speed: 16, play: [[0.6, { throttle: 0.6 }]] },
  { name: 'c08-dostyk-night', pose: [1044, 1178, 0.09], hour: 22, eye: [-7, 1.8, -2], look: [20, 3, 2] },
  { name: 'c09-shops-night', pose: [-120, 20, 1.62], hour: 21.5, eye: [8, 2.4, 2], look: [20, 5, 20] },
  { name: 'c10-people', pose: [-60, 30, 0.1], hour: 12, foot: true, eye: [2.2, 1.65, 1.6], look: [0, 1.35, 1], fov: 40 },
  { name: 'c11-yard', pose: [95, 85, 2.6], hour: 14, orbit: [0.4, 0.15] },
  // Полёт. plane: [x, высота над центром города, z, курс], без точки самолёт стоит на полосе. jump и chute: сколько секунд падать и лететь под куполом.
  { name: 'a01-runway', hour: 10, plane: [], camera: 'near' },
  { name: 'a02-smog', hour: 8.6, air: 'smog', plane: [-800, 560, -3000, 0.1], camera: 'near' },
  { name: 'a03-cockpit', hour: 11, plane: [300, 520, -1200, 0.05], camera: 'hood' },
  { name: 'a04-canopy', hour: 10, plane: [0, 420, 300, 0.1], camera: 'near', jump: 3, chute: 6 },
  { name: 'a05-night', hour: 22, plane: [300, 500, 1500, 2.9], camera: 'near' },
  { name: 'c12-above', pose: [427, 2104, 0.09], hour: 17, eye: [-120, 70, 40], look: [60, 0, 0] },
];
// ONLY=regexp оставляет часть точек. Два запуска не мешают друг другу: npm run shots и npm run shots -- testground.
const testground = process.argv.includes('testground');
const scenes = (testground ? TESTGROUND : CITY).filter((s) => !process.env.ONLY || new RegExp(process.env.ONLY).test(s.name));
for (const s of scenes) {
  const info = await page.evaluate(async (s) => {
    const g = window.__game;
    g.paused = true;
    // Пока сцена готовится, кадры не рисуем: без видеокарты каждый занимает секунды.
    const draw = g.view.render; g.view.render = () => {};
    const r = s.road === undefined ? null : g.sim.model.roads[0].samples[s.road];
    let [x, z, yaw] = r ? [r.x, r.z, Math.atan2(r.tx, r.tz)] : s.pose ?? [g.sim.model.spawn.x, g.sim.model.spawn.z, g.sim.model.spawn.yaw];
    if (s.hour !== undefined) { g.sim.clock.hours = s.hour; g.sim.clock.update(0); g.view.daylight.update(0, true); }
    g.view.daylight.air = s.air ?? 'clear'; g.view.daylight.update(0, true);
    if (g.sim.model.ensure) await g.sim.model.ensure(x, z, 420);
    g.restart();
    if (s.pose || r) {
      g.sim.car.teleport({ x, y: g.sim.model.heightAt(x, z), z, yaw });
      g.sim.onFoot = false; g.sim.walker.leave();
      const eye = g.sim.eye;
      eye.x = x; eye.z = z; eye.dx = Math.sin(yaw); eye.dz = Math.cos(yaw);
      g.sim.traffic?.fill(eye, 14); g.sim.people?.fill(eye); g.sim.traffic?.clear(x, z, 7); g.sim.people?.clear(x, z, 3);
      if (s.foot) { g.sim.stepOut(); g.look(); }
    }
    if (s.speed) g.sim.car.body.setLinvel({ x: Math.sin(yaw) * s.speed, y: 0, z: Math.cos(yaw) * s.speed }, true);
    g.view.chase.mode = s.camera ?? 'near';
    if (s.plane) {
      await g.region; g.toPlane();
      const p = g.sim.plane, [px, py, pz, a = 0] = s.plane;
      if (px !== undefined) Object.assign(p, { onGround: false, throttle: 0.8, rpm: 0.8, gearDown: false, gear: 0, flaps: 0, flapsAt: 0 }), Object.assign(p.pos, { x: px, y: py, z: pz }), Object.assign(p.prev, p.pos), Object.assign(p.rot, { x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) }), Object.assign(p.vel, { x: Math.sin(a) * 70, y: 0, z: Math.cos(a) * 70 });
      g.view.snap(); g.play(0.6, {}, false);
      if (s.jump) { g.paused = false; g.door(); g.play(s.jump, {}, false); g.door(); g.play(s.chute, {}, false); }
      for (let k = 0; k < 150; k++) g.view.update(1, 0.01);
    } else g.view.snap();
    for (const [t, input] of s.play ?? [[0.6, {}]]) { if (s.orbit) { g.view.chase.orbitYaw = s.orbit[0]; g.view.chase.orbitPitch = s.orbit[1]; g.view.chase.idle = 0; } g.play(t, input, false); }
    // Дома и дальние тени достраиваются по частям.
    for (let k = 0; k < 60; k++) { g.view.update(1, 0); await new Promise((q) => setTimeout(q, 0)); if (!g.sim.model.blocks?.length) break; }
    for (let k = 0; k < 60 && g.view.occlusion?.busy; k++) await new Promise((q) => setTimeout(q, 50));
    if (s.eye) {
      const sn = Math.sin(yaw), cs = Math.cos(yaw), y = g.sim.model.heightAt(x, z), put = (v) => ({ x: x + sn * v[0] + cs * v[2], y: y + v[1], z: z + cs * v[0] - sn * v[2] });
      g.view.lookFrom(put(s.eye), put(s.look), s.fov ?? 58);
    }
    g.view.render = draw;
    g.view.render();
    // Второй кадр: без разовой работы вроде дальней тени.
    g.view.renderer.info.reset();
    g.view.render();
    const i = g.view.renderer.info.render;
    return { backend: g.view.backend, calls: i.drawCalls, tris: i.triangles, mode: g.sim.mode, kmh: Math.round((g.sim.mode === 'plane' ? g.sim.plane : g.sim.car).speed * 3.6), clock: g.sim.clock.text, cars: g.sim.traffic?.cars.filter((c) => c.on).length ?? 0, people: g.sim.people?.list.filter((c) => c.on).length ?? 0 };
  }, s);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `shots/${s.name}.png`, timeout: 60000 });
  console.log(s.name, JSON.stringify(info));
}
// Живой прогон через настоящие клавиши, меню и F3.
await page.evaluate(() => { const g = window.__game; g.restart(); g.view.chase.mode = 'near'; if (g.sim.onFoot) g.sim.door(); g.resume(); });
await page.keyboard.press('F3');
await page.keyboard.down('KeyW');
// Без видеокарты кадр длится секунды, поэтому ждём движения, а не часы.
await page.waitForFunction(() => window.__game.sim.car.speed > 2, null, { timeout: 40000 }).catch(() => {});
await page.keyboard.up('KeyW');
const live = await page.evaluate(() => ({ v: window.__game.sim.car.speed, text: document.getElementById('stats').textContent }));
console.log('клавиша W, скорость м/с:', live.v.toFixed(1), '\n' + live.text);
if (live.v < 1) errors.push('Машина не поехала от клавиши W');
await page.keyboard.press('Escape');
await page.waitForTimeout(500);
await page.screenshot({ path: `shots/${testground ? '9' : 'c99'}-menu.png` });
await browser.close();
await server.close();
console.log(errors.length ? `ОШИБКИ (${errors.length}):\n${[...new Set(errors)].slice(0, 12).join('\n')}` : 'Ошибок в консоли нет');
process.exit(errors.length ? 1 : 0);
