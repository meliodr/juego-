# Música original de IMPACT: BEYOND

La edición pública incluye dos composiciones instrumentales para la exploración, el vuelo y las escenas del mundo. Todos los instrumentos se sintetizaron localmente mediante osciladores y ruido seudoaleatorio reproducible.

| Archivo | Composición |
| --- | --- |
| [MX_HorizonteLibre.wav](MX_HorizonteLibre.wav) | **Horizonte Libre** combina arpegios y una melodía instrumental para la exploración. |
| [MX_PulsoDeAltura.wav](MX_PulsoDeAltura.wav) | **Pulso de Altura** combina bajo electrónico, percusión sincopada y sintetizadores para los momentos de mayor intensidad. |

Ambas piezas tienen 16 compases en 4/4 a 108 BPM. Cada WAV contiene 1.706.667 cuadros de audio estéreo PCM de 16 bits a 48 kHz. Las colas instrumentales y la reverberación continúan al principio del archivo para permitir la reproducción en bucle.

## Mezcla en el juego

El reproductor elige una pista según el entorno y la acción. Al acercarte a la radio de una tienda a pie, la música se filtra como si saliera del altavoz y cambia de posición en estéreo al girar. Puedes ajustar el volumen en **Opciones → Volumen de música**. Una compilación local admite pistas adicionales en las escenas que tienen un archivo disponible. [Selección de escenas y mezcla](../../src/audio/worldScore.ts)

## Reproducir y verificar los WAV

Desde esta carpeta, ejecuta `node render_score.mjs --check` para consultar la duración, los niveles, la continuidad del bucle y el SHA-256 de cada archivo. Para volver a sintetizar las composiciones, ejecuta `node render_score.mjs`. [Composición y renderizador](render_score.mjs) · [Mediciones de los archivos originales](validacion.json)
