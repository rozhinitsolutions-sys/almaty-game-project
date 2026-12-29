import * as THREE from 'three/webgpu';
import { positionGeometry, positionWorld, texture, vec3 } from 'three/tsl';
import { CONFIG } from '../config';
import type { City } from '../world/city';
import type { Region } from '../world/region';
import { AirfieldView } from './airfield';
import { GorgeView } from './gorge';
import { U } from './light';
import { RegionGround } from './regionGround';
import { RegionHouses } from './regionHouses';
import { RegionRoads, stripMaterial } from './regionRoads';
import { RegionTrees } from './regionTrees';
import type { Surfaces } from './surfaces';
import type { Trees } from './trees';

/** Весь город от аэропорта до предгорий. Земля есть сразу, дома и дороги появляются, когда загрузятся. */
export class RegionView {
  readonly group = new THREE.Group();
  private readonly city: City;
  private readonly noise: THREE.Texture;
  private readonly ground: RegionGround;
  private readonly gorge: GorgeView;
  private houses: RegionHouses | null = null;
  private roads: RegionRoads | null = null;
  private trees: RegionTrees | null = null;

  constructor(city: City, surfaces: Surfaces, noise: THREE.Texture) {
    this.city = city; this.noise = noise;
    this.ground = new RegionGround(city, city.files.land!, noise);
    this.gorge = new GorgeView(city, surfaces, noise, this.ground.paint);
    this.group.add(this.ground.mesh, this.gorge.group, this.water());
  }
  /** Растёт с каждой новой клеткой домов. */
  get version(): number { return this.houses?.version ?? 0; }

  add(region: Region, trees: Trees): void {
    const strips = stripMaterial(this.noise);
    this.houses = new RegionHouses(region, this.noise); this.roads = new RegionRoads(region, this.city, strips); this.trees = new RegionTrees(region, this.city, trees);
    this.group.add(this.houses.group, this.roads.group, this.trees.group, new AirfieldView(region.land, strips).group);
  }

  private water(): THREE.Mesh {
    const g = new THREE.BufferGeometry(), { water } = this.city.files.land!, up = new Int8Array((water.length / 3) * 4);
    for (let i = 1; i < up.length; i += 4) up[i] = 127;
    for (let i = 0; i < water.length; i += 9) if ((water[i + 5]! - water[i + 2]!) * (water[i + 6]! - water[i]!) - (water[i + 3]! - water[i]!) * (water[i + 8]! - water[i + 2]!) < 0) for (let c = 0; c < 3; c++) { const t = water[i + 3 + c]!; water[i + 3 + c] = water[i + 6 + c]!; water[i + 6 + c] = t; }
    g.setAttribute('position', new THREE.BufferAttribute(water, 3)); g.setAttribute('normal', new THREE.BufferAttribute(up, 4, true));
    const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.07 });
    mat.positionNode = positionGeometry.add(U.eye.sub(positionGeometry).mul(0.0022)).add(vec3(0, 0.15, 0));
    mat.colorNode = vec3(0.022, 0.04, 0.042).mul(texture(this.noise, positionWorld.xz.div(260)).r.mul(0.6).add(0.7));
    const m = new THREE.Mesh(g, mat);
    m.renderOrder = 2; m.matrixAutoUpdate = false; m.receiveShadow = true;
    return m;
  }

  /** aloft: 0 на улице, 1 высоко. С земли даль закрыта домами, поэтому там показывается меньше. */
  update(c: THREE.Vector3, aloft: number, budget = 1): void {
    this.ground.update(c.x, c.z); this.gorge.update(c);
    const near = 0.45 + 0.55 * aloft;
    this.ground.bare.value = CONFIG.region.small * near;
    this.houses?.update(c.x, c.z, near, budget); this.roads?.update(c.x, c.z, aloft < 0.02, budget); this.trees?.update(c, budget);
  }
}
