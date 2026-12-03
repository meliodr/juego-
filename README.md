# IMPACT: BEYOND V49 · Puerto Delta

Prototipo web de vuelo, combate y rescate. Este repositorio contiene la edición de código de V49 y el generador con su licencia. La rama histórica de Unreal conserva su flujo de trabajo.

## Jugar en local

Instala las dependencias y abre el servidor de desarrollo.

```sh
npm ci
npm run dev
```

Abre [Puerto Delta](http://127.0.0.1:5173/?v49=1) y pulsa **Enter** para aceptar la alerta. El arranque estándar usa el héroe simple y el entorno procedural.

Para comprobar el empaquetado, ejecuta `npm run build`. Los controles, las pruebas de V49 y las mediciones previas están descritos en [V49.md](V49.md).

## Modelos opcionales

Si dispones de una copia autorizada, coloca el archivo con su nombre original en la ruta indicada antes de ejecutar `npm run build`. Si usas `npm run dev`, reinicia ese servidor después de incorporar el archivo.

| Modelo | Ruta dentro de la copia local | Entrada de juego |
| --- | --- | --- |
| H01 animado | `public/assets/hero-v49/H01-muscular.glb` | [Versión con H01](http://127.0.0.1:5173/?v49=1&hero=rig) |
| Bahía V47R | `public/assets/bahia-vector-v47r/Bahia_Vector_V47R_Malecon_18_piezas.glb` | [Malecón V47R](http://127.0.0.1:5173/?bahia=1) |

Las capturas y los informes de prueba se generan en `output/`. Las pruebas que verifican el H01 o el modelo Bahía requieren sus respectivos archivos locales.
