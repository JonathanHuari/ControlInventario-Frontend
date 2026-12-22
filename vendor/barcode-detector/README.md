# Lector de códigos (copia local)

Archivos copiados sin cambios de los paquetes de npm, para que el escáner funcione
desde GitHub Pages sin depender de un CDN y también sin conexión:

- `ponyfill.js` y `zxing-exported.js`: [barcode-detector](https://github.com/Sec-ant/barcode-detector) 3.2.6, licencia MIT (`LICENSE-barcode-detector`).
- `zxing_reader.wasm`: [zxing-wasm](https://github.com/Sec-ant/zxing-wasm) 3.1.9, licencia MIT (`LICENSE-zxing-wasm`), compilado de [zxing-cpp](https://github.com/zxing-cpp/zxing-cpp), licencia Apache 2.0.

SHA-256 del `.wasm`: `98354cd653ca45dd875673c34ab4b0e995672f3eda758d6ab79a1ed8b77811f1` (el mismo que trae `ZXING_WASM_SHA256`).

Para actualizar: `npm pack barcode-detector zxing-wasm`, copiar `dist/es/ponyfill.js`, `dist/es/zxing-exported.js` y `dist/reader/zxing_reader.wasm`, y cambiar la versión del caché en `sw.js`.
