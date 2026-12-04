# Arte de Mundo Vivo

Se generaron tres originales con ImageGen para la edición local de IMPACT: BEYOND. La portada ilustra la fantasía de vuelo. El atlas toma como referencia la proyección equirectangular calculada a partir de la elevación real del planeta. El minimapa utiliza un bisel transparente cuyo indicador gira con el norte.

| Original | Uso en el juego |
| --- | --- |
| [portada.png](portada.png) | Fondo del menú principal |
| [atlas.png](atlas.png) | Relieve ilustrado del atlas y pigmento del radar local |
| [bisel.png](bisel.png) | Borde giratorio del minimapa |

La [proyección de referencia](proyeccion-real.png) conserva la distribución de costas y lagos tomada del juego. Las [instrucciones de generación](prompts.json) acompañan los originales. Las versiones WebP se sirven desde `public/assets/mundo-vivo`. Las imágenes de las tarjetas de escenarios proceden de capturas del juego. Las carreteras, construcciones, marcadores y fenómenos se dibujan con coordenadas de la simulación.
## Materiales del terreno y de los kaijus

Los tres muestrarios originales se generaron con ImageGen de OpenAI para este juego a partir de las [instrucciones de materiales](prompts-materiales.json). Son creaciones del proyecto. No se incorporaron fotografías ni muestras de terceros en estas doce superficies. Se conservaron los originales completos.

| Referencia original | Materiales derivados | Uso en la edición web |
| --- | --- | --- |
| [Geología](geologia.png) | Granito, basalto, arenisca y pizarra | Rocas y afloramientos, con variaciones de silueta y orientación de estratos. WebP en `public/assets/geologia`. |
| [Suelos](suelo.png) | Pradera, mantillo húmedo, grava y arena | Cuatro capas que se mezclan sobre el relieve. Color y microrelieve en `public/assets/terreno/sustratos.webp`. |
| [Pieles de kaijus](kaijus.png) | Escamas oscuras, nácar, placas volcánicas y escudos glaciales | Color y relieve en los cuatro modelos animados. WebP en `public/assets/kaijus`. |
