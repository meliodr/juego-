import { RegionId } from '../types';

/** Shared by terrain grading and scene/encounter placement. No runtime dependencies. */
export const WORLD_SITE_SPECS: [RegionId,number,number,string,'rescue'|'ambush'|'defend'][] = [
  ['canon_oeste',72,42,'Puesto del Cañón','ambush'],
  ['archipielago_este',78,38,'Mirador del Estrecho','rescue'],
  ['paso_polar_norte',70,45,'Estación Aurora','defend'],
  ['paso_polar_sur',-72,40,'Refugio Austral','rescue'],
  ['central',-270,-45,'Antena de las Colinas','defend'],
  ['forja_sur',245,105,'Depósito Ferro','ambush'],
  ['cumbre_alta',-245,-130,'Paso del Viento','rescue'],
  ['bazar_alba',245,85,'Ruinas de Alba','ambush'],
  ['estacion_meridiana',-245,95,'Observatorio Meridiano','defend'],
];
