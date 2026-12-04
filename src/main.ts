import * as THREE from 'three';
import {
  DEFAULT_SETTINGS,
  DiagnosticsSnapshot,
  GameSettings,
  HeroId,
  HudSnapshot,
  MapMarker,
  RegionId,
  SaveDataV3,
  TrustState,
} from './types';
import { GAMEPLAY_CONFIG } from './config/gameplayConfig';
import { KeybindManager } from './config/keybinds';
import { SoundEngine } from './audio/soundEngine';
import { HeroCharacter } from './character/heroRig';
import { VfxManager } from './character/vfx';
import { ActivityManager, PUERTO_ALERT_ID } from './gameplay/activities';
import { CameraRig } from './gameplay/cameraRig';
import { EnemySystem } from './gameplay/enemies';
import { GamepadReader } from './gameplay/gamepad';
import { KineticImpact } from './gameplay/kineticImpact';
import { NpcSystem } from './gameplay/npcSystem';
import { hasSavedGame, readSaveGame, writeSaveGame } from './gameplay/persistence';
import { PlayerController } from './gameplay/playerController';
import { VehicleSystem } from './gameplay/vehicles';
import { CollisionWorld } from './world/collision';
import { DestructibleSystem } from './world/destructibles';
import { WorldEnvironment } from './world/environment';
import { BahiaPilot } from './world/bahiaPilot';
import { attachPuertoArt, type PuertoArtReport } from './world/puertoArt';
import { WorldLife } from './world/worldLife';
import { RegionManager } from './world/regionManager';
import { StreetLighting } from './world/streetLighting';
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
  private readonly collision = new CollisionWorld();
  private readonly environment: WorldEnvironment;
  private readonly worldClock = new WorldClock();
  private readonly destructibles: DestructibleSystem;
  private readonly regions: RegionManager;
  private readonly vehicles: VehicleSystem;
  private readonly npcs: NpcSystem;
  private readonly enemies: EnemySystem;
  private readonly worldRefs: WorldRefs;
  private readonly bahiaPilot: BahiaPilot;
  private readonly worldLife: WorldLife;
  private readonly streetLighting: StreetLighting;
  private readonly kineticImpact: KineticImpact;
  private readonly puertoArt: PuertoArtReport;
  private readonly hero: HeroCharacter;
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
    this.vfx = new VfxManager(this.scene);

    this.destructibles = new DestructibleSystem(this.scene, this.collision, this.vfx, {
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
        this.activities.showToast(`Amenaza neutralizada: ${e.name}`);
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

    this.worldLife=new WorldLife(this.scene,this.collision);
    this.streetLighting = new StreetLighting(this.regions.getRegion('central'), this.destructibles,
      this.worldRefs.centralAvenueMaterials);
    this.destructibles.onExternalImpact=event=>this.worldLife.applyImpact(event);
    this.worldLife.onBreak=(pos,kind,dir)=>{this.vfx.emitDustBurst(pos.clone().addScaledVector(getUpAt(pos),2),kind==='tree'?12:18,kind==='tree'?0x657f4c:0x9b9686);this.destructibles.spawnNatureFragment(getNearestCityAtPos(pos).id,pos.clone().addScaledVector(getUpAt(pos),1.2),dir,kind==='tree');this.sound.playTreeFall();};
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
        onHighSpeedCollision: () => this.cameraRig.addShake(0.65, this.settings),
        onKineticFlightContact: (contact, velocity) => this.kineticImpact.hitFlightContact(contact, velocity),
        onHardLanding: (pos, _surface, speed) => {
          if (this.kineticImpact.land(pos, speed) === 0) return;
          this.sound.playHardCollision();
          this.cameraRig.addShake(0.22, this.settings);
          this.npcs.notifyThreat(pos, 12);
        },
        onImpactLanding: (pos, _surface, speed) => this.kineticImpact.land(pos, speed, false),
      }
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
        onEnterTestArena: () => this.enterTestArena(),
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
        onOpenMap: () => this.setScreen('map'),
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
      this.worldLife.sites
    );

    // Spawn at Central avenue on the spherical planet and preload surrounding region
    if (this.freeRoam) this.stageOpeningFlight();
    else this.player.spawnAt(getCentralStartWorldPos(), Math.PI, false);
    this.preparePlayerRegion();
    this.applySettings(this.settings);
    this.setupInputs();
    this.exposeQaHooks();
    this.bahiaPilot.ready.then(() => {
      const params = this.launchParams;
      const districtEntry = params.get('v51') ?? params.get('v50');
      const volumeEntry = params.get('v53');
      const workshopEntry = params.get('prueba');
      if (workshopEntry === 'patio' || workshopEntry === 'talleres') {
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
    this.worldLife.update(0, this.player.position, this.player.velocity, true);
    this.worldRefs.workshopYard.update(this.player.position);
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

  private visitVolumeRoute(route: string): void {
    let start: THREE.Vector3;
    let target: THREE.Vector3;
    let label: string;
    let flying = true;
    let pitch = 0.12;
    if (route === 'costa') {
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
    this.cameraRig.pitch = pitch;
    this.preparePlayerRegion();
    this.activities.showToast(label);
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

  private applySettings(next: GameSettings): void {
    this.settings = next;
    saveSettings(next);
    this.renderer.shadowMap.enabled = next.shadows;
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio, next.quality === 'baja' ? 1 : next.quality === 'alta' ? 2 : 1.4)
    );
    this.environment.applySettings(next);
    this.sound.applySettings(next);
    this.hud.syncSettings(next);
  }

  private setScreen(next: 'menu' | 'playing' | 'paused' | 'map'): void {
    this.screen = next;
    this.sound.setScorePlaying(next === 'playing');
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
      const mapKey = this.keybinds.formatCode(this.keybinds.bindings.toggleMap);
      const boostKey = this.keybinds.formatCode(this.keybinds.bindings.sprintBoost);
      this.activities.showToast(startInFlight
        ? `[${boostKey}] Impulso · [${mapKey}] Atlas`
        : 'Mundo libre · Explora, combate o atiende alertas');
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

  public saveGame(): boolean {
    const { timeHours } = this.worldClock;
    const data: SaveDataV3 = {
      version: 3,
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

    const savedPos = new THREE.Vector3(data.position[0], data.position[1], data.position[2]);
    // Older saves may lie below a raised part of the shared terrain.
    const savedUp = getUpAt(savedPos);
    const floorRadius = PLANET_RADIUS + Math.max(SEA_LEVEL, getPlanetElevation(savedUp));
    if (savedPos.length() < floorRadius - 0.05) savedPos.copy(savedUp).multiplyScalar(floorRadius + 0.12);
    const savedFwd = new THREE.Vector3(data.heroForward[0], data.heroForward[1], data.heroForward[2]);
    this.player.spawnAt(savedPos, savedFwd, data.isFlying, false);
    this.preparePlayerRegion();

    this.activities.abandonActive(false);
    this.activities.completedIds = new Set(data.completedActivities);
    this.destructibles.applySavedState(data.brokenDestructibles, data.collapsedBuildings);
    this.worldLife.applySavedBroken(data.brokenNature??[]);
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
    this.worldLife.restore(this.player.position);
    this.destructibles.restoreZone(city.id);
    this.vehicles.restoreZone(city.id);
    this.enemies.clearCityOrAll(city.id);
    this.activities.showToast(`Zona restaurada limpiamente: ${city.name}`);
  }

  public restoreAllWorld(): void {
    if(this.player.heldItem)this.player.releaseHeldItem(false);
    this.activities.resetCompletedFlags();
    this.worldLife.restore();
    this.npcs.clearPhysics();
    this.destructibles.restoreAll();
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

  private buildHudSnapshot(): HudSnapshot {
    const dir = getUpAt(this.player.position);
    const { latDeg, lonDeg } = dirToLatLon(dir);
    const city = getNearestCityAtPos(this.player.position);
    const nearEnemy = this.player.lockedTarget ?? this.enemies.findNearestTarget(this.player.position, 90);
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
    const mapRangeM = this.player.isFlying ? THREE.MathUtils.clamp(170 + this.player.velocity.length()*1.5,170,420) : 125;
    const mapRoads: HudSnapshot['mapRoads'] = [];
    const mapBuildings: HudSnapshot['mapBuildings'] = [];
    const mapSurfaces: HudSnapshot['mapSurfaces'] = [];
    const project = (p: THREE.Vector3): [number,number] => {
      this._relVec.subVectors(p,pPos); return [this._relVec.dot(cRight),this._relVec.dot(cFwd)];
    };
    for (const node of this.vehicles.roadNodes.values()) {
      if (node.pos.distanceToSquared(pPos) > (mapRangeM+150)**2) continue;
      for (const nextId of node.nextIds) {
        if (nextId < node.id) continue;
        const next = this.vehicles.roadNodes.get(nextId);
        if (next) mapRoads.push([...project(node.pos),...project(next.pos)]);
      }
    }
    const corners = [[-1,-1],[1,-1],[1,1],[-1,1]];
    for (const col of this.collision.queryNear(pPos.x,pPos.y,pPos.z,mapRangeM)) {
      if (col.tag !== 'building' && col.tag !== 'wall' && !(col.tag === 'road' && col.surface === 'asphalt')) continue;
      if (col.id.includes('_shell_') && !col.id.includes('_roof_')) continue;
      // Ground projection, so high roofs do not disappear at street level.
      if (col.worldCenter.distanceTo(pPos) > mapRangeM + col.boundRadius) continue;
      (col.tag === 'road' ? mapSurfaces : mapBuildings).push(corners.map(([x,z]) => {
        const point = new THREE.Vector3(x<0?col.minX:col.maxX,0,z<0?col.minZ:col.maxZ).applyQuaternion(col.quat).add(col.origin);
        return project(point);
      }));
    }
    const north = new THREE.Vector3(0,1,0).addScaledVector(this.player.heroUp,-this.player.heroUp.y).normalize();
    const target = this.player.lockedTarget;
    let lockedTargetScreen: HudSnapshot['lockedTargetScreen'] = null;
    if (target) {
      const v = target.position.clone().addScaledVector(target.up,target.kind === 'robot_heavy'?1.5:0.5).project(this.camera);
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
      currentCityName: this.worldLife.sites.find(s=>s.pos.distanceToSquared(this.player.position)<85*85)?.name??city.name,
      worldClockText: this.worldClock.formatClock(this.player.position),
      dayPhaseLabel: this.worldClock.getDayPhaseLabel(this.player.position),
      latDeg,
      lonDeg,
      inTestArena: city.id === 'zona_pruebas',
      motionState: this.player.motionState,
      isFlying: this.player.isFlying,
      flightModeLabel: this.player.getFlightModeLabel(),
      isAiming: this.player.isAiming,
      isShielding: this.player.isShielding,
      isInCombat: this.player.isInCombat,
      speedLevel: this.player.speedLevel,
      speedDisplayMps: this.player.getDisplaySpeedMps(),
      speedActualMps: this.player.velocity.length(),
      altitudeM: this.player.getAltitudeAboveGround(),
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
      laserActive: this.player.laserActive,
      laserOverheated: this.player.laserOverheated,
      mapRangeM,
      mapHeroAngle: Math.atan2(this.player.heroForward.dot(cRight),this.player.heroForward.dot(cFwd)),
      mapNorthAngle: Math.atan2(north.dot(cRight),north.dot(cFwd)),
      mapRoads,
      mapBuildings,
      mapSurfaces,
      mapObjective: wpWorld ? {dx:project(wpWorld)[0],dz:project(wpWorld)[1],distance:wpWorld.distanceTo(pPos)} : null,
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

    // 1. Predictive spherical streaming before player sweeps
    this.regions.updateStreaming(this.player.position, this.player.velocity);

    this.worldLife.update(fixedDt,this.player.position,this.player.velocity);
    this.worldRefs.workshopYard.update(this.player.position);

    // 2. Player locomotion, grab/throw, flight, collisions
    this.player.stepFixed(fixedDt, this.settings, gp);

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

    this.sound.updateAmbience(
      fixedDt,
      this.elapsed,
      this.player.velocity.length(),
      this.player.getAltitudeAboveGround(),
      getCoastalFactorAtPos(this.player.position),
      this.player.isBraking,
      this.player.isFlying,
      this.player.isBoosting
    );

    this.vfx.update(fixedDt);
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
    }

    // Follow the interpolated camera after it has been placed for this render.
    const visualDt = this.screen === 'playing' ? renderDt : renderDt * 0.2;
    this.cloudDensity = this.environment.update(
      visualDt, this.elapsed, this.player.position, this.camera.position, this.worldClock,
    );
    this.streetLighting.update(this.environment.sunDir);

    this.hudThrottle += renderDt;
    if (this.hudThrottle >= 0.04) {
      this.hudThrottle = 0;
      this.hud.update(this.buildHudSnapshot(), this.elapsed);
    }

    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame(this.frame);
  };

  private exposeQaHooks(): void {
    (window as unknown as Record<string, unknown>).__IMPACT_DEMO__ = {
      getStreetLightingForQa: () => this.streetLighting.getState(),
      getShellPanelForQa: (id: string) => this.destructibles.getShellPanelForQa(id),
      getScoreState: () => this.sound.getScoreState(),
      getState: () => {
        const dir = getUpAt(this.player.position);
        const { latDeg, lonDeg } = dirToLatLon(dir);
        return {
          screen: this.screen,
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
      launchAtBuildingForQa: ({ speed = 95, angleRad = 0, standOffM = 18, sectionId }: {
        speed?: number; angleRad?: number; standOffM?: number; sectionId?: string;
      } = {}) => {
        const section = sectionId
          ? this.destructibles.items.get(sectionId)
          : Array.from(this.destructibles.items.values()).find(item =>
            item.regionId === 'central' && item.id.includes('_shell_') && item.id.includes('front_1_1') && !item.broken,
          );
        if (!section || section.broken || section.kind !== 'wall_module') return null;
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
      getTacticalMap: () => { const s=this.buildHudSnapshot();return {roads:s.mapRoads.length,buildings:s.mapBuildings.length,range:s.mapRangeM,angle:s.mapHeroAngle}; },
      getLightingForQa: () => this.environment.getLightingSnapshot(),
      getForestViewForQa: (id?: string) => this.worldLife.getForestView(id),
      getTerrainElevationForQa: (lat: number, lon: number) => getPlanetElevation(latLonToDir(lat, lon)),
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
      getHeldPhysicsForQa: () => {const item=this.player.heldItem;return item&&item.kind!=='caught_bolt'?{id:item.ref.id,kind:item.kind,pos:item.ref.position.toArray(),hp:'hp' in item.ref?item.ref.hp:null}:null;},
      setHeldHpForQa: (hp:number) => {const item=this.player.heldItem;if(item&&(item.kind==='prop'||item.kind==='vehicle'))item.ref.hp=hp;},
      interceptShieldForQa: (damage:number) => this.player.handleShieldIntercept(this.player.position,damage),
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

new ImpactBeyondSandbox();

