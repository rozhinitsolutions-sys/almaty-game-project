import * as THREE from 'three/webgpu';
import { CONFIG } from '../config';
import type { City } from '../world/city';
import { TILE } from '../world/format';
import type { Felled } from '../sim/felled';
import type { TileMesh } from '../world/tile';
import { CityThings, propMaterial } from './cityThings';
import { FacadeThings } from './facadeThings';
import { FarGround, groundMaterial, wearGeometry, wearMaterial } from './cityGround';
import { blockGeometry, facadeMaterial } from './facade';
import { createBarriers } from './objects';
import { STATIC_LAYER } from './sun';
import type { Surfaces } from './surfaces';

const C = CONFIG.city;

/** Рисует город: дома всегда, землю и предметы по мере загрузки тайлов. */
export class CityView {
  readonly group = new THREE.Group();
  /** Растёт, когда появились дома: дальнюю тень пора обновить. */
  solid = 0;
  private readonly city: City;
  private readonly tiles = new Map<number, THREE.Mesh[]>();
  private readonly ground: THREE.Material;
  private readonly wear: THREE.Material;
  private readonly facade: THREE.Material;
  private readonly things: CityThings;
  private readonly fronts: FacadeThings;
  private readonly far: FarGround;
  /** Меши тайлов переиспользуются: рендерер помнит каждый удалённый меш, пока жив общий материал. */
  private readonly freeGround: THREE.Mesh[] = [];
  private readonly freeWear: THREE.Mesh[] = [];
  private readonly empty = new THREE.BufferGeometry();
  private version = -1;
  private fell = 0;
  private lastX = 1e9;
  private lastZ = 1e9;

  constructor(city: City, surfaces: Surfaces, noise: THREE.Texture) {
    this.city = city;
    this.ground = groundMaterial(surfaces, noise);
    this.wear = wearMaterial(surfaces, noise);
    this.facade = facadeMaterial(surfaces, noise);
    this.things = new CityThings(noise);
    this.fronts = new FacadeThings(noise);
    this.far = new FarGround(city, noise);
    this.group.add(this.far.group, createBarriers(city.barriers, propMaterial(noise)), this.things.group, this.fronts.group);
  }

  get tileCount(): number { return this.tiles.size; }

  /** Дома строятся в другом потоке и приходят кварталами по квадратному километру. */
  private takeBlocks(): void {
    const { blocks } = this.city;
    // По одному за кадр: загрузка в видеопамять не даёт рывка.
    const b = blocks.shift();
    if (!b) return;
    this.solid++;
    if (!b.index.length) return;
    const mesh = new THREE.Mesh(blockGeometry(b), this.facade);
    // Дома рисуются первыми: всё, что они загораживают, видеокарта потом не красит. С высоты это быстрее на четверть.
    mesh.renderOrder = -2;
    mesh.position.set(b.x, 0, b.z);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.layers.enable(STATIC_LAYER);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    this.group.add(mesh);
  }
  /** Все готовые дома сразу: перед первым кадром. */
  takeAll(): void { while (this.city.blocks.length) this.takeBlocks(); }

  /** small: ставить ли мелочи на фасады вокруг точки. */
  update(x: number, z: number, small = true, felled: Felled | null = null): void {
    const { city } = this;
    this.takeBlocks();
    const changed = city.version !== this.version;
    if (changed) {
      this.version = city.version;
      for (const [key, meshes] of this.tiles) {
        if (city.tiles.has(key)) continue;
        for (const m of meshes) { m.geometry.dispose(); m.geometry = this.empty; m.visible = false; (m.material === this.ground ? this.freeGround : this.freeWear).push(m); }
        this.tiles.delete(key);
      }
      for (const t of city.tiles.values()) if (!this.tiles.has(t.key)) this.tiles.set(t.key, this.addTile(t.mesh));
      this.far.mark();
    }
    const fell = (felled?.version ?? 0) !== this.fell;
    if (felled?.moving) this.things.sway();
    if (!small || (!changed && !fell && Math.hypot(x - this.lastX, z - this.lastZ) < C.refresh)) return;
    this.lastX = x;
    this.lastZ = z;
    this.fell = felled?.version ?? 0;
    this.things.refresh(city, x, z, felled);
    this.fronts.refresh(city, x, z);
  }

  private addTile(t: TileMesh): THREE.Mesh[] {
    const make = (g: THREE.BufferGeometry, m: THREE.Material, order: number) => {
      let mesh = (m === this.ground ? this.freeGround : this.freeWear).pop();
      if (mesh) mesh.geometry = g;
      else {
        mesh = new THREE.Mesh(g, m);
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        mesh.renderOrder = order;
        this.group.add(mesh);
      }
      mesh.visible = true;
      mesh.position.set(t.tx * TILE, 0, t.tz * TILE);
      mesh.updateMatrix();
      mesh.updateMatrixWorld(true);
      return mesh;
    };
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(t.position, 3));
    g.setAttribute('nk', new THREE.BufferAttribute(t.normal, 4, true));
    g.setIndex(new THREE.BufferAttribute(t.index, 1));
    const out = [make(g, this.ground, 0)];
    if (t.wear?.index.length) out.push(make(wearGeometry(t.wear), this.wear, 1));
    return out;
  }
}
