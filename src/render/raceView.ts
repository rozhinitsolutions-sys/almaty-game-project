import * as THREE from 'three/webgpu';
import { abs, cameraPosition, dot, normalize, normalWorld, positionWorld, pow, texture, uv, vec3 } from 'three/tsl';
import { CONFIG } from '../config';
import type { Race } from '../sim/race';
import type { Rally } from '../sim/rally';
import type { PackedMesh } from '../world/models';
import { packedGeometry } from './cars';
import { lampLight, U, type F, type V3 } from './light';
import { STATIC_LAYER } from './sun';

function write(canvas: HTMLCanvasElement, text: string): void {
  const w = (canvas.width = 1024), h = (canvas.height = 128), g = canvas.getContext('2d')!;
  g.fillStyle = '#10406e'; g.fillRect(0, 0, w, h);
  if (text === 'ФИНИШ') { const c = 32; for (let i = 0; i < w / c; i++) for (let j = 0; j < 4; j++) { if (i > 5 && i < 26) continue; g.fillStyle = (i + j) % 2 ? '#f2f1ea' : '#15181b'; g.fillRect(i * c, j * c, c, c); } }
  g.fillStyle = '#ffc65c'; g.fillRect(0, h - 8, w, 8);
  g.fillStyle = '#fbf7ee'; g.font = '800 84px "Avenir Next", "Segoe UI", system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, w / 2, h / 2 + 2);
}
/** Полотнище над дорогой с надписью. Рисунок свой. */
function banner(text: string): THREE.Mesh {
  const canvas = document.createElement('canvas');
  write(canvas, text);
  const map = new THREE.CanvasTexture(canvas); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  const mat = new THREE.MeshStandardNodeMaterial({ map, roughness: 0.75 }), c = texture(map, uv()).rgb as unknown as V3;
  mat.emissiveNode = lampLight(c).add(c.mul(U.night).mul(0.35));
  const front = new THREE.PlaneGeometry(1, 1.5).translate(0, 0, 0.13), mesh = new THREE.Mesh(front, mat), back = new THREE.Mesh(front.clone().rotateY(Math.PI), mat);
  mesh.add(back);
  return mesh;
}

export const metal = (): THREE.MeshStandardNodeMaterial => { const m = new THREE.MeshStandardNodeMaterial({ color: 0xc9ced1, roughness: 0.5, metalness: 0.2 }); m.emissiveNode = lampLight(vec3(0.55) as unknown as V3); return m; };
/** Ворота над дорогой: столбы по сторонам на half от оси. */
export function arch(text: string, steel: THREE.Material, half: number): THREE.Group {
  const gate = new THREE.Group();
  for (const k of [1, -1]) gate.add(new THREE.Mesh(new THREE.BoxGeometry(0.34, 7.6, 0.34).translate(k * half, 2.8, 0), steel));
  const beam = new THREE.Mesh(new THREE.BoxGeometry(half * 2 + 0.34, 1.7, 0.24).translate(0, 5.75, 0), steel), cloth = banner(text);
  cloth.scale.set(half * 2 - 0.3, 1, 1); cloth.position.y = 5.75;
  gate.add(beam, cloth);
  gate.traverse((o) => { o.castShadow = o.receiveShadow = true; });
  gate.userData.half = half;
  return gate;
}
/** Другая надпись и другая ширина у готовых ворот. */
export function repaint(gate: THREE.Group, text: string, half: number): void {
  const [left, right, beam, cloth] = gate.children as THREE.Mesh[], was = gate.userData.half as number, map = (cloth!.material as THREE.MeshStandardNodeMaterial).map as THREE.CanvasTexture;
  left!.position.x = half - was; right!.position.x = was - half; beam!.scale.x = (half * 2 + 0.34) / (was * 2 + 0.34); cloth!.scale.x = half * 2 - 0.3;
  write(map.image as HTMLCanvasElement, text); map.needsUpdate = true;
}

/** Старт и финиш гонки с друзьями: одни и те же ворота переезжают на выбранную улицу. */
export class RallyView {
  readonly group = new THREE.Group();
  private readonly rally: Rally;
  private version = -1;
  constructor(rally: Rally) { this.rally = rally; const steel = metal(); this.group.add(arch('СТАРТ', steel, 9.2), arch('ФИНИШ', steel, 9.2)); this.group.visible = false; }
  update(): void {
    const { rally, group } = this;
    group.visible = rally.phase !== 'idle';
    if (!group.visible || this.version === rally.version) return;
    this.version = rally.version;
    [rally.line, rally.end].forEach((p, i) => { const g = group.children[i]!, on = i ? 0 : 7; g.position.set(p.x + Math.sin(p.yaw) * on, p.y, p.z + Math.cos(p.yaw) * on); g.rotation.y = p.yaw + Math.PI; });
  }
}

/** Ворота старта и финиша на серпантине Медеу и призрак лучшего круга. */
export class RaceView {
  readonly group = new THREE.Group();
  private readonly race: Race;
  private readonly ghost: THREE.Mesh;
  private readonly models: Map<string, PackedMesh>;
  private shape = '';

  constructor(race: Race, models: Map<string, PackedMesh>) {
    this.race = race; this.models = models;
    const at = { x: 0, y: 0, z: 0, yaw: 0 }, steel = metal();
    // Ворота чуть впереди линии: со старта их видно целиком.
    for (const [s, text] of [[CONFIG.race.start + 9, 'СТАРТ'], [race.track.total - CONFIG.race.finish, 'ФИНИШ']] as const) {
      race.track.at(s, at);
      const gate = arch(text, steel, 6.6);
      gate.position.set(at.x, at.y, at.z); gate.rotation.y = at.yaw + Math.PI;
      gate.traverse((o) => { o.layers.enable(STATIC_LAYER); });
      this.group.add(gate);
    }
    // Призрак светится по краям и не мешает видеть дорогу.
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false }), edge = pow(abs(dot(normalWorld as unknown as V3, normalize(cameraPosition.sub(positionWorld)))).oneMinus().clamp(0, 1), 1.6) as unknown as F, day = U.night.mul(-0.75).add(1);
    mat.colorNode = vec3(0.3, 0.75, 1.1).mul(edge.mul(1.5).add(0.45)).mul(day) as never;
    mat.opacityNode = edge.mul(0.55).add(0.16) as never;
    this.ghost = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    this.ghost.visible = false; this.ghost.renderOrder = 6; this.ghost.frustumCulled = false;
    this.group.add(this.ghost);
  }

  update(alpha: number, shape: string): void {
    const { ghost: g, start, phase } = this.race, m = this.ghost;
    m.visible = g.on && phase === 'run';
    if (!m.visible) return;
    if (shape !== this.shape) { this.shape = shape; m.geometry = packedGeometry(this.models.get(`${shape}0`)!); }
    void alpha; void start;
    m.position.set(g.x, g.y, g.z); m.rotation.y = g.yaw;
  }
}
