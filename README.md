# Mar isométrico

Maqueta 3D de un trozo de océano en vista isométrica, con físicas reales. Hecha con Three.js, sin servidor: basta abrir `index.html` en el navegador.

## Qué tiene

- **Olas de Gerstner**: suma de 8 trenes de olas con crestas afiladas, reflejo del cielo, brillo del sol, espuma y luz a través de las crestas.
- **Agua interactiva**: ecuación de onda en tiempo real; los objetos, las salpicaduras, la lluvia y el barco generan ondas que se propagan y rebotan en las paredes.
- **Flotación de Arquímedes**: cada objeto tiene su densidad y flota o se hunde (barril, caja, pelota, piedra), arrastrado por la corriente de las olas.
- **Barco con física**: hélice, timón y quilla; cabecea y se balancea con las olas y deja estela.
- **Boyas amarradas** al fondo con cuerda.
- Viento (calma → temporal), hora del día (amanecer → atardecer) y lluvia.

## Controles

| Acción | Control |
|---|---|
| Mover el barco | WASD o flechas |
| Soltar objeto / onda | Clic en el agua |
| Girar la vista | Arrastrar con el ratón |
| Zoom | Rueda |

## Estructura

- `index.html`: el juego completo en un solo archivo
- `src/oceano.js`: olas, campo de ondas y shaders del agua
- `src/fisica.js`: cuerpos rígidos, flotación, barco y salpicaduras
- `src/juego.js`: cielo, boyas, controles y bucle principal
- `build.sh`: vuelve a generar `index.html` a partir de `src/`
- `electron/`: para empaquetarlo como programa de escritorio:
  `npx @electron/packager electron MarIsometrico --platform=win32 --arch=x64` (copiando antes `index.html` dentro de `electron/`)
