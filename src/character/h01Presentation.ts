import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { CarryContacts } from '../types';
import { ArmGrip } from './armGrip';
import { fitH01Undersuit } from './h01SuitFit';

type Drivers = Record<'spine' | 'chest' | 'head' | 'leftShoulder' | 'rightShoulder' |
  'leftElbow' | 'rightElbow' | 'leftHip' | 'rightHip' | 'leftKnee' | 'rightKnee' |
  'leftBoot' | 'rightBoot', THREE.Object3D>;

interface JointMapping {
  bone: THREE.Bone;
  driver: THREE.Object3D;
  bind: THREE.Quaternion;
  restWorld: THREE.Quaternion;
  child?: THREE.Bone;
}

/** Presentation adapter. The movement and action controller continues to drive the existing joint groups. */
export class H01Presentation {
  readonly model: THREE.Group;
  readonly joints: number;
  readonly triangles: number;
  private readonly mappings: JointMapping[] = [];
  private readonly down = new THREE.Vector3(0, -1, 0);
  private readonly world = new THREE.Quaternion();
  private readonly invParent = new THREE.Quaternion();
  private readonly driverPose = new THREE.Quaternion();
  private readonly delta = new THREE.Quaternion();
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly eyeSockets: THREE.Object3D[];
  private readonly soleSockets: THREE.Object3D[] = [];
  private readonly handBones: THREE.Bone[];
  private readonly fingerJoints: Array<{bone: THREE.Bone; bind: THREE.Quaternion;
    axis: THREE.Vector3; range: number; hand: number}> = [];
  private readonly fistTwist = new THREE.Quaternion();
  private readonly gripArms: Array<{upper: THREE.Bone; lower: THREE.Bone; palm: THREE.Object3D}>;
  private readonly armGrip = new ArmGrip();
  private readonly torsoSeam: THREE.Bone;
  private readonly faceSeam: THREE.Bone;
  private readonly faceHead: THREE.Bone;
  private readonly suitFit: ReturnType<typeof fitH01Undersuit>;
  private driverSet: Drivers | null = null;

  private constructor(scene: THREE.Group) {
    this.model = scene;
    const root = scene.getObjectByName('H01');
    if (root) root.position.x = 0; // Remove the horizontal offset from the comparison scene.
    scene.updateMatrixWorld(true);
    const skinsByRoot = new Map<THREE.Bone, THREE.SkinnedMesh>();
    let triangles = 0;
    scene.traverse(node => {
      // Multi-material plates are groups in glTF. Hide the whole plate until fitted in motion.
      if (/^Armor_Shoulder_[LR]$/.test(node.name)) node.visible = false;
      if (!(node instanceof THREE.Mesh)) return;
      node.castShadow = true;
      node.receiveShadow = true;
      triangles += (node.geometry.index?.count ?? node.geometry.attributes.position.count) / 3;
      if (node instanceof THREE.SkinnedMesh) {
        node.frustumCulled = false;
        const skeletonRoot = node.skeleton.bones[0];
        if (!skinsByRoot.has(skeletonRoot)) skinsByRoot.set(skeletonRoot, node);
      }
    });
    const skins = [...skinsByRoot.values()];
    if (skins.length !== 2) throw new Error(`Se esperaban dos esqueletos de H01, llegaron ${skins.length}`);
    skins.sort((a,b) => a.skeleton.bones.length - b.skeleton.bones.length);
    const [body, face] = skins;
    const bodyBone = (name: string) => this.requireBone(body, name);
    this.torsoSeam = bodyBone('spine_05');
    this.faceSeam = this.requireBone(face, 'spine_05');
    this.faceHead = this.requireBone(face, 'head');
    this.suitFit = fitH01Undersuit(scene);
    this.handBones = [bodyBone('hand_r'), bodyBone('hand_l')];
    for (const [index, side] of ['r', 'l'].entries()) {
      const point = (name: string) => bodyBone(name + '_' + side).getWorldPosition(new THREE.Vector3());
      const wrist = point('hand');
      const along = point('middle_01').sub(wrist).normalize();
      const normal = point('index_01').sub(point('pinky_01')).cross(along).normalize();
      // In the asset's A pose both palms face inward.
      if (normal.x * wrist.x > 0) normal.negate();
      for (const digit of ['index', 'middle', 'ring', 'pinky']) {
        const phalanges = [1,2,3].map(n => bodyBone(`${digit}_0${n}_${side}`));
        const bend = phalanges[1].getWorldPosition(new THREE.Vector3())
          .sub(phalanges[0].getWorldPosition(new THREE.Vector3())).cross(normal).normalize();
        phalanges.forEach((bone, n) => this.fingerJoints.push({ bone, bind:bone.quaternion.clone(),
          axis:bend.clone().applyQuaternion(bone.getWorldQuaternion(new THREE.Quaternion()).invert()),
          range:[.91, 1.18, .73][n], hand:index }));
      }
    }
    this.gripArms = ['r', 'l'].map((side, index) => {
      const hand = this.handBones[index];
      const fingers = bodyBone(`middle_01_${side}`);
      const palm = new THREE.Object3D();
      palm.position.copy(hand.worldToLocal(hand.getWorldPosition(new THREE.Vector3())
        .lerp(fingers.getWorldPosition(new THREE.Vector3()), 0.83)));
      hand.add(palm);
      return { upper: bodyBone(`upperarm_${side}`), lower: bodyBone(`lowerarm_${side}`), palm };
    });
    this.eyeSockets = ['FACIAL_R_Eye', 'FACIAL_L_Eye'].map(name => {
      const bone = this.requireBone(face, name);
      const marker = new THREE.Object3D();
      const front = bone.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0, 0.026));
      marker.position.copy(bone.worldToLocal(front));
      bone.add(marker);
      return marker;
    });
    for (const side of ['l', 'r']) {
      const toe = bodyBone(`ball_${side}`);
      const worldToe = toe.getWorldPosition(new THREE.Vector3());
      worldToe.y = 0.012;
      const sole = new THREE.Object3D();
      sole.position.copy(toe.worldToLocal(worldToe));
      toe.add(sole);
      this.soleSockets.push(sole);
    }
    this.triangles = triangles;
    this.joints = skins.reduce((total, skin) => total + skin.skeleton.bones.length, 0);
    this.bodySkin = body;
    this.faceSkin = face;
  }

  private readonly bodySkin: THREE.SkinnedMesh;
  private readonly faceSkin: THREE.SkinnedMesh;

  static async load(): Promise<H01Presentation> {
    const gltf = await new GLTFLoader().loadAsync('./assets/hero-v49/H01-muscular.glb');
    return new H01Presentation(gltf.scene);
  }

  private requireBone(skin: THREE.SkinnedMesh, name: string): THREE.Bone {
    const bone = skin.skeleton.bones.find(candidate => candidate.name === name || candidate.name.replace(/_\d+$/, '') === name);
    if (!bone) throw new Error(`Falta el hueso ${name} en ${skin.name}`);
    return bone;
  }

  bindDrivers(drivers: Drivers): void {
    if (this.driverSet === drivers) return;
    this.driverSet = drivers;
    this.mappings.length = 0;
    // Model-space bind orientations were baked before attachment to the hero pivot.
    const inverseModel = this.model.getWorldQuaternion(new THREE.Quaternion()).invert();
    const mapping = (skin:THREE.SkinnedMesh, boneName:string, driver:THREE.Object3D, childName?:string) => {
      const bone = this.requireBone(skin, boneName);
      const bind = bone.userData.impactBind as THREE.Quaternion | undefined ?? bone.quaternion.clone();
      const restWorld = bone.userData.impactRest as THREE.Quaternion | undefined ?? bone.getWorldQuaternion(new THREE.Quaternion()).premultiply(inverseModel);
      bone.userData.impactBind = bind;
      bone.userData.impactRest = restWorld;
      this.mappings.push({bone, driver, bind, restWorld, child:childName ? this.requireBone(skin, childName) : undefined});
    };
    for (const skin of [this.bodySkin, this.faceSkin]) {
      mapping(skin,'spine_01',drivers.spine);
      mapping(skin,'spine_03',drivers.chest);
      mapping(skin,'head',drivers.head);
    }
    for (const [side, shoulder, elbow, hip, knee, foot] of [
      ['l',drivers.rightShoulder,drivers.rightElbow,drivers.rightHip,drivers.rightKnee,drivers.rightBoot],
      ['r',drivers.leftShoulder,drivers.leftElbow,drivers.leftHip,drivers.leftKnee,drivers.leftBoot],
    ] as const) {
      mapping(this.bodySkin,`upperarm_${side}`,shoulder,`lowerarm_${side}`);
      mapping(this.bodySkin,`lowerarm_${side}`,elbow,`hand_${side}`);
      mapping(this.bodySkin,`thigh_${side}`,hip,`calf_${side}`);
      mapping(this.bodySkin,`calf_${side}`,knee,`foot_${side}`);
      mapping(this.bodySkin,`foot_${side}`,foot);
    }
  }

  pose(heroRoot: THREE.Object3D, groundContact: number):void {
    this.model.position.y = -0.99;
    for (const map of this.mappings) map.bone.quaternion.copy(map.bind);
    heroRoot.updateMatrixWorld(true);
    for (const map of this.mappings) {
      if (map.bone === this.faceHead) this.alignNeckSeam();
      map.driver.getWorldQuaternion(this.driverPose);
      map.bone.parent!.getWorldQuaternion(this.invParent).invert();
      if (map.child) {
        map.bone.getWorldPosition(this.a);
        map.child.getWorldPosition(this.b).sub(this.a).normalize();
        this.a.copy(this.down).applyQuaternion(this.driverPose);
        this.delta.setFromUnitVectors(this.b, this.a);
        map.bone.getWorldQuaternion(this.world).premultiply(this.delta);
      } else {
        this.world.copy(this.driverPose).multiply(map.restWorld);
      }
      map.bone.quaternion.copy(this.world).premultiply(this.invParent).normalize();
      map.bone.updateMatrixWorld(true);
    }
    if (groundContact > 0) {
      const lowest = Math.min(...this.soleSockets.map(sole => heroRoot.worldToLocal(sole.getWorldPosition(new THREE.Vector3())).y));
      // Plant the lowest foot near the capsule floor. Limit correction during exaggerated action poses.
      const correction = THREE.MathUtils.clamp(0.014 - lowest, -0.27, 0.29);
      this.model.position.y += correction * groundContact;
      this.model.updateMatrixWorld(true);
    }
  }

  private alignNeckSeam(): void {
    // The face export has different lower spine proportions. Anchor its collar chain
    // at the same world transform that drives the rigid chest and shoulder yoke.
    const parent = this.faceSeam.parent!;
    this.faceSeam.position.copy(parent.worldToLocal(this.torsoSeam.getWorldPosition(this.a)));
    parent.getWorldQuaternion(this.invParent).invert();
    this.faceSeam.quaternion.copy(this.torsoSeam.getWorldQuaternion(this.world)).premultiply(this.invParent).normalize();
    this.faceSeam.updateMatrixWorld(true);
  }

  poseGripping(contacts: CarryContacts, body: THREE.Quaternion): void {
    this.gripArms.forEach(({upper, lower, palm}, index) =>
      this.armGrip.solve(upper, lower, palm, contacts[index], body, index === 0 ? -1 : 1));
  }

  setClosedHands(left: number, right: number): void {
    for (const joint of this.fingerJoints) {
      this.fistTwist.setFromAxisAngle(joint.axis, joint.range * (joint.hand === 0 ? left : right));
      joint.bone.quaternion.copy(joint.bind).multiply(this.fistTwist);
    }
  }

  getGrippingPalms(): THREE.Vector3[] {
    return this.gripArms.map(({palm}) => palm.getWorldPosition(new THREE.Vector3()));
  }

  getEye(side:number):THREE.Vector3 {
    const a = this.eyeSockets[0].getWorldPosition(new THREE.Vector3());
    const b = this.eyeSockets[1].getWorldPosition(new THREE.Vector3());
    return side < 0 ? a : side > 0 ? b : a.lerp(b, 0.5);
  }

  snapshot(heroRoot:THREE.Object3D) {
    const local = (part:THREE.Object3D) => heroRoot.worldToLocal(part.getWorldPosition(new THREE.Vector3())).toArray();
    return {
      triangles:this.triangles, joints:this.joints,
      suitFit: {
        ...this.suitFit,
        seamErrorM: this.torsoSeam.getWorldPosition(this.a).distanceTo(this.faceSeam.getWorldPosition(this.b)),
      },
      eyes:this.eyeSockets.map(local), hands:this.handBones.map(local), soles:this.soleSockets.map(local),
      shoulders:this.gripArms.map(arm => local(arm.upper)),
    };
  }
}
