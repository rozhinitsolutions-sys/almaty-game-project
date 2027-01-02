// Витрина: модели машин и людей под дневным и ночным небом. Открывается через npm run dev: /tools/showroom.html
import * as THREE from 'three/webgpu';
import { float, uniform } from 'three/tsl';
import { Clock } from '../src/sim/clock';
import { CAR_SHAPES, isOwn } from '../src/world/carShapes';
import type { PeopleMeta } from '../src/world/bones';
import { inflate } from '../src/world/format';
import { unpackModels } from '../src/world/models';
import { carMaterial, glassMaterial, packedGeometry, paintOf } from '../src/render/cars';
import { rimOf, wheelGeometry, wheelMaterial } from '../src/render/wheels';
import { createNoiseMap } from '../src/render/ground';
import { Humans, outfit } from '../src/render/humans';
import { BODIES } from '../src/world/bones';
import { emptyStance } from '../src/render/pose';
import { setSeason } from '../src/render/seasons';
import { createRenderer } from '../src/render/renderer';
import { Surfaces } from '../src/render/surfaces';
import { createSky, Daylight } from '../src/render/sky';

const { renderer } = await createRenderer(document.body, () => {});
renderer.setPixelRatio(1); renderer.setSize(innerWidth, innerHeight);
const load = async (n: string) => inflate(await (await fetch(`/public/data/${n}`)).arrayBuffer());
const cars = unpackModels(await load('cars.bin')), people = unpackModels<PeopleMeta>(await load('people.bin'));
const noise = createNoiseMap(), clock = new Clock(), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.05, 9000);
const day = new Daylight(clock);
scene.add(createSky(noise), day.light, day.light.target);
day.light.castShadow = true; day.light.shadow.mapSize.setScalar(2048); day.light.shadow.normalBias = 0.05;
Object.assign(day.light.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, far: 80 });
const floor = new THREE.Mesh(new THREE.CircleGeometry(60, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x55565a, roughness: 0.95 }));
floor.receiveShadow = true;
scene.add(floor);
const hurt = uniform(new THREE.Vector4());
const lights = { brake: uniform(0), left: uniform(0), right: uniform(0), head: uniform(0) };
CAR_SHAPES.forEach((c, i) => {
  const mat = [true, false].map((cut) => carMaterial(c, noise, { paint: uniform(new THREE.Color(c.id === 'classic' ? 0x8a1d15 : paintOf(i * 3 + 1))) as unknown as THREE.Node<'vec3'>, seed: float(i * 0.37), ...lights, hurt: hurt as never }, cut));
  for (const lod of isOwn(c.id) ? [0] : [0, 1, 2]) {
    const m = new THREE.Mesh(packedGeometry(cars.meshes.get(`${c.id}${lod}`)!), mat[lod ? 1 : 0]!);
    m.position.set(i * 3 - 7.5, 0, -lod * 7); m.castShadow = m.receiveShadow = true;
    scene.add(m);
    if (!lod) { const g = new THREE.Mesh(packedGeometry(cars.meshes.get(`${c.id}g`)!), glassMaterial(c, noise, undefined, false, undefined, hurt as never)); g.position.copy(m.position); g.renderOrder = 5; scene.add(g); }
    for (const z of c.axles) for (const s of [1, -1]) { const w = new THREE.Mesh(wheelGeometry(lod ? 0 : 1, rimOf(c.id)), wheelMaterial(noise)); w.scale.setScalar(c.wheel); w.position.set(m.position.x + s * (c.front[3]![0] - 0.12), c.wheel, m.position.z + z); w.castShadow = true; scene.add(w); }
  }
});
const humans = new Humans(people, 40, noise, (await Surfaces.load('/public/textures/')).people);
scene.add(humans.group);
const env = new THREE.PMREMGenerator(renderer);
const s = emptyStance();
const show = (o: { hours: number; cam: number[]; look: number[]; fov?: number; lamps?: number[]; people?: number[][]; hurt?: number[] }) => {
  clock.hours = o.hours; clock.update(0); day.update(0, true);
  const es = new THREE.Scene(); es.add(createSky(noise, true), new THREE.Mesh(new THREE.CircleGeometry(7000, 32).rotateX(-Math.PI / 2).translate(0, -30, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.16, 0.16, 0.15).multiplyScalar(Math.max(0.03, clock.sun.y * 2)) })));
  scene.environment = env.fromScene(es, 0, 1, 9000).texture;
  day.light.position.copy(day.dir).multiplyScalar(40); renderer.toneMappingExposure = day.exposure;
  [lights.head.value, lights.brake.value, lights.left.value] = (o.lamps ?? [0, 0, 0]) as [number, number, number];
  hurt.value.fromArray(o.hurt ?? [0, 0, 0, 0]);
  humans.begin();
  (o.people ?? []).forEach(([seed, x, z, yaw, gait, speed, lod, fall, air], i) => { const f = seed! < 0 ? outfit(i, BODIES[-seed! - 1]) : outfit(seed!); humans.dress(i, f); Object.assign(s, { x, y: 0, z, yaw, gait, speed, fall: fall ?? 0, air: air ?? 0, fallYaw: 1, time: i, seed: (i * 0.37) % 1 }); humans.put(i, f.body, f.scale, s, lod ?? 0); });
  humans.end();
  camera.fov = o.fov ?? 35; camera.position.set(o.cam[0]!, o.cam[1]!, o.cam[2]!); camera.lookAt(o.look[0]!, o.look[1]!, o.look[2]!); camera.updateProjectionMatrix(); camera.updateMatrixWorld();
  renderer.render(scene, camera);
};
Object.assign(window, { show, setSeason });
document.body.dataset.ready = '1';
