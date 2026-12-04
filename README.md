# IMPACT: BEYOND 0.1.5

Sandbox de superhéroes en un planeta esférico con ciudades ficticias, tráfico y habitantes. Puedes volar alrededor del mundo, atender alertas, pelear, rescatar civiles y cambiar el entorno con impactos y lanzamientos.

## Jugar

El ZIP de la versión incluye el juego compilado. Extrae la carpeta y abre **Jugar.cmd** en Windows con Node.js 22 o 24. En otros sistemas, ejecuta `node abrir-juego.cjs` desde la carpeta extraída. [Descargar la versión](https://github.com/meliodr/juego-/releases/tag/v0.1.5)

### Compilar el código fuente

Desde esta carpeta, con Node.js 22 o 24, ejecuta los siguientes comandos.

```sh
npm ci
npm run build
npm run preview
```

Abre [el menú](http://127.0.0.1:4256/). **Iniciar partida** te deja en la avenida de Central. **Sobrevolar Central** empieza sobre la misma ciudad al atardecer. Las dos entradas conservan el atlas y las actividades. Para volar sin alertas, abre [vuelo libre](http://127.0.0.1:4256/?libre=1).

| Punto de entrada | Qué puedes probar |
| --- | --- |
| [Órbita de Central](http://127.0.0.1:4256/?vuelo=orbita) | Desde 710 m se ven la curvatura, las nubes por debajo y la franja de atmósfera que rodea el planeta. |
| [Cúmulos sobre Central](http://127.0.0.1:4256/?vuelo=nubes) | Mantén **W + Shift** y atraviesa el banco. Dentro baja la visibilidad y al salir vuelves a ver la ciudad. |
| [Impacto en Costa Ámbar](http://127.0.0.1:4256/?prueba=derribo) | Apareces volando frente a una casa. Acelera de frente o mantén el rayo en un mismo punto. Prueba también la ruta con otra ciudad del ensanche usando el parámetro `ciudad`. |
| [Árbol en Bruma](http://127.0.0.1:4256/?prueba=arbol) y [roca de cantera](http://127.0.0.1:4256/?prueba=roca) | Acércate, pulsa **G**, despega con **F** y mantén y suelta **T** para lanzar lo que llevas. |
| [Cañón Oeste](http://127.0.0.1:4256/?relieve=canon) y [Archipiélago Este](http://127.0.0.1:4256/?relieve=archipielago) | Explora las terrazas y los diques de roca. |
| [Mirador de Cobalto](http://127.0.0.1:4256/?prueba=interiores) | Camina con **W** hasta la puerta de cristal, golpéala con **K** y cruza a la recepción. Las siete torres financieras también tienen oficinas accesibles al romper las ventanas. |
| [Inmersión en Puerto Delta](http://127.0.0.1:4256/?prueba=inmersion) | Empiezas en vuelo sobre el agua. **C** te sumerge, **W** te impulsa, **X** frena y **Espacio** te devuelve a la superficie. En vuelo, **V** permite entrar de cabeza. |
| [Cuenca oceánica](http://127.0.0.1:4256/?prueba=abisal) | Empiezas a 87 m de profundidad, cerca de un fondo a 100 m. El indicador del héroe muestra la profundidad y puedes guardar la partida bajo el agua. |
| [Atravesar la librería](http://127.0.0.1:4256/?vuelo=brecha) | Empiezas suspendido frente a la planta superior, con velocidad de nivel 3. Mantén **W + Shift** mirando de frente para salir por la otra fachada. **X** frena y **F5** restaura el barrio. |
| [Vuelo rasante por la avenida](http://127.0.0.1:4256/?vuelo=avenida) | Acelera cerca del asfalto. **E** sube el nivel de velocidad y **Q** lo baja. Gana altura con **Espacio** para ver desaparecer la estela del suelo. |
| [Puerto Delta](http://127.0.0.1:4256/?v49=1) | Pulsa **Enter** junto al marcador de alerta, desactiva al robot y al dron y lleva al operario hasta el círculo verde. **N** cancela la alerta. |
| [Patio de Carga](http://127.0.0.1:4256/?prueba=patio) | Prueba un golpe fuerte **K** o el rayo **Y** contra un bidón con el símbolo de llama. La detonación empuja objetos y puede alcanzar otro recipiente y romper el panel de carga. |
| [Manzana de Talleres](http://127.0.0.1:4256/?prueba=talleres) | Levanta y rompe vehículos, abre portones y derriba la marquesina. |
| [Zona de Pruebas](http://127.0.0.1:4256/) | Desde el menú, entra en la arena original. **1–5** generan objetos y enemigos. **F5** restaura la zona. |
| [Sierra del Viento](http://127.0.0.1:4256/?v53=montana), [Bruma](http://127.0.0.1:4256/?v53=bosque) y [costa de Puerto Delta](http://127.0.0.1:4256/?v53=costa) | Explora el relieve, el bosque con colisiones y el fondo somero. |

En el atlas, pulsa un nombre para fijar un destino o **Viajar** para aparecer cerca en vuelo. El menú de pausa permite guardar, cargar y restaurar el mundo. El navegador guarda la partida por dirección y puerto. El formato V3 sigue siendo compatible.

### Destrucción del mundo

Desde el menú, **Perforar la Sierra del Viento** alinea al héroe con la ladera. Mantén **W + Shift** para coger velocidad y atravesarla. Puedes frenar con **X**, dar la vuelta y recorrer el túnel despacio. El calor se concentra en el héroe al acelerar o rozar una superficie y se disipa al frenar. [Empezar frente a la sierra](http://127.0.0.1:4256/?prueba=sierra)

Pulsa **V** en vuelo sobre terreno natural para abrir un cráter. La profundidad depende de la velocidad de caída. Tras el impacto sigues en vuelo y **F** te permite aterrizar. Un impacto sobre asfalto u hormigón agrieta la superficie. La excavación se limita al suelo natural fuera de áreas construidas. El mundo conserva hasta 16 cráteres, cinco túneles y 20 marcas de pavimento. Si se supera un límite de excavación, se recupera el terreno de la huella más lejana al impacto nuevo.

Tras un derribo completo quedan escombros transitables y dos piezas que puedes levantar con **G**.

En las siete torres del Distrito Financiero de Central, apunta a las ventanas de las plantas superiores. Puedes romper un paño, atravesar el piso y salir por la fachada opuesta. Si destruyes suficientes soportes inferiores, la estructura colapsa. En el bosque, un árbol golpeado con fuerza puede derribar el siguiente en la dirección de caída.

Usa **Esc → Guardar partida** para conservar brechas, árboles derribados y terreno excavado. **F5** restaura la zona actual. Esta variante tiene su propia partida local en el puerto 4256.

Con la vista previa abierta, `node scripts/qa-world-impacts.mjs --public` prueba la perforación desde el menú, carga una partida dentro del túnel y comprueba un picado en tierra y otro en la avenida. `node scripts/qa-tower-flight.mjs` comprueba la entrada y la salida por la torre Cobalto. Las capturas se guardan en `output/destruccion/`.

## Colosos y edificios

Entra en [Kaiju de Central](http://127.0.0.1:4256/?coloso=kaiju) o [Robot de asedio de Nova Austral](http://127.0.0.1:4256/?coloso=robot). Empiezas cerca de varias rocas. Con **G** levantas una, mantienes **T** para cargar el lanzamiento y sueltas **T** para arrojarla. Un impacto directo le quita vida al coloso.

Pulsa **L** para fijar el enemigo. Con **Tab** alternas entre el pecho y los brazos que siguen unidos. Mantén **Y** sobre un brazo para cortarlo o sobre el pecho para agotar la vida del jefe. Suelta el rayo para enfriarlo. Cuando el enemigo prepara un ataque, puedes esquivar con **Z** o despegar con **F**. El encuentro termina al vaciar la barra de vida. Vuelve a la entrada del menú para repetirlo.

En el atlas (**M**), las ciudades con colosos tienen un botón de combate. En Costa Ámbar puedes enfrentarte a Nácar de la Laguna y en Altos de Lumbre te espera el robot Centinela de Lumbre. Cada encuentro conserva por separado la salud, los brazos cortados y la derrota al guardar. [Kaiju de Costa Ámbar](http://127.0.0.1:4256/?coloso=kaiju&ciudad=costa_ambar) · [Robot de Altos de Lumbre](http://127.0.0.1:4256/?coloso=robot&ciudad=altos_de_lumbre)

Desde **Cortar la Torre del Estuario** empiezas en vuelo con la fachada delante. Haz clic en el juego, mantén **Y** y barre la mira horizontalmente a la misma altura. La parte superior se desplaza y ambas piezas admiten aterrizajes. Los lotes del ensanche que admiten un corte también pueden derrumbarse por impacto mientras están íntegros. **F5** reconstruye los de la zona actual. [Entrar a la torre](http://127.0.0.1:4256/?prueba=corte)

Las flotas varían con la ciudad. En Costa Ámbar circulan compactos y un autobús del malecón. Villa Olivar tiene una camioneta de la cooperativa, mientras los camiones de suministros recorren Nova Austral, Forja Sur y Puerto Delta.

Las casas de patio de Villa Olivar rodean una plaza con olivos y puestos de fruta. En Costa Ámbar hay comercios con toldos y terrazas. Altos de Lumbre combina torres y paradas de autobús. Nova Austral tiene talleres y muelles de carga. Las casas bajas de una planta rondan los cinco metros de altura. Las torres del Estuario y de Lumbre alcanzan 152 y 183 metros.

## Controles

| Acción | Teclas predeterminadas |
| --- | --- |
| Moverse y mirar | **WASD** y ratón. **Ctrl** para caminar despacio y **Shift** para esprintar. Haz clic en el juego para capturar el cursor. |
| Volar, subir y bajar | **F**, **Espacio**, **C** |
| Impulso, freno y picado | **Shift**, **X**, **V** |
| Golpe, golpe fuerte y esquiva | **J** o clic izquierdo, **K**, **Z** |
| Fijar, cambiar de enemigo y usar el rayo | **L**, **Tab**, mantén **Y** |
| Agarrar o soltar, lanzar y cubrirse | **G**, mantén y suelta **T**, **B** |
| Atlas, pausa y restaurar zona | **M**, **Esc**, **F5** |

## Vuelo y fuego en la 0.1.5

**E / Q** suben y bajan entre siete velocidades. Los niveles 6 y 7 permiten recorrer largas distancias. A gran velocidad, la lente curva la imagen en los bordes y mantiene la mira centrada. Al rozar el suelo sigues en vuelo. **V** activa el picado y **F** termina el vuelo.

Mantén **Y** para proyectar el rayo hasta 600 m. El primer obstáculo intercepta el haz. La madera y la hierba pueden arder, el pavimento conserva una marca y el agua produce vapor. La partida conserva los daños y la posición de los objetos que arrancaste.

Las farolas, señales, vallas, bancos, árboles y rocas compatibles se levantan con **G**. Puedes transportarlos y lanzarlos. El mobiliario integrado en fachadas y las superficies del terreno conservan sus propias interacciones.

## Vuelo, edificios y vida urbana en la 0.1.4

H01 conserva parte de la velocidad al soltar la dirección. En crucero se aproxima a la horizontal, se inclina hacia el interior de la curva, adelanta las piernas al frenar y flexiona las rodillas al recuperar el suelo. Cerca de la superficie, la estela levanta polvo o agua según el material. La fuerza de los efectos sigue la gravedad local del planeta.

Central crece con diez edificios bajos y dos ramales que se recorren a pie. Los balcones tienen apoyo físico y comparten la destrucción de su fachada. La librería, el mercado y la Torre Norte tienen plantas interiores seccionadas. Al romper un pilar caen las losas que sostiene y su tramo superior. Un impacto frontal rápido abre un paso entre dos fachadas. Un roce lateral conserva el panel. El hueco persiste al guardar y cargar.

Los civiles usan tres identidades vestidas con diferentes niveles de detalle. La avenida, los parques y el bosque emplean corteza y hojas fotografiadas. El suelo combina manchas de vegetación a escala de vuelo con textura de cerca. [Créditos de los civiles](public/assets/civiles/PROCEDENCIA.md) · [Arbolado](public/assets/arbolado/PROCEDENCIA.md) · [Suelo](public/assets/terreno/procedencia.json)

En Central, la furgoneta amarilla hace su reparto con parabrisas inclinado, puertas de carga y llantas que giran con la distancia recorrida. Puedes levantarla con **G**, despegar con **F** y lanzarla con **T**.

Las referencias visuales fueron las calles y azoteas de Vice City, el desplazamiento de Miles entre edificios y el entrenamiento aéreo de Mark. Las poses de vuelo, la física, los escenarios y la secuencia de prueba se hicieron para este juego. [Rockstar](https://www.rockstargames.com/VI/vice-city) · [Insomniac](https://blog.playstation.com/2023/05/24/marvels-spider-man-2-gameplay-revealed/) · [Prime Video](https://www.youtube.com/watch?v=hpceKJRGnps)

## Mundo ampliado 0.1.3

Desde **Explorar las ciudades**, elige **Viajar** para llegar en vuelo. Si prefieres recorrer la distancia, pulsa el nombre de la ciudad para marcar su edificio emblemático en el radar.

| Ciudad | Qué explorar |
| --- | --- |
| [Costa Ámbar](http://127.0.0.1:4256/?ciudad=costa_ambar) | Sobrevuela la laguna, sigue el paseo de palmeras y aterriza en el faro. |
| [Altos de Lumbre](http://127.0.0.1:4256/?ciudad=altos_de_lumbre) | Recorre las terrazas a distintas alturas hasta la torre del distrito alto. |
| [Villa Olivar](http://127.0.0.1:4256/?ciudad=villa_olivar) | Baja a los patios abiertos y sigue a pie hasta la Casa del Olivar. |
| [Nova Austral](http://127.0.0.1:4256/?ciudad=nova_austral) | Recorre las calles entre las naves industriales hasta la Terminal Austral. |

Las cuatro ciudades del ensanche tienen portales, azoteas y patios que siguen la arquitectura de cada barrio. Los golpes potentes derriban estructuras enteras y los barridos horizontales del rayo pueden seccionarlas. Los cuatro edificios modulares también permiten romper la cubierta y las fachadas por paneles. La superficie del planeta es de 43,0 km².


## Revisión urbana 0.1.1

En Central puedes caminar desde el cruce de la avenida hasta los bajos comerciales y abrir brechas en sus escaparates. Los residentes salen de distintas viviendas, miran al héroe y retoman su recorrido. Los coches siguen el carril al doblar y su sonido cambia de lado al pasar. Las fachadas, el pavimento y el cielo reutilizan recursos con licencia CC0. [Materiales de Central](public/assets/central/procedencia.json) · [Cielo fotográfico](public/assets/sky/PROCEDENCIA.md)

Al salir a pie, la cámara se coloca sobre el hombro. La zancada sigue la distancia recorrida y se detiene al empujar contra un muro. La salida hacia Vértice Norte enlaza con el extremo de la avenida y se estrecha gradualmente. En Puerto Delta puedes descender desde el aire y aterrizar sobre la cubierta de los dos cargueros del fondeadero. Pulsa **F3** para consultar el diagnóstico durante la partida.

## Contenido integrado

- **Planeta.** Once ciudades, una zona de pruebas y cuatro regiones más. El atlas incluye nueve lugares de interés y 21 carreteras interurbanas. El terreno conserva sus cinco cordilleras y la costa con batimetría.
- **Personaje.** Vuelo con impulso y frenada, locomoción con apoyo de los pies, combo con remate diferenciado, fijación de objetivo, rayo óptico, agarre a dos manos y lanzamiento de objetos.
- **Físicas y actividades.** Hay 55 edificios con rotura por paneles, 21 estructuras con derrumbe integral y ocho construcciones que caen al perder sus soportes. El juego guarda el daño. También incluye tráfico, peatones con rutinas, el rescate de Puerto Delta y dos escenarios de carga y talleres.
- **Audio.** Dos pistas originales sincronizadas con el vuelo y ocho familias de impactos con muestras CC0 y síntesis de respaldo.

El nivel del mar marca el límite inferior del vuelo. La demolición estructural se aplica a los edificios preparados. Central concentra más carga de render en combate. Esta entrega corresponde a la edición web de Mundo Libre. Los proyectos Unreal del espacio de trabajo conservan sus escenas.

## Presentación y créditos

La edición de GitHub incluye el héroe procedural y el paseo original de Puerto Delta. La edición local completa incorpora el modelo H01 y un tramo importado de Bahía Vector V47R. Los dos modelos admiten las mismas acciones de vuelo, combate, agarre y lanzamiento.

[Licencia de Three.js](public/LICENCIA-THREE.txt) · [Créditos del generador](public/assets/generator/provenance.json) · [Créditos de Patio y Talleres](public/map-yard/PROCEDENCIA.md) · [Impactos Kenney](public/audio/kenney-impact/License.txt) · [Música original](public/audio/PROCEDENCIA.md)

## Verificar

Con Chrome y la vista previa en el puerto 4256, estas pruebas de la 0.1.5 guardan capturas y datos en `output/`.

| Prueba | Comando |
| --- | --- |
| Atravesar un banco de nubes y ver Central desde la órbita | `node scripts/qa-cloud-deck.mjs --public` |
| Siete velocidades, lente, contacto rasante y aterrizaje manual | `node scripts/qa-flight-skim.mjs --public` |
| Edificio, vecino, escombros y vuelo después de la embestida | `node scripts/qa-neighborhood-flight.mjs --public` |
| Rayo a punto fijo, derribo y agarre de la losa | `node scripts/qa-neighborhood-optic.mjs --public` |
| Oclusión, fuego, agua y restauración de marcas | `node scripts/qa-optic-heat.mjs` y `node scripts/qa-optic-play.mjs --public` |
| Árboles, rocas y mobiliario | `node scripts/qa-world-pickups.mjs --public` |
| Secciones transitables y frágiles de ambos hitos naturales | `node scripts/qa-rock-landmarks.mjs --public` |
| Sección por láser, derribo, soporte y recarga en cinco regiones | `node scripts/qa-laser-architecture.mjs` |
| Comparación de Central a 1280 × 720 con ambas ediciones locales y H01 | `node scripts/qa-atmosphere-performance.mjs 4224 4256` |

Con la vista previa abierta, `node scripts/qa-furnished-interiors.mjs` recorre la recepción, la oficina y el almacén. `node scripts/qa-underwater-flight.mjs --public` prueba el cruce de la superficie, la frenada, la quilla y el guardado en profundidad. `node scripts/qa-yard-explosions.mjs http://127.0.0.1:4256/` comprueba la cadena en el Patio con golpe y rayo.

En la Sierra del Viento, usa **V** en vuelo sobre terreno natural. El primer impacto levanta un borde de tierra y arroja fragmentos que rebotan. Si vuelves a caer en el mismo punto, la excavación puede alcanzar 22 m de radio y 9,5 m de profundidad. La avenida conserva las grietas en el pavimento. [Volar a la sierra](http://127.0.0.1:4256/?prueba=sierra)

Con las vistas previas de 0.1.5 y 0.1.1 en marcha, `node scripts/qa-world-expansion.mjs http://127.0.0.1:4256/ http://127.0.0.1:4195/` comprueba el atlas, las ciudades, los edificios y la carga de una partida anterior. Guarda las capturas y mediciones en `output/qa-world-expansion/`.

Con la vista previa activa y Chrome instalado, ejecuta `node scripts/qa-release.mjs http://127.0.0.1:4256/` para comprobar el arranque, el atlas, el guardado, el inicio en vuelo y la alerta. Añade `--public` si la copia usa los modelos procedurales. `node scripts/qa-v49-mission.mjs "http://127.0.0.1:4256/?v49=1"` recorre el encuentro de Puerto Delta. Los informes y capturas se escriben en `output/`.

Para reproducir la prueba de tráfico con H01 y el malecón opcional, ejecuta `node scripts/qa-central-traffic.mjs http://127.0.0.1:4256/`. Sigue cuatro coches y el reparto durante 48 segundos simulados. Comprueba sus posiciones sobre el trazado de Central, la distancia que avanzaron y dónde aparcó la furgoneta.

Para reproducir el vuelo rasante, la doble brecha, el colapso de un apoyo y el guardado del daño, ejecuta `node scripts/qa-flight-street.mjs`. Para medir las poses del héroe en once fases y el deslizamiento del pie, ejecuta `node scripts/qa-flight-performance.mjs`. Ambas pruebas usan Chrome y guardan sus resultados en `output/`.

Historial del prototipo en [V49](V49.md), [V50](V50.md), [V51](V51.md), [V52](V52.md) y [V53](V53.md).
