import * as THREE from 'three/webgpu';
import { texture, uv, vec4 } from 'three/tsl';
import { CONFIG } from '../config';
import { LIVE, type V2, type V3 } from './light';

const S = CONFIG.render.surround;
/** Грани без нижней: асфальт под ногами отражается расчётом. */
const FACES = [0, 1, 4, 5, 2] as const;

/**
 * Живое отражение: улица вокруг игрока, нарисованная по одной грани куба за раз. Его видят лак, стёкла, лужи и вода (`around`).
 * Кубов два: один показывается, другой дорисовывается, поэтому предмет не читает то, что сейчас рисуется.
 * Каждая грань сначала рисуется в обычный лист с теми же свойствами, что у кадра: новые программы материалов не нужны.
 */
export class Surround {
  private readonly sheet = new THREE.RenderTarget(S.size, S.size, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(S.size, S.size) });
  private readonly cubes = [0, 1].map(() => new THREE.CubeRenderTarget(S.size, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter }));
  private readonly cube = new THREE.CubeCamera(S.near, S.far, this.cubes[0]!);
  private readonly quad = new THREE.QuadMesh(new THREE.NodeMaterial());
  private readonly at = new THREE.Vector3();
  private readonly was: boolean[] = [];
  private back = 1;
  private step = 0;
  private wait = 0;
  private laps = 0;

  constructor() {
    this.sheet.texture.generateMipmaps = false;
    const m = this.quad.material as THREE.NodeMaterial;
    m.fragmentNode = vec4((texture(this.sheet.texture, uv() as unknown as V2).rgb as unknown as V3).min(S.most), 1); m.depthTest = m.depthWrite = false; m.name = 'Грань отражения';
    LIVE.map.value = this.cubes[0]!.texture;
  }

  /** every: через сколько кадров рисовать грань, 0 — отражения только расчётные. centre: откуда смотреть. */
  update(renderer: THREE.WebGPURenderer, scene: THREE.Scene, centre: THREE.Vector3, hide: readonly (THREE.Object3D | undefined)[], every: number): void {
    if (every <= 0) { this.fresh(); return; }
    // Телепорт или пересадка: прежняя улица уже не вокруг нас.
    if (this.laps && this.at.distanceTo(centre) > S.lost) this.fresh();
    if (this.wait-- > 0) return;
    this.wait = this.laps ? every - 1 : 0;
    if (this.step === 0) this.at.copy(centre);
    this.face(renderer, scene, FACES[this.step]!, hide, this.step === FACES.length - 1);
    if (++this.step < FACES.length) return;
    this.step = 0; this.laps++;
    LIVE.map.value = this.cubes[this.back]!.texture; LIVE.at.value.copy(this.at); LIVE.reach.value = S.reach;
    this.back = 1 - this.back;
  }

  private face(renderer: THREE.WebGPURenderer, scene: THREE.Scene, i: number, hide: readonly (THREE.Object3D | undefined)[], last: boolean): void {
    const { cube, sheet, was } = this, to = this.cubes[this.back]!;
    if (cube.coordinateSystem !== renderer.coordinateSystem) { cube.coordinateSystem = renderer.coordinateSystem as never; cube.updateCoordinateSystem(); }
    cube.position.copy(this.at); cube.updateMatrixWorld();
    for (let k = 0; k < hide.length; k++) { const o = hide[k]; was[k] = o?.visible === true; if (o) o.visible = false; }
    renderer.setRenderTarget(sheet); renderer.render(scene, cube.children[i] as THREE.PerspectiveCamera);
    for (let k = 0; k < hide.length; k++) if (hide[k] && was[k]) hide[k]!.visible = true;
    // Уменьшенные копии нужны одни на весь куб: их делает последняя грань.
    to.texture.generateMipmaps = last;
    renderer.setRenderTarget(to, i); this.quad.render(renderer); renderer.setRenderTarget(null);
  }

  /** Старое отражение забыто, до нового виден расчёт. */
  fresh(): void { this.step = this.wait = this.laps = 0; LIVE.reach.value = 0; }
}
