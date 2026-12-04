export type KeybindAction =
  | 'lockTarget'
  | 'cycleTarget'
  | 'laser'
  | 'moveForward'
  | 'moveBack'
  | 'moveLeft'
  | 'moveRight'
  | 'jumpAscend'
  | 'descend'
  | 'toggleFlight'
  | 'speedUp'
  | 'speedDown'
  | 'airBrake'
  | 'sprintBoost'
  | 'walkSlow'
  | 'lightAttack'
  | 'chargedAttack'
  | 'dodge'
  | 'rush'
  | 'grabCatch'
  | 'throwCharge'
  | 'pushProp'
  | 'shieldHold'
  | 'impactSlam'
  | 'acceptActivity'
  | 'abandonActivity'
  | 'toggleMap'
  | 'restoreZone';

export interface KeybindEntry {
  action: KeybindAction;
  label: string;
  code: string;
}

export const DEFAULT_KEYBINDS: Record<KeybindAction, string> = {
  lockTarget: 'KeyL',
  cycleTarget: 'Tab',
  laser: 'KeyY',
  moveForward: 'KeyW',
  moveBack: 'KeyS',
  moveLeft: 'KeyA',
  moveRight: 'KeyD',
  jumpAscend: 'Space',
  descend: 'KeyC',
  toggleFlight: 'KeyF',
  speedUp: 'KeyE',
  speedDown: 'KeyQ',
  airBrake: 'KeyX',
  sprintBoost: 'ShiftLeft',
  walkSlow: 'ControlLeft',
  lightAttack: 'KeyJ',
  chargedAttack: 'KeyK',
  dodge: 'KeyZ',
  rush: 'KeyH',
  grabCatch: 'KeyG',
  throwCharge: 'KeyT',
  pushProp: 'KeyR',
  shieldHold: 'KeyB',
  impactSlam: 'KeyV',
  acceptActivity: 'Enter',
  abandonActivity: 'KeyN',
  toggleMap: 'KeyM',
  restoreZone: 'F5',
};

export const KEYBIND_LABELS: Record<KeybindAction, string> = {
  lockTarget: 'Fijar / liberar enemigo',
  cycleTarget: 'Cambiar objetivo',
  laser: 'Rayo óptico (mantener)',
  moveForward: 'Avanzar',
  moveBack: 'Retroceder',
  moveLeft: 'Izquierda',
  moveRight: 'Derecha',
  jumpAscend: 'Saltar / Supersalto / Ascender',
  descend: 'Descender en vuelo o al nadar',
  toggleFlight: 'Activar o desactivar vuelo',
  speedUp: 'Subir nivel de velocidad',
  speedDown: 'Bajar nivel de velocidad',
  airBrake: 'Frenado aéreo',
  sprintBoost: 'Esprintar, nadar rápido o acelerar en vuelo',
  walkSlow: 'Caminar despacio',
  lightAttack: 'Golpe rápido (o Clic Izq.)',
  chargedAttack: 'Golpe fuerte',
  dodge: 'Esquiva',
  rush: 'Embestida aérea/terrestre',
  grabCatch: 'Agarrar / Soltar / Atrapar',
  throwCharge: 'Lanzamiento rápido / cargado',
  pushProp: 'Empujar objeto sin levantar',
  shieldHold: 'Sostener objeto como escudo',
  impactSlam: 'Descenso e impacto aéreo',
  acceptActivity: 'Aceptar actividad cercana',
  abandonActivity: 'Abandonar actividad',
  toggleMap: 'Abrir / cerrar mapa',
  restoreZone: 'Restaurar zona actual',
};

const STORAGE_KEY = 'impact_beyond_keybinds_v3';

export class KeybindManager {
  public bindings: Record<KeybindAction, string>;

  constructor() {
    this.bindings = this.load();
  }

  private load(): Record<KeybindAction, string> {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        return { ...DEFAULT_KEYBINDS, ...JSON.parse(raw) };
      }
    } catch {
      // ignore
    }
    return { ...DEFAULT_KEYBINDS };
  }

  public save(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.bindings));
    } catch {
      // ignore
    }
  }

  public setBinding(action: KeybindAction, code: string): void {
    // Ensure unambiguous keybinds: swap if another action already uses `code`
    const prevCode = this.bindings[action];
    for (const k of Object.keys(this.bindings) as KeybindAction[]) {
      if (k !== action && this.bindings[k] === code) {
        this.bindings[k] = prevCode;
      }
    }
    this.bindings[action] = code;
    this.save();
  }

  public resetDefaults(): void {
    this.bindings = { ...DEFAULT_KEYBINDS };
    this.save();
  }

  public isActionCode(action: KeybindAction, code: string): boolean {
    if (this.bindings[action] === code) return true;
    // Allow right Shift/Ctrl equivalents cleanly when bound to left
    if (action === 'sprintBoost' && this.bindings.sprintBoost === 'ShiftLeft' && code === 'ShiftRight') return true;
    if (action === 'walkSlow' && this.bindings.walkSlow === 'ControlLeft' && code === 'ControlRight') return true;
    return false;
  }

  public isActionDown(action: KeybindAction, keys: Set<string>): boolean {
    if (keys.has(this.bindings[action])) return true;
    if (action === 'sprintBoost' && this.bindings.sprintBoost === 'ShiftLeft' && keys.has('ShiftRight')) return true;
    if (action === 'walkSlow' && this.bindings.walkSlow === 'ControlLeft' && keys.has('ControlRight')) return true;
    return false;
  }

  public formatCode(code: string): string {
    return code
      .replace(/^Key/, '')
      .replace(/^Digit/, '')
      .replace('Space', 'Espacio')
      .replace('ShiftLeft', 'Shift')
      .replace('ControlLeft', 'Ctrl')
      .replace('Enter', 'Enter');
  }
}
