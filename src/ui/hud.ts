import * as THREE from 'three';
import {
  CityId,
  GameSettings,
  HeroId,
  HeroMotionState,
  HudSnapshot,
  MapMarker,
  QualityPreset,
  RegionId,
} from '../types';
import { GAMEPLAY_CONFIG } from '../config/gameplayConfig';
import { KEYBIND_LABELS, KeybindAction, KeybindManager } from '../config/keybinds';
import { CITIES, PLANET_RADIUS, PLANET_REGIONS, dirToLatLon, getPlanetElevation, getRegionDef, latLonToDir, placeOnSphere } from '../world/planet';
import { getCityDistrict } from '../world/cityDistricts';
import type { WorldSite } from '../world/worldLife';
import type { UrbanExpansionReport } from '../world/urbanExpansion';
import type { ColossusKind } from '../gameplay/colossus';
import { CITY_MAP_TYPES, drawFullWorldMap, drawMinimap, mapCanvasClickToLatLon } from './mapOverlay';
import { renderOpeningMenu } from './openingMenu';

export interface UiActions {
  onPlay: () => void;
  onStartInFlight: () => void;
  onVisitRidge: () => void;
  onExplore: (route: 'interiores' | 'inmersion' | 'bosque' | 'ascenso') => void;
  onEnterTestArena: () => void;
  onVisitNaturalEvent: (kind: 'volcan' | 'meteorito') => void;
  onVisitBakery: () => void;
  onEnterColossus: (kind: ColossusKind, city?: CityId) => void;
  onVisitCutTower: () => void;
  onVisitWorkshop: (area: 'yard' | 'district') => void;
  onResume: () => void;
  onSelectHero: (id: HeroId) => void;
  onSaveGame: () => boolean;
  onLoadGame: () => void;
  onRestoreZone: () => void;
  onRestoreWorld: () => void;
  onOpenMap: () => void;
  onCloseMap: () => void;
  onTravelToCity: (id: RegionId) => void;
  onTravelToLandmark: (id: string) => void;
  onSetCustomMarker: (marker: MapMarker | null) => void;
  onStartActivityFromMap: (id: string) => void;
  onAbandonActivity: () => void;
  onReturnToMenu: () => void;
  onSettingsChange: (next: GameSettings) => void;
}

type MenuSubView = 'main' | 'character' | 'controls' | 'options';
type AtlasColossus = {kind: ColossusKind; city: CityId; variant?: {name: string}};

const STATE_LABELS: Record<HeroMotionState, string> = {
  reposo: 'Reposo',
  caminar: 'Caminando',
  correr: 'Corriendo',
  sprint: 'Sprint',
  salto: 'Salto',
  supersalto_carga: 'Cargando supersalto',
  caida: 'Caída',
  natacion: 'Natación',
  despegue: 'Despegue',
  vuelo_estacionario: 'Vuelo estacionario',
  vuelo_desplazamiento: 'Vuelo activo',
  frenado: 'Frenado aéreo',
  aterrizaje_normal: 'Aterrizaje',
  aterrizaje_impacto: 'Impacto aéreo',
  transporte: 'Transporte',
  escudo: 'Escudo físico',
  golpe_ligero: 'Golpe rápido',
  golpe_cargado: 'Golpe cargado',
  esquiva: 'Esquiva',
  embestida: 'Embestida',
};

export class GameUI {
  private readonly root: HTMLElement;
  private readonly fxCanvas: HTMLCanvasElement;
  private readonly fxCtx: CanvasRenderingContext2D;
  private readonly actions: UiActions;
  private readonly keybinds: KeybindManager;
  private settings: GameSettings;
  private subView: MenuSubView = 'main';
  private lastScreen: HudSnapshot['screen'] | null = null;
  private lastHeroId: HeroId = 'H01';
  private listeningAction: KeybindAction | null = null;
  private lastMinimapTime = -1;

  private hudWrap!: HTMLDivElement;
  private minimapCanvas!: HTMLCanvasElement;
  private elCityName!: HTMLElement;
  private elTrustPill!: HTMLElement;
  private elObjBox!: HTMLElement;
  private elObjKicker!: HTMLElement;
  private elObjTitle!: HTMLElement;
  private elObjDesc!: HTMLElement;
  private elObjHint!: HTMLElement;
  private elArenaStrip!: HTMLElement;
  private elFps!: HTMLElement;
  private elClockPill!: HTMLElement;
  private elInputMode!: HTMLElement;
  private elMapCaption!: HTMLElement;
  private elTopControlsHint!: HTMLElement;
  private elDiagPanel!: HTMLElement;
  private elCombatBar!: HTMLElement;
  private elEnemyName!: HTMLElement;
  private elEnemyDist!: HTMLElement;
  private elEnemyFill!: HTMLElement;
  private elAimReticle!: HTMLElement;
  private elState!: HTMLElement;
  private elHeroBadge!: HTMLElement;
  private elHeroHpFill!: HTMLElement;
  private elHeroHpValue!: HTMLElement;
  private elTeleNumbers!: HTMLElement;
  private elSpeedVal!: HTMLElement;
  private elAltVal!: HTMLElement;
  private elAltLabel!: HTMLElement;
  private elSpeedBarsWrap!: HTMLElement;
  private elSpeedBars: HTMLElement[] = [];
  private elSpeedCaption!: HTMLElement;
  private elSpeedNominal!: HTMLElement;
  private elCatchChip!: HTMLElement;
  private elGrabChip!: HTMLElement;
  private elHoldingChip!: HTMLElement;
  private elChargeBox!: HTMLElement;
  private elChargeTitle!: HTMLElement;
  private elChargePct!: HTMLElement;
  private elChargeFill!: HTMLElement;
  private elWaypoint!: HTMLElement;
  private elWaypointDiamond!: HTMLElement;
  private elWaypointTag!: HTMLElement;
  private elToast!: HTMLElement;

  private modalHost: HTMLDivElement;
  private fullMapCanvas: HTMLCanvasElement | null = null;
  private readonly cityLandmarks = new Map<RegionId, { name: string; point: THREE.Vector3 }>();

  constructor(
    root: HTMLElement,
    fxCanvas: HTMLCanvasElement,
    settings: GameSettings,
    keybinds: KeybindManager,
    actions: UiActions,
    private readonly freeRoam = false,
    private readonly landmarks: readonly WorldSite[] = [],
    neighborhoods: readonly UrbanExpansionReport[] = [],
    private readonly encounters: readonly AtlasColossus[] = [],
  ) {
    for (const area of neighborhoods) {
      const landmark = area.buildings.find(building => building.name);
      if (landmark?.name) {
        this.cityLandmarks.set(area.regionId, { name: landmark.name, point: new THREE.Vector3(...landmark.roof.position) });
      }
    }
    this.root = root;
    this.fxCanvas = fxCanvas;
    this.fxCtx = fxCanvas.getContext('2d')!;
    this.settings = { ...settings };
    this.keybinds = keybinds;
    this.actions = actions;
    this.root.classList.toggle('free-roam', freeRoam);

    this.buildHudDom();
    this.modalHost = document.createElement('div');
    this.root.appendChild(this.modalHost);
    this.resizeFx();
    window.addEventListener('resize', () => this.resizeFx());

    // Keybind capture listener while rebinding inside Controls subview
    window.addEventListener('keydown', (e) => {
      if (!this.listeningAction) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.code !== 'Escape') {
        this.keybinds.setBinding(this.listeningAction, e.code);
      }
      this.listeningAction = null;
      this.renderModal(this.lastSnapCache!);
    }, true);
  }

  private lastSnapCache: HudSnapshot | null = null;

  private resizeFx(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.fxCanvas.width = Math.floor(window.innerWidth * dpr);
    this.fxCanvas.height = Math.floor(window.innerHeight * dpr);
    this.fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private buildHudDom(): void {
    const wrap = document.createElement('div');
    wrap.className = 'game-hud';
    wrap.style.display = 'none';
    wrap.innerHTML = `
      <div class="hud-upper">
        <div class="hud-top-left">
          <div class="hud-city-bar">
            <span class="hud-city-name" id="hud-city-name">Central</span>
            <span class="hud-trust-pill" id="hud-trust-pill">Confianza: 70%</span>
          </div>
          <div class="hud-objective" id="hud-obj-box" style="display:none">
            <div class="hud-obj-kicker" id="hud-obj-kicker"></div>
            <div class="hud-obj-title" id="hud-obj-title"></div>
            <div class="hud-obj-desc" id="hud-obj-desc"></div>
            <div class="hud-obj-hint" id="hud-obj-hint"></div>
          </div>
          <div class="hud-pill" id="hud-arena-strip" style="display:none;color:#d8b4fe;border-color:rgba(167,139,250,0.45)">
            Zona de Pruebas: [1] Carro · [2] Bloque · [3] R. Pesado · [4] Volador · [5] Apoyo · [F5] Reiniciar
          </div>
        </div>

        <div class="hud-top-right">
          <div class="hud-pill" id="hud-clock">09:15 · Mañana</div>
          <div class="hud-pill" id="hud-fps">60 FPS</div>
          <div class="hud-pill" id="hud-input-mode">Teclado/Ratón</div>
          <div class="hud-pill" id="hud-top-controls">[M] Mapa · [F3] Diag · [F5] Restaurar · [Esc] Pausa</div>
        </div>

        <div class="hud-notices">
          <div class="hud-combat-bar" id="hud-combat-bar" style="display:none">
            <div class="enemy-bar-top">
              <span id="hud-enemy-name">Enemigo</span>
              <span id="hud-enemy-dist">15 m</span>
            </div>
            <div class="enemy-hp-track"><div class="enemy-hp-fill" id="hud-enemy-fill" style="width:100%"></div></div>
            <div class="colossus-arms"></div>
          </div>
          <div class="hud-toast" id="hud-toast" style="display:none"></div>
        </div>
      </div>

      <div class="diag-panel" id="hud-diag-panel" style="display:none"></div>

      <div class="aim-reticle" id="hud-aim-reticle" style="display:none"></div>

      <div class="waypoint-marker" id="hud-waypoint" style="display:none">
        <div class="waypoint-diamond" id="hud-waypoint-diamond"></div>
        <div class="waypoint-tag" id="hud-waypoint-tag"></div>
      </div>

      <div id="hud-target-lock" class="target-lock" style="display:none"><span>OBJETIVO FIJADO</span></div>
      <div class="hud-lower">
        <div class="hud-minimap-wrap">
          <canvas id="minimap-canvas" width="230" height="230" role="img" aria-label="Minimapa de navegación"></canvas>
          <div class="minimap-caption"></div>
        </div>

        <div class="hud-context-area">
          <div class="charge-box" id="hud-charge-box" style="display:none">
            <div class="charge-label"><span id="hud-charge-title">Carga</span><span id="hud-charge-pct">0%</span></div>
            <div class="charge-track"><div class="charge-fill" id="hud-charge-fill" style="width:0%"></div></div>
          </div>
          <div class="context-chip" id="hud-catch-chip" style="display:none;border-color:#38bdf8;color:#e0f2fe"></div>
          <div class="context-chip" id="hud-holding-chip" style="display:none"></div>
          <div class="context-chip" id="hud-grab-chip" style="display:none"></div>
          <div id="hud-laser" class="laser-status" style="display:none"></div>
        </div>

        <div class="hud-telemetry">
          <div class="tele-header">
            <span class="tele-state" id="hud-state">Reposo</span>
            <span class="tele-hero" id="hud-hero-badge">H01</span>
          </div>
          <div class="hero-health">
            <span>Salud</span>
            <div class="hero-hp-track"><div class="hero-hp-fill" id="hud-hero-hp" style="width:100%"></div></div>
            <span id="hud-hero-hp-value">100%</span>
          </div>
          <div class="tele-numbers" id="hud-tele-numbers">
            <div class="tele-metric">
              <span class="tele-label">Velocidad</span>
              <span class="tele-reading"><b id="hud-speed">0</b><small>m/s</small></span>
            </div>
            <div class="tele-metric" style="text-align:right">
              <span class="tele-label" id="hud-alt-label">Altura</span>
              <span class="tele-reading"><b id="hud-alt">0</b><small>m</small></span>
            </div>
          </div>
          <div id="hud-speed-bars-wrap">
            <div class="speed-bars" id="hud-speed-bars">
              ${GAMEPLAY_CONFIG.flight.levels.map(() => '<div class="speed-bar"></div>').join('')}
            </div>
            <div class="speed-level-caption">
              <span id="hud-speed-caption">Nivel 1 · Combate</span>
              <span id="hud-speed-nominal">12 m/s</span>
            </div>
          </div>
        </div>
      </div>
    `;
    this.root.appendChild(wrap);
    this.hudWrap = wrap;

    this.minimapCanvas = wrap.querySelector('#minimap-canvas')!;
    this.elCityName = wrap.querySelector('#hud-city-name')!;
    this.elTrustPill = wrap.querySelector('#hud-trust-pill')!;
    this.elObjBox = wrap.querySelector('#hud-obj-box')!;
    this.elObjKicker = wrap.querySelector('#hud-obj-kicker')!;
    this.elObjTitle = wrap.querySelector('#hud-obj-title')!;
    this.elObjDesc = wrap.querySelector('#hud-obj-desc')!;
    this.elObjHint = wrap.querySelector('#hud-obj-hint')!;
    this.elArenaStrip = wrap.querySelector('#hud-arena-strip')!;
    this.elFps = wrap.querySelector('#hud-fps')!;
    this.elClockPill = wrap.querySelector('#hud-clock')!;
    this.elMapCaption = wrap.querySelector('.minimap-caption')!;
    this.elInputMode = wrap.querySelector('#hud-input-mode')!;
    this.elTopControlsHint = wrap.querySelector('#hud-top-controls')!;
    this.elDiagPanel = wrap.querySelector('#hud-diag-panel')!;
    this.elCombatBar = wrap.querySelector('#hud-combat-bar')!;
    this.elEnemyName = wrap.querySelector('#hud-enemy-name')!;
    this.elEnemyDist = wrap.querySelector('#hud-enemy-dist')!;
    this.elEnemyFill = wrap.querySelector('#hud-enemy-fill')!;
    this.elAimReticle = wrap.querySelector('#hud-aim-reticle')!;
    this.elState = wrap.querySelector('#hud-state')!;
    this.elHeroBadge = wrap.querySelector('#hud-hero-badge')!;
    this.elHeroHpFill = wrap.querySelector('#hud-hero-hp')!;
    this.elHeroHpValue = wrap.querySelector('#hud-hero-hp-value')!;
    this.elTeleNumbers = wrap.querySelector('#hud-tele-numbers')!;
    this.elSpeedVal = wrap.querySelector('#hud-speed')!;
    this.elAltVal = wrap.querySelector('#hud-alt')!;
    this.elAltLabel = wrap.querySelector('#hud-alt-label')!;
    this.elSpeedBarsWrap = wrap.querySelector('#hud-speed-bars-wrap')!;
    this.elSpeedBars = Array.from(wrap.querySelectorAll('#hud-speed-bars .speed-bar'));
    this.elSpeedCaption = wrap.querySelector('#hud-speed-caption')!;
    this.elSpeedNominal = wrap.querySelector('#hud-speed-nominal')!;
    this.elCatchChip = wrap.querySelector('#hud-catch-chip')!;
    this.elGrabChip = wrap.querySelector('#hud-grab-chip')!;
    this.elHoldingChip = wrap.querySelector('#hud-holding-chip')!;
    this.elChargeBox = wrap.querySelector('#hud-charge-box')!;
    this.elChargeTitle = wrap.querySelector('#hud-charge-title')!;
    this.elChargePct = wrap.querySelector('#hud-charge-pct')!;
    this.elChargeFill = wrap.querySelector('#hud-charge-fill')!;
    this.elWaypoint = wrap.querySelector('#hud-waypoint')!;
    this.elWaypointDiamond = wrap.querySelector('#hud-waypoint-diamond')!;
    this.elWaypointTag = wrap.querySelector('#hud-waypoint-tag')!;
    this.elToast = wrap.querySelector('#hud-toast')!;
  }

  public syncSettings(settings: GameSettings): void {
    this.settings = { ...settings };
  }

  public refreshModal(snap: HudSnapshot): void {
    this.lastSnapCache = snap;
    this.renderModal(snap);
  }

  public update(snap: HudSnapshot, elapsed: number): void {
    this.lastSnapCache = snap;
    this.lastHeroId = snap.heroId;
    this.hudWrap.style.display = snap.screen === 'playing' ? 'block' : 'none';

    if (snap.screen !== this.lastScreen) {
      this.lastScreen = snap.screen;
      this.subView = 'main';
      this.listeningAction = null;
      this.renderModal(snap);
    }

    if (snap.screen === 'map' && this.fullMapCanvas) {
      drawFullWorldMap(this.fullMapCanvas, snap, this.landmarks);
    }

    this.drawScreenFx(snap, elapsed);
    if (snap.screen !== 'playing') return;

    this.elCityName.textContent = snap.currentCityName;
    this.elTrustPill.textContent = snap.creativeMode
      ? 'Modo Creativo'
      : `Confianza: ${Math.round(snap.trust.score)}%`;

    this.elArenaStrip.style.display = snap.inTestArena ? 'block' : 'none';
    this.hudWrap.classList.toggle('diagnostics-open', Boolean(snap.diagnostics));
    this.elClockPill.textContent = snap.worldClockText;
    this.elFps.textContent = `${Math.round(snap.fps)} FPS`;
    this.elInputMode.textContent = snap.gamepadConnected ? 'Mando activo' : 'Teclado/Ratón';
    const mapKey = this.keybinds.formatCode(this.keybinds.bindings.toggleMap);
    const objective=snap.mapObjective;
    const atlasHint=snap.gamepadConnected ? 'Atlas' : `[${mapKey}] Atlas`;
    if (objective) {
      const distance = objective.distance >= 1000
        ? (objective.distance / 1000).toFixed(1) + '\u00a0km'
        : Math.round(objective.distance) + '\u00a0m';
      const vertical=Math.abs(objective.vertical)>12 && objective.distance<650
        ? ' · '+(objective.vertical>0?'↑ ':'↓ ')+Math.round(Math.abs(objective.vertical))+' m' : '';
      this.elMapCaption.textContent=objective.label+' · '+distance+vertical;
      this.elMapCaption.style.borderColor=objective.color;
    } else {
      this.elMapCaption.textContent=atlasHint;
      this.elMapCaption.style.borderColor='';
    }
    this.elTopControlsHint.textContent = this.freeRoam
      ? `[${mapKey}] Atlas · [Esc] Pausa`
      : `[${mapKey}] Mapa · [F3] Diag · [${this.keybinds.formatCode(this.keybinds.bindings.restoreZone)}] Restaurar · [Esc] Pausa`;

    if (snap.diagnostics) {
      const d = snap.diagnostics;
      this.elDiagPanel.style.display = 'block';
      const npcLine = d.nearestNpc
        ? `${d.nearestNpc.name} (${d.nearestNpc.role}) · ${d.nearestNpc.state} → ${d.nearestNpc.targetNodeId || '-'} · recalc:${d.nearestNpc.reroutes}${d.nearestNpc.lastReason ? ` (${d.nearestNpc.lastReason})` : ''}`
        : 'Sin habitante cercano';
      this.elDiagPanel.innerHTML = `
        <h4>Diagnóstico Planetario [F3]</h4>
        <div>Coord: ${d.latDeg.toFixed(1)}°, ${d.lonDeg.toFixed(1)}° · Alt: ${d.altitudeM.toFixed(1)} m</div>
        <div>Hora: ${d.worldClockText} (${d.dayPhaseLabel})</div>
        <div>Regiones activas (${d.loadedRegions.length}): ${d.loadedRegions.join(', ') || '-'}</div>
        <div>Predecidas (${d.predictedRegions.length}): ${d.predictedRegions.join(', ') || '-'}</div>
        <div>NPCs: ${d.detailedNpcs} det / ${d.simplifiedNpcs} simpl (tot ${d.totalNpcs}) · Bloq: ${d.blockedNavEdges}</div>
        <div>Vehículos: ${d.activeVehicles} activos (${d.npcDrivenVehicles} c/conductor) · Cols: ${d.colliderCount}</div>
        <div style="margin-top:4px;color:#93c5fd">NPC cercano: ${npcLine}</div>
      `;
    } else {
      this.elDiagPanel.style.display = 'none';
    }

    const acceptKey = this.keybinds.formatCode(this.keybinds.bindings.acceptActivity);
    const abandonKey = this.keybinds.formatCode(this.keybinds.bindings.abandonActivity);

    this.elObjBox.classList.toggle('nearby', Boolean(snap.nearbyActivity && !snap.activeActivity));
    if (snap.activeActivity) {
      this.elObjBox.style.display = 'block';
      const prog = snap.activeActivity.progressText ? ` · ${snap.activeActivity.progressText}` : '';
      this.elObjKicker.textContent = `Actividad en curso${prog}`;
      this.elObjTitle.textContent = snap.activeActivity.title;
      this.elObjDesc.textContent = snap.activeActivity.description;
      this.elObjHint.textContent = `${snap.activeActivity.hint} · [${abandonKey}] Abandonar`;
    } else if (snap.nearbyActivity) {
      this.elObjBox.style.display = 'block';
      this.elObjKicker.textContent = 'Actividad cercana';
      this.elObjTitle.textContent = snap.nearbyActivity.title;
      this.elObjDesc.textContent = snap.nearbyActivity.description;
      this.elObjHint.textContent = snap.gamepadConnected
        ? 'L2 + Triángulo · Aceptar'
        : `[${acceptKey}] Aceptar`;
    } else {
      this.elObjBox.style.display = 'none';
    }

    const giant = snap.colossusHud;
    this.elCombatBar.classList.toggle('has-colossus', !!giant);
    if (giant) {
      this.elCombatBar.style.display = 'block';
      const pct = Math.round(giant.health * 100);
      this.elEnemyName.textContent = giant.name;
      this.elEnemyDist.textContent = pct + '%';
      this.elEnemyFill.style.width = pct + '%';
      const arms = this.elCombatBar.querySelector('.colossus-arms')!;
      arms.textContent = ['Izq. ' + (giant.left ? 'intacto' : 'cortado'),
        'Der. ' + (giant.right ? 'intacto' : 'cortado'), giant.cue].filter(Boolean).join(' · ');
    } else if (snap.nearestEnemyHud) {
      this.elCombatBar.style.display = 'block';
      const comboSuffix = snap.comboCount > 1 ? ` · Combo x${snap.comboCount}` : '';
      this.elEnemyName.textContent = `${snap.nearestEnemyHud.name} (${snap.nearestEnemyHud.stateLabel})${comboSuffix}`;
      this.elEnemyDist.textContent = `${Math.round(snap.nearestEnemyHud.distanceM)} m`;
      const pct = Math.max(0, Math.min(100, (snap.nearestEnemyHud.hp / snap.nearestEnemyHud.maxHp) * 100));
      this.elEnemyFill.style.width = `${pct}%`;
    } else {
      this.elCombatBar.style.display = 'none';
    }

    this.elAimReticle.classList.toggle('tracking', snap.trackingAim);
    this.elAimReticle.style.display = snap.isAiming || snap.laserActive || giant ? 'block' : 'none';

    const submerged = snap.waterDepthM > .5;
    const showSpeedTelemetry = submerged || snap.isFlying || snap.altitudeM > 1.5 || snap.speedActualMps > 9.5;
    this.elState.textContent = snap.isShielding
      ? 'Escudo físico'
      : snap.isBoosting && snap.isFlying
        ? `Impulso (${snap.flightModeLabel})`
        : STATE_LABELS[snap.motionState];
    this.elHeroBadge.textContent = snap.heroId;
    this.elHeroBadge.style.borderLeft = snap.heroId === 'H02' ? '3px solid #1cd68d' : '3px solid #b53a3e';
    const health = Math.round((snap.heroHp / snap.heroMaxHp) * 100);
    this.elHeroHpFill.style.width = `${health}%`;
    this.elHeroHpFill.classList.toggle('low-health', health <= 30);
    this.elHeroHpValue.textContent = `${health}%`;

    this.elTeleNumbers.hidden = !showSpeedTelemetry;
    this.elSpeedBarsWrap.hidden = !snap.isFlying;

    if (showSpeedTelemetry) {
      this.elSpeedVal.textContent = `${Math.round(snap.speedDisplayMps)}`;
      this.elAltVal.textContent = `${Math.round(submerged ? snap.waterDepthM : snap.altitudeM)}`;
      this.elAltLabel.textContent = submerged ? 'Profundidad' : 'Altura';
    }

    if (snap.isFlying) {
      const lvlCfg = GAMEPLAY_CONFIG.flight.levels[snap.speedLevel - 1];
      this.elSpeedBars.forEach((bar, idx) => bar.classList.toggle('active', idx < snap.speedLevel));
      this.elSpeedCaption.textContent = `Niv. ${snap.speedLevel} · ${lvlCfg.label}`;
      this.elSpeedNominal.textContent = `${lvlCfg.nominalMps} m/s`;
    }

    // Catch window prompt has top priority
    if (snap.catchPrompt) {
      this.elCatchChip.style.display = 'block';
      this.elCatchChip.textContent = snap.catchPrompt;
    } else {
      this.elCatchChip.style.display = 'none';
    }

    const throwKey = this.keybinds.formatCode(this.keybinds.bindings.throwCharge);
    const grabKey = this.keybinds.formatCode(this.keybinds.bindings.grabCatch);
    const shieldKey = this.keybinds.formatCode(this.keybinds.bindings.shieldHold);

    if (snap.holdingPropName) {
      this.elHoldingChip.style.display = 'block';
      const massTxt = snap.holdingPropMass !== null ? ` (${snap.holdingPropMass.toFixed(1)}t)` : '';
      const fragTxt = snap.holdingFragilePct !== null ? ` · Integridad ${snap.holdingFragilePct}%` : '';
      this.elHoldingChip.textContent =
        snap.holdingPropName.includes('Civil')
          ? `Rescatando: ${snap.holdingPropName} · Llévalo a zona segura y pulsa [${grabKey}]`
          : `Sujetando: ${snap.holdingPropName}${massTxt}${fragTxt} · [${throwKey}] Lanzar · [${shieldKey}] Escudo · [${grabKey}] Soltar`;
      this.elGrabChip.style.display = 'none';
    } else {
      this.elHoldingChip.style.display = 'none';
      if (snap.grabPrompt) {
        this.elGrabChip.style.display = 'block';
        this.elGrabChip.textContent = snap.pushPrompt ? `${snap.grabPrompt} · ${snap.pushPrompt}` : snap.grabPrompt;
      } else {
        this.elGrabChip.style.display = 'none';
      }
    }

    const lock = this.root.querySelector('#hud-target-lock') as HTMLElement;
    if (lock && snap.lockedTargetScreen?.visible) {
      lock.style.display='block'; lock.style.left=`${snap.lockedTargetScreen.x}px`; lock.style.top=`${snap.lockedTargetScreen.y}px`;
    } else if (lock) lock.style.display='none';
    const laser = this.root.querySelector('#hud-laser') as HTMLElement;
    if (laser) {
      const showCombat = giant || snap.cuttingProgress !== null || snap.laserActive || snap.laserHeat > .02 || snap.isAiming || snap.lockedTargetId || snap.nearestEnemyHud;
      laser.style.display = showCombat ? 'block' : 'none';
      const laserKey = this.keybinds.formatCode(this.keybinds.bindings.laser);
      const lockKey = this.keybinds.formatCode(this.keybinds.bindings.lockTarget);
      const cycleKey = this.keybinds.formatCode(this.keybinds.bindings.cycleTarget);
      laser.textContent = snap.cuttingProgress !== null ? 'Corte ' + Math.round(snap.cuttingProgress * 100) + '% · Barre la fachada'
        : snap.laserOverheated ? 'Rayo en recuperación' : snap.laserHeat > .02
        ? `Rayo · ${Math.round(snap.laserHeat * 100)}% de saturación`
        : snap.gamepadConnected ? 'Objetivo en alcance' : giant ? `[${lockKey}] Fijar · [${cycleKey}] Elegir brazo · [${laserKey}] Láser`
        : `[${lockKey}] Fijar · [${laserKey}] Rayo óptico`;
      laser.style.color = snap.laserOverheated ? '#fb7185' : snap.laserActive ? '#fda4af' : '#d5e5ee';
    }
    if (snap.chargeKind) {
      this.elChargeBox.style.display = 'block';
      this.elChargeTitle.textContent =
        snap.chargeKind === 'throw'
          ? 'Carga de lanzamiento (Clic Der. cancela)'
          : 'Carga de supersalto (Clic Der. / X cancela)';
      const pct = Math.round(snap.chargeRatio * 100);
      this.elChargePct.textContent = `${pct}%`;
      this.elChargeFill.style.width = `${pct}%`;
    } else {
      this.elChargeBox.style.display = 'none';
    }

    if (snap.waypointScreen && snap.waypointScreen.visible) {
      this.elWaypoint.style.display = 'flex';
      this.elWaypoint.style.left = `${snap.waypointScreen.x}px`;
      this.elWaypoint.style.top = `${snap.waypointScreen.y}px`;
      const col = snap.waypointScreen.color || '#34d6b5';
      this.elWaypointDiamond.style.borderColor = col;
      this.elWaypointTag.textContent = `${snap.waypointScreen.label} · ${Math.round(snap.waypointScreen.distanceM)} m`;
    } else {
      this.elWaypoint.style.display = 'none';
    }

    if (snap.toastText) {
      this.elToast.style.display = 'block';
      this.elToast.textContent = snap.toastText;
    } else {
      this.elToast.style.display = 'none';
    }

    if (elapsed - this.lastMinimapTime >= 0.032) {
      this.lastMinimapTime = elapsed;
      drawMinimap(this.minimapCanvas, snap, this.cityLandmarks.get(snap.currentCity)?.point);
    }
  }

  private drawScreenFx(snap: HudSnapshot, elapsed: number): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const ctx = this.fxCtx;
    ctx.clearRect(0, 0, w, h);
    if (snap.screen !== 'playing') return;

    if (snap.cloudDensity > 0.04) {
      const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.12, w * 0.5, h * 0.5, w * 0.68);
      grad.addColorStop(0, `rgba(242, 247, 252, ${snap.cloudDensity * 0.24})`);
      grad.addColorStop(1, `rgba(235, 243, 250, ${snap.cloudDensity * 0.58})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }

    const speedFactor = snap.isFlying && this.settings.speedEffects ? Math.max(0, Math.min(1, (snap.speedActualMps - 58) / 145)) : 0;
    if (speedFactor > 0.04) {
      const cx = w * 0.5;
      const cy = h * 0.5;
      const outerR = Math.hypot(cx, cy);
      const innerR = Math.min(w, h) * 0.36;
      const lineCount = Math.floor(14 + speedFactor * 26);

      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 0; i < lineCount; i++) {
        const seed = i * 2.39996 + elapsed * 0.058;
        const angle = seed % (Math.PI * 2);
        const pulse = (elapsed * 6.5 + i * 0.37) % 1;
        const r0 = innerR + pulse * (outerR - innerR) * 0.55;
        const r1 = Math.min(outerR + 20, r0 + 38 + speedFactor * 115);
        const col = snap.heroId === 'H02' ? '110, 245, 195' : '232, 242, 252';
        ctx.strokeStyle = `rgba(${col}, ${(0.05 + speedFactor * 0.18) * Math.sin(pulse * Math.PI)})`;
        ctx.lineWidth = 1.1 + speedFactor * 1.4;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle) * r0, cy + Math.sin(angle) * r0);
        ctx.lineTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private addDestination(container: Element, options: {
    id: string; name: string; detail: string; color: string; point: THREE.Vector3;
    title?: string; markerLabel?: string; travel?: () => void; encounter?: AtlasColossus;
  }): void {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'map-destination';
    button.dataset.city = options.id;
    if (options.title) button.title = options.title;
    button.style.setProperty('--city-ink', options.color);
    const title = document.createElement('strong');
    title.textContent = options.name;
    const detail = document.createElement('small');
    detail.textContent = options.detail;
    button.append(title, detail);
    button.addEventListener('click', () => {
      const { x, y, z } = options.point;
      const { latDeg, lonDeg } = dirToLatLon(options.point.clone().normalize());
      this.actions.onSetCustomMarker({ x, y, z, latDeg, lonDeg, label: options.markerLabel ?? options.name });
    });
    if (!options.travel) {
      container.appendChild(button);
      return;
    }
    const row = document.createElement('div');
    row.className = 'map-destination-row';
    const travel = document.createElement('button');
    travel.type = 'button';
    travel.className = 'btn map-travel';
    travel.dataset.travel = options.id;
    travel.setAttribute('aria-label', `Viajar a ${options.name}`);
    travel.textContent = 'Viajar';
    travel.addEventListener('click', options.travel);
    row.append(button, travel);
    const encounter = options.encounter;
    if (encounter) {
      const fight = document.createElement('button');
      fight.type = 'button';
      fight.className = 'btn map-encounter';
      fight.dataset.encounterCity = encounter.city;
      fight.textContent = encounter.kind === 'kaiju' ? 'Combatir kaiju' : 'Combatir robot';
      if (encounter.variant) fight.textContent += ' · ' + encounter.variant.name;
      fight.setAttribute('aria-label', fight.textContent + ' en ' + options.name);
      fight.addEventListener('click', () => this.actions.onEnterColossus(encounter.kind, encounter.city));
      row.appendChild(fight);
    }
    container.appendChild(row);
  }

  private renderModal(snap: HudSnapshot): void {
    this.modalHost.innerHTML = '';
    this.fullMapCanvas = null;
    if (snap.screen === 'playing') return;

    const backdrop = document.createElement('div');
    backdrop.className = 'menu-backdrop interactive';
    if (snap.screen === 'menu' && this.subView === 'main') {
      backdrop.classList.add('opening-screen');
    } else if (snap.screen === 'menu') {
      backdrop.classList.add('illustrated-menu');
    }

    if (snap.screen === 'map') {
      const card = document.createElement('div');
      card.className = 'map-card';
      card.innerHTML = `
        <div class="map-header">
          <h2>Atlas del planeta</h2>
          <div class="map-controls">
            <button class="btn" id="btn-clear-marker">Quitar marcador</button>
            <button class="btn btn-primary" id="btn-close-map">Cerrar [M]</button>
          </div>
        </div>
        <div class="map-body">
          <div class="map-plot">
            <canvas id="world-map-canvas" width="960" height="560" aria-label="Atlas con relieve, carreteras y destinos"></canvas>
            <div class="map-legend" aria-label="Leyenda del mapa">
              <span><i class="map-key map-key-road"></i>Carretera</span>
              <span><i class="map-key map-key-bridge"></i>Puente</span>
              <span><i class="map-key map-key-landmark"></i>Lugar de interés</span>
              ${this.freeRoam ? '' : '<span><i class="map-key map-key-activity"></i>Actividad</span>'}
              <span><i aria-hidden="true" style="color:#ffc992">▲</i> Fenómeno natural</span>
              <span><i class="map-key map-key-player"></i>Tu posición</span>
              <span><i class="map-key map-key-marker"></i>Destino</span>
            </div>
          </div>
          <div class="map-sidebar">
            <div class="map-view-buttons" role="group" aria-label="Información del atlas">
              <button class="btn" id="btn-map-destinations" aria-controls="map-destinations" aria-pressed="true">Ciudades y regiones</button>
              <button class="btn" id="btn-map-landmarks" aria-controls="map-landmarks" aria-pressed="false">Lugares de interés</button>
              ${this.freeRoam ? '' : '<button class="btn" id="btn-map-activities" aria-controls="map-activities" aria-pressed="false">Actividades</button>'}
            </div>
            <div id="map-destinations" class="map-panel">
              <p class="map-help">Marca un destino para volar hasta él o usa Viajar.</p>
              <div id="map-destination-list"></div>
            </div>
            <div id="map-landmarks" class="map-panel" hidden>
              <p class="map-help">Marca un lugar en el atlas o viaja hasta él.</p>
              <div id="map-landmark-list"></div>
            </div>
            <div id="map-activities" class="map-panel" hidden>
              <p class="map-help">Selecciona una actividad para iniciarla.</p>
              <div id="map-act-list"></div>
            </div>
          </div>
        </div>
      `;
      this.fullMapCanvas = card.querySelector('#world-map-canvas')!;
      drawFullWorldMap(this.fullMapCanvas, snap, this.landmarks);

      this.fullMapCanvas.addEventListener('click', (e) => {
        if (!this.fullMapCanvas) return;
        const [latDeg, lonDeg] = mapCanvasClickToLatLon(this.fullMapCanvas, e.clientX, e.clientY);
        const dir = latLonToDir(latDeg, lonDeg, new THREE.Vector3());
        const r = PLANET_RADIUS + Math.max(0, getPlanetElevation(dir)) + 2.0;
        const wp = dir.multiplyScalar(r);
        this.actions.onSetCustomMarker({
          x: wp.x,
          y: wp.y,
          z: wp.z,
          latDeg,
          lonDeg,
          label: `Marcador (${latDeg.toFixed(0)}°, ${lonDeg.toFixed(0)}°)`,
        });
      });

      card.querySelector('#btn-clear-marker')!.addEventListener('click', () => this.actions.onSetCustomMarker(null));
      card.querySelector('#btn-close-map')!.addEventListener('click', () => this.actions.onCloseMap());

      const tabs = Array.from(card.querySelectorAll<HTMLButtonElement>('.map-view-buttons button'));
      const panels = tabs.map(tab => card.querySelector<HTMLElement>(`#${tab.getAttribute('aria-controls')}`)!);
      tabs.forEach((tab, selected) => {
        tab.addEventListener('click', () => {
          tabs.forEach((item, index) => {
            item.setAttribute('aria-pressed', String(index === selected));
            panels[index].hidden = index !== selected;
          });
        });
      });

      const destinationList = card.querySelector('#map-destination-list')!;
      for (const region of PLANET_REGIONS) {
        const city = CITIES.find(city => city.id === region.cityId)!;
        const district = getCityDistrict(region.id);
        const landmark = this.cityLandmarks.get(region.id);
        const placeName = landmark?.name ?? district?.name;
        const detail = region.isCity
          ? CITY_MAP_TYPES[city.id] + (placeName ? ' · ' + placeName : '')
          : region.id.startsWith('paso_polar') ? 'Región polar' : 'Paraje';
        const [x, z] = district?.focus ?? [0, 0];
        const point = new THREE.Vector3();
        if (landmark) point.copy(landmark.point);
        else placeOnSphere(region.frame, x, 2, z, point);
        this.addDestination(destinationList, {
          id: region.id,
          name: region.name,
          detail,
          color: city.color,
          point,
          markerLabel: placeName ? region.name + ' · ' + placeName : region.name,
          title: region.isCity ? city.subtitle : undefined,
          travel: () => this.actions.onTravelToCity(region.id),
          encounter: this.encounters.find(site => site.city === region.id),
        });
      }

      const landmarkList = card.querySelector('#map-landmark-list')!;
      for (const site of snap.mapPhenomena) {
        this.addDestination(landmarkList, {
          id: site.kind, name: site.label, detail: site.kind === 'volcano' ? 'Cráter volcánico' : 'Zona de impacto',
          color: '#f1a36c', point: new THREE.Vector3().fromArray(site.position),
          travel: site.kind === 'volcano' ? () => this.actions.onVisitNaturalEvent('volcan') : undefined,
        });
      }
      for (const landmark of this.landmarks) {
        this.addDestination(landmarkList, {
          id: landmark.id,
          name: landmark.name,
          detail: getRegionDef(landmark.regionId).name,
          color: '#edc687',
          point: landmark.pos.clone().addScaledVector(landmark.frame.up, 2),
          travel: () => this.actions.onTravelToLandmark(landmark.id),
        });
      }
      const listEl = card.querySelector('#map-act-list')!;
      for (const act of snap.activities) {
        const city = CITIES.find((c) => c.id === act.cityId)?.name ?? act.cityId;
        const item = document.createElement('div');
        item.className = `act-item ${act.status === 'active' ? 'active' : act.status === 'completed' ? 'completed' : ''}`;
        item.innerHTML = `
          <div style="font-weight:700">${act.title}</div>
          <div style="color:var(--text-dim);font-size:11px">${city} · ${
            act.status === 'active' ? 'En curso' : act.status === 'completed' ? 'Completada' : 'Disponible'
          }</div>
        `;
        item.addEventListener('click', () => {
          this.actions.onStartActivityFromMap(act.id);
          this.actions.onCloseMap();
        });
        listEl.appendChild(item);
      }

      backdrop.appendChild(card);
      this.modalHost.appendChild(backdrop);
      return;
    }

    const card = document.createElement('div');
    card.className = 'menu-card';
    backdrop.appendChild(card);
    const isPaused = snap.screen === 'paused';

    if (this.subView === 'main') {
      if (!isPaused) renderOpeningMenu(card, this.lastHeroId, this.freeRoam, snap.hasSaveData);
      else card.innerHTML = `
        <div class="brand-title">IMPACT: BEYOND</div>
        <div class="brand-subtitle">Pausa — Estás en ${snap.currentCityName}</div>
        <div class="menu-buttons">
          <button class="btn btn-primary" id="btn-play">
            <span>Reanudar partida</span>
            <span>[Esc]</span>
          </button>
          <div class="encounter-buttons">
            <button class="btn" id="btn-kaiju-central">Kaiju de Central</button>
            <button class="btn" id="btn-robot-austral">Robot de Nova Austral</button>
          </div>
          <button class="btn" id="btn-cut-tower"><span>Cortar la Torre del Estuario</span><span>Láser</span></button>
          <button class="btn" id="btn-open-map"><span>Mapa planetario y marcadores</span></button>
          <button class="btn" id="btn-test-arena">
            <span>Ir a Zona de Pruebas</span>
            <span style="color:#c4b5fd">Masas, muros y enemigos</span>
          </button>
          ${snap.activeActivity ? '<button class="btn" id="btn-abandon-act"><span>Abandonar actividad actual</span><span class="kbd">N</span></button>' : ''}
          <button class="btn" id="btn-save"><span>Guardar partida</span><span>Posición y daños</span></button>
          ${snap.hasSaveData ? '<button class="btn" id="btn-load"><span>Cargar última partida guardada</span><span>Continuar</span></button>' : ''}
          <button class="btn" id="btn-char">
            <span>Personaje</span>
            <span class="hero-badge-inline">${this.lastHeroId}</span>
          </button>
          <button class="btn" id="btn-controls"><span>Controles y reasignación</span><span>Personalizar teclas</span></button>
          <button class="btn" id="btn-options"><span>Opciones y parámetros</span><span>Impacto, creativo, audio</span></button>
          <button class="btn" id="btn-restore-zone"><span>Restaurar zona actual (${snap.currentCityName})</span><span class="kbd">F5</span></button>
          <button class="btn" id="btn-restore-world"><span>Restaurar todo el mundo</span><span>Reiniciar ciudades</span></button>
          <button class="btn" id="btn-mainmenu"><span>Volver al menú inicial</span></button>
        </div>
      `;
      card.querySelector('#btn-play')!.addEventListener('click', () =>
        isPaused ? this.actions.onResume() : this.actions.onPlay()
      );
      card.querySelector('#btn-start-flight')?.addEventListener('click', () => this.actions.onStartInFlight());
      card.querySelector('#btn-panaderia')?.addEventListener('click', () => this.actions.onVisitBakery());
      card.querySelector('#btn-meteorito')?.addEventListener('click', () => this.actions.onVisitNaturalEvent('meteorito'));
      card.querySelector('#btn-volcan')?.addEventListener('click', () => this.actions.onVisitNaturalEvent('volcan'));
      card.querySelector('#btn-kaiju-central')!.addEventListener('click', () => this.actions.onEnterColossus('kaiju'));
      card.querySelector('#btn-kaiju-forja')?.addEventListener('click', () => this.actions.onEnterColossus('kaiju', 'forja_sur'));
      card.querySelector('#btn-kaiju-vertice')?.addEventListener('click', () => this.actions.onEnterColossus('kaiju', 'vertice_norte'));
      card.querySelector('#btn-robot-austral')!.addEventListener('click', () => this.actions.onEnterColossus('siege_mech'));
      card.querySelector('#btn-cut-tower')!.addEventListener('click', () => this.actions.onVisitCutTower());
      card.querySelector('#btn-ridge')?.addEventListener('click', () => this.actions.onVisitRidge());
      card.querySelector('#btn-interiores')?.addEventListener('click', () => this.actions.onExplore('interiores'));
      card.querySelector('#btn-buceo')?.addEventListener('click', () => this.actions.onExplore('inmersion'));
      card.querySelector('#btn-bruma')?.addEventListener('click', () => this.actions.onExplore('bosque'));
      card.querySelector('#btn-ascenso')?.addEventListener('click', () => this.actions.onExplore('ascenso'));
      card.querySelector('#btn-test-arena')!.addEventListener('click', () => this.actions.onEnterTestArena());
      card.querySelector('#btn-workshop-yard')?.addEventListener('click', () => this.actions.onVisitWorkshop('yard'));
      card.querySelector('#btn-workshop-district')?.addEventListener('click', () => this.actions.onVisitWorkshop('district'));
      card.querySelector('#btn-open-map')?.addEventListener('click', () => this.actions.onOpenMap());
      card.querySelector('#btn-abandon-act')?.addEventListener('click', () => {
        this.actions.onAbandonActivity();
        this.actions.onResume();
      });
      card.querySelector('#btn-save')?.addEventListener('click', () => {
        if (this.actions.onSaveGame()) this.renderModal({ ...snap, hasSaveData: true });
      });
      card.querySelector('#btn-load')?.addEventListener('click', () => this.actions.onLoadGame());
      card.querySelector('#btn-char')!.addEventListener('click', () => {
        this.subView = 'character';
        this.renderModal(snap);
      });
      card.querySelector('#btn-controls')!.addEventListener('click', () => {
        this.subView = 'controls';
        this.renderModal(snap);
      });
      card.querySelector('#btn-options')!.addEventListener('click', () => {
        this.subView = 'options';
        this.renderModal(snap);
      });
      card.querySelector('#btn-restore-zone')?.addEventListener('click', () => {
        this.actions.onRestoreZone();
        this.actions.onResume();
      });
      card.querySelector('#btn-restore-world')?.addEventListener('click', () => {
        this.actions.onRestoreWorld();
        this.actions.onResume();
      });
      card.querySelector('#btn-mainmenu')?.addEventListener('click', () => this.actions.onReturnToMenu());
    } else if (this.subView === 'character') {
      card.innerHTML = `
        <div class="brand-eyebrow">Selección de personaje</div>
        <div class="brand-title" style="font-size:24px">Elige tu protagonista</div>
        <div class="hero-grid">
          <div class="hero-card ${this.lastHeroId === 'H01' ? 'selected' : ''}" id="pick-h01">
            <h3><span>H01</span><span class="hero-badge-inline">Fuerza e impulso físico</span></h3>
            <p>Traje grafito, placas gris piedra, paneles rojo oscuro. Vuelo libre y fuerza bruta.</p>
          </div>
          <div class="hero-card ${this.lastHeroId === 'H02' ? 'selected' : ''}" id="pick-h02">
            <h3><span>H02</span><span class="hero-badge-inline">Energía esmeralda</span></h3>
            <p>Traje grafito, plata, dorado y cristal esmeralda. Filamentos y mano espectral.</p>
          </div>
        </div>
        <div class="btn-row">
          <button class="btn btn-primary" id="btn-back">Confirmar y volver</button>
        </div>
      `;
      card.querySelector('#pick-h01')!.addEventListener('click', () => {
        this.lastHeroId = 'H01';
        this.actions.onSelectHero('H01');
        this.renderModal({ ...snap, heroId: 'H01' });
      });
      card.querySelector('#pick-h02')!.addEventListener('click', () => {
        this.lastHeroId = 'H02';
        this.actions.onSelectHero('H02');
        this.renderModal({ ...snap, heroId: 'H02' });
      });
      card.querySelector('#btn-back')!.addEventListener('click', () => {
        this.subView = 'main';
        this.renderModal({ ...snap, heroId: this.lastHeroId });
      });
    } else if (this.subView === 'controls') {
      const actionsList = Object.keys(KEYBIND_LABELS) as KeybindAction[];
      card.innerHTML = `
        <div class="brand-eyebrow">Teclas sin ambigüedad · Haz clic en una tecla para cambiarla</div>
        <div class="brand-title" style="font-size:22px">Controles y reasignación</div>
        <div style="font-size:12px;color:var(--text-dim);margin-top:4px">
          Ratón: mover cámara · Clic Der.: Apuntar / Cancelar carga · R3: fijar objetivo · L2+R2: láser sin carga · L2+↓: cambiar objetivo · L3+R3: impacto. Mando físico pendiente de prueba.
        </div>
        <div class="controls-grid" style="max-height:360px;overflow-y:auto;padding-right:6px" id="rebind-list"></div>
        <div class="btn-row">
          <button class="btn" id="btn-reset-keys">Restaurar por defecto</button>
          <button class="btn btn-primary" id="btn-back">Volver</button>
        </div>
      `;
      const list = card.querySelector('#rebind-list')!;
      for (const act of actionsList) {
        const row = document.createElement('div');
        row.className = 'ctrl-row';
        const isListening = this.listeningAction === act;
        row.innerHTML = `
          <span>${KEYBIND_LABELS[act]}</span>
          <button class="kbd" style="cursor:pointer;${isListening ? 'border-color:#34d6b5;color:#34d6b5' : ''}">
            ${isListening ? 'Pulsa tecla...' : this.keybinds.formatCode(this.keybinds.bindings[act])}
          </button>
        `;
        row.querySelector('button')!.addEventListener('click', () => {
          this.listeningAction = act;
          this.renderModal(snap);
        });
        list.appendChild(row);
      }
      card.querySelector('#btn-reset-keys')!.addEventListener('click', () => {
        this.keybinds.resetDefaults();
        this.listeningAction = null;
        this.renderModal(snap);
      });
      card.querySelector('#btn-back')!.addEventListener('click', () => {
        this.listeningAction = null;
        this.subView = 'main';
        this.renderModal(snap);
      });
    } else if (this.subView === 'options') {
      const s = this.settings;
      card.innerHTML = `
        <div class="brand-eyebrow">Configuración</div>
        <div class="brand-title" style="font-size:24px">Opciones</div>
        <div class="option-row">
          <span>Modo Creativo (sin daño ni penalizaciones)</span>
          <input type="checkbox" id="opt-creative" ${s.creativeMode ? 'checked' : ''} />
        </div>
        <div class="option-row">
          <span>Límite de fuerza de impacto aéreo (${s.maxImpactForce})</span>
          <input type="range" id="opt-impact" min="28" max="68" step="4" value="${s.maxImpactForce}" />
        </div>
        <div class="option-row">
          <span>Calidad gráfica</span>
          <select id="opt-quality">
            <option value="baja" ${s.quality === 'baja' ? 'selected' : ''}>Baja</option>
            <option value="media" ${s.quality === 'media' ? 'selected' : ''}>Media</option>
            <option value="alta" ${s.quality === 'alta' ? 'selected' : ''}>Alta</option>
          </select>
        </div>
        <div class="option-row">
          <label for="opt-weather">Clima del mundo</label>
          <select id="opt-weather">
            <option value="auto" ${s.weather==='auto'?'selected':''}>Regional y cambiante</option>
            <option value="despejado" ${s.weather==='despejado'?'selected':''}>Despejado</option>
            <option value="bruma" ${s.weather==='bruma'?'selected':''}>Bruma</option>
            <option value="lluvia" ${s.weather==='lluvia'?'selected':''}>Lluvia</option>
          </select>
        </div>
        <div class="option-row">
          <span>Sombras dinámicas</span>
          <input type="checkbox" id="opt-shadows" ${s.shadows ? 'checked' : ''} />
        </div>
        <div class="option-row">
          <span>Reducir sacudidas de cámara</span>
          <input type="checkbox" id="opt-shake" ${s.reduceCameraShake ? 'checked' : ''} />
        </div>
        <div class="option-row">
          <span>Efectos de velocidad y lente de vuelo</span>
          <input type="checkbox" id="opt-speedfx" ${s.speedEffects ? 'checked' : ''} />
        </div>
        <div class="option-row">
          <span>Invertir eje vertical (ratón/mando)</span>
          <input type="checkbox" id="opt-inverty" ${s.invertY ? 'checked' : ''} />
        </div>
        <div class="option-row">
          <span>Volumen general</span>
          <input type="range" id="opt-vol" min="0" max="1" step="0.05" value="${s.masterVolume}" />
        </div>
        <div class="option-row">
          <label for="opt-music">Volumen de música</label>
          <input type="range" id="opt-music" min="0" max="1" step="0.05" value="${s.musicVolume}" />
        </div>
        <div class="option-row">
          <span>Sensibilidad de ratón</span>
          <input type="range" id="opt-sens" min="0.4" max="2.0" step="0.1" value="${s.mouseSensitivity}" />
        </div>
        <div class="btn-row">
          <button class="btn btn-primary" id="btn-back">Guardar y volver</button>
        </div>
      `;

      const emit = () => {
        const next: GameSettings = {
          ...this.settings,
          creativeMode: (card.querySelector('#opt-creative') as HTMLInputElement).checked,
          maxImpactForce: parseFloat((card.querySelector('#opt-impact') as HTMLInputElement).value),
          quality: (card.querySelector('#opt-quality') as HTMLSelectElement).value as QualityPreset,
          weather: (card.querySelector('#opt-weather') as HTMLSelectElement).value as GameSettings['weather'],
          shadows: (card.querySelector('#opt-shadows') as HTMLInputElement).checked,
          reduceCameraShake: (card.querySelector('#opt-shake') as HTMLInputElement).checked,
          speedEffects: (card.querySelector('#opt-speedfx') as HTMLInputElement).checked,
          invertY: (card.querySelector('#opt-inverty') as HTMLInputElement).checked,
          musicVolume: parseFloat((card.querySelector('#opt-music') as HTMLInputElement).value),
          masterVolume: parseFloat((card.querySelector('#opt-vol') as HTMLInputElement).value),
          mouseSensitivity: parseFloat((card.querySelector('#opt-sens') as HTMLInputElement).value),
        };
        this.settings = next;
        this.actions.onSettingsChange(next);
      };

      card.querySelectorAll('select, input').forEach((el) => el.addEventListener('change', emit));
      card.querySelector('#btn-back')!.addEventListener('click', () => {
        emit();
        this.subView = 'main';
        this.renderModal(snap);
      });
    }

    this.modalHost.appendChild(backdrop);
  }
}
