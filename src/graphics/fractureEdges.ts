import * as THREE from 'three';
import type { DestructibleItem } from '../world/destructibles';

const finish = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .92, side: THREE.DoubleSide });

/** Exposed aggregate stays on the surviving panel. Two adjoining holes therefore
 * have no unsupported edge between them, including after a saved game is loaded. */
export class FractureEdges {
  private readonly byOpening = new Map<string, THREE.Mesh[]>();

  open(item: DestructibleItem, panels: ReadonlyMap<string, DestructibleItem>): void {
    const match = /^(.*)_(front|back|left|right)_(\d+)_(\d+)$/.exec(item.id);
    if (!match || this.byOpening.has(item.id)) return;
    const [, prefix, face, row, column] = match;
    const meshes: THREE.Mesh[] = [];
    const sideFace = face === 'left' || face === 'right';
    const halfSpan = sideFace ? item.halfExtents.z : item.halfExtents.x;
    const depth = sideFace ? item.halfExtents.x : item.halfExtents.z;
    let seed = [...item.id].reduce((n, c) => Math.imul(n, 31) + c.charCodeAt(0), 1);
    const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
    for (const [dy, dx] of [[0,-1], [0,1], [-1,0], [1,0]]) {
      const neighbor = panels.get(`${prefix}_${face}_${Number(row) + dy}_${Number(column) + dx}`);
      if (!neighbor) continue;
      // Coordinates use the surviving face to keep the fracture attached when it streams.
      const normal = sideFace ? new THREE.Vector3(1,0,0) : new THREE.Vector3(0,0,1);
      const across = sideFace ? new THREE.Vector3(0,0,1) : new THREE.Vector3(1,0,0);
      const vertical = new THREE.Vector3(0,1,0);
      const inward = dx ? across.clone().multiplyScalar(-dx) : vertical.clone().multiplyScalar(-dy);
      const along = dx ? vertical : across;
      const center = dx ? across.clone().multiplyScalar(dx * halfSpan) : vertical.clone().multiplyScalar(dy * item.halfExtents.y);
      const halfLength = dx ? item.halfExtents.y : halfSpan;
      const count = Math.min(44, Math.max(6, Math.ceil(halfLength * 4)));
      const points: number[] = [], colors: number[] = [];
      const triangle = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
        const tint = .42 + random() * .5;
        for (const p of [a,b,c]) { points.push(p.x,p.y,p.z); colors.push(tint*.74,tint*.68,tint*.59); }
      };
      const slice = (i: number) => {
        const base = center.clone().addScaledVector(along, (2*i/count-1)*halfLength);
        const ridge = base.clone().addScaledVector(inward,.035+random()*.13).addScaledVector(normal,(random()-.5)*depth);
        return [base.clone().addScaledVector(normal,depth*.98),ridge,base.clone().addScaledVector(normal,-depth*.98)];
      };
      let last = slice(0);
      for (let i=1; i<=count; i++) {
        const next = slice(i);
        for (let j=0;j<2;j++) {
          triangle(last[j], next[j], last[j+1]);
          triangle(next[j], next[j+1], last[j+1]);
        }
        last = next;
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
      geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
      geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry,finish);
      const inverse = neighbor.baseQuat.clone().invert();
      mesh.position.subVectors(item.position,neighbor.position).applyQuaternion(inverse);
      mesh.quaternion.copy(inverse).multiply(item.baseQuat);
      mesh.receiveShadow = mesh.castShadow = true;
      neighbor.mesh.add(mesh);
      meshes.push(mesh);
    }
    this.byOpening.set(item.id,meshes);
  }

  close(id: string): void {
    for (const mesh of this.byOpening.get(id) ?? []) { mesh.removeFromParent(); mesh.geometry.dispose(); }
    this.byOpening.delete(id);
  }

  visibleBorders(id: string): number {
    return (this.byOpening.get(id) ?? []).filter(mesh => mesh.parent?.visible).length;
  }
}
