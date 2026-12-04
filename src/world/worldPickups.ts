import * as THREE from 'three';
import type { CityId, OBBCollider, SharedPhysicsProp, SurfaceType, WorldPickupSave } from '../types';
import { CollisionWorld } from './collision';
import { DestructibleSystem } from './destructibles';
import { getNearestCityAtPos } from './planet';
import { WorldLife } from './worldLife';

export type PickupShape = 'tree' | 'rock' | 'lamp' | 'sign' | 'bench' | 'fence' | 'table';
const names: Record<PickupShape, string> = {
  tree: 'Árbol', rock: 'Roca', lamp: 'Farola', sign: 'Señal', bench: 'Banco', fence: 'Valla', table: 'Mesa',
};
export interface PickupModel {
  shape: PickupShape;
  label?: string;
  visual: THREE.Group;
  base: THREE.Vector3;
  orientation: THREE.Quaternion;
  half: THREE.Vector3;
  centerY: number;
  material: SurfaceType;
  mass: number;
  dispose?: () => void;
}

/** Only objects actually moved by the player become independent rigid bodies. */
export class WorldPickups {
  private readonly nearby: OBBCollider[] = [];
  private readonly local = new THREE.Vector3();
  private readonly closest = new THREE.Vector3();
  private readonly detached = new Map<string, {prop:SharedPhysicsProp; origin:THREE.Vector3}>();
  private streamTimer = 0;

  constructor(private readonly collision: CollisionWorld, private readonly world: WorldLife,
    private readonly structures: DestructibleSystem) {}

  nearest(position: THREE.Vector3, reach: number, requireClearPath=false) {
    this.collision.queryNearInto3D(position.x,position.y,position.z,reach,this.nearby);
    let best: {id:string; label:string; dist:number; prop?:SharedPhysicsProp} | null = null;
    for (const box of this.nearby) {
      const loose=box.id.startsWith('col_prop_lifted_') ? this.detached.get(box.id.slice('col_prop_lifted_'.length))?.prop : undefined;
      const nature = this.world.activePickupKind(box.id);
      const item = !nature && box.id.startsWith('col_') ? this.structures.items.get(box.id.slice(4)) : undefined;
      const shape = nature ?? (item && !item.broken ? item.pickupShape : undefined);
      if (!shape && !loose) continue;
      this.local.copy(position).sub(box.origin).applyQuaternion(box.invQuat);
      this.closest.set(THREE.MathUtils.clamp(this.local.x,box.minX,box.maxX),
        THREE.MathUtils.clamp(this.local.y,box.minY,box.maxY),THREE.MathUtils.clamp(this.local.z,box.minZ,box.maxZ));
      const distance=this.closest.distanceTo(this.local);
      if (distance >= (best?.dist ?? reach)) continue;
      if (requireClearPath && distance>.05) {
        this.closest.applyQuaternion(box.quat).add(box.origin);
        const hit=this.collision.raycastSolid(position,this.closest,[],[box.id]);
        if(hit.colliderId && hit.distance+.05<distance) continue;
      }
      if(loose) best={id:loose.id,label:loose.label+' ('+loose.mass.toFixed(1)+'t)',dist:distance,prop:loose};
      else if(shape) best={id:item?.id??box.id,label:(shape==='tree'?'Arrancar ':'Levantar ')+(item?.pickupLabel??names[shape]).toLowerCase(),dist:distance};
    }
    return best;
  }

  take(id: string, fromSave=false): SharedPhysicsProp | null {
    if (this.detached.has(id)) return null;
    const model = this.world.detachPickup(id,fromSave) ?? this.structures.detachStreetPickup(id,fromSave);
    if (!model) return null;
    const {shape,visual} = model;
    const sideways = shape==='tree' || shape==='lamp' || shape==='sign';
    const half = model.half.clone();
    if (sideways) {
      half.set(model.half.y,model.half.x,model.half.z);
      visual.rotation.z=-Math.PI/2;
      visual.position.x=-model.centerY;
    } else visual.position.y=-model.centerY;
    const root = new THREE.Group();
    root.add(visual);
    root.updateMatrixWorld(true);
    // Find the underside of the actual trunk, seat or uneven stone under each palm.
    const gripWidth=Math.min(.29,half.x*.66);
    const ray=new THREE.Raycaster();
    const contacts = ([-gripWidth,gripWidth] as const).map(x=>{
      ray.set(new THREE.Vector3(x,-half.y-3,0),new THREE.Vector3(0,1,0));
      const hit=ray.intersectObject(root,true)[0];
      return hit?.point.clone() ?? new THREE.Vector3(x,-half.y,0);
    }) as [THREE.Vector3,THREE.Vector3];
    const up=new THREE.Vector3(0,1,0).applyQuaternion(model.orientation);
    const position=model.base.clone().addScaledVector(up,model.centerY);
    root.position.copy(position);
    root.quaternion.copy(model.orientation);
    if(sideways) root.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),Math.PI/2));
    const city = this.structures.items.get(id)?.cityId ?? getNearestCityAtPos(model.base).id;
    const prop = this.structures.registerWorldPickup(id,model.label??names[shape],root,position,half,contacts,model.mass,
      model.material,shape==='tree'?'tree_log':'debris',city,model.dispose);
    this.detached.set(id,{prop,origin:model.base.clone()});
    return prop;
  }

  update(dt: number, player: THREE.Vector3) {
    this.streamTimer-=dt;
    if(this.streamTimer>0) return;
    this.streamTimer=.25;
    for (const {prop} of this.detached.values()) {
      const visible=prop.isHeld || !prop.asleep || prop.position.distanceToSquared(player)<360**2;
      if (visible===prop.mesh.visible) continue;
      prop.mesh.visible=visible;
      if(visible) this.structures.updatePropCollider(prop);
      else this.collision.removeBoxById(prop.colliderId);
    }
  }

  reset(center?: THREE.Vector3, city?: CityId) {
    for (const [id,{prop,origin}] of this.detached) {
      const street=this.structures.items.get(id);
      if(center && street?.cityId!==city && origin.distanceToSquared(center)>330**2 && prop.position.distanceToSquared(center)>330**2) continue;
      this.structures.removePropById(prop.id);
      if(street) this.structures.restoreStreetPickup(street);
      else this.world.restorePickup(id);
      this.detached.delete(id);
    }
  }

  save(): WorldPickupSave[] {
    return Array.from(this.detached,([source,{prop}])=>({
      source,position:prop.position.toArray(),rotation:prop.mesh.quaternion.toArray(),
      velocity:prop.velocity.toArray(),spin:prop.angVel.toArray(),asleep:prop.asleep,held:prop.isHeld,
      thrown:prop.wasThrown && !prop.asleep, hp:prop.hp,
    }));
  }

  load(entries: WorldPickupSave[] | undefined) {
    let held: SharedPhysicsProp | null=null;
    for(const entry of entries ?? []) {
      const prop=this.take(entry.source,true);
      if(!prop) continue;
      prop.position.fromArray(entry.position); prop.mesh.position.copy(prop.position);
      prop.mesh.quaternion.fromArray(entry.rotation).normalize();
      prop.velocity.fromArray(entry.velocity); prop.angVel.fromArray(entry.spin);
      prop.asleep=entry.asleep; prop.hp=THREE.MathUtils.clamp(entry.hp,0,prop.maxHp);
      prop.wasThrown=entry.thrown;
      prop.throwAttackId=entry.thrown ? 'loaded_throw_'+entry.source : undefined;
      if(entry.held && !held) {held=prop; prop.isHeld=true; prop.asleep=false;}
      this.structures.updatePropCollider(prop);
    }
    this.streamTimer=0;
    return held;
  }
}
