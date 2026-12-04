# Revestimientos del mundo

El travertino, el cobre patinado, la terracota y el hormigón visto proceden de una lámina original generada con ImageGen de OpenAI para IMPACT: BEYOND. El proyecto conserva la [lámina de cuatro materiales](../../../arte/referencias-mundo/04-acabados.png) y la [descripción usada para generarla](../../../arte/referencias-mundo/prompts.json). No se incorporaron fotografías ni paquetes de terceros para estos cuatro acabados.

El [preparador de texturas](../../../scripts/preparar-revestimientos.py) suaviza la unión de bordes y genera dos atlas. `revestimientos.webp` mide 1024 × 1024 y contiene el color de las cuatro muestras. `relieve-acabado.webp` mide 512 × 512 y conserva sin pérdida el relieve en rojo, la rugosidad en verde y el metal expuesto en azul. Estos últimos son estimaciones artísticas derivadas del color. En el mapa del cobre, las zonas de pátina son más rugosas que el metal expuesto.
