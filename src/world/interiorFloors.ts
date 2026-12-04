import * as THREE from 'three';
import type { DestructibleSystem } from './destructibles';
import { placeOnSphere, type RegionDef } from './planet';

const shelfCube = new THREE.BoxGeometry();
const shelfPaint = new THREE.MeshStandardMaterial({ roughness: .82 });

function fitBookcase(group: THREE.Object3D): void {
  const primitive = group.children[0] as THREE.Mesh;
  primitive.removeFromParent();
  primitive.geometry.dispose();
  const volumes: Array<[number,number,number,number,number,number,number]> = [];
  const timber = 0x705741, margin = 1.05;
  for (const x of [-margin,margin]) volumes.push([x,0,0,.065,1.88,.38,timber]);
  const jackets = [0x965754,0x576574,0x637060,0xb49765,0x647e87,0xc5b7a1,0x6e5650];
  for (let row=0;row<5;row++) {
    const y = -.9 + .45*row;
    volumes.push([0,y,0,2.1,.055,.39,timber]);
    if(row===4) break;
    for(let i=0;i<18;i++) {
      if((i+row*3)%13===0) continue;
      const h=.25+((i*7+row*5)%10)*.013;
      volumes.push([-.96+i*.11,y+.03+h/2,.03,.065+(i%3)*.012,h,.22+(i%4)*.02,jackets[(i*3+row)%jackets.length]]);
    }
  }
  const books = new THREE.InstancedMesh(shelfCube,shelfPaint,volumes.length);
  const part = new THREE.Object3D(), color = new THREE.Color();
  volumes.forEach(([x,y,z,w,h,d,tint],i)=>{
    part.position.set(x,y,z); part.scale.set(w,h,d); part.updateMatrix();
    books.setMatrixAt(i,part.matrix); books.setColorAt(i,color.setHex(tint));
  });
  books.castShadow = books.receiveShadow = true;
  group.add(books);
}

/** Use a common tangent plane per building so neighboring slabs share their edges. */
export function addInteriorFloors(world: DestructibleSystem, region: RegionDef, id: string,
  x: number, base: number, z: number, width: number, depth: number, height: number, material: THREE.Material): void {
  const spacing = id === 'torre_norte' ? 4.8 : 3.9;
  const thickness = .24;
  const cols = Math.ceil(width / 8);
  const rows = Math.ceil(depth / 8);
  const cellX = (width-.66) / cols, cellZ = (depth-.66) / rows;
  const origin = new THREE.Vector3(), rotation = new THREE.Quaternion();
  placeOnSphere(region.frame,x,base,z,origin,rotation);
  const position = new THREE.Vector3();
  const addPiece = (key: string, px: number, py: number, pz: number, w: number, h: number, d: number, wood = false) => {
    position.set(px,py,pz).applyQuaternion(rotation).add(origin);
    world.addWallModuleOnFrame(region.frame,region.id,key,region.cityId,0,0,0,w,h,d,0xb2aca2,
      wood ? 'light_wood' : 'reinforced_concrete',material,{position,quaternion:rotation});
    return world.items.get(key)!;
  };
  for (let storey = 1; storey*spacing < height-1.6; storey++) {
    for (let col = 0; col < cols; col++) for (let row = 0; row < rows; row++) {
      if (col === cols-1 && row === rows-1) continue; // open service shaft
      const cx=(col+.5-cols/2)*cellX, cz=(row+.5-rows/2)*cellZ;
      const floorId = `${id}_floor_${storey}_${col}_${row}`;
      const slab = addPiece(floorId,cx,storey*spacing-thickness/2,cz,cellX,thickness,cellZ);
      if (col<cols-1 && row<rows-1) {
        const pier = addPiece(`${id}_pier_${storey}_${col}_${row}`,cx+cellX/2-.16,
          (storey-.5)*spacing-thickness/2,cz+cellZ/2-.16,.48,spacing-thickness,.48);
        pier.mesh.userData.carriedPieces = [floorId,`${id}_pier_${storey+1}_${col}_${row}`];
      }
      if (id === 'central_pasaje_libreria' && col === 0 && row === 1) {
        const key = `${id}_estante_${storey}`;
        const shelf = addPiece(key,cx,storey*spacing+.94,cz+cellZ*.33,2.17,1.88,.39,true);
        fitBookcase(shelf.mesh);
        slab.mesh.userData.carriedPieces = [key];
      }
    }
  }
  if (id === 'central_pasaje_libreria') {
    for (const sign of [-1,1]) {
      fitBookcase(addPiece(`${id}_estante_pb_${sign}`,sign*width*.24,.94,depth*.28,2.17,1.88,.39,true).mesh);
    }
  }
}
