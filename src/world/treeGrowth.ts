/** Independent proportions from a persistent tree ID. Streaming and restored pickups keep the same silhouette. */
export function treeGrowth(id: string) {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  hash ^= hash >>> 16;
  return { height: .72 + .71 * (hash & 65535) / 65535, girth: .66 + .78 * (hash >>> 16) / 65535 };
}
