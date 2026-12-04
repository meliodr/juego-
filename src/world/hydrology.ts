import { maxSwell, seaSwell, seaSwellVelocity } from './seaWaves';
import { MathUtils, Vector3 } from 'three';
import { getUndamagedElevation, PLANET_RADIUS, SEA_LEVEL } from './planet';

const direction = new Vector3();
let waveTime = 0;
export function setWaterTime(seconds: number): void { waveTime = seconds; }

// The same swells displace the rendered sea. Their amplitude tapers over shoals.
export function getWaterSurfaceRadius(position: Vector3): number {
  direction.copy(position).normalize();
  const bed = getUndamagedElevation(direction);
  return swellRadius(bed);
}

function swellRadius(bed: number): number {
  const mean = PLANET_RADIUS + SEA_LEVEL;
  if (bed >= SEA_LEVEL) return mean;
  const x = direction.x * mean, y = direction.y * mean, z = direction.z * mean;
  const swell = seaSwell(x,y,z,waveTime);
  return mean + swell * MathUtils.smoothstep(SEA_LEVEL - bed, .15, 6);
}

export function getWaterRiseSpeed(feet:Vector3,tangent:Vector3):number {
  direction.copy(feet).normalize();
  const mean=PLANET_RADIUS+SEA_LEVEL;
  const bed=getUndamagedElevation(direction), attenuation=MathUtils.smoothstep(SEA_LEVEL-bed,.15,6);
  return attenuation*seaSwellVelocity(direction.x*mean,direction.y*mean,direction.z*mean,waveTime,tangent.x,tangent.y,tangent.z);
}

export function getWaterDepth(position: Vector3): number {
  const radius = position.length();
  if (radius >= PLANET_RADIUS + SEA_LEVEL + maxSwell) return 0;
  direction.copy(position).normalize();
  const bed=getUndamagedElevation(direction);
  if (bed >= SEA_LEVEL) return 0;
  return Math.max(0, swellRadius(bed) - radius);
}

export function getBodyImmersion(feet: Vector3): number {
  return MathUtils.smoothstep(getWaterDepth(feet), .06, 1.6);
}
