// Metres, radians and simulation seconds. Both buoyancy and the fine ocean mesh use these waves.
const swells = [
  { x:.071, y:.048, z:.032, speed:1.02, amplitude:.48 },
  { x:-.046, y:.027, z:.065, speed:.73, amplitude:.25 },
  { x:.209, y:-.103, z:.148, speed:1.68, amplitude:.115 },
  { x:.142, y:.096, z:.064, speed:2.04, amplitude:.055 },
];
export const maxSwell = swells.reduce((sum,w)=>sum+w.amplitude,0);
export function seaSwell(x:number,y:number,z:number,time:number):number {
  let height=0;
  for(const w of swells)height+=w.amplitude*Math.sin(x*w.x+y*w.y+z*w.z-time*w.speed);
  return height;
}
export function seaSwellVelocity(x:number,y:number,z:number,time:number,vx:number,vy:number,vz:number):number {
  let speed=0;
  for(const w of swells) {
    const phase=x*w.x+y*w.y+z*w.z-time*w.speed;
    speed+=w.amplitude*Math.cos(phase)*(vx*w.x+vy*w.y+vz*w.z-w.speed);
  }
  return speed;
}
export const seaSwellGLSL=swells.map(w=>
  'sin(dot(p,vec3('+[w.x,w.y,w.z].join(',')+'))-uTime*'+w.speed+')*'+w.amplitude).join('+');
export const seaSlopeGLSL=swells.map(w=>{
  const direction='vec3('+[w.x,w.y,w.z].join(',')+')';
  return direction+'*waveSlope(p,'+direction+','+w.speed+')*'+w.amplitude;
}).join('+');
