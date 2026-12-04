# Música original para IMPACT BEYOND

| Archivo | Uso previsto | Motivo |
| --- | --- | --- |
| `MX_HorizonteLibre.wav` | Vuelo libre y exploración | Pulso indie instrumental, arpegios pulsados y melodía luminosa |
| `MX_PulsoDeAltura.wav` | Vuelo rápido y momentos de impacto | Bajo electrónico, percusión sincopada y sintetizadores |

Las dos piezas se compusieron para esta entrega. Todos los instrumentos se sintetizaron localmente con osciladores y ruido seudoaleatorio reproducible. No se incorporaron grabaciones, muestras, letras, melodías ni partes extraídas de canciones de terceros. El render no requiere cuentas, servicios externos ni bibliotecas musicales.

Ambas piezas tienen 16 compases en 4/4 a 108 BPM. Los WAV contienen 1.706.667 cuadros de audio estéreo PCM de 16 bits a 48 kHz. Las colas instrumentales y la reverberación continúan al inicio del archivo para permitir la reproducción en bucle. El primer cuadro marca el primer tiempo del compás uno.

`render_score.mjs` incluye la composición, los instrumentos, la mezcla y la verificación de los archivos. Desde esta carpeta, `node render_score.mjs` vuelve a generar los WAV y `node render_score.mjs --check` comprueba los existentes. `validacion.json` registra los niveles, la unión del bucle y el SHA-256 de cada WAV.

## Mezcla durante el juego

La música arranca con *Horizonte Libre*. Tras 0,8 segundos de vuelo a 44 m/s, o a 22 m/s con impulso activo, entra *Pulso de Altura*. La exploración recupera su pista tras 2,6 segundos en tierra o por debajo de 30 m/s fuera del rango de impulso. Las pistas comparten reloj y se funden en poco menos de un pulso a partir del siguiente tiempo musical.

El impulso refuerza el cuerpo del viento y el freno abre una capa de aire estéreo. La ciudad y el oleaje pierden peso con la altura. Los golpes fuertes bajan momentáneamente la música y el ambiente. La pausa y el atlas silencian el juego y conservan el punto de reproducción.
