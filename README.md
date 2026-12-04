# IMPACT: BEYOND 0.1.6

Sandbox de superhéroes en un planeta esférico. Empieza a pie en la avenida de Central, despega para seguir un meteorito o cruza hasta Puerto Delta para rescatar a un operario. La edición web reúne el vuelo de siete velocidades, la destrucción de edificios y terreno, los colosos, los comercios y los fenómenos naturales.

## Descargar y jugar

1. Descarga **IMPACT-BEYOND-0.1.6-web.zip** y extrae el archivo completo. [Descargar el juego para navegador](https://github.com/meliodr/juego-/releases/download/v0.1.6/IMPACT-BEYOND-0.1.6-web.zip)
2. Con Node.js 22 o 24 instalado, abre **Jugar.cmd** en Windows. En macOS o Linux, ejecuta `node abrir-juego.cjs` desde la carpeta extraída y abre en el navegador la dirección que imprime la terminal.
3. Deja el lanzador abierto mientras juegas. Elige **Iniciar partida** para salir a pie o **Sobrevolar Central** para empezar en el aire. Haz clic en la escena para capturar el ratón.

Pulsa **M** para abrir el atlas. Puedes fijar un destino en el minimapa o pulsar **Viajar** para aparecer cerca. Hay **16 destinos** repartidos entre once ciudades, la Zona de Pruebas y cuatro regiones. La pestaña **Lugares de interés** reúne otros diez marcadores, los nueve enclaves de actividades y la Caldera de Lumbre. **Esc → Guardar partida** conserva la posición y el daño del mundo. Para cargarla, vuelve desde el mismo navegador, dirección y puerto.

## Controles

| Acción | Teclas predeterminadas |
| --- | --- |
| Moverse y mirar | **WASD** y ratón. **Ctrl** para caminar despacio y **Shift** para esprintar. |
| Volar y nadar | **F** activa o desactiva el vuelo. **Espacio** sube, **C** baja y **Shift** acelera. |
| Regular el vuelo | **E** sube un nivel de velocidad, **Q** lo baja, **X** frena, **H** embiste y **V** inicia el picado. |
| Atacar y apuntar | **J** o clic izquierdo para golpear, **K** para golpe fuerte y **Z** para esquivar. Mantén el botón derecho para apuntar e **Y** para usar el rayo. **L** fija el blanco y **Tab** cambia de objetivo. |
| Manipular objetos | **R** empuja. **G** levanta o suelta. Mantén **T** y suéltala para lanzar. **B** usa como escudo el objeto que llevas. |
| Actividades y mundo | **Enter** acepta una actividad cercana, **N** la abandona, **M** abre el atlas, **Esc** pausa y **F5** restaura la zona actual. |

## Escenarios

Puedes elegir escenarios en la portada o añadir uno de estos parámetros al final de la dirección del juego. Por ejemplo, si el lanzador muestra `http://127.0.0.1:4286/`, abre `http://127.0.0.1:4286/?prueba=panaderia`.

| Escenario | Parámetro | Qué hacer |
| --- | --- | --- |
| Panadería Alba | `?prueba=panaderia` | Entra por la puerta desde la acera. Pasa junto al mostrador y escucha cómo se localiza la música en la radio. |
| Meteorito y volcán | `?prueba=meteorito` o `?prueba=volcan` | Sigue el meteorito hasta su cráter o sobrevuela una erupción de la Caldera de Lumbre. |
| Vuelo atmosférico | `?vuelo=nubes` o `?vuelo=orbita` | Atraviesa un banco de nubes sobre Central o desciende desde la órbita. Puedes ajustar la lluvia y la bruma en **Opciones → Clima del mundo**. |
| Brecha en Costa Ámbar | `?prueba=derribo` | Mantén **W + Shift** de frente a la casa. Regresa por la abertura y guarda para conservar el daño. |
| Torre del Estuario | `?prueba=corte` | Mantén **Y** y barre horizontalmente la fachada a una altura constante para seccionar la torre. |
| Galería de la Meseta del Sur | `?prueba=galeria` | Mantén **W + C** para excavar una galería descendente. Frena con **X** y vuelve por el mismo paso. |
| Colosos | `?coloso=kaiju` o `?coloso=robot` | Levanta y lanza una roca contra el coloso. De cerca, **R** lo empuja y **G** lo levanta. El atlas da acceso a los seis encuentros. |
| Inmersión en Puerto Delta | `?prueba=inmersion` | Pulsa **F** sobre el agua para caer y nadar. **C** sumerge al héroe y **Espacio** lo devuelve a la superficie. |
| Rescate de Puerto Delta | `?v49=1` | Acepta la alerta junto al marcador, desactiva al robot y al dron y lleva al operario al círculo verde. |
| Patio de Carga | `?prueba=patio` | Golpea un bidón marcado con la llama o dispara el rayo para iniciar una reacción en cadena. |

Las **21 carreteras interurbanas** conectan ciudades con tráfico y peatones. En Central puedes entrar a tiendas, atravesar escaparates y abrir brechas en las torres del Distrito Financiero. En el bosque puedes arrancar árboles o derribarlos sobre otros. Durante una excavación, el mundo conserva hasta 16 cráteres y cinco túneles.

## Compilar desde el código fuente

Desde la raíz del proyecto, con Node.js 22 o 24, ejecuta estos comandos. El último muestra la dirección de la vista previa, por defecto `http://127.0.0.1:4256/`.

```sh
npm ci
npm run build
npm run preview
```

### Comprobar la compilación

Con Chrome instalado y la vista previa activa en el puerto 4256, abre otra terminal en la raíz del proyecto. Los scripts escriben sus informes y capturas en `output/`.

```sh
node scripts/qa-release.mjs http://127.0.0.1:4256/ --public
node scripts/qa-shop-rooms.mjs http://127.0.0.1:4256/
node scripts/qa-aim-assist.mjs http://127.0.0.1:4256/
```

La primera prueba recorre el inicio, el atlas, el guardado y la activación de la alerta de Puerto Delta. Las otras comprueban los interiores comerciales y la asistencia de puntería.

La 0.1.6 evita deduplicar dos veces los objetos consultados en una sola celda de colisiones. En una prueba de CPU con Node.js 24, la mediana de once muestras de 28.164 consultas sobre las 21 carreteras bajó de **20,85 a 13,51 ms** por muestra. Las 4.698 consultas comparadas devolvieron los mismos objetos en el mismo orden. La medición corresponde al tiempo de consulta de colisiones.

## Arte y audio

La descarga usa el héroe procedural, el paseo original de Puerto Delta y dos composiciones del proyecto. La música cambia con la escena y se escucha desde la radio al acercarse a un comercio. **Opciones → Volumen de música** ajusta el nivel. [Música y archivos de origen](public/audio/PROCEDENCIA.md)

El repositorio conserva los originales de la portada, el atlas y los muestrarios de geología, suelos y piel de kaiju. Las imágenes que carga el navegador están optimizadas en WebP. [Procedencia del arte de Mundo Vivo](arte/mundo-vivo/PROCEDENCIA.md)

Los créditos de las texturas, modelos y sonidos se encuentran junto a los archivos correspondientes. [Three.js](public/LICENCIA-THREE.txt) · [Civiles](public/assets/civiles/PROCEDENCIA.md) · [Arbolado](public/assets/arbolado/PROCEDENCIA.md) · [Terreno](public/assets/terreno/procedencia.json) · [Fachadas de Central](public/assets/central/procedencia.json) · [Cielo](public/assets/sky/PROCEDENCIA.md) · [Generador](public/assets/generator/provenance.json) · [Patio y Talleres](public/map-yard/PROCEDENCIA.md) · [Impactos de Kenney](public/audio/kenney-impact/License.txt)
