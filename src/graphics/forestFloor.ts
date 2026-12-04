import * as THREE from 'three';

export interface ForestCanopies {
  center: THREE.Vector3;
  trees: {position: THREE.Vector3; crownRadius: number}[];
}

// One texel per metre. The mask follows the original canopy footprints even after a tree falls.
export const FOREST_FLOOR_SPAN = 272;

export function forestFloorMask(forest: ForestCanopies) {
  const span = FOREST_FLOOR_SPAN;
  const up = forest.center.clone().normalize();
  const east = new THREE.Vector3(0,1,0).cross(up).normalize(), north = up.clone().cross(east);
  const coverage = new Uint8Array(span * span);
  const delta = new THREE.Vector3();
  for (const {position, crownRadius} of forest.trees) {
    delta.copy(position).sub(forest.center);
    const cx = delta.dot(east) + span / 2, cy = delta.dot(north) + span / 2;
    const reach = 4.8 + crownRadius * 2.0;
    for (let y = Math.max(0, Math.floor(cy-reach)); y <= Math.min(span-1, Math.ceil(cy+reach)); y++) {
      for (let x = Math.max(0, Math.floor(cx-reach)); x <= Math.min(span-1, Math.ceil(cx+reach)); x++) {
        const dx = x + .5 - cx, dy = y + .5 - cy;
        const weight = Math.max(0, 1 - (dx*dx + dy*dy) / (reach*reach));
        const index = y * span + x;
        coverage[index] = Math.min(255, coverage[index] + Math.round(245 * weight * weight));
      }
    }
  }
  const texture = new THREE.DataTexture(coverage, span, span, THREE.RedFormat);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return {texture, east, north};
}
