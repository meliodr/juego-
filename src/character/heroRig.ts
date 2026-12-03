import * as THREE from 'three';
import { getProceduralTextures } from '../graphics/textures';
import { CarryContacts, HeroId, HeroMotionState } from '../types';
import { ArmGrip } from './armGrip';
import type { H01Presentation } from './h01Presentation';

declare const __H01_MODEL_AVAILABLE__: boolean;

export interface HeroAnimInput {
  state: HeroMotionState;
  speedActual: number;
  maxFlightSpeed: number;
  horizontalSpeed: number;
  verticalSpeed: number;
  turnRate: number;
  takeoffT: number;
  landingT: number;
  landingIntensity: 'soft' | 'fast' | 'impact';
  combatT: number; // 0..1 progress of active strike/dodge/rush
  comboStep: number;
  groundSlope: number; // forward terrain slope radians
  isImpactDiving: boolean;
  isHoldingProp: boolean;
  isShielding: boolean;
  opticActive?: boolean;
  throwCharge: number;
  throwReleaseT: number;
  hitReactT: number; // 0..1 decaying hit flinch
  hitReactLocalX: number; // -1..1 side impulse
  hitReactLocalZ: number; // -1..1 front/back impulse
  accelForward: number; // -1..1 lean on accel vs brake
  elapsed: number;
}

interface JointRig {
  pelvis: THREE.Group;
  spine: THREE.Group;
  chest: THREE.Group;
  neck: THREE.Group;
  head: THREE.Group;
  leftShoulder: THREE.Group;
  leftElbow: THREE.Group;
  leftPalm: THREE.Object3D;
  rightShoulder: THREE.Group;
  rightElbow: THREE.Group;
  rightPalm: THREE.Object3D;
  leftHip: THREE.Group;
  leftKnee: THREE.Group;
  rightHip: THREE.Group;
  rightKnee: THREE.Group;
}

export class HeroCharacter {
  public readonly root = new THREE.Group();
  public readonly bodyPivot = new THREE.Group();
  public readonly spectralHandGroup = new THREE.Group();
  public heroId: HeroId;

  private joints!: JointRig;
  private heroMeshGroup: THREE.Group | null = null;
  private h01Presentation: H01Presentation | null = null;
  private h01Loading: Promise<boolean> | null = null;
  private h01Error: string | null = null;
  private useRiggedH01 = false;
  private plantedPose = true;
  private readonly armGrip = new ArmGrip();
  private walkPhase = 0;
  private smoothPitch = 0;
  private smoothBank = 0;
  private smoothBodyY = 0.99;

  constructor(initialHero: HeroId = 'H01') {
    this.heroId = initialHero;
    this.root.add(this.bodyPivot);
    this.buildSpectralHand();
    this.root.add(this.spectralHandGroup);
    this.spectralHandGroup.visible = false;
    this.setHero(initialHero);
  }

  public setHero(id: HeroId): void {
    if (this.heroMeshGroup && this.heroId === id) return;
    this.heroId = id;
    if (this.heroMeshGroup) {
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      this.heroMeshGroup.traverse(o => { if (o instanceof THREE.Mesh) { geometries.add(o.geometry); for (const m of Array.isArray(o.material) ? o.material : [o.material]) materials.add(m); } });
      geometries.forEach(g => g.dispose());
      materials.forEach(m => m.dispose());
      this.bodyPivot.remove(this.heroMeshGroup);
    }
    const { group, joints } = this.createHumanoid(id);
    this.heroMeshGroup = group;
    this.joints = joints;
    this.bodyPivot.add(group);
    this.syncPresentation();
  }

  public enableRiggedH01(enabled = true): Promise<boolean> {
    this.useRiggedH01 = enabled;
    this.syncPresentation();
    if (!enabled || this.h01Presentation) return Promise.resolve(Boolean(this.h01Presentation));
    if (!__H01_MODEL_AVAILABLE__) {
      this.h01Error = 'El GLB opcional de H01 no está incluido en esta compilación.';
      return Promise.resolve(false);
    }
    if (this.h01Loading) return this.h01Loading;
    this.h01Loading = import('./h01Presentation').then(({H01Presentation})=>H01Presentation.load()).then(presentation=>{
      // Capture bind orientation while the asset is still in its local coordinate frame.
      presentation.bindDrivers(this.joints);
      this.h01Presentation = presentation;
      this.bodyPivot.add(presentation.model);
      this.syncPresentation();
      return true;
    }).catch(error=>{
      this.h01Error = error instanceof Error ? error.message : String(error);
      return false;
    }).finally(()=>{this.h01Loading=null;});
    return this.h01Loading;
  }

  private syncPresentation():void {
    const visible = Boolean(this.useRiggedH01 && this.heroId === 'H01' && this.h01Presentation);
    if (this.heroMeshGroup) this.heroMeshGroup.visible = !visible;
    if (this.h01Presentation) {
      this.h01Presentation.model.visible = visible;
      if (visible) this.h01Presentation.bindDrivers(this.joints);
    }
  }

  public getPresentationStatus() {
    return {visible:Boolean(this.h01Presentation?.model.visible), loading:Boolean(this.h01Loading), error:this.h01Error,
      rig:this.h01Presentation?.snapshot(this.root) ?? null};
  }

  public poseGripping(contacts: CarryContacts): void {
    if (this.h01Presentation?.model.visible) {
      this.h01Presentation.poseGripping(contacts, this.root.quaternion);
      return;
    }
    const j = this.joints;
    this.armGrip.solve(j.leftShoulder, j.leftElbow, j.leftPalm, contacts[0], this.root.quaternion, -1);
    this.armGrip.solve(j.rightShoulder, j.rightElbow, j.rightPalm, contacts[1], this.root.quaternion, 1);
  }

  public getGrippingPalms(): THREE.Vector3[] {
    if (this.h01Presentation?.model.visible) return this.h01Presentation.getGrippingPalms();
    return [this.joints.leftPalm, this.joints.rightPalm].map(palm => palm.getWorldPosition(new THREE.Vector3()));
  }

  public getEyeWorldPosition(side: number): THREE.Vector3 {
    if (this.h01Presentation?.model.visible) return this.h01Presentation.getEye(side);
    return this.joints.head.localToWorld(new THREE.Vector3(side * 0.036, 0.1, 0.13));
  }

  public aimHeadAt(target: THREE.Vector3): void {
    this.root.updateMatrixWorld(true);
    const head = this.joints.head;
    const pos = head.getWorldPosition(new THREE.Vector3());
    const up = new THREE.Vector3(0,1,0).applyQuaternion(this.root.quaternion);
    const desired = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(target,pos,up));
    const parent = head.parent!.getWorldQuaternion(new THREE.Quaternion()).invert();
    desired.premultiply(parent);
    const angle = head.quaternion.angleTo(desired);
    head.quaternion.slerp(desired,angle > 1.2 ? 1.2 / angle : 1);
    this.root.updateMatrixWorld(true);
    if (this.h01Presentation?.model.visible) this.h01Presentation.pose(this.root, this.plantedPose);
  }

  private buildSpectralHand(): void {
    // H02 translucent emerald spectral energy hand (leaves anatomy fully clear)
    const handMat = new THREE.MeshStandardMaterial({
      color: 0x20e39b,
      emissive: 0x0ea86f,
      emissiveIntensity: 1.1,
      transparent: true,
      opacity: 0.42,
      roughness: 0.15,
      metalness: 0.1,
      depthWrite: false,
    });
    const palm = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.24, 1.05), handMat);
    this.spectralHandGroup.add(palm);
    for (let i = -2; i <= 2; i++) {
      const finger = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.72, 4, 8), handMat);
      finger.position.set(i * 0.23, 0.34, 0.45);
      finger.rotation.x = 0.48;
      this.spectralHandGroup.add(finger);
    }
    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.12, 0.52, 4, 8), handMat);
    thumb.position.set(-0.68, 0.24, 0.1);
    thumb.rotation.z = -0.65;
    this.spectralHandGroup.add(thumb);
  }

  private createHumanoid(id: HeroId): { group: THREE.Group; joints: JointRig } {
    const tex = getProceduralTextures();
    const isH01 = id === 'H01';

    // Materials tailored strictly to H01 and H02 palette
    const matSkin = new THREE.MeshStandardMaterial({
      color: isH01 ? 0x9c6b49 : 0x966444,
      roughness: 0.62,
      metalness: 0.02,
    });
    const matHair = new THREE.MeshStandardMaterial({
      color: 0x161414,
      roughness: 0.92,
    });
    const matSuit = new THREE.MeshStandardMaterial({
      map: tex.suitFabric,
      bumpMap: tex.suitBump,
      bumpScale: 0.035,
      color: isH01 ? 0x546070 : 0x46535f,
      roughness: 0.82, // matte technical fabric
      metalness: 0.08,
    });
    const matSuitSeam = new THREE.MeshStandardMaterial({
      color: 0x1a1e24,
      roughness: 0.75,
      metalness: 0.16,
    });
    const matArmor = new THREE.MeshStandardMaterial({
      map: tex.armorBrushed,
      color: isH01 ? 0xb5b9bf : 0xcbd2da, // light stone-grey vs brushed silver
      roughness: isH01 ? 0.38 : 0.26,
      metalness: isH01 ? 0.42 : 0.68,
    });
    const matRedPanel = new THREE.MeshStandardMaterial({
      color: 0x6f2327, // muted dark red for H01 arms/flanks
      roughness: 0.62,
      metalness: 0.16,
    });
    const matGoldTrim = new THREE.MeshStandardMaterial({
      color: 0xc5a24c, // fine discreet gold trim for H02
      roughness: 0.3,
      metalness: 0.78,
    });
    const matEmeraldCrystal = new THREE.MeshStandardMaterial({
      color: 0x18d68a,
      emissive: 0x0ea66b,
      emissiveIntensity: 1.35,
      roughness: 0.12,
      metalness: 0.18,
    });
    const matBootGlove = new THREE.MeshStandardMaterial({
      color: 0x1e2228,
      roughness: 0.56,
      metalness: 0.24,
    });

    const group = new THREE.Group();

    // PELVIS (origin at ~0.96m off feet)
    const pelvis = new THREE.Group();
    const pelvisMesh = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.2, 0.22), matSuit);
    pelvisMesh.castShadow = true;
    pelvis.add(pelvisMesh);
    // Belt / waist technical seam
    const belt = new THREE.Mesh(
      new THREE.BoxGeometry(0.37, 0.06, 0.24),
      isH01 ? matSuitSeam : matGoldTrim
    );
    belt.position.y = 0.08;
    pelvis.add(belt);
    group.add(pelvis);

    // SPINE / ABDOMEN
    const spine = new THREE.Group();
    spine.position.set(0, 0.11, 0);
    const abdomen = new THREE.Mesh(new THREE.CylinderGeometry(0.175, 0.16, 0.22, 12), matSuit);
    abdomen.scale.set(1.06, 1, 0.72);
    abdomen.position.y = 0.1;
    abdomen.castShadow = true;
    spine.add(abdomen);

    // Flank accent panels (muted dark red on H01, fine gold piping on H02)
    for (const sx of [-1, 1]) {
      const flank = new THREE.Mesh(
        new THREE.BoxGeometry(0.035, 0.24, 0.12),
        isH01 ? matRedPanel : matGoldTrim
      );
      flank.position.set(sx * 0.185, 0.13, 0);
      spine.add(flank);
    }
    pelvis.add(spine);

    // CHEST / UPPER TORSO (broad athletic shoulders!)
    const chest = new THREE.Group();
    chest.position.set(0, 0.22, 0);
    const torsoCore = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.18, 0.34, 12), matSuit);
    torsoCore.scale.set(1.08, 1, 0.68);
    torsoCore.position.y = 0.16;
    torsoCore.castShadow = true;
    chest.add(torsoCore);

    if (isH01) {
      // H01 light stone-grey sculpted upper chest armor & back trapezius plate
      const chestPlate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.2, 0.28), matArmor);
      chestPlate.position.set(0, 0.22, 0.015);
      chestPlate.castShadow = true;
      chest.add(chestPlate);

      const collarTrim = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.06, 0.24), matSuitSeam);
      collarTrim.position.set(0, 0.33, 0);
      chest.add(collarTrim);

      // Subtle center chest seam (no franchise logo!)
      const centerSeam = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.18, 0.3), matSuitSeam);
      centerSeam.position.set(0, 0.22, 0.015);
      chest.add(centerSeam);
    } else {
      // H02 graphite chest with discreet gold trim lines & geometric emerald crystal
      const goldTrimTop = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.025, 0.27), matGoldTrim);
      goldTrimTop.position.set(0, 0.31, 0.01);
      const goldTrimMid = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.02, 0.26), matGoldTrim);
      goldTrimMid.position.set(0, 0.11, 0.01);
      chest.add(goldTrimTop, goldTrimMid);

      // Geometric emerald crystal centerpiece (octahedron faceted gem set in gold bezel)
      const bezel = new THREE.Mesh(new THREE.OctahedronGeometry(0.072, 0), matGoldTrim);
      bezel.scale.set(0.95, 1.25, 0.38);
      bezel.position.set(0, 0.21, 0.152);
      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.058, 0), matEmeraldCrystal);
      crystal.scale.set(0.92, 1.2, 0.45);
      crystal.position.set(0, 0.21, 0.162);
      chest.add(bezel, crystal);
    }
    spine.add(chest);

    // NECK & HEAD (human visible face, no mask/helmet!)
    const neck = new THREE.Group();
    neck.position.set(0, 0.35, 0);
    const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.072, 0.1, 10), matSkin);
    neckMesh.position.y = 0.04;
    neck.add(neckMesh);
    chest.add(neck);

    const head = new THREE.Group();
    head.position.set(0, 0.1, 0);

    // Cranium + natural jaw (H02 slightly wider/rounder cheeks, H01 slightly chiseled athletic)
    const headGeo = new THREE.SphereGeometry(0.115, 16, 14);
    const headMesh = new THREE.Mesh(headGeo, matSkin);
    headMesh.scale.set(isH01 ? 0.92 : 1.0, 1.12, 0.98);
    headMesh.position.y = 0.09;
    headMesh.castShadow = true;
    head.add(headMesh);

    // Ears
    for (const sx of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 6), matSkin);
      ear.scale.set(0.55, 1.2, 0.8);
      ear.position.set(sx * (isH01 ? 0.106 : 0.114), 0.085, -0.005);
      head.add(ear);
    }

    // Nose
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.036, 0.026), matSkin);
    nose.position.set(0, 0.082, 0.108);
    head.add(nose);

    // Visible eyes & defined dark eyebrows
    const eyeWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf0eee9, roughness: 0.25 });
    const pupilMat = new THREE.MeshStandardMaterial({ color: 0x1a1410, roughness: 0.2 });
    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 8), eyeWhiteMat);
      eye.scale.set(1.2, 0.85, 0.6);
      eye.position.set(sx * 0.036, 0.1, 0.098);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.008, 6, 6), pupilMat);
      pupil.position.set(sx * 0.036, 0.1, 0.106);
      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.01, 0.012), matHair);
      brow.position.set(sx * 0.036, 0.122, 0.102);
      brow.rotation.z = sx * (isH01 ? -0.06 : 0.02);
      head.add(eye, pupil, brow);
    }

    // Short curly black hair crown (H01 tapered sides; H02 fuller dense short curls)
    const hairTop = new THREE.Group();
    const curlCoords = isH01
      ? [
          [0, 0.195, 0.01, 0.064],
          [-0.048, 0.188, 0.02, 0.052],
          [0.048, 0.188, 0.02, 0.052],
          [0, 0.186, -0.045, 0.062],
          [-0.052, 0.175, -0.045, 0.052],
          [0.052, 0.175, -0.045, 0.052],
          [0, 0.165, 0.058, 0.046],
          [0, 0.135, -0.082, 0.054],
        ]
      : [
          [0, 0.198, 0.01, 0.072],
          [-0.056, 0.188, 0.02, 0.06],
          [0.056, 0.188, 0.02, 0.06],
          [-0.08, 0.145, -0.01, 0.05],
          [0.08, 0.145, -0.01, 0.05],
          [0, 0.186, -0.05, 0.068],
          [-0.06, 0.17, -0.055, 0.058],
          [0.06, 0.17, -0.055, 0.058],
          [0, 0.168, 0.06, 0.052],
          [0, 0.125, -0.088, 0.062],
        ];
    for (const [hx, hy, hz, hr] of curlCoords) {
      const puff = new THREE.Mesh(new THREE.DodecahedronGeometry(hr, 1), matHair);
      puff.position.set(hx, hy, hz);
      hairTop.add(puff);
    }
    head.add(hairTop);

    // Facial hair (H01 subtle mustache + chin beard; H02 fuller jaw/chin beard + thin mustache)
    const mustache = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.011, 0.016), matHair);
    mustache.position.set(0, 0.056, 0.104);
    head.add(mustache);

    if (isH01) {
      const chinBeard = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.032, 0.034), matHair);
      chinBeard.position.set(0, 0.012, 0.082);
      head.add(chinBeard);

      // H01 Dark rectangular glasses with transparent lenses showing the eyes!
      const frameMat = new THREE.MeshStandardMaterial({ color: 0x15181c, roughness: 0.3, metalness: 0.45 });
      const lensMat = new THREE.MeshPhysicalMaterial({
        color: 0xdff0ff,
        transparent: true,
        opacity: 0.24,
        roughness: 0.06,
        metalness: 0.1,
      });
      const glasses = new THREE.Group();
      glasses.position.set(0, 0.1, 0.114);
      for (const sx of [-1, 1]) {
        const lens = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.024, 0.004), lensMat);
        lens.position.set(sx * 0.036, 0, 0);
        // Thin rectangular rim bars
        const topRim = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.005, 0.007), frameMat);
        topRim.position.set(sx * 0.036, 0.013, 0);
        const botRim = topRim.clone();
        botRim.position.y = -0.013;
        const outerRim = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.028, 0.007), frameMat);
        outerRim.position.set(sx * 0.058, 0, 0);
        const innerRim = outerRim.clone();
        innerRim.position.x = sx * 0.014;
        const temple = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.006, 0.11), frameMat);
        temple.position.set(sx * 0.06, 0.006, -0.055);
        glasses.add(lens, topRim, botRim, outerRim, innerRim, temple);
      }
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.005, 0.007), frameMat);
      bridge.position.set(0, 0.006, 0);
      glasses.add(bridge);
      head.add(glasses);
    } else {
      // H02 jaw & chin short beard
      const jawBeard = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.046, 0.088), matHair);
      jawBeard.position.set(0, 0.016, 0.052);
      head.add(jawBeard);
    }
    neck.add(head);

    // ARMS (Shoulder -> Upper Arm -> Elbow -> Forearm -> Integrated Glove/Hand)
    const buildArm = (side: -1 | 1) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.275, 0.28, 0);

      // Sculpted shoulder pauldron (stone-grey H01 / silver+gold trim H02)
      const pauldron = new THREE.Mesh(new THREE.SphereGeometry(0.095, 10, 8), matArmor);
      pauldron.scale.set(1.05, 0.92, 1.0);
      pauldron.castShadow = true;
      shoulder.add(pauldron);
      if (!isH01) {
        const pTrim = new THREE.Mesh(new THREE.TorusGeometry(0.082, 0.01, 6, 14), matGoldTrim);
        pTrim.rotation.y = Math.PI / 2;
        pTrim.position.set(side * 0.015, -0.02, 0);
        shoulder.add(pTrim);
      }

      const upperArm = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.054, 0.3, 10), matSuit);
      upperArm.position.y = -0.16;
      upperArm.castShadow = true;
      shoulder.add(upperArm);

      if (isH01) {
        // Muted dark-red outer arm panel
        const armPanel = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.24, 0.085), matRedPanel);
        armPanel.position.set(side * 0.054, -0.16, 0);
        shoulder.add(armPanel);
      }

      const elbow = new THREE.Group();
      elbow.position.set(0, -0.31, 0);
      const elbowJoint = new THREE.Mesh(new THREE.SphereGeometry(0.054, 8, 8), matSuitSeam);
      elbow.add(elbowJoint);

      const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.053, 0.044, 0.27, 10), matBootGlove);
      forearm.position.y = -0.14;
      forearm.castShadow = true;
      elbow.add(forearm);

      if (isH01) {
        const gauntPanel = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.18, 0.066), matRedPanel);
        gauntPanel.position.set(side * 0.046, -0.14, 0);
        elbow.add(gauntPanel);
      } else {
        const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.052, 0.024, 10), matGoldTrim);
        cuff.position.y = -0.04;
        elbow.add(cuff);
      }

      const hand = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.145, 0.12), matSkin);
      hand.position.set(0, -0.3, 0.01);
      hand.castShadow = true;
      hand.name = side < 0 ? 'left-hand' : 'right-hand';
      elbow.add(hand);
      const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.025, 0.055, 3, 5), matSkin);
      thumb.position.set(-side * 0.065, -0.29, 0.035);
      thumb.rotation.z = side * 0.5;
      elbow.add(thumb);
      for (let k = 0; k < 4; k++) {
        const knuckle = new THREE.Mesh(new THREE.SphereGeometry(0.019, 5, 4), matSkin);
        knuckle.position.set((k - 1.5) * 0.025, -0.36, 0.045);
        elbow.add(knuckle);
      }

      shoulder.add(elbow);
      chest.add(shoulder);
      const palm = new THREE.Object3D();
      palm.position.set(0, -0.33, 0.065);
      elbow.add(palm);
      return [shoulder, elbow, palm] as const;
    };

    const [leftShoulder, leftElbow, leftPalm] = buildArm(-1);
    const [rightShoulder, rightElbow, rightPalm] = buildArm(1);

    // LEGS (Hip -> Thigh -> Knee -> Shin -> Integrated Boot)
    const buildLeg = (side: -1 | 1): [THREE.Group, THREE.Group] => {
      const hip = new THREE.Group();
      hip.position.set(side * 0.115, -0.08, 0);

      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.068, 0.44, 10), matSuit);
      thigh.position.y = -0.22;
      thigh.castShadow = true;
      hip.add(thigh);

      const knee = new THREE.Group();
      knee.position.set(0, -0.44, 0);
      const kneePad = new THREE.Mesh(
        new THREE.BoxGeometry(0.095, 0.1, 0.095),
        isH01 ? matArmor : matSuitSeam
      );
      kneePad.position.set(0, 0, 0.025);
      knee.add(kneePad);

      const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.056, 0.42, 10), matBootGlove);
      shin.position.y = -0.21;
      shin.castShadow = true;
      knee.add(shin);

      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.09, 0.24), matBootGlove);
      boot.position.set(0, -0.43, 0.052);
      boot.castShadow = true;
      knee.add(boot);

      hip.add(knee);
      pelvis.add(hip);
      return [hip, knee];
    };

    const [leftHip, leftKnee] = buildLeg(-1);
    const [rightHip, rightKnee] = buildLeg(1);

    return {
      group,
      joints: {
        pelvis,
        spine,
        chest,
        neck,
        head,
        leftShoulder,
        leftElbow,
        leftPalm,
        rightShoulder,
        rightElbow,
        rightPalm,
        leftHip,
        leftKnee,
        rightHip,
        rightKnee,
      },
    };
  }

  /** Compute pelvis Y so the lowest boot sole touches y = 0 cleanly without sinking or floating */
  private computeFootDrop(hipX: number, kneeX: number): number {
    const hipOff = 0.08;
    const thigh = 0.44;
    const shin = 0.43;
    const bootSole = 0.045;
    return hipOff + thigh * Math.cos(hipX) + shin * Math.cos(hipX + kneeX) + bootSole;
  }

  /** Expressive procedural animation across all hero states with ground-locked stride & smooth blends */
  public updateAnimation(dt: number, input: HeroAnimInput): void {
    const j = this.joints;
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const lerpRate = 1 - Math.exp(-16 * safeDt);

    // Helper frame-rate-independent smooth angle setter
    const easeRot = (obj: THREE.Object3D, rx: number, ry: number, rz: number, rate = lerpRate) => {
      obj.rotation.x = THREE.MathUtils.lerp(obj.rotation.x, rx, rate);
      obj.rotation.y = THREE.MathUtils.lerp(obj.rotation.y, ry, rate);
      obj.rotation.z = THREE.MathUtils.lerp(obj.rotation.z, rz, rate);
    };

    // Target body pitch/bank/height
    let targetBodyPitch = 0;
    let targetBodyBank = 0;
    let targetBodyY = 0.995;
    let useFootContact = false;

    // Default neutral targets
    let spineX = 0;
    let spineZ = 0;
    let chestX = 0;
    let chestY = 0;
    let headX = 0;
    let lShX = 0, lShZ = -0.1, lElX = -0.14;
    let rShX = 0, rShZ = 0.1, rElX = -0.14;
    let lHipX = 0, lHipZ = -0.04, lKneeX = 0.06;
    let rHipX = 0, rHipZ = 0.04, rKneeX = 0.06;

    const t = input.elapsed;

    switch (input.state) {
      case 'reposo': {
        useFootContact = true;
        const breath = Math.sin(t * 2.1) * 0.022;
        spineX = breath * 0.6;
        chestX = -breath * 0.4;
        lShZ = -0.12 - breath * 0.4;
        rShZ = 0.12 + breath * 0.4;
        lElX = -0.18;
        rElX = -0.18;
        break;
      }

      case 'caminar':
      case 'correr':
      case 'sprint': {
        useFootContact = true;
        const hSpd = input.horizontalSpeed;
        const speedNormGround = THREE.MathUtils.clamp(hSpd / 20.0, 0, 1);
        // Lock stride cycle directly to actual distance covered -> zero foot skating!
        const strideLen = THREE.MathUtils.lerp(2.4, 5.8, speedNormGround);
        this.walkPhase += (hSpd * safeDt / strideLen) * Math.PI * 2;
        const s = Math.sin(this.walkPhase);
        const c = Math.cos(this.walkPhase);

        const amp = THREE.MathUtils.lerp(0.38, 1.12, Math.pow(speedNormGround, 0.85));
        const slopeAdj = THREE.MathUtils.clamp(input.groundSlope, -0.35, 0.35);
        const lean = THREE.MathUtils.clamp(input.accelForward * 0.14, -0.16, 0.18);

        spineX = THREE.MathUtils.lerp(0.05, 0.34, speedNormGround) + slopeAdj * 0.32 + lean;
        chestX = THREE.MathUtils.lerp(0.02, 0.1, speedNormGround);
        headX = -spineX * 0.72;
        targetBodyBank = THREE.MathUtils.clamp(-input.turnRate * 0.12, -0.2, 0.2);

        lHipX = s * amp - slopeAdj * 0.26;
        rHipX = -s * amp - slopeAdj * 0.26;
        lKneeX = Math.max(0.06, -c * amp * 0.92 + 0.16 + Math.abs(slopeAdj) * 0.35);
        rKneeX = Math.max(0.06, c * amp * 0.92 + 0.16 + Math.abs(slopeAdj) * 0.35);

        lShX = -s * amp * 0.82;
        rShX = s * amp * 0.82;
        const elbowBend = THREE.MathUtils.lerp(-0.28, -1.42, speedNormGround);
        lElX = elbowBend;
        rElX = elbowBend;
        lShZ = -0.15;
        rShZ = 0.15;
        break;
      }

      case 'golpe_ligero': {
        const phase = Math.min(1, input.combatT);
        const p = phase < 0.35 ? Math.pow(phase / 0.35, 0.65) : Math.pow((1 - phase) / 0.65, 1.5);
        useFootContact = true;
        chestY = (input.comboStep % 2 === 1 ? 1 : -1) * p * 0.42;
        const leftPunch = input.comboStep % 2 === 1;
        spineX = 0.22 * p;
        chestX = 0.12 * p;
        if (leftPunch) {
          lShX = -1.65 * p;
          lElX = -0.12;
          rShX = 0.35 * p;
          rElX = -1.1;
        } else {
          rShX = -1.68 * p;
          rElX = -0.12;
          lShX = 0.35 * p;
          lElX = -1.1;
        }
        lHipX = -0.24 * p;
        rHipX = 0.26 * p;
        lKneeX = 0.35;
        rKneeX = 0.22;
        break;
      }

      case 'golpe_cargado': {
        const tC = input.combatT;
        if (tC < 0.45) {
          const w = tC / 0.45;
          spineX = -0.18 * w;
          rShX = 0.78 * w;
          rShZ = 0.42 * w;
          rElX = -1.35 * w;
          lShX = -0.95 * w;
          lHipX = -0.35 * w;
          lKneeX = 0.65 * w;
        } else {
          const s = (tC - 0.45) / 0.55;
          spineX = 0.48 * Math.sin(s * Math.PI);
          rShX = -1.85;
          rElX = -0.1;
          lShX = 0.55;
          lElX = -0.9;
          lHipX = -0.45;
          lKneeX = 0.75;
          rHipX = 0.42;
        }
        break;
      }

      case 'esquiva': {
        targetBodyPitch = 0.28;
        targetBodyBank = 0.42;
        targetBodyY = 0.84;
        spineX = 0.34;
        lHipX = -0.52;
        rHipX = 0.32;
        lKneeX = 0.85;
        rKneeX = 0.55;
        lShZ = -0.55;
        rShZ = 0.55;
        break;
      }

      case 'embestida': {
        targetBodyPitch = 1.18;
        headX = -0.82;
        spineX = 0.14;
        rShX = -1.45;
        rElX = -1.35;
        lShX = 0.45;
        lElX = -0.4;
        lHipX = 0.22;
        rHipX = -0.32;
        lKneeX = 0.2;
        rKneeX = 0.65;
        break;
      }

      case 'supersalto_carga': {
        useFootContact = true;
        spineX = 0.42;
        headX = -0.32;
        lHipX = -0.88;
        rHipX = -0.88;
        lKneeX = 1.48;
        rKneeX = 1.48;
        lShX = 0.48;
        rShX = 0.48;
        lShZ = -0.22;
        rShZ = 0.22;
        lElX = -0.7;
        rElX = -0.7;
        break;
      }

      case 'escudo': {
        useFootContact = true;
        spineX = 0.14;
        lShX = -1.28;
        rShX = -1.28;
        lShZ = -0.22; // keep outward shoulder clearance so forearms don't intersect torso
        rShZ = 0.22;
        lElX = -0.75;
        rElX = -0.75;
        lHipX = -0.24;
        rHipX = 0.18;
        lKneeX = 0.38;
        rKneeX = 0.22;
        break;
      }

      case 'salto': {
        targetBodyY = 1.01;
        spineX = 0.16;
        headX = -0.18;
        lHipX = -0.58;
        lKneeX = 0.95;
        rHipX = 0.22;
        rKneeX = 0.42;
        lShX = -0.95;
        rShX = -0.55;
        lElX = -0.75;
        rElX = -0.65;
        lShZ = -0.28;
        rShZ = 0.28;
        break;
      }

      case 'caida': {
        spineX = 0.12;
        headX = 0.22;
        lHipX = -0.25;
        rHipX = -0.12;
        lKneeX = 0.45;
        rKneeX = 0.35;
        lShX = -0.45;
        rShX = -0.45;
        lShZ = -0.65;
        rShZ = 0.65;
        lElX = -0.55;
        rElX = -0.55;
        break;
      }

      case 'despegue': {
        const p = THREE.MathUtils.clamp(input.takeoffT, 0, 1);
        if (p < 0.34) {
          useFootContact = true;
          const coil = p / 0.34;
          spineX = 0.34 * coil;
          lHipX = -0.72 * coil;
          rHipX = -0.72 * coil;
          lKneeX = 1.2 * coil;
          rKneeX = 1.2 * coil;
          lShX = 0.42 * coil;
          rShX = 0.42 * coil;
          lShZ = -0.32;
          rShZ = 0.32;
        } else {
          const surge = (p - 0.34) / 0.66;
          targetBodyY = 0.99 + surge * 0.12;
          spineX = -0.12 * surge;
          headX = -0.18 * surge;
          lHipX = -0.35 * surge;
          lKneeX = 0.68 * surge;
          rHipX = 0.16 * surge;
          rKneeX = 0.22 * surge;
          lShX = -0.25;
          rShX = -0.25;
          lShZ = -0.45;
          rShZ = 0.45;
          lElX = -0.45;
          rElX = -0.45;
        }
        break;
      }

      case 'vuelo_estacionario': {
        const hoverBob = Math.sin(t * 2.4) * 0.06;
        targetBodyY = 1.0 + hoverBob;
        targetBodyPitch = 0.05;
        spineX = -0.05 + Math.sin(t * 1.9) * 0.025;
        headX = 0.06;
        lHipX = -0.26;
        lKneeX = 0.52;
        rHipX = 0.1;
        rKneeX = 0.18;
        lShX = 0.08;
        rShX = 0.08;
        lShZ = -0.28 - Math.sin(t * 2.4) * 0.04;
        rShZ = 0.28 + Math.sin(t * 2.4) * 0.04;
        lElX = -0.32;
        rElX = -0.32;
        break;
      }

      case 'vuelo_desplazamiento': {
        const speedNorm = THREE.MathUtils.clamp((input.speedActual - 4) / 72, 0, 1);
        const vertPitch = THREE.MathUtils.clamp(-input.verticalSpeed * 0.012, -0.52, 0.52);
        const accelLean = THREE.MathUtils.clamp(input.accelForward * 0.1, -0.14, 0.12);
        targetBodyPitch = THREE.MathUtils.lerp(0.22, 1.32, speedNorm) + vertPitch * 0.52 + accelLean;
        targetBodyBank = THREE.MathUtils.clamp(-input.turnRate * 0.48, -0.72, 0.72);
        targetBodyY = 1.0;

        headX = -targetBodyPitch * 0.72;
        spineX = -0.14 * speedNorm;
        chestX = -0.08 * speedNorm;

        const legTrail = 0.12 + speedNorm * 0.14;
        lHipX = legTrail;
        rHipX = legTrail + 0.08;
        lKneeX = 0.26 * (1 - speedNorm * 0.65);
        rKneeX = 0.12;

        // Smooth arm blend (zero sudden flip at 0.65 + outward shoulder arc clears torso)
        const sFwd = THREE.MathUtils.smoothstep(speedNorm, 0.5, 0.85);
        const arcOut = Math.sin(sFwd * Math.PI) * 0.42;
        lShX = THREE.MathUtils.lerp(0.26 + speedNorm * 0.25, 0.36, sFwd);
        rShX = THREE.MathUtils.lerp(0.26 + speedNorm * 0.25, -2.45, sFwd);
        lShZ = -0.28 - arcOut * 0.4;
        rShZ = 0.28 + arcOut;
        lElX = THREE.MathUtils.lerp(-0.34, -0.22, sFwd);
        rElX = THREE.MathUtils.lerp(-0.34, -0.14, sFwd);
        break;
      }

      case 'frenado': {
        targetBodyPitch = -0.24;
        targetBodyBank = THREE.MathUtils.clamp(-input.turnRate * 0.28, -0.32, 0.32);
        spineX = -0.16;
        headX = 0.26;
        lHipX = -0.45;
        rHipX = -0.22;
        lKneeX = 0.65;
        rKneeX = 0.42;
        lShX = -0.72;
        rShX = -0.72;
        lShZ = -0.68;
        rShZ = 0.68;
        lElX = -0.38;
        rElX = -0.38;
        break;
      }

      case 'aterrizaje_normal': {
        useFootContact = true;
        const p = 1 - THREE.MathUtils.clamp(input.landingT, 0, 1);
        const depth = input.landingIntensity === 'fast' ? 1.15 : 0.62;
        const wave = Math.sin(p * Math.PI) * depth;
        spineX = 0.28 * wave;
        lHipX = -0.52 * wave;
        rHipX = -0.44 * wave;
        lKneeX = 0.92 * wave;
        rKneeX = 0.82 * wave;
        lShZ = -0.34;
        rShZ = 0.34;
        break;
      }

      case 'aterrizaje_impacto': {
        if (input.isImpactDiving) {
          targetBodyPitch = 2.38;
          headX = -0.55;
          rShX = -2.85;
          lShX = 0.42;
          lElX = -0.45;
          rElX = -0.1;
          lHipX = 0.15;
          rHipX = -0.25;
          lKneeX = 0.22;
          rKneeX = 0.68;
        } else {
          useFootContact = true;
          const rec = THREE.MathUtils.clamp(1 - input.landingT, 0, 1);
          const crouch = 1 - rec * rec;
          spineX = 0.65 * crouch;
          headX = -0.45 * crouch;
          lHipX = -1.1 * crouch;
          lKneeX = 1.52 * crouch;
          rHipX = -0.52 * crouch;
          rKneeX = 1.32 * crouch;
          rShX = -1.32 * crouch;
          rElX = -0.18 * crouch;
          lShX = 0.62 * crouch;
          lShZ = -0.48 * crouch;
          lElX = -0.62 * crouch;
        }
        break;
      }

      case 'transporte': {
        useFootContact = true;
        break;
      }
    }

    // Upper-body override ONLY when holding overhead (NOT when actively bracing shield!)
    if (input.isHoldingProp && !input.isShielding) {
      targetBodyPitch = Math.min(targetBodyPitch,0.28);
      const chargeWind = input.throwCharge;
      lShX = -2.45 + chargeWind * 0.52;
      rShX = -2.45 + chargeWind * 0.52;
      lShZ = -0.24 - chargeWind * 0.14;
      rShZ = 0.24 + chargeWind * 0.14;
      lElX = -0.35 - chargeWind * 0.55;
      rElX = -0.35 - chargeWind * 0.55;
      chestX -= chargeWind * 0.26;
    } else if (input.throwReleaseT > 0.01) {
      const f = input.throwReleaseT;
      lShX = THREE.MathUtils.lerp(lShX, -1.55, f);
      rShX = THREE.MathUtils.lerp(rShX, -1.65, f);
      lElX = THREE.MathUtils.lerp(lElX, -0.12, f);
      rElX = THREE.MathUtils.lerp(rElX, -0.12, f);
      spineX += 0.24 * f;
    }

    if (input.opticActive) {
      // Braced stance and hand beside the temple, readable while firing.
      rShX = -0.85; rShZ = -0.25; rElX = -2.4;
      if (useFootContact) { spineX = 0.12; lHipX = -0.2; rHipX = 0.16; lKneeX = 0.23; rKneeX = 0.12; }
    }

    // Subtle directional hit reaction layered cleanly on upper body
    if (input.hitReactT > 0.01) {
      const hitMag = Math.sin(input.hitReactT * Math.PI) * 0.42;
      spineX += input.hitReactLocalZ * hitMag;
      spineZ += input.hitReactLocalX * hitMag;
      chestX += input.hitReactLocalZ * hitMag * 0.6;
      headX -= input.hitReactLocalZ * hitMag * 0.45;
    }

    // Exact planted-foot ground contact height solver
    if (useFootContact) {
      const lDrop = this.computeFootDrop(lHipX, lKneeX);
      const rDrop = this.computeFootDrop(rHipX, rKneeX);
      targetBodyY = THREE.MathUtils.clamp(Math.max(lDrop, rDrop), 0.55, 1.03);
    }

    // Frame-rate-independent exponential smoothing for body transforms
    this.smoothPitch = THREE.MathUtils.lerp(this.smoothPitch, targetBodyPitch, 1 - Math.exp(-9.5 * safeDt));
    this.smoothBank = THREE.MathUtils.lerp(this.smoothBank, targetBodyBank, 1 - Math.exp(-8.5 * safeDt));
    this.smoothBodyY = THREE.MathUtils.lerp(this.smoothBodyY, targetBodyY, 1 - Math.exp(-15 * safeDt));

    this.bodyPivot.position.y = this.smoothBodyY;
    this.bodyPivot.rotation.set(this.smoothPitch, 0, this.smoothBank);

    easeRot(j.spine, spineX, 0, spineZ);
    easeRot(j.chest, chestX, chestY, 0);
    easeRot(j.head, headX, 0, 0);
    easeRot(j.leftShoulder, lShX, 0, lShZ);
    easeRot(j.leftElbow, lElX, 0, 0);
    easeRot(j.rightShoulder, rShX, 0, rShZ);
    easeRot(j.rightElbow, rElX, 0, 0);
    easeRot(j.leftHip, lHipX, 0, lHipZ);
    easeRot(j.leftKnee, lKneeX, 0, 0);
    easeRot(j.rightHip, rHipX, 0, rHipZ);
    easeRot(j.rightKnee, rKneeX, 0, 0);
    this.plantedPose = useFootContact;
    if (this.h01Presentation?.model.visible) this.h01Presentation.pose(this.root, this.plantedPose);
  }
}
