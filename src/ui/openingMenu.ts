import type { HeroId } from '../types';

const scenarios = [
  ['meteorito', 'mundo-vivo/meteorito', 'Fenómeno', 'Seguir un meteorito'],
  ['volcan', 'mundo-vivo/volcan', 'Fenómeno', 'Sobrevolar el volcán'],
  ['panaderia', 'mundo-vivo/panaderia', 'Exploración', 'Entrar a Panadería Alba'],
  ['kaiju-central', 'portada/kaiju', 'Combate', 'Kaiju de Central'],
  ['cut-tower', 'portada/estuario', 'Destrucción', 'Cortar la Torre del Estuario'],
  ['ascenso', 'portada/atmosfera', 'Vuelo', 'Ascender a la atmósfera'],
  ['buceo', 'portada/inmersion', 'Exploración', 'Bucear en Puerto Delta'],
  ['kaiju-forja', 'portada/quebrantacumbres', 'Combate', 'Quebrantacumbres de Forja'],
  ['ridge', 'portada/sierra', 'Vuelo', 'Perforar la Sierra del Viento'],
  ['robot-austral', 'portada/robot', 'Combate', 'Robot de Nova Austral'],
  ['bruma', 'portada/bruma', 'Exploración', 'Recorrer el Bosque de Bruma'],
  ['interiores', 'portada/cobalto', 'Exploración', 'Entrar al Mirador de Cobalto'],
  ['kaiju-vertice', 'portada/dorsal-escarcha', 'Combate', 'Dorsal de la Escarcha'],
  ['workshop-yard', 'portada/patio', 'Destrucción', 'Patio de Carga'],
  ['workshop-district', 'portada/talleres', 'Destrucción', 'Manzana de Talleres'],
  ['test-arena', 'portada/arena', 'Entrenamiento', 'Ir a Zona de Pruebas'],
] as const;

export function renderOpeningMenu(card: HTMLElement, hero: HeroId, freeRoam: boolean, hasSave: boolean): void {
  const artDir = './assets/';
  card.innerHTML = `
    <header class="opening-header">
      <span class="opening-version"><i aria-hidden="true"></i>Versión 0.1.6</span>
      <nav class="opening-settings" aria-label="Configuración">
        <button id="btn-char">Personaje <small>${hero}</small></button>
        <button id="btn-controls" aria-label="Controles y reasignación">Controles</button>
        <button id="btn-options" aria-label="Opciones y parámetros">Opciones</button>
      </nav>
    </header>
    <section class="opening-main" aria-labelledby="opening-title">
      <h1 id="opening-title" aria-label="IMPACT: BEYOND"><span>Impact</span><strong>Beyond</strong></h1>
      <div class="opening-actions">
        <button class="opening-play" id="btn-play">
          <i class="opening-play-icon" aria-hidden="true"></i>${freeRoam ? 'Sobrevolar Central' : 'Iniciar partida'}
        </button>
        ${hasSave ? '<button class="opening-link" id="btn-load">Cargar última partida guardada</button>' : ''}
        ${freeRoam ? '' : '<button class="opening-link" id="btn-start-flight">Sobrevolar Central</button>'}
        <button class="opening-link" id="btn-open-map">Explorar las ciudades</button>
      </div>
    </section>
    <section class="opening-scenarios" aria-labelledby="scenario-title">
      <div class="scenario-heading">
        <h2 id="scenario-title">Escenarios</h2>
        <div class="scenario-paging">
          <button type="button" aria-label="Escenarios anteriores" aria-controls="opening-destinations">‹</button>
          <button type="button" aria-label="Escenarios siguientes" aria-controls="opening-destinations">›</button>
        </div>
      </div>
      <div class="scenario-list" id="opening-destinations">
        ${scenarios.map(([id, picture, kind, title]) => `
          <button class="scenario-card" id="btn-${id}" aria-label="${title}">
            <img src="${artDir}${picture}.webp" alt="" width="400" height="216" draggable="false">
            <span class="scenario-caption"><small>${kind}</small><b>${title}</b></span>
          </button>`).join('')}
      </div>
    </section>`;

  const list = card.querySelector<HTMLElement>('.scenario-list')!;
  const [previous, next] = card.querySelectorAll<HTMLButtonElement>('.scenario-paging button');
  const updatePaging = () => {
    previous.disabled = list.scrollLeft < 2;
    next.disabled = list.scrollLeft + list.clientWidth >= list.scrollWidth - 2;
  };
  const turn = (direction: number) => {
    const first = list.children[0] as HTMLElement;
    const second = list.children[1] as HTMLElement;
    const stride = second.offsetLeft - first.offsetLeft;
    const step = Math.max(1, Math.floor(list.clientWidth / stride)) * stride;
    const end = list.scrollWidth - list.clientWidth;
    let target = list.scrollLeft + direction * step;
    if (direction > 0 && end - target < stride / 2) target = end;
    if (direction < 0 && target < stride / 2) target = 0;
    list.scrollTo({ left: target, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  };
  previous.addEventListener('click', () => turn(-1));
  next.addEventListener('click', () => turn(1));
  list.addEventListener('scroll', updatePaging, { passive: true });
  const observer = new ResizeObserver(() => {
    if (list.isConnected) updatePaging();
    else observer.disconnect();
  });
  observer.observe(list);
}
