import * as THREE from 'three/webgpu';
import { float, int, texture, vec2, vec3 } from 'three/tsl';
import { PEOPLE_ATLAS } from '../world/bones';
import { SURFACE, SURFACE_SIZE, SURFACES } from '../world/surfaces';
import { LoadError, progress } from '../world/progress';
import type { F, V3 } from './light';
import type { SurfaceData } from './textures.worker';

export type V2 = THREE.Node<'vec2'>;
export type V4 = THREE.Node<'vec4'>;

/** Все поверхности города двумя слоёными текстурами: одна привязка на цвет, одна на рельеф. */
export class Surfaces {
  readonly color: THREE.DataArrayTexture;
  readonly normal: THREE.DataArrayTexture;
  /** Веточки с листвой: четыре рисунка, прозрачность в альфе. */
  readonly leaves: THREE.DataTexture;
  /** Наклон каждого листа на этих рисунках. */
  readonly tilt: THREE.DataTexture;
  /** Те же веточки зимой, без листвы. */
  readonly twigs: THREE.DataTexture;
  /** Рисунки людей: слой на каждое тело. */
  readonly people: THREE.DataArrayTexture;

  constructor(d: SurfaceData) {
    const make = (data: Uint8Array, srgb: boolean, size: number = SURFACE_SIZE, layers: number = SURFACES.length) => {
      const t = new THREE.DataArrayTexture(data as Uint8Array<ArrayBuffer>, size, size, layers);
      t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
      t.generateMipmaps = true; t.anisotropy = 8;
      t.needsUpdate = true;
      // Данные уже в видеопамяти: копия в обычной не нужна.
      t.onUpdate = () => { t.image.data = null as unknown as Uint8Array<ArrayBuffer>; t.onUpdate = null; };
      return t;
    };
    this.color = make(d.color, true);
    this.normal = make(d.normal, false);
    this.people = make(d.people!, true, PEOPLE_ATLAS, d.people!.length / 4 / PEOPLE_ATLAS ** 2);
    const sprigs = (l: NonNullable<SurfaceData['leaves']>) => {
      const t = new THREE.DataTexture(l[0]!.data, l[0]!.width, l[0]!.height, THREE.RGBAFormat, THREE.UnsignedByteType);
      t.mipmaps = l as unknown as THREE.DataTexture['mipmaps'];
      t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4; t.needsUpdate = true;
      return t;
    };
    const side = Math.sqrt(d.tilt!.length / 4), t = new THREE.DataTexture(d.tilt as Uint8Array<ArrayBuffer>, side, side, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.colorSpace = THREE.NoColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
    this.tilt = t;
    this.leaves = sprigs(d.leaves!); this.twigs = sprigs(d.twigs!);
  }

  static async load(base: string): Promise<Surfaces> {
    const worker = new Worker(new URL('./textures.worker.ts', import.meta.url), { type: 'module' });
    try {
      return new Surfaces(await new Promise<SurfaceData>((ok, fail) => {
        worker.onmessage = (e: MessageEvent<SurfaceData & { error?: string; got?: string }>) => {
          const d = e.data;
          if (d.got) progress.file(d.got, Infinity); else if (d.error) fail(new LoadError(d.error)); else ok(d);
        };
        worker.onerror = (e) => fail(new Error(e.message));
        worker.postMessage(base);
      }));
    } finally { worker.terminate(); }
  }

  /** Цвет слоя; p в метрах. */
  /** Асфальт темнее, чем на снимке: выцветший он слепит на солнце и съедает тени. */
  tone(layer: number | F, p: V2, metres?: number | F): V3 { const c = this.pick(this.color, layer, p, metres).rgb as unknown as V3; return layer === SURFACE.asphalt ? (c.mul(vec3(0.68, 0.69, 0.71)) as unknown as V3) : c; }
  /** Наклон (xy), высота (z), затенение (w). */
  bump(layer: number | F, p: V2, metres?: number | F): V4 { return this.pick(this.normal, layer, p, metres); }
  private pick(t: THREE.DataArrayTexture, layer: number | F, p: V2, metres?: number | F): V4 {
    const size = metres ?? (typeof layer === 'number' ? SURFACES[layer]!.metres : 3);
    return texture(t, p.div(size as number)).depth(typeof layer === 'number' ? int(layer) : int(layer.add(0.5))) as unknown as V4;
  }
}
/** Наклон из текстуры в мировую нормаль: t и b — направления осей u и v. */
export const bend = (n: V3, t: V3, b: V3, k: V4, strength: number | F = 1): V3 => {
  const xy = k.xy.mul(2).sub(1).mul(strength as number);
  return n.add(t.mul(xy.x)).add(b.mul(xy.y)).normalize();
};
export const flatNormal = (k: V4, strength: number | F = 1): V3 => bend(vec3(0, 1, 0), vec3(1, 0, 0), vec3(0, 0, 1), k, strength);
export { SURFACE, vec2, float };
