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
npm test                                  # API y Reponer, con bases SQLite temporales (no tocan Turso)
cd ..
node --test test/*.test.mjs               # lógica del escáner (Fase 2) y de Reponer (Fase 3)
```

## Escáner (Fase 2)

En el celular la app abre directo en la cámara. **Vender**: cada lectura suma una unidad, los botones de arriba suman lo más vendido y **Cobrar** pide solo el medio de pago y el billete con que pagan. **Recibir**: escanear el código de una caja suma todas sus unidades; un código que no existe se puede registrar como producto nuevo o como caja de un producto. Sin cámara se puede escribir el código o usar un lector USB.

La cámara del navegador solo funciona en https (GitHub Pages lo es). El lector usa el `BarcodeDetector` del navegador cuando existe y, si no (iPhone), la copia de ZXing en `vendor/barcode-detector/`. La app se puede instalar en el celular desde el menú del navegador.

## Reponer: orden de compra por WhatsApp (Fase 3)

En **Por acabarse** (la campana del escáner, o Alertas en el panel) cada producto tiene **+ Pedido**: lo añade a la orden de compra en borrador de su proveedor con la cantidad sugerida, y **Añadir todo lo que falta** los pone todos de una vez. Si el producto no tiene proveedor, la app pregunta quién se lo trae y lo recuerda. En **Orden de compra** se pueden buscar y añadir otros productos, subir o bajar de a una caja (o tocar la cantidad para elegir otra de un toque) y, al final, **Enviar por WhatsApp** abre el chat del proveedor con toda la lista escrita (enlace `wa.me`, sin costo). Cuando llega, **Ya llegó** lo abre en el escáner: se escanea lo que vino o se toca **Llegó todo**, y lo que no llegó queda como faltante.

Cantidad sugerida = lo que falta para llegar al máximo, redondeado hacia arriba al múltiplo. Si el producto no tiene máximo se usa el doble del mínimo, y si no tiene múltiplo, las unidades de su caja registrada en el escáner. Ambos se pueden fijar en la ficha del producto, junto con el proveedor.

## Servidor despierto (CDI-25)

Render, en su plan gratis, apaga el servidor tras 15 minutos sin visitas y tarda cerca de un minuto en despertarlo. El flujo `.github/workflows/despertar-api.yml` lo visita cada 10 minutos de 7 a. m. a medianoche (hora de Lima), para que la app responda rápido en el horario de la bodega. Fuera de ese horario el servidor se duerme y ahorra horas del plan gratis (750 al mes). Se puede pausar desde la pestaña Actions de GitHub.

## Probar el frontend con el backend local

En la consola del navegador:

```js
localStorage.setItem("ci_api", "http://localhost:3000/api")
```

Para volver a la API de Render: `localStorage.removeItem("ci_api")`.
