import { Group, MathUtils } from 'three';
import type { ColossusRig } from './colossus';
import type { KaijuSpecies } from '../graphics/colossusForms';

const tau=2*Math.PI;
const gait = {
  saurio: { reach:1.04,lift:.74,breath:1.42,sweep:1.02 },
  nacar: { reach:1.14,lift:.74,breath:1.69,sweep:1.34 },
  quebrantacumbres: { reach:.90,lift:.94,breath:1.12,sweep:.78 },
  dorsal: { reach:1.27,lift:.66,breath:1.58,sweep:1.54 },
};

export function createKaijuMotion(species:KaijuSpecies,hip:Group,knees:Group[],feet:Group[]) {
  hip.name='Tórax';
  return {hip,knees,feet,timing:gait[species],pitch:hip.rotation.x,age:0,cycle:0,weight:0,
    yaw:0,gaze:0,release:0,attackCount:0,blinkAt:3.2+hip.rotation.x};
}
export type KaijuMotion=ReturnType<typeof createKaijuMotion>;

const upperLength=Math.hypot(2.71,.88), shinLength=Math.hypot(3.93,1.31);
const upperRest=Math.atan2(.88,2.71),shinRest=Math.atan2(-1.31,3.93);
const stance=.62;

// Solve the two bones to place the ankle. The long toes stay level throughout the planted phase.
function plantFoot(leg:Group,knee:Group,foot:Group,travel:number,lift:number,toePitch:number) {
  const z=-.43+travel, down=6.64-lift;
  const distance=MathUtils.clamp(Math.hypot(z,down),.1,upperLength+shinLength-.001);
  const upperAngle=Math.atan2(z,down)+Math.acos(MathUtils.clamp(
    (upperLength**2+distance**2-shinLength**2)/(2*upperLength*distance),-1,1));
  const shinAngle=Math.atan2(z-upperLength*Math.sin(upperAngle),down-upperLength*Math.cos(upperAngle));
  leg.rotation.x=upperRest-upperAngle;
  knee.rotation.x=shinRest-shinAngle-leg.rotation.x;
  foot.rotation.x=toePitch-leg.rotation.x-knee.rotation.x;
}

export function animateKaiju(rig:ColossusRig,m:KaijuMotion,head:NonNullable<ColossusRig['head']>,
  dt:number,speed:number,windup:number,yaw:number,pitch:number,held:boolean) {
  m.age+=dt;
  m.weight=held ? 0 : MathUtils.damp(m.weight,Math.min(1,speed/2.8),7,dt);
  // Half a stride in model units is traversed during each planted phase.
  m.cycle=(m.cycle+Math.max(0,speed)*dt*stance/(2*m.timing.reach*rig.skeleton.scale.x))%1;
  m.yaw=MathUtils.damp(m.yaw,MathUtils.clamp(yaw,-.51,.51),3.5,dt);
  m.gaze=MathUtils.damp(m.gaze,MathUtils.clamp(pitch,-.32,.35),2.6,dt);
  if(rig.attackCount!==m.attackCount) {m.release=1;m.attackCount=rig.attackCount;}
  else m.release=MathUtils.damp(m.release,0,5.1,dt);
  const cycle=tau*m.cycle, charge=MathUtils.smoothstep(windup,0,1);
  const stomp=rig.lastAttack==='stomp',breath=Math.sin(m.age*m.timing.breath),w=m.weight;
  const settle=m.release,shift=Math.sin(cycle)*w;
  for(let i=0;i<rig.legs.length;i++){
    const step=(m.cycle+i*.5)%1, swing=Math.max(0,(step-stance)/(1-stance));
    const arch=Math.sin(Math.PI*swing);
    const traverse=step<stance ? 1-2*step/stance : 2*MathUtils.smootherstep(swing,0,1)-1;
    const stompLift=i===1&&stomp&&!held ? charge*1.34 : 0;
    plantFoot(rig.legs[i],m.knees[i],m.feet[i],m.timing.reach*traverse*w,
      m.timing.lift*arch**1.45*w+stompLift,-.15*Math.sin(tau*swing)*w);
  }
  m.hip.position.set(-shift*.31-(stomp?.25*charge:0),8.05+.11*breath-.21*w*Math.cos(cycle*2)-.39*settle,0);
  m.hip.scale.set(1+(.015+.014*breath)+.025*charge,1,1+.024*breath+.028*charge);
  m.hip.rotation.set(m.pitch+.025*breath+.025*w*Math.cos(cycle*2)+(stomp?-.11:-.07)*charge+.12*settle,
    .060*shift,.043*shift+(stomp?.05*charge:0));
  head.skull.rotation.set(head.restPitch+m.gaze+.033*Math.sin(m.age*.89)-.10*charge+.055*settle,
    m.yaw+.058*Math.sin(m.age*.69)-.032*shift,.034*Math.sin(m.age*.61)-.030*shift);
  head.jaw.rotation.x=.034+.047*(.5+.5*breath)+(stomp?.22:.48)*charge+.24*settle;
  if(m.age>m.blinkAt+.25) m.blinkAt+=4.3+.8*Math.sin(m.age*1.18);
  const blink=MathUtils.clamp((m.age-m.blinkAt)/.24,0,1);
  for(const eye of head.eyes)eye.scale.y=1-.96*Math.sin(Math.PI*blink)**2;
  for(let i=0;i<2;i++){
    const arm=i===0?rig.arms.leftArm:rig.arms.rightArm;
    if(!arm.attached)continue;
    const opposite=i===0?1:-1;
    arm.joint.rotation.set(opposite*shift*.17-.04*breath+charge*(stomp?.37:-.55)+settle*.13,
      opposite*.043*w*Math.cos(cycle),opposite*(.02*breath+.05*charge));
  }
  for(let i=0;i<rig.tail.length;i++){
    const t=i/(rig.tail.length-1),wave=m.age*(.98+.19*w)-i*.53;
    rig.tail[i].rotation.set(.028*Math.sin(wave*.79-.8)+.022*w*Math.cos(cycle-i*.46)-.043*settle*(1-t),
      Math.sin(wave)*(.057+.087*t)*m.timing.sweep-shift*.053*(1-t)-m.yaw*.062*(1-t),0);
  }
}
