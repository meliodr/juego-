import * as T from 'three';
import { applyFrictionLighting } from '../graphics/frictionSheath';
import { PLANET_RADIUS, getPlanetElevation } from './planet';
import { MAX_CRATERS, MAX_TUNNELS, boreHeight, boreLift, boreOffset, boreWidth, craterEdge, terrainDamage, tunnelAxis, type Crater, type Tunnel } from './terrainDamage';
import { makeExcavationStone, shadeExcavation } from '../graphics/excavationStone';

export function attachTerrainDamageMesh(planet: T.Mesh): void {
  let renderer: TerrainDamageMesh | undefined;
  terrainDamage.bindRenderer((craters, tunnels) => {
    if (!renderer && (craters.length || tunnels.length)) renderer = new TerrainDamageMesh(planet);
    renderer?.rebuild(craters, tunnels);
  });
}

// Bound uniforms are evaluated only on the small subset of planet faces touched by damage.
const declarations = `
varying vec3 vCutWorld;
uniform int uCraterCount, uTunnelCount;
uniform float uCraterPhase[${MAX_CRATERS}];
uniform vec4 uCrater[${MAX_CRATERS}], uBoreUp[${MAX_TUNNELS}], uBoreForward[${MAX_TUNNELS}], uBoreSide[${MAX_TUNNELS}];
uniform vec2 uBoreSpan[${MAX_TUNNELS}];
uniform int uFirstCrater, uSkipTunnel;
bool cutAway(vec3 p) {
  vec3 dir = normalize(p);
  for (int i = 0; i < ${MAX_CRATERS}; i++) {
    if (i >= uCraterCount) break;
    if (i < uFirstCrater) continue;
    vec3 up = normalize(uCrater[i].xyz);
    float d = distance(dir * length(uCrater[i].xyz), uCrater[i].xyz) / uCrater[i].w;
    if (d < .72) return true;
    if (d > 1.145) continue;
    vec3 east = normalize(cross(abs(up.y) > .9 ? vec3(1,0,0) : vec3(0,1,0), up));
    float a = atan(dot(dir, cross(up,east)), dot(dir,east)) + uCraterPhase[i];
    // Leave a narrow overlap at the surface rather than exposing the sky on steep slopes.
    if (d < .97 * (1. + .068*sin(3.*a+.84) + .051*sin(5.*a-.8) + .024*cos(9.*a+.23))) return true;
  }
  for (int i = 0; i < ${MAX_TUNNELS}; i++) {
    if (i >= uTunnelCount) break;
    if (i == uSkipTunnel) continue;
    float base = uBoreUp[i].w;
    float side = dot(dir, uBoreSide[i].xyz) * base;
    float radius = uBoreSide[i].w;
    if (abs(side) >= radius*1.31) continue;
    float along = atan(dot(dir, uBoreForward[i].xyz), dot(dir, uBoreUp[i].xyz)) * base;
    if (along < uBoreSpan[i].x || along > uBoreSpan[i].y) continue;
    float offset = .09*sin(along*.32) + .045*sin(along*.84);
    float width = 1.+.11*sin(along*.29+.7)+.045*cos(along*.84);
    float lateral = (side/radius-offset)/width;
    if(abs(lateral)>=1.) continue;
    float lift = .07*cos(along*.32+1.8)+.13*lateral*sin(along*.28+1.);
    float height = (length(p) - base - along*uBoreForward[i].w - radius*lift) /
      (radius*(1.+.10*sin(along*.38-.9)+.09*sin(5.4*lateral+along*.39)));
    // Leave a narrow overlap between the exterior skin and the chipped mouth.
    if (lateral*lateral + height*height < .974) return true;
  }
  return false;
}`;

function geometryFrom(positions: number[], colors: number[]): T.BufferGeometry {
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  return geo;
}
function appendColor(target: number[], color: T.Color, shade: number): void {
  target.push(color.r * shade, color.g * shade, color.b * shade);
}

class TerrainDamageMesh {
  private original: Uint16Array | Uint32Array;
  private readonly faceBounds: Float32Array;
  private affected: T.Mesh;
  private readonly features = new Map<Crater | Tunnel, { mesh: T.Mesh; key: string }>();
  private readonly innerMaterial = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.97, side: T.DoubleSide });
  private readonly stone = makeExcavationStone();
  private readonly uniforms = {
    uCraterCount: { value: 0 }, uTunnelCount: { value: 0 },
    uCraterPhase: { value: new Float32Array(MAX_CRATERS) },
    uCrater: { value: Array.from({ length: MAX_CRATERS }, () => new T.Vector4()) },
    uBoreUp: { value: Array.from({ length: MAX_TUNNELS }, () => new T.Vector4()) },
    uBoreForward: { value: Array.from({ length: MAX_TUNNELS }, () => new T.Vector4()) },
    uBoreSide: { value: Array.from({ length: MAX_TUNNELS }, () => new T.Vector4()) },
    uBoreSpan: { value: Array.from({ length: MAX_TUNNELS }, () => new T.Vector2()) },
  };

  constructor(private readonly planet: T.Mesh) {
    const source = planet.geometry, index = source.getIndex()!;
    this.original = index.array.slice() as Uint16Array | Uint32Array;
    this.faceBounds = new Float32Array(index.count / 3 * 4);
    const pos = source.getAttribute('position'), a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), center = new T.Vector3();
    for (let i = 0; i < index.count; i += 3) {
      a.fromBufferAttribute(pos, this.original[i]); b.fromBufferAttribute(pos, this.original[i + 1]); c.fromBufferAttribute(pos, this.original[i + 2]);
      center.copy(a).add(b).add(c).multiplyScalar(1 / 3);
      const offset = i / 3 * 4;
      center.toArray(this.faceBounds, offset);
      this.faceBounds[offset + 3] = Math.sqrt(Math.max(center.distanceToSquared(a), center.distanceToSquared(b), center.distanceToSquared(c)));
    }
    const geo = new T.BufferGeometry();
    for (const [name, attr] of Object.entries(source.attributes)) geo.setAttribute(name, attr);
    const IndexArray = this.original instanceof Uint32Array ? Uint32Array : Uint16Array;
    geo.setIndex(new T.BufferAttribute(new IndexArray(this.original.length), 1));
    geo.boundingSphere = new T.Sphere(new T.Vector3(), PLANET_RADIUS + 300);
    const base = planet.material as T.Material;
    const material = base.clone();
    material.onBeforeCompile = base.onBeforeCompile;
    this.addCuts(material, 0, -1);
    this.affected = new T.Mesh(geo, material);
    this.affected.customDepthMaterial = this.depth(0, -1);
    this.affected.receiveShadow = this.affected.castShadow = true;
    this.affected.name = 'Relieve perforado';
    planet.add(this.affected);
  }

  private addCuts(material: T.Material, firstCrater: number, skipTunnel: number) {
    const original = material.onBeforeCompile;
    const originalKey = material.customProgramCacheKey();
    material.customProgramCacheKey = () => originalKey + '-excavation-2';
    material.onBeforeCompile = (shader, renderer) => {
      original.call(material, shader, renderer);
      Object.assign(shader.uniforms, this.uniforms, { uFirstCrater: { value: firstCrater }, uSkipTunnel: { value: skipTunnel } });
      shader.vertexShader = 'varying vec3 vCutWorld;\n' + shader.vertexShader.replace('#include <project_vertex>',
        '#include <project_vertex>\nvCutWorld=(modelMatrix*vec4(transformed,1.0)).xyz;');
      shader.fragmentShader = declarations + '\n' + shader.fragmentShader.replace('#include <alphatest_fragment>',
        '#include <alphatest_fragment>\nif(cutAway(vCutWorld)) discard;');
    };
  }
  private depth(first: number, skip: number) {
    const material = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, side: T.DoubleSide });
    this.addCuts(material, first, skip);
    return material;
  }

  rebuild(craters: Crater[], tunnels: Tunnel[]): void {
    const u = this.uniforms;
    u.uCraterCount.value = craters.length; u.uTunnelCount.value = tunnels.length;
    craters.forEach((c, i) => {
      u.uCrater.value[i].set(c.center.x, c.center.y, c.center.z, c.radius);
      u.uCraterPhase.value[i] = c.phase ?? 0;
    });
    tunnels.forEach((t, i) => {
      u.uBoreUp.value[i].set(t.up.x, t.up.y, t.up.z, t.baseRadius);
      u.uBoreForward.value[i].set(t.forward.x, t.forward.y, t.forward.z, t.slope);
      u.uBoreSide.value[i].set(t.normal.x, t.normal.y, t.normal.z, t.radius);
      u.uBoreSpan.value[i].set(t.start, t.end);
    });
    const active = [...craters, ...tunnels];
    for (const [feature, entry] of this.features) if (!active.includes(feature)) {
      this.release(entry.mesh); this.features.delete(feature);
    }
    const faceIndices = this.planet.geometry.getIndex()!;
    const clean = faceIndices.array, cut: number[] = [];
    let cursor = 0;
    const center = new T.Vector3();
    for (let i = 0; i < this.original.length; i += 3) {
      const offset = i / 3 * 4, reach = this.faceBounds[offset + 3];
      center.fromArray(this.faceBounds, offset);
      const touched = craters.some(c => center.distanceToSquared(c.center) <= (reach + 2.4 * c.radius) ** 2)
        || tunnels.some(t => {
          if (center.distanceToSquared(t.midpoint) > (t.reach + reach) ** 2) return false;
          return Math.abs(center.dot(t.normal)) < t.radius + reach + 3;
        });
      if (touched) cut.push(this.original[i], this.original[i + 1], this.original[i + 2]);
      else for (let j = 0; j < 3; j++) clean[cursor++] = this.original[i + j];
    }
    faceIndices.needsUpdate = true;
    this.planet.geometry.setDrawRange(0, cursor);
    const cutAttr = this.affected.geometry.getIndex()!;
    cutAttr.array.set(cut);
    if (cut.length) { cutAttr.addUpdateRange(0, cut.length); cutAttr.needsUpdate = true; }
    this.affected.geometry.setDrawRange(0, cut.length); this.affected.visible = cut.length > 0;
    for (const feature of active) {
      const crater = 'depth' in feature, craterIndex = crater ? craters.indexOf(feature) : MAX_CRATERS;
      const tunnelIndex = crater ? -1 : tunnels.indexOf(feature);
      const center = crater ? feature.center : feature.midpoint;
      const reach = crater ? feature.radius : feature.reach;
      const nearCraters = craters.filter(c => c.center.distanceTo(center) < c.radius + reach);
      const key = [craterIndex, tunnelIndex, ...nearCraters.flatMap(c => [c.center.x, c.center.y, c.center.z, c.radius, c.depth, c.phase])].join('/');
      const old = this.features.get(feature);
      if (old?.key === key) continue;
      if (old) this.release(old.mesh);
      const material = this.innerMaterial.clone();
      shadeExcavation(material, this.stone, crater ? feature : null);
      applyFrictionLighting(material);
      const first = crater ? craterIndex + 1 : MAX_CRATERS;
      this.addCuts(material, first, tunnelIndex);
      const mesh = new T.Mesh(crater ? this.craterGeometry(feature) : this.tunnelGeometry(feature), material);
      mesh.customDepthMaterial = this.depth(first, tunnelIndex);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.name = crater ? 'Cráter de impacto' : 'Roca expuesta del túnel';
      this.features.set(feature, { key, mesh }); this.planet.add(mesh);
    }
  }

  private release(mesh: T.Mesh): void {
    mesh.removeFromParent(); mesh.geometry.dispose(); (mesh.material as T.Material).dispose(); mesh.customDepthMaterial?.dispose();
  }

  private craterGeometry(c: Crater): T.BufferGeometry {
    const pos: number[] = [], colors: number[] = [], indices: number[] = [];
    const { east, north } = c;
    const rings = 24, sides = 64, base = c.center.length(), point = new T.Vector3(), dir = new T.Vector3();
    const rim = new T.Color(0x9c907c), dirt = new T.Color(0x66594f), stone = new T.Color(0x747377), tint = new T.Color();
    const geo = this.planet.geometry as T.SphereGeometry;
    const width = geo.parameters.widthSegments, height = geo.parameters.heightSegments, originalColors = geo.getAttribute('color');
    const grass = new T.Color();
    for (let ring = 0; ring <= rings; ring++) {
      const r = ring / rings;
      for (let i = 0; i < sides; i++) {
        const angle = 2 * Math.PI * i / sides;
        const span = r * c.radius * 1.008 * craterEdge(angle + (c.phase ?? 0));
        dir.copy(c.up).multiplyScalar(base).addScaledVector(east, Math.cos(angle) * span)
          .addScaledVector(north, Math.sin(angle) * span).normalize();
        // The outermost ring folds back beneath the intact surface and seals the cut on a slope.
        const seal = ring === rings ? -.28 : ring === rings-1 ? .07 : 0;
        point.copy(dir).multiplyScalar(PLANET_RADIUS + getPlanetElevation(dir) + seal);
        pos.push(point.x, point.y, point.z);
        const phi = (Math.atan2(dir.z, -dir.x) + Math.PI * 2) % (Math.PI * 2), theta = Math.acos(dir.y);
        const index = Math.round(theta / Math.PI * height) * (width + 1) + Math.round(phi / (2 * Math.PI) * width);
        grass.fromBufferAttribute(originalColors, index);
        tint.copy(stone).lerp(dirt, T.MathUtils.smoothstep(r, 0.12, 0.58)).lerp(rim, T.MathUtils.smoothstep(r, 0.6, 0.87))
          .lerp(grass, T.MathUtils.smoothstep(r + 0.09 * Math.sin(6 * angle + Math.sin(angle * 3)), 0.72, 1));
        const fracture = Math.max(0, Math.cos(angle * 9 + Math.sin(angle * 3) * 2 + r * 2)) ** 14;
        const shade = 1 - 0.25 * fracture * Math.sin(r * Math.PI) + 0.045 * Math.sin(angle * 15 + ring * 1.8) * r;
        appendColor(colors, tint, shade);
        if (ring) {
          const a = (ring - 1) * sides + i, b = (ring - 1) * sides + (i + 1) % sides;
          if (ring > 1) indices.push(a, b + sides, b);
          indices.push(a, a + sides, b + sides);
        }
      }
    }
    // Angular ejecta embedded in the lip, sharing one draw call with the bowl.
    let seed = (Math.round(c.center.x * 31 + c.center.y * 57 + c.center.z * 89) | 0) >>> 0;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const shards = Math.min(88,24+Math.round(c.radius*1.35));
    const shardTint = new T.Color();
    for (let s = 0; s < shards; s++) {
      const angle = (s + random() * 0.8) / shards * Math.PI * 2;
      const span = c.radius * craterEdge(angle + (c.phase ?? 0)) * (0.47 + 0.51 * random());
      dir.copy(c.up).multiplyScalar(base).addScaledVector(east, Math.cos(angle) * span).addScaledVector(north, Math.sin(angle) * span).normalize();
      const center = dir.clone().multiplyScalar(PLANET_RADIUS + getPlanetElevation(dir));
      const wide = c.radius * (0.018 + 0.039 * random()), rise = wide * (0.38 + random() * 0.51);
      const tip = center.clone().addScaledVector(dir, rise).addScaledVector(north, wide * (random() - 0.5));
      const contour: T.Vector3[] = [];
      for (let j = 0; j < 5; j++) {
        const turn = angle + (j + random() * 0.22) * 2 * Math.PI / 5;
        const vertex = center.clone().addScaledVector(east, Math.cos(turn) * wide).addScaledVector(north, Math.sin(turn) * wide * 0.74);
        vertex.normalize(); vertex.multiplyScalar(PLANET_RADIUS + getPlanetElevation(vertex) - wide * 0.1);
        contour.push(vertex);
      }
      for (let j = 0; j < 5; j++) {
        const index = pos.length / 3;
        const shade = 0.78 + 0.38 * random();
        shardTint.copy(stone).lerp(dirt, random() * 0.6);
        for (const v of [contour[j], contour[(j + 1) % 5], tip]) {
          pos.push(v.x, v.y, v.z); appendColor(colors, shardTint, shade);
        }
        indices.push(index, index + 1, index + 2);
      }
    }
    const buffer = geometryFrom(pos, colors); buffer.setIndex(indices); buffer.computeVertexNormals();
    return buffer;
  }

  private tunnelGeometry(t: Tunnel): T.BufferGeometry {
    const positions: number[] = [], colors: number[] = [];
    const sides = 28, rings = Math.ceil((t.end - t.start) / 1.65), layers: { p: T.Vector3; depth: number; color: T.Color }[][] = [];
    const up = new T.Vector3(), dir = new T.Vector3();
    const rock = new T.Color(0x756b61), band = new T.Color(0x4a4542);
    for (let s = 0; s <= rings; s++) {
      const along = T.MathUtils.lerp(t.start, t.end, s / rings);
      tunnelAxis(t, along, up);
      const centerR = t.baseRadius + t.slope * along;
      const row = [];
      for (let j = 0; j < sides; j++) {
        const angle = j / sides * 2 * Math.PI;
        const lateral = Math.sin(angle);
        const side = t.radius * (boreOffset(along) + lateral * boreWidth(along));
        dir.copy(up).multiplyScalar(Math.sqrt(t.baseRadius * t.baseRadius - side * side)).addScaledVector(t.normal, side).normalize();
        const r = centerR + t.radius * (boreLift(along, lateral) + Math.cos(angle) * boreHeight(along, lateral));
        const depth = PLANET_RADIUS + getPlanetElevation(dir) - r;
        const vein = Math.sin(r * 1.6 + along * 0.09 + Math.sin(along * 0.16) * 0.8);
        const color = rock.clone().lerp(band, 0.32 + 0.27 * vein).multiplyScalar(1 - 0.18 * T.MathUtils.smoothstep(depth, 0, 10));
        row.push({ p: dir.clone().multiplyScalar(r), depth, color });
      }
      layers.push(row);
    }
    type Vertex = (typeof layers)[number][number];
    // A triangle cut along the surface and an analytic hole do not meet exactly
    // on an oblique slope. Extend the clipped edge into solid rock along the
    // exterior surface gradient, forming a closed lip at both mouths.
    const surfacePoint = (p: T.Vector3, tangent: T.Vector3, amount: number) => {
      const dir = p.clone().addScaledVector(tangent, amount).normalize();
      return dir.multiplyScalar(PLANET_RADIUS + getPlanetElevation(dir));
    };
    const signedWall = (p: T.Vector3) => {
      const dir = p.clone().normalize();
      const along = Math.atan2(dir.dot(t.forward), dir.dot(t.up)) * t.baseRadius;
      const side = (dir.dot(t.normal) * t.baseRadius / t.radius - boreOffset(along)) / boreWidth(along);
      const height = ((p.length() - t.baseRadius - along * t.slope) / t.radius - boreLift(along, side)) / boreHeight(along, side);
      return side * side + height * height - 1;
    };
    const lip = (v: Vertex): Vertex => {
      const radial = v.p.clone().normalize();
      const along = t.normal.clone().cross(radial).normalize();
      const across = radial.clone().cross(along).normalize();
      const slopeA = signedWall(surfacePoint(v.p, along, 0.25)) - signedWall(surfacePoint(v.p, along, -0.25));
      const slopeB = signedWall(surfacePoint(v.p, across, 0.25)) - signedWall(surfacePoint(v.p, across, -0.25));
      const outward = along.multiplyScalar(slopeA).addScaledVector(across, slopeB).normalize();
      let distance = 0.32, p = surfacePoint(v.p, outward, distance);
      while (distance < 3.6 && signedWall(p) < 0.12) {
        distance += 0.32;
        p = surfacePoint(v.p, outward, distance);
      }
      p.setLength(p.length() - 0.055);
      return { p, color: v.color, depth: 0 };
    };
    const face = (a: Vertex, b: Vertex, c: Vertex) => {
      for (const v of [a, b, c]) { positions.push(v.p.x, v.p.y, v.p.z); appendColor(colors, v.color, 1); }
    };
    const emit = (triangle: Vertex[]) => {
      const clipped: Vertex[] = [], edge: Vertex[] = [];
      for (let i = 0; i < 3; i++) {
        const a = triangle[i], b = triangle[(i + 1) % 3];
        if (a.depth >= -0.02) clipped.push(a);
        if ((a.depth >= -0.02) === (b.depth >= -0.02)) continue;
        const at = (a.depth + 0.02) / (a.depth - b.depth);
        const cut = { p: a.p.clone().lerp(b.p, at), depth: 0, color: a.color.clone().lerp(b.color, at) };
        clipped.push(cut); edge.push(cut);
      }
      for (let j = 1; j + 1 < clipped.length; j++) face(clipped[0], clipped[j], clipped[j + 1]);
      if (edge.length === 2) {
        const a = lip(edge[0]), b = lip(edge[1]);
        face(edge[0], a, b); face(edge[0], b, edge[1]);
      }
    };
    for (let s = 0; s < rings; s++) for (let j = 0; j < sides; j++) {
      const k = (j + 1) % sides, a = layers[s][j], b = layers[s][k], c = layers[s + 1][k], d = layers[s + 1][j];
      emit([a, b, c]); emit([a, c, d]);
    }
    // A bore may end beneath rock at the depth limit; close its hidden end against the side walls.
    tunnelAxis(t,t.end,up);
    const center = up.clone().multiplyScalar(t.baseRadius + t.slope*t.end);
    const endDepth = PLANET_RADIUS + getPlanetElevation(up) - center.length();
    const endRing = layers[rings];
    if (endRing.some(v => v.depth >= 0)) {
      const plug = {p:center,depth:endDepth,color:band};
      for (let j=0;j<sides;j++) emit([plug,endRing[j],endRing[(j+1)%sides]]);
    }
    const buffer = geometryFrom(positions, colors); buffer.computeVertexNormals(); return buffer;
  }
}
