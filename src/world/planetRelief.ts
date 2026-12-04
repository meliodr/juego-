import { MathUtils, Vector3 } from 'three';

const ranges = [
  // Latitude and longitude, compass bearing, half-length, half-width, rise and variation phase.
  [16, 15, 40, 405, 238, 142, 0.4],
  [24, -46, -18, 390, 250, 158, 0.9],
  [19, -135, 9, 486, 302, 153, 1.6],
  [-15, 110, 28, 425, 222, 153, 2.1],
  [-59, 94, 73, 435, 238, 111, 2.8],
].map(([latitude, longitude, bearing, length, width, height, phase]) => {
  const lat = MathUtils.degToRad(latitude);
  const lon = MathUtils.degToRad(longitude);
  const angle = MathUtils.degToRad(bearing);
  const center = new Vector3(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon));
  const east = new Vector3(Math.cos(lon), 0, -Math.sin(lon));
  const north = new Vector3().crossVectors(center, east).normalize();
  const along = north.clone().multiplyScalar(Math.cos(angle)).addScaledVector(east, Math.sin(angle));
  const across = new Vector3().crossVectors(along, center);
  return { center, along, across, length, width, height, phase };
});

/** Broad foothills, a winding spine and narrow valleys between subsidiary ridges. */
export function sampleMountainRise(dir: Vector3, planetRadius: number): number {
  let highest = 0;
  for (const range of ranges) {
    if (dir.dot(range.center) < 0.90) continue;
    const u = dir.dot(range.along) * planetRadius / range.length;
    const v = dir.dot(range.across) * planetRadius / range.width;
    const footprint = Math.hypot(u, v);
    if (footprint >= 1) continue;

    const groundRise = 1 - MathUtils.smoothstep(footprint, 0.06, 1);
    const spine = v - 0.13 * Math.sin(u * 5 + range.phase) - 0.07 * Math.sin(u * 11);
    const crest = 1 - MathUtils.smoothstep(Math.abs(spine), 0.04, 0.56);
    const peaks = 0.70 + 0.17 * Math.cos(u * 11 + range.phase) + 0.13 * Math.cos(u * 21 - v * 6);
    const gullies = 1 - Math.pow(Math.abs(Math.sin(u * 17 + v * 4 + range.phase)), 1.5);
    const ribs = 1 - MathUtils.smoothstep(Math.abs(Math.abs(spine) - 0.45), 0.06, 0.31);
    const form = 0.17 + 0.83 * crest * peaks + 0.30 * ribs * gullies;
    highest = Math.max(highest, range.height * groundRise * form);
  }
  return highest;
}

/** Lower the continental slope beyond the existing shelf and cut deeper open-ocean basins. */
export function sampleOceanDepression(dir: Vector3, depth: number): number {
  const slope = MathUtils.smoothstep(depth, 3.2, 19.5);
  if (slope === 0) return 0;
  const basin = 0.5 + 0.5 * Math.sin(dir.x * 14 - dir.y * 4) * Math.cos(dir.z * 17 + dir.y * 8);
  const trench = Math.pow(0.5 + 0.5 * Math.sin(dir.x * 19 + dir.z * 14 + dir.y * 9), 5);
  return slope * (44 + 29 * basin + 23 * trench);
}

// Weathered shoulders on the inland side of Bruma and the southern badlands.
// Each pair leaves a lower, curving saddle that can be crossed on foot.
const foothills = [[11.4,16.4,139,96,13],[-12.1,106.8,188,128,21]].map(([lat,lon,length,width,height])=>{
  const phi=MathUtils.degToRad(lat), theta=MathUtils.degToRad(lon);
  const center=new Vector3(Math.cos(phi)*Math.sin(theta),Math.sin(phi),Math.cos(phi)*Math.cos(theta));
  const east=new Vector3(Math.cos(theta),0,-Math.sin(theta));
  return {center,east,north:center.clone().cross(east),length,width,height};
});

export function foothillRise(dir:Vector3,radius:number):number {
  let rise=0;
  for (const hill of foothills) {
    if (dir.dot(hill.center)<.97) continue;
    const x=dir.dot(hill.east)*radius/hill.length, y=dir.dot(hill.north)*radius/hill.width;
    const fade=1-MathUtils.smoothstep(Math.hypot(x,y),.42,1);
    if (!fade) continue;
    const winding=y+.31*Math.sin(x*3.8);
    const shoulder=(offset:number,width:number)=>Math.exp(-((winding-offset)**2)/width);
    rise+=hill.height*fade*(shoulder(.34,.063)+.67*shoulder(-.47,.10));
  }
  return rise;
}
