# ControlInventario

Aplicación web de control de inventario (Taller de Proyectos 2). Frontend en HTML, CSS y JavaScript sin frameworks (`index.html`, `style.css`, `app.js`); backend en Node.js (`backend/`) con base de datos Turso (libSQL).

## Puesta en marcha del backend

```bash
cd backend
npm install
cp .env.example .env          # completa TURSO_DATABASE_URL y TURSO_AUTH_TOKEN
node db-init.js               # solo en una base nueva: crea productos y movimientos
npm start
```

## Migraciones

Están en `backend/migrations/` y cada una tiene `up` y `down`. El servidor aplica las pendientes cada vez que arranca, así que en Render basta con desplegar; también se pueden manejar a mano:

```bash
npm run migrate:estado   # cuáles están aplicadas
npm run migrate          # aplica las pendientes
npm run migrate:down     # revierte la última
```

Revertir `002_ventas` borra las ventas registradas.

## Pruebas

```bash
cd backend
npm test                                  # API, con una base SQLite temporal (no toca Turso)
cd ..
node --test test/pos-logica.test.mjs      # lógica del escáner (Fase 2)
```

## Escáner (Fase 2)

En el celular la app abre directo en la cámara. **Vender**: cada lectura suma una unidad, los botones de arriba suman lo más vendido y **Cobrar** pide solo el medio de pago y el billete con que pagan. **Recibir**: escanear el código de una caja suma todas sus unidades; un código que no existe se puede registrar como producto nuevo o como caja de un producto. Sin cámara se puede escribir el código o usar un lector USB.

La cámara del navegador solo funciona en https (GitHub Pages lo es). El lector usa el `BarcodeDetector` del navegador cuando existe y, si no (iPhone), la copia de ZXing en `vendor/barcode-detector/`. La app se puede instalar en el celular desde el menú del navegador.

## Probar el frontend con el backend local

En la consola del navegador:

```js
localStorage.setItem("ci_api", "http://localhost:3000/api")
```

Para volver a la API de Render: `localStorage.removeItem("ci_api")`.
