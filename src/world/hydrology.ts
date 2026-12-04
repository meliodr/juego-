import { MathUtils, type Vector3 } from 'three';
import { PLANET_RADIUS, SEA_LEVEL } from './planet';

/** Metres below the calm surface, measured at the supplied point. The visible swell is local to the shader. */
export function getWaterDepth(position: Vector3): number {
  return Math.max(0, PLANET_RADIUS + SEA_LEVEL - position.length());
}

/** The hero enters feet first. Fade fluid resistance in as the torso passes through the surface. */
export function getBodyImmersion(feet: Vector3): number {
  return MathUtils.smoothstep(getWaterDepth(feet), 0.06, 1.6);
}
