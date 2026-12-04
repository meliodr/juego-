import * as THREE from 'three';
import { placeOnSphere } from './planet';
import type { RegionRuntime } from './regionManager';

/** Flush with the actual tangent pavement slab, including its height above terrain. */
export function addTreeGrates(region: RegionRuntime, locations: {x:number; z:number; radius:number}[]) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 192;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#62615a'; ctx.fillRect(0, 0, 192, 192);
  ctx.fillStyle = '#3c3d36'; ctx.fillRect(4, 4, 184, 184);
  ctx.strokeStyle = '#888678'; ctx.lineWidth = 1.1; ctx.strokeRect(7, 7, 178, 178);
  ctx.fillStyle = '#4b4135'; ctx.beginPath(); ctx.arc(96, 96, 47, 0, Math.PI * 2); ctx.fill();
  for (let spoke = 0; spoke < 48; spoke++) {
    const a = spoke * Math.PI / 24;
    const radius = 81 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
    ctx.strokeStyle = '#181d19'; ctx.lineWidth = 4.3;
    ctx.beginPath(); ctx.moveTo(96 + 50*Math.cos(a),96 + 50*Math.sin(a));
    ctx.lineTo(96 + radius*Math.cos(a), 96 + radius*Math.sin(a)); ctx.stroke();
  }
  ctx.strokeStyle = '#54564c'; ctx.lineWidth = 3;
  for (const r of [49,64,78]) {ctx.beginPath();ctx.arc(96,96,r,0,Math.PI*2);ctx.stroke();}
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.75,1.75).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({map, roughness:.81, metalness:.17, polygonOffset:true, polygonOffsetFactor:-2,
      polygonOffsetUnits:-1}), locations.length);
  const transform = new THREE.Object3D();
  let placed = 0;
  for (const {x,z,radius} of locations) {
    const point = new THREE.Vector3();
    placeOnSphere(region.def.frame, x, 0, z, point);
    const up = point.clone().normalize();
    let top = -Infinity;
    for (const box of region.staticColliders) {
      if (box.tag !== 'road' || box.surface !== 'concrete') continue;
      const local = point.clone().sub(box.origin).applyQuaternion(box.invQuat);
      const axis = up.clone().applyQuaternion(box.invQuat);
      if (axis.y < .9) continue;
      const rise = (box.maxY - local.y) / axis.y;
      local.addScaledVector(axis,rise);
      if (rise <= top || local.x < box.minX || local.x > box.maxX || local.z < box.minZ || local.z > box.maxZ) continue;
      top = rise;
      transform.quaternion.copy(box.quat);
    }
    if (!Number.isFinite(top)) continue;
    transform.position.copy(point).addScaledVector(up,top+.008);
    transform.scale.setScalar(Math.max(.80, radius / .38));
    transform.updateMatrix();
    mesh.setMatrixAt(placed++,transform.matrix);
  }
  mesh.count = placed;
  mesh.receiveShadow = true;
  region.group.add(mesh);
}
