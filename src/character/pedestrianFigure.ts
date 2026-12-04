import { civilianWardrobe, dressCivilian } from './civilianWardrobe';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const pedestrianMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.83 });
const skins = [0xb27c5c, 0x8c5844, 0xd59d78, 0x754c39, 0xc29073, 0x986952];
const hairColors = [0x261f1e, 0x443027, 0x302520, 0x665047];
const trousers = [0x344451, 0x45483f, 0x333237, 0x4a403c];

export function buildPedestrian(id: string, shirt: number) {
  let seed = 5381;
  for (const char of id) seed = (Math.imul(seed, 33) ^ char.charCodeAt(0)) >>> 0;
  const skin = skins[seed % skins.length];
  const hair = hairColors[(seed >>> 3) % hairColors.length];
  const pants = trousers[(seed >>> 6) % trousers.length];
  const parts: THREE.BufferGeometry[] = [];
  const joints: THREE.Bone[] = [];

  function joint(parent: THREE.Bone | null, x: number, y: number, z = 0) {
    const bone = new THREE.Bone();
    bone.position.set(x, y, z);
    parent?.add(bone);
    bone.updateWorldMatrix(true, false);
    joints.push(bone);
    return bone;
  }

  function attach(geometry: THREE.BufferGeometry, bone: THREE.Bone, color: number) {
    geometry.applyMatrix4(bone.matrixWorld);
    const count = geometry.getAttribute('position').count;
    const rgb = new THREE.Color(color);
    const colors = new Float32Array(count * 3);
    const bones = new Uint16Array(count * 4);
    const weights = new Float32Array(count * 4);
    const index = joints.indexOf(bone);
    for (let i = 0; i < count; i++) {
      rgb.toArray(colors, i * 3);
      bones[i * 4] = index;
      weights[i * 4] = 1;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(bones, 4));
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
    parts.push(geometry);
  }

  function oval(bone: THREE.Bone, x: number, y: number, z: number, rx: number, ry: number, rz: number, color: number) {
    attach(new THREE.SphereGeometry(1, 10, 7).scale(rx, ry, rz).translate(x, y, z), bone, color);
  }

  function profile(bone: THREE.Bone, rings: [number, number][], depth: number, color: number) {
    const geometry = new THREE.LatheGeometry(rings.map(([y, r]) => new THREE.Vector2(r, y)), 12);
    attach(geometry.scale(1, 1, depth), bone, color);
  }

  const hips = joint(null, 0, .88);
  const torso = joint(hips, 0, .10);
  profile(hips, [[-.13,.10],[-.07,.173],[.075,.166],[.10,.13]], .75, pants);
  profile(torso, [[-.056,.174],[-.02,.177],[.11,.163],[.24,.206],[.355,.224],[.395,.13],[.404,.074]], .65, shirt);
  const head = joint(torso, 0, .398);
  oval(head, 0,.035,0, .056,.075,.059, skin);
  oval(head, 0,.169,0, .093,.132,.096, skin);
  oval(head, 0,.155,.089, .021,.033,.026, skin);
  oval(head, 0,.217,-.012, .096,.094,.093, hair);
  for (const side of [-1,1]) {
    oval(head, .087*side,.166,0, .016,.03,.018, skin);
    oval(head, .036*side,.189,.084, .014,.005,.005, hair);
  }
  if (seed % 4 === 0) oval(head, 0,.184,-.083, .061,.065,.045, hair);

  function limb(side: number) {
    const shoulder = joint(torso, side*.20, .34);
    profile(shoulder,[[-.224,.047],[-.176,.060],[-.07,.068],[.004,.068],[.041,.02]], .86, shirt);
    const elbow = joint(shoulder, 0,-.204);
    profile(elbow,[[-.224,.031],[-.10,.049],[0,.048]], .86, skin);
    oval(elbow,0,-.258,.008,.038,.069,.027, skin);

    const hip = joint(hips,side*.093,-.018);
    profile(hip,[[-.4,.066],[-.32,.072],[-.10,.091],[0,.087]], .98, pants);
    const knee = joint(hip,0,-.38);
    profile(knee,[[-.369,.051],[-.19,.060],[-.103,.075],[.013,.067]], .94, pants);
    oval(knee,0,-.411,.058, .062,.053,.124, 0x26282a);
    return { shoulder, elbow, hip, knee };
  }
  const left = limb(-1), right = limb(1);
  const merged = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  const model = new THREE.SkinnedMesh(merged, pedestrianMaterial);
  model.name = 'peaton-articulado';
  model.castShadow = true;
  model.receiveShadow = true;
  model.add(hips);
  model.bind(new THREE.Skeleton(joints));
  model.boundingSphere = new THREE.Sphere(new THREE.Vector3(0,.88,0),1.03);
  model.scale.setScalar(.97 + (seed % 8) * .008);
  const root = new THREE.Group();
  root.add(model);
  return {
    root, model, hips, torso, head, left, right, restHeight: hips.position.y,
    wardrobe: civilianWardrobe(seed), requested: false, disposed: false,
    dressed: null as Awaited<ReturnType<typeof dressCivilian>> | null,
    gaitOffset: ((seed >>> 10) % 11 - 5) * .012,
  };
}

export type PedestrianFigure = ReturnType<typeof buildPedestrian>;

export function disposePedestrian(fig: PedestrianFigure) {
  fig.disposed = true;
  fig.dressed?.model.skeleton.dispose();
  fig.model.skeleton.dispose();
  fig.model.geometry.dispose();
}

type PosedRig = Pick<PedestrianFigure, 'hips' | 'torso' | 'head' | 'restHeight'> & {
  left: PedestrianFigure['left'] & { foot?: THREE.Bone };
  right: PedestrianFigure['right'] & { foot?: THREE.Bone };
};

export function posePedestrian(fig: PedestrianFigure, phase: number, speed: number, looking: boolean, help: boolean, near = true, brace = 0) {
  if (!fig.requested && typeof document !== 'undefined' && typeof document.createElementNS === 'function') {
    fig.requested = true;
    void dressCivilian(fig.wardrobe).then(dressed => {
      if (fig.disposed) { dressed.model.skeleton.dispose(); return; }
      fig.dressed = dressed;
      dressed.root.scale.copy(fig.model.scale);
      dressed.root.visible = false;
      fig.root.add(dressed.root);
    }).catch(() => { /* The procedural resident can follow the same itinerary while offline. */ });
  }
  fig.model.visible = !fig.dressed;
  if (fig.dressed) {
    fig.dressed.root.visible = true;
    fig.dressed.model.geometry = near ? fig.dressed.closeGeometry : fig.dressed.distantGeometry;
  }
  const rig: PosedRig = fig.dressed ?? fig;
  const stride = Math.min(1, speed / 1.8);
  const swing = Math.sin(phase) * stride;
  const pace = THREE.MathUtils.smoothstep(speed, 2, 4.6);
  const rocking = Math.cos(phase);
  rig.hips.position.y = rig.restHeight - (.012 + .015 * pace) * (1 - Math.cos(2 * phase)) * stride;
  rig.hips.rotation.y = swing * .073;
  rig.hips.rotation.z = rocking * .046 * stride + fig.gaitOffset * .17;
  rig.torso.rotation.x = pace * .13 + .020 + brace * .30;
  rig.torso.rotation.y = -.12 * swing;
  rig.torso.rotation.z = -rig.hips.rotation.z * .64;
  rig.head.rotation.y = looking ? .12 * Math.sin(phase * .35) : -.050 * swing + fig.gaitOffset;
  rig.head.rotation.x = -.042 * stride * rocking - .055 * pace;
  for (const [limb, sign] of [[rig.left, 1], [rig.right, -1]] as const) {
    const step = swing * sign;
    const forwardSwing = Math.max(0, Math.cos(phase) * sign) * stride;
    const knee = .045 + forwardSwing * (.73 + .54 * pace) + brace * (.54 + .12 * sign);
    limb.hip.rotation.x = -(.54 + .18 * pace) * step - knee * .42;
    limb.knee.rotation.x = knee;
    if (limb.foot) limb.foot.rotation.x = -.68 * (limb.hip.rotation.x + knee) + Math.max(0, -step) * .18;
    limb.shoulder.rotation.x = .44 * step - .07 + fig.gaitOffset;
    limb.elbow.rotation.x = -.18 - .54 * pace - Math.max(0, -step) * .23 - brace * .84;
    limb.shoulder.rotation.z = help ? -sign * (2.32 + .15 * Math.sin(phase)) : -sign * (.046 + .028 * forwardSwing + brace * .80);
  }
}
