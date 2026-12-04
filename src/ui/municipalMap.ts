import { Vector3 } from 'three';
import type { CityId } from '../types';
import { getRegionDef, placeOnSphere } from '../world/planet';
import type { SuburbanDistrict } from '../world/suburbs';

type Point = [number,number];
type Line = [number,number,number,number];
type Survey = { bridges: Vector3[][]; parks: Vector3[] };

/** Stable features on the municipal plan stay visible even when their region is streamed out. */
export class MunicipalMap {
  private readonly districts = new Map<CityId,Survey>();
  constructor(suburbs:SuburbanDistrict[]) {
    for (const district of suburbs) {
      const frame=getRegionDef(district.regionId).frame;
      const onMap=([x,z]:Point)=>{
        const point=new Vector3();placeOnSphere(frame,x,0,z,point);return point;
      };
      this.districts.set(district.regionId,{
        bridges:district.roads.filter(road=>road.bridge).map(road=>road.points.map(onMap)),
        parks:district.parks.map(onMap),
      });
    }
  }

  project(city:CityId,ground:Vector3,range:number,project:(p:Vector3)=>Point) {
    const bridges:Line[]=[], parks:Point[]=[];
    const district=this.districts.get(city);
    if (district) {
      const limit=(range+20)**2;
      for (const span of district.bridges) for(let i=1;i<span.length;i++){
        if(span[i].distanceToSquared(ground)>limit && span[i-1].distanceToSquared(ground)>limit) continue;
        bridges.push([...project(span[i-1]),...project(span[i])]);
      }
      for(const p of district.parks) if(p.distanceToSquared(ground)<limit) parks.push(project(p));
    }
    return {bridges,parks};
  }
}
