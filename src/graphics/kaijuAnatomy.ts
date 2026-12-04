import * as T from 'three';
import type { CrossSection, KaijuSpecies } from './colossusForms';
import { sailHeights, sailRoots } from './colossusForms';

type Surface = T.MeshStandardMaterial;
export type Form = (parent: T.Group, surface: Surface, rings: readonly CrossSection[], sides?: number, steps?: number) => T.Mesh;
export type KaijuHide = {skin: Surface; dark: Surface; plate: Surface; edge: Surface; under: Surface; mouth: Surface; eye: Surface; pupil: Surface};

export function buildKaijuHead(body: T.Group, species: KaijuSpecies, hide: KaijuHide, form: Form) {
  const helmet = species === 'quebrantacumbres', polar = species === 'dorsal', lagoon = species === 'nacar';
  const skull = new T.Group();
  skull.position.set(0,17.55,1.50);
  body.add(skull);
  const jaw = new T.Group();
  skull.name='Cráneo';jaw.name='Mandíbula';
  const eyes: T.Group[]=[];
  jaw.position.set(0,1.04,1.20);
  skull.add(jaw);
  const snout = polar ? 8.25 : lagoon ? 6.98 : helmet ? 4.80 : 6.20;
  const girth = helmet ? 1.16 : polar ? .80 : 1;
  form(skull,hide.skin,[[0,.10,-1.05,1.7,1.42],[0,1,-.35,2.18,1.88],[0,2.12,1.02,2.63,2.0],
    [0,2.56,2.42,2.48,1.53],[0,2.29,3.52,1.80*girth,1.03],[0,2.22,snout-1.43,1.32*girth,.71],
    [0,2.33,snout-.68,1.48*girth,.78],[0,2.22,snout-.16,1.25*girth,.59],[0,2.12,snout+.13,.66*girth,.35],
    [0,2.06,snout+.22,.21*girth,.13]],24);
  // Hinge at the rear of the mandible. Gum lines and teeth follow each side of the jaw.
  form(jaw,hide.under,[[0,.0,-1.25,1.33,.57],[0,.1,-.46,1.90,.80],[0,-.09,.62,1.95,.70],
    [0,-.18,2.05,1.48*girth,.46],[0,.00,snout-2.05,1.28*girth,.35],
    [0,.09,snout-1.36,1.04*girth,.25],[0,.22,snout-1.02,.49,.15]],20);
  form(jaw,hide.mouth,[[0,.35,-.66,1.17,.29],[0,.46,.55,1.69,.31],[0,.21,2.26,1.34*girth,.22],
    [0,.37,snout-1.60,1.12*girth,.13],[0,.39,snout-1.10,.49,.05]],16);
  for (const s of [-1,1]) {
    // The cheek sweeps behind a recessed socket. The brow protects the eye from above.
    form(skull,hide.plate,[[s*1.48,1.92,-.85,.57,.63],[s*2.32,1.87,.30,.72,.81],
      [s*2.36,1.40,1.67,.55,.65],[s*1.73,1.21,2.67,.25,.32]],13);
    form(skull,hide.dark,[[s*2.09,2.70,1.47,.30,.52],[s*2.23,2.73,2.12,.47,.51],[s*1.98,2.56,2.83,.29,.27]],14);
    const eye=new T.Group();
    eye.name='Ojo '+s; eye.position.set(s*2.50,2.74,2.23);skull.add(eye);eyes.push(eye);
    form(eye,hide.eye,[[s*2.32,2.70,1.92,.21,.24],[s*2.54,2.75,2.20,.34,.32],[s*2.35,2.67,2.58,.22,.20]],18).position.sub(eye.position);
    form(eye,hide.pupil,[[s*2.65,2.56,2.38,.045,.04],[s*2.77,2.73,2.42,.065,.075],[s*2.68,2.93,2.37,.028,.03]],10).position.sub(eye.position);
    form(skull,hide.skin,[[s*2.38,2.72,1.87,.13,.12],[s*2.67,2.99,2.13,.13,.16],
      [s*2.62,2.93,2.39,.09,.13],[s*2.33,2.71,2.65,.045,.06]],12);
    for(let i=0;i<4;i++) {
      const z=2.73+i*(snout-3.14)/4,x=s*(1.94-i*.17)*girth;
      form(skull,hide.plate,[[x*.84,2.38,z-.28,.09,.09],[x,2.29,z,.19,.18],
        [x*.96,2.03,z+.19,.12,.14],[x*.91,1.93,z+.20,.042,.04]],10,2);
    }
    form(skull,hide.plate,[[s*1.19,3.42,-.75,.46,.50],[s*2.07,3.63,.62,.66,.56],
      [s*2.28,3.29,1.84,.53,.34],[s*1.79,2.89,3.03,.28,.24],[s*1.37,2.66,3.62,.09,.09]],15);
    form(skull,hide.dark,[[s*1.09*girth,2.79,snout-.77,.19,.13],[s*1.31*girth,2.79,snout-.54,.27,.18],
      [s*1.22*girth,2.73,snout-.29,.13,.10]],12);
    const teeth = helmet ? 7 : 12;
    for (let i=0; i<teeth; i++) {
      const t=i/(teeth-1), z=2.67+t*(snout-2.85), x=s*(1.65+(1.10*girth-1.65)*t);
      const h=(i%3===0?.65:.41)*(1-.25*t);
      form(skull,hide.edge,[[x,1.78,z,.15,.17],[x+s*.04,1.62,z,.13,.13],[x-s*.045,1.72-h,z+.08,.024,.024]],8,2);
      if(!helmet && i%2===0) form(jaw,hide.edge,[[x*.83,.37,z-1.34,.12,.13],
        [x*.82,.51,z-1.37,.10,.11],[x*.78,.76,z-1.29,.02,.02]],8,2);
    }
    if (helmet) {
      form(skull,hide.plate,[[s*.94,1.85,-.67,1.05,1.02],[s*2.48,2.86,-1.74,1.47,1.02],
        [s*3.83,4.05,-2.63,1.47,.70],[s*4.28,4.73,-3.02,.34,.24]],16);
      form(skull,hide.edge,[[s*1.78,3.36,.85,.78,.69],[s*2.26,4.10,2.11,.66,.60],
        [s*2.63,4.63,3.85,.42,.41],[s*2.46,4.94,5.53,.17,.16],[s*2.15,5.0,6.32,.025,.025]],15);
      for(let i=0;i<5;i++) form(skull,hide.plate,[[s*(1.4+i*.61),3.6+i*.16,-2,.45,.34],
        [s*(1.52+i*.63),4.42+i*.18,-2.72,.41,.31],[s*(1.63+i*.69),5.37+i*.11,-3.44,.025,.035]],10);
    } else if (lagoon) {
      for(let i=0;i<4;i++) {
        form(skull,hide.plate,[[s*1.99,1.0+i*.55,-.40,.40,.51],
          [s*(3.35+i*.12),1.08+i*.83,-1.52,.37,.60],[s*(4.32+i*.11),1.25+i*1.05,-2.68,.045,.055]],12);
        form(skull,hide.under,[[s*2.15,1.13+i*.55,-.06,.12,.13],
          [s*(3.37+i*.12),1.19+i*.83,-1.00,.12,.13],[s*(4.19+i*.11),1.30+i*1.05,-2.40,.025,.03]],9);
      }
    } else {
      form(skull,hide.plate,[[s*1.35,3.46,.05,.57,.63],[s*1.85,3.98,-.64,.54,.51],
        [s*2.36,4.27,-1.65,.30,.28],[s*2.80,4.55,-2.82,.03,.03]],13);
    }
    // Slack skin at the hinge and tensile bands at the side of the neck.
    form(body,hide.dark,[[s*3.42,14.17,.58,.40,.45],[s*2.55,15.48,1.17,.44,.49],
      [s*2.00,16.73,1.94,.31,.39],[s*1.55,17.45,2.12,.16,.19],[s*1.30,17.65,1.94,.05,.06]],13);
  }
  if (helmet) form(skull,hide.edge,[[0,2.78,snout-.81,.59,.55],[0,2.81,snout-.12,.65,.48],
    [0,2.31,snout+.75,.38,.32],[0,1.82,snout+.76,.06,.07]],14);
  const breath = new T.Object3D();
  breath.position.set(0,1.55,snout+.25);
  skull.add(breath);
  return {skull,jaw,breath,eyes,restPitch:0};
}

export function buildKaijuBack(body: T.Group,species: KaijuSpecies,hide: KaijuHide,form: Form) {
  const polar = species === 'dorsal', helmet = species === 'quebrantacumbres';
  if (polar) {
    for(let i=1;i<sailRoots.length-1;i++) for(const side of [-1,1]) {
      const [y,z]=sailRoots[i],h=sailHeights[i];
      form(body,hide.plate,[[side*.60,y,z+.16,.17,.19],[side*.43,y+.25,z+.20-h*.30,.13,.15],
        [side*.23,y+.40,z+.20-h*.67,.11,.12],[side*.06,y+.14+h*.10,z+.20-h,.045,.055]],10);
    }
    return;
  }
  // Laterally flattened plates grow from the spinal ridge and taper into a swept trailing edge.
  for (let i=0;i<9;i++) {
    const t=i/8, y=6.60+11.75*t, z=-3.04+Math.max(0,t-.49)*6.35;
    const h=(helmet ? 1.70 : 2.93)*(.52+.48*Math.sin(Math.PI*t));
    form(body,hide.plate,[[0,y,z,.50,.78],[0,y+.38,z-.49,.68,.97],
      [0,y+h*.47,z-h*.43,.43,.87],[0,y+h*.83,z-h*.82,.18,.47],
      [0,y+h,z-h*1.08,.025,.045]],12);
  }
  for (const s of [-1,1]) for(let i=0;i<5;i++) {
    const y=8.14+i*1.72, x=s*(3.02+Math.sin(i*1.34)*.17);
    form(body,hide.plate,[[x,y,-.96,.50,.67],[x+s*.76,y+.30,-1.29,.56,.77],
      [x+s*1.25,y+.71,-2.15,.28,.43],[x+s*1.54,y+1.03,-2.82,.03,.04]],12);
  }
}
