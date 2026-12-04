export type WallMaterialKey = 'light_wood' | 'reinforced_concrete' | 'heavy_steel';

/**
 * Parámetros centralizados de simulación, movilidad, cámara, transiciones y combate.
 * Todas las unidades están documentadas explícitamente para evitar duplicación.
 */
export const GAMEPLAY_CONFIG = {
  physics: {
    fixedDt: 1 / 60, // s: paso fijo de simulación física (60 Hz)
    maxFrameDt: 0.05, // s: tope de dt tras pérdida de foco o bajón severo
    maxSubSteps: 4, // pasos máximos por frame para evitar espiral de muerte
    gravity: 26.5, // m/s²: aceleración gravitacional vertical
    maxPropSpeed: 64, // m/s: velocidad máxima de vehículos/objetos lanzados
    maxFallSpeed: 82, // m/s: velocidad terminal en caída libre
    heroRadius: 0.44, // m: radio de la cápsula del héroe
    heroHeight: 1.84, // m: altura total de colisión del héroe
    stepAllowance: 0.72, // m: altura máxima de escalón/bordillo superable sin saltar
    groundSnapDist: 0.65, // m: distancia máxima para mantener contacto al bajar pendientes/escalones
    maxSweepStep: 0.34, // m: paso máximo por sub-iteración de barrido continuo
    maxFlightAltitude: 2200, // m sobre el radio del planeta, incluye la órbita desde la que se ve el disco completo
  },
  ground: {
    walkSpeed: 1.85, // m/s: marcha de calle (Ctrl)
    runSpeed: 6.2, // m/s: carrera urbana
    sprintSpeed: 23.0, // m/s: carrera rápida (Shift)
    groundAccelRate: 8.0, // 1/s: se alcanza el 90% de velocidad en unos 0,29 s
    groundBrakeRate: 15.0, // 1/s: distancia corta de apoyo al detenerse
    groundReverseRate: 13.0, // 1/s: transferencia de peso antes de invertir la marcha
    airControlRate: 2.5, // 1/s: corrección lateral limitada en caída libre
    fallGravity: 12.0, // m/s²: aceleración radial del héroe sin sustentación
    baseJumpVel: 12.5, // m/s: salto normal (~6.5 m de altura)
    superJumpMaxVel: 19.7, // m/s: supersalto máximo cargado (~16.1 m)
    superJumpHoldDelaySec: 0.08, // s: retardo breve antes de mostrar postura/barra de carga
    superJumpChargeSec: 0.60, // s: tiempo de carga completa hasta superJumpMaxVel
    coyoteTimeSec: 0.13, // s: tolerancia para saltar justo al salir de un borde
    jumpBufferSec: 0.14, // s: memoria de salto pulsado antes de tocar el suelo
    turnRateSlow: 18.0, // rad/s: rapidez de giro caminando/baja velocidad
    turnRateFast: 12.0, // rad/s: giro progresivo al correr rápido
    carBumpPushMinSpeed: 8.5, // m/s: velocidad mínima para empujar carros al chocar corriendo
    carBumpCooldownSec: 0.35, // s: enfriamiento entre empujes involuntarios a carros
  },
  flight: {
    defaultLevel: 2 as const, // nivel inicial (Vuelo urbano) operativo sin ciclar
    takeoffDuration: 0.36, // s: duración del impulso inicial desde suelo
    takeoffUpVel: 11.5, // m/s: impulso vertical al despegar desde reposo/carrera
    hoverStopRate: 8.8, // 1/s: amortiguación exponencial al soltar dirección para flotar sin oscilar
    brakeDrag: 12.0, // 1/s: frenado aéreo activo (X)
    brakePoseHoldSec: 0.26, // s: tiempo de postura visible tras absorber la velocidad
    reverseBoostMult: 1.75, // multiplicador de respuesta al invertir dirección en vuelo
    urbanTurnBoost: 0.55, // incremento máximo de respuesta a giros urbanos durante vuelo sin apuntar
    tapRampDuration: 0.16, // s: rampa inicial anti-sobresalto en toques breves
    minTapFactor: 0.18, // factor mínimo de velocidad en toque instantáneo
    verticalSpeedNormal: 16.0, // m/s: velocidad vertical independiente con Espacio/C
    verticalSpeedFast: 34.0, // m/s: velocidad vertical en vuelo rápido o con impulso
    boostRampSec: 2.1, // s: rampa progresiva para viaje rápido manteniendo Shift
    boostMaxTravelSpeed: 155.0, // m/s: velocidad objetivo máxima de viaje rápido por Shift
    grazeSpeedMax: 8.0, // m/s: roce lateral suave sin rebote duro
    hardImpactMinSpeed: 26.0, // m/s: umbral para impacto fuerte, daño visual y sacudida
    /** Presets: Nivel 1 (Flotación), Nivel 2 (Vuelo urbano), Niveles 3-5 (Viaje rápido) */
    levels: [
      { level: 1 as const, zone: 'flotacion' as const, label: 'Flotación precisa', nominalMps: 12, actualMps: 14, fovBoost: 0, accel: 40 },
      { level: 2 as const, zone: 'urbano' as const, label: 'Vuelo urbano', nominalMps: 34, actualMps: 34, fovBoost: 3, accel: 64 },
      { level: 3 as const, zone: 'viaje' as const, label: 'Viaje rápido', nominalMps: 85, actualMps: 84, fovBoost: 8, accel: 105 },
      { level: 4 as const, zone: 'viaje' as const, label: 'Crucero veloz', nominalMps: 155, actualMps: 145, fovBoost: 12, accel: 155 },
      { level: 5 as const, zone: 'viaje' as const, label: 'Crucero superior', nominalMps: 240, actualMps: 220, fovBoost: 16, accel: 220 },
      { level: 6 as const, zone: 'viaje' as const, label: 'Vuelo sónico', nominalMps: 340, actualMps: 340, fovBoost: 20, accel: 255 },
      { level: 7 as const, zone: 'viaje' as const, label: 'Vuelo supersónico', nominalMps: 485, actualMps: 485, fovBoost: 24, accel: 315 },
    ],
  },
  transitions: {
    softLandingMaxVy: 11.0, // m/s: umbral de caída vertical para aterrizaje suave
    fastLandingMaxVy: 24.0, // m/s: umbral de caída vertical para aterrizaje rápido
    softLandingDurationSec: 0.12, // s: animación breve sin penalización de control
    fastLandingDurationSec: 0.22, // s: compresión visible con polvo al caer rápido
    impactRecoveryMinSec: 0.30, // s: recuperación mínima de aterrizaje de impacto
    impactRecoveryMaxSec: 0.46, // s: recuperación máxima desde gran altura
    impactCancelFrac: 0.55, // fracción de recuperación tras la cual se permite moverse/saltar
  },
  camera: {
    walkDist: 3.65, // m: encuadre a escala de calle
    runDist: 4.35, // m: abre el plano durante la carrera
    sprintDist: 5.5, // m: distancia algo más abierta al esprintar
    combatDist: 5.3, // m: visibilidad clara de rivales cercanos
    urbanFlightDist: 6.0, // m: vuelo urbano entre edificios
    travelFlightDist: 7.8, // m: viaje rápido a alta velocidad
    aimDist: 3.4, // m: acercamiento sobre el hombro al apuntar
    carryDistBonus: 1.35, // m: distancia extra al transportar carros/bloques grandes
    carryPivotYBonus: 0.48, // m: elevación sutil del pivote para despejar objeto cargado
    carryShoulderX: 0.55, // m: desplazamiento lateral discreto con objeto sobre la cabeza
    aimShoulderX: 0.85, // m: desplazamiento lateral sobre el hombro al apuntar
    groundShoulderX: 0.52, // m: abre la línea de visión hacia la acera
    groundFovDeg: 55, // deg: perspectiva de exploración a pie
    baseFovDeg: 59, // deg: campo de visión base en exploración
    aimFovDeg: 50, // deg: FOV reducido al apuntar
    maxFovDeg: 84, // deg: tope moderado de FOV en vuelo rápido
    pullInRate: 44.0, // 1/s: acercamiento rápido al detectar obstáculo sólido
    pullOutRate: 4.8, // 1/s: recuperación suave al despejarse el campo de cámara
    cornerHysteresisM: 0.08, // m: histéresis anti-vibración en esquinas y pasajes estrechos
    nearPaddingM: 0.46, // m: margen de seguridad contra paredes
    feelerHalfW: 0.26, // m: semiancho lateral del haz de 5 rayos de cámara
    feelerHalfH: 0.18, // m: semialtura vertical del haz de 5 rayos de cámara
    minSafeDistM: 1.05, // m: distancia mínima permitida al pivote del héroe
  },
  impactSlam: {
    minHeightToTrigger: 4.5, // m: altura mínima sobre soporte para descenso de impacto (V)
    diveSpeed: 70, // m/s: velocidad vertical de caída en picado intencional
    baseRadius: 5.5, // m: radio mínimo de onda expansiva
    maxRadius: 11.5, // m: radio máximo escalado por altura
    baseForce: 26, // N escalado: fuerza base de impacto
    maxForce: 68, // N escalado: tope ajustable de fuerza máxima
    heightForMaxPower: 65, // m: caída necesaria para alcanzar potencia máxima
    recoverySec: 0.44, // s: referencia de duración de pose de impacto
  },
  superStrength: {
    grabReach: 5.8, // m: alcance para agarrar carros, bloques, árboles y civiles
    catchWindowSec: 0.48, // s: ventana de reflejo
    catchReach: 8.8, // m: alcance para interceptar proyectiles enemigos en el aire
    throwChargeSec: 0.9, // s: carga completa de lanzamiento
    quickThrowSpeed: 20, // m/s: lanzamiento rápido
    chargedThrowMaxSpeed: 64, // m/s: lanzamiento cargado máximo
    pushImpulse: 22, // m/s base: empuje directo sin levantar (R)
    pushReach: 4.6, // m: alcance máximo de empuje cercano
    shieldDamageReduction: 0.95, // fracción de daño mitigado al bloquear con escudo (B)
  },
  combat: {
    strikeBufferSec: 0.14,
    lightContactT: 0.35, // fase normalizada de contacto compartida con la pose
    chargedContactT: 0.50,
    comboFinisherDamageScale: 1.35,
    comboFinisherKnockScale: 1.8,
    lightDamage: 24,
    lightKnock: 9,
    chargedDamage: 52,
    chargedKnock: 24,
    rushDamage: 38,
    rushKnock: 22,
    dodgeSpeed: 26, // m/s
    dodgeIframesSec: 0.38, // s
    armorFrontReduction: 0.72,
    exposedDurationSec: 2.6, // s
  },
  materials: {
    light_wood: { hp: 18, resistance: 4, label: 'Madera ligera' },
    reinforced_concrete: { hp: 36, resistance: 10, label: 'Hormigón armado' },
    heavy_steel: { hp: 72, resistance: 22, label: 'Acero reforzado' },
  } as Record<WallMaterialKey, { hp: number; resistance: number; label: string }>,
  worldReaction: {
    secondaryEventCooldownSec: 45, // s: tiempo mínimo entre eventos secundarios
    maxActiveSecondary: 1,
  },
  planet: {
    radiusM: 1850, // m: radio del planeta (circunferencia ~11 624 m)
    dayLengthSec: 720, // s: ciclo completo 24h (~30 s por hora de juego)
    detailedNpcRadiusM: 210, // m: radio de simulación peatonal completa
    detailedVehicleRadiusM: 340, // m: radio de simulación física detallada de vehículos
    streamLookAheadSec: 2.2, // s: anticipación predictiva de regiones en vuelo
    streamLoadMarginRad: 0.32, // rad (~592 m): margen de precarga anticipada
    streamUnloadMarginRad: 0.47, // rad (~870 m): histéresis de descarga limpia
  },
};

export type FlightSpeedLevel = typeof GAMEPLAY_CONFIG.flight.levels[number]['level'];
