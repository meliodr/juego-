import * as THREE from 'three';
import { ActivitySummary, ActivityType, CityId, RegionId } from '../types';
import { getRegionDef, getUpAt, placeOnSphere, UP_Y } from '../world/planet';
import { CollisionWorld } from '../world/collision';
import { EnemySystem } from './enemies';
import { NpcAgent, NpcSystem } from './npcSystem';
import { UnifiedVehicle, VehicleSystem } from './vehicles';
import { DestructibleSystem } from '../world/destructibles';
import { SoundEngine } from '../audio/soundEngine';
import { SharedPhysicsProp } from '../types';
import { TangentFrame } from '../world/planet';
import { WorldSite } from '../world/worldLife';
import { EnemyKind } from './enemies';

export const PUERTO_ALERT_ID = 'act_puerto_alert';

interface PortIncident {
  block: [number, number, number];
  contact: THREE.Vector3;
  civilian: THREE.Vector3;
  robot: THREE.Vector3;
  drone: THREE.Vector3;
}

interface ActivityDef {
  id: string;
  cityId: CityId;
  regionId: RegionId;
  type: ActivityType;
  title: string;
  description: string;
  hint: string;
  triggerPos: THREE.Vector3;
  triggerUp: THREE.Vector3;
  safeZonePos?: THREE.Vector3;
  safeZoneUp?: THREE.Vector3;
  facilityPos?: THREE.Vector3;
  facilityUp?: THREE.Vector3;
  beaconCoords?: THREE.Vector3[];
  convoyStartNodes?: string[];
  convoySpawnLocals?: Array<[number, number, number]>;
  repeatable?: boolean;
  spawnFrame?: TangentFrame;
  enemyRoster?: EnemyKind[];
  cargoLocal?: [number,number,number];
  debrisLocal?: [number,number,number];
  portIncident?: PortIncident;
}

const _tmpQuat = new THREE.Quaternion();

function spherePoint(regionId: RegionId, lx: number, lyOffset: number, lz: number): { pos: THREE.Vector3; up: THREE.Vector3 } {
  const reg = getRegionDef(regionId);
  const pos = new THREE.Vector3();
  placeOnSphere(reg.frame, lx, lyOffset, lz, pos);
  const up = getUpAt(pos);
  return { pos, up };
}

export class ActivityManager {
  public readonly defs: ActivityDef[] = [];
  public activeId: string | null = null;
  public completedIds = new Set<string>();
  public toastText: string | null = null;
  private toastTimer = 0;

  private activeCivilian: NpcAgent | null = null;
  private activeConvoy: UnifiedVehicle[] = [];
  private convoyHoldTimers = new Map<string, number>();
  private activeFragileCargo: SharedPhysicsProp | null = null;
  private facilityHp = 100;
  private activePropIds:string[]=[];
  private sceneVehicleIds:string[]=[];
  private readonly cooldowns=new Map<string,number>();
  private simTime=0;
  public onBeforeCleanup?: (activityId:string)=>void;
  private beaconIndex = 0;
  private portStage: 'approach' | 'secure' | 'rescue' | null = null;
  private portObstruction: SharedPhysicsProp | null = null;
  private portObstructionHome = new THREE.Vector3();
  private portCivilianLifted = false;

  private triggerMarkers = new Map<string, THREE.Group>();
  private safeZoneVisual: THREE.Group;
  private facilityVisual: THREE.Group;
  private beaconVisuals: THREE.Group[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    private readonly collision: CollisionWorld,
    private readonly enemies: EnemySystem,
    private readonly npcs: NpcSystem,
    private readonly vehicles: VehicleSystem,
    private readonly destructibles: DestructibleSystem,
    private readonly sound: SoundEngine,
    private readonly onReward?: (deltaTrust: number, kind: 'rescue' | 'combat' | 'challenge') => void,
    sites:WorldSite[]=[],
    private readonly showEncounters = true,
  ) {
    // Define spherical activities spanning all 7 cities around the globe
    const cTrig = spherePoint('central', 18, 0.25, 18);
    const cSafe = spherePoint('central', -14, 0.25, 42);

    const fsTrig = spherePoint('forja_sur', -18, 0.25, 16);
    const fsFac = spherePoint('forja_sur', 0, 0.25, -24);

    const caTrig = spherePoint('cumbre_alta', 22, 0.25, -22);
    const caSafe = spherePoint('cumbre_alta', -22, 0.25, 22);

    const pdTrig = spherePoint('puerto_delta', 28, 0.25, -18);
    const pdSafe = spherePoint('puerto_delta', -24, 0.25, 18);
    const alert = spherePoint('puerto_delta', 62, 0.45, 6);
    const alertSafe = spherePoint('puerto_delta', 69, 0.45, 7);

    const vnTrig = spherePoint('vertice_norte', -18, 0.25, 26);

    const baTrig = spherePoint('bazar_alba', 24, 0.25, 16);
    const baSafe = spherePoint('bazar_alba', -20, 0.25, -16);

    const emTrig = spherePoint('estacion_meridiana', 20, 0.25, -20);

    const cCirc1 = spherePoint('central', 0, 26, -40);
    const cCirc2 = spherePoint('forja_sur', 0, 32, 0);
    const cCirc3 = spherePoint('puerto_delta', 0, 28, -32);
    const cCirc4 = spherePoint('vertice_norte', 0, 32, 0);
    const cCirc5 = spherePoint('central', 0, 28, 25);

    this.defs = [
      {
        id: 'act_central_convoy',
        cityId: 'central',
        regionId: 'central',
        type: 'convoy',
        title: 'Interceptar convoy armado',
        description: 'Detén los dos vehículos blindados levantándolos, bloqueando su paso o inhabilitándolos.',
        hint: 'Puedes levantar un camión con [G] o atravesar su ruta con otro vehículo.',
        triggerPos: cTrig.pos,
        triggerUp: cTrig.up,
        convoyStartNodes: ['central_rn', 'central_re'],
        convoySpawnLocals: [
          [0, 0.28, -56],
          [56, 0.28, 0],
        ],
      },
      {
        id: 'act_central_rescue',
        cityId: 'central',
        regionId: 'central',
        type: 'rescue_trapped',
        title: 'Rescate en escombros de Central',
        description: 'Un civil quedó atrapado bajo un muro ligero. Despeja el bloque y llévalo a la zona segura.',
        hint: 'Empuja o agarra el escombro y luego recoge al civil con [G].',
        triggerPos: spherePoint('central', -22, 0.25, -18).pos,
        triggerUp: spherePoint('central', -22, 0.25, -18).up,
        safeZonePos: cSafe.pos,
        safeZoneUp: cSafe.up,
      },
      {
        id: 'act_forja_defend',
        cityId: 'forja_sur',
        regionId: 'forja_sur',
        type: 'defend_facility',
        title: 'Proteger planta de Forja Sur',
        description: 'Un robot pesado y su dron de apoyo atacan el nodo industrial. Desármalo y derríbalo.',
        hint: 'Usa golpe cargado, objetos lanzados o embestida aérea para desarmar al robot.',
        triggerPos: fsTrig.pos,
        triggerUp: fsTrig.up,
        facilityPos: fsFac.pos,
        facilityUp: fsFac.up,
      },
      {
        id: 'act_cumbre_fragile',
        cityId: 'cumbre_alta',
        regionId: 'cumbre_alta',
        type: 'fragile_cargo',
        title: 'Transporte delicado en Cumbre Alta',
        description: 'Lleva el contenedor científico sin soltarlo brusca ni violentamente hasta la estación segura.',
        hint: 'Aterriza suavemente y deposítalo en la zona verde con [G].',
        triggerPos: caTrig.pos,
        triggerUp: caTrig.up,
        safeZonePos: caSafe.pos,
        safeZoneUp: caSafe.up,
      },
      {
        id: 'act_puerto_height',
        cityId: 'puerto_delta',
        regionId: 'puerto_delta',
        type: 'rescue_height',
        title: 'Rescate en altura — Puerto Delta',
        description: 'Un operario quedó aislado sobre las plataformas portuarias frente al mar.',
        hint: 'Vuela hasta su plataforma, recógelo con [G] y llévalo al punto seguro.',
        triggerPos: pdTrig.pos,
        triggerUp: pdTrig.up,
        safeZonePos: pdSafe.pos,
        safeZoneUp: pdSafe.up,
      },
      {
        id: PUERTO_ALERT_ID,
        cityId: 'puerto_delta',
        regionId: 'puerto_delta',
        type: 'rescue_height',
        title: 'Alerta en Puerto Delta',
        description: 'Un operario solicita ayuda junto al almacén del malecón.',
        hint: 'Sigue el aviso hasta el patio de carga.',
        triggerPos: alert.pos,
        triggerUp: alert.up,
        safeZonePos: alertSafe.pos,
        safeZoneUp: alertSafe.up,
        repeatable: true,
        portIncident: {
          block: [58.5, 0.46, 18],
          contact: spherePoint('puerto_delta', 58, 0.48, 19).pos,
          civilian: spherePoint('puerto_delta', 52, 0.48, 24).pos,
          robot: spherePoint('puerto_delta', 54, 0.47, 19).pos,
          drone: spherePoint('puerto_delta', 57, 6.5, 23).pos,
        },
      },
      {
        id: 'act_vertice_robot',
        cityId: 'vertice_norte',
        regionId: 'vertice_norte',
        type: 'contain_robot',
        title: 'Contener unidad en Vértice Norte',
        description: 'Un volador hostil sobrevuela las cúpulas árticas del campus. Intercepta y neutralízalo.',
        hint: 'Atrapa un proyectil con [G] en vuelo y devuélvelo o embístelo en combate.',
        triggerPos: vnTrig.pos,
        triggerUp: vnTrig.up,
      },
      {
        id: 'act_bazar_rescue',
        cityId: 'bazar_alba',
        regionId: 'bazar_alba',
        type: 'rescue_trapped',
        title: 'Auxilio en el Bazar del Alba',
        description: 'Mercancía derrumbada bloquea a un comerciante cerca de las terrazas del este.',
        hint: 'Retira las cajas o empuja el obstáculo y escolta al civil con [G].',
        triggerPos: baTrig.pos,
        triggerUp: baTrig.up,
        safeZonePos: baSafe.pos,
        safeZoneUp: baSafe.up,
      },
      {
        id: 'act_estacion_contain',
        cityId: 'estacion_meridiana',
        regionId: 'estacion_meridiana',
        type: 'contain_robot',
        title: 'Incidente en Estación Meridiana',
        description: 'Un autómata armado irrumpe junto a las torres geotérmicas del hemisferio sur.',
        hint: 'Desarma su brazo derecho antes de que reciba reparaciones del dron.',
        triggerPos: emTrig.pos,
        triggerUp: emTrig.up,
      },
      {
        id: 'act_planet_circuit',
        cityId: 'central',
        regionId: 'central',
        type: 'flight_circuit',
        title: 'Circuito aéreo intercontinental',
        description: 'Recorre 5 balizas de gran círculo conectando hemisferios alrededor del planeta.',
        hint: 'Escala velocidad de vuelo hasta nivel 5 con [E] y usa la brújula del HUD.',
        triggerPos: spherePoint('central', -20, 0.25, 22).pos,
        triggerUp: spherePoint('central', -20, 0.25, 22).up,
        beaconCoords: [cCirc1.pos, cCirc2.pos, cCirc3.pos, cCirc4.pos, cCirc5.pos],
      },
    ];

    for(const site of sites){
      const point=(x:number,y:number,z:number)=>new THREE.Vector3(x,y,z).applyQuaternion(site.frame.quat).add(site.pos);
      this.defs.push({id:site.id,cityId:site.cityId,regionId:site.regionId,
        type:site.kind==='rescue'?'rescue_trapped':site.kind==='defend'?'defend_facility':'contain_robot',
        title:site.kind==='rescue'?`Auxilio: ${site.name}`:site.kind==='defend'?`Proteger ${site.name}`:`Emboscada en ${site.name}`,
        description:site.kind==='rescue'?'Despeja el acceso y traslada al civil al punto seguro.':'Neutraliza las amenazas. Usa cobertura, vehículos y enemigos como proyectiles.',
        hint:'[G] Agarrar · [T] Mantener y soltar para lanzar · [L] Fijar',
        triggerPos:point(0,.15,6),triggerUp:site.frame.up.clone(),spawnFrame:site.frame,repeatable:true,
        safeZonePos:site.kind==='rescue'?point(-12,0,10):undefined,safeZoneUp:site.frame.up.clone(),
        facilityPos:site.kind==='defend'?point(-7,0,0):undefined,facilityUp:site.frame.up.clone(),
        enemyRoster:site.kind==='ambush'?['robot_heavy','rival_flyer']:undefined,debrisLocal:[4,.35,6],cargoLocal:[3,.35,0]});
    }

    const ringGeo = new THREE.TorusGeometry(2.6, 0.12, 8, 24);
    const beamGeo = new THREE.CylinderGeometry(0.16, 0.36, 12, 10);
    for (const d of this.defs) {
      const grp = new THREE.Group();
      const col = d.type === 'flight_circuit' ? 0x38bdf8 : d.type.startsWith('rescue') ? 0xf59e0b : 0x34d6b5;
      const mat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.72 });
      const ring = new THREE.Mesh(ringGeo, mat);
      ring.rotation.x = Math.PI * 0.5;
      ring.position.y = 0.22;
      grp.add(ring);

      const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.26 }));
      beam.position.y = 6.0;
      grp.add(beam);

      grp.position.copy(d.triggerPos);
      grp.quaternion.setFromUnitVectors(UP_Y, d.triggerUp);
      grp.visible = false;
      this.scene.add(grp);
      this.triggerMarkers.set(d.id, grp);
    }

    this.safeZoneVisual = new THREE.Group();
    const safeRing = new THREE.Mesh(
      new THREE.TorusGeometry(5.6, 0.22, 10, 32),
      new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.85 })
    );
    safeRing.rotation.x = Math.PI * 0.5;
    this.safeZoneVisual.add(safeRing);
    this.safeZoneVisual.visible = false;
    this.scene.add(this.safeZoneVisual);

    this.facilityVisual = new THREE.Group();
    const facCore = new THREE.Mesh(
      new THREE.OctahedronGeometry(2.2, 0),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b, wireframe: true })
    );
    facCore.position.y = 4.2;
    this.facilityVisual.add(facCore);
    this.facilityVisual.visible = false;
    this.scene.add(this.facilityVisual);

    for (let i = 0; i < 6; i++) {
      const bg = new THREE.Group();
      const hoop = new THREE.Mesh(
        new THREE.TorusGeometry(6.5, 0.36, 10, 32),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.86 })
      );
      bg.add(hoop);
      bg.visible = false;
      this.scene.add(bg);
      this.beaconVisuals.push(bg);
    }
  }

  public showToast(msg: string, dur = 3.6): void {
    this.toastText = msg;
    this.toastTimer = dur;
  }

  private available(d:ActivityDef):boolean {
    return (!this.completedIds.has(d.id)||Boolean(d.repeatable)) && (this.cooldowns.get(d.id)??0)<=this.simTime;
  }

  public getNearestAvailable(playerPos: THREE.Vector3, maxDist = 20): ActivitySummary | null {
    if (this.activeId) return null;
    let best: ActivityDef | null = null;
    let bestD = maxDist;
    for (const d of this.defs) {
      if (!this.available(d)) continue;
      const dist = d.triggerPos.distanceTo(playerPos);
      if (dist < bestD) {
        bestD = dist;
        best = d;
      }
    }
    return best ? this.toSummary(best, 'available') : null;
  }

  public getDefendTargetPos(): THREE.Vector3 | null {
    if (!this.activeId) return null;
    const def = this.defs.find((d) => d.id === this.activeId);
    if (def?.type === 'defend_facility' && def.facilityPos) return def.facilityPos;
    return null;
  }

  public damageFacility(dmg: number): void {
    if (!this.activeId) return;
    const def = this.defs.find((d) => d.id === this.activeId);
    if (!def || def.type !== 'defend_facility') return;
    this.facilityHp = Math.max(0, this.facilityHp - dmg);
    if (this.facilityHp <= 0) {
      this.showToast('La instalación industrial sufrió daños graves — Puedes reintentar');
      this.abandonActive(false);
    }
  }

  public startActivity(id: string): boolean {
    const def = this.defs.find((d) => d.id === id);
    if (!def || !this.available(def) || this.activeId===id) return false;
    if (this.activeId) this.abandonActive(false);

    this.activeId = def.id;
    this.beaconIndex = 0;
    this.facilityHp = 100;
    this.convoyHoldTimers.clear();
    this.activeConvoy = [];
    this.activeCivilian = null;
    this.activeFragileCargo = null;

    const reg = def.spawnFrame ? {frame:def.spawnFrame} : getRegionDef(def.regionId);
    const radialOffset = (basePos: THREE.Vector3, baseUp: THREE.Vector3, rightDist: number, upDist: number): THREE.Vector3 => {
      const tangent = new THREE.Vector3().crossVectors(baseUp, UP_Y);
      if (tangent.lengthSq() < 1e-4) tangent.set(1, 0, 0);
      else tangent.normalize();
      return basePos.clone().addScaledVector(tangent, rightDist).addScaledVector(baseUp, upDist);
    };

    if (def.portIncident) {
      const [lx, lyOffset, lz] = def.portIncident.block;
      this.portStage = 'approach';
      this.portObstruction = this.destructibles.addSharedPropOnFrame(reg.frame, def.regionId, {
        id: `${def.id}_barrera`, label: 'Carga caída', kind: 'crate', cityId: def.cityId,
        lx, lyOffset, lz, size: [2.8, 1.2, 1.65], mass: 1.3,
        colorHex: 0xbb823d, permanent: false,
      });
      this.portObstructionHome.copy(this.portObstruction.position);
      this.activePropIds.push(this.portObstruction.id);
    } else if (def.type === 'defend_facility' && def.facilityPos && def.facilityUp) {
      this.facilityVisual.visible = true;
      this.facilityVisual.position.copy(def.facilityPos);
      this.facilityVisual.quaternion.setFromUnitVectors(UP_Y, def.facilityUp);

      this.enemies.spawnEnemy(
        `${def.id}_bot`,
        def.cityId,
        'robot_heavy',
        radialOffset(def.facilityPos, def.facilityUp, 12, 0.3),
        def.id
      );
      this.enemies.spawnEnemy(
        `${def.id}_sup`,
        def.cityId,
        'support_unit',
        radialOffset(def.facilityPos, def.facilityUp, -8, 12),
        def.id
      );
    } else if (def.type === 'contain_robot') {
      const roster=def.enemyRoster??(def.id.includes('vertice')?['rival_flyer']:def.id.includes('estacion')?['robot_heavy','support_unit']:['robot_heavy']);
      roster.forEach((kind,i)=>this.enemies.spawnEnemy(`${def.id}_enemy_${i}`,def.cityId,kind as EnemyKind,
        radialOffset(def.triggerPos,def.triggerUp,i===0?14:-12,kind==='robot_heavy'?.3:8),def.id));
    } else if (def.type === 'convoy' && def.convoySpawnLocals) {
      def.convoySpawnLocals.forEach(([lx, ly, lz], i) => {
        const v = this.vehicles.spawnVehicleOnFrame(reg.frame, def.regionId, {
          id: `${def.id}_truck_${i}`,
          label: `Camión de convoy ${i + 1}`,
          cityId: def.cityId,
          variant: 'truck',
          lx,
          lyOffset: ly,
          lz,
          localYaw: i === 0 ? 0 : Math.PI * 0.5,
          colorHex: 0xb91c1c,
          mode: 'traffic',
          startNodeId: def.convoyStartNodes?.[i],
          cruiseSpeed: 9.5,
          mass: 2.8,
          permanent: false,
        });
        this.activeConvoy.push(v);
      });
    } else if (def.type === 'fragile_cargo') {
      this.activeFragileCargo = this.destructibles.addSharedPropOnFrame(reg.frame, def.regionId, {
        id: `${def.id}_cargo`,
        label: 'Contenedor de investigación',
        kind: 'fragile_cargo',
        cityId: def.cityId,
        lx: def.cargoLocal?.[0]??16,
        lyOffset: def.cargoLocal?.[1]??0.35,
        lz: def.cargoLocal?.[2]??-14,
        mass: 0.75,
        size: [1.5, 1.2, 1.5],
        colorHex: 0x38bdf8,
        permanent: false,
      });
    } else if (def.type === 'rescue_trapped' || def.type === 'rescue_height') {
      const sp =
        def.type === 'rescue_height'
          ? radialOffset(def.triggerPos, def.triggerUp, 8, 12.0)
          : radialOffset(def.triggerPos, def.triggerUp, 4, 0.2);
      this.activeCivilian = this.npcs.spawnRescueCivilian({
        id: `${def.id}_civ`,
        label: def.type === 'rescue_height' ? 'Operario en altura' : 'Civil en apuros',
        cityId: def.cityId,
        regionId: def.regionId,
        pos: sp,
        shirtHex: 0xf59e0b,
        state: 'need_help',
        activityId: def.id,
      });
      if (def.type === 'rescue_trapped') {
        const p = new THREE.Vector3();
        placeOnSphere(reg.frame, def.cityId === 'bazar_alba' ? 22 : -18, 0.3, def.cityId === 'bazar_alba' ? 14 : -15, p);
        const deb = this.destructibles.addSharedPropOnFrame(reg.frame, def.regionId, {
          id: `${def.id}_debris_${Date.now()}`,
          label: 'Bloque de escombro',
          kind: 'debris',
          cityId: def.cityId,
          lx: def.debrisLocal?.[0]??(def.cityId === 'bazar_alba' ? 22 : -18),
          lyOffset: def.debrisLocal?.[1]??0.4,
          lz: def.debrisLocal?.[2]??(def.cityId === 'bazar_alba' ? 14 : -15),
          mass: 1.6,
          size: [2.4, 1.1, 1.6],
          colorHex: 0x7a766d,
          permanent: false,
        });
        deb.velocity.set(0, 0, 0);
        this.activePropIds.push(deb.id);
      }
    }

    if(def.spawnFrame){
      const cover=this.destructibles.addSharedPropOnFrame(reg.frame,def.regionId,{id:`${def.id}_supply`,label:'Caja de suministros',kind:'crate',cityId:def.cityId,lx:-5,lyOffset:.2,lz:3,mass:1.3,permanent:false});
      this.activePropIds.push(cover.id);
      const car=this.vehicles.spawnVehicleOnFrame(reg.frame,def.regionId,{id:`${def.id}_car`,label:'Vehículo del puesto',cityId:def.cityId,variant:'pickup',lx:6,lyOffset:.2,lz:-1,localYaw:Math.PI*.5,colorHex:0x526875,mode:'stopped',permanent:false});
      this.sceneVehicleIds.push(car.id);
    }

    if (def.safeZonePos && def.safeZoneUp && !def.portIncident) {
      this.safeZoneVisual.visible = true;
      this.safeZoneVisual.position.copy(def.safeZonePos).addScaledVector(def.safeZoneUp, 0.14);
      this.safeZoneVisual.quaternion.setFromUnitVectors(UP_Y, def.safeZoneUp);
    }
    this.syncBeacons();
    this.showToast(`Actividad iniciada: ${def.title}`);
    return true;
  }

  private cleanupObjects(id:string):void {
    this.onBeforeCleanup?.(id);
    this.enemies.removeByActivity(id);this.npcs.removeByActivity(id);
    for(const v of this.activeConvoy)this.vehicles.removeVehicleById(v.id);
    for(const vid of this.sceneVehicleIds)this.vehicles.removeVehicleById(vid);
    for(const pid of this.activePropIds)this.destructibles.removePropById(pid);
    if(this.activeFragileCargo)this.destructibles.removePropById(this.activeFragileCargo.id);
    this.activeConvoy=[];this.sceneVehicleIds=[];this.activePropIds=[];this.activeCivilian=null;this.activeFragileCargo=null;
    this.portStage=null;this.portObstruction=null;this.portCivilianLifted=false;
    this.safeZoneVisual.visible=false;this.facilityVisual.visible=false;
    for(const bg of this.beaconVisuals)bg.visible=false;
  }

  public abandonActive(notify=true):void {
    if(!this.activeId)return;
    this.cleanupObjects(this.activeId);this.activeId=null;
    if(notify)this.showToast('Actividad abandonada');
  }

  public getActiveTargetInfo(): { pos: THREE.Vector3; label: string; color: string } | null {
    if (!this.activeId) return null;
    const def = this.defs.find((d) => d.id === this.activeId);
    if (!def) return null;

    if (def.portIncident && this.portStage === 'approach') {
      return { pos: def.portIncident.contact, label: 'Patio de carga', color: '#f59e0b' };
    }
    if (def.portIncident && this.portStage === 'secure') {
      const threat = this.enemies.enemies.find(enemy => enemy.activityId === def.id && enemy.alive);
      if (threat) return { pos: threat.position, label: threat.name, color: '#ef4444' };
    }

    if (def.beaconCoords && this.beaconIndex < def.beaconCoords.length) {
      return {
        pos: def.beaconCoords[this.beaconIndex],
        label: `Baliza ${this.beaconIndex + 1}/${def.beaconCoords.length}`,
        color: '#38bdf8',
      };
    }
    if (this.activeCivilian && this.activeCivilian.state === 'need_help') {
      return { pos: this.activeCivilian.position, label: 'Rescatar civil [G]', color: '#f59e0b' };
    }
    if (this.activeCivilian && this.activeCivilian.state === 'carried' && def.safeZonePos) {
      return { pos: def.safeZonePos, label: 'Zona segura', color: '#22c55e' };
    }
    if (def.type === 'fragile_cargo' && def.safeZonePos) {
      return {
        pos: this.activeFragileCargo && !this.activeFragileCargo.isHeld ? this.activeFragileCargo.position : def.safeZonePos,
        label: this.activeFragileCargo?.isHeld ? 'Entregar carga frágil' : 'Recoger carga frágil [G]',
        color: '#38bdf8',
      };
    }
    if (def.type === 'convoy' && this.activeConvoy.length > 0) {
      return { pos: this.activeConvoy[0].position, label: 'Detener convoy', color: '#f59e0b' };
    }
    if (def.type === 'defend_facility' || def.type === 'contain_robot') {
      const alive = this.enemies.enemies.find((e) => e.activityId === def.id && e.alive);
      if (alive) return { pos: alive.position, label: alive.name, color: '#ef4444' };
    }
    return { pos: def.triggerPos, label: def.title, color: '#34d6b5' };
  }

  private toSummary(d: ActivityDef, status: 'available' | 'active' | 'completed'): ActivitySummary {
    let progressText: string | undefined;
    let description = d.description;
    let hint = d.hint;
    if (status === 'active') {
      if (d.portIncident) {
        if (this.portStage === 'approach') {
          progressText = '1/3 · Llegar';
          description = 'Acércate al patio. Puedes apartar la carga caída o llegar por el aire.';
          hint = 'Agarra o empuja la carga para abrir paso.';
        } else if (this.portStage === 'secure') {
          progressText = '2/3 · Asegurar';
          description = 'El robot y su dron impiden la evacuación. Neutraliza a ambos.';
          hint = 'Fija el objetivo o usa la carga caída como proyectil.';
        } else {
          progressText = '3/3 · Evacuar';
          description = 'Recoge al operario y deposítalo dentro del círculo verde.';
          hint = 'Aterriza antes de soltarlo en la zona segura.';
        }
      } else if (d.beaconCoords) progressText = `Balizas: ${this.beaconIndex}/${d.beaconCoords.length}`;
      else if (d.type === 'defend_facility') progressText = `Instalación: ${Math.round(this.facilityHp)}%`;
      else if (d.type === 'fragile_cargo' && this.activeFragileCargo) {
        progressText = `Integridad: ${this.activeFragileCargo.fragileIntegrity ?? 100}%`;
      }
    }
    return {
      id: d.id,
      cityId: d.cityId,
      type: d.type,
      title: d.title,
      description,
      hint,
      status,
      pos: [d.triggerPos.x, d.triggerPos.y, d.triggerPos.z],
      progressText,
    };
  }

  public getSummaries(): ActivitySummary[] {
    return this.defs.map((d) => {
      const status = this.activeId === d.id ? 'active' : this.available(d) ? 'available' : 'completed';
      return this.toSummary(d, status);
    });
  }

  public resetCompletedFlags(): void {
    this.abandonActive(false);
    this.completedIds.clear();
    this.cooldowns.clear();
  }

  public completeActiveForQa(): boolean {
    if (!this.activeId) return false;
    const def = this.defs.find((d) => d.id === this.activeId);
    if (!def) return false;
    this.finishActivity(def);
    return true;
  }

  private syncBeacons(): void {
    for (const bg of this.beaconVisuals) bg.visible = false;
    if (!this.activeId) return;
    const def = this.defs.find((d) => d.id === this.activeId);
    if (!def?.beaconCoords) return;
    def.beaconCoords.forEach((pt, idx) => {
      if (idx >= this.beaconIndex && idx < this.beaconVisuals.length) {
        const bg = this.beaconVisuals[idx];
        bg.visible = true;
        bg.position.copy(pt);
        const up = getUpAt(pt);
        _tmpQuat.setFromUnitVectors(UP_Y, up);
        bg.quaternion.copy(_tmpQuat);
      }
    });
  }

  private finishActivity(def:ActivityDef):void {
    const first=!this.completedIds.has(def.id);
    this.completedIds.add(def.id);
    if(def.repeatable)this.cooldowns.set(def.id,this.simTime+60);
    this.cleanupObjects(def.id);this.activeId=null;

    const kind =
      def.type === 'defend_facility' || def.type === 'contain_robot' || def.type === 'convoy'
        ? 'combat'
        : def.type === 'flight_circuit'
          ? 'challenge'
          : 'rescue';
    if(first)this.onReward?.(kind === 'challenge' ? 4 : 8, kind);
    this.sound.playObjectiveComplete(true);
    this.showToast(`¡Completado! ${def.title}`);
  }

  public update(dt: number, elapsed: number, playerPos: THREE.Vector3, holdingCivilian: NpcAgent | null): void {
    this.simTime=elapsed;
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastText = null;
    }

    for (const d of this.defs) {
      const m = this.triggerMarkers.get(d.id);
      if (!m) continue;
      const show = this.showEncounters && this.activeId === null && this.available(d) && d.triggerPos.distanceToSquared(playerPos)<800*800;
      m.visible = show;
      if (show) m.scale.setScalar(1 + Math.sin(elapsed * 3.2) * 0.08);
    }

    if (!this.activeId) return;
    const def = this.defs.find((d) => d.id === this.activeId);
    if (!def) return;

    if (this.safeZoneVisual.visible && def.safeZoneUp) {
      this.safeZoneVisual.quaternion.setFromUnitVectors(UP_Y, def.safeZoneUp);
      this.safeZoneVisual.rotateY(elapsed * 0.8);
    }

    if (def.portIncident) {
      this.updatePortIncident(def, playerPos, holdingCivilian);
    } else if (def.type === 'defend_facility' || def.type === 'contain_robot') {
      const anyAlive = this.enemies.enemies.some((e) => e.activityId === def.id && e.alive);
      if (!anyAlive) this.finishActivity(def);
    } else if (def.type === 'convoy') {
      let stoppedCount = 0;
      for (const trk of this.activeConvoy) {
        const isStoppedOrOff =
          trk.damageState === 'disabled' ||
          trk.mode === 'held' ||
          trk.mode === 'physics' ||
          trk.currentTrafficSpeed < 0.8;
        const prev = this.convoyHoldTimers.get(trk.id) ?? 0;
        const next = isStoppedOrOff ? prev + dt : 0;
        this.convoyHoldTimers.set(trk.id, next);
        if (trk.damageState === 'disabled' || trk.mode === 'held' || next >= 2.8) {
          stoppedCount++;
        }
      }
      if (stoppedCount >= this.activeConvoy.length && this.activeConvoy.length > 0) {
        this.finishActivity(def);
      }
    } else if (def.type === 'fragile_cargo' && def.safeZonePos && this.activeFragileCargo) {
      const cg = this.activeFragileCargo;
      if ((cg.fragileIntegrity ?? 100) <= 0) {
        this.showToast('¡La carga frágil se rompió! Reintenta cuando quieras.');
        this.abandonActive(false);
        return;
      }
      if (!cg.isHeld && cg.position.distanceTo(def.safeZonePos) < 7.5) {
        this.finishActivity(def);
      }
    } else if (def.beaconCoords) {
      const cur = def.beaconCoords[this.beaconIndex];
      if (cur && playerPos.distanceTo(cur) < 11.5) {
        this.beaconIndex++;
        if (this.beaconIndex >= def.beaconCoords.length) {
          this.finishActivity(def);
        } else {
          this.sound.playObjectiveComplete(false);
          this.showToast(`Baliza ${this.beaconIndex}/${def.beaconCoords.length}`);
          this.syncBeacons();
        }
      }
    } else if (def.safeZonePos && this.activeCivilian) {
      if (this.activeCivilian.position.distanceTo(def.safeZonePos) < 7.8 && holdingCivilian !== this.activeCivilian) {
        this.finishActivity(def);
      }
    }
  }

  private updatePortIncident(def: ActivityDef, playerPos: THREE.Vector3, holdingCivilian: NpcAgent | null): void {
    const incident = def.portIncident;
    if (!incident) return;
    if (this.portStage === 'approach') {
      const obstructionMoved = this.portObstruction &&
        this.portObstruction.position.distanceToSquared(this.portObstructionHome) > 16;
      const nearPatio = playerPos.distanceToSquared(incident.contact) < 16;
      if (!nearPatio && !(obstructionMoved && playerPos.distanceToSquared(incident.contact) < 14 ** 2)) return;
      this.portStage = 'secure';
      const robot = incident.robot.clone();
      robot.copy(this.collision.getSupportBelow(robot, getUpAt(robot), 0.35, 1.5).point);
      this.enemies.spawnEnemy(`${def.id}_robot`, def.cityId, 'robot_heavy', robot, def.id);
      this.enemies.spawnEnemy(`${def.id}_drone`, def.cityId, 'support_unit', incident.drone.clone(), def.id);
      this.showToast('Despeja el patio para evacuar al operario.');
      return;
    }
    if (this.portStage === 'secure') {
      if (this.enemies.enemies.some(enemy => enemy.activityId === def.id && enemy.alive)) return;
      this.portStage = 'rescue';
      const pos = incident.civilian.clone();
      const support = this.collision.getSupportBelow(pos, getUpAt(pos), 0.28, 1.5);
      this.activeCivilian = this.npcs.spawnRescueCivilian({
        id:`${def.id}_operario`, label:'Operario del puerto', cityId:def.cityId, regionId:def.regionId,
        pos:support.point, shirtHex:0xdba451, state:'need_help', activityId:def.id,
      });
      if (def.safeZonePos && def.safeZoneUp) {
        const safe = this.collision.getSupportBelow(def.safeZonePos, def.safeZoneUp, 0.25, 1.3).point;
        this.safeZoneVisual.visible = true;
        this.safeZoneVisual.position.copy(safe).addScaledVector(def.safeZoneUp, 0.07);
      }
      this.showToast('Patio asegurado. Lleva al operario a la zona verde.');
      return;
    }
    if (!this.activeCivilian || !def.safeZonePos) return;
    if (holdingCivilian === this.activeCivilian) this.portCivilianLifted = true;
    else if (this.portCivilianLifted && this.activeCivilian.position.distanceToSquared(def.safeZonePos) < 4.5 ** 2) {
      this.finishActivity(def);
    }
  }

  public getPortIncidentState() {
    const def = this.defs.find(activity => activity.id === PUERTO_ALERT_ID)!;
    return {
      phase:this.portStage, lifted:this.portCivilianLifted,
      trigger:def.triggerPos.toArray(), contact:def.portIncident!.contact.toArray(), safe:def.safeZonePos!.toArray(),
      playerTarget:this.activeId === def.id ? this.getActiveTargetInfo()?.pos.toArray() ?? null : null,
      civilian:this.activeCivilian?.position.toArray() ?? null,
    };
  }
}
