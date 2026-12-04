import * as THREE from 'three';
import { bindAerodynamicHeat } from '../graphics/frictionSheath';
import { GAMEPLAY_CONFIG } from '../config/gameplayConfig';
import { getProceduralTextures } from '../graphics/textures';
import { CarryContacts, HeroId, HeroMotionState } from '../types';
import { ArmGrip } from './armGrip';
import type { H01Presentation } from './h01Presentation';

declare const __H01_MODEL_AVAILABLE__: boolean;

export interface HeroAnimInput {
  state: HeroMotionState;
  isFlying: boolean;
  isGrounded: boolean;
  speedActual: number;
  horizontalSpeed: number;
  strideCycles: number;
  verticalSpeed: number;
  turnRate: number;
  flightBank: number; // radians from lateral acceleration in the tangent plane
  brakeCompression: number;
  flightBoost: number;
  localLateral: number;
  localForward: number;
  takeoffT: number;
  airCatchT: number;
  landingT: number;
  landingIntensity: 'soft' | 'fast' | 'impact';
  combatT: number; // 0..1 progress of active strike/dodge/rush
  dodgeSide: number;
  dodgeForward: number;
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
  leftBoot: THREE.Mesh<THREE.BoxGeometry>;
  rightHip: THREE.Group;
  rightKnee: THREE.Group;
  rightBoot: THREE.Mesh<THREE.BoxGeometry>;
}

interface Footfall { hip: number; knee: number; ankle: number }

// Follow the planted sole in distance space. Its return stroke has toe clearance.
function walkingFoot(phase: number, stride: number, result: Footfall): void {
  const stance = .58;
  phase -= Math.floor(phase);
  const swinging = phase > stance;
  const u = swinging ? (phase - stance) / (1 - stance) : phase / stance;
  const reach = stride * stance * .5;
  const footZ = swinging ? THREE.MathUtils.lerp(-reach, reach, u * u * (3 - 2 * u)) : reach * (1 - 2 * u);
  const clearance = swinging ? .15 * Math.sin(u * Math.PI) ** 1.3 : 0;
  const drop = .79 - .095 * Math.abs(2 * u - 1) ** 2 - clearance;
  const length = Math.min(.869, Math.hypot(footZ, drop));
  const thigh = .44, shin = .43;
  result.hip = -Math.atan2(footZ, drop) - Math.acos(THREE.MathUtils.clamp(
    (thigh * thigh + length * length - shin * shin) / (2 * thigh * length), -1, 1));
  result.knee = Math.acos(THREE.MathUtils.clamp(
    (length * length - thigh * thigh - shin * shin) / (2 * thigh * shin), -1, 1));
  const footPitch = swinging
    ? THREE.MathUtils.lerp(.53, -.19, THREE.MathUtils.smoothstep(u, 0, .8))
    : -.19 * (1 - THREE.MathUtils.smoothstep(u, 0, .18)) + .53 * THREE.MathUtils.smoothstep(u, .7, 1);
  result.ankle = footPitch - result.hip - result.knee;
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
  private groundContact = 1;
  private readonly armGrip = new ArmGrip();
  private readonly soleCorner = new THREE.Vector3();
  private smoothPitch = 0;
  private smoothBank = 0;
  private smoothBodyY = 0.99;
  private readonly leftFoot: Footfall = { hip: 0, knee: 0, ankle: 0 };
  private readonly rightFoot: Footfall = { hip: 0, knee: 0, ankle: 0 };
  private readonly handClosure = new THREE.Vector2(.14, .14);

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
    bindAerodynamicHeat(group);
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
      bindAerodynamicHeat(presentation.model);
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
    if (this.h01Presentation?.model.visible) this.h01Presentation.pose(this.root, this.groundContact);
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
    const buildLeg = (side: -1 | 1) => {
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
      return [hip, knee, boot] as const;
    };

    const [leftHip, leftKnee, leftBoot] = buildLeg(-1);
    const [rightHip, rightKnee, rightBoot] = buildLeg(1);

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
        leftBoot,
        rightHip,
        rightKnee,
        rightBoot,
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

  private getLowestBootY(): number {
    const j = this.joints;
    let lowest = Infinity;
    for (const [hip, knee, boot] of [[j.leftHip, j.leftKnee, j.leftBoot], [j.rightHip, j.rightKnee, j.rightBoot]] as const) {
      const { width, height, depth } = boot.geometry.parameters;
      for (const x of [-width / 2, width / 2]) {
        for (const z of [-depth / 2, depth / 2]) {
          this.soleCorner.set(x, -height / 2, z).add(boot.position)
            .applyQuaternion(knee.quaternion).add(knee.position)
            .applyQuaternion(hip.quaternion).add(hip.position)
            .applyQuaternion(this.bodyPivot.quaternion);
          lowest = Math.min(lowest, this.soleCorner.y);
        }
      }
    }
    return lowest + this.bodyPivot.position.y;
  }

  /** Apply the procedural pose sampled from movement and action progress. */
  public updateAnimation(dt: number, input: HeroAnimInput): void {
    const j = this.joints;
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const { clamp, lerp, smoothstep } = THREE.MathUtils;
    const contactingGround = input.state === 'aterrizaje_normal'
      || (input.state === 'aterrizaje_impacto' && !input.isImpactDiving);
    const dodging = input.state === 'esquiva';
    const locomotion = input.state === 'reposo' || input.state === 'caminar' || input.state === 'correr' || input.state === 'sprint';
    const lerpRate = 1 - Math.exp(-(contactingGround ? 29 : dodging ? 22 : 16) * safeDt);
    const striking = input.state === 'golpe_ligero' || input.state === 'golpe_cargado';
    const armRate = striking ? 1 - Math.exp(-82 * safeDt) : contactingGround ? 1 - Math.exp(-19 * safeDt) : lerpRate;
    const torsoRate = striking ? 1 - Math.exp(-52 * safeDt) : lerpRate;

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
    let contactWeight = 1;

    // Default neutral targets
    let spineX = 0;
    let spineZ = 0;
    let chestX = 0;
    let chestY = 0;
    let headX = 0;
    let headY = 0;
    let lShX = 0, lShZ = -0.1, lElX = -0.14;
    let rShX = 0, rShZ = 0.1, rElX = -0.14;
    let lHipX = 0, lHipZ = -0.04, lKneeX = 0.06;
    let rHipX = 0, rHipZ = 0.04, rKneeX = 0.06;
    let lAnkle = 0, rAnkle = 0, weightShift = 0;
    let pelvisYaw = 0;

    const t = input.elapsed;

    switch (input.state) {
      case 'reposo':
      case 'caminar':
      case 'correr':
      case 'sprint': {
        useFootContact = true;
        const speed = input.horizontalSpeed;
        const moving = smoothstep(speed, 0.12, 1.75);
        const running = smoothstep(speed, 2.1, 9);
        const turn = clamp(input.turnRate / 7, -1, 1);
        const pivot = (1 - moving) * smoothstep(Math.abs(input.turnRate), 0.64, 5.2);
        const forward = input.localForward * moving;
        const lateral = input.localLateral * moving;
        const backward = Math.max(0, -forward);
        const sideStep = Math.abs(lateral);
        const phase = input.strideCycles * Math.PI * 2;
        const s = Math.sin(phase);
        const c = Math.cos(phase);
        const sway = s * moving;
        const breath = (1 - moving) * Math.sin(t * 2.1) * 0.022;
        const slope = clamp(input.groundSlope, -0.35, 0.35) * moving;
        const reach = lerp(0.47, 0.94, running) * (1 - 0.23 * backward);
        const lift = lerp(0.43, 0.99, running) * moving - 0.14 * backward + 0.38 * pivot;
        const stepPlant = 0.06 + 0.13 * backward + 0.09 * sideStep + Math.abs(slope) * 0.24;
        const offset = -0.055 * backward - 0.18 * slope;
        const lateralStep = 0.33 * lateral + 0.22 * turn * pivot;

        targetBodyPitch = (0.042 + 0.17 * running) * forward - 0.09 * backward
          + 0.06 * input.accelForward * forward;
        targetBodyBank = -turn * (0.11 + 0.11 * moving) - 0.12 * lateral + 0.033 * sway;
        spineX = breath * 0.6 + (0.035 + 0.09 * running) * forward + 0.26 * slope;
        spineZ = 0.10 * turn + 0.045 * lateral;
        chestX = -breath * 0.4 + 0.07 * running * forward + 0.04 * backward;
        pelvisYaw = .095 * sway * forward;
        chestY = 0.16 * turn - 0.21 * sway * forward;
        headX = -0.72 * spineX - 0.58 * targetBodyPitch;
        headY = 0.18 * turn - 0.06 * lateral;

        lHipX = offset + s * (reach * forward + 0.14 * pivot);
        rHipX = offset - s * (reach * forward + 0.14 * pivot);
        lHipZ = -0.045 - 0.14 * sideStep - 0.07 * pivot - s * lateralStep;
        rHipZ = 0.045 + 0.14 * sideStep + 0.07 * pivot + s * lateralStep;
        lKneeX = stepPlant + Math.pow(Math.max(0, -c), 1.25) * lift;
        rKneeX = stepPlant + Math.pow(Math.max(0, c), 1.25) * lift;

        const walking = moving * (1 - smoothstep(speed, 2, 4.2)) * Math.max(0, forward) * (1 - sideStep);
        if (walking > 0) {
          const stride = .99 + .38 * speed;
          walkingFoot(input.strideCycles + .25, stride, this.leftFoot);
          walkingFoot(input.strideCycles + .75, stride, this.rightFoot);
          lHipX = lerp(lHipX, this.leftFoot.hip + offset, walking);
          rHipX = lerp(rHipX, this.rightFoot.hip + offset, walking);
          lKneeX = lerp(lKneeX, this.leftFoot.knee, walking);
          rKneeX = lerp(rKneeX, this.rightFoot.knee, walking);
          lAnkle = this.leftFoot.ankle * walking;
          rAnkle = this.rightFoot.ankle * walking;
          weightShift = -.026 * walking * Math.cos(phase);
        }

        const armSwing = s * forward * lerp(0.32, 0.76, running);
        lShX = -armSwing - 0.08 * backward;
        rShX = armSwing - 0.08 * backward;
        const elbowBend = -0.18 - 0.19 * moving - 0.89 * running - 0.20 * backward;
        lElX = elbowBend - Math.max(0, armSwing) * 0.22;
        rElX = elbowBend + Math.min(0, armSwing) * 0.22;
        lShZ = -0.12 - 0.12 * sideStep - 0.09 * backward - breath * 0.4;
        rShZ = 0.12 + 0.12 * sideStep + 0.09 * backward + breath * 0.4;
        break;
      }

      case 'golpe_ligero': {
        const phase = input.combatT;
        const contact = GAMEPLAY_CONFIG.combat.lightContactT;
        const windup = smoothstep(phase, 0, 0.10) * (1 - smoothstep(phase, 0.12, contact - 0.05));
        const leftPunch = input.comboStep !== 2;
        const finisher = input.comboStep === 3;
        const extensionT = contact - (finisher ? 0.005 : 0.07);
        const strike = smoothstep(phase, 0.11, extensionT)
          * (1 - smoothstep(phase, contact + 0.04, 0.88));
        const side = leftPunch ? 1 : -1;
        const guard = Math.max(windup, strike);
        const shoulder = -0.43 * windup - (finisher ? 1.27 : 1.49) * strike;
        const elbow = -0.14 - 1.08 * windup - (finisher ? 0.52 : 0.04) * strike;
        const shoulderRoll = side * (-0.1 - 0.14 * windup + (finisher ? 0.48 : 0.06) * strike);
        const legDrive = (input.isGrounded ? 1 : 0.55) * (0.5 * windup + strike);

        useFootContact = input.isGrounded;
        pelvisYaw = side * (.17 * legDrive - .18 * windup);
        weightShift = side * (.038 * strike - .025 * windup);
        chestY = side * ((finisher ? 0.52 : 0.29) * strike - 0.15 * windup);
        spineX = (finisher ? 0.19 : 0.11) * strike - 0.08 * windup;
        spineZ = side * (0.07 * windup - (finisher ? 0.15 : 0.025) * strike);
        if (leftPunch) {
          lShX = shoulder;
          lShZ = shoulderRoll;
          lElX = elbow;
          rShX = -0.37 * guard;
          rElX -= 0.87 * guard;
        } else {
          rShX = shoulder;
          rShZ = shoulderRoll;
          rElX = elbow;
          lShX = -0.37 * guard;
          lElX -= 0.87 * guard;
        }
        lHipX = -side * 0.26 * legDrive;
        rHipX = side * 0.26 * legDrive;
        lKneeX += (leftPunch ? 0.30 : 0.14) * legDrive;
        rKneeX += (leftPunch ? 0.14 : 0.30) * legDrive;
        break;
      }

      case 'golpe_cargado': {
        const phase = input.combatT;
        const contact = GAMEPLAY_CONFIG.combat.chargedContactT;
        const windup = smoothstep(phase, 0, 0.23) * (1 - smoothstep(phase, 0.27, contact - 0.06));
        const strike = smoothstep(phase, 0.28, contact - 0.06)
          * (1 - smoothstep(phase, contact + 0.035, 0.91));
        const guard = Math.max(windup, strike);
        const legDrive = (input.isGrounded ? 1 : 0.55) * (0.62 * windup + strike);

        useFootContact = input.isGrounded;
        pelvisYaw = .21 * windup - .25 * strike;
        weightShift = .032 * windup - .045 * strike;
        spineX = -0.16 * windup + 0.20 * strike;
        chestY = 0.38 * windup - 0.38 * strike;
        rShX = 0.50 * windup - 1.47 * strike;
        rShZ += 0.26 * windup - 0.10 * strike;
        rElX -= 1.35 * windup;
        lShX = -0.55 * guard;
        lElX -= 0.93 * guard;
        lHipX = -0.38 * legDrive;
        rHipX = 0.34 * legDrive;
        lKneeX += 0.49 * legDrive;
        rKneeX += 0.18 * legDrive;
        break;
      }

      case 'esquiva': {
        const p = clamp(input.combatT, 0, 1);
        const side = input.dodgeSide;
        const forward = input.dodgeForward;
        const push = smoothstep(p, 0.02, 0.32) * (1 - smoothstep(p, 0.59, 0.98));
        const gather = 0.78 * (1 - smoothstep(p, 0.08, 0.38));
        const recover = 0.57 * smoothstep(p, 0.51, 0.77) * (1 - smoothstep(p, 0.78, 1));
        const compression = gather + recover;
        const armSweep = side * (0.48 * push + 0.25 * compression);
        const foreReach = -0.52 * forward * push;

        targetBodyPitch = 0.14 * compression + forward * push * (input.isFlying ? 0.61 : 0.43);
        targetBodyBank = -side * (0.66 * push + 0.20 * compression);
        targetBodyY = 0.995 - 0.17 * compression + (input.isFlying ? 0.015 : 0.14) * push;
        spineX = 0.20 * compression + 0.14 * forward * push;
        spineZ = side * 0.16 * push;
        chestY = side * 0.27 * push;
        headX = -targetBodyPitch * 0.68;
        headY = side * 0.19 * push;
        lShX = -0.16 * compression + foreReach + armSweep;
        rShX = -0.16 * compression + foreReach - armSweep;
        lShZ = -0.10 - 0.34 * push - 0.12 * compression;
        rShZ = 0.10 + 0.34 * push + 0.12 * compression;
        lElX = -0.18 - 0.40 * push - 0.35 * compression;
        rElX = -0.18 - 0.40 * push - 0.35 * compression;
        lHipX = -0.38 * compression + 0.42 * forward * push + 0.26 * side * push;
        rHipX = -0.38 * compression + 0.16 * forward * push - 0.26 * side * push;
        lHipZ = -0.06 - 0.10 * push + side * 0.19 * push;
        rHipZ = 0.06 + 0.10 * push + side * 0.19 * push;
        lKneeX = 0.08 + 0.66 * compression + (0.53 - 0.19 * side) * push;
        rKneeX = 0.08 + 0.66 * compression + (0.53 + 0.19 * side) * push;

        useFootContact = !input.isFlying;
        contactWeight = 1 - smoothstep(p, 0.14, 0.39) * (1 - smoothstep(p, 0.55, 0.84));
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
        if (input.isFlying) {
          const lunge = 1 - smoothstep(input.combatT, 0.52, 1);
          targetBodyPitch = 0.62 + lunge * 0.67;
          targetBodyBank = clamp(-input.turnRate * 0.15, -0.36, 0.36);
          headX = -targetBodyPitch * 0.68;
          rShX = lerp(-0.4, -2.04, lunge);
          rElX = lerp(-0.56, -0.36, lunge);
          rHipX = lerp(-0.32, 0.10, lunge);
          rKneeX = lerp(0.65, 0.28, lunge);
        }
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
        if (input.isFlying) {
          targetBodyPitch = -0.12 + 0.27 * smoothstep(input.horizontalSpeed, 4, 28);
          targetBodyBank = clamp(-input.turnRate * 0.13 - input.localLateral * 0.18, -0.25, 0.25);
          lHipX = -0.25;
          rHipX = -0.08;
          lKneeX = 0.48;
          rKneeX = 0.31;
        }
        break;
      }

      case 'salto': {
        const lift = smoothstep(input.verticalSpeed, 0, 21);
        targetBodyPitch = 0.04 + smoothstep(input.horizontalSpeed, 1, 24) * 0.24;
        targetBodyY = 1.01 + lift * 0.03;
        spineX = 0.08 + lift * 0.13;
        headX = -targetBodyPitch * 0.65 - lift * 0.08;
        lHipX = -0.34 - lift * 0.29;
        lKneeX = 0.47 + lift * 0.43;
        rHipX = 0.04 + lift * 0.26;
        rKneeX = 0.28 + lift * 0.19;
        lShX = -0.40 - lift * 0.61;
        rShX = -0.30 - lift * 0.28;
        lElX = -0.57 - lift * 0.3;
        rElX = -0.48 - lift * 0.22;
        lShZ = -0.37 + lift * 0.10;
        rShZ = 0.37 - lift * 0.10;
        break;
      }

      case 'caida': {
        const fall = smoothstep(-input.verticalSpeed, 1.5, 39);
        const balance = Math.sin(t * 3.0) * (.04 + .09 * fall);
        const drift = clamp(input.turnRate * 0.12, -0.22, 0.22);
        targetBodyPitch = 0.04 + 0.47 * fall + .37 * smoothstep(input.horizontalSpeed, 6, 70);
        targetBodyBank = -drift;
        spineX = 0.08 + 0.12 * fall;
        headX = -0.04 + 0.20 * fall;
        lHipX = -0.33 + 0.48 * fall + balance;
        rHipX = 0.03 + 0.31 * fall - balance;
        lKneeX = 0.47 + 0.28 * fall;
        rKneeX = 0.30 + 0.21 * fall;
        lShX = -0.42 + 0.62 * fall;
        rShX = -0.32 + 0.39 * fall;
        lShZ = -0.39 - 0.67 * fall - drift + balance;
        rShZ = 0.39 + 0.67 * fall - drift + balance;
        lElX = -0.56 + 0.26 * fall;
        rElX = -0.50 + 0.20 * fall;
        break;
      }

      case 'natacion': {
        const pace = smoothstep(input.horizontalSpeed, .25, 3.25);
        const phase = input.strideCycles * Math.PI * 2;
        const reach = Math.sin(phase), kick = Math.sin(phase * 2);
        targetBodyPitch = .24 + 1.1 * pace - .18 * clamp(input.verticalSpeed / 3, -1, 1);
        // The physics origin is at the feet. Lift the prone swimmer about the hips so their face reaches the surface.
        targetBodyY = .995 + .23 * pace;
        chestY = .23 * reach * pace;
        headX = -.45 * pace;
        targetBodyBank = .13 * reach * pace;
        lShX = -.74 - .96 * reach * pace;
        rShX = -.74 + .96 * reach * pace;
        lShZ = -.38 - .44 * (.5 + .5 * Math.cos(phase));
        rShZ = .38 + .44 * (.5 - .5 * Math.cos(phase));
        lElX = -.44 - .54 * Math.max(0, -reach);
        rElX = -.44 - .54 * Math.max(0, reach);
        lHipX = -.13 + .32 * kick;
        rHipX = -.13 - .32 * kick;
        lKneeX = .23 + .38 * Math.max(0, -kick);
        rKneeX = .23 + .38 * Math.max(0, kick);
        break;
      }

      case 'despegue': {
        const p = input.takeoffT;
        const push = Math.sin(Math.PI * smoothstep(p, 0, 0.62));
        const opening = Math.sin(Math.PI * smoothstep(p, 0.16, 1));
        const float = smoothstep(p, 0.55, 1);
        targetBodyY = 0.99 - 0.08 * push + 0.09 * opening;
        targetBodyPitch = 0.24 * push - 0.20 * opening;
        targetBodyBank = -0.08 * opening;
        spineX = 0.24 * push - 0.10 * opening;
        headX = -0.24 * push - 0.08 * opening;
        lHipX = -0.64 * push - 0.46 * opening - 0.24 * float;
        rHipX = -0.50 * push + 0.26 * opening + 0.06 * float;
        lKneeX = 0.08 + 0.91 * push + 0.44 * opening + 0.32 * float;
        rKneeX = 0.08 + 0.75 * push + 0.09 * opening + 0.11 * float;
        lShX = 0.47 * push - 0.52 * opening;
        rShX = 0.39 * push - 0.37 * opening;
        lShZ = -0.12 - 0.31 * opening - 0.13 * float;
        rShZ = 0.12 + 0.27 * opening + 0.13 * float;
        lElX = -0.21 - 0.51 * opening - 0.11 * float;
        rElX = -0.21 - 0.42 * opening - 0.11 * float;
        break;
      }

      case 'vuelo_estacionario':
      case 'vuelo_desplazamiento': {
        // The same pose drives hover and travel, so crossing the HUD threshold
        // does not restart the motion or pitch the hero during vertical-only flight.
        const travel = smoothstep(input.horizontalSpeed, 2, 29);
        const cruise = smoothstep(input.horizontalSpeed, 34, 155);
        const thrust = input.flightBoost * smoothstep(input.horizontalSpeed, 8, 42);
        const climb = clamp(input.verticalSpeed / 23, -1, 1);
        const rise = Math.max(0, climb);
        const descent = Math.max(0, -climb);
        const turn = input.flightBank;
        const bob = Math.sin(t * 2.5) * (1 - travel) * (1 - Math.abs(climb));
        const forward = Math.max(-0.28, input.localForward);
        const drive = Math.max(0, input.accelForward) * travel;
        const reach = Math.max(.32 * travel + .22 * drive, smoothstep(thrust, .08, .67)) * Math.max(0, forward);
        const reachArc = Math.sin(reach * Math.PI);

        targetBodyPitch = clamp(0.06 + (1.13 * travel + .29 * cruise + .09 * thrust) * forward
          - climb * lerp(.22, .57, travel) + drive * .19, -.45, 1.61);
        targetBodyBank = -turn;
        targetBodyY = 1.015 + 0.035 * bob + 0.035 * rise;
        spineX = -0.045 - 0.10 * cruise + 0.023 * bob + 0.10 * descent;
        spineZ = turn * 0.16;
        chestX = -0.055 * travel - 0.08 * thrust;
        chestY = turn * 0.18 + reach * 0.13;
        headX = -targetBodyPitch * .65 + .09 * descent;
        headY = turn * .29;

        lHipX = lerp(-.39, -.12, travel) + .05 * bob - .21 * descent + .13 * rise - .21 * drive;
        rHipX = lerp(.09, .13, travel) - .04 * bob - .29 * descent + .05 * rise;
        lKneeX = lerp(.63, .26, travel) + .35 * descent - .08 * rise + .42 * drive + .28 * Math.max(0, turn);
        rKneeX = lerp(.26, .10, travel) + .24 * descent + .34 * Math.max(0, -turn);
        lAnkle = .38 * travel;
        rAnkle = .46 * travel;
        lHipZ -= Math.abs(turn) * 0.10;
        rHipZ += Math.abs(turn) * 0.10;

        lShX = 0.04 + 0.38 * travel + 0.13 * cruise - 0.30 * descent;
        rShX = lerp(.04 + .38 * travel + .13 * cruise - .34 * descent, -2.84, reach);
        lShZ = -.26 + .12 * travel - .20 * descent - .04 * bob - .70 * Math.max(0, turn);
        rShZ = .26 - .12 * travel + .22 * descent + .04 * bob + .70 * Math.max(0, -turn) + .31 * reachArc;
        lElX = -0.32 + 0.13 * cruise - 0.20 * descent;
        rElX = lerp(-0.32 + 0.13 * cruise - 0.19 * descent, -0.18, reach);

        // Re-engaging in the air catches the fall with a brief counter-motion.
        const catchPose = 1 - smoothstep(input.airCatchT, 0.10, 1);
        targetBodyPitch -= 0.37 * catchPose;
        targetBodyY -= 0.09 * catchPose;
        lHipX -= 0.32 * catchPose;
        rHipX -= 0.19 * catchPose;
        lKneeX += 0.44 * catchPose;
        rKneeX += 0.36 * catchPose;
        lShX -= 0.28 * catchPose;
        rShX -= 0.32 * catchPose;
        lShZ -= 0.39 * catchPose;
        rShZ += 0.39 * catchPose;
        lElX -= 0.24 * catchPose;
        rElX -= 0.24 * catchPose;
        break;
      }

      case 'frenado': {
        const brake = Math.max(input.brakeCompression, smoothstep(input.speedActual, 2.5, 14))
          * (.74 + Math.max(0, -input.accelForward) * .26);
        targetBodyPitch = 0.04 - 0.65 * brake;
        targetBodyBank = clamp(-input.turnRate * 0.19 - input.localLateral * 0.22, -0.39, 0.39);
        targetBodyY = 1.015 - 0.07 * brake;
        spineX = -0.04 - 0.12 * brake;
        headX = 0.42 * brake;
        lHipX = -0.24 - 0.40 * brake;
        rHipX = 0.07 - 0.39 * brake;
        lKneeX = 0.46 + 0.40 * brake;
        rKneeX = 0.21 + 0.37 * brake;
        lShX = 0.04 - 0.78 * brake;
        rShX = 0.04 - 0.68 * brake;
        lShZ = -0.26 - 0.53 * brake;
        rShZ = 0.26 + 0.49 * brake;
        lElX = -0.32 - 0.27 * brake;
        rElX = -0.32 - 0.21 * brake;
        break;
      }

      case 'aterrizaje_normal': {
        useFootContact = true;
        const p = 1 - clamp(input.landingT, 0, 1);
        const depth = input.landingIntensity === 'fast' ? 1 : 0.49;
        const compression = (0.47 + 0.53 * smoothstep(p, 0, 0.20)) * (1 - smoothstep(p, 0.20, 1)) * depth;
        const stride = smoothstep(input.horizontalSpeed, 2, 17) * compression;
        targetBodyPitch = 0.12 * compression + 0.13 * stride;
        targetBodyBank = clamp(-input.turnRate * 0.07, -0.13, 0.13) * compression;
        spineX = 0.37 * compression;
        headX = -0.30 * compression;
        lHipX = -.94 * compression - .23 * stride;
        rHipX = -.52 * compression + .21 * stride;
        lKneeX = .06 + 1.60 * compression;
        rKneeX = .06 + 1.35 * compression + .14 * stride;
        lAnkle = -(lHipX + lKneeX);
        rAnkle = -(rHipX + rKneeX);
        lShX = -0.61 * compression;
        rShX = -0.50 * compression;
        lShZ = -0.10 - 0.22 * compression;
        rShZ = 0.10 + 0.19 * compression;
        lElX = -0.14 - 0.48 * compression;
        rElX = -0.14 - 0.42 * compression;
        break;
      }

      case 'aterrizaje_impacto': {
        if (input.isImpactDiving) {
          const dive = smoothstep(-input.verticalSpeed, 35, 100);
          targetBodyPitch = 2.22 + 0.49 * dive;
          targetBodyBank = -0.20 + 0.12 * dive;
          targetBodyY = 1.06 + 0.05 * dive;
          spineX = 0.11;
          chestY = 0.19;
          headX = -0.44 - 0.10 * dive;
          rShX = -2.52 - 0.25 * dive;
          rShZ = 0.25;
          lShX = 0.40 + 0.12 * dive;
          lShZ = -0.21;
          lElX = -0.56 + 0.14 * dive;
          rElX = -0.33 + 0.17 * dive;
          lHipX = 0.25;
          rHipX = -0.28 + 0.23 * dive;
          lKneeX = 0.19;
          rKneeX = 0.69 - 0.38 * dive;
        } else {
          useFootContact = true;
          const p = 1 - clamp(input.landingT, 0, 1);
          const crouch = 1 - smoothstep(p, 0.13, 1);
          targetBodyPitch = 0.22 * crouch;
          targetBodyBank = -0.13 * crouch;
          spineX = 0.55 * crouch;
          chestY = 0.19 * crouch;
          headX = -0.52 * crouch;
          lHipX = -0.93 * crouch;
          lKneeX = 0.06 + 1.43 * crouch;
          rHipX = -0.46 * crouch;
          rKneeX = 0.06 + 1.31 * crouch;
          rShX = -0.76 * crouch;
          rShZ = 0.10 + 0.14 * crouch;
          rElX = -0.14 - 0.12 * crouch;
          lShX = 0.59 * crouch;
          lShZ = -0.10 - 0.35 * crouch;
          lElX = -0.14 - 0.54 * crouch;
        }
        break;
      }

      case 'transporte': {
        useFootContact = true;
        break;
      }
    }

    useFootContact = useFootContact && input.isGrounded;

    if (input.isHoldingProp && !input.isShielding) {
      targetBodyPitch = Math.min(targetBodyPitch, 0.28);
      if (input.isFlying) {
        targetBodyBank *= 0.54;
        headX = -targetBodyPitch * 0.64;
      }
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
      targetBodyY = lerp(targetBodyY, clamp(Math.max(lDrop, rDrop), 0.55, 1.03), contactWeight);
    }

    // Frame-rate-independent exponential smoothing for body transforms
    const pitchChange = (targetBodyPitch - this.smoothPitch) * (1 - Math.exp(-(contactingGround ? 33 : 11) * safeDt));
    // On impact, let the torso rotate out of the dive over several frames.
    const pitchLimit = 36 * safeDt;
    this.smoothPitch += clamp(pitchChange, -pitchLimit, pitchLimit);
    this.smoothBank = lerp(this.smoothBank, targetBodyBank, 1 - Math.exp(-(contactingGround ? 24 : 9) * safeDt));
    this.smoothBodyY = lerp(this.smoothBodyY, targetBodyY, 1 - Math.exp(-(contactingGround ? 24 : 15) * safeDt));

    this.bodyPivot.position.y = this.smoothBodyY;
    this.bodyPivot.position.x = lerp(this.bodyPivot.position.x, weightShift, lerpRate);
    // Bank about the direction of travel after pitching the body into a prone position.
    this.bodyPivot.rotation.set(this.smoothPitch, 0, this.smoothBank, input.isFlying ? 'ZXY' : 'XYZ');

    easeRot(j.pelvis,0,pelvisYaw,0,torsoRate);
    easeRot(j.spine, spineX, 0, spineZ, torsoRate);
    easeRot(j.chest, chestX, chestY, 0, torsoRate);
    easeRot(j.head, headX, headY, 0);
    easeRot(j.leftShoulder, lShX, 0, lShZ, armRate);
    easeRot(j.leftElbow, lElX, 0, 0, armRate);
    easeRot(j.rightShoulder, rShX, 0, rShZ, armRate);
    easeRot(j.rightElbow, rElX, 0, 0, armRate);
    easeRot(j.leftHip, lHipX, 0, lHipZ);
    easeRot(j.leftKnee, lKneeX, 0, 0);
    easeRot(j.rightHip, rHipX, 0, rHipZ);
    easeRot(j.rightKnee, rKneeX, 0, 0);
    easeRot(j.leftBoot, lAnkle, 0, 0);
    easeRot(j.rightBoot, rAnkle, 0, 0);
    const hasContact = useFootContact && (input.state !== 'aterrizaje_impacto' || Math.abs(this.smoothPitch) < 0.72);
    this.groundContact = hasContact ? contactWeight : 0;
    if (this.h01Presentation?.model.visible) {
      const flightReach = input.isFlying ? smoothstep(input.horizontalSpeed, 7, 47) : 0;
      const brace = input.isHoldingProp || input.opticActive;
      const leftCurl = brace ? 0 : striking ? .94 : .14 + .37 * flightReach;
      const rightCurl = brace ? 0 : striking ? .94 : .14 + .81 * flightReach;
      this.handClosure.x = lerp(this.handClosure.x, leftCurl, armRate);
      this.handClosure.y = lerp(this.handClosure.y, rightCurl, armRate);
      this.h01Presentation.setClosedHands(this.handClosure.x, this.handClosure.y);
      this.h01Presentation.pose(this.root, this.groundContact);
    } else if ((contactingGround || locomotion || dodging || striking) && this.groundContact > 0) {
      const contact = 1 - smoothstep(Math.abs(this.smoothPitch), 0.32, 0.75);
      this.bodyPivot.position.y += clamp(0.012 - this.getLowestBootY(), -0.2, 0.2) * contact * this.groundContact;
    }
  }
}
