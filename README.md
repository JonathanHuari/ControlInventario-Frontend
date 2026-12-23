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

## Cuentas por bodega, dueño y cajero (HU14 y HU16)

Cada bodega entra con su cuenta y la API le devuelve solo sus datos: todas las tablas llevan `bodega_id` y cada consulta se limita a la bodega de la sesión. Dos bodegas pueden tener el mismo código de barras y su propio correlativo `PROD001`.

- **Crear mi bodega:** nombre de la bodega, tu nombre, celular y contraseña. Quien la crea es el dueño.
- **Entrar:** el dueño entra con su celular y contraseña. Ese celular queda abierto para la bodega 90 días.
- **¿Quién atiende?:** en ese celular, cada persona toca su nombre y pone su PIN de 4 números. **Cambiar** (en el menú o la inicial redonda del escáner) vuelve a esa pantalla. **Cerrar la bodega en este celular** obliga a entrar otra vez con contraseña.
- **Tu equipo** (solo el dueño): agregar cajeros con nombre y PIN, cambiar PIN, quitar a alguien y ponerse su propio PIN.
- **Dueño:** todo. **Cajero:** vende, fía, cobra fiado, recibe mercadería, registra entradas y salidas y ve stock y precios. No ve costos ni ganancias (la API no se los envía), no crea ni edita productos, no ajusta stock, no envía ni cancela pedidos, no edita proveedores ni topes de fiado y no ve Tu bodega ni el reporte.

Las sesiones se firman con `AUTH_SECRET` (sin dependencias nuevas: `scrypt` y HMAC de `node:crypto`). La sesión de una persona dura 12 horas; 5 intentos fallidos de contraseña o PIN bloquean 15 minutos.

Variables nuevas en Render:

- `AUTH_SECRET`: obligatoria, al menos 32 caracteres al azar (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). Sin ella el servidor no arranca ni migra.
- `CELULAR_DUENO_BODEGA_1`: el celular del dueño de los datos que ya existían. La migración `009_bodegas` deja todo lo existente en la bodega 1; la primera persona que cree su bodega con ese celular la recibe como dueño (solo mientras la bodega 1 no tenga usuarios).

## Migraciones

Están en `backend/migrations/` y cada una tiene `up` y `down`. El servidor aplica las pendientes cada vez que arranca, así que en Render basta con desplegar; también se pueden manejar a mano:

```bash
npm run migrate:estado   # cuáles están aplicadas
npm run migrate          # aplica las pendientes
npm run migrate:down     # revierte la última
```

Revertir `002_ventas` borra las ventas registradas. Revertir `009_bodegas` borra las cuentas y solo funciona si ningún código interno, de barras o de caja se repite entre bodegas.

Una migración puede marcarse con `sinClavesForaneas: true` y armar sus sentencias con una función (`up(db)`): corre con `db.migrate` de `@libsql/client`, en una transacción con las claves foráneas apagadas. `009_bodegas` lo usa para rehacer `productos` y `empaques` copiando su propia definición sin el `UNIQUE` global de `codigo`; si no reconoce la definición, falla sin tocar nada.

## Pruebas

```bash
cd backend
npm test                                  # API y Reponer, con bases SQLite temporales (no tocan Turso)
cd ..
node --test test/*.test.mjs               # lógica del escáner (Fase 2), Reponer (Fase 3) y el panel (Fase 4)
```

## Escáner (Fase 2)

En el celular la app abre directo en la cámara. **Vender**: cada lectura suma una unidad, los botones de arriba suman lo más vendido y **Cobrar** pide solo el medio de pago y el billete con que pagan. **Recibir**: escanear el código de una caja suma todas sus unidades; un código que no existe se puede registrar como producto nuevo o como caja de un producto. Sin cámara se puede escribir el código o usar un lector USB.

Para vender varios seguidos basta con escanear uno tras otro; el mismo producto suma otra unidad al retirarlo y volver a apuntar. **Buscar en la lista** agrega productos tocando, sin escanear. Cada producto nuevo recibe solo un código interno correlativo (`PROD015`, `PROD016`…, siguiendo al mayor `PROD` existente) y el código de barras es opcional; se escanea por el código de barras o por el interno.

La cámara del navegador solo funciona en https (GitHub Pages lo es). El lector usa el `BarcodeDetector` del navegador cuando existe y, si no (iPhone), la copia de ZXing en `vendor/barcode-detector/`. La app se puede instalar en el celular desde el menú del navegador.

## Reponer: orden de compra por WhatsApp (Fase 3)

En **Por acabarse** (la campana del escáner, o Alertas en el panel) cada producto tiene **+ Pedido**: lo añade a la orden de compra en borrador de su proveedor con la cantidad sugerida, y **Añadir todo lo que falta** los pone todos de una vez. Si el producto no tiene proveedor, la app pregunta quién se lo trae y lo recuerda. Con el buscador de **Por acabarse** o de **Orden de compra** se puede pedir cualquier producto, aunque no esté bajo el mínimo, y cada orden en borrador ofrece a un toque los demás productos de ese proveedor. En **Orden de compra** se pueden subir o bajar de a una caja (o tocar la cantidad para elegir otra de un toque) y, al final, **Enviar por WhatsApp** abre el chat del proveedor con toda la lista escrita (enlace `wa.me`, sin costo). Cuando llega, **Ya llegó** lo abre en el escáner: se escanea lo que vino o se toca **Llegó todo**, y lo que no llegó queda como faltante. **Historial de pedidos** muestra todos los pedidos por día, con filtros por estado y proveedor; al tocar uno se ve qué se pidió, qué llegó y las fechas.

Cantidad sugerida = lo que falta para llegar al máximo, redondeado hacia arriba al múltiplo. Si el producto no tiene máximo se usa el doble del mínimo, y si no tiene múltiplo, las unidades de su caja registrada en el escáner. Ambos se pueden fijar en la ficha del producto, junto con el proveedor.

## Tu bodega: el panel para entender el negocio (Fase 4)

Es el panel principal de la app (**Tu bodega** en el menú) y, en el celular, que sigue abriendo en el escáner, se ve a pantalla completa tocando el monto de **Hoy**. Con un toque se cambia entre **Hoy**, **7 días** y **30 días**, sin escribir fechas. Muestra cuánto vendiste y cuánto te quedó (precio menos costo), comparado con el mismo día de la semana pasada a la misma hora o con la semana anterior; las ventas por hora o por día; cuatro tarjetas (ventas, mercadería a costo, productos bajo el mínimo y pedidos en camino); lo más vendido por ventas o por ganancia; cómo te pagaron; cuántos días te dura cada producto (rojo menos de 3, ámbar 3 a 7, verde más de 7) con **+ Pedido**; los productos que no se venden hace 2 semanas y la plata parada en ellos; y un mapa de calor con tus horas fuertes.

Todo llega en una sola llamada, `GET /api/panel?dias=1|7|30`, ya sumado en la base; cada período se pide una vez y se guarda un minuto. Las ventas se guardan en UTC y el panel las cuenta en hora de Lima. Desde la migración `006_panel` cada línea de venta guarda el costo del momento, para que la ganancia no cambie si después se edita el costo; las ventas anteriores usan el costo actual del producto.

### Reporte del día o del mes (HU36)

Al final del panel, **Del día** o **Del mes** arma una hoja A4 con lo vendido, la ganancia, las ventas por medio de pago y la caja (lo cobrado más los abonos de fiado; lo fiado queda por cobrar), lo más vendido, los productos bajo el mínimo y las ventas por hora o por día, y abre la ventana de impresión, donde se puede imprimir o **Guardar como PDF**. No usa librerías: la hoja es HTML con estilos de impresión (`reporte.css`). Los datos llegan en una sola llamada, `GET /api/reporte?periodo=dia|mes`; el mes va desde el día 1 hasta este momento, en hora de Lima. La app todavía no registra cierres de caja por turno (HU24), así que el reporte cuadra la caja del período completo.

## Servidor despierto (CDI-25)

Render, en su plan gratis, apaga el servidor tras 15 minutos sin visitas y tarda cerca de un minuto en despertarlo. El flujo `.github/workflows/despertar-api.yml` lo visita cada 10 minutos de 7 a. m. a medianoche (hora de Lima), para que la app responda rápido en el horario de la bodega. Fuera de ese horario el servidor se duerme y ahorra horas del plan gratis (750 al mes). Se puede pausar desde la pestaña Actions de GitHub.

## Probar el frontend con el backend local

En la consola del navegador:

```js
localStorage.setItem("ci_api", "http://localhost:3000/api")
```

Para volver a la API de Render: `localStorage.removeItem("ci_api")`.
