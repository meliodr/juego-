import * as THREE from 'three';

export type YardFragmentStyle = 'cardboard' | 'wood' | 'metal' | 'plastic' | 'rubber' | 'machine';

type Point = readonly [number, number];

// Each piece owns its material instances so the physics budget can dispose them independently.
const cardboard = new THREE.MeshStandardMaterial({ color: 0xa3794d, roughness: 0.96 });
const tape = new THREE.MeshStandardMaterial({ color: 0xd4b785, roughness: 0.82 });
const wood = new THREE.MeshStandardMaterial({ color: 0x96714a, roughness: 0.94 });
const exposedWood = new THREE.MeshStandardMaterial({ color: 0xc19a67, roughness: 0.94 });
const steel = new THREE.MeshStandardMaterial({ color: 0x779096, metalness: 0.62, roughness: 0.54 });
const paintedSteel = new THREE.MeshStandardMaterial({ color: 0xbb8c42, metalness: 0.27, roughness: 0.68 });
const plastic = new THREE.MeshStandardMaterial({ color: 0x315775, roughness: 0.69 });
const plasticEdge = new THREE.MeshStandardMaterial({ color: 0x6f99ad, roughness: 0.82 });
const rubber = new THREE.MeshStandardMaterial({ color: 0x25292b, roughness: 0.98 });
const rubberTread = new THREE.MeshStandardMaterial({ color: 0x3c4446, roughness: 0.97 });
const chassis = new THREE.MeshStandardMaterial({ color: 0x40474a, metalness: 0.42, roughness: 0.69 });
const casing = new THREE.MeshStandardMaterial({ color: 0x996044, metalness: 0.23, roughness: 0.66 });

function shape(points: readonly Point[]): THREE.Shape {
  const path = new THREE.Shape();
  path.moveTo(...points[0]);
  for (const [x, y] of points.slice(1)) path.lineTo(x, y);
  path.closePath();
  return path;
}

function extrude(profile: THREE.Shape | THREE.Shape[], depth: number): THREE.ExtrudeGeometry {
  return new THREE.ExtrudeGeometry(profile, { depth, bevelEnabled: false, curveSegments: 5 });
}

function addMesh(group: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material.clone());
  mesh.castShadow = group.children.length === 0;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function addCardboard(group: THREE.Group, index: number): void {
  if (index === 0) {
    const face = shape([[0, 0.12], [0.74, 0], [1, 0.24], [0.82, 0.38], [0.96, 0.57], [0.7, 0.83], [0.07, 0.76]]);
    addMesh(group, extrude(face, 0.045), cardboard);
    const seal = addMesh(group, new THREE.BoxGeometry(0.54, 0.112, 0.008), tape);
    seal.position.set(0.43, 0.54, 0.047);
    seal.rotation.z = -0.11;
    group.rotation.x = -Math.PI / 2;
    return;
  }
  if (index === 1) {
    const flap = shape([[0, 0.15], [0.48, 0.07], [0.53, 0.56], [0.6, 0.63], [0.54, 0], [0, 0.08]]);
    addMesh(group, extrude(flap, 0.72), cardboard);
    return;
  }
  const scrap = shape([[0, 0.03], [0.48, 0], [0.86, 0.14], [1, 0.47], [0.55, 0.38], [0.41, 0.52], [0.09, 0.3]]);
  addMesh(group, extrude(scrap, 0.055), cardboard);
  group.rotation.x = -Math.PI / 2;
}

function addWood(group: THREE.Group, index: number): void {
  if (index === 1) {
    const block = shape([[0, 0], [0.89, 0], [1, 0.49], [0.8, 0.57], [0.73, 0.43], [0.64, 0.66], [0.06, 0.7]]);
    addMesh(group, extrude(block, 0.65), wood);
    const grain = addMesh(group, new THREE.BoxGeometry(0.46, 0.035, 0.008), exposedWood);
    grain.position.set(0.4, 0.49, 0.651);
    grain.rotation.z = -0.1;
    return;
  }
  const outline: Point[] = index === 0
    ? [[0, 0], [0.85, 0], [1, 0.12], [0.78, 0.17], [0.91, 0.25], [0.78, 0.33], [0.04, 0.35]]
    : [[0, 0.02], [0.25, 0.04], [0.86, 0.12], [1, 0.19], [0.74, 0.22], [0.54, 0.34], [0.11, 0.28]];
  const plank = extrude(shape(outline), 0.105);
  plank.rotateX(-Math.PI / 2);
  addMesh(group, plank, index === 0 ? wood : exposedWood);
}

function addMetal(group: THREE.Group, index: number): void {
  if (index === 0) {
    const bent = shape([[0, 0.2], [0.33, 0.05], [0.68, 0.34], [1, 0.3], [1, 0.35], [0.66, 0.4], [0.33, 0.12], [0, 0.25]]);
    addMesh(group, extrude(bent, 0.62), steel);
    return;
  }
  if (index === 1) {
    const flange = shape([[0, 0.12], [0.56, 0], [0.58, 0.41], [0.88, 0.58], [0.83, 0.62], [0.52, 0.47], [0.51, 0.06], [0, 0.19]]);
    addMesh(group, extrude(flange, 0.53), paintedSteel);
    return;
  }
  const plate = shape([[0, 0.2], [0.37, 0], [0.78, 0.12], [0.98, 0.37], [0.72, 0.42], [0.91, 0.66], [0.25, 0.75], [0.09, 0.58]]);
  const slot = new THREE.Path();
  slot.moveTo(0.31, 0.26);
  slot.lineTo(0.58, 0.23);
  slot.lineTo(0.61, 0.34);
  slot.lineTo(0.34, 0.38);
  slot.closePath();
  plate.holes.push(slot);
  addMesh(group, extrude(plate, 0.045), steel);
  group.rotation.x = -Math.PI / 2;
}

function addPlastic(group: THREE.Group, index: number): void {
  if (index === 1) {
    const rim = shape([[0, 0.21], [0.29, 0.09], [0.69, 0.04], [1, 0.16], [1, 0.26], [0.69, 0.18], [0.3, 0.23], [0, 0.28]]);
    addMesh(group, extrude(rim, 0.44), plasticEdge);
    return;
  }
  const outline: Point[] = index === 0
    ? [[0, 0.03], [0.85, 0], [1, 0.23], [0.8, 0.4], [0.93, 0.61], [0.69, 0.81], [0.43, 0.68], [0.14, 0.79], [0.21, 0.48]]
    : [[0, 0.14], [0.48, 0], [0.76, 0.37], [0.96, 0.27], [0.89, 0.61], [0.7, 0.66], [0.66, 0.54], [0.19, 0.59]];
  const shell = extrude(shape(outline), 0.062);
  const position = shell.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const bow = 0.44 * (position.getX(i) - 0.5) ** 2 + 0.13 * position.getY(i);
    position.setZ(i, position.getZ(i) + bow);
  }
  shell.computeVertexNormals();
  addMesh(group, shell, plastic);
  if (index === 0) {
    const reinforcingLip = shape([[0.02, 0.05], [0.42, 0.03], [0.43, 0.075], [0.06, 0.107]]);
    addMesh(group, extrude(reinforcingLip, 0.08).translate(0, 0, 0.075), plasticEdge);
  }
}

function arcBand(inner: number, outer: number, start: number, end: number, divisions: number): THREE.Shape {
  const points: Point[] = [];
  for (let i = 0; i <= divisions; i++) {
    const a = THREE.MathUtils.lerp(start, end, i / divisions);
    points.push([Math.cos(a) * outer, Math.sin(a) * outer]);
  }
  for (let i = divisions; i >= 0; i--) {
    const a = THREE.MathUtils.lerp(start, end, i / divisions);
    points.push([Math.cos(a) * inner, Math.sin(a) * inner]);
  }
  return shape(points);
}

function addRubber(group: THREE.Group, index: number): void {
  const start = [0, 0.29, -0.22][index];
  const sweep = [1.48, 1.1, 0.74][index];
  const inner = [0.69, 0.82, 0.86][index];
  const width = [0.53, 0.43, 0.37][index];
  addMesh(group, extrude(arcBand(inner, 1, start, start + sweep, 7), width), rubber);

  const treads: THREE.Shape[] = [];
  for (let i = 0; i < 4 - index; i++) {
    const angle = start + sweep * (i + 0.3) / (4 - index);
    treads.push(arcBand(0.96, 1.07, angle, angle + sweep * 0.11, 2));
  }
  addMesh(group, extrude(treads, width * 0.78).translate(0, 0, width * 0.11), rubberTread);
}

function addMachine(group: THREE.Group, index: number): void {
  if (index === 0) {
    const rail = shape([[0, 0], [1, 0], [1, 0.16], [0.2, 0.16], [0.2, 0.62], [0, 0.56]]);
    addMesh(group, extrude(rail, 0.36), chassis);
    const bolt = addMesh(group, new THREE.CylinderGeometry(0.085, 0.085, 0.052, 6), steel);
    bolt.position.set(0.76, 0.174, 0.18);
    return;
  }
  if (index === 1) {
    const cover = shape([[0, 0], [0.88, 0.06], [1, 0.5], [0.79, 0.66], [0.66, 0.51], [0.59, 0.68], [0.16, 0.61]]);
    const hubBore = new THREE.Path();
    hubBore.absarc(0.36, 0.3, 0.115, 0, Math.PI * 2, true);
    cover.holes.push(hubBore);
    addMesh(group, extrude(cover, 0.15), casing);
    return;
  }
  const collar = new THREE.CylinderGeometry(0.29, 0.28, 0.32, 7);
  collar.rotateX(Math.PI / 2);
  addMesh(group, collar, chassis);
  const shaft = new THREE.CylinderGeometry(0.136, 0.105, 0.49, 6);
  shaft.rotateX(Math.PI / 2);
  shaft.translate(0, -0.03, 0.12);
  addMesh(group, shaft, steel);
}

const makePiece: Record<YardFragmentStyle, (group: THREE.Group, index: number) => void> = {
  cardboard: addCardboard,
  wood: addWood,
  metal: addMetal,
  plastic: addPlastic,
  rubber: addRubber,
  machine: addMachine,
};

export function makeYardFragment(
  style: YardFragmentStyle,
  index: number,
  size: readonly [number, number, number],
): THREE.Group {
  const source = new THREE.Group();
  const variant = ((Math.trunc(index) % 3) + 3) % 3;
  makePiece[style](source, variant);
  const bounds = new THREE.Box3().setFromObject(source, true);
  const center = bounds.getCenter(new THREE.Vector3());
  const extent = bounds.getSize(new THREE.Vector3());
  const scale = Math.min(size[0] / extent.x, size[1] / extent.y, size[2] / extent.z);
  source.scale.setScalar(scale);
  source.position.copy(center).multiplyScalar(-scale);

  const fragment = new THREE.Group();
  fragment.name = `yard-fragment-${style}-${variant}`;
  fragment.add(source);
  return fragment;
}
