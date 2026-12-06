import * as THREE from 'three';
import { addInteriorFloors } from './interiorFloors';
import { addTreeGrates } from './treeGrates';
import { addCentralSideStreets, CENTRAL_LOW_BLOCKS } from './centralSideStreets';
import { fitStreetBay } from '../graphics/streetBay';
import { alignPromenadePavers, avenuePavement, INNER_ZEBRA } from '../graphics/avenuePavement';
import { makeFrontage, type FrontageStyle } from '../graphics/frontage';
import { getProceduralTextures } from '../graphics/textures';
import { CityId, ColliderTag, RegionId, SurfaceType } from '../types';
import { CollisionWorld } from './collision';
import { DestructibleSystem } from './destructibles';
import { RegionManager } from './regionManager';
import { buildColossusSites, buildRegionalColossusLandmarks } from './colossusSites';
import { addArenaGenerator } from './portableGenerator';
import { MapYard } from './mapYard';
import { addHarborCranes } from './harborCranes';
import { addHarborFreighter } from './harborFreighter';
import { buildCityDistricts, type CityDistrictReport } from './cityDistricts';
import { BuildingInteriors } from './buildingInteriors';
import { addCityStreetLife } from './cityStreetLife';
import { buildRockLandmarks } from './rockLandmarks';
import { buildUrbanExpansion, EXPANSION_CITY_IDS, type UrbanExpansionReport } from './urbanExpansion';
import { buildSuburbs, type SuburbanDistrict } from './suburbs';
import { LaserCutBuildings } from './laserCutBuildings';
import { neighborhoodVehicle } from '../graphics/trafficFleet';
import { VehicleSystem } from '../gameplay/vehicles';
import { NpcSystem } from '../gameplay/npcSystem';
import { EnemySystem } from '../gameplay/enemies';
import { buildHighways, groundedStreetTile, CENTRAL_AVENUE, PILOT_HIGHWAY } from './roads';
import type { HighwayProfile } from './roads';
import {
  PLANET_REGIONS,
  RegionDef,
  getRegionDef,
  footprintGround,
  placeOnSphere,
} from './planet';

export interface PolishCourseInfo {
  laneStart: { x: number; y: number; z: number };
  rampStart: { x: number; y: number; z: number };
  terraceTopPos: { x: number; y: number; z: number };
  corridorStart: { x: number; y: number; z: number };
  corridorCenter: { x: number; y: number; z: number };
  corridorRight: [number, number, number];
  corridorForward: [number, number, number];
  smallPad: { x: number; y: number; z: number };
  steelWallPos: { x: number; y: number; z: number };
}

export interface WorldRefs {
  spawnArenaPreset: (kind: 'car' | 'heavy_crate' | 'robot_heavy' | 'rival_flyer' | 'support_unit') => void;
  polishCourse: PolishCourseInfo;
  arenaSmallPadPos: THREE.Vector3;
  workshopYard: MapYard;
  highways: HighwayProfile[];
  cityDistricts: CityDistrictReport[];
  interiors: BuildingInteriors;
  urbanExpansion: UrbanExpansionReport[];
  laserCuts: LaserCutBuildings;
  suburbs: SuburbanDistrict[];
  centralAvenueMaterials: readonly THREE.MeshStandardMaterial[];
}

export function buildWorld(
  regions: RegionManager,
  collision: CollisionWorld,
  destructibles: DestructibleSystem,
  vehicles: VehicleSystem,
  npcs: NpcSystem,
  enemies: EnemySystem
): WorldRefs {
  const tex = getProceduralTextures();

  const matConcreteWarm = new THREE.MeshStandardMaterial({ map: tex.concreteWarm, roughness: 0.85 });
  const matConcreteDark = new THREE.MeshStandardMaterial({ map: tex.concreteDark, roughness: 0.9 });
  const matConcreteLight = new THREE.MeshStandardMaterial({ color: 0xdedad2, roughness: 0.84 });
  const matTerracotta = new THREE.MeshStandardMaterial({ color: 0xb78868, roughness: 0.82 });
  const matGlassBlue = new THREE.MeshStandardMaterial({ map: tex.glassFacadeBlue, color: 0xb6d7f0, roughness: 0.36, metalness: 0.25 });
  const matGlassTeal = new THREE.MeshStandardMaterial({ map: tex.glassFacadeWarm, color: 0xa2d0bd, roughness: 0.4, metalness: 0.22 });
  const matMarketWarm = new THREE.MeshStandardMaterial({ color: 0xd99b4e, roughness: 0.72 });
  const matAsphalt = new THREE.MeshStandardMaterial({ map: tex.asphaltRoad, roughness: 0.9 });
  const matSidewalk = new THREE.MeshStandardMaterial({ color: 0xc2beb6, roughness: 0.88 });
  const pavement = avenuePavement();
  const matHazard = new THREE.MeshStandardMaterial({ map: tex.hazardPad, roughness: 0.7 });
  const matCraneYellow = new THREE.MeshStandardMaterial({ color: 0xd99b26, roughness: 0.5 });
  const matRustSteel = new THREE.MeshStandardMaterial({ color: 0x56606b, roughness: 0.48, metalness: 0.55 });

  let colSeq = 0;
  const frontages = new Map<string, ReturnType<typeof makeFrontage>>();

  const makeRegionHelper = (regionId: RegionId) => {
    const reg: RegionDef = getRegionDef(regionId);
    const grp = regions.getRegion(regionId).group;
    const f = reg.frame;

    const addBox = (opts: {
      id?: string;
      lx: number;
      lyOffset: number;
      lz: number;
      w: number;
      h: number;
      d: number;
      localYaw?: number;
      mat: THREE.Material;
      surface: SurfaceType;
      isSolid?: boolean;
      isClimbableRoof?: boolean;
      tag?: ColliderTag;
      castShadow?: boolean;
    }) => {
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      placeOnSphere(f, opts.lx, opts.lyOffset + opts.h * 0.5, opts.lz, pos, quat, opts.localYaw ?? 0);

      if (opts.tag==='road' && regionId==='cumbre_alta') {
        groundedStreetTile(regions,regionId,opts.id??`${regionId}_b_${++colSeq}`,opts.lx,opts.lz,
          opts.w,opts.d,opts.localYaw??0,opts.lyOffset+opts.h,opts.mat);
        return pos;
      }
      if (opts.tag==='road' && (regionId==='puerto_delta' || regionId==='bazar_alba')) {
        // Port decks keep a horizontal berth. Lift only tiles that would penetrate
        // the shore, preserving the thickness, bollard alignment and original solid IDs.
        const [,high]=footprintGround(pos,quat,opts.w,opts.d);
        const adjustment=Math.max(0,high+.095-opts.h*.5);
        pos.addScaledVector(pos.clone().normalize(),adjustment);
      }

      const m = new THREE.Mesh(new THREE.BoxGeometry(opts.w, opts.h, opts.d), opts.mat);
      if (opts.mat === pavement.promenade) alignPromenadePavers(m.geometry, opts.lz, opts.lx < 0 ? -1 : 1);
      m.position.copy(pos);
      m.quaternion.copy(quat);
      m.castShadow = opts.castShadow ?? opts.h > 2.5;
      m.receiveShadow = true;
      grp.add(m);

      if (opts.isSolid !== false) {
        regions.addStaticCollider(
          regionId,
          CollisionWorld.makeOrientedBox({
            id: opts.id ?? `${regionId}_b_${++colSeq}`,
            center: pos,
            quat,
            hx: opts.w * 0.5,
            hy: opts.h * 0.5,
            hz: opts.d * 0.5,
            surface: opts.surface,
            isSolid: true,
            isClimbableRoof: opts.isClimbableRoof,
            tag: opts.tag ?? 'building',
          })
        );
      }
      return pos;
    };

    const addSkirtedBuilding = (
      lx: number,
      lz: number,
      w: number,
      d: number,
      h: number,
      mat: THREE.Material,
      baseOffset = 0,
      id?: string,
      frontageStyle?: FrontageStyle,
      entranceSide: 1|-1 = lx>0 ? -1 : 1,
      setback?: { row: number; width: number; depth: number; east: number; south: number },
    ) => {
      // Hollow shell: every section participates in the existing damage/save/streaming system.
      const buildingId = id ?? `${regionId}_shell_${++colSeq}`;
      const nx = Math.max(1, Math.ceil(w / 9)), nz = Math.max(1, Math.ceil(d / 9));
      const ny = Math.max(1, Math.ceil((h + 3.5) / 7));
      const groundPlan = {x: lx, z: lz, width: w, depth: d};
      const upperPlan = setback ? {x: lx+setback.east, z: lz+setback.south, width: setback.width, depth: setback.depth} : groundPlan;
      const hasShopBays = id?.startsWith('central_pasaje') ?? false;
      const streetRow = hasShopBays ? 7.45 : id?.startsWith('central_barrio_') || id?.includes('_manzana_') ? 6.82 : (h + 3.5) / ny;
      const upperRow = ny > 1 ? (h + 3.5 - streetRow) / (ny - 1) : streetRow;
      const base = baseOffset - 3.5;
      const style = frontageStyle ?? (mat === matTerracotta ? 'terracotta' : mat === matConcreteLight ? 'limestone' :
        mat === matConcreteWarm ? 'brick' : mat === matGlassBlue || mat === matGlassTeal ? 'slate' : undefined);
      const finishKey = style + '/' + streetRow.toFixed(3);
      let frontage = frontages.get(finishKey);
      if (style && !frontage) {
        frontage = makeFrontage(style, streetRow);
        frontages.set(finishKey, frontage);
      }
      const lot=new THREE.Vector3(),rotation=new THREE.Quaternion();
      placeOnSphere(f,lx,0,lz,lot,rotation);
      const [,high]=footprintGround(lot,rotation,w+.65,d+.65);
      const raise=Math.max(0,high+.095);
      lot.addScaledVector(lot.clone().normalize(),raise);
      const panel = (suffix: string, x: number, y: number, z: number, pw: number, ph: number, pd: number, faceMaterial = mat) => {
        const center=new THREE.Vector3(x-lx,y+ph*.5,z-lz).applyQuaternion(rotation).add(lot);
        destructibles.addWallModuleOnFrame(f,regionId,`${buildingId}_${suffix}`,reg.cityId,x,y,z,pw,ph,pd,
          0xd8cfc2,'reinforced_concrete',faceMaterial,{position:center,quaternion:rotation});
      };
      for (let row=0; row<ny; row++) {
        const dy = row === 0 ? streetRow : upperRow;
        const y = row === 0 ? base : base + streetRow + (row - 1) * upperRow;
        const plan = setback && row>=setback.row ? upperPlan : groundPlan;
        const dx=plan.width/nx, dz=plan.depth/nz;
        if (row===setback?.row) {
          panel('terrace_roof_0_0',lx,y-.36,lz,w+.24,.36,d+.24,frontage?.roof ?? mat);
        }
        const facade = (column: number, total: number, entrySide: boolean) => {
          if (!frontage) return mat;
          if (row > 0) return dy < 4.2 ? frontage.singleFloor : frontage.upper;
          if (regionId === 'nova_austral' && id?.includes('_manzana_')) return mat;
          if (!frontageStyle && regionId !== 'central') return mat;
          return entrySide && column === Math.floor(total / 2) ? frontage.door : frontage.display;
        };
        for (let col=0; col<nx; col++) {
          const x = plan.x-plan.width/2+(col+0.5)*dx;
          panel(`front_${row}_${col}`,x,y,plan.z-plan.depth/2,dx,dy,0.65,facade(col,nx,false));
          panel(`back_${row}_${col}`,x,y,plan.z+plan.depth/2,dx,dy,0.65,facade(col,nx,false));
        }
        for (let col=0; col<nz; col++) {
          const z = plan.z-plan.depth/2+(col+0.5)*dz;
          panel(`left_${row}_${col}`,plan.x-plan.width/2,y,z,0.65,dy,dz,facade(col,nz,entranceSide===-1));
          panel(`right_${row}_${col}`,plan.x+plan.width/2,y,z,0.65,dy,dz,facade(col,nz,entranceSide===1));
          const side = entranceSide;
          const faceId = `${buildingId}_${side < 0 ? 'left' : 'right'}_${row}_${col}`;
          const item = destructibles.items.get(faceId)!;
          const yaw = side * Math.PI / 2;
          const arcade = regionId==='central' && ((lx===-42 && lz===-20) || (lx===44 && lz===68));
          if (row===0 && arcade) {
            destructibles.facadeFittings.attach('arcade',item,yaw,3.34-dy/2,.32,dz/6.4);
          } else if (frontageStyle && row === 0 && (hasShopBays || col === Math.floor(nz/2))) {
            destructibles.facadeFittings.attach('canopy',item,yaw,3.5 + 2.94 - dy/2,.56,Math.min(1.4,dz/3.9));
          }
          if (frontage && row > 0 && (!arcade || row > 1) && (style === 'terracotta' || frontageStyle || regionId === 'cumbre_alta') &&
              (hasShopBays || (row+col)%2 === 0)) {
            destructibles.facadeFittings.attach('balcony',item,yaw,dy * (-.5 + 35/384),.325,Math.min(1.24,dz/6));
          }
          if (frontage && row === 0 && hasShopBays) {
            fitStreetBay(item.mesh, dz, dy, .65, side, col === Math.floor(nz / 2));
          }
        }
      }
      const dx=upperPlan.width/nx, dz=upperPlan.depth/nz;
      for (let x=0; x<nx; x++) for (let z=0; z<nz; z++)
        panel(`roof_${x}_${z}`,upperPlan.x-upperPlan.width/2+(x+.5)*dx,baseOffset+h-.5,
          upperPlan.z-upperPlan.depth/2+(z+.5)*dz,dx,.5,dz,frontage?.roof ?? mat);
      if (frontage && nx > 1 && nz > 1) {
        for (let z=0;z<nz;z+=Math.max(1,nz-1)) {
          const roof = destructibles.items.get(`${buildingId}_roof_0_${z}`)!;
          destructibles.facadeFittings.attach('plant',roof,0,.25,0);
        }
      }
      if (buildingId === 'torre_norte' || hasShopBays) {
        addInteriorFloors(destructibles,reg,buildingId,lx,baseOffset+raise,lz,w,d,h,matConcreteWarm);
      }
      const center = new THREE.Vector3();
      placeOnSphere(f,lx,baseOffset+raise+h/2,lz,center);
      return center;
    };

    return { reg, grp, frame: f, addBox, addSkirtedBuilding };
  };

  /** Builds a 2-loop connected pedestrian NavGraph + RoadGraph square inside any city */
  const buildCityDistrictNetwork = (
    regionId: RegionId,
    cityId: CityId,
    span = 68
  ) => {
    const f = getRegionDef(regionId).frame;
    // 4-corner road ring + center north-south street
    const rN = `${cityId}_rn`;
    const rE = `${cityId}_re`;
    const rS = `${cityId}_rs`;
    const rW = `${cityId}_rw`;
    const rC = `${cityId}_rc`;
    if (cityId === 'central') {
      // Two distinct lanes and curbside turning arcs, both inside the 20 m boulevard.
      const lane: Array<[string, number, number]> = [
        [rC, 3.3, -30], ['cen_east_through', 3.3, 34], [rS, 3.3, 93], ['cen_south_tip', 2.4, 97],
        ['cen_south_apex', 0, 99], ['cen_south_return', -2.5, 97], ['cen_south_turn', -3.3, 92],
        [rW, -3.3, 26], [rN, -3.3, -90], ['cen_north_tip', -2.4, -94],
        ['cen_north_apex', 0, -96], ['cen_north_return', 2.5, -94], ['cen_north_merge', 3.3, -90],
      ];
      for (const [id, x, z] of lane) vehicles.addRoadNodeOnFrame(f, regionId, cityId, id, x, 0.25, z);
      lane.forEach(([id], index) => vehicles.connectRoad(id, lane[(index + 1) % lane.length][0]));
      const deliveryBay = vehicles.addRoadNodeOnFrame(f, regionId, cityId, rE, 7.9, .25, 63);
      deliveryBay.parking = true;
      vehicles.connectRoad('cen_east_through', rE);
      vehicles.connectRoad(rE, rS);
    } else {
      vehicles.addRoadNodeOnFrame(f, regionId, cityId, rN, 0, 0.25, -span, `${cityId}_ix_n`);
      vehicles.addRoadNodeOnFrame(f, regionId, cityId, rE, span, 0.25, 0, `${cityId}_ix_e`);
      vehicles.addRoadNodeOnFrame(f, regionId, cityId, rS, 0, 0.25, span, `${cityId}_ix_s`);
      vehicles.addRoadNodeOnFrame(f, regionId, cityId, rW, -span, 0.25, 0, `${cityId}_ix_w`);
      vehicles.addRoadNodeOnFrame(f, regionId, cityId, rC, 0, 0.25, 0, `${cityId}_ix_c`);

      if (EXPANSION_CITY_IDS.some(id => id === cityId)) {
        // At the new cities the loop follows the four built sides of the block.
        const rim = [rN, rE, rS, rW];
        const corners = [[span, -span], [span, span], [-span, span], [-span, -span]];
        corners.forEach(([x, z], index) => {
          const corner = cityId + '_esquina_' + index;
          vehicles.addRoadNodeOnFrame(f, regionId, cityId, corner, x, .25, z);
          vehicles.connectRoad(rim[index], corner, true);
          vehicles.connectRoad(corner, rim[(index + 1) % 4], true);
        });
      } else {
        vehicles.connectRoad(rN, rE, true);
        vehicles.connectRoad(rE, rS, true);
        vehicles.connectRoad(rS, rW, true);
        vehicles.connectRoad(rW, rN, true);
      }
      vehicles.connectRoad(rN, rC, true);
      vehicles.connectRoad(rC, rS, true);
      vehicles.connectRoad(rW, rC, true);
      vehicles.connectRoad(rC, rE, true);

    }

    // Pedestrian sidewalk network with 2 distinct routes between districts so obstacle rerouting always works!
    const hHome = `${cityId}_nav_home`;
    const hWork = `${cityId}_nav_work`;
    const hShop = `${cityId}_nav_shop`;
    const hPark = `${cityId}_nav_park`;
    const hStop = `${cityId}_nav_stop`;
    const hEmerg = `${cityId}_nav_emerg`;
    const swN = `${cityId}_nav_swn`;
    const swS = `${cityId}_nav_sws`;
    const swE = `${cityId}_nav_swe`;
    const swW = `${cityId}_nav_sww`;

    npcs.addNavNodeOnFrame(f, regionId, cityId, hHome, 'home', 14, 0.25, 42, rS);
    npcs.addNavNodeOnFrame(f, regionId, cityId, hWork, 'work', -14, 0.25, -42, rN);
    npcs.addNavNodeOnFrame(f, regionId, cityId, hShop, 'shop', 14, 0.25, -18, rE);
    npcs.addNavNodeOnFrame(f, regionId, cityId, hPark, 'park', -14, 0.25, 18, rW);
    npcs.addNavNodeOnFrame(f, regionId, cityId, hStop, 'bus_stop', 12, 0.25, 8, rC);
    npcs.addNavNodeOnFrame(f, regionId, cityId, hEmerg, 'emergency_base', -26, 0.25, -6, rW);

    const crossingZ = cityId === 'central' ? (INNER_ZEBRA.start + INNER_ZEBRA.end) / 2 : 36;
    const connectCrosswalk = (center: string, z: number, east: string, west: string, road: string) => {
      npcs.addNavNodeOnFrame(f, regionId, cityId, center, 'crosswalk', 0, .25, z, road);
      for (const [side, destination] of [[1, east], [-1, west]] as const) {
        let approach = destination;
        if (cityId === 'central') {
          approach = `${center}_${side > 0 ? 'east' : 'west'}`;
          npcs.addNavNodeOnFrame(f, regionId, cityId, approach, 'sidewalk', side * (CENTRAL_AVENUE.width / 2 + 4), .25, z);
          npcs.connectNav(destination, approach);
        }
        npcs.connectNav(approach, center);
      }
    };
    npcs.addNavNodeOnFrame(f, regionId, cityId, swE, 'sidewalk', 24, 0.25, 14, rE);
    npcs.addNavNodeOnFrame(f, regionId, cityId, swW, 'sidewalk', -24, 0.25, -14, rW);

    // Connect two independent sidewalk loops
    npcs.connectNav(hHome, hStop, true);
    npcs.connectNav(hStop, hShop, true);
    connectCrosswalk(swN, -crossingZ, hShop, hWork, rN);
    connectCrosswalk(swS, crossingZ, hHome, hPark, rS);
    npcs.connectNav(hPark, hEmerg, true);
    npcs.connectNav(hEmerg, swW, true);
    npcs.connectNav(swW, hWork, true);

    npcs.connectNav(hHome, swE, true);
    npcs.connectNav(swE, hShop, true);
    if (cityId !== 'central') npcs.connectNav(hShop, hPark, true);

    npcs.addActivitySpot(hShop, cityId, 'comercio', 3);
    npcs.addActivitySpot(hPark, cityId, 'conversar', 4);
    npcs.addActivitySpot(hStop, cityId, 'esperar', 3);
    npcs.addActivitySpot(hWork, cityId, 'trabajo', 4);
    npcs.addActivitySpot(hEmerg, cityId, 'emergencia', 2);

    return { rN, rE, rS, rW, rC, hHome, hWork, hShop, hPark, hStop, hEmerg };
  };

  // ============================================================================
  // 1. CENTRAL — Vertical Metropolis (Financial, Commercial, Residential)
  // ============================================================================
  {
    const h = makeRegionHelper('central');
    const avenue = CENTRAL_AVENUE;
    for (let z = -avenue.endTileZ; z <= avenue.endTileZ; z += avenue.step) {
      h.addBox({ lx: 0, lyOffset: avenue.base, lz: z, w: avenue.width, h: avenue.thickness, d: avenue.depth, mat: pavement.lanes(z, true), surface: 'asphalt', tag: 'road' });
      // At junctions, break each sidewalk tile at the two kerbs of the cross street.
      const cuts = [z - 18, ...[-59, -41, 41, 59].filter(edge => Math.abs(edge - z) < 18), z + 18];
      for (const side of [-1, 1]) {
        for (let part = 1; part < cuts.length; part++) {
          const at = (cuts[part - 1] + cuts[part]) / 2;
          const junction = Math.abs(Math.abs(at) - 50) < 9;
          // Preserve the original autogenerated ID sequence for older world saves.
          const id = part === 1 ? undefined : `central_b_acera_${side}_${z}_${part}`;
          h.addBox({ id, lx: side * 16.5, lyOffset: .04, lz: at, w: 13.15, h: junction ? .14 : .24,
            d: cuts[part] - cuts[part-1] + .05, localYaw: side < 0 ? Math.PI : 0,
            mat: junction ? pavement.unmarked : pavement.promenade, surface: junction ? 'asphalt' : 'concrete', tag: 'road' });
        }
      }
    }
    for (let x = -140; x <= 140; x += 35) {
      if (Math.abs(x) < 12) continue;
      const inner = Math.max(23, Math.abs(x) - 18), outer = Math.abs(x) + 18;
      for (const z of [-50, 50]) {
        groundedStreetTile(regions,'central',`central_b_${++colSeq}`,Math.sign(x)*(inner+outer)/2,z,18,outer-inner,Math.PI/2,
          .185,pavement.lanes(x,false));
      }
    }

    // Torre Norte & Financial Towers
    h.addSkirtedBuilding(-88, -128, 30, 26, 68, matGlassBlue, 0, 'torre_norte');
    h.addSkirtedBuilding(-42, -92, 26, 26, 56, matGlassBlue, 0, undefined, undefined, 1,
      {row: 3, width: 16, depth: 23, east: -4.2, south: .8});
    h.addSkirtedBuilding(42, -92, 26, 26, 60, matGlassTeal, 0, undefined, undefined, -1,
      {row: 6, width: 21, depth: 16, east: -1.7, south: -4.1});
    // Commercial Plaza buildings
    h.addSkirtedBuilding(42, -20, 24, 26, 28, matConcreteWarm, 0, undefined, 'brick', -1,
      {row: 2, width: 16, depth: 19, east: 3.4, south: -2.6});
    h.addSkirtedBuilding(-42, -20, 24, 24, 24, matConcreteLight, 0, undefined, 'limestone');
    // Residential District south
    h.addSkirtedBuilding(44, 68, 26, 26, 36, matTerracotta, 0, undefined, 'terracotta', -1,
      {row: 3, width: 15, depth: 22, east: 4.8, south: -1.3});
    h.addSkirtedBuilding(-44, 68, 26, 26, 34, matTerracotta, 0, undefined, 'slate', 1,
      {row: 2, width: 22, depth: 14, east: -1.3, south: 5.3});

    // Two street-facing shop houses frame the first crossing. Their individual
    // bays use the same hollow wall modules, IDs and damage model as the block.
    h.addSkirtedBuilding(33.8, 17.4, 15, 18, 12.5, matConcreteWarm, 0, 'central_pasaje_libreria', 'limestone');
    h.addSkirtedBuilding(-37.4, 18.5, 20, 20, 19.2, matTerracotta, 0, 'central_pasaje_mercado', 'brick');
    // The service alley between the retail blocks leads to a second urban frontage.
    h.addSkirtedBuilding(-73, 1, 18, 32, 16.5, matTerracotta, 0, 'central_casa_del_patio', 'terracotta');
    h.addSkirtedBuilding(70, 2.5, 18, 29, 22.5, matConcreteDark, 0, 'central_archivo', 'slate');
    addCentralSideStreets(regions,pavement.unmarked,pavement.sidewalk,matAsphalt);
    for(const [name,x,z,width,depth,height,style,entrance] of CENTRAL_LOW_BLOCKS) {
      h.addSkirtedBuilding(x,z,width,depth,height,matConcreteWarm,0,'central_barrio_'+name,style,entrance);
    }
    for (const plot of [
      { x: 24.9, z: 17.4, w: 4.1, d: 24 }, { x: -26.1, z: 18.5, w: 6.4, d: 25 },
      { x: 27, z: -20, w: 8.2, d: 29 }, { x: -27, z: -20, w: 8.2, d: 27 },
      { x: 27.6, z: 69.7, w: 9.5, d: 22 }, { x: -27.6, z: 69.7, w: 9.5, d: 22 },
      { x: -43.4, z: .35, w: 41.2, d: 14.3 }, { x: 42, z: .7, w: 38.6, d: 12.8 },
    ]) {
      h.addBox({ id: `central_b_soportal_${plot.x}_${plot.z}`, lx: plot.x, lz: plot.z, lyOffset: .03,
        w: plot.w, d: plot.d, h: .23, mat: pavement.sidewalk, surface:'concrete', tag:'road' });
    }

    // Central Crane
    h.addBox({ lx: 72, lyOffset: 0, lz: -58, w: 3.2, h: 82, d: 3.2, mat: matCraneYellow, surface: 'metal', tag: 'building' });
    h.addBox({ lx: 56, lyOffset: 82, lz: -58, w: 48, h: 2.2, d: 2.2, mat: matCraneYellow, surface: 'metal', tag: 'building' });

    // Destructible walls (reinforced concrete + wood), trees, street props & crates
    destructibles.addWallModuleOnFrame(h.frame, 'central', 'cen_wall_1', 'central', 58.0, 0.24, -64.5, 5.2, 4.6, 0.9, 0xd8cfc2, 'reinforced_concrete');
    destructibles.addWallModuleOnFrame(h.frame, 'central', 'cen_wall_2', 'central', 63.2, 0.24, -64.5, 5.2, 4.6, 0.9, 0xd8cfc2, 'reinforced_concrete');
    destructibles.addWallModuleOnFrame(h.frame, 'central', 'cen_wall_3', 'central', 68.4, 0.24, -64.5, 5.2, 4.6, 0.9, 0xd8cfc2, 'light_wood');

    // Keep the original alternating IDs while following each sidewalk's doors, benches and crossings.
    const treeLocations = [
      [-15.9, 116], [15.1, 108], [-15.0, 87], [16.0, 77], [-15.8, 24], [15.4, 31],
      [-15.2, 6], [15.0, -4], [-15.7, -26], [15.9, -30], [-15.2, -79], [15.2, -72],
      [-16.0, -102], [15.8, -113],
    ];
    const planted = treeLocations.map(([x,z], i) => ({
      x, z, radius: destructibles.addTreeOnFrame(h.frame, 'central', `tree_cen_${i}`, 'central', x, .24, z),
    }));
    addTreeGrates(regions.getRegion('central'), planted);
    destructibles.addStreetPropOnFrame(h.frame, 'central', 'prop_cen_bench1', 'central', 'bench', 20.5, 0.24, 34.4, Math.PI * 0.5);
    destructibles.addStreetPropOnFrame(h.frame, 'central', 'prop_cen_sign1', 'central', 'sign', 12.5, 0.24, 62, 0);
    destructibles.addSharedPropOnFrame(h.frame, 'central', { id: 'cen_crate_light', label: 'Caja ligera', kind: 'crate', cityId: 'central', lx: 24, lyOffset: 0.24, lz: 36, mass: 0.5, permanent: true });
    destructibles.addSharedPropOnFrame(h.frame, 'central', { id: 'cen_crate_heavy', label: 'Contenedor pesado', kind: 'crate', cityId: 'central', lx: -20, lyOffset: 0.24, lz: -40, mass: 3.0, permanent: true });

    const net = buildCityDistrictNetwork('central', 'central', 64);

    npcs.addNavNodeOnFrame(h.frame, 'central', 'central', 'cen_courier_door', 'home', 14, .25, 22);
    npcs.connectNav('cen_courier_door', net.hStop, true);

    // Residents enter the boulevard at their homes or the delivery van.
    vehicles.spawnVehicleOnFrame(h.frame, 'central', { id: 'traf_central_ave_0', label: 'Sedán urbano', cityId: 'central', variant: 'sedan', lx: 3.3, lyOffset: 0.24, lz: 69, localYaw: 0, colorHex: 0x2c4b6e, mode: 'traffic', startNodeId: 'cen_east_through' });
    vehicles.spawnVehicleOnFrame(h.frame, 'central', { id: 'traf_central_ave_1', label: 'SUV metropolitano', cityId: 'central', variant: 'suv', lx: -3.3, lyOffset: 0.24, lz: -37, localYaw: Math.PI, colorHex: 0x3a5e4d, mode: 'traffic', startNodeId: net.rW });
    vehicles.spawnVehicleOnFrame(h.frame, 'central', { id: 'cen_driver_van', label: 'Furgoneta de reparto', cityId: 'central', variant: 'van', lx: 7.7, lyOffset: 0.24, lz: 22, localYaw: 0, colorHex: 0xd99b26, mode: 'stopped', startNodeId: net.rC });

    npcs.spawnPersistentNpc({ id: 'npc_cen_ped_1', name: 'Lucía Navarro', cityId: 'central', regionId: 'central', role: 'trabajador', homeNodeId: net.hHome, workNodeId: net.hWork, errandNodeIds: [net.hShop, net.hStop], parkNodeId: net.hPark, transportMode: 'pie', shirtHex: 0x4c6882, scheduleOffsetH: 0 });
    npcs.spawnPersistentNpc({ id: 'npc_cen_drv_1', name: 'Mateo Solís', cityId: 'central', regionId: 'central', role: 'repartidor', homeNodeId: 'cen_courier_door', workNodeId: net.hShop, errandNodeIds: [net.hWork, net.hStop], parkNodeId: net.hPark, transportMode: 'vehiculo', assignedVehicleId: 'cen_driver_van', shirtHex: 0xc28a3d, scheduleOffsetH: 0.3 });
    npcs.spawnPersistentNpc({ id: 'npc_cen_mer_1', name: 'Elena Rivas', cityId: 'central', regionId: 'central', role: 'comerciante', homeNodeId: net.hHome, workNodeId: net.hShop, errandNodeIds: [net.hStop], parkNodeId: net.hPark, shirtHex: 0x875447, scheduleOffsetH: -0.4 });
    npcs.spawnPersistentNpc({ id: 'npc_cen_stu_1', name: 'Tomás Méndez', cityId: 'central', regionId: 'central', role: 'estudiante', homeNodeId: net.hHome, workNodeId: net.hPark, errandNodeIds: [net.hShop, net.hWork], parkNodeId: net.hPark, shirtHex: 0x5c5368, scheduleOffsetH: 0.5 });
    npcs.spawnPersistentNpc({ id: 'npc_cen_emg_1', name: 'Cap. Vega', cityId: 'central', regionId: 'central', role: 'emergencias', homeNodeId: net.hEmerg, workNodeId: net.hEmerg, errandNodeIds: [net.hStop], parkNodeId: net.hPark, shirtHex: 0xc9423a, scheduleOffsetH: 0 });
  }

  // ============================================================================
  // 2. FORJA SUR — Industrial City
  // ============================================================================
  {
    const h = makeRegionHelper('forja_sur');
    for (let z = -105; z <= 105; z += 35) {
      h.addBox({ lx: 0, lyOffset: 0.04, lz: z, w: 18, h: 0.14, d: 36, mat: matAsphalt, surface: 'asphalt', tag: 'road' });
      h.addBox({ lx: -16, lyOffset: 0.04, lz: z, w: 10, h: 0.22, d: 36, mat: matSidewalk, surface: 'concrete', tag: 'road' });
      h.addBox({ lx: 16, lyOffset: 0.04, lz: z, w: 10, h: 0.22, d: 36, mat: matSidewalk, surface: 'concrete', tag: 'road' });
    }
    h.addSkirtedBuilding(-45, -55, 34, 24, 16, matRustSteel);
    h.addSkirtedBuilding(48, -50, 32, 26, 18, matConcreteDark);
    h.addSkirtedBuilding(44, 58, 28, 22, 14, matTerracotta); // Residential obrero
    // Twin factory chimneys
    h.addBox({ lx: -56, lyOffset: 16, lz: -55, w: 3.4, h: 24, d: 3.4, mat: matConcreteDark, surface: 'concrete', tag: 'building' });
    h.addBox({ lx: -40, lyOffset: 16, lz: -55, w: 3.4, h: 24, d: 3.4, mat: matConcreteDark, surface: 'concrete', tag: 'building' });

    destructibles.addCollapsibleBuildingOnFrame(h.frame, 'forja_sur', 'forja_depot_1', 'forja_sur', 28, 0.24, 8, 14, 12, 7.0);
    destructibles.addCollapsibleBuildingOnFrame(h.frame, 'forja_sur', 'forja_depot_2', 'forja_sur', -35, 0.24, 15, 13, 11, 6.8);
    destructibles.addWallModuleOnFrame(h.frame, 'forja_sur', 'forja_wall_wood', 'forja_sur', -16, 0.24, -18, 0.9, 5.0, 5.0, 0x8b623e, 'light_wood');
    destructibles.addWallModuleOnFrame(h.frame, 'forja_sur', 'forja_wall_conc', 'forja_sur', -16, 0.24, -24, 0.9, 5.0, 5.0, 0xd8cfc2, 'reinforced_concrete');
    destructibles.addWallModuleOnFrame(h.frame, 'forja_sur', 'forja_wall_steel', 'forja_sur', -16, 0.24, -30, 0.9, 5.0, 5.0, 0x52606d, 'heavy_steel');
    destructibles.addSharedPropOnFrame(h.frame, 'forja_sur', { id: 'forja_wt_heavy', label: 'Bloque industrial pesado', kind: 'crate', cityId: 'forja_sur', lx: -4, lyOffset: 0.24, lz: -28, mass: 3.4, permanent: true });

    const net = buildCityDistrictNetwork('forja_sur', 'forja_sur', 56);
    vehicles.spawnVehicleOnFrame(h.frame, 'forja_sur', { id: 'traf_forja_truck', label: 'Camión de carga', cityId: 'forja_sur', variant: 'truck', lx: 3.8, lyOffset: 0.24, lz: 20, localYaw: 0, colorHex: 0x8a3a32, mode: 'traffic', startNodeId: net.rC });
    npcs.spawnPersistentNpc({ id: 'npc_forja_1', name: 'Carlos Ibáñez', cityId: 'forja_sur', regionId: 'forja_sur', role: 'trabajador', homeNodeId: net.hHome, workNodeId: net.hWork, errandNodeIds: [net.hShop], parkNodeId: net.hPark, shirtHex: 0xe88b48 });
    npcs.spawnPersistentNpc({ id: 'npc_forja_2', name: 'Rosa Pineda', cityId: 'forja_sur', regionId: 'forja_sur', role: 'repartidor', homeNodeId: net.hHome, workNodeId: net.hShop, errandNodeIds: [net.hWork], parkNodeId: net.hPark, shirtHex: 0x3b4c42, scheduleOffsetH: 0.4 });
    npcs.spawnPersistentNpc({ id: 'npc_forja_emg', name: 'Téc. Marín', cityId: 'forja_sur', regionId: 'forja_sur', role: 'emergencias', homeNodeId: net.hEmerg, workNodeId: net.hEmerg, errandNodeIds: [net.hStop], parkNodeId: net.hPark, shirtHex: 0xc9423a });
  }

  // ============================================================================
  // 3. CUMBRE ALTA — Mountain City (Bridges, Passable Tunnel, Slopes)
  // ============================================================================
  {
    const h = makeRegionHelper('cumbre_alta');
    for (let z = -105; z <= 105; z += 35) {
      h.addBox({ lx: 0, lyOffset: 0.04, lz: z, w: 18, h: 0.14, d: 36, mat: matAsphalt, surface: 'asphalt', tag: 'road' });
    }
    // Passable tunnel walls + roof
    h.addBox({ lx: -10.5, lyOffset: 0, lz: 84, w: 3.2, h: 10, d: 46, mat: matConcreteDark, surface: 'concrete', tag: 'building' });
    h.addBox({ lx: 10.5, lyOffset: 0, lz: 84, w: 3.2, h: 10, d: 46, mat: matConcreteDark, surface: 'concrete', tag: 'building' });
    h.addBox({ lx: 0, lyOffset: 9.8, lz: 84, w: 24.2, h: 4.4, d: 46, mat: matConcreteWarm, surface: 'concrete', isClimbableRoof: true, tag: 'building' });
    // Cumbre Arch
    h.addBox({ lx: -14, lyOffset: 14, lz: 118, w: 3.5, h: 20, d: 4.5, mat: matConcreteLight, surface: 'concrete', tag: 'building' });
    h.addBox({ lx: 14, lyOffset: 14, lz: 118, w: 3.5, h: 20, d: 4.5, mat: matConcreteLight, surface: 'concrete', tag: 'building' });
    h.addBox({ id: 'cumbre_arch_top', lx: 0, lyOffset: 33.5, lz: 118, w: 33, h: 3.5, d: 5.0, mat: matConcreteLight, surface: 'concrete', isClimbableRoof: true, tag: 'building' });

    h.addSkirtedBuilding(-36, -48, 24, 24, 30, matTerracotta);
    h.addSkirtedBuilding(36, -48, 24, 24, 36, matConcreteLight);
    h.addSkirtedBuilding(-38, 36, 24, 22, 26, matTerracotta);

    destructibles.addWallModuleOnFrame(h.frame, 'cumbre_alta', 'cum_wall_1', 'cumbre_alta', -20, 0.14, -75, 5.2, 4.4, 0.9, 0xd4b698, 'reinforced_concrete');
    for (const [key, x, z] of [[-75,-14,-82],[-45,-18,-51],[-15,-16,-21],[15,-20,13],[45,-15,51]]) {
      destructibles.addTreeOnFrame(h.frame, 'cumbre_alta', `tree_cum_${key}`, 'cumbre_alta', x, 0.14, z, 1.0, false);
    }

    const net = buildCityDistrictNetwork('cumbre_alta', 'cumbre_alta', 56);
    vehicles.spawnVehicleOnFrame(h.frame, 'cumbre_alta', { id: 'traf_cumbre_suv', label: 'Todoterreno de montaña', cityId: 'cumbre_alta', variant: 'suv', lx: 4, lyOffset: 0.2, lz: 10, localYaw: Math.PI, colorHex: 0xf0b84c, mode: 'traffic', startNodeId: net.rC });
    npcs.spawnPersistentNpc({ id: 'npc_cum_1', name: 'Nuria Castro', cityId: 'cumbre_alta', regionId: 'cumbre_alta', role: 'comerciante', homeNodeId: net.hHome, workNodeId: net.hShop, errandNodeIds: [net.hPark], parkNodeId: net.hPark, shirtHex: 0xf0b84c });
    npcs.spawnPersistentNpc({ id: 'npc_cum_2', name: 'Sergio León', cityId: 'cumbre_alta', regionId: 'cumbre_alta', role: 'visitante', homeNodeId: net.hHome, workNodeId: net.hPark, errandNodeIds: [net.hShop], parkNodeId: net.hPark, shirtHex: 0x4c6882, scheduleOffsetH: 0.5 });
  }

  // ============================================================================
  // 4. PUERTO DELTA — Harbor City (Bay, Piers, Cranes, Landable Cargo Ships)
  // ============================================================================
  {
    const h = makeRegionHelper('puerto_delta');
    for (let x = -70; x <= 70; x += 35) {
      h.addBox({ lx: x, lyOffset: 0.06, lz: 8, w: 36, h: 0.4, d: 24, mat: matSidewalk, surface: 'concrete', tag: 'road' });
    }
    // Pier jutting into bay (negative local Z goes toward bay)
    const pierCenter=h.addBox({ lx: 0, lyOffset: -1.0, lz: -36, w: 58, h: 2.2, d: 52, mat: matConcreteDark, surface: 'concrete', isClimbableRoof: true, tag: 'road' });
    addHarborCranes(regions,pierCenter,()=>`puerto_delta_b_${++colSeq}`);
    addHarborFreighter(regions, 'norte', -32, -96, 0x435c68);
    addHarborFreighter(regions, 'sur', 36, -112, 0x804d47);
    h.addSkirtedBuilding(48, 38, 28, 20, 22, matGlassTeal);

    destructibles.addWallModuleOnFrame(h.frame, 'puerto_delta', 'pue_wall_1', 'puerto_delta', 28, 0.25, 4, 5.2, 4.2, 0.9, 0xe0dad0, 'reinforced_concrete');
    for (const [key, x, z] of [[-56,-61,18.3],[-28,-38,17.1],[0,-9,18.4],[28,31,16.9],[56,49,17.6]]) {
      destructibles.addTreeOnFrame(h.frame, 'puerto_delta', `tree_pue_${key}`, 'puerto_delta', x, 0.25, z, 1.0, true);
    }

    const net = buildCityDistrictNetwork('puerto_delta', 'puerto_delta', 48);
    vehicles.spawnVehicleOnFrame(h.frame, 'puerto_delta', { id: 'traf_puerto_pick', label: 'Camioneta portuaria', cityId: 'puerto_delta', variant: 'pickup', lx: 0, lyOffset: 0.3, lz: 8, localYaw: Math.PI * 0.5, colorHex: 0x4ea8de, mode: 'traffic', startNodeId: net.rC });
    npcs.spawnPersistentNpc({ id: 'npc_pue_1', name: 'Andrés Morales', cityId: 'puerto_delta', regionId: 'puerto_delta', role: 'trabajador', homeNodeId: net.hHome, workNodeId: net.hWork, errandNodeIds: [net.hShop], parkNodeId: net.hPark, shirtHex: 0x4ea8de });
    npcs.spawnPersistentNpc({ id: 'npc_pue_2', name: 'Clara Fuentes', cityId: 'puerto_delta', regionId: 'puerto_delta', role: 'comerciante', homeNodeId: net.hHome, workNodeId: net.hShop, errandNodeIds: [net.hStop], parkNodeId: net.hPark, shirtHex: 0xd4cfc4 });

    // A loop along the outer sidewalk keeps foot traffic clear of the loading court,
    // the bollards and the incident's safe zone.
    const portId = 'puerto_delta';
    const promenade = 'pue_promenade';
    const [south, stall, lookout, north] = [
      npcs.addNavNodeOnFrame(h.frame, portId, portId, `${promenade}_south`, 'home', 81, 0.40, 3.2),
      npcs.addNavNodeOnFrame(h.frame, portId, portId, `${promenade}_stall`, 'shop', 85, 0.40, 3.2),
      npcs.addNavNodeOnFrame(h.frame, portId, portId, `${promenade}_lookout`, 'park', 85, 0.40, 15.5),
      npcs.addNavNodeOnFrame(h.frame, portId, portId, `${promenade}_north`, 'work', 81, 0.40, 15.5),
    ].map(node => node.id);
    npcs.connectNav(south, stall);
    npcs.connectNav(stall, lookout);
    npcs.connectNav(lookout, north);
    npcs.connectNav(north, south);
    npcs.addActivitySpot(lookout, portId, 'conversar');
    npcs.spawnPersistentNpc({
      id: 'npc_pue_promenade_worker', name: 'Inés Vidal', cityId: portId, regionId: portId,
      role: 'trabajador', homeNodeId: south, workNodeId: north, errandNodeIds: [stall],
      parkNodeId: lookout, scheduleOffsetH: -1.5, shirtHex: 0xda9953,
    });
    npcs.spawnPersistentNpc({
      id: 'npc_pue_promenade_vendor', name: 'Eva Latorre', cityId: portId, regionId: portId,
      role: 'comerciante', homeNodeId: lookout, workNodeId: stall, errandNodeIds: [north],
      parkNodeId: south, scheduleOffsetH: 0.5, shirtHex: 0x488d80,
    });
    npcs.spawnPersistentNpc({
      id: 'npc_pue_promenade_visitor', name: 'Nico Leal', cityId: portId, regionId: portId,
      role: 'visitante', homeNodeId: north, workNodeId: lookout, errandNodeIds: [south, stall],
      parkNodeId: lookout, scheduleOffsetH: 3, shirtHex: 0x825f9b,
    });
  }

  // ============================================================================
  // 5. VÉRTICE NORTE (NUEVA CIUDAD) — University & Tech Hub near North Pole
  // ============================================================================
  {
    const h = makeRegionHelper('vertice_norte');
    // Radial campus plaza & polar boulevard
    for (let z = -105; z <= 105; z += 35) {
      h.addBox({ lx: 0, lyOffset: 0.04, lz: z, w: 18, h: 0.14, d: 36, mat: matAsphalt, surface: 'asphalt', tag: 'road' });
    }
    for (let x = -70; x <= 70; x += 35) {
      h.addBox({ lx: x, lyOffset: 0.04, lz: 0, w: 36, h: 0.14, d: 18, mat: matAsphalt, surface: 'asphalt', tag: 'road' });
    }
    // The skybridge meets the full floor plates below the two different terraces.
    h.addSkirtedBuilding(-34, -22, 22, 22, 37, matGlassBlue, 0, undefined, 'slate', 1,
      {row: 4, width: 14.6, depth: 17, east: -3.1, south: -1.8});
    h.addSkirtedBuilding(34, -22, 22, 22, 32, matGlassTeal, 0, undefined, 'limestone', -1,
      {row: 4, width: 17.8, depth: 13.8, east: 1.8, south: 3.1});
    h.addBox({ lx: 0, lyOffset: 18, lz: -22, w: 48, h: 3.4, d: 8, mat: matConcreteLight, surface: 'concrete', isClimbableRoof: true, tag: 'building' });
    h.addSkirtedBuilding(-46, 38, 24, 24, 16, matConcreteLight, 0, undefined, 'limestone', 1,
      {row: 2, width: 14.8, depth: 20.4, east: -4.1, south: .9});
    h.addSkirtedBuilding(46, 38, 24, 24, 12, matConcreteWarm, 0, undefined, 'brick', -1);
    // Student dorms & commercial plaza
    h.addSkirtedBuilding(-46, -68, 26, 20, 26, matTerracotta);
    h.addSkirtedBuilding(46, -68, 26, 20, 24, matConcreteWarm);

    destructibles.addWallModuleOnFrame(h.frame, 'vertice_norte', 'ver_wall_1', 'vertice_norte', 20, 0.25, -48, 5.2, 4.4, 0.9, 0x60a5fa, 'reinforced_concrete');
    for (const [key, x, z] of [[-2,-38,18],[-1,-19,24],[1,17,15],[2,32,20]]) {
      destructibles.addTreeOnFrame(h.frame, 'vertice_norte', `tree_ver_${key}`, 'vertice_norte', x, 0.25, z, 1.0, false);
    }

    const net = buildCityDistrictNetwork('vertice_norte', 'vertice_norte', 58);
    vehicles.spawnVehicleOnFrame(h.frame, 'vertice_norte', { id: 'traf_ver_sedan', label: 'Vehículo universitario', cityId: 'vertice_norte', variant: 'sedan', lx: 4, lyOffset: 0.25, lz: 18, localYaw: Math.PI, colorHex: 0x60a5fa, mode: 'traffic', startNodeId: net.rC });
    npcs.spawnPersistentNpc({ id: 'npc_ver_stu1', name: 'Sofía Lin', cityId: 'vertice_norte', regionId: 'vertice_norte', role: 'estudiante', homeNodeId: net.hHome, workNodeId: net.hWork, errandNodeIds: [net.hShop, net.hPark], parkNodeId: net.hPark, shirtHex: 0x60a5fa });
    npcs.spawnPersistentNpc({ id: 'npc_ver_wrk1', name: 'Dr. Ortega', cityId: 'vertice_norte', regionId: 'vertice_norte', role: 'trabajador', homeNodeId: net.hHome, workNodeId: net.hWork, errandNodeIds: [net.hStop], parkNodeId: net.hPark, shirtHex: 0xd4cfc4, scheduleOffsetH: 0.4 });
    npcs.spawnPersistentNpc({ id: 'npc_ver_emg1', name: 'Of. Salas', cityId: 'vertice_norte', regionId: 'vertice_norte', role: 'emergencias', homeNodeId: net.hEmerg, workNodeId: net.hEmerg, errandNodeIds: [net.hStop], parkNodeId: net.hPark, shirtHex: 0xc9423a });
  }

  // ============================================================================
  // 6. BAZAR DEL ALBA (NUEVA CIUDAD) — Terraced Market & Residential City
  // ============================================================================
  {
    const h = makeRegionHelper('bazar_alba');
    for (let x = -105; x <= 105; x += 35) {
      h.addBox({ lx: x, lyOffset: 0.04, lz: 0, w: 36, h: 0.14, d: 18, mat: matAsphalt, surface: 'asphalt', tag: 'road' });
    }
    for (let z = -70; z <= 70; z += 35) {
      h.addBox({ lx: 0, lyOffset: 0.04, lz: z, w: 18, h: 0.14, d: 36, mat: matAsphalt, surface: 'asphalt', tag: 'road' });
    }
    // 3 Stepped Commercial Market Terraces + Shaded Market Roof
    h.addBox({ lx: 34, lyOffset: 0, lz: -28, w: 28, h: 2.2, d: 24, mat: matConcreteWarm, surface: 'concrete', isClimbableRoof: true, tag: 'building' });
    h.addSkirtedBuilding(36, -30, 18, 14, 10, matMarketWarm, 2.2);
    h.addSkirtedBuilding(-38, -32, 28, 22, 16, matMarketWarm);
    // Narrow market colonnade walls + Residential courtyards
    h.addSkirtedBuilding(-40, 44, 26, 22, 22, matTerracotta);
    h.addSkirtedBuilding(40, 44, 26, 22, 24, matTerracotta);

    destructibles.addWallModuleOnFrame(h.frame, 'bazar_alba', 'baz_wall_1', 'bazar_alba', -16, 0.25, -44, 5.2, 4.2, 0.9, 0xd99b4e, 'light_wood');
    destructibles.addSharedPropOnFrame(h.frame, 'bazar_alba', { id: 'baz_crate_1', label: 'Mercancía de mercado', kind: 'crate', cityId: 'bazar_alba', lx: 18, lyOffset: 0.25, lz: -18, mass: 0.7, permanent: true });
    for (const [key, x, z] of [[-55,-17,-58],[-27,-14,-24],[1,-21,13],[29,-15,35]]) {
      destructibles.addTreeOnFrame(h.frame, 'bazar_alba', `tree_baz_${key}`, 'bazar_alba', x, 0.25, z, 1.0, true);
    }

    const net = buildCityDistrictNetwork('bazar_alba', 'bazar_alba', 56);
    vehicles.spawnVehicleOnFrame(h.frame, 'bazar_alba', { id: 'traf_baz_van', label: 'Furgón del Bazar', cityId: 'bazar_alba', variant: 'van', lx: 16, lyOffset: 0.25, lz: 0, localYaw: Math.PI * 0.5, colorHex: 0xf472b6, mode: 'traffic', startNodeId: net.rE });
    npcs.spawnPersistentNpc({ id: 'npc_baz_mer1', name: 'Amira Kouri', cityId: 'bazar_alba', regionId: 'bazar_alba', role: 'comerciante', homeNodeId: net.hHome, workNodeId: net.hShop, errandNodeIds: [net.hPark], parkNodeId: net.hPark, shirtHex: 0xf472b6 });
    npcs.spawnPersistentNpc({ id: 'npc_baz_rep1', name: 'Hugo Vega', cityId: 'bazar_alba', regionId: 'bazar_alba', role: 'repartidor', homeNodeId: net.hHome, workNodeId: net.hWork, errandNodeIds: [net.hShop, net.hStop], parkNodeId: net.hPark, shirtHex: 0xc28a3d, scheduleOffsetH: -0.3 });
    npcs.spawnPersistentNpc({ id: 'npc_baz_vis1', name: 'Paula Mena', cityId: 'bazar_alba', regionId: 'bazar_alba', role: 'visitante', homeNodeId: net.hHome, workNodeId: net.hPark, errandNodeIds: [net.hShop], parkNodeId: net.hPark, shirtHex: 0x3b4c42, scheduleOffsetH: 0.5 });
  }

  // ============================================================================
  // 7. ESTACIÓN MERIDIANA (NUEVA CIUDAD) — Austral Logistics & Energy Hub
  // ============================================================================
  {
    const h = makeRegionHelper('estacion_meridiana');
    for (let z = -105; z <= 105; z += 35) {
      h.addBox({ lx: 0, lyOffset: 0.04, lz: z, w: 18, h: 0.14, d: 36, mat: matAsphalt, surface: 'asphalt', tag: 'road' });
    }
    // Geothermal Cooling Towers & Viaduct Bridge
    for (const [tx, tz] of [[-46, -42], [-46, -68], [46, -54]]) {
      h.addSkirtedBuilding(tx, tz, 18, 18, 38, matRustSteel);
    }
    h.addBox({ lx: 0, lyOffset: 10, lz: -36, w: 86, h: 2.5, d: 14, mat: matConcreteDark, surface: 'concrete', isClimbableRoof: true, tag: 'building' });
    h.addSkirtedBuilding(46, 38, 28, 22, 18, matConcreteWarm); // Transit station
    h.addSkirtedBuilding(-44, 42, 24, 24, 20, matTerracotta); // Residential south block

    destructibles.addWallModuleOnFrame(h.frame, 'estacion_meridiana', 'mer_wall_1', 'estacion_meridiana', 18, 0.25, -18, 5.2, 4.6, 0.9, 0xfb923c, 'heavy_steel');
    for (const [key, x, z] of [[-45,16,-49],[-15,13,-24],[15,17,12],[45,15,50]]) {
      destructibles.addTreeOnFrame(h.frame, 'estacion_meridiana', `tree_mer_${key}`, 'estacion_meridiana', x, 0.25, z, 1.0, false);
    }

    const net = buildCityDistrictNetwork('estacion_meridiana', 'estacion_meridiana', 56);
    vehicles.spawnVehicleOnFrame(h.frame, 'estacion_meridiana', { id: 'traf_mer_truck', label: 'Transporte austral', cityId: 'estacion_meridiana', variant: 'truck', lx: -4, lyOffset: 0.25, lz: 16, localYaw: 0, colorHex: 0xfb923c, mode: 'traffic', startNodeId: net.rC });
    npcs.spawnPersistentNpc({ id: 'npc_mer_wrk1', name: 'Diego Prado', cityId: 'estacion_meridiana', regionId: 'estacion_meridiana', role: 'trabajador', homeNodeId: net.hHome, workNodeId: net.hWork, errandNodeIds: [net.hStop], parkNodeId: net.hPark, shirtHex: 0xfb923c });
    npcs.spawnPersistentNpc({ id: 'npc_mer_emg1', name: 'Cmte. Luna', cityId: 'estacion_meridiana', regionId: 'estacion_meridiana', role: 'emergencias', homeNodeId: net.hEmerg, workNodeId: net.hEmerg, errandNodeIds: [net.hShop], parkNodeId: net.hPark, shirtHex: 0xc9423a });
  }

  // ============================================================================
  // 8. ZONA DE PRUEBAS & RECORRIDO REPETIBLE (v4 course preserved on sphere!)
  // ============================================================================
  const arenaHelper = makeRegionHelper('zona_pruebas');
  const fArena = arenaHelper.frame;
  addArenaGenerator(destructibles, fArena);
  const arenaDeckHeight = 0.25;
  const arenaDeckTop = arenaHelper.addBox({ lx: 0, lyOffset: 0.05, lz: 0, w: 170, h: arenaDeckHeight, d: 170,
    mat: matSidewalk, surface: 'concrete', tag: 'road', castShadow: false })
    .clone().addScaledVector(fArena.up, arenaDeckHeight / 2);
  const workshopYard = new MapYard(regions, collision, destructibles, vehicles, arenaDeckTop);
  arenaHelper.addBox({ lx: 0, lyOffset: 0.16, lz: 0, w: 16, h: 0.18, d: 16, mat: matHazard, surface: 'concrete', tag: 'road', castShadow: false });

  destructibles.addWallModuleOnFrame(fArena, 'zona_pruebas', 'arena_wall_wood', 'zona_pruebas', -24, 0.28, -24, 5.4, 4.6, 0.9, 0x8b623e, 'light_wood');
  destructibles.addWallModuleOnFrame(fArena, 'zona_pruebas', 'arena_wall_conc', 'zona_pruebas', -16, 0.28, -24, 5.4, 4.6, 0.9, 0xd8cfc2, 'reinforced_concrete');
  const steelWallPos = new THREE.Vector3();
  placeOnSphere(fArena, -8, 0.28, -24, steelWallPos);
  destructibles.addWallModuleOnFrame(fArena, 'zona_pruebas', 'arena_wall_steel', 'zona_pruebas', -8, 0.28, -24, 5.4, 4.6, 0.9, 0x52606d, 'heavy_steel');
  destructibles.addCollapsibleBuildingOnFrame(fArena, 'zona_pruebas', 'arena_collapsible', 'zona_pruebas', 24, 0.28, -28, 14, 12, 7.0);
  destructibles.addTreeOnFrame(fArena, 'zona_pruebas', 'arena_tree_1', 'zona_pruebas', -32, 0.28, 14, 1.0, false);
  destructibles.addSharedPropOnFrame(fArena, 'zona_pruebas', { id: 'arena_wt_light', label: 'Caja ligera', kind: 'crate', cityId: 'zona_pruebas', lx: 12, lyOffset: 0.28, lz: 12, mass: 0.5, permanent: true });
  destructibles.addSharedPropOnFrame(fArena, 'zona_pruebas', { id: 'arena_wt_heavy', label: 'Bloque pesado', kind: 'crate', cityId: 'zona_pruebas', lx: 24, lyOffset: 0.28, lz: 12, mass: 3.4, permanent: true });
  destructibles.addSharedPropOnFrame(fArena, 'zona_pruebas', { id: 'arena_fragile', label: 'Carga frágil', kind: 'fragile_cargo', cityId: 'zona_pruebas', lx: 32, lyOffset: 0.28, lz: 12, mass: 0.9, size: [1.5, 1.3, 1.5], permanent: true });

  vehicles.spawnVehicleOnFrame(fArena, 'zona_pruebas', { id: 'arena_sedan', label: 'Sedán de pruebas', cityId: 'zona_pruebas', variant: 'sedan', lx: -14, lyOffset: 0.28, lz: 16, localYaw: 0, colorHex: 0x3b6078, mode: 'stopped' });
  vehicles.spawnVehicleOnFrame(fArena, 'zona_pruebas', { id: 'arena_truck', label: 'Camión pesado', cityId: 'zona_pruebas', variant: 'truck', lx: -6, lyOffset: 0.28, lz: 16, localYaw: 0, colorHex: 0x8a3a32, mode: 'stopped' });

  // Repeatable Polish Course in Zona de Pruebas
  const laneStartPos = new THREE.Vector3();
  placeOnSphere(fArena, 8, 0.28, 72, laneStartPos);
  arenaHelper.addBox({ lx: 8, lyOffset: 0.14, lz: 56, w: 10, h: 0.12, d: 44, mat: matAsphalt, surface: 'asphalt', tag: 'road', castShadow: false });

  const rampStartPos = new THREE.Vector3();
  placeOnSphere(fArena, 45, 0.28, 42, rampStartPos);
  const terraceTopPos = new THREE.Vector3();
  placeOnSphere(fArena, 45, 2.88, 25, terraceTopPos);
  arenaHelper.addBox({ id: 'polish_terrace', lx: 50, lyOffset: 0.28, lz: 25, w: 18, h: 2.6, d: 18, mat: matConcreteLight, surface: 'concrete', isClimbableRoof: true, tag: 'building' });
  for (let i = 0; i < 12; i++) {
    const stepH = ((i + 1) / 12) * 2.6;
    arenaHelper.addBox({ id: `polish_ramp_${i}`, lx: 45, lyOffset: 0.28, lz: 40 - i * 0.5, w: 4.2, h: stepH, d: 0.54, mat: matConcreteWarm, surface: 'concrete', isClimbableRoof: true, tag: 'road', castShadow: false });
  }
  for (let i = 0; i < 10; i++) {
    const stepH = ((i + 1) / 10) * 2.6;
    arenaHelper.addBox({ id: `polish_stair_${i}`, lx: 53, lyOffset: 0.28, lz: 40 - i * 0.6, w: 3.6, h: stepH, d: 0.62, mat: matConcreteDark, surface: 'concrete', isClimbableRoof: true, tag: 'road', castShadow: false });
  }
  const corridorCenterPos = new THREE.Vector3();
  const corridorQuat = new THREE.Quaternion();
  placeOnSphere(fArena, -55, 0.28, 5, corridorCenterPos, corridorQuat);
  const corridorStartPos = new THREE.Vector3();
  placeOnSphere(fArena, -55, 0.28, 8, corridorStartPos);
  arenaHelper.addBox({ id: 'polish_corr_l', lx: -58, lyOffset: 0.28, lz: 5, w: 1.6, h: 12, d: 30, mat: matConcreteDark, surface: 'concrete', tag: 'building' });
  arenaHelper.addBox({ id: 'polish_corr_r', lx: -52, lyOffset: 0.28, lz: 5, w: 1.6, h: 12, d: 30, mat: matConcreteDark, surface: 'concrete', tag: 'building' });

  const smallPadPos = new THREE.Vector3();
  placeOnSphere(fArena, 48, 16.28, -18, smallPadPos);
  arenaHelper.addBox({ id: 'polish_small_pad', lx: 48, lyOffset: 0.28, lz: -18, w: 7, h: 16, d: 7, mat: matHazard, surface: 'concrete', isClimbableRoof: true, tag: 'building' });

  const corrRight = new THREE.Vector3(1, 0, 0).applyQuaternion(corridorQuat).normalize();
  const corrFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(corridorQuat).normalize();

  const polishCourse: PolishCourseInfo = {
    laneStart: { x: laneStartPos.x, y: laneStartPos.y, z: laneStartPos.z },
    rampStart: { x: rampStartPos.x, y: rampStartPos.y, z: rampStartPos.z },
    terraceTopPos: { x: terraceTopPos.x, y: terraceTopPos.y, z: terraceTopPos.z },
    corridorStart: { x: corridorStartPos.x, y: corridorStartPos.y, z: corridorStartPos.z },
    corridorCenter: { x: corridorCenterPos.x, y: corridorCenterPos.y, z: corridorCenterPos.z },
    corridorRight: [corrRight.x, corrRight.y, corrRight.z],
    corridorForward: [corrFwd.x, corrFwd.y, corrFwd.z],
    smallPad: { x: smallPadPos.x, y: smallPadPos.y, z: smallPadPos.z },
    steelWallPos: { x: steelWallPos.x, y: steelWallPos.y, z: steelWallPos.z },
  };

  // ============================================================================
  // 9. RURAL / POLAR STOPS + INTER-CITY GREAT-CIRCLE HIGHWAYS & BRIDGES
  // ============================================================================
  for (const rId of ['paso_polar_norte', 'paso_polar_sur', 'archipielago_este', 'canon_oeste'] as const) {
    const h = makeRegionHelper(rId);
    h.addBox({ lx: 0, lyOffset: 0.04, lz: 0, w: 40, h: 0.25, d: 40, mat: matConcreteLight, surface: 'concrete', tag: 'road', castShadow: false });
    h.addSkirtedBuilding(-18, -14, 14, 14, 12, matTerracotta);
    h.addSkirtedBuilding(18, -14, 14, 14, 14, matConcreteWarm);
    destructibles.addTreeOnFrame(h.frame, rId, `tree_${rId}_1`, h.reg.cityId, 14, 0.26, 14, 1.0, rId === 'archipielago_este');
  }

  const laserCuts = new LaserCutBuildings(regions, collision, destructibles);
  const infill = {
    costa_ambar: { height: 9.8, front: 'limestone', material: matConcreteLight },
    altos_de_lumbre: { height: 16.4, front: 'brick', material: matConcreteWarm },
    villa_olivar: { height: 9.2, front: 'terracotta', material: matTerracotta },
    nova_austral: { height: 7.8, front: 'slate', material: new THREE.MeshStandardMaterial({
      map:tex.containerCorrugated, color:0x849598, roughness:.72, metalness:.20 }) },
  } as const;
  const urbanExpansion = buildUrbanExpansion(regions, destructibles, matAsphalt, pavement.unmarked,laserCuts,(city,key,x,z,w,d)=>{
    const {height,front,material}=infill[city];
    makeRegionHelper(city).addSkirtedBuilding(x,z,w,d,height,material,0,key,front);
    const ix=Math.ceil(w/9)-1, iz=Math.floor(Math.ceil(d/9)/2);
    const plate=destructibles.items.get(`${key}_roof_${ix}_${iz}`)!;
    const surface=new THREE.Vector3(0,plate.halfExtents.y,0).applyQuaternion(plate.baseQuat).add(plate.position);
    return {id:key,x,z,width:w+.65,depth:d+.65,height,
      roof:{colliderId:plate.colliderId,position:surface.toArray() as [number,number,number]}};
  });
  buildColossusSites(regions);
  for (const id of EXPANSION_CITY_IDS) {
    const frame = getRegionDef(id).frame;
    buildCityDistrictNetwork(id, id, 60);
    for (const side of [-1, 1]) {
      for (const z of [-98, -36, 32, 97]) {
        const post = id + '_paseo_' + side + '_' + z;
        destructibles.addStreetPropOnFrame(frame, id, post + '_luz', id, 'lamp', side * 9.5, .23, z);
        if (id !== 'nova_austral' && Math.abs(z) < 50) {
          destructibles.addTreeOnFrame(frame, id, post + '_arbol', id, side * 20.8, 0, z,
            id === 'villa_olivar' ? .95 : .78, id === 'costa_ambar');
        }
      }
      destructibles.addStreetPropOnFrame(frame, id, id + '_banco_' + side, id, 'bench',
        side * 10.8, .20, 24 * side, side * Math.PI / 2);
    }
    if (id === 'costa_ambar') {
      for (const [key, x, z] of [[-105,129,-105],[-80,131,-87],[-40,128,-47],[-18,130,-23],
        [18,129,12],[40,132,37],[80,128,75],[105,130,107]]) {
        destructibles.addTreeOnFrame(frame, id, 'ambar_palmera_' + key, id, x, 0, z, 1.1, true);
      }
    }
    // A covered stop at the southern gateway has four breakable support columns.
    const stop = id + '_marquesina', base = new THREE.Vector3(), q = new THREE.Quaternion();
    placeOnSphere(frame, 20, 0, 137, base, q);
    destructibles.addCollapsibleBuildingOnFrame(frame, id, stop, id, 20, 0, 137, 12, 7, .45,
      { position: base, quaternion: q, columnHeight: 3.3, canopy: true });
    const roof = new THREE.Vector3(0, 3.75, 0).applyQuaternion(q).add(base);
    urbanExpansion.find(area => area.regionId === id)!.buildings.push({
      id: stop, x: 20, z: 137, width: 12, depth: 7, height: 3.75,
      roof: { position: roof.toArray() as [number, number, number], colliderId: 'col_' + stop + '_upper' },
    });
  }

  // Daily foot traffic uses each town's existing graph, with varied roles and schedules.
  for(const reg of PLANET_REGIONS.filter(r=>r.isCity&&r.id!=='zona_pruebas')) {
    const nodes=Array.from(npcs.navNodes.values()).filter(n=>n.regionId===reg.id);
    const home=nodes.find(n=>n.kind==='home'),work=nodes.find(n=>n.kind==='work'),park=nodes.find(n=>n.kind==='park'),shop=nodes.find(n=>n.kind==='shop');
    if(!home||!work||!park)continue;
    const centralDoors: Array<[number, number, string]> = [
      [18, 27, 'central_nav_home'], [-19, 30, 'central_nav_park'], [20, -10, 'central_nav_shop'],
      [-18, -27, 'central_nav_work'], [18, 70, 'central_nav_home'], [-19, 68, 'central_nav_park'],
    ];
    for(let i=0;i<6;i++) {
      let residence = home.id;
      if (reg.id === 'central') {
        const [x, z, sidewalk] = centralDoors[i];
        residence = `central_door_${i}`;
        npcs.addNavNodeOnFrame(reg.frame, reg.id, reg.cityId, residence, 'home', x, .25, z);
        npcs.connectNav(residence, sidewalk, true);
      }
      npcs.spawnPersistentNpc({id:`life_${reg.id}_${i}`,name:['Ari','Dara','Leo','Noa','Mara','Eli'][i],cityId:reg.cityId,regionId:reg.id,
        role:i%3===0?'comerciante':i%3===1?'trabajador':'visitante',homeNodeId:residence,workNodeId:i%3===0&&shop?shop.id:work.id,
        errandNodeIds:[park.id,...(shop?[shop.id]:[])],parkNodeId:park.id,shirtHex:[0x467986,0xc28c4b,0x825a6d,0x5d774b,0x766396,0xa46551][i],scheduleOffsetH:(i-3)*.7});
    }
    const newGrid = EXPANSION_CITY_IDS.some(id => id === reg.id);
    for (let i = 0; i < 2; i++) {
      const central = reg.id === 'central';
      const fleet = neighborhoodVehicle(reg.cityId, i);
      vehicles.spawnVehicleOnFrame(reg.frame, reg.id, {
        id: `life_car_${reg.id}_${i}`, label: fleet.label, cityId: reg.cityId, variant: fleet.variant,
        lx: newGrid ? 4 : i ? -4 : 4, lz: newGrid ? (i ? 60 : -60) : i ? 28 : -42, lyOffset: .28,
        localYaw: newGrid ? Math.PI / 2 : central ? (i ? Math.PI : 0) : (i ? 0 : Math.PI),
        colorHex: fleet.color, mode: 'traffic', cruiseSpeed: 7.5, permanent: true,
        startNodeId: central ? (i ? 'cen_south_turn' : 'cen_north_merge') : `${reg.cityId}_${i ? 'rs' : 'rn'}`,
      });
    }
  }
  // Rural stops have small connected walks, instead of motionless placeholder figures.
  for(const regionId of ['paso_polar_norte','paso_polar_sur','archipielago_este','canon_oeste'] as const) {
    const reg=getRegionDef(regionId),ids=['home','park','work','shop'].map(k=>`life_${regionId}_${k}`);
    const coords:[[number,number],[number,number],[number,number],[number,number]]=[[32,24],[-32,24],[-32,-32],[32,-32]];
    ids.forEach((id,i)=>npcs.addNavNodeOnFrame(reg.frame,regionId,reg.cityId,id,(['home','park','work','shop'] as const)[i],coords[i][0],.12,coords[i][1]));
    for(let i=0;i<4;i++)npcs.connectNav(ids[i],ids[(i+1)%4],true);
    npcs.addActivitySpot(ids[1],reg.cityId,'conversar',4);
    for(let i=0;i<4;i++)npcs.spawnPersistentNpc({id:`life_npc_${regionId}_${i}`,name:`Habitante ${i+1}`,cityId:reg.cityId,regionId,
      role:i%2?'trabajador':'visitante',homeNodeId:ids[i%2],workNodeId:ids[2],parkNodeId:ids[1],errandNodeIds:[ids[3]],shirtHex:[0x8a6750,0x5d7d83,0x806587,0x8c8a54][i],scheduleOffsetH:i*.8-1});
  }

  const interiors = new BuildingInteriors(collision);
  const cityDistricts = buildCityDistricts(regions, destructibles, interiors);
  addCityStreetLife(regions, destructibles, vehicles);
  buildRockLandmarks(destructibles,regions);
  const railConcrete = new THREE.MeshStandardMaterial({ color: 0x918d82, roughness: 0.9 });
  const highways = buildHighways(regions.highwayGroup, collision, matAsphalt, railConcrete);
  const pilot = highways.find(road => road.id === PILOT_HIGHWAY);
  if (pilot) {
    const waypointIds: string[] = [];
    for (const [i, station] of pilot.stations.entries()) {
      if (i % 3 !== 0 && i !== pilot.stations.length - 1) continue;
      const id = `road_${pilot.id}_${i}`;
      const regionId = i < pilot.stations.length / 2 ? pilot.from : pilot.to;
      const up = station.center.clone().normalize();
      vehicles.addWorldRoadNode(id, getRegionDef(regionId).cityId, regionId, station.center.clone().addScaledVector(up, 0.035));
      if (waypointIds.length) vehicles.connectRoad(waypointIds[waypointIds.length - 1], id, true);
      waypointIds.push(id);
    }
    // The existing north node and the new approach share the center of the paved street.
    vehicles.connectRoad('cumbre_alta_rn', waypointIds[0], true);
    pilot.navigationNodes = ['cumbre_alta_rn', ...waypointIds];
  }

  let arenaSpawnSeq = 0;
  const spawnArenaPreset = (kind: 'car' | 'heavy_crate' | 'robot_heavy' | 'rival_flyer' | 'support_unit') => {
    const seq = ++arenaSpawnSeq;
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    if (kind === 'car') {
      vehicles.spawnVehicleOnFrame(fArena, 'zona_pruebas', {
        id: `arena_dyn_car_${seq}`,
        label: 'Sedán generado',
        cityId: 'zona_pruebas',
        variant: 'sedan',
        lx: -10 + (seq % 4) * 4,
        lyOffset: 0.28,
        lz: 24,
        localYaw: Math.PI,
        colorHex: 0x4f6356,
        mode: 'stopped',
        permanent: false,
      });
    } else if (kind === 'heavy_crate') {
      destructibles.addSharedPropOnFrame(fArena, 'zona_pruebas', {
        id: `arena_dyn_crate_${seq}`,
        label: 'Bloque pesado',
        kind: 'crate',
        cityId: 'zona_pruebas',
        lx: 16 + (seq % 4) * 3,
        lyOffset: 0.28,
        lz: 22,
        mass: 3.4,
        permanent: false,
      });
    } else {
      placeOnSphere(fArena, ((seq % 3) - 1) * 8, kind === 'robot_heavy' ? 0.28 : 8, -8, p, q);
      enemies.spawnEnemy(`arena_en_${kind}_${seq}`, 'zona_pruebas', kind, p);
    }
  };

  const suburbs = buildSuburbs(regions, destructibles, matAsphalt,interiors,npcs);
  buildRegionalColossusLandmarks(regions);
  return {
    spawnArenaPreset,
    polishCourse,
    arenaSmallPadPos: smallPadPos,
    workshopYard,
    highways,
    cityDistricts,
    urbanExpansion,
    laserCuts,
    suburbs,
    centralAvenueMaterials: [...pavement.materials.values(), pavement.unmarked, pavement.sidewalk, pavement.promenade],
    interiors,
  };
}
