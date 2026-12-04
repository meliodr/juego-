import * as THREE from 'three';
import { CollisionWorld } from './collision';
import { getRegionDef, placeOnSphere, PLANET_RADIUS, SEA_LEVEL } from './planet';
import { RegionManager } from './regionManager';

// Half-beams measured along a 58 m coastal freighter, from the bow to the stern.
const stations = [[-29, 0.65], [-25, 4.5], [-18, 8.5], [-12, 8.8], [20, 8.8], [29, 7.5]] as const;
const deck = 3.15;
type Part = { id?: string; x: number; y: number; z: number; w: number; h: number; d: number; color: number };

export function addHarborFreighter(regions: RegionManager, id: string, x: number, z: number, paint: number): void {
  const root = new THREE.Group();
  root.name = 'ship_' + id;
  placeOnSphere(getRegionDef('puerto_delta').frame, x, 0, z, root.position, root.quaternion);
  root.position.setLength(PLANET_RADIUS + SEA_LEVEL);
  regions.getRegion('puerto_delta').group.add(root);

  const addCollider = (key: string, lx: number, ly: number, lz: number, width: number, height: number, depth: number) => {
    const center = new THREE.Vector3(lx, ly, lz).applyQuaternion(root.quaternion).add(root.position);
    regions.addStaticCollider('puerto_delta', CollisionWorld.makeOrientedBox({
      id: root.name + '_' + key, center, quat: root.quaternion, hx: width / 2, hy: height / 2, hz: depth / 2,
      tag: 'ship', surface: 'metal', isSolid: true, isClimbableRoof: true,
    }));
  };

  const outline: [number, number][] = [
    ...stations.map(([lz, beam]): [number, number] => [beam, lz]),
    ...[...stations].reverse().map(([lz, beam]): [number, number] => [-beam, lz]),
  ];
  const vertices: number[] = [];
  const colors: number[] = [];
  const face = (a: number[], b: number[], c: number[], tint: THREE.Color) => {
    vertices.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) colors.push(tint.r, tint.g, tint.b);
  };
  const rings = [[-2.6, 0.77], [-0.28, 0.94], [0.28, 0.96], [deck, 1]] as const;
  const paints = [0x854a40, 0x30383b, paint].map(hex => new THREE.Color(hex));
  const deckColor = new THREE.Color(0x636967);
  const bottomColor = new THREE.Color(0x663d37);
  for (let i = 0; i < outline.length; i++) {
    const [ax, az] = outline[i];
    const [bx, bz] = outline[(i + 1) % outline.length];
    for (let layer = 0; layer < rings.length - 1; layer++) {
      const [low, narrow] = rings[layer];
      const [high, wide] = rings[layer + 1];
      const a = [ax * narrow, low, az], b = [bx * narrow, low, bz];
      const c = [bx * wide, high, bz], d = [ax * wide, high, az];
      face(a, d, c, paints[layer]);
      face(a, c, b, paints[layer]);
    }
    face([0, deck, 0], [bx, deck, bz], [ax, deck, az], deckColor);
    const [keelY, keelWidth] = rings[0];
    face([0, keelY, 0], [ax * keelWidth, keelY, az], [bx * keelWidth, keelY, bz], bottomColor);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const hull = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.77, metalness: 0.16 }));
  hull.castShadow = hull.receiveShadow = true;
  root.add(hull);

  // A single box covers the parallel sides. Smaller strips follow the tapered sections of the deck.
  for (let index = 1; index < stations.length; index++) {
    const [start, a] = stations[index - 1], [end, b] = stations[index];
    const count = Math.max(1, Math.ceil(Math.abs(b - a) / 0.55));
    const depth = (end - start) / count;
    for (let slice = 0; slice < count; slice++) {
      const mid = (slice + 0.5) / count;
      const key = a === b ? 'hull' : `hull_${index}_${slice}`;
      addCollider(key, 0, (deck - 2.6) / 2, start + (end - start) * mid,
        THREE.MathUtils.lerp(a, b, mid) * 2, deck + 2.6, depth);
    }
  }

  const parts: Part[] = [];
  const box = (x: number, y: number, z: number, w: number, h: number, d: number, color: number, id?: string) =>
    parts.push({ x, y, z, w, h, d, color, id });
  box(0, deck, 18.5, 10.6, 3.1, 9.6, 0xd8d1bb, 'bridge');
  box(0, deck + 3.1, 18, 12.3, 2.5, 7.6, 0xe2d9c4, 'wheelhouse');
  box(0, deck + 5.6, 18, 12.6, 0.28, 7.9, 0x555e5a, 'roof');
  for (let pane = -4; pane <= 4; pane++) {
    box(pane * 1.25, deck + 3.85, 14.18, 1.05, 1.05, 0.08, 0x344e55);
    box(pane * 1.25, deck + 3.85, 21.82, 1.05, 1.05, 0.08, 0x344e55);
  }
  for (const side of [-1, 1]) {
    for (let pane = -2; pane <= 2; pane++) box(side * 6.15, deck + 3.85, 18 + pane * 1.35, 0.08, 1.05, 1.1, 0x344e55);
  }
  box(3.4, deck + 3.1, 23.8, 2, 3.6, 2.2, 0xb58455, 'funnel');
  box(3.4, deck + 6.7, 23.8, 2.02, 0.6, 2.22, 0x383a3a, 'funnel_cap');
  const cargoColors = [0x8e5748, 0x647c7f, 0x67735b, 0xb39266];
  for (let row = 0; row < 3; row++) {
    for (let lane = 0; lane < 3; lane++) {
      const levels = (row + lane + (id === 'sur' ? 1 : 0)) % 3 === 0 ? 2 : 1;
      for (let layer = 0; layer < levels; layer++) {
        const cx = (lane - 1) * 3.25, cz = -13 + 7.3 * row;
        const color = cargoColors[(lane + 2 * row + layer) % cargoColors.length];
        box(cx, deck + 2.55 * layer, cz, 2.85, 2.55, 6.35, color, `load_${row}_${lane}_${layer}`);
      }
    }
  }
  const fittings = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({
    roughness: 0.72, metalness: 0.18,
  }), parts.length);
  const transform = new THREE.Object3D();
  for (const [index, part] of parts.entries()) {
    const {x, y, z, w, h, d, color, id} = part;
    transform.position.set(x, y + h / 2, z);
    transform.scale.set(w, h, d);
    transform.updateMatrix();
    fittings.setMatrixAt(index, transform.matrix);
    fittings.setColorAt(index, new THREE.Color(color));
    if (id) addCollider(id, x, y + h / 2, z, w, h, d);
  }
  fittings.castShadow = fittings.receiveShadow = true;
  root.add(fittings);
}
