import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const breeze = { value: 0 };
let forms: Promise<{ wood: THREE.Mesh; distantWood: THREE.Mesh; near: THREE.Mesh; far: THREE.Mesh }> | undefined;
function brushedByWind(material: THREE.MeshStandardMaterial, broadleaf: boolean) {
  material.onBeforeCompile = shader => {
    shader.uniforms.uBreeze = breeze;
    shader.vertexShader = 'uniform float uBreeze;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      float canopy = smoothstep(1.8, 7.0, position.y);
      float phase = modelMatrix[3].x*.19 + modelMatrix[3].z*.11 + position.z*.44;
      transformed.x += canopy * (.055*sin(uBreeze*1.08+phase) + .016*sin(uBreeze*2.3+position.x));
      transformed.z += canopy * .025*cos(uBreeze*.82+phase+position.y*.4);
    `);
    if (broadleaf) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\n if (!gl_FrontFacing) normal = -normal;');
  };
  material.customProgramCacheKey = () => broadleaf ? 'island-leaves' : 'palm-fronds';
}
function updateBreeze() { breeze.value = performance.now() * .001; }

export function loadStreetTree() {
  if (!forms) {
    const loader = new GLTFLoader();
    const load = (name: string) => loader.loadAsync('./assets/arbolado/' + name + '.glb').then(g => g.scene.children[0] as THREE.Mesh);
    forms = Promise.all([load('ramaje'), load('ramaje-parque'), load('copa'), load('copa-distante')]).then(([wood, distantWood, near, far]) => {
      const bark = wood.material as THREE.MeshStandardMaterial;
      bark.side = THREE.FrontSide;
      bark.alphaTest = 0;
      distantWood.material = bark;
      const leaf = near.material as THREE.MeshStandardMaterial;
      leaf.alphaTest = .34;
      leaf.map!.anisotropy = 4;
      brushedByWind(leaf, true);
      far.material = leaf;
      return { wood, distantWood, near, far };
    });
  }
  return forms;
}

export function addScannedCrown(group: THREE.Group, fallback: THREE.Object3D[], yaw: number, scale: number) {
  if (typeof document === 'undefined' || typeof document.createElementNS !== 'function') return;
  void loadStreetTree().then(template => {
    const root = new THREE.Group();
    root.name = 'arbol-isla';
    root.rotation.y = yaw;
    root.scale.set(scale * (1 + Math.sin(yaw) * .095), scale * (1 + Math.cos(yaw) * .042), scale);
    const tree = new THREE.LOD();
    for (const [branches, leaves, distance] of [[template.wood, template.near, 0], [template.distantWood, template.far, 60]] as const) {
      const wood = branches.clone();
      wood.castShadow = wood.receiveShadow = true;
      const crown = leaves.clone();
      crown.castShadow = crown.receiveShadow = true;
      crown.onBeforeRender = updateBreeze;
      tree.addLevel(new THREE.Group().add(wood, crown), distance, .1);
    }
    root.add(tree);
    group.remove(...fallback);
    group.add(root);
  }).catch(() => { /* Keep the local tree when the scan is unavailable. */ });
}

let palmBranches: THREE.BufferGeometry | undefined;
const palmLeaf = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .91, side: THREE.DoubleSide });
brushedByWind(palmLeaf, false);
export function addPalmFronds(group: THREE.Group, scale: number, yaw: number) {
  if (!palmBranches) {
    const v: number[] = [], colors: number[] = [], ind: number[] = [];
    const tones = [0x53633d,0x536d3a,0x687d40,0x758347,0x8c8046].map(c=>new THREE.Color(c));
    const pt = (p: THREE.Vector3, c: THREE.Color) => {v.push(p.x,p.y,p.z); colors.push(c.r,c.g,c.b);};
    for (let f=0; f<16; f++) {
      const angle = f*2.39996, forward = new THREE.Vector3(Math.sin(angle),0,Math.cos(angle));
      const right = new THREE.Vector3(forward.z,0,-forward.x);
      const ring=f%3, extent=2.45+.35*ring;
      const curve = (t: number) => {
        const p=forward.clone().multiplyScalar(extent*t);
        p.y = 7.13 + (1.48+.35*ring)*Math.sin(t*Math.PI*.88) - (.75-.47*ring)*t*t;
        return p;
      };
      const tint=tones[f%5];
      for(let j=0;j<17;j++){
        const t=j/17, base=curve(t), end=curve((j+1)/17), w=.036*(1-t)+.007;
        let i=v.length/3;pt(base.clone().addScaledVector(right,w),tint);pt(base.clone().addScaledVector(right,-w),tint);pt(end,tint);ind.push(i,i+1,i+2);
        if(j===0)continue;
        for(const side of [-1,1]){
          const reach=(.17+.49*Math.sin(Math.pow(t,.75)*Math.PI))*(1+.1*Math.sin(f*5+j));
          const mid=base.clone().addScaledVector(right,side*reach*.55).addScaledVector(forward,.095);
          const tip=base.clone().addScaledVector(right,side*reach).addScaledVector(forward,.18+t*.11);
          tip.y-=reach*.57;mid.y-=reach*.15;
          const w=.035+.02*Math.sin(t*Math.PI);i=v.length/3;
          pt(base,tint);pt(mid.clone().addScaledVector(forward,w),tint);
          pt(mid.clone().addScaledVector(forward,-w),tint);pt(tip,tint);
          ind.push(i,i+1,i+2,i+1,i+3,i+2);
        }
      }
    }
    palmBranches = new THREE.BufferGeometry();
    palmBranches.setAttribute('position',new THREE.Float32BufferAttribute(v,3));
    palmBranches.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    palmBranches.setIndex(ind);palmBranches.computeVertexNormals();
  }
  const fronds = new THREE.Mesh(palmBranches,palmLeaf);
  fronds.name='corona-de-palmera';fronds.rotation.y=yaw;fronds.scale.setScalar(scale);
  fronds.castShadow=fronds.receiveShadow=true;fronds.onBeforeRender=updateBreeze;
  group.add(fronds);
}
