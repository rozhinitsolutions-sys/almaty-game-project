import * as THREE from 'three/webgpu';
import type { Fallen } from '../sim/felled';

const q = new THREE.Quaternion(), turn = new THREE.Quaternion(), axis = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
/** Матрица сбитого предмета: наклон вокруг подножия в сторону удара. yaw — поворот самой модели. */
export function fallenMatrix(f: Fallen, out: THREE.Matrix4, yaw = f.yaw): THREE.Matrix4 {
  q.setFromAxisAngle(axis.set(f.dz, 0, -f.dx), f.tilt).multiply(turn.setFromAxisAngle(up, yaw));
  return out.compose(at.set(f.x + f.dx * f.off, f.y + f.up + 0.05 * Math.sin(f.tilt), f.z + f.dz * f.off), q, one);
}
