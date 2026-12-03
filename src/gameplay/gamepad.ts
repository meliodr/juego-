export interface GamepadSnapshot {
  lockPressed: boolean;
  cyclePressed: boolean;
  laserHeld: boolean;
  connected: boolean;
  moveX: number; // -1..1
  moveY: number; // -1..1 (+1 = forward)
  lookX: number; // -1..1
  lookY: number; // -1..1
  aimHeld: boolean;
  sprintHeld: boolean;
  brakeHeld: boolean;
  descendHeld: boolean;
  ascendHeld: boolean;
  throwHeld: boolean;
  meleeHeld: boolean;
  // Rising edges (triggered once per press)
  toggleFlightPressed: boolean;
  jumpPressed: boolean;
  speedUpPressed: boolean;
  speedDownPressed: boolean;
  grabPressed: boolean;
  throwReleased: boolean;
  lightAttackPressed: boolean;
  chargedAttackPressed: boolean;
  dodgePressed: boolean;
  rushPressed: boolean;
  impactSlamPressed: boolean;
  pausePressed: boolean;
  mapPressed: boolean;
}

export class GamepadReader {
  private prevButtons: boolean[] = [];
  private prevThrowHeld = false;

  public read(): GamepadSnapshot {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = pads.find((p) => p && p.connected) || null;
    if (!gp) {
      this.prevButtons = [];
      this.prevThrowHeld = false;
      return {
        lockPressed:false, cyclePressed:false, laserHeld:false,
        connected: false,
        moveX: 0,
        moveY: 0,
        lookX: 0,
        lookY: 0,
        aimHeld: false,
        sprintHeld: false,
        brakeHeld: false,
        descendHeld: false,
        ascendHeld: false,
        throwHeld: false,
        meleeHeld: false,
        toggleFlightPressed: false,
        jumpPressed: false,
        speedUpPressed: false,
        speedDownPressed: false,
        grabPressed: false,
        throwReleased: false,
        lightAttackPressed: false,
        chargedAttackPressed: false,
        dodgePressed: false,
        rushPressed: false,
        impactSlamPressed: false,
        pausePressed: false,
        mapPressed: false,
      };
    }

    const dead = (v: number) => (Math.abs(v) < 0.16 ? 0 : v);
    const btn = (idx: number) => Boolean(gp.buttons[idx]?.pressed);
    const edge = (idx: number) => btn(idx) && !this.prevButtons[idx];

    // Standard DualSense / XInput mapping:
    // 0: Cross/A (Jump/Ascend) | 1: Circle/B (Dodge/Descend) | 2: Square/X (Light Strike) | 3: Triangle/Y (Charged Strike / Grab with L1?)
    // Let's keep super intuitive:
    // 0 (Cross/A): Jump / Ascend | 1 (Circle/B): Dodge / Descend | 2 (Square/X): Light Strike | 3 (Triangle/Y): Grab/Drop (G)
    // 4 (L1): Speed Down / Toggle | 5 (R1): Rush / Speed Up (in flight) | 6 (L2): Aim | 7 (R2): Throw Charge (T) / Charged Punch
    // 8 (Share/Touchpad): Map (M) | 9 (Options): Pause (Esc) | 10 (L3): Sprint | 11 (R3): Lock target; L3+R3: Impact Slam (V)
    // 12/13 (D-Pad Up/Down): Speed Up/Down | 14 (D-Pad Left): Toggle Flight (F) | 15 (D-Pad Right): Brake (X)
    const throwHeld = btn(7);
    const throwReleased = this.prevThrowHeld && !throwHeld;
    this.prevThrowHeld = throwHeld;

    const snap: GamepadSnapshot = {
      lockPressed:edge(11) && !btn(10), cyclePressed:edge(13) && btn(6), laserHeld:btn(6) && btn(7),
      connected: true,
      moveX: dead(gp.axes[0] ?? 0),
      moveY: -dead(gp.axes[1] ?? 0),
      lookX: dead(gp.axes[2] ?? 0),
      lookY: dead(gp.axes[3] ?? 0),
      aimHeld: btn(6),
      sprintHeld: btn(10) || btn(5),
      brakeHeld: btn(15),
      descendHeld: btn(1),
      ascendHeld: btn(0),
      throwHeld,
      meleeHeld: btn(2),
      toggleFlightPressed: edge(14) || edge(4),
      jumpPressed: edge(0),
      speedUpPressed: edge(12),
      speedDownPressed: edge(13),
      grabPressed: edge(3),
      throwReleased,
      lightAttackPressed: edge(2),
      chargedAttackPressed: btn(5) && edge(2),
      dodgePressed: edge(1),
      rushPressed: edge(5),
      impactSlamPressed: edge(11) && btn(10),
      pausePressed: edge(9),
      mapPressed: edge(8),
    };

    this.prevButtons = gp.buttons.map((b) => b.pressed);
    return snap;
  }
}
