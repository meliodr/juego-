import { MeshStandardMaterial, Vector3 } from 'three';
import type { CityId, ColossusSave, SharedPhysicsProp } from '../types';
import { getRegionDef, placeOnSphere } from '../world/planet';
import type { EnemySystem, EnemyUnit } from './enemies';
import type { DestructibleSystem } from '../world/destructibles';
import type { KaijuSpecies } from '../graphics/colossusForms';

type Kind = ColossusSave['kind'];
const originalCity: Record<Kind, CityId> = { kaiju: 'central', siege_mech: 'nova_austral' };
type Variant = {
  name: string; hp: number; rockName: string; rockColor: number;
  colors: Map<number, number>; glow: number;
  species?: KaijuSpecies;
};
const nacar: Variant = {
  name: 'Nácar de la Laguna', species:'nacar', hp: 490, rockName: 'Roca de la playa', rockColor: 0xb79477,
  colors: new Map([[0x637b66, 0x378787], [0x344c43, 0x1b4b54], [0x839f89, 0xcd766a],
    [0xc2c09d, 0xf3ddbc], [0x71dec1, 0xa4f3ef], [0x9a9673, 0xb6c4aa]]), glow: 0x72e0dd,
};
const centinela: Variant = {
  name: 'Centinela de Lumbre', hp: 408, rockName: 'Bloque de pórfido', rockColor: 0x84716f,
  colors: new Map([[0x7b929b, 0xa75c41], [0x39454d, 0x323c47], [0xe1aa60, 0xd3875d],
    [0xc9d1cd, 0xc2cacc], [0xffb25a, 0x8fe6ff], [0x8e5341, 0x465867]]), glow: 0x64c7ee,
};
const quebrantacumbres: Variant = {
  name:'Quebrantacumbres de Forja', species:'quebrantacumbres', hp:535, rockName:'Bloque de escoria', rockColor:0x736658,
  colors:new Map([[0x637b66,0x8c5844],[0x344c43,0x503d35],[0x839f89,0xa36f50],
    [0xc2c09d,0xd4b886],[0x9a9673,0xa7856a]]), glow:0xe6a257,
};
const dorsal: Variant = {
  name:'Dorsal de la Escarcha', species:'dorsal', hp:475, rockName:'Bloque de gneis', rockColor:0x909ba1,
  colors:new Map([[0x637b66,0x677f89],[0x344c43,0x384c58],[0x839f89,0x7c91a4],
    [0xc2c09d,0xd5dbd0],[0x9a9673,0x96acb1]]), glow:0x8ddeda,
};

type Encounter = [kind:Kind,city:CityId,x:number,z:number,entryX:number,entryZ:number,variant?:Variant];
const layouts: Encounter[] = [
  ['kaiju','central',209,78,277,111],
  ['siege_mech','nova_austral',-174,-44,-179,10],
  ['kaiju','costa_ambar',185,148,167,209,nacar],
  ['siege_mech','altos_de_lumbre',199,-101,239,-147,centinela],
  ['kaiju','forja_sur',-148,118,-184,161,quebrantacumbres],
  ['kaiju','vertice_norte',-51,-141,-76,-196,dorsal],
];
export const hasColossusSite = (kind:Kind,city:unknown) => layouts.some(site=>site[0]===kind && site[1]===city);
type Site = {
  kind: Kind; city: CityId; id: string; spawn: Vector3; entry: Vector3;
  rocks: SharedPhysicsProp[]; variant?: Variant; unit?: EnemyUnit; saved?: ColossusSave;
};

export class CityColossi {
  readonly sites: Site[];

  constructor(private enemies: EnemySystem, private props: DestructibleSystem) {
    const makeSite = (kind: Kind, city: CityId, x: number, z: number, entryX: number, entryZ: number, variant?: Variant): Site => {
      const frame = getRegionDef(city).frame, spawn = new Vector3(), entry = new Vector3();
      placeOnSphere(frame, x, .03, z, spawn);
      placeOnSphere(frame, entryX, .24, entryZ, entry);
      const rocks = [[2, -1.3], [-7, 3], [7, 8], [12, -6], [-12, -10], [-19, 3]].map(([dx,dz], i) => {
        const size = .94 + (i * 3 % 5) * .1;
        return props.addSharedPropOnFrame(frame, city, {
          id: `boulder_${city}_${i}`, label: variant?.rockName ?? (city === 'central' ? 'Bloque de granito' : 'Bloque de basalto'),
          kind: 'boulder', cityId: city, lx: entryX + dx, lz: entryZ + dz, lyOffset: .02,
          mass: size * 1.35, size: [size * 1.45, size * 1.18, size * 1.56],
          colorHex: variant?.rockColor ?? (city === 'central' ? 0x827d77 : 0x5e6666), permanent: true, surface: 'concrete',
        });
      });
      const id = originalCity[kind] === city ? 'titan_' + kind : `titan_${kind}_${city}`;
      return {kind, city, id, spawn, entry, rocks, variant};
    };
    this.sites = layouts.map(layout=>makeSite(...layout));
  }

  private spawn(site: Site): EnemyUnit {
    const unit = this.enemies.spawnEnemy(site.id, site.city, site.kind, site.spawn.clone(), site.id, site.variant?.species);
    const variant = site.variant;
    if (variant && unit.colossus) {
      unit.name = variant.name;
      unit.hp = unit.maxHp = variant.hp;
      unit.coreMat.color.setHex(variant.glow);
      unit.colossus.idleEmissive = variant.glow;
      unit.coreMat.emissive.setHex(variant.glow);
      for (const material of unit.colossus.materials) {
        if (!(material instanceof MeshStandardMaterial)) continue;
        const tone = variant.colors.get(material.color.getHex());
        if (tone !== undefined) material.color.setHex(tone);
        if (material.emissive.getHex() !== 0 && !material.userData.naturalIris) material.emissive.setHex(variant.glow);
      }
    }
    unit.forward.copy(site.entry).sub(site.spawn).projectOnPlane(unit.up).normalize();
    const saved = site.saved;
    if (saved) this.enemies.restoreColossusHealth(unit, saved.hp, saved.leftHp, saved.rightHp);
    site.unit = unit;
    return unit;
  }

  approach(player: Vector3, allowNew: boolean, reservedCity?: CityId): void {
    for (const site of this.sites) {
      if (site.city === reservedCity || site.unit || site.saved?.hp === 0 || (!allowNew && !site.saved)) continue;
      const range = site.saved ? 175 : 80;
      if (site.spawn.distanceToSquared(player) < range * range) this.spawn(site);
    }
  }

  private getSite(kind: Kind, city: CityId): Site {
    const site = this.sites.find(candidate => candidate.kind === kind && candidate.city === city);
    if (!site) throw new RangeError(`Sin encuentro de ${kind} en ${city}`);
    return site;
  }

  restart(kind: Kind, city = originalCity[kind]): Site {
    const site = this.getSite(kind, city);
    this.reset(site.city);
    for (const rock of site.rocks) this.props.restoreHomeProp(rock);
    this.spawn(site);
    return site;
  }

  nearby(player: Vector3): EnemyUnit | undefined {
    return this.sites.find(site => site.unit && site.unit.position.distanceToSquared(player) < 175 ** 2)?.unit;
  }

  reset(city?: CityId): void {
    for (const site of this.sites) {
      if (city && city !== site.city) continue;
      this.enemies.removeByActivity(site.id);
      site.unit = undefined;
      site.saved = undefined;
    }
  }

  suspend(kind: Kind, city = originalCity[kind]): void {
    const site = this.getSite(kind, city);
    if (!site.unit) return;
    site.saved = this.record(site);
    this.enemies.removeByActivity(site.id);
    site.unit = undefined;
  }

  private record(site: Site): ColossusSave | undefined {
    const unit = site.unit, arms = unit?.colossus?.arms;
    if (unit && arms) return {kind: site.kind, city: site.city, hp: unit.hp, leftHp: arms.leftArm.hp, rightHp: arms.rightArm.hp};
    return site.saved;
  }

  snapshot(): ColossusSave[] {
    return this.sites.flatMap(site => this.record(site) ?? []);
  }

  restore(records: ColossusSave[] = []): void {
    this.reset();
    for (const site of this.sites) {
      const saved = records.find(record => record.kind === site.kind && (record.city ?? originalCity[record.kind]) === site.city);
      if (saved) site.saved = { ...saved, city: site.city };
    }
  }
}
