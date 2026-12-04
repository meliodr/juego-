# IMPACT: BEYOND 0.1.0

Sandbox de superhéroes en un planeta esférico con ciudades ficticias, tráfico y habitantes. Puedes volar alrededor del mundo, atender alertas, pelear, rescatar civiles y cambiar el entorno con impactos y lanzamientos.

## Jugar

Desde esta carpeta, con Node.js 22 o 24, ejecuta los siguientes comandos.

```sh
npm ci
npm run build
npm run preview
```

Abre [el menú](http://127.0.0.1:4190/). **Iniciar partida** te deja en la avenida de Central. **Sobrevolar Central** empieza sobre la misma ciudad al atardecer. Las dos entradas conservan el atlas y las actividades. Para volar sin alertas, abre [vuelo libre](http://127.0.0.1:4190/?libre=1).

| Punto de entrada | Qué puedes probar |
| --- | --- |
| [Puerto Delta](http://127.0.0.1:4190/?v49=1) | Pulsa **Enter** junto al marcador de alerta, desactiva al robot y al dron y lleva al operario hasta el círculo verde. **N** cancela la alerta. |
| [Patio de Carga](http://127.0.0.1:4190/?prueba=patio) | Agarra un bidón con **G** y lánzalo al panel con **T**. Prueba cajas, tarimas y barreras. |
| [Manzana de Talleres](http://127.0.0.1:4190/?prueba=talleres) | Levanta y rompe vehículos, abre portones y derriba la marquesina. |
| [Zona de Pruebas](http://127.0.0.1:4190/) | Desde el menú, entra en la arena original. **1–5** generan objetos y enemigos. **F5** restaura la zona. |
| [Sierra del Viento](http://127.0.0.1:4190/?v53=montana), [Bruma](http://127.0.0.1:4190/?v53=bosque) y [costa de Puerto Delta](http://127.0.0.1:4190/?v53=costa) | Explora el relieve, el bosque con colisiones y el fondo somero. |

En el atlas, pulsa un nombre para fijar un destino o **Viajar** para aparecer cerca en vuelo. El menú de pausa permite guardar, cargar y restaurar el mundo. El navegador guarda la partida por dirección y puerto. El formato V3 sigue siendo compatible.

## Controles

| Acción | Teclas predeterminadas |
| --- | --- |
| Moverse y mirar | **WASD** y ratón. Haz clic en el juego para capturar el cursor. |
| Volar, subir y bajar | **F**, **Espacio**, **C** |
| Impulso, freno y picado | **Shift**, **X**, **V** |
| Golpe, golpe fuerte y esquiva | **J** o clic izquierdo, **K**, **Z** |
| Fijar, cambiar de enemigo y usar el rayo | **L**, **Tab**, mantén **Y** |
| Agarrar o soltar, lanzar y cubrirse | **G**, mantén y suelta **T**, **B** |
| Atlas, pausa y restaurar zona | **M**, **Esc**, **F5** |

## Contenido integrado

- **Planeta.** Doce regiones, siete ciudades ficticias, nueve lugares de interés y catorce conexiones viales. Cinco cordilleras, costa con batimetría, 17 arboledas nuevas y sombras direccionales que ajustan la cobertura con la altura.
- **Personaje.** Vuelo con impulso y frenada, locomoción con apoyo de los pies, combo con remate diferenciado, fijación de objetivo, rayo óptico, agarre a dos manos y lanzamiento de objetos.
- **Físicas y actividades.** Tráfico, peatones con rutinas, guardado del daño estructural, 21 estructuras de demolición urbana, rescate de Puerto Delta y escenarios de carga y talleres con objetos rompibles.
- **Audio.** Dos pistas originales sincronizadas con el vuelo y ocho familias de impactos con muestras CC0 y síntesis de respaldo.

El nivel del mar marca el límite inferior del vuelo. La demolición estructural se aplica a los edificios preparados. Central concentra más carga de render en combate. Esta entrega corresponde a la edición web de Mundo Libre. Los proyectos Unreal del espacio de trabajo conservan sus escenas.

## Modelos opcionales y créditos

La copia local completa carga H01 y el tramo de malecón de Bahía Vector. La copia preparada para GitHub arranca con el héroe procedural y el paseo original de Puerto Delta. Si tienes los archivos y autorización para usarlos, cópialos a estas rutas antes de compilar.

| Modelo | Ruta |
| --- | --- |
| H01 animado | `public/assets/hero-v49/H01-muscular.glb` |
| Tramo de Bahía Vector V47R, entregado por Robert | `public/assets/bahia-vector-v47r/Bahia_Vector_V47R_Malecon_18_piezas.glb` |

Con el GLB presente, [esta entrada](http://127.0.0.1:4190/?bahia=1) empieza en Bahía. Usa la [entrada con héroe procedural](http://127.0.0.1:4190/?hero=procedural) para probar esa presentación en la edición completa.

[Licencia de Three.js](public/LICENCIA-THREE.txt) · [Créditos del generador](public/assets/generator/provenance.json) · [Créditos de Patio y Talleres](public/map-yard/PROCEDENCIA.md) · [Impactos Kenney](public/audio/kenney-impact/License.txt) · [Música original](public/audio/PROCEDENCIA.md)

## Verificar

Con la vista previa activa y Chrome instalado, ejecuta `node scripts/qa-release.mjs http://127.0.0.1:4190/` para comprobar el arranque, el atlas, el guardado, el inicio en vuelo y la alerta. Añade `--public` si la copia usa los modelos procedurales. `node scripts/qa-v49-mission.mjs "http://127.0.0.1:4190/?v49=1"` recorre el encuentro de Puerto Delta. Los informes y capturas se escriben en `output/`.

Historial del prototipo en [V49](V49.md), [V50](V50.md), [V51](V51.md), [V52](V52.md) y [V53](V53.md).
