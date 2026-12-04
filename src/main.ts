import { MunicipalMap } from './ui/municipalMap';
import { FlightWake } from './gameplay/flightWake';
import { FlightLens } from './graphics/flightLens';
import * as THREE from 'three';
import {
  CityId,
  DEFAULT_SETTINGS,
  DiagnosticsSnapshot,
  GameSettings,
  HeroId,
  HudSnapshot,
  MapMarker,
  RegionId,
  SaveDataV3,
  type SurfaceType,
  TrustState,
} from './types';
import { GAMEPLAY_CONFIG } from './config/gameplayConfig';
import { KeybindManager } from './config/keybinds';
import { SoundEngine } from './audio/soundEngine';
import { HeroCharacter } from './character/heroRig';
import { HeroContactShadow } from './graphics/heroContactShadow';
import { VfxManager } from './character/vfx';
import { ActivityManager, PUERTO_ALERT_ID } from './gameplay/activities';
import { CameraRig } from './gameplay/cameraRig';
import { EnemySystem } from './gameplay/enemies';
import { CityColossi } from './gameplay/cityColossi';
import type { ColossusKind } from './gameplay/colossus';
import { GamepadReader } from './gameplay/gamepad';
import { KineticImpact } from './gameplay/kineticImpact';
import { NpcSystem } from './gameplay/npcSystem';
import { hasSavedGame, readSaveGame, writeSaveGame } from './gameplay/persistence';
import { PlayerController } from './gameplay/playerController';
import { VehicleSystem } from './gameplay/vehicles';
import { CollisionWorld } from './world/collision';
import { DestructibleSystem } from './world/destructibles';
import { NaturalEvents } from './world/naturalEvents';
import { WorldEnvironment } from './world/environment';
import { setVegetationWind } from './graphics/vegetationWind';
import { BirdFlocks } from './world/birdFlocks';
import { BahiaPilot } from './world/bahiaPilot';
import { attachPuertoArt, type PuertoArtReport } from './world/puertoArt';
import { WorldPickups } from './world/worldPickups';
import { WorldLife } from './world/worldLife';
import { RegionManager } from './world/regionManager';
import { StreetLighting } from './world/streetLighting';
import { ROCK_LANDMARKS, getNearbyRockLandmark } from './world/rockLandmarks';
import { terrainDamage } from './world/terrainDamage';
import { getWaterDepth, getWaterSurfaceRadius, setWaterTime } from './world/hydrology';
import { CraterEjecta } from './graphics/craterEjecta';
import { PavementScars } from './world/pavementScars';
import {
  CITIES,
  PLANET_RADIUS,
  SEA_LEVEL,
  UP_Y,
  WorldClock,
  dirToLatLon,
  getCentralStartWorldPos,
  getLocalSolarHours,
  getCoastalFactorAtPos,
  getNearestCityAtPos,
  getPlanetElevation,
  getRegionDef,
  getTestArenaStartWorldPos,
  getUpAt,
  latLonToDir,
  parallelTransportForward,
  placeOnSphere,
} from './world/planet';
import { WorldRefs, buildWorld } from './world/worldBuilder';
import { GameUI } from './ui/hud';
import './ui/styles.css';
import './ui/openingMenu.css';
import { loadArchitecturalSurfaces } from './graphics/architecturalSurfaces';

const SETTINGS_KEY = 'impact_beyond_settings_v1';

function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_SETTINGS };
}

function saveSettings(s: GameSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // ignore
  }
}

class ImpactBeyondSandbox {
  private readonly launchParams = new URLSearchParams(location.search);
  private readonly freeRoam = this.launchParams.get('libre') === '1';
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly keybinds = new KeybindManager();
  private readonly gamepad = new GamepadReader();
  private readonly sound = new SoundEngine();
  private readonly vfx: VfxManager;
  private readonly flightWake = new FlightWake();
  private readonly flightLens = new FlightLens();
  private readonly strikeGroundWake = (point: THREE.Vector3, speed: number, surface: SurfaceType, height: number) => {
    const impulse = Math.min(64, speed * .42) * (1 - .31 * Math.max(0,height) / 3.5);
    this.kineticImpact.land(point,impulse);
    if (surface === 'asphalt' || surface === 'concrete') this.pavementScars.land(point,impulse);
    if ((surface === 'grass' || surface === 'sand') && height < 1.3 && speed >= 155)
      terrainDamage.openCrater(point,impulse);
  };
  private readonly alertPassersby = (point: THREE.Vector3, radius: number) => this.npcs.notifyThreat(point,radius);
  private readonly collision = new CollisionWorld();
  private readonly environment: WorldEnvironment;
  private readonly birds:BirdFlocks;
  private readonly birdCall=(coastal:boolean)=>this.sound.birdCall(coastal);
  private readonly naturalEvents: NaturalEvents;
  private readonly worldClock = new WorldClock();
  private readonly destructibles: DestructibleSystem;
  private readonly regions: RegionManager;
  private readonly vehicles: VehicleSystem;
  private readonly npcs: NpcSystem;
  private readonly enemies: EnemySystem;
  private readonly colossi: CityColossi;
  private retryColossus: {kind: ColossusKind; city: CityId} | null = null;
  private cutPracticeCenter: THREE.Vector3 | null = null;
  private readonly worldRefs: WorldRefs;
  private readonly municipalMap: MunicipalMap;
  private readonly bahiaPilot: BahiaPilot;
  private readonly worldLife: WorldLife;
  private readonly worldPickups: WorldPickups;
  private readonly streetLighting: StreetLighting;
  private readonly pavementScars: PavementScars;
  private readonly ejecta: CraterEjecta;
  private readonly kineticImpact: KineticImpact;
  private readonly puertoArt: PuertoArtReport;
  private readonly hero: HeroCharacter;
  private readonly footShadow: HeroContactShadow;
  private readonly cameraRig: CameraRig;
  private readonly player: PlayerController;
  private readonly activities: ActivityManager;
  private readonly hud: GameUI;

  private settings: GameSettings;
  private screen: 'menu' | 'playing' | 'paused' | 'map' = 'menu';
  private customMarker: MapMarker | null = null;
  private showDiagnostics = false;
  private trust: TrustState = {
    score: 70,
    rescuesCompleted: 0,
    combatsWon: 0,
  };
  private penalizedAttacks = new Set<string>();
  private hasSave = hasSavedGame();

  private elapsed = 0;
  private lastPerf = performance.now();
  private simAccum = 0;
  private fps = 60;
  private frameCounter = 0;
  private fpsWindowStart = performance.now();
  private cloudDensity = 0;
  private nextRoofCheck=0;
  private rainSheltered=false;
  private readonly rainProbe=new THREE.Vector3();
  private readonly windEast=new THREE.Vector3();
  private readonly windNorth=new THREE.Vector3();
  private hudThrottle = 0;
  private activeThreatsBuf: THREE.Vector3[] = [];
  private readonly _projVec = new THREE.Vector3();
  private readonly _relVec = new THREE.Vector3();

  constructor() {
    this.settings = loadSettings();

    const gameCanvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    this.renderer = new THREE.WebGLRenderer({ canvas: gameCanvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = this.settings.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      GAMEPLAY_CONFIG.camera.baseFovDeg,
      window.innerWidth / window.innerHeight,
      0.25,
      4600
    );

    this.environment = new WorldEnvironment(this.scene);
    this.birds=new BirdFlocks(this.scene);
    this.settings.weather=this.environment.setWeather(this.launchParams.get('clima') ?? this.settings.weather);
    this.ejecta = new CraterEjecta(this.scene);
    terrainDamage.onExcavation = (crater, speed) => this.ejecta.burst(crater, speed);
    this.pavementScars = new PavementScars(this.scene, this.collision);
    this.vfx = new VfxManager(this.scene);
    this.naturalEvents=new NaturalEvents(this.scene,{
      announce:text=>this.activities.showToast(text,4),
      tremor:point=>{
        const gain=1-THREE.MathUtils.smoothstep(this.player.position.distanceTo(point),60,440);
        if(gain>.12){this.sound.playImpactSlam(false);this.cameraRig.addShake(.28*gain,this.settings);}
      },
      impact:point=>{
        const distance=this.player.position.distanceTo(point);
        if(distance<850){
          this.vfx.emitExplosion(point);this.vfx.emitDustBurst(point,28,0x877563);
          this.vfx.spawnShockwave(point,29,0xffd194,true,.53,.76);
        }
        if(distance<370){this.sound.playImpactSlam(false);this.cameraRig.addShake(.68*(1-distance/370),this.settings);}
      },
    });

    this.destructibles = new DestructibleSystem(this.scene, this.collision, this.vfx, {
      onExplosion: (pos, radius, attackId) => {
        const distance = this.player.position.distanceTo(pos);
        if (distance < radius * 3) {
          this.sound.playImpactSlam(false);
          this.cameraRig.addShake(.65 * (1 - distance / (radius * 3)), this.settings);
        }
        this.npcs.notifyThreat(pos, radius * 2);
        this.vehicles.applyShockwave(pos, radius, 9500, attackId);
      },
      onBreak: (item, pos) => {
        if (item.mesh.userData.glassCladding === true) this.sound.playPanelBreak('glass');
        else if (item.materialKey === 'heavy_steel') this.sound.playPanelBreak('metal');
        else if (item.materialKey === 'light_wood') this.sound.playPanelBreak('wood');
        else this.sound.playPanelBreak();
        this.npcs.notifyThreat(pos, 30);
      },
      onBuildingCollapse: (b) => {
        this.cameraRig.addShake(0.85, this.settings);
        this.activities.showToast('¡Colapso estructural por pérdida de soporte!');
        this.npcs.notifyThreat(b.center, 46);
      },
      onCityStructureCollapse: (building) => {
        this.cameraRig.addShake(0.9, this.settings);
        this.activities.showToast(`${building.label} · Colapso estructural`, 5);
        this.npcs.notifyThreat(building.base, 58);
      },
      onPlayerCollateral: (_cityId, attackId, amount) => {
        if (this.settings.creativeMode || this.penalizedAttacks.has(attackId)) return;
        this.penalizedAttacks.add(attackId);
        this.trust.score = Math.max(0, this.trust.score - amount);
      },
    });

    this.regions = new RegionManager(this.scene, this.collision, this.destructibles);

    this.vehicles = new VehicleSystem(this.scene, this.collision, this.vfx, this.destructibles, (pos, _dir, speed, veh) => {
      if (speed > 6.5) this.sound.playHardCollision('metal');
      if (speed > 10.5) this.npcs.notifyThreat(pos, 26);
      if (veh.wasThrown && veh.cityId !== 'zona_pruebas' && !this.settings.creativeMode && speed > 14) {
        this.trust.score = Math.max(0, this.trust.score - 2);
      }
    });

    this.npcs = new NpcSystem(this.scene, this.collision, this.vehicles, this.destructibles);
    this.vehicles.onNpcHit = (id,v) => this.npcs.hitCollider(id,v);
    this.destructibles.onNpcHit = (id,v) => this.npcs.hitCollider(id,v);

    this.enemies = new EnemySystem(this.scene, this.collision, this.destructibles, this.vfx, {
      onEnemyDefeated: (e) => {
        if (e.activityId !== PUERTO_ALERT_ID) {
          this.trust.combatsWon++;
          if (!this.settings.creativeMode) this.trust.score = Math.min(100, this.trust.score + 4);
        }
        this.activities.showToast(e.colossus ? `${e.name} derrotado · Ciudad a salvo` : `Amenaza neutralizada: ${e.name}`, e.colossus ? 6 : 3);
      },
      onPlayerDamaged: (dmg, knockDir) => {
        this.player.receiveEnemyDamage(dmg, knockDir, this.settings);
      },
      onShieldBlocked: (boltPos, dmg) => this.player.handleShieldIntercept(boltPos, dmg),
      onFacilityHit: (_pos, dmg) => this.activities.damageFacility(dmg),
      onSound: (kind) => {
        if (kind === 'laser') this.sound.playEnemyLaser();
        else if (kind === 'explode') this.sound.playImpactSlam(false);
        else if (kind === 'disarm') this.sound.playPanelBreak();
        else this.sound.playPunch(false);
      },
    });

    this.worldRefs = buildWorld(
      this.regions,
      this.collision,
      this.destructibles,
      this.vehicles,
      this.npcs,
      this.enemies
    );

    this.municipalMap = new MunicipalMap(this.worldRefs.suburbs);
    terrainDamage.setSuburbs(this.worldRefs.suburbs);
    this.worldLife=new WorldLife(this.scene,this.collision,this.worldRefs.suburbs);
    this.environment.setForestFloor(this.worldLife.getForestCanopies('bruma'));
    this.worldPickups=new WorldPickups(this.collision,this.worldLife,this.destructibles);
    this.colossi = new CityColossi(this.enemies, this.destructibles);
    this.streetLighting = new StreetLighting(this.regions.getRegion('central'), this.destructibles,
      this.worldRefs.centralAvenueMaterials);
    this.destructibles.onExternalImpact=event=>this.worldLife.applyImpact(event);
    this.worldLife.onBreak = (pos, kind, direction) => {
      const tree = kind === 'tree';
      const up = getUpAt(pos);
      this.vfx.emitDustBurst(pos.clone().addScaledVector(up, 2), tree ? 12 : 18, tree ? 0x657f4c : 0x9b9686);
      this.destructibles.spawnNatureFragment(getNearestCityAtPos(pos).id, pos.clone().addScaledVector(up, 1.2), direction, tree);
      if (tree) this.sound.playTreeFall();
      else this.sound.playHardCollision();
    };
    this.kineticImpact = new KineticImpact(this.collision, this.destructibles, this.worldLife);
    this.kineticImpact.onFlightPropHit = pos => {
      this.vfx.emitDustBurst(pos, 9, 0xc4ad8e);
      this.sound.playHardCollision();
    };
    this.bahiaPilot = new BahiaPilot(this.regions);
    this.puertoArt = attachPuertoArt(this.regions, this.destructibles);
    this.destructibles.batchShellPanels();
    this.hero = new HeroCharacter('H01');
    this.scene.add(this.hero.root);
    this.footShadow = new HeroContactShadow(this.scene);
    const heroMode = this.launchParams.get('hero') ?? 'rig';
    if (heroMode === 'rig') void this.hero.enableRiggedH01();

    this.cameraRig = new CameraRig(this.camera);

    this.activities = new ActivityManager(
      this.scene,
      this.collision,
      this.enemies,
      this.npcs,
      this.vehicles,
      this.destructibles,
      this.sound,
      (deltaTrust, kind) => {
        if (kind === 'rescue') this.trust.rescuesCompleted++;
        if (kind === 'combat') this.trust.combatsWon++;
        if (!this.settings.creativeMode) {
          this.trust.score = Math.min(100, this.trust.score + deltaTrust);
        }
      },
      this.worldLife.sites,
      !this.freeRoam
    );

    const projectileHit = (from: THREE.Vector3, to: THREE.Vector3, vel: THREE.Vector3, radius: number, attackId: string, mass: number, colliderId: string) =>
      this.enemies.checkProjectileHit(to,vel,radius,attackId,mass,from,colliderId);
    this.vehicles.onProjectileSweep = projectileHit;
    this.destructibles.onProjectileSweep = projectileHit;

    this.player = new PlayerController(
      this.scene,
      this.hero,
      this.collision,
      this.cameraRig,
      this.vfx,
      this.vehicles,
      this.destructibles,
      this.enemies,
      this.npcs,
      this.sound,
      this.keybinds,
      {
        onOpticNatureHit: (id,force,direction) => this.worldLife.breakOnContact(id,force,direction),
        onLaserSolid: (id, point) => {
          const cuts = this.worldRefs.laserCuts;
          if (!cuts.hit(id, point)) return false;
          if (cuts.progress !== null) return cuts.sweeping;
          this.activities.showToast('Edificio seccionado', 3);
          return true;
        },
        onDowned: () => {
          const foe = this.colossi.nearby(this.player.position);
          if (foe?.alive && foe.colossus) this.retryColossus = {kind: foe.colossus.kind, city: foe.cityId};
        },
        onHighSpeedCollision: () => this.cameraRig.addShake(0.65, this.settings),
        onKineticFlightContact: (contact, velocity) => {
          this.vfx.recordFrictionContact(velocity.length());
          return this.kineticImpact.hitFlightContact(contact, velocity);
        },
        onHardLanding: (pos, surface, speed) => {
          if (surface !== 'water') this.vfx.recordFrictionContact(speed);
          this.pavementScars.land(pos, speed);
          if (this.kineticImpact.land(pos, speed) === 0) return;
          this.sound.playHardCollision();
          this.cameraRig.addShake(0.22, this.settings);
          this.npcs.notifyThreat(pos, 12);
        },
        onImpactLanding: (pos, surface, speed) => {
          if (surface !== 'water') this.vfx.recordFrictionContact(speed);
          this.pavementScars.land(pos, speed);
          this.kineticImpact.land(pos, speed, false);
        },
      },
      this.worldPickups
    );

    this.activities.onBeforeCleanup=id=>{
      if(this.player.lockedTarget?.activityId===id)this.player.lockedTarget=null;
      const held=this.player.heldItem;
      if(held && held.kind!=='caught_bolt' && (held.ref.id.startsWith(`${id}_`) || ((held.kind==='enemy'||held.kind==='civilian')&&held.ref.activityId===id)))this.player.releaseHeldItem(false);
    };

    const uiRoot = document.getElementById('ui-root')!;
    const fxCanvas = document.getElementById('fx-canvas') as HTMLCanvasElement;
    this.hud = new GameUI(
      uiRoot,
      fxCanvas,
      this.settings,
      this.keybinds,
      {
        onPlay: () => this.startSandbox(),
        onStartInFlight: () => this.startSandbox(true),
        onVisitRidge: () => this.visitVolumeRoute('perforacion'),
        onExplore: route => this.visitVolumeRoute(route),
        onEnterTestArena: () => this.enterTestArena(),
        onVisitNaturalEvent: kind => this.visitNaturalEvent(kind),
        onVisitBakery: () => this.visitBakery(),
        onEnterColossus: (kind, city) => this.visitColossus(kind, city),
        onVisitCutTower: () => this.visitCutTower(),
        onVisitWorkshop: (area) => this.visitWorkshop(area),
        onResume: () => this.setScreen('playing'),
        onSelectHero: (id: HeroId) => {
          this.hero.setHero(id);
          this.activities.showToast(id === 'H01' ? 'Héroe activo: Guardián Titán (H01)' : 'Héroe activo: Genio Cósmico (H02)');
        },
        onSaveGame: () => this.saveGame(),
        onLoadGame: () => this.loadSavedGame(),
        onRestoreZone: () => this.restoreCurrentZone(),
        onRestoreWorld: () => this.restoreAllWorld(),
        onOpenMap: () => {
          if (this.screen === 'menu') this.startSandbox();
          this.setScreen('map');
        },
        onCloseMap: () => this.setScreen('playing'),
        onTravelToCity: (region) => this.travelToCity(region),
        onTravelToLandmark: (id) => this.travelToLandmark(id),
        onSetCustomMarker: (marker: MapMarker | null) => {
          this.customMarker = marker;
          if (marker) {
            this.activities.showToast(`Marcador fijado en (${marker.latDeg.toFixed(0)}°, ${marker.lonDeg.toFixed(0)}°)`);
          }
        },
        onStartActivityFromMap: (id: string) => {
          if (this.freeRoam) return;
          this.activities.startActivity(id);
          this.setScreen('playing');
        },
        onAbandonActivity: () => this.activities.abandonActive(true),
        onReturnToMenu: () => this.setScreen('menu'),
        onSettingsChange: (next: GameSettings) => this.applySettings(next),
      },
      this.freeRoam,
      this.worldLife.sites,
      this.worldRefs.urbanExpansion,
      this.colossi.sites
    );

    // Spawn at Central avenue on the spherical planet and preload surrounding region
    if (this.freeRoam) this.stageOpeningFlight();
    else this.player.spawnAt(getCentralStartWorldPos(), Math.PI, false);
    this.preparePlayerRegion();
    this.applySettings(this.settings,false);
    this.setupInputs();
    this.exposeQaHooks();
    this.bahiaPilot.ready.then(() => {
      const params = this.launchParams;
      const districtEntry = params.get('v51') ?? params.get('v50');
      const volumeEntry = params.get('v53');
      const workshopEntry = params.get('prueba');
      const cityEntry = CITIES.find(city => city.id === params.get('ciudad'));
      const reliefEntry = params.get('relieve');
      const colossusEntry = params.get('coloso');
      const flightEntry = params.get('vuelo');
      const facade = flightEntry === 'brecha' && this.destructibles.items.get('central_pasaje_libreria_left_1_0');
      if (workshopEntry === 'meteorito' || workshopEntry === 'volcan') {
        this.visitNaturalEvent(workshopEntry);
      } else if (reliefEntry === 'canon' || reliefEntry === 'archipielago') {
        this.visitVolumeRoute(reliefEntry);
      } else if (flightEntry === 'ascenso') {
        this.visitVolumeRoute('ascenso');
      } else if (flightEntry === 'panorama') {
        const {frame} = getRegionDef('central');
        const start = new THREE.Vector3(), center = new THREE.Vector3();
        placeOnSphere(frame, 98, 135, -400, start);
        placeOnSphere(frame, -4, 92, -138, center);
        const hours = this.worldClock.timeHours;
        this.worldClock.setTimeHours(hours + 17.45 - getLocalSolarHours(hours, start));
        const sight = center.sub(start).normalize();
        this.arriveInFlight(start, sight, 'Central al atardecer');
        this.cameraRig.pitch = Math.asin(sight.dot(getUpAt(start)));
      } else if (flightEntry === 'espacio') {
        const {frame}=getRegionDef('central'), start=new THREE.Vector3();
        placeOnSphere(frame,0,2150,0,start);
        this.worldClock.setTimeHours(10.5);
        this.player.speedLevel=4;
        this.arriveInFlight(start,frame.forward,'El planeta desde el espacio');
        this.cameraRig.pitch=-1.55;
      } else if (flightEntry === 'orbita') {
        const frame=getRegionDef('central').frame, start=new THREE.Vector3(), city=new THREE.Vector3();
        placeOnSphere(frame,0,710,-690,start);
        placeOnSphere(frame,0,28,0,city);
        const sight=city.sub(start).normalize();
        this.worldClock.setTimeHours(10.5);
        this.arriveInFlight(start,sight,'Órbita sobre Central');
        this.cameraRig.pitch=Math.asin(sight.dot(getUpAt(start)));
      } else if (flightEntry === 'nubes') {
        const cloud = this.environment.cloudDeck.entry;
        const direction = getRegionDef('central').frame.origin.clone().sub(cloud);
        direction.addScaledVector(cloud,-direction.dot(cloud)/cloud.lengthSq()).normalize();
        this.worldClock.setTimeHours(9.75);
        this.player.speedLevel = 3;
        this.arriveInFlight(cloud.clone().addScaledVector(direction,-215),direction,'Cúmulos sobre Central');
      } else if (facade) {
        const heading = new THREE.Vector3(1,0,0).applyQuaternion(facade.baseQuat);
        const start = facade.position.clone().addScaledVector(heading,-21);
        this.player.speedLevel = 3;
        this.worldClock.setTimeHours(15.4);
        this.arriveInFlight(start,heading,'Librería de Central · Atraviesa la fachada en vuelo');
      } else if (flightEntry === 'avenida') {
        const frame = getRegionDef('central').frame;
        const position = new THREE.Vector3();
        placeOnSphere(frame, 0, 4.1, 103, position);
        this.worldClock.setTimeHours(15.4);
        this.arriveInFlight(position,frame.forward.clone().negate(),'Avenida Central');
      } else if (colossusEntry === 'kaiju' || colossusEntry === 'robot') {
        const kind = colossusEntry === 'kaiju' ? 'kaiju' : 'siege_mech';
        const site = this.colossi.sites.find(s => s.kind === kind && s.city === cityEntry?.id);
        this.visitColossus(kind, site?.city);
      } else if (workshopEntry === 'corte') {
        this.visitCutTower();
      } else if (workshopEntry === 'derribo') {
        const area = this.worldRefs.urbanExpansion.find(area => area.regionId === (cityEntry?.id ?? 'costa_ambar'));
        const lot = area?.buildings.filter(b => b.id.includes('_manzana_') && b.height >= 8)
          .sort((a,b) => a.x-b.x || a.z-b.z)[0];
        if (area && lot) {
          const {frame} = getRegionDef(area.regionId);
          const start = new THREE.Vector3(), target = new THREE.Vector3();
          const altitude = Math.min(lot.height * .45, 14);
          placeOnSphere(frame,lot.x,altitude,lot.z,target);
          const approach=frame.right.clone().projectOnPlane(getUpAt(target)).normalize();
          start.copy(target).addScaledVector(approach,-(lot.width/2+46));
          const now = this.worldClock.timeHours;
          this.worldClock.setTimeHours(now+15-getLocalSolarHours(now,start));
          this.player.speedLevel = 5;
          const heading = target.sub(start).normalize();
          this.arriveInFlight(start,heading,'Barrio de '+getRegionDef(area.regionId).name+' · Impacto frontal');
          this.cameraRig.pitch = Math.asin(heading.dot(getUpAt(start))) - .025;
        } else this.travelToCity(cityEntry?.id ?? 'costa_ambar');
      } else if (cityEntry) {
        const time = this.worldClock.timeHours;
        this.worldClock.setTimeHours(time + 15.5 - getLocalSolarHours(time, getRegionDef(cityEntry.id).centerDir));
        this.travelToCity(cityEntry.id);
      } else if (workshopEntry === 'panaderia') this.visitBakery();
      else if (workshopEntry === 'inmersion' || workshopEntry === 'interiores' || workshopEntry === 'abisal') this.visitVolumeRoute(workshopEntry);
      else if (workshopEntry === 'arbol' || workshopEntry === 'roca') this.visitPickupTerrain(workshopEntry==='arbol'?'tree':'rock');
      else if (workshopEntry === 'sierra') this.visitVolumeRoute('perforacion');
      else if (workshopEntry === 'galeria') this.visitVolumeRoute('galeria');
      else if (workshopEntry === 'patio' || workshopEntry === 'talleres') {
        this.visitWorkshop(workshopEntry === 'patio' ? 'yard' : 'district');
      } else if (volumeEntry !== null) this.visitVolumeRoute(volumeEntry);
      else if (districtEntry === 'puerto') this.visitPuertoAlert();
      else if (districtEntry !== null) {
        this.visitCityDistrict(districtEntry === 'forja' ? 'forja_sur' : districtEntry === 'alba' ? 'bazar_alba' : 'central');
      } else if (params.has('bahia')) {
        if (!this.visitBahiaPilot()) this.visitPuertoAlert();
      } else if (params.has('v49')) this.visitPuertoAlert();
      else if (params.has('v48')) {
        const site=this.worldLife.sites[0];this.worldClock.setTimeHours(18);this.startSandbox();const pos=new THREE.Vector3(0,.25,20).applyQuaternion(site.frame.quat).add(site.pos);
        this.player.spawnAt(pos,new THREE.Vector3(0,0,-1).applyQuaternion(site.frame.quat),false,false);this.regions.updateStreaming(pos,this.player.velocity);this.worldLife.update(1,pos,this.player.velocity);
        this.activities.showToast(this.freeRoam ? site.name : `${site.name} · [Enter] Atender señal`,5);
      }
    });

    window.addEventListener('resize', this.onResize);
    this.hud.syncSettings(this.settings);
    this.hud.update(this.buildHudSnapshot(), 0);

    requestAnimationFrame(this.frame);
  }

  private preparePlayerRegion(): void {
    this.regions.updateStreaming(this.player.position, this.player.velocity);
    this.worldRefs.interiors.update(this.player.position);
    this.worldLife.update(0, this.player.position, this.player.velocity, true);
    this.worldRefs.workshopYard.update(this.player.position);
  }

  private visitBakery():void {
    const shop=this.worldRefs.interiors.snapshot().comercios.find(s=>s.id==='local_ensanche_0_central_2_1');
    if(!shop)return;
    this.startSandbox(false);
    const entry=new THREE.Vector3(...shop.entry),normal=new THREE.Vector3(...shop.normal);
    const start=entry.clone().addScaledVector(normal,5.8).addScaledVector(getUpAt(entry),.18);
    this.player.spawnAt(start,normal.negate(),false,false);
    this.preparePlayerRegion();
    this.cameraRig.pitch=.015;
    const now=this.worldClock.timeHours;
    this.worldClock.setTimeHours(now+11.0-getLocalSolarHours(now,start));
    this.activities.showToast('Panadería Alba · Entra por la puerta abierta',4);
  }

  private stageOpeningFlight(): void {
    const { frame } = getRegionDef('central');
    const pos = new THREE.Vector3();
    placeOnSphere(frame, 16, 94, -338, pos);
    this.player.spawnAt(pos, frame.forward, true);
    const hours = this.worldClock.timeHours;
    this.worldClock.setTimeHours(hours + 17.65 - getLocalSolarHours(hours, pos));
  }

  private travelToCity(region: RegionId): void {
    const { frame, name } = getRegionDef(region);
    const neighborhood = this.worldRefs.urbanExpansion.find(area => area.regionId === region);
    if (neighborhood && region !== 'central') {
      const tallest = Math.max(...neighborhood.buildings.map(building => building.height));
      const pos = new THREE.Vector3(), center = new THREE.Vector3();
      if (region === 'costa_ambar') {
        placeOnSphere(frame, 423, 62, -84, pos);
        placeOnSphere(frame, 47, 10, 24, center);
      } else {
        placeOnSphere(frame, -96, Math.max(55, tallest * .85), -205, pos);
        placeOnSphere(frame, 12, tallest * .28, 4, center);
      }
      const sightline = center.sub(pos).normalize();
      this.arriveInFlight(pos, sightline, name);
      this.cameraRig.pitch = Math.asin(sightline.dot(getUpAt(pos)));
      return;
    }
    const district = this.worldRefs.cityDistricts.find(city => city.regionId === region);
    const [x, z] = district?.focus ?? [0, 0];
    const altitude = district ? Math.max(72, ...district.landmarks.map(landmark => landmark.height + 17)) : 96;
    const pos = new THREE.Vector3();
    placeOnSphere(frame, x, altitude, z, pos);
    this.arriveInFlight(pos, frame.forward, name);
  }

  private travelToLandmark(id: string): void {
    const landmark = this.worldLife.sites.find(site => site.id === id);
    if (!landmark) return;
    const pos = new THREE.Vector3();
    placeOnSphere(landmark.frame, 0, 42, -36, pos);
    this.arriveInFlight(pos, landmark.pos.clone().sub(pos), landmark.name);
  }

  private arriveInFlight(position: THREE.Vector3, heading: THREE.Vector3, name: string): void {
    this.player.spawnAt(position, heading, true);
    this.customMarker = null;
    this.preparePlayerRegion();
    this.setScreen('playing');
    this.activities.showToast(name);
  }

  private visitNaturalEvent(kind:'meteorito'|'volcan'):void {
    const {position,target,label}=this.naturalEvents.visit(kind);
    const hours=this.worldClock.timeHours;
    this.worldClock.setTimeHours(hours+(kind==='meteorito'?17.1:15.4)-getLocalSolarHours(hours,position));
    const heading=target.sub(position).normalize();
    this.arriveInFlight(position,heading,label);
    this.cameraRig.pitch=Math.asin(THREE.MathUtils.clamp(heading.dot(getUpAt(position)),-1,1));
  }

  private visitVolumeRoute(route: string): void {
    if (route==='ascenso') {
      const {frame}=getRegionDef('central'), start=new THREE.Vector3(), destination=new THREE.Vector3();
      placeOnSphere(frame,20,27,-300,start);
      placeOnSphere(frame,1,92,-94,destination);
      const now=this.worldClock.timeHours;
      this.worldClock.setTimeHours(now+16.2-getLocalSolarHours(now,start));
      this.player.speedLevel=4;
      const key=this.keybinds.formatCode(this.keybinds.bindings.jumpAscend);
      this.arriveInFlight(start,destination.sub(start).normalize(),'Mantén '+key+' para ascender a la atmósfera');
      this.cameraRig.pitch=.16;
      return;
    }
    let start: THREE.Vector3;
    let target: THREE.Vector3;
    let label: string;
    let flying = true;
    let pitch = 0.12;
    if (route==='laderas') {
      const ridge=latLonToDir(11.4,16.4), east=new THREE.Vector3(ridge.z,0,-ridge.x).normalize();
      const north=ridge.clone().cross(east).normalize();
      start=ridge.clone().multiplyScalar(PLANET_RADIUS).addScaledVector(north,-83).addScaledVector(east,-21).normalize();
      target=ridge.clone().multiplyScalar(PLANET_RADIUS).addScaledVector(north,34).normalize();
      start.multiplyScalar(PLANET_RADIUS+getPlanetElevation(start)+.26);
      target.multiplyScalar(PLANET_RADIUS+getPlanetElevation(target)+1.5);
      flying=false; pitch=.075; label='Laderas del Bosque de Bruma';
    } else if (route==='aves') {
      const {frame}=getRegionDef('puerto_delta');
      start=new THREE.Vector3();target=new THREE.Vector3();
      placeOnSphere(frame,17,7,-112,start);placeOnSphere(frame,16,14,-70,target);
      pitch=.13;label='Gaviotas del muelle de Puerto Delta';
    } else if (route === 'canon' || route === 'archipielago') {
      const site = ROCK_LANDMARKS[route], frame = getRegionDef(site.region).frame;
      start = new THREE.Vector3(); target = new THREE.Vector3();
      placeOnSphere(frame,site.x,.12,site.z-(route==='canon'?16:22),start);
      placeOnSphere(frame,site.x,2.4,site.z+8,target);
      label=site.name;
      flying=false;
      pitch=.07;
    } else if (route === 'galeria') {
      const up = latLonToDir(-54,5);
      const east = new THREE.Vector3(0,1,0).cross(up).normalize();
      const ground = up.clone().multiplyScalar(PLANET_RADIUS + getPlanetElevation(up));
      start = ground.clone().addScaledVector(east,-44).addScaledVector(up,17);
      target = ground.clone().addScaledVector(east,44).addScaledVector(up,-16);
      pitch = -.7;
      const forward = this.keybinds.formatCode(this.keybinds.bindings.moveForward);
      const descend = this.keybinds.formatCode(this.keybinds.bindings.descend);
      label = `Meseta del Sur · Mantén ${forward} + ${descend} para perforar hasta el lecho de roca`;
    } else if (route === 'perforacion') {
      start = latLonToDir(17, -45).multiplyScalar(PLANET_RADIUS + 119);
      target = latLonToDir(27, -45).multiplyScalar(PLANET_RADIUS + 119);
      const key = (binding: 'moveForward' | 'sprintBoost' | 'impactSlam') => this.keybinds.formatCode(this.keybinds.bindings[binding]);
      label = `Sierra del Viento · Mantén ${key('moveForward')} + ${key('sprintBoost')} hacia la ladera · ${key('impactSlam')} para caer en picado`;
    } else if (route === 'interiores') {
      const { frame } = getRegionDef('central');
      start = new THREE.Vector3();
      target = new THREE.Vector3();
      placeOnSphere(frame, -49, .3, -125, start);
      placeOnSphere(frame, -49, .3, -146, target);
      flying = false;
      pitch = .03;
      label = 'Mirador de Cobalto · Acércate a la puerta de cristal y ábrete paso';
    } else if (route === 'inmersion') {
      const { frame } = getRegionDef('puerto_delta');
      start = new THREE.Vector3();
      target = new THREE.Vector3();
      placeOnSphere(frame, 62, 4, -162, start);
      placeOnSphere(frame, 35, 0, -205, target);
      pitch = -.20;
      label = `Puerto Delta · [${this.keybinds.formatCode(this.keybinds.bindings.toggleFlight)}] para caer al mar y nadar`;
    } else if (route === 'abisal') {
      start = latLonToDir(-35, -110).multiplyScalar(PLANET_RADIUS + SEA_LEVEL - 87);
      target = latLonToDir(-34, -110).multiplyScalar(start.length());
      pitch = -.16;
      label = 'Cuenca oceánica · Explora el fondo y asciende hacia la luz';
    } else if (route === 'costa') {
      const { frame } = getRegionDef('puerto_delta');
      start = new THREE.Vector3();
      target = new THREE.Vector3();
      placeOnSphere(frame, 62, 9, -105, start);
      placeOnSphere(frame, 61, 0, -28, target);
      pitch = -0.48;
      label = 'Costa de Puerto Delta';
    } else if (route === 'bosque' || route === 'bosque-aire') {
      const forest = this.worldLife.getForestView('bruma');
      if (!forest) return;
      flying = route === 'bosque-aire';
      start = new THREE.Vector3(...(flying ? forest.air : forest.ground));
      target = new THREE.Vector3(...forest.target);
      pitch = flying ? -0.26 : -0.04;
      label = forest.name;
    } else {
      const ground = route === 'ladera';
      start = latLonToDir(ground ? 16 : 15.5, -45);
      target = latLonToDir(25, -45).multiplyScalar(PLANET_RADIUS + 164);
      start.multiplyScalar(PLANET_RADIUS + getPlanetElevation(start) + (ground ? 0.55 : 54));
      flying = !ground;
      label = 'Sierra del Viento';
    }
    this.startSandbox();
    const time = this.worldClock.timeHours;
    this.worldClock.setTimeHours(time + 15 - getLocalSolarHours(time, start));
    this.player.spawnAt(start, target.sub(start), flying, false);
    if (route === 'galeria') this.player.speedLevel = 3;
    this.cameraRig.pitch = pitch;
    this.preparePlayerRegion();
    this.activities.showToast(label, route === 'perforacion' || route === 'galeria' ? 8 : 3);
  }

  private visitCityDistrict(regionId: RegionId): void {
    const district = this.worldRefs.cityDistricts.find(city => city.regionId === regionId);
    if (!district) return;
    const frame = getRegionDef(regionId).frame;
    const [x, z] = district.focus;
    const start = new THREE.Vector3();
    const subject = new THREE.Vector3();
    const landmark = district.landmarks[0];
    placeOnSphere(frame, x, 0.48, z, start);
    placeOnSphere(frame, regionId === 'central' ? x : landmark.x, 0, landmark.z, subject);
    this.startSandbox();
    const time = this.worldClock.timeHours;
    this.worldClock.setTimeHours(time + 14 - getLocalSolarHours(time, start));
    this.player.spawnAt(start, subject.sub(start).normalize(), false, false);
    this.cameraRig.pitch = regionId === 'central' ? 0.18 : 0.01;
    this.preparePlayerRegion();
    this.activities.showToast(district.name);
  }

  private visitPuertoAlert(): void {
    const frame = getRegionDef('puerto_delta').frame;
    const start = new THREE.Vector3();
    placeOnSphere(frame, 61, 0.55, 1, start);
    this.startSandbox();
    this.worldClock.setTimeHours(10.5);
    this.player.spawnAt(start, frame.forward, false, false);
    this.preparePlayerRegion();
    this.activities.showToast(this.freeRoam ? 'Puerto Delta' : 'Puerto Delta · Explora el paseo o atiende la alerta');
  }

  private acceptNearbyActivity(): boolean {
    if (this.freeRoam || this.player.heldItem) return false;
    const nearest = this.activities.getNearestAvailable(this.player.position, 22);
    return nearest ? this.activities.startActivity(nearest.id) : false;
  }

  private visitBahiaPilot(x = 0.8, y = 0.03, z = 6, flying = false): boolean {
    if (this.bahiaPilot.status !== 'ready') return false;
    this.startSandbox();
    const pos = this.bahiaPilot.worldPoint(x,y,z);
    this.player.spawnAt(pos,this.bahiaPilot.forward(),flying,false);
    this.preparePlayerRegion();
    const point = this.bahiaPilot.root.position;
    const {latDeg,lonDeg} = dirToLatLon(point);
    this.customMarker = {x:point.x,y:point.y,z:point.z,latDeg,lonDeg,label:'Malecón Bahía V47R'};
    this.activities.showToast('Malecón Bahía · Tramo piloto de Puerto Delta');
    return true;
  }

  private applySettings(next: GameSettings, persist=true): void {
    this.settings = next;
    this.environment.setWeather(next.weather);
    if (persist) saveSettings(next);
    this.renderer.shadowMap.enabled = next.shadows;
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio, next.quality === 'baja' ? 1 : next.quality === 'alta' ? 2 : 1.4)
    );
    this.environment.applySettings(next);
    this.vfx.applySettings(next);
    this.naturalEvents.setQuality(next.particles);
    this.sound.applySettings(next);
    this.hud.syncSettings(next);
  }

  private setScreen(next: 'menu' | 'playing' | 'paused' | 'map'): void {
    this.screen = next;
    this.sound.setScorePlaying(next === 'playing');
    if (next === 'playing' && navigator.userActivation?.isActive) this.sound.unlock();
    if (next !== 'playing') {
      this.player.clearInputs();
      if (document.pointerLockElement === this.renderer.domElement) {
        document.exitPointerLock();
      }
    }
    this.hud.update(this.buildHudSnapshot(), this.elapsed);
  }

  public startSandbox(startInFlight = this.freeRoam): void {
    this.sound.unlock();
    if (this.screen === 'menu') {
      if (startInFlight) this.stageOpeningFlight();
      else this.player.spawnAt(getCentralStartWorldPos(), Math.PI, false);
      this.preparePlayerRegion();
      if (startInFlight) {
        const mapKey = this.keybinds.formatCode(this.keybinds.bindings.toggleMap);
        const boostKey = this.keybinds.formatCode(this.keybinds.bindings.sprintBoost);
        this.activities.showToast(`[${boostKey}] Impulso · [${mapKey}] Atlas`);
      }
    }
    this.setScreen('playing');
  }

  public enterTestArena(): void {
    this.sound.unlock();
    this.activities.abandonActive(false);
    this.enemies.clearCityOrAll('zona_pruebas');
    this.player.spawnAt(getTestArenaStartWorldPos(), Math.PI, false);
    this.preparePlayerRegion();
    this.setScreen('playing');
    this.activities.showToast('Zona de Pruebas: [1-5] generar entidades · [F5] reiniciar zona');
  }

  private visitWorkshop(area: 'yard' | 'district'): void {
    this.sound.unlock();
    this.activities.abandonActive(false);
    const entry = this.worldRefs.workshopYard.getEntry(area);
    this.player.spawnAt(entry.position, entry.forward, false, false);
    this.preparePlayerRegion();
    this.setScreen('playing');
    this.activities.showToast(entry.name);
  }

  private visitPickupTerrain(kind:'tree'|'rock') {
    const item=this.worldLife.sample(kind,kind==='tree'?'bruma':undefined);
    if(!item)return;
    const tangent=new THREE.Vector3(1,0,0).cross(item.up).normalize();
    const point=item.pos.clone().addScaledVector(tangent,item.radius+2.3).addScaledVector(item.up,.32);
    const time=this.worldClock.timeHours;
    this.worldClock.setTimeHours(time+14.5-getLocalSolarHours(time,item.up));
    this.startSandbox();
    this.player.spawnAt(point,tangent.negate(),false,false);
    this.preparePlayerRegion();
    this.activities.showToast(kind==='tree'?'Bosque de Bruma · G para arrancar el árbol':'Cantera natural · G para levantar la roca');
  }

  private visitColossus(kind: ColossusKind, city?: CityId): void {
    this.cutPracticeCenter = null;
    if (navigator.userActivation?.isActive) this.sound.unlock();
    this.activities.abandonActive(false);
    this.player.releaseHeldItem(false);
    const site = this.colossi.restart(kind, city);
    this.customMarker = null;
    const hours = this.worldClock.timeHours;
    this.worldClock.setTimeHours(hours + 15.8 - getLocalSolarHours(hours, site.entry));
    const direction = site.spawn.clone().sub(site.entry);
    this.player.spawnAt(site.entry, direction, false);
    this.cameraRig.pitch = kind === 'kaiju' ? .27 : .17;
    this.preparePlayerRegion();
    this.setScreen('playing');
    const key = (action: keyof typeof this.keybinds.bindings) => this.keybinds.formatCode(this.keybinds.bindings[action]);
    this.activities.showToast(`Acércate al coloso · [${key('pushProp')}] Empujar · [${key('grabCatch')}] Levantar · [${key('throwCharge')}] Lanzar · [${key('lightAttack')}] Golpear`, 6);
  }

  private visitCutTower(): void {
    const tower = this.worldRefs.urbanExpansion.find(area => area.regionId === 'central')?.buildings
      .find(building => building.name === 'Torre del Estuario');
    const target = this.worldRefs.laserCuts.getTargets().find(building => building.id === tower?.id);
    if (!target) return;
    if (navigator.userActivation?.isActive) this.sound.unlock();
    this.activities.abandonActive(false);
    this.player.releaseHeldItem(false);
    this.worldRefs.laserCuts.restoreBuilding(target.id);
    this.customMarker = null;
    const start = new THREE.Vector3().fromArray(target.start), end = new THREE.Vector3().fromArray(target.end);
    const center = start.clone().lerp(end, .5);
    this.colossi.suspend('kaiju');
    this.cutPracticeCenter = center;
    const observer = new THREE.Vector3().fromArray(target.observer).sub(center).multiplyScalar(2.1).add(center);
    const right = center.clone().sub(observer).cross(getUpAt(observer)).normalize();
    const leftEdge = end.clone().sub(start).dot(right) > 0 ? start : end;
    this.player.spawnAt(observer, leftEdge.clone().sub(observer), true, false);
    this.cameraRig.pitch = 0;
    const hours = this.worldClock.timeHours;
    this.worldClock.setTimeHours(hours + 15.8 - getLocalSolarHours(hours, observer));
    this.preparePlayerRegion();
    this.setScreen('playing');
    const laser = this.keybinds.formatCode(this.keybinds.bindings.laser);
    this.activities.showToast('Haz clic en el juego. Mantén ' + laser + ' y barre la fachada hacia la derecha a la misma altura.', 8);
  }

  public saveGame(): boolean {
    const { timeHours } = this.worldClock;
    const data: SaveDataV3 = {
      version: 3,
      planetRadiusM: PLANET_RADIUS,
      urbanCuts: this.worldRefs.laserCuts.snapshot(),
      buildingBreaches: this.destructibles.captureBreaches(),
      colossi: this.colossi.snapshot(),
      savedAt: new Date().toISOString(),
      worldTimeHours: timeHours,
      heroId: this.hero.heroId,
      position: [this.player.position.x, this.player.position.y, this.player.position.z],
      heroForward: [this.player.heroForward.x, this.player.heroForward.y, this.player.heroForward.z],
      isFlying: this.player.isFlying,
      speedLevel: this.player.speedLevel,
      trust: { ...this.trust },
      creativeMode: this.settings.creativeMode,
      customMarker: this.customMarker ? { ...this.customMarker } : null,
      completedActivities: Array.from(this.activities.completedIds),
      brokenDestructibles: this.destructibles.getBrokenIds(),
      brokenNature:this.worldLife.getBrokenIds(),
      worldPickups:this.worldPickups.save(),
      terrainDamage: terrainDamage.capture(),
      naturalEvents:this.naturalEvents.capture(),
      pavementScars: this.pavementScars.capture(),
      opticBurns: this.player.opticBurns.capture(),
      collapsedBuildings: this.destructibles.getCollapsedBuildingIds(),
      vehicleStates: this.vehicles.getSerializableStates(),
      npcStates: this.npcs.getSerializableStates(),
    };
    const ok = writeSaveGame(data);
    if (ok) this.hasSave = true;
    this.activities.showToast(ok ? 'Partida guardada' : 'El navegador no pudo guardar la partida');
    return ok;
  }

  public loadSavedGame(): boolean {
    const data = readSaveGame();
    if (!data) {
      this.hasSave = false;
      this.hud.update(this.buildHudSnapshot(), this.elapsed);
      return false;
    }

    this.worldClock.setTimeHours(data.worldTimeHours);
    this.hero.setHero(data.heroId);
    this.player.speedLevel = data.speedLevel;
    this.trust = { ...data.trust };
    this.customMarker = data.customMarker ? { ...data.customMarker } : null;
    this.applySettings({ ...this.settings, creativeMode: data.creativeMode });

    terrainDamage.restore(data.terrainDamage);
    this.naturalEvents.restore(data.naturalEvents);
    this.ejecta.clear();
    const savedPos = new THREE.Vector3(data.position[0], data.position[1], data.position[2]);
    const savedUp = getUpAt(savedPos);
    const surfaceRadius = PLANET_RADIUS + getPlanetElevation(savedUp);
    const tunnel = terrainDamage.tunnelSection(savedPos, savedUp, .1);
    const floorRadius = tunnel ? Math.min(surfaceRadius, tunnel.floor) : surfaceRadius;
    if (savedPos.length() < floorRadius - 0.05) savedPos.copy(savedUp).multiplyScalar(floorRadius + 0.12);
    const savedFwd = new THREE.Vector3(data.heroForward[0], data.heroForward[1], data.heroForward[2]);
    this.player.spawnAt(savedPos, savedFwd, data.isFlying, false);
    this.preparePlayerRegion();

    this.activities.abandonActive(false);
    this.activities.completedIds = new Set(data.completedActivities);
    this.worldPickups.reset();
    this.destructibles.applySavedState(data.brokenDestructibles, data.collapsedBuildings);
    this.worldRefs.laserCuts.restore(data.urbanCuts);
    this.destructibles.restoreBreaches(data.buildingBreaches);
    this.colossi.restore(data.colossi);
    this.pavementScars.restore(data.pavementScars);
    this.player.opticBurns.restore(data.opticBurns);
    this.worldLife.applySavedBroken(data.brokenNature??[]);
    const lifted=this.worldPickups.load(data.worldPickups);
    if(lifted)this.player.holdWorldPickup(lifted);
    this.vehicles.applySavedStates(data.vehicleStates);
    this.npcs.applySavedStates(data.npcStates);

    this.setScreen('playing');
    this.activities.showToast('Partida V3 restaurada con estado planetario completo');
    return true;
  }

  public restoreCurrentZone(): void {
    if(this.player.heldItem)this.player.releaseHeldItem(false);
    this.activities.abandonActive(false);
    const city = getNearestCityAtPos(this.player.position);
    terrainDamage.clear(this.player.position);
    this.ejecta.clear();
    this.pavementScars.clear(this.player.position);
    this.player.opticBurns.clear(this.player.position);
    const surface = PLANET_RADIUS + getPlanetElevation(this.player.heroUp);
    if (this.player.position.length() < surface - .05) {
      this.player.spawnAt(this.player.heroUp.clone().multiplyScalar(surface + .12), this.player.heroForward, this.player.isFlying);
      this.preparePlayerRegion();
    }
    this.worldPickups.reset(this.player.position,city.id);
    this.worldLife.restore(this.player.position);
    this.destructibles.restoreZone(city.id);
    this.worldRefs.laserCuts.restoreRegion(city.id);
    this.colossi.reset(city.id);
    this.vehicles.restoreZone(city.id);
    this.enemies.clearCityOrAll(city.id);
    this.activities.showToast(`Zona restaurada limpiamente: ${city.name}`);
  }

  public restoreAllWorld(): void {
    if(this.player.heldItem)this.player.releaseHeldItem(false);
    this.activities.resetCompletedFlags();
    terrainDamage.clear();
    this.naturalEvents.restore();
    this.ejecta.clear();
    this.pavementScars.clear();
    this.player.opticBurns.clear();
    this.worldPickups.reset();
    this.worldLife.restore();
    this.npcs.clearPhysics();
    this.destructibles.restoreAll();
    this.worldRefs.laserCuts.restore();
    this.colossi.reset();
    this.vehicles.restoreAll();
    this.enemies.clearCityOrAll();
    this.trust = { score: 70, rescuesCompleted: 0, combatsWon: 0 };
    this.penalizedAttacks.clear();
    this.player.spawnAt(getCentralStartWorldPos(), Math.PI, false);
    this.preparePlayerRegion();
    this.activities.showToast('Planeta restaurado al estado inicial');
  }

  private setupInputs(): void {
    const canvas = this.renderer.domElement;

    canvas.addEventListener('click', () => {
      if (this.screen === 'playing' && document.pointerLockElement !== canvas) {
        this.sound.unlock();
        try {
          const request = canvas.requestPointerLock?.() as Promise<void> | undefined;
          request?.catch(() => this.activities.showToast('Haz clic de nuevo en el juego para activar la cámara'));
        } catch { this.activities.showToast('Haz clic en el juego para activar la cámara'); }
      }
    });

    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('mousemove', (e) => {
      if (this.screen !== 'playing') return;
      if (document.pointerLockElement === canvas) {
        this.cameraRig.rotateByMouse(e.movementX, e.movementY, this.settings);
      }
    });

    window.addEventListener('mousedown', (e) => {
      if (this.screen !== 'playing') return;
      this.sound.unlock();
      this.player.onMouseDown(e.button);
    });

    window.addEventListener('mouseup', (e) => {
      if (this.screen !== 'playing') return;
      this.player.onMouseUp(e.button);
    });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'F3') {
        e.preventDefault();
        this.showDiagnostics = !this.showDiagnostics;
        this.hud.update(this.buildHudSnapshot(), this.elapsed);
        return;
      }

      if (this.screen === 'playing' && e.code === this.keybinds.bindings.toggleMap) {
        e.preventDefault();
        this.setScreen('map');
        return;
      }
      if (this.screen === 'map' && (e.code === this.keybinds.bindings.toggleMap || e.code === 'Escape')) {
        e.preventDefault();
        this.setScreen('playing');
        return;
      }
      if (e.code === 'Escape') {
        if (this.screen === 'playing') this.setScreen('paused');
        else if (this.screen === 'paused') this.setScreen('playing');
        return;
      }
      if (this.screen !== 'playing') return;
      if (navigator.userActivation?.isActive) this.sound.unlock();
      if (e.code === this.keybinds.bindings.cycleTarget) e.preventDefault();

      if (e.code === this.keybinds.bindings.restoreZone) {
        e.preventDefault();
        this.restoreCurrentZone();
        return;
      }
      if (e.code === this.keybinds.bindings.acceptActivity) {
        if (!e.repeat) this.acceptNearbyActivity();
        return;
      }
      if (e.code === this.keybinds.bindings.abandonActivity) {
        this.activities.abandonActive(true);
        return;
      }

      const city = getNearestCityAtPos(this.player.position);
      if (city.id === 'zona_pruebas') {
        if (e.code === 'Digit1') { this.worldRefs.spawnArenaPreset('car'); return; }
        if (e.code === 'Digit2') { this.worldRefs.spawnArenaPreset('heavy_crate'); return; }
        if (e.code === 'Digit3') { this.worldRefs.spawnArenaPreset('robot_heavy'); return; }
        if (e.code === 'Digit4') { this.worldRefs.spawnArenaPreset('rival_flyer'); return; }
        if (e.code === 'Digit5') { this.worldRefs.spawnArenaPreset('support_unit'); return; }
      }

      this.player.onKeyDown(e.code, this.settings);
    });

    window.addEventListener('keyup', (e) => {
      this.player.onKeyUp(e.code);
    });

    window.addEventListener('blur', () => {
      this.player.clearInputs();
    });
  }

  private onResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };

  private buildDiagnosticsSnapshot(): DiagnosticsSnapshot {
    const dir = getUpAt(this.player.position);
    const { latDeg, lonDeg } = dirToLatLon(dir);
    const npcCounts = this.npcs.getCounts();
    const vehStats = this.vehicles.getStats();
    const nearNpc = this.npcs.inspectNearestNpc(this.player.position);

    return {
      latDeg,
      lonDeg,
      altitudeM: this.player.getAltitudeAboveGround(),
      worldClockText: this.worldClock.formatClock(this.player.position),
      dayPhaseLabel: this.worldClock.getDayPhaseLabel(this.player.position),
      loadedRegions: Array.from(this.regions.loadedRegionIds),
      predictedRegions: Array.from(this.regions.predictedRegionIds),
      detailedNpcs: npcCounts.detailed,
      simplifiedNpcs: npcCounts.simplified,
      totalNpcs: npcCounts.total,
      activeVehicles: vehStats.active,
      npcDrivenVehicles: vehStats.npcDriven,
      blockedNavEdges: npcCounts.blockedEdges,
      colliderCount: this.collision.getColliderCount(),
      nearestNpc: nearNpc,
    };
  }

  private readonly mapAnchor = new THREE.Vector3(Infinity,0,0);
  private mapSurveyTime = -1;
  private scoreElapsed = 0;
  private previousWaterDepth = 0;
  private readonly recordWaterSkim=(point:THREE.Vector3,heading:THREE.Vector3,strength:number,speed:number)=>
    this.environment.recordSkim(this.elapsed,point,heading,strength,speed);
  private mapSurveyRange = 0;
  private readonly mapColliders: import('./types').OBBCollider[] = [];
  private readonly mapCorner = new THREE.Vector3();
  private readonly mapNearbyRoads: Array<[THREE.Vector3, THREE.Vector3]> = [];
  private readonly mapSurveyDetail: import('./types').OBBCollider[] = [];

  private buildHudSnapshot(): HudSnapshot {
    const dir = getUpAt(this.player.position);
    const { latDeg, lonDeg } = dirToLatLon(dir);
    const city = getNearestCityAtPos(this.player.position);
    const nearEnemy = this.player.lockedTarget ?? this.enemies.findNearestTarget(this.player.position, 90);
    const giant = this.colossi.nearby(this.player.position);
    const giantRig = giant?.colossus;
    const summaries = this.freeRoam ? [] : this.activities.getSummaries();
    const activeSummary = summaries.find((a) => a.id === this.activities.activeId) ?? null;
    const nearDef = this.freeRoam ? null : this.activities.getNearestAvailable(this.player.position, 22);
    const actTarget = this.freeRoam ? null : this.activities.getActiveTargetInfo();

    let waypointScreen: HudSnapshot['waypointScreen'] = null;
    const wpWorld =
      actTarget?.pos ??
      (this.customMarker ? new THREE.Vector3(this.customMarker.x, this.customMarker.y, this.customMarker.z) : null);

    if (wpWorld) {
      const distM = wpWorld.distanceTo(this.player.position);
      this._projVec.copy(wpWorld).project(this.camera);
      const visible = this._projVec.z < 1.0 && Math.abs(this._projVec.x) <= 0.96 && Math.abs(this._projVec.y) <= 0.96;
      waypointScreen = {
        x: (this._projVec.x * 0.5 + 0.5) * window.innerWidth,
        y: (-this._projVec.y * 0.5 + 0.5) * window.innerHeight,
        visible,
        distanceM: distM,
        label: actTarget?.label ?? this.customMarker?.label ?? 'Marcador',
        color: actTarget?.color ?? '#ec4899',
      };
    }

    // Project local map entities onto tangent plane relative to cameraRight (X) & cameraForward (Z)
    const pPos = this.player.position;
    const cRight = this.cameraRig.camRight;
    const cFwd = this.cameraRig.camForward;
    const altitude = Math.max(0,this.player.getAltitudeAboveGround());
    const mapRangeM = this.player.isFlying
      ? Math.round(THREE.MathUtils.clamp(115 + this.player.velocity.length()*1.55 + altitude*.55,115,470)/5)*5 : 85;
    const groundPoint = dir.clone().multiplyScalar(PLANET_RADIUS + getPlanetElevation(dir));
    const mapRoads: HudSnapshot['mapRoads'] = [];
    const mapBuildings: HudSnapshot['mapBuildings'] = [];
    const mapSurfaces: HudSnapshot['mapSurfaces'] = [];
    const project = (p: THREE.Vector3): [number,number] => {
      this._relVec.subVectors(p,pPos); return [this._relVec.dot(cRight),this._relVec.dot(cFwd)];
    };
    const mapPhenomena: HudSnapshot['mapPhenomena'] = [];
    const sites = [['volcano', 'Caldera de Lumbre', this.naturalEvents.volcano], ['meteor', 'Impacto de meteorito', this.naturalEvents.meteorTarget]] as const;
    for (const [kind, label, point] of sites) {
      if (!point) continue;
      const [dx, dz] = project(point);
      mapPhenomena.push({kind, label, position: point.toArray(), dx, dz, distance: point.distanceTo(groundPoint)});
    }
    const municipal = this.municipalMap.project(city.id,groundPoint,mapRangeM,project);
    const corners = [[-1,-1],[1,-1],[1,1],[-1,1]];
    if (this.elapsed-this.mapSurveyTime > .28 || this.mapAnchor.distanceToSquared(groundPoint) > 15**2
      || Math.abs(mapRangeM-this.mapSurveyRange)>15 || this.elapsed<this.mapSurveyTime) {
      this.mapAnchor.copy(groundPoint);
      this.mapSurveyTime=this.elapsed;
      this.mapSurveyRange=mapRangeM;
      this.collision.queryNearInto3D(groundPoint.x,groundPoint.y,groundPoint.z,mapRangeM+30,this.mapColliders);
      this.mapNearbyRoads.length = 0;
      for (const node of this.vehicles.roadNodes.values()) {
        if (node.pos.distanceToSquared(groundPoint) > (mapRangeM + 180) ** 2) continue;
        for (const nextId of node.nextIds) {
          const next = this.vehicles.roadNodes.get(nextId);
          if (next && (nextId >= node.id || !next.nextIds.includes(node.id))) this.mapNearbyRoads.push([node.pos, next.pos]);
        }
      }
      this.mapSurveyDetail.length=0;
      for (const col of this.mapColliders) {
        if (col.tag !== 'building' && col.tag !== 'wall' && !(col.tag === 'road' && col.surface === 'asphalt')) continue;
        if (col.id.includes('_shell_') && !col.id.includes('_roof_')) continue;
        if (col.worldCenter.distanceToSquared(groundPoint) > (mapRangeM+18+col.boundRadius)**2) continue;
        // A window mullion or an upstairs partition is smaller than a map pixel.
        const span=Math.min(col.maxX-col.minX,col.maxZ-col.minZ);
        if (col.tag!=='road' && span < mapRangeM*.012 && col.worldCenter.distanceToSquared(pPos)>18**2) continue;
        this.mapSurveyDetail.push(col);
      }
    }
    for (const [a, b] of this.mapNearbyRoads) mapRoads.push([...project(a), ...project(b)]);
    for (const col of this.mapSurveyDetail) {
      if (this.collision.getBoxById(col.id) !== col) continue;
      if (col.roadTop) {
        const [a,b,c,d]=col.roadTop;
        mapSurfaces.push([project(a),project(b),project(d),project(c)]);
        continue;
      }
      (col.tag === 'road' ? mapSurfaces : mapBuildings).push(corners.map(([x,z]) => {
        const point = this.mapCorner.set(x<0?col.minX:col.maxX,0,z<0?col.minZ:col.maxZ).applyQuaternion(col.quat).add(col.origin);
        return project(point);
      }));
    }
    const north = new THREE.Vector3(0,1,0).projectOnPlane(dir);
    if (north.lengthSq()<1e-8) north.set(0,0,1).projectOnPlane(dir);
    north.normalize();
    const cityCenter=getRegionDef(city.id).frame.origin;
    const outsideCity=cityCenter.distanceToSquared(groundPoint)>city.radiusM**2;
    const navTarget=wpWorld ?? nearEnemy?.position ?? (outsideCity ? cityCenter : null);
    let mapObjective: HudSnapshot['mapObjective']=null;
    if (navTarget) {
      const targetUp=navTarget.clone().normalize();
      const arc=dir.angleTo(targetUp)*PLANET_RADIUS;
      const bearing=targetUp.projectOnPlane(dir);
      if (bearing.lengthSq()<1e-12) bearing.copy(north);
      bearing.setLength(arc);
      mapObjective={dx:bearing.dot(cRight),dz:bearing.dot(cFwd),distance:Math.hypot(arc,navTarget.length()-pPos.length()),
        vertical:navTarget.length()-pPos.length(),
        label:wpWorld ? (actTarget?.label ?? this.customMarker!.label) : nearEnemy?.name ?? city.name,
        color:wpWorld ? actTarget?.color ?? '#ffcb62' : nearEnemy ? '#ff817a' : '#94d9ce'};
    }
    const target = this.player.lockedTarget;
    let lockedTargetScreen: HudSnapshot['lockedTargetScreen'] = null;
    if (target) {
      const point = target.colossus ? this.enemies.colossusAimPoint(target, this.player.lockedPart)
        : target.position.clone().addScaledVector(target.up,target.kind === 'robot_heavy'?1.5:0.5);
      const v = point.project(this.camera);
      lockedTargetScreen = {x:(v.x*0.5+0.5)*window.innerWidth,y:(-v.y*0.5+0.5)*window.innerHeight,
        visible:v.z>-1&&v.z<1&&Math.abs(v.x)<0.96&&Math.abs(v.y)<0.96,name:target.name};
    }
    const localEnemies: Array<[number, number]> = [];
    const localVehicles: Array<[number, number]> = [];
    const localNpcs: Array<[number, number]> = [];
    const localCities: HudSnapshot['localMapItems']['cities'] = [];

    for (const e of this.enemies.enemies) {
      if (!e.alive) continue;
      if (e.position.distanceToSquared(pPos) > (mapRangeM + 20) ** 2) continue;
      this._relVec.subVectors(e.position, pPos);
      localEnemies.push([this._relVec.dot(cRight), this._relVec.dot(cFwd)]);
    }
    for (const v of this.vehicles.vehicles) {
      if (v.mode === 'held') continue;
      if (v.position.distanceToSquared(pPos) > (mapRangeM + 20) ** 2) continue;
      this._relVec.subVectors(v.position, pPos);
      localVehicles.push([this._relVec.dot(cRight), this._relVec.dot(cFwd)]);
    }
    for (const n of this.npcs.agents) {
      if (n.state === 'conduciendo' || n.state === 'carried' || n.state === 'rescued') continue;
      if (n.position.distanceToSquared(pPos) > (mapRangeM + 20) ** 2) continue;
      this._relVec.subVectors(n.position, pPos);
      localNpcs.push([this._relVec.dot(cRight), this._relVec.dot(cFwd)]);
    }
    for (const c of CITIES) {
      const reg = getRegionDef(c.id);
      if (reg.frame.origin.distanceTo(pPos) < 620) {
        this._relVec.subVectors(reg.frame.origin, pPos);
        localCities.push({
          dx: this._relVec.dot(cRight),
          dz: this._relVec.dot(cFwd),
          radius: c.radiusM,
          color: c.color,
          name: c.name,
        });
      }
    }

    const gp = { connected: Boolean(navigator.getGamepads?.().some(p => p?.connected)) };

    return {
      screen: this.screen,
      heroId: this.hero.heroId,
      currentCity: city.id,
      currentCityName: getNearbyRockLandmark(this.player.position) ?? this.worldLife.sites.find(s=>s.pos.distanceToSquared(this.player.position)<85*85)?.name ?? city.name,
      worldClockText: this.worldClock.formatClock(this.player.position),
      dayPhaseLabel: this.worldClock.getDayPhaseLabel(this.player.position),
      latDeg,
      lonDeg,
      inTestArena: city.id === 'zona_pruebas',
      motionState: this.player.motionState,
      isFlying: this.player.isFlying,
      flightModeLabel: this.player.getFlightModeLabel(),
      isAiming: this.player.isAiming,
      trackingAim: this.player.trackingAim,
      isShielding: this.player.isShielding,
      isInCombat: this.player.isInCombat,
      speedLevel: this.player.speedLevel,
      speedDisplayMps: this.player.getDisplaySpeedMps(),
      speedActualMps: this.player.velocity.length(),
      altitudeM: this.player.getAltitudeAboveGround(),
      waterDepthM: getWaterDepth(this.player.position),
      isBoosting: this.player.isBoosting,
      isBraking: this.player.isBraking,
      heroHp: this.player.heroHp,
      heroMaxHp: this.player.heroMaxHp,
      chargeRatio: this.player.isChargingThrow
        ? this.player.throwCharge
        : this.player.isChargingJump
          ? this.player.jumpCharge
          : 0,
      chargeKind: this.player.isChargingThrow ? 'throw' : this.player.isChargingJump ? 'superjump' : null,
      grabPrompt: this.player.grabPrompt,
      catchPrompt: this.player.catchPrompt,
      pushPrompt: this.player.pushPrompt,
      holdingPropName: this.player.getHeldLabel(),
      holdingPropMass: this.player.getHeldMass(),
      holdingFragilePct: this.player.getHeldFragilePct(),
      cloudDensity: this.cloudDensity,
      trust: { ...this.trust },
      creativeMode: this.settings.creativeMode,
      activeActivity: activeSummary,
      nearbyActivity: nearDef,
      activities: summaries,
      customMarker: this.customMarker,
      waypointScreen,
      nearestEnemyHud: nearEnemy
        ? {
            name: nearEnemy.name,
            kind: nearEnemy.kind,
            hp: nearEnemy.hp,
            maxHp: nearEnemy.maxHp,
            distanceM: nearEnemy.position.distanceTo(pPos),
            stateLabel: this.enemies.getStateLabel(nearEnemy),
            disarmed: nearEnemy.weaponDisarmed,
          }
        : null,
      lockedTargetScreen,
      lockedTargetId: target?.id ?? null,
      laserHeat: this.player.laserHeat,
      colossusHud: giant && giantRig && (giant.alive || giantRig.deathTime < 5) ? {
        name: giant.name, health: giant.hp / giant.maxHp,
        left: giantRig.arms.leftArm.attached, right: giantRig.arms.rightArm.attached,
        cue: !giant.alive ? 'Derrotado' : giant.state === 'telegraph' ? 'Ataque inminente · Esquiva' :
          this.player.lockedTarget === giant ? ({body:'Pecho',leftArm:'Brazo izquierdo',rightArm:'Brazo derecho'}[this.player.lockedPart]) : '',
      } : null,
      cuttingProgress: this.worldRefs.laserCuts.progress,
      laserActive: this.player.laserActive,
      laserOverheated: this.player.laserOverheated,
      mapRangeM,
      mapHeroAngle: Math.atan2(this.player.heroForward.dot(cRight),this.player.heroForward.dot(cFwd)),
      mapNorthAngle: Math.atan2(north.dot(cRight),north.dot(cFwd)),
      mapPhenomena,
      mapRoads,
      mapBuildings,
      mapSurfaces,
      municipal,
      mapObjective,
      comboCount: this.player.comboCount,
      toastText: this.activities.toastText,
      fps: this.fps,
      pointerLocked: document.pointerLockElement === this.renderer.domElement,
      gamepadConnected: gp.connected,
      hasSaveData: this.hasSave,
      playerPos: [pPos.x, pPos.y, pPos.z],
      localMapItems: {
        enemies: localEnemies,
        vehicles: localVehicles,
        npcs: localNpcs,
        cities: localCities,
      },
      diagnostics: this.showDiagnostics ? this.buildDiagnosticsSnapshot() : null,
    };
  }

  private stepSimulation(fixedDt: number, gp: ReturnType<GamepadReader['read']>): void {
    this.elapsed += fixedDt;
    this.worldClock.advance(fixedDt);
    setWaterTime(this.elapsed);

    // 1. Predictive spherical streaming before player sweeps
    this.regions.updateStreaming(this.player.position, this.player.velocity);
    this.worldRefs.interiors.update(this.player.position);

    if (this.cutPracticeCenter && this.cutPracticeCenter.distanceToSquared(this.player.position) > 150 ** 2) {
      this.cutPracticeCenter = null;
    }
    this.colossi.approach(this.player.position, !this.freeRoam, this.cutPracticeCenter ? 'central' : undefined);
    this.worldRefs.laserCuts.update(fixedDt);
    this.worldLife.update(fixedDt,this.player.position,this.player.velocity);
    this.naturalEvents.update(fixedDt,this.player.position,this.cameraRig.camForward);
    this.worldPickups.update(fixedDt,this.player.position);
    this.worldRefs.workshopYard.update(this.player.position);

    // 2. Player locomotion, grab/throw, flight, collisions
    this.player.stepFixed(fixedDt, this.settings, gp);
    this.environment.sampleSwimmer(this.elapsed,this.player.position,this.player.velocity,this.player.isSwimming);
    this.flightWake.update(fixedDt,this.player.position,this.player.velocity,this.player.isFlying && getWaterDepth(this.player.position) < .15,
      this.collision,this.vfx,this.alertPassersby,this.strikeGroundWake,this.recordWaterSkim);

    // 3. Destructibles & fragments under radial gravity
    this.destructibles.update(fixedDt, (pos, _dir, spd, p) => {
      if (spd > 8) this.sound.playHardCollision();
      if (spd > 12) this.npcs.notifyThreat(pos, 22);
      if (p.kind === 'fragile_cargo' && spd > 13 && p.fragileIntegrity !== undefined) {
        p.fragileIntegrity = Math.max(0, p.fragileIntegrity - Math.round((spd - 10) * 4));
      }
    });

    // 4. Destination traffic & physics vehicles on sphere
    this.vehicles.update(fixedDt, this.player.position, this.regions.loadedRegionIds, this.npcs.pedestrianPositionsBuf);

    // 5. Gather active enemy threat positions & tick persistent NPCs
    this.activeThreatsBuf.length = 0;
    for (const e of this.enemies.enemies) {
      if (e.alive) this.activeThreatsBuf.push(e.position);
    }
    this.npcs.update(
      fixedDt,
      this.elapsed,
      this.worldClock.timeHours,
      this.player.position,
      this.player.velocity,
      this.regions.loadedRegionIds,
      this.activeThreatsBuf
    );

    this.npcs.updatePhysics(fixedDt, this.regions.loadedRegionIds);

    // 6. Enemies & bolts
    this.enemies.update(
      fixedDt,
      this.elapsed,
      this.player.position,
      this.player.isDodging(),
      this.activities.getDefendTargetPos()
    );

    // 7. Activities & missions
    this.activities.update(fixedDt, this.elapsed, this.player.position, this.player.getHeldCivilian());

    this.sound.updateTraffic(fixedDt, this.vehicles.vehicles, this.player.position, this.cameraRig.camRight);
    this.sound.updateAmbience(
      fixedDt,
      this.elapsed,
      this.player.velocity.length(),
      this.player.getAltitudeAboveGround(),
      getCoastalFactorAtPos(this.player.position),
      this.player.isBraking,
      this.player.isFlying,
      this.player.isBoosting, this.environment.weather.rain*(this.rainSheltered?.23:1),
      this.environment.weather.air,this.environment.weather.wind,
    );

    const depth = getWaterDepth(this.player.position);
    if (depth>.12 && this.previousWaterDepth<=.12 && this.player.velocity.dot(this.player.heroUp)<-7) {
      const surface=this._projVec.copy(this.player.position).setLength(getWaterSurfaceRadius(this.player.position));
      this.environment.recordSplash(this.elapsed,surface,-this.player.velocity.dot(this.player.heroUp));
      this.vfx.emitImpactLanding(surface,'water',this.hero.heroId);
      this.sound.playImpactSlam(true);
    }
    this.previousWaterDepth=depth;
    this.sound.setSubmersion(depth);
    this.scoreElapsed+=fixedDt;
    if(this.scoreElapsed>=.25) {
      const city=getNearestCityAtPos(this.player.position);
      const nearby=this.player.lockedTarget ?? this.enemies.findNearestTarget(this.player.position,68);
      const activity=this.activities.activeType;
      const receiver = this.player.isFlying ? null : this.worldRefs.interiors.radioNear(this.player.position);
      let radio: {presence: number; pan: number} | undefined;
      if (receiver) {
        const offset = this._relVec.subVectors(receiver, this.player.position);
        const distance = offset.length();
        radio = {
          presence: 1 - THREE.MathUtils.smoothstep(distance, 2.5, 15),
          pan: THREE.MathUtils.clamp(offset.dot(this.cameraRig.camRight) / Math.max(1.5, distance), -1, 1),
        };
      }
      this.sound.updateScore(this.scoreElapsed,{
        city:city.id, localHour:getLocalSolarHours(this.worldClock.timeHours,this.player.position),
        altitude:this.player.getAltitudeAboveGround(), speed:this.player.velocity.length(), flying:this.player.isFlying,
        underwater:this.player.isSwimming || depth>1.8,
        fighting:this.player.isInCombat && Boolean(nearby), colossus:Boolean(nearby?.colossus && this.player.isInCombat),
        rescue:activity==='rescue_trapped' || activity==='rescue_height' || activity==='fragile_cargo',
        event:this.naturalEvents.threatAt(this.player.position), radio,
      });
      this.scoreElapsed=0;
    }

    if (this.vfx.updateSonic(fixedDt,this.player.position,this.player.velocity,this.player.isFlying && depth<.15,this.settings.speedEffects)) {
      this.sound.playSonicBoom();
      this.cameraRig.addShake(.52,this.settings);
    }
    this.vfx.updateFriction(fixedDt, this.player.position, this.player.velocity, !this.player.isGrounded && depth < .25);
    this.vfx.update(fixedDt);
    this.ejecta.update(fixedDt);
    if (this.retryColossus) {
      const {kind, city} = this.retryColossus;
      this.retryColossus = null;
      this.visitColossus(kind, city);
      this.activities.showToast('Has caído · Reintento desde la avenida', 4);
    }
  }

  private processPlayerGamepad(gp: ReturnType<GamepadReader['read']>, renderDt: number): void {
    const accepted = gp.aimHeld && gp.grabPressed && this.acceptNearbyActivity();
    this.player.processGamepadFrame(this.settings, accepted ? {...gp, grabPressed:false} : gp, renderDt);
  }

  private frame = (now: number): void => {
    const rawDt = (now - this.lastPerf) / 1000;
    this.lastPerf = now;
    const renderDt = Math.min(rawDt, 0.05);

    this.frameCounter++;
    if (now - this.fpsWindowStart >= 450) {
      this.fps = (this.frameCounter * 1000) / Math.max(1, now - this.fpsWindowStart);
      this.frameCounter = 0;
      this.fpsWindowStart = now;
    }

    const gp = this.gamepad.read();
    if (gp.connected) {
      if (gp.pausePressed) {
        this.setScreen(this.screen === 'playing' ? 'paused' : 'playing');
      } else if (gp.mapPressed && (this.screen === 'playing' || this.screen === 'map')) {
        this.setScreen(this.screen === 'playing' ? 'map' : 'playing');
      }
    }

    if (this.screen === 'playing') {
      this.processPlayerGamepad(gp, renderDt);

      const FIXED_DT = 1 / 60;
      this.simAccum = Math.min(this.simAccum + renderDt, FIXED_DT * 4);
      while (this.simAccum >= FIXED_DT) {
        this.stepSimulation(FIXED_DT, gp);
        this.simAccum -= FIXED_DT;
      }

      const alpha = this.simAccum / FIXED_DT;
      this.player.updatePresentation(renderDt, alpha, this.elapsed, this.settings);
    } else if (this.screen === 'menu' && this.elapsed === 0) {
      this.player.updatePresentation(renderDt, 1, now / 1000, this.settings);
    }

    // Follow the interpolated camera after it has been placed for this render.
    const visualDt = this.screen === 'playing' ? renderDt : renderDt * 0.2;
    if (this.elapsed>=this.nextRoofCheck || this.elapsed+.5<this.nextRoofCheck) {
      this.nextRoofCheck=this.elapsed+.42;
      const eye=this.camera.position;
      this.rainProbe.copy(eye).normalize().multiplyScalar(68).add(eye);
      this.rainSheltered=this.environment.weather.rain>.02 && this.collision.raycastSolid(eye,this.rainProbe,
        ['tree','npc','vehicle','debris','crate']).colliderId!==null;
    }
    this.cloudDensity = this.environment.update(
      visualDt, this.elapsed, this.player.position, this.camera.position, this.worldClock, this.player.velocity.length(),this.rainSheltered,
    );
    const weather=this.environment.weather, up=this.player.heroUp;
    this.windEast.set(up.z,0,-up.x);
    if(this.windEast.lengthSq()<1e-8)this.windEast.set(1,0,0);
    this.windEast.normalize(); this.windNorth.crossVectors(up,this.windEast).normalize();
    this.windEast.multiplyScalar(Math.cos(weather.windBearing)).addScaledVector(this.windNorth,Math.sin(weather.windBearing));
    setVegetationWind(this.elapsed,weather.wind,this.windEast);
    this.birds.update(this.elapsed,this.camera.position,this.environment.sunDir,weather.rain,
      getWaterDepth(this.camera.position)>.12 || weather.orbit>.15,this.birdCall);
    this.destructibles.distantFacades.update(visualDt,this.camera.position,this.regions.loadedRegionIds);
    this.streetLighting.update(this.environment.sunDir,weather.rain,visualDt,this.elapsed);
    this.hero.root.visible = !this.cameraRig.closeView;
    this.vfx.placeFriction(this.hero.root.position);
    this.footShadow.update(this.hero.root, this.collision, this.settings.shadows && this.player.isGrounded && !this.player.isFlying);

    this.hudThrottle += renderDt;
    if (this.hudThrottle >= 0.04) {
      this.hudThrottle = 0;
      this.hud.update(this.buildHudSnapshot(), this.elapsed);
    }

    this.pavementScars.sync();
    this.destructibles.facadeFittings.updateView(this.camera.position);
    this.renderer.render(this.scene, this.camera);
    this.flightLens.apply(this.renderer, this.cameraRig.lensStrength);
    requestAnimationFrame(this.frame);
  };

  private exposeQaHooks(): void {
    (window as unknown as Record<string, unknown>).__IMPACT_DEMO__ = {
      getColossusEncounterForQa: () => {
        const e = this.colossi.nearby(this.player.position), rig = e?.colossus;
        if (!e || !rig) return null;
        const arm = (side: 'leftArm' | 'rightArm') => {
          const {hp, maxHp, attached} = rig.arms[side];
          return {hp, maxHp, attached};
        };
        return { id: e.id, name: e.name, kind: e.kind, alive: e.alive, hp: e.hp, maxHp: e.maxHp, pos: e.position.toArray(),
          arms: {leftArm: arm('leftArm'), rightArm: arm('rightArm')},
          points: {body: this.enemies.colossusAimPoint(e,'body').toArray(),
            leftArm: this.enemies.colossusAimPoint(e,'leftArm').toArray(), rightArm: this.enemies.colossusAimPoint(e,'rightArm').toArray()},
          state: e.state, attackCount: rig.attackCount, rockHits: rig.rockHits, lastImpactId: rig.lastImpactId,
          fragments: rig.fragments.length, deathTime: rig.deathTime };
      },
      getColossusRocksForQa: () => this.colossi.sites.flatMap(site => site.rocks.map(p =>
        ({id: p.id, cityId: p.cityId, position: p.position.toArray(), held: p.isHeld, mass: p.mass}))),
      getCutTargetsForQa: () => this.worldRefs.laserCuts.getTargets(),
      getCutStatusForQa: () => this.worldRefs.laserCuts.getStatus(),
      getVehicleVisualsForQa: () => this.vehicles.getVisualsForQa(),
      aimAtForQa: (coords: [number, number, number], observer?: [number, number, number]) => {
        const point = new THREE.Vector3().fromArray(coords);
        if (observer) {
          const pos = new THREE.Vector3().fromArray(observer);
          this.player.spawnAt(pos, point.clone().sub(pos), true, false);
          this.preparePlayerRegion();
        }
        const up = this.player.heroUp, dir = point.clone().sub(this.camera.position).normalize();
        this.cameraRig.camForward.copy(dir).projectOnPlane(up).normalize();
        this.cameraRig.camRight.crossVectors(this.cameraRig.camForward, up).normalize();
        this.cameraRig.pitch = Math.asin(THREE.MathUtils.clamp(dir.dot(up), -1, 1));
        this.camera.up.copy(up);
        this.camera.lookAt(point);
        this.camera.updateMatrixWorld(true);
      },
      getStreetLightingForQa: () => this.streetLighting.getState(),
      getFrictionForQa: () => this.vfx.frictionSnapshot(),
      getTerrainDamageForQa: () => terrainDamage.capture(),
      getBuildingBreachesForQa: () => this.destructibles.captureBreaches(),
      sweepPassageForQa: (a:number[], b:number[]) => {
        const start = new THREE.Vector3().fromArray(a), end = new THREE.Vector3().fromArray(b);
        const result = this.collision.sweepMove(start,end.clone().sub(start),GAMEPLAY_CONFIG.physics.heroRadius,
          GAMEPLAY_CONFIG.physics.heroHeight,undefined,false,'seabed');
        return {blocked:result.hitSolid,id:result.hitColliderId,remaining:result.position.distanceTo(end)};
      },
      getCraterEjectaForQa: () => this.ejecta.stats(),
      getInteriorsForQa: () => this.worldRefs.interiors.snapshot(),
      captureShopViewForQa: (from:number[],to:number[]) => {
        const view=this.camera.clone();
        view.position.fromArray(from);view.up.copy(view.position).normalize();view.lookAt(new THREE.Vector3().fromArray(to));
        view.fov=68;view.near=.06;view.updateProjectionMatrix();view.updateMatrixWorld(true);
        const visible=this.hero.root.visible;
        this.hero.root.visible=false;
        try {this.renderer.render(this.scene,view);return this.renderer.domElement.toDataURL('image/jpeg',.93);}
        finally {this.hero.root.visible=visible;}
      },
      getPavementScarsForQa: () => this.pavementScars.capture(),
      getShellPanelForQa: (id: string) => this.destructibles.getShellPanelForQa(id),
      getScoreState: () => this.sound.getScoreState(),
      getState: () => {
        const dir = getUpAt(this.player.position);
        const { latDeg, lonDeg } = dirToLatLon(dir);
        return {
          screen: this.screen,
          planetRadiusM: PLANET_RADIUS,
          waterDepthM: getWaterDepth(this.player.position),
          latDeg,
          lonDeg,
          altitudeM: this.player.getAltitudeAboveGround(),
          isFlying: this.player.isFlying,
          isGrounded: this.player.isGrounded,
          speedLevel: this.player.speedLevel,
          speedActual: this.player.velocity.length(),
          motionState: this.player.motionState,
          pos: this.player.position.toArray(),
          up: this.player.heroUp.toArray(),
          fwd: this.player.heroForward.toArray(),
          worldTimeHours: this.worldClock.timeHours,
          worldClockText: this.worldClock.formatClock(this.player.position),
          activeActivityId: this.activities.activeId,
          completedActivities: Array.from(this.activities.completedIds),
          trustScore: this.trust.score,
          coastalFactor: getCoastalFactorForQa(this.player.position),
          customMarker: this.customMarker,
          heldLabel: this.player.getHeldLabel(),
          comboCount:this.player.comboCount,
          chargingJump: this.player.isChargingJump,
          chargingThrow:this.player.isChargingThrow,
          throwCharge:this.player.throwCharge,
          velocity:this.player.velocity.toArray(),
          heroHp:this.player.heroHp,
          isShielding:this.player.isShielding,
          jumpCharge: this.player.jumpCharge,
          lockedTargetId: this.player.lockedTarget?.id ?? null,
          isAiming: this.player.isAiming,
          laserActive: this.player.laserActive,
          laserHeat: this.player.laserHeat,
          laserOverheated: this.player.laserOverheated,
          heldPos: this.player.heldItem && this.player.heldItem.kind !== 'caught_bolt' ? this.player.heldItem.ref.position.toArray() : null,
          renderPos: this.hero.root.position.toArray(),
          brokenSections: this.destructibles.getBrokenIds().length,
        };
      },
      getDiagnostics: () => this.buildDiagnosticsSnapshot(),
      spawnOcclusionWallForQa: () => {
        const reg=getRegionDef('zona_pruebas');
        this.destructibles.addWallModuleOnFrame(reg.frame,'zona_pruebas',`qa_wall_${Date.now()}`,'zona_pruebas',-30,0,-80,8,7,0.8);
      },
      spawnCombatTargetForQa: (kind: 'robot_heavy'|'rival_flyer'|'support_unit',distance=8,side=0) => {
        const pos=this.player.position.clone().addScaledVector(this.player.heroForward,distance).addScaledVector(this.cameraRig.camRight,side);
        const up=getUpAt(pos);const sup=this.collision.getSupportBelow(pos,up,0.5,1);
        pos.copy(up).multiplyScalar(sup.radius+(kind==='robot_heavy'?0:3));
        const id=`qa_enemy_${Date.now()}_${this.enemies.enemies.length}`;
        this.enemies.spawnEnemy(id,getNearestCityAtPos(pos).id,kind,pos);return id;
      },
      launchAtBuildingForQa: ({ speed = 95, angleRad = 0, standOffM = 18, sectionId, allowBroken = false }: {
        speed?: number; angleRad?: number; standOffM?: number; sectionId?: string; allowBroken?: boolean;
      } = {}) => {
        const section = sectionId
          ? this.destructibles.items.get(sectionId)
          : Array.from(this.destructibles.items.values()).find(item =>
            item.regionId === 'central' && item.id.includes('_shell_') && item.id.includes('front_1_1') && !item.broken,
          );
        if (!section || (!allowBroken && section.broken) || section.kind !== 'wall_module') return null;
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(section.baseQuat);
        const normal = new THREE.Vector3(0, 0, -1).applyQuaternion(section.baseQuat);
        const approach = normal.clone().negate().applyAxisAngle(up, angleRad);
        const pos = section.position.clone().addScaledVector(approach, -standOffM).addScaledVector(up, -0.8);
        this.player.spawnAt(pos, approach, true);
        this.player.velocity.copy(approach).multiplyScalar(speed);
        this.regions.updateStreaming(pos, this.player.velocity);
        return { id: section.id, pos: section.position.toArray(), normal: normal.toArray(), initial: pos.toArray() };
      },
      getCombatTargets: () => this.enemies.enemies.map(e=>({id:e.id,kind:e.kind,hp:e.hp,alive:e.alive,pos:e.position.toArray(),velocity:e.velocity.toArray(),state:e.state,thrown:e.wasThrown,isHeld:e.isHeld,throwAttackId:e.throwAttackId})),
      getBuildingSections: () => Array.from(this.destructibles.items.values()).filter(i=>i.id.includes('_shell_')).map(i=>({id:i.id,pos:i.position.toArray(),broken:i.broken,hp:i.hp,half:i.halfExtents.toArray()})),
      getTacticalMap: () => { const s=this.buildHudSnapshot();return {roads:s.mapRoads.length,buildings:s.mapBuildings.length,range:s.mapRangeM,bridges:s.municipal.bridges.length,parks:s.municipal.parks.length,angle:s.mapHeroAngle,objective:s.mapObjective}; },
      getLightingForQa: () => this.environment.getLightingSnapshot(),
      getBirdsForQa: () => this.birds.snapshot(),
      getForestViewForQa: (id?: string) => this.worldLife.getForestView(id),
      getTerrainElevationForQa: (lat: number, lon: number) => getPlanetElevation(latLonToDir(lat, lon)),
      getDrawGroupsForQa: () => {
        const list=this.renderer.renderLists.get(this.scene,0);
        return [...list.opaque,...list.transparent,...list.transmissive].map(({object,material,geometry})=>{
          const names:string[]=[];
          for(let p:THREE.Object3D|null=object;p;p=p.parent) if(p.name) names.push(p.name);
          const n=object instanceof THREE.InstancedMesh ? object.count : 1;
          return {name:names.join('/'),material:material.name,triangles:n*(geometry?.index?.count??geometry?.attributes.position?.count??0)/3};
        });
      },
      getRenderInfo: () => ({calls:this.renderer.info.render.calls,triangles:this.renderer.info.render.triangles,geometries:this.renderer.info.memory.geometries}),
      spawnArenaEnemy: (kind: 'robot_heavy'|'rival_flyer'|'support_unit') => this.worldRefs.spawnArenaPreset(kind),
      pressActionForQa: (action: keyof typeof this.keybinds.bindings, down:boolean) => down ? this.player.onKeyDown(this.keybinds.bindings[action], this.settings) : this.player.onKeyUp(this.keybinds.bindings[action]),
      launchProjectileForQa: (kind: 'prop' | 'vehicle' | 'crate', speed = 70) => {
        const pos=this.player.position.clone().addScaledVector(this.player.heroForward,5).addScaledVector(this.player.heroUp,1.2);
        const vel=this.player.heroForward.clone().multiplyScalar(speed);
        const id=`qa_throw_${Date.now()}`;
        if(kind==='vehicle') {
          const v=this.vehicles.vehicles.find(v=>v.cityId==='zona_pruebas'&&v.mode!=='held');
          if(!v) return null;
          v.position.copy(pos); getUpAt(pos,v.up); this.vehicles.onReleased(v,vel,true);v.throwAttackId=id;
          this.vehicles.syncCollider(v);return id;
        }
        const p=this.destructibles.spawnRobotWeaponPart(getNearestCityAtPos(pos).id,pos,this.player.heroForward);
        if(kind==='crate') p.kind='crate';
        p.velocity.copy(vel);p.wasThrown=true;p.throwAttackId=id;p.asleep=false;
        this.destructibles.updatePropCollider(p);return id;
      },
      launchPropAtBuildingForQa: () => {
        const it=Array.from(this.destructibles.items.values()).find(i=>i.regionId==='central'&&i.id.includes('_shell_')&&i.id.includes('front_1_1')&&!i.broken);
        if(!it) return null;
        const up=new THREE.Vector3(0,1,0).applyQuaternion(it.baseQuat), out=new THREE.Vector3(0,0,-1).applyQuaternion(it.baseQuat);
        const pos=it.position.clone().addScaledVector(out,18);
        this.player.spawnAt(pos.clone().addScaledVector(up,6),out.clone().negate(),true);
        this.regions.updateStreaming(pos,new THREE.Vector3());
        const p=this.destructibles.spawnRobotWeaponPart('central',pos,out.clone().negate());
        p.velocity.copy(out).multiplyScalar(-95);p.mass=3;p.wasThrown=true;p.throwAttackId=`qa_prop_building_${Date.now()}`;p.asleep=false;
        return it.id;
      },
      getCityDistrictsForQa: () => this.worldRefs.cityDistricts,
      getSuburbsForQa: () => this.worldRefs.suburbs,
      getNeighborhoodsForQa: () => this.worldRefs.urbanExpansion,
      getCityDestructionForQa: () => this.destructibles.getCityDestructionSnapshot(),
      poseCityMemberForQa: (id: string, distance = 2.8, side = 1) => {
        const item = this.destructibles.items.get(id);
        if (!item?.cityStructureId || !Number.isFinite(distance) || !Number.isFinite(side)) return false;
        const facing = new THREE.Vector3(0, 0, side < 0 ? -1 : 1).applyQuaternion(item.baseQuat);
        const point = item.position.clone().addScaledVector(facing, THREE.MathUtils.clamp(distance, 0.8, 12));
        const up = getUpAt(point);
        point.setLength(PLANET_RADIUS + Math.max(SEA_LEVEL, getPlanetElevation(up)) + 1.25);
        this.regions.updateStreaming(point, new THREE.Vector3());
        const support = this.collision.getSupportBelow(point, up, 0.24, 0.5);
        point.setLength(support.radius + 0.07);
        this.player.spawnAt(point, facing.negate(), false);
        this.preparePlayerRegion();
        return true;
      },
      flyAboveLandmarkForQa: (id: string) => {
        const landmark = this.worldRefs.cityDistricts.flatMap(district => district.landmarks).find(item => item.id === id);
        if (!landmark) return false;
        const roof = new THREE.Vector3(...landmark.roof);
        const up = getUpAt(roof);
        const position = roof.clone().addScaledVector(up, 4);
        this.player.spawnAt(position, this.player.heroForward, true, false);
        this.preparePlayerRegion();
        return true;
      },
      setCameraPitchForQa: (pitch:number) => {this.cameraRig.pitch=THREE.MathUtils.clamp(pitch,-1.22,1.12);},
      setBahiaVisibleForQa: (visible:boolean) => {this.bahiaPilot.root.visible=visible;},
      prepareEnemyGrabForQa: (id:string) => {
        const e=this.enemies.enemies.find(e=>e.id===id);if(!e)return false;e.state='exposed';e.stateTimer=4;e.weaponDisarmed=true;return true;
      },
      spawnBoltForQa: (from:number[],to:number[],speed=120) => {
        const start=new THREE.Vector3(...from),end=new THREE.Vector3(...to);
        const mesh=new THREE.Mesh(new THREE.SphereGeometry(.28,8,8),new THREE.MeshBasicMaterial({color:0xffaa55}));mesh.position.copy(start);this.scene.add(mesh);
        this.enemies.bolts.push({id:`qa_bolt_${Date.now()}`,mesh,pos:start,vel:end.sub(start).normalize().multiplyScalar(speed),age:0,life:3.2,sourceKind:'robot_heavy',caught:false});
      },
      getBoltCountForQa: () => this.enemies.bolts.length,
      getPropsForQa: () => this.destructibles.sharedProps.map(p=>({id:p.id,kind:p.kind,label:p.label,pos:p.position.toArray(),velocity:p.velocity.toArray(),held:p.isHeld,assetStatus:p.mesh.userData.assetStatus})),
      getHeldGripForQa: () => this.player.getHeldGripForQa(),
      getWorldPickupForQa: (source:string) => {
        const prop=this.destructibles.sharedProps.find(p=>p.worldSourceId===source);
        const item=this.destructibles.items.get(source);
        return {source,originalCollider:!!this.collision.getBoxById(item?.colliderId??source),
          originalVisible:item?item.mesh.visible:undefined,body:prop?{held:prop.isHeld,pos:prop.position.toArray(),
          rotation:prop.mesh.quaternion.toArray(),label:prop.label,mass:prop.mass,asleep:prop.asleep,thrown:prop.wasThrown,
          collider:!!this.collision.getBoxById(prop.colliderId),parts:prop.mesh.children[0].children.length}:null};
      },
      getHeldPhysicsForQa: () => {const item=this.player.heldItem;return item&&item.kind!=='caught_bolt'?{id:item.ref.id,kind:item.kind,pos:item.ref.position.toArray(),hp:'hp' in item.ref?item.ref.hp:null}:null;},
      setHeldHpForQa: (hp:number) => {const item=this.player.heldItem;if(item&&(item.kind==='prop'||item.kind==='vehicle'))item.ref.hp=hp;},
      interceptShieldForQa: (damage:number) => this.player.handleShieldIntercept(this.player.position,damage),
      getNaturalEventsForQa: () => this.naturalEvents.snapshot(),
      getWorldLifeForQa: () => this.worldLife.debug(),
      getMapYardState: () => this.worldRefs.workshopYard.snapshot(this.player.position, this.renderer.info.render),
      getMapDistrictState: () => this.worldRefs.workshopYard.districtSnapshot(this.player.position, this.renderer.info.render),
      poseMapYardForQa: (id: string, yawDeg = 0, distance = 1.35, area: 'yard' | 'district' = 'yard') => {
        const pose = this.worldRefs.workshopYard.poseForQa(id, yawDeg, distance, area);
        if (!pose) return false;
        this.player.spawnAt(pose.position, pose.forward, false, false);
        this.preparePlayerRegion();
        return true;
      },
      visitWorldSiteForQa: (id:string) => {
        const site=this.worldLife.sites.find(s=>s.id===id);if(!site)return false;
        this.startSandbox();const pos=new THREE.Vector3(0,.25,15).applyQuaternion(site.frame.quat).add(site.pos);
        const fwd=new THREE.Vector3(0,0,-1).applyQuaternion(site.frame.quat);
        this.player.spawnAt(pos,fwd,false,false);this.regions.updateStreaming(pos,this.player.velocity);this.worldLife.update(1,pos,this.player.velocity);return true;
      },
      visitNatureForQa: (kind:'tree'|'rock'='tree') => {
        const item=this.worldLife.sample(kind);if(!item)return null;
        const tangent=new THREE.Vector3(1,0,0).cross(item.up).normalize();
        const pos=item.pos.clone().addScaledVector(tangent,5).addScaledVector(item.up,.25);
        this.player.spawnAt(pos,tangent.clone().negate(),false,false);this.regions.updateStreaming(pos,this.player.velocity);this.worldLife.update(1,pos,this.player.velocity);
        return {id:item.id,pos:item.pos.toArray(),up:item.up.toArray(),height:item.height,radius:item.radius};
      },
      getBahiaPilot: () => ({...this.bahiaPilot.snapshot(),playerLocal:this.bahiaPilot.localPoint(this.player.position).toArray(),
        loadedColliders:this.bahiaPilot.colliderIds.filter(id=>this.collision.queryNear(this.bahiaPilot.root.position.x,this.bahiaPilot.root.position.y,this.bahiaPilot.root.position.z,22).some(c=>c.id===id)).length}),
      visitBahiaPilot: (x=0.8,y=0.03,z=6,flying=false) => this.visitBahiaPilot(x,y,z,flying),
      probeBahiaCameraForQa: (from:number[], to:number[]) => {
        return this.collision.raycastCamera(this.bahiaPilot.worldPoint(from[0],from[1],from[2]),this.bahiaPilot.worldPoint(to[0],to[1],to[2]));
      },
      probeBahiaPilot: (from:number[], to:number[]) => {
        const start=this.bahiaPilot.worldPoint(from[0],from[1],from[2]),end=this.bahiaPilot.worldPoint(to[0],to[1],to[2]);
        const hit=this.collision.sweepMove(start,end.sub(start),GAMEPLAY_CONFIG.physics.heroRadius,GAMEPLAY_CONFIG.physics.heroHeight);
        return {local:this.bahiaPilot.localPoint(hit.position).toArray(),hit:hit.hitSolid,collider:hit.hitColliderId};
      },
      getLockedTargetScreenForQa: () => this.buildHudSnapshot().lockedTargetScreen,
      getOpticStateForQa: () => this.player.getOpticStateForQa(),
      processGamepadForQa: (dt = 1 / 60) => this.processPlayerGamepad(this.gamepad.read(),dt),
      getPortIncidentForQa: () => this.activities.getPortIncidentState(),
      getPuertoArtForQa: () => this.puertoArt,
      getPuertoColliderViewForQa: () => {
        const { x, y, z } = this.player.position;
        const ids = new Set([...this.puertoArt.colliderIds, ...this.bahiaPilot.colliderIds]);
        const nearby = this.collision.queryNear(x, y, z, 38).filter(box => ids.has(box.id));
        return nearby.map(box => {
          const corners: Array<number[] | null> = [];
          for (let corner = 0; corner < 8; corner++) {
            const vertex = new THREE.Vector3(corner & 1 ? box.maxX : box.minX,
              corner & 2 ? box.maxY : box.minY, corner & 4 ? box.maxZ : box.minZ)
              .applyQuaternion(box.quat).add(box.origin).project(this.camera);
            corners.push(vertex.z >= -1 && vertex.z <= 1 ? vertex.toArray() : null);
          }
          return { id: box.id, corners };
        });
      },
      getHeroRigForQa: () => this.hero.getPresentationStatus(),
      getFlightWakeForQa: () => ({ pulses: this.flightWake.pulses, impacts: this.flightWake.impacts, surface: this.flightWake.lastSurface }),
      getFractureForQa: (id: string) => this.destructibles.fractureState(id),
      enableHeroRigForQa: (enabled:boolean) => this.hero.enableRiggedH01(enabled),
      getHighwaysForQa: () => this.worldRefs.highways.map(road => ({
        id:road.id, from:road.from, to:road.to, navigationNodes:road.navigationNodes,
        stations:road.stations.map(s => ({center:s.center.toArray(), left:s.left.toArray(), right:s.right.toArray(), bridge:s.bridge, distance:s.distanceM})),
      })),
      getSupportForQa: (point:[number,number,number]) => {
        const position = new THREE.Vector3(...point);
        const support = this.collision.getSupportBelow(position,getUpAt(position),0.35,0.7);
        return {position:support.point.toArray(), id:support.colliderId, surface:support.surface};
      },
      visitPuertoAlertForQa: () => this.visitPuertoAlert(),
      spawnCivilianForQa: (distance=3) => {
        const pos=this.player.position.clone().addScaledVector(this.player.heroForward,distance);
        const up=getUpAt(pos),sup=this.collision.getSupportBelow(pos,up,0.3,1);
        pos.copy(up).multiplyScalar(sup.radius);
        const id=`qa_npc_${Date.now()}`;
        this.npcs.spawnRescueCivilian({id,label:'Civil QA',cityId:getNearestCityAtPos(pos).id,pos,shirtHex:0x55aaff,state:'need_help'});
        return id;
      },
      getNpcPhysics: () => this.npcs.agents.filter(a=>a.mesh.visible).map(a=>({id:a.id,pos:a.position.toArray(),state:a.state,hasCollider:this.collision.queryNear(a.position.x,a.position.y,a.position.z,2).some(c=>c.id===`npc_${a.id}`)})),
      fireImpulseAtNpcForQa: (id:string) => {const a=this.npcs.agents.find(n=>n.id===id);if(a)this.npcs.applyImpulseAt(a.position.clone().addScaledVector(a.up,0.8),a.forward.clone().multiplyScalar(9).addScaledVector(a.up,4),0.8);},
      toggleDiagnostics: (force?: boolean) => {
        this.showDiagnostics = force !== undefined ? force : !this.showDiagnostics;
        this.hud.update(this.buildHudSnapshot(), this.elapsed);
        return this.showDiagnostics;
      },
      setWorldTimeForQa: (hours: number) => {
        this.worldClock.setTimeHours(hours);
      },
      startSandbox: () => this.startSandbox(),
      enterTestArena: () => this.enterTestArena(),
      toggleMap: (open?: boolean) => this.setScreen(open === undefined ? (this.screen === 'map' ? 'playing' : 'map') : open ? 'map' : 'playing'),
      teleportToLatLon: (latDeg: number, lonDeg: number, altOffset = 0.35, flying = false) => {
        const dir = latLonToDir(latDeg, lonDeg, new THREE.Vector3());
        const r = PLANET_RADIUS + Math.max(SEA_LEVEL, getPlanetElevation(dir)) + altOffset;
        const pos = dir.clone().multiplyScalar(r);
        // True geographic North tangent (or +X/+Z fallback right at exact pole)
        const east = new THREE.Vector3(0, 1, 0).cross(dir);
        const north =
          east.lengthSq() > 1e-4
            ? new THREE.Vector3().crossVectors(dir, east.normalize()).normalize()
            : parallelTransportForward(UP_Y, dir, new THREE.Vector3(0, 0, -1));
        this.player.spawnAt(pos, north, flying, false);
        this.preparePlayerRegion();
      },
      teleportToRegion: (regionId: RegionId, lx = 0, lyOffset = 0.35, lz = 18, flying = false) => {
        const reg = getRegionDef(regionId);
        const pos = new THREE.Vector3();
        placeOnSphere(reg.frame, lx, lyOffset, lz, pos);
        const up = getUpAt(pos);
        const fwd = reg.frame.forward.clone();
        parallelTransportForward(reg.frame.up, up, fwd);
        this.player.spawnAt(pos, fwd, flying, false);
        this.preparePlayerRegion();
      },
      getRegionStatus: () => ({
        loaded: Array.from(this.regions.loadedRegionIds),
        predicted: Array.from(this.regions.predictedRegionIds),
        skylines: Array.from(this.regions.regions.values())
          .filter(region => region.skyline.visible && region.skyline.children.length > 0)
          .map(region => region.def.id),
        colliderCount: this.collision.getColliderCount(),
      }),
      getNpcList: () =>
        this.npcs.agents.map((a) => ({
          id: a.id,
          name: a.name,
          cityId: a.cityId,
          role: a.role,
          state: a.state,
          transportMode: a.transportMode,
          assignedVehicleId: a.assignedVehicleId,
          targetNodeId: a.targetNodeId,
          goalNodeId: a.goalNodeId,
          rerouteCount: a.rerouteCount,
          lastRerouteReason: a.lastRerouteReason,
          simTier: a.simTier,
          pos: a.position.toArray(),
        })),
      getNpcById: (id: string) => this.npcs.getNpcDebugInfo(id),
      placeBlockerAheadOfNpc: (npcId: string) => {
        const a = this.npcs.agents.find((n) => n.id === npcId);
        if (!a) return false;
        const reg = getRegionDef(a.regionId);
        const blockPos = a.position.clone().addScaledVector(a.forward, 1.7);
        const rel = new THREE.Vector3().subVectors(blockPos, reg.frame.origin);
        const lx = rel.dot(reg.frame.right);
        const lz = rel.dot(reg.frame.forward);
        this.destructibles.addSharedPropOnFrame(reg.frame, a.regionId, {
          id: `qa_blocker_${Date.now()}`,
          label: 'Barrera QA',
          kind: 'crate',
          cityId: a.cityId,
          lx,
          lyOffset: 0.3,
          lz,
          mass: 2.8,
          size: [3.2, 2.2, 3.2],
          colorHex: 0xef4444,
          permanent: false,
        });
        return true;
      },
      triggerThreatAtNpc: (npcId: string, radius = 28) => {
        const a = this.npcs.agents.find((n) => n.id === npcId);
        if (!a) return false;
        this.npcs.notifyThreat(a.position, radius);
        return true;
      },
      getVehicleList: () =>
        this.vehicles.vehicles.map((v) => ({
          id: v.id,
          cityId: v.cityId,
          mode: v.mode,
          driverNpcId: v.driverNpcId,
          speed: v.currentTrafficSpeed,
          pos: v.position.toArray(),
        })),
      liftTrafficCarById: (vehId: string) => {
        const v = this.vehicles.vehicles.find((x) => x.id === vehId);
        if (!v) return null;
        const modeBefore = v.mode;
        const driverBefore = v.driverNpcId;
        const up = v.up.clone();
        const right = new THREE.Vector3().crossVectors(up, v.forward).normalize();
        const nearPos = v.position.clone().addScaledVector(right, 3.1);
        const dirToCar = new THREE.Vector3().subVectors(v.position, nearPos).addScaledVector(up, 0).normalize();
        this.player.spawnAt(nearPos, dirToCar, false, false);
        this.regions.updateStreaming(this.player.position, this.player.velocity);
        this.player.onKeyDown(this.keybinds.bindings.grabCatch, this.settings);
        this.player.onKeyUp(this.keybinds.bindings.grabCatch);
        return {
          vehId: v.id,
          modeBefore,
          modeAfter: v.mode,
          driverBefore,
          driverAfter: v.driverNpcId,
          heldLabel: this.player.getHeldLabel(),
        };
      },
      releaseHeldForQa: (throwIt = false) => {
        this.player.releaseHeldItem(throwIt, throwIt ? 0.5 : 0);
      },
      breakWallInRegion: (regionId: RegionId) => {
        for (const it of this.destructibles.items.values()) {
          if (it.regionId === regionId && it.kind === 'wall_module' && !it.broken) {
            const attackId = `qa_break_${Date.now()}`;
            this.destructibles.applyImpactDamage({
              source: 'player',
              pos: it.position.clone(),
              dir: this.player.heroForward.clone(),
              radius: 4.5,
              force: 999,
              speed: 40,
              attackId,
            });
            return { itemId: it.id, broken: it.broken };
          }
        }
        return null;
      },
      getItemBrokenState: (itemId: string) => this.destructibles.items.get(itemId)?.broken ?? null,
      setCustomMarkerForQa: (latDeg: number, lonDeg: number) => {
        const dir = latLonToDir(latDeg, lonDeg, new THREE.Vector3());
        const r = PLANET_RADIUS + Math.max(0, getPlanetElevation(dir)) + 2.0;
        const wp = dir.multiplyScalar(r);
        this.customMarker = { x: wp.x, y: wp.y, z: wp.z, latDeg, lonDeg, label: 'Pin QA' };
        return this.customMarker;
      },
      startActivityForQa: (id: string) => this.activities.startActivity(id),
      completeActiveForQa: () => this.activities.completeActiveForQa(),
      restoreCurrentZone: () => this.restoreCurrentZone(),
      restoreAllWorld: () => this.restoreAllWorld(),
      saveGame: () => this.saveGame(),
      loadSavedGame: () => this.loadSavedGame(),
      stepDeterministicForQa: (steps: number, dtPerStep = 1 / 60) => {
        const gp = this.gamepad.read();
        for (let i = 0; i < steps; i++) {
          this.stepSimulation(dtPerStep, gp);
        }
        this.player.updatePresentation(dtPerStep, 1.0, this.elapsed, this.settings);
        const dir = getUpAt(this.player.position);
        const { latDeg, lonDeg } = dirToLatLon(dir);
        return {
          latDeg,
          lonDeg,
          altitudeM: this.player.getAltitudeAboveGround(),
          pos: this.player.position.toArray(),
          vel: this.player.velocity.toArray(),
          nan: this.player.position.toArray().some((n) => Number.isNaN(n)),
        };
      },
      getCameraState: () => this.cameraRig.getDebugSnapshot(),
      getPolishCourse: () => this.worldRefs.polishCourse,
    };
  }
}

function getCoastalFactorForQa(pos: THREE.Vector3): number {
  const dir = getUpAt(pos);
  const elev = getPlanetElevation(dir);
  return elev <= 1.5 ? 1 : elev >= 12 ? 0.12 : 1 - (elev - 1.5) / 10.5;
}

void loadArchitecturalSurfaces().then(() => new ImpactBeyondSandbox());

