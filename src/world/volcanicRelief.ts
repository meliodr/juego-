import { MathUtils, Vector3 } from 'three';

export const CALDERA_LAT=30, CALDERA_LON=-39.375;
const latitude=MathUtils.degToRad(CALDERA_LAT),longitude=MathUtils.degToRad(CALDERA_LON);
export const calderaUp=new Vector3(Math.cos(latitude)*Math.sin(longitude),Math.sin(latitude),Math.cos(latitude)*Math.cos(longitude));
export const calderaEast=new Vector3(Math.cos(longitude),0,-Math.sin(longitude));
export const calderaNorth=new Vector3().crossVectors(calderaUp,calderaEast).normalize();
export const volcanicHeat={value:.12};

/** The same radial surface is sampled by rendering, collisions and excavation. */
export function volcanicRise(dir:Vector3,radius:number):number {
  if(dir.dot(calderaUp)<.986)return 0;
  const x=dir.dot(calderaEast)*radius,z=dir.dot(calderaNorth)*radius;
  const angle=Math.atan2(z,x), r=Math.hypot(x,z);
  const skirt=290+17*Math.sin(angle*3+.8)+12*Math.cos(angle*5);
  if(r>=skirt)return 0;
  const lip=71+5*Math.sin(angle*3)+6*Math.cos(angle*2+.9);
  const wrappedAngle=Math.atan2(Math.sin(angle+.49),Math.cos(angle+.49));
  const notch=Math.exp(-Math.pow(wrappedAngle/.35,2));
  const rim=161+9*Math.cos(angle*5+.4)-23*notch;
  if(r<lip)return 79+(rim-79)*MathUtils.smoothstep(r/lip,.21,1);
  const slope=(r-lip)/(skirt-lip), channel=Math.pow(.5+.5*Math.cos(angle*11+.7*Math.sin(angle*5)+slope*3.1),2);
  // The established western mountain pass runs beside the cone. Its old tunnel
  // exit opens into this saddle and must remain accessible to saved excavations.
  const saddle=1-MathUtils.smoothstep(-x,87,148);
  return (rim*(1-slope)**1.45-13*channel*Math.sin(slope*Math.PI)**1.5)*saddle;
}
