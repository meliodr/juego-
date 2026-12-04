import { animateVegetation } from './vegetationWind';
import { addScannedCrown } from './streetCanopy';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

let crownMaterial: THREE.MeshStandardMaterial | undefined;
const treeForms: { wood: THREE.BufferGeometry; foliage: THREE.BufferGeometry }[] = [];

function makeLeafSpray() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  // Leaflets follow a central stem. The alpha mask also cuts holes in the shadow.
  for (let row = 0; row < 11; row++) {
    const y = 115 - row * 9;
    const half = Math.sin((row + 1) / 13 * Math.PI) * 45;
    ctx.strokeStyle = '#72744d';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(64, y + 11); ctx.lineTo(65, y - 3); ctx.stroke();
    for (const side of [-1, 1]) {
      const tip = 64 + side * half;
      ctx.beginPath(); ctx.moveTo(64, y + 2); ctx.lineTo(tip, y - 15); ctx.stroke();
      for (let leaf = 0; leaf < 5; leaf++) {
        const t = (leaf + 1) / 5;
        ctx.fillStyle = ['#577747', '#719153', '#89a96b', '#648845'][(row + leaf + (side + 1)) % 4];
        ctx.beginPath();
        ctx.ellipse(64 + (tip - 64) * t, y - 15 * t - 2, 5.6, 3.1, side * -.65, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const material = new THREE.MeshStandardMaterial({
    map, side: THREE.DoubleSide, alphaTest: .32, roughness: .96,
  });
  return animateVegetation(material,'street',.32);
}

function makeTreeForm(variant: number) {
  const wood: THREE.BufferGeometry[] = [];
  const leaves: THREE.BufferGeometry[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const rotation = new THREE.Quaternion();
  function limb(a: THREE.Vector3, b: THREE.Vector3, r1: number, r2: number) {
    const direction = b.clone().sub(a);
    const twig = new THREE.CylinderGeometry(r2, r1, direction.length(), 6, 1, true);
    twig.applyQuaternion(rotation.setFromUnitVectors(up, direction.normalize()));
    const center = a.clone().lerp(b, .5);
    wood.push(twig.translate(center.x, center.y, center.z));
  }
  limb(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 3.55, 0), .33, .2);
  let seed = 420 + variant * 17;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 11; i++) {
    const angle = i * 2.4 + variant * .82;
    const reach = .55 + Math.sin((i + 1) / 13 * Math.PI) * 1.39;
    const fork = new THREE.Vector3(reach * .64 * Math.cos(angle), 3.4 + random() * .94, reach * .64 * Math.sin(angle));
    const tip = new THREE.Vector3(Math.cos(angle) * reach, 4.05 + i * .19 + random() * .32, Math.sin(angle) * reach);
    limb(new THREE.Vector3(0, 2.3 + i * .09, 0), fork, .135, .080);
    limb(fork, tip, .080, .025);
    for (let fan = 0; fan < 23; fan++) {
      const spin = random() * Math.PI * 2;
      const dy = random() * 2 - 1;
      const spread = Math.sqrt(1 - dy * dy);
      const radius = .53 + random() * .62;
      const sprig = new THREE.PlaneGeometry(1.03 + random() * .43, 1.13 + random() * .37);
      sprig.rotateZ((random() - .5) * Math.PI * .72);
      sprig.rotateX((random() - .5) * Math.PI * .85);
      sprig.rotateY(random() * Math.PI * 2);
      sprig.translate(tip.x + Math.cos(spin) * spread * radius, tip.y + dy*.72, tip.z + Math.sin(spin) * spread * radius);
      leaves.push(sprig);
    }
  }
  return {wood: mergeGeometries(wood), foliage: mergeGeometries(leaves)};
}

export function addAvenueTree(group: THREE.Group, bark: THREE.Material, variant: number, scale: number) {
  crownMaterial ??= makeLeafSpray();
  const form = treeForms[variant] ??= makeTreeForm(variant);
  const fallback = [new THREE.Mesh(form.wood, bark), new THREE.Mesh(form.foliage, crownMaterial)];
  for (const mesh of fallback) {
    mesh.scale.setScalar(scale);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  addScannedCrown(group, fallback, variant * 2.39996 + group.position.x * .79 + group.position.y * .41, scale);
}

let oliveLeaves: THREE.MeshStandardMaterial | undefined;
/** Low, spreading branches and silver-green leaves distinguish the planted courtyard olives. */
export function addOliveTree(group: THREE.Group,bark: THREE.Material,variant:number) {
  crownMaterial ??= makeLeafSpray();
  if(!oliveLeaves){
    oliveLeaves=animateVegetation(crownMaterial.clone(),'street',.23);
    oliveLeaves.color.setHex(0xbbceab);
  }
  const form=treeForms[variant] ??= makeTreeForm(variant);
  for(const [geometry,material] of [[form.wood,bark],[form.foliage,oliveLeaves]] as const){
    const mesh=new THREE.Mesh(geometry,material);
    mesh.scale.set(1.15,.81,1.15);
    mesh.castShadow=mesh.receiveShadow=true;group.add(mesh);
  }
}

let palmForm: THREE.BufferGeometry | undefined;
let palmFronds: THREE.MeshStandardMaterial | undefined;
export function addCoastalFronds(group: THREE.Group, scale: number, variant: number) {
  if (!palmFronds) {
    const canvas=document.createElement('canvas');canvas.width=256;canvas.height=128;
    const c=canvas.getContext('2d')!;
    c.strokeStyle='#9a994e';c.lineWidth=3;c.beginPath();c.moveTo(0,64);c.lineTo(256,64);c.stroke();
    for(let i=0;i<29;i++)for(const side of [-1,1]){
      const x=i*8.2, width=14+42*Math.sin((i+2)/32*Math.PI);
      c.fillStyle=['#608144','#839b55','#447649'][(i+(side+1))%3];
      c.beginPath();c.moveTo(x,65);c.quadraticCurveTo(x+13,64+side*width*.55,x+32,64+side*width);
      c.quadraticCurveTo(x+17,64+side*width*.34,x+6,64);c.fill();
    }
    const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=4;
    palmFronds=animateVegetation(new THREE.MeshStandardMaterial({map,alphaTest:.26,side:THREE.DoubleSide,roughness:.91}),'frond',.46);
  }
  if(!palmForm) {
    const p:number[]=[],uv:number[]=[],idx:number[]=[];
    for(let branch=0;branch<15;branch++){
      const start=p.length/3, a=branch*2.39996, reach=2.95+(branch%4)*.32;
      for(let i=0;i<=8;i++){
        const t=i/8,wide=.10+.92*Math.sin(Math.PI*t)**.66;
        const r=t*reach, h=7.07+Math.sin(Math.PI*t)*1.37-t*t*(.8+(branch%3)*.53);
        for(const s of [-1,1]){
          p.push(Math.cos(a)*r-Math.sin(a)*s*wide,h-wide*.13,Math.sin(a)*r+Math.cos(a)*s*wide);
          uv.push(t,(s+1)/2);
        }
        if(i){const k=start+2*i;idx.push(k-2,k-1,k,k,k-1,k+1);}
      }
    }
    palmForm=new THREE.BufferGeometry();palmForm.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
    palmForm.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));palmForm.setIndex(idx);palmForm.computeVertexNormals();
  }
  const crown=new THREE.Mesh(palmForm,palmFronds);
  crown.rotation.y=variant*.83; crown.scale.setScalar(scale);crown.castShadow=crown.receiveShadow=true;group.add(crown);
}
