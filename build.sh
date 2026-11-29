#!/bin/sh
# Genera index.html a partir de src/ (Three.js r149 incluido en línea)
set -e
[ -f three.min.js ] || curl -sL https://unpkg.com/three@0.149.0/build/three.min.js -o three.min.js
{ cat src/head.html; echo '<script>'; cat three.min.js; echo '</script><script>'; cat src/oceano.js src/fisica.js src/juego.js; echo '</script></body></html>'; } > index.html
echo "index.html generado"
