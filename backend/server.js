require("dotenv").config();

const http = require("node:http");
const { createClient } = require("@libsql/client");
const { subir } = require("./migrate");
const { manejarReponer, prepararReposicion, aplicarReposicion } = require("./reponer");
const { manejarPanel } = require("./panel");
const { manejarReporte } = require("./reporte");
const { manejarClientes, unCliente } = require("./clientes");
const { obtenerSecreto } = require("./auth");
const cuentas = require("./cuentas");

const PORT = process.env.PORT || 3000;

// Origen permitido para CORS (por ejemplo la URL del frontend).
// Si no se define, se acepta cualquier origen como antes.
const ORIGEN_PERMITIDO = process.env.CORS_ORIGIN || "*";

const db = createClient({
    url: process.env.TURSO_DATABASE_URL,
    authToken: process.env.TURSO_AUTH_TOKEN
});

// Error con código HTTP, para responder 400/401/403/404/409 en lugar de 500
class ErrorHttp extends Error {
    constructor(status, mensaje) {
        super(mensaje);
        this.status = status;
    }
}

function responder(res, status, datos) {
    res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": ORIGEN_PERMITIDO
    });

    res.end(JSON.stringify(datos));
}

function leerBody(req) {
    return new Promise((resolve, reject) => {
        let body = "";

        req.on("data", chunk => {
            body += chunk;

            if (body.length > 1_000_000) {
                reject(new ErrorHttp(413, "Solicitud demasiado grande"));
                req.destroy();
            }
        });

        req.on("end", () => {
            try {
                const datos = JSON.parse(body || "{}");

                if (!datos || typeof datos !== "object" || Array.isArray(datos)) {
                    throw new Error();
                }

                resolve(datos);
            } catch {
                // D5: un JSON malformado es un error del cliente (400)
                reject(new ErrorHttp(400, "JSON inválido"));
            }
        });

        req.on("error", reject);
    });
}

// D6: SQLite guarda CURRENT_TIMESTAMP en UTC sin zona ("2026-12-12 22:35:00").
// Se devuelve en ISO 8601 con "Z" para que el navegador lo convierta bien.
function fechaIso(valor) {
    if (typeof valor !== "string") {
        return valor;
    }

    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(valor)) {
        return valor.replace(" ", "T") + "Z";
    }

    return valor;
}

// D2: el código se guarda siempre en mayúsculas
const normalizarCodigo = valor => String(valor || "").trim().toUpperCase();

// Montos en soles: número mayor o igual a cero, redondeado a 2 decimales.
// Devuelve null si no se envió el campo.
function leerMonto(valor, campo) {
    if (valor === undefined || valor === null || valor === "") {
        return null;
    }

    const monto = Number(valor);

    if (!Number.isFinite(monto) || monto < 0) {
        throw new ErrorHttp(400, `${campo} debe ser un número mayor o igual a cero`);
    }

    return Math.round(monto * 100) / 100;
}

// El cajero vende, fía, cobra y recibe; lo demás es del dueño
const exigirDueno = (yo, mensaje) => cuentas.exigirDueno(yo, mensaje, ErrorHttp);

function esErrorUnico(error) {
    return /UNIQUE constraint failed/i.test(String(error?.message));
}

// FIADO (Fase 4, Jira E08): la venta se anota a la cuenta de un cliente
// Código interno correlativo: PROD y tres dígitos, uno más que el mayor PROD
// que exista (PROD014 -> PROD015). Otros formatos (PRB-001, J3) no cuentan.
async function siguienteCodigo(cx, bodegaId) {
    const resultado = await cx.execute({
        sql: "SELECT codigo FROM productos WHERE bodega_id = ? AND UPPER(codigo) LIKE 'PROD%'",
        args: [bodegaId]
    });

    const mayor = resultado.rows.reduce((max, fila) => {
        const m = /^PROD(\d+)$/i.exec(String(fila.codigo));
        return m ? Math.max(max, Number(m[1])) : max;
    }, 0);

    return "PROD" + String(mayor + 1).padStart(3, "0");
}

// Un código (interno, de barras o de una caja) solo puede pertenecer a una cosa
// dentro de la bodega; otra bodega puede usar el mismo código de barras.
async function codigoEnUso(cx, bodegaId, codigo, excluirProducto = 0) {
    const resultado = await cx.execute({
        sql: `SELECT 1 FROM productos
              WHERE bodega_id = ? AND (UPPER(codigo) = ? OR UPPER(codigo_barras) = ?) AND id <> ?
              UNION ALL
              SELECT 1 FROM empaques WHERE bodega_id = ? AND UPPER(codigo) = ?`,
        args: [bodegaId, codigo, codigo, excluirProducto, bodegaId, codigo]
    });

    return resultado.rows.length > 0;
}

const MEDIOS_PAGO = ["EFECTIVO", "YAPE", "PLIN", "TARJETA", "FIADO"];

const productoConFecha = p => ({ ...p, created_at: fechaIso(p.created_at) });

// El cajero no ve el costo de los productos ni el de lo vendido
function sinCostos(fila, yo) {
    if (yo.rol === "dueno") {
        return fila;
    }

    const copia = { ...fila };
    delete copia.costo;
    delete copia.costo_unitario;
    return copia;
}

// ---------------------------------------------------------------
// Servidor
// ---------------------------------------------------------------

const server = http.createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", ORIGEN_PERMITIDO);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

    if (req.method === "OPTIONS") {
        res.writeHead(204);
        return res.end();
    }

    const url = new URL(req.url, `http://${req.headers.host}`);
    const ruta = url.pathname;

    try {
        // Estado de la API
        if (req.method === "GET" && ruta === "/api") {
            return responder(res, 200, {
                mensaje: "API Control de Inventario funcionando",
                base_datos: "Turso",
                version: "2.0.0"
            });
        }

        // Crear bodega y entrar (públicas)
        if (await cuentas.manejarCuentasPublicas(req, res, ruta, { db, responder, leerBody, ErrorHttp })) {
            return;
        }

        if (!ruta.startsWith("/api/")) {
            return responder(res, 404, { error: "Ruta no encontrada" });
        }

        // Desde aquí todo exige sesión, y cada consulta se limita a la bodega de quien entró
        const yo = await cuentas.autenticar(req, db, ErrorHttp);

        if (await cuentas.manejarCuentas(req, res, ruta, { db, responder, leerBody, ErrorHttp, yo })) {
            return;
        }

        // Fase 4: panel para entender el negocio (panel.js), solo el dueño: muestra ganancias
        if (ruta === "/api/panel" || ruta === "/api/reporte") {
            exigirDueno(yo, "El panel y el reporte los ve el dueño");
        }

        if (await manejarPanel(req, res, ruta, url, { db, responder, ErrorHttp, yo })) {
            return;
        }

        // Reporte del día o del mes para imprimir o guardar en PDF (reporte.js)
        if (await manejarReporte(req, res, ruta, url, { db, responder, yo })) {
            return;
        }

        // Fase 3: proveedores y órdenes de compra (reponer.js)
        // Fase 4 (Jira E08): clientes, fiado y recordatorios (clientes.js)
        if (await manejarClientes(req, res, ruta, url, { db, responder, leerBody, ErrorHttp, yo, exigirDueno })) {
            return;
        }

        if (await manejarReponer(req, res, ruta, url, { db, responder, leerBody, ErrorHttp, fechaIso, yo, exigirDueno })) {
            return;
        }

        // -----------------------------------------------------------
        // Productos
        // -----------------------------------------------------------

        // Consultar productos
        if (req.method === "GET" && ruta === "/api/productos") {
            const resultado = await db.execute({
                sql: "SELECT * FROM productos WHERE bodega_id = ? ORDER BY id DESC",
                args: [yo.bodega_id]
            });

            return responder(
                res,
                200,
                resultado.rows.map(p => sinCostos(productoConFecha(p), yo))
            );
        }

        // Código interno que tendrá el próximo producto (para mostrarlo en la ficha)
        if (req.method === "GET" && ruta === "/api/productos/siguiente-codigo") {
            return responder(res, 200, { codigo: await siguienteCodigo(db, yo.bodega_id) });
        }

        // Registrar producto
        if (req.method === "POST" && ruta === "/api/productos") {
            exigirDueno(yo);
            const datos = await leerBody(req);

            // El código interno se asigna solo si no se envía; el de barras es opcional
            let codigo = normalizarCodigo(datos.codigo);
            const automatico = !codigo;
            const codigoBarras = normalizarCodigo(datos.codigo_barras) || null;
            const nombre = String(datos.nombre || "").trim();
            const categoria = String(datos.categoria || "").trim();
            const unidad = String(datos.unidad || "UND").trim();
            const stock = Number(datos.stock ?? 0);
            const stockMinimo = Number(datos.stock_minimo ?? 0);
            const precioVenta = leerMonto(datos.precio_venta, "El precio de venta") ?? 0;
            const costo = leerMonto(datos.costo, "El costo") ?? 0;

            if (!nombre) {
                return responder(res, 400, {
                    error: "El nombre es obligatorio"
                });
            }

            if (
                !Number.isInteger(stock) ||
                !Number.isInteger(stockMinimo) ||
                stock < 0 ||
                stockMinimo < 0
            ) {
                return responder(res, 400, {
                    error: "Stock y stock mínimo deben ser enteros no negativos"
                });
            }

            // Fase 3: proveedor, máximo y múltiplo (opcionales)
            const reposicion = await prepararReposicion(db, yo.bodega_id, datos, stockMinimo, ErrorHttp);

            // D1/D2: código repetido (sin importar mayúsculas) responde 409
            if (!automatico && await codigoEnUso(db, yo.bodega_id, codigo)) {
                return responder(res, 409, {
                    error: "Código ya registrado, incluso en productos desactivados"
                });
            }

            if (codigoBarras && await codigoEnUso(db, yo.bodega_id, codigoBarras)) {
                return responder(res, 409, {
                    error: "Ese código de barras ya pertenece a otro producto o a una caja"
                });
            }

            // Si dos productos se crean a la vez, el segundo toma el correlativo siguiente
            for (let intento = 0; ; intento++) {
                if (automatico) {
                    codigo = await siguienteCodigo(db, yo.bodega_id);
                }

                try {
                    const resultado = await db.execute({
                        sql: `
                            INSERT INTO productos
                            (bodega_id, codigo, codigo_barras, nombre, categoria, unidad, stock,
                             stock_minimo, precio_venta, costo)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        `,
                        args: [
                            yo.bodega_id,
                            codigo,
                            codigoBarras,
                            nombre,
                            categoria,
                            unidad,
                            stock,
                            stockMinimo,
                            precioVenta,
                            costo
                        ]
                    });

                    await aplicarReposicion(db, yo.bodega_id, Number(resultado.lastInsertRowid), reposicion);

                    return responder(res, 201, {
                        mensaje: "Producto registrado",
                        id: Number(resultado.lastInsertRowid),
                        codigo
                    });
                } catch (error) {
                    if (esErrorUnico(error) && automatico && intento < 3) {
                        continue;
                    }

                    if (esErrorUnico(error)) {
                        return responder(res, 409, {
                            error: "Código ya registrado"
                        });
                    }

                    throw error;
                }
            }
        }

        // Actualizar producto
        if (req.method === "POST" && ruta === "/api/productos/actualizar") {
            exigirDueno(yo);
            const datos = await leerBody(req);

            const id = Number(datos.id);
            // Sin código se conserva el actual; el de barras solo cambia si se envía
            const codigo = normalizarCodigo(datos.codigo) || null;
            const cambiaBarras = Object.hasOwn(datos, "codigo_barras");
            const codigoBarras = normalizarCodigo(datos.codigo_barras) || null;
            const nombre = String(datos.nombre || "").trim();
            const categoria = String(datos.categoria || "").trim();
            const unidad = String(datos.unidad || "UND").trim();
            const stockMinimo = Number(datos.stock_minimo ?? 0);
            // Si no se envían, se conservan los valores actuales
            const precioVenta = leerMonto(datos.precio_venta, "El precio de venta");
            const costo = leerMonto(datos.costo, "El costo");

            if (!Number.isInteger(id) || id <= 0 || !nombre) {
                return responder(res, 400, {
                    error: "Datos del producto inválidos"
                });
            }

            if (!Number.isInteger(stockMinimo) || stockMinimo < 0) {
                return responder(res, 400, {
                    error: "Stock mínimo inválido"
                });
            }

            const reposicion = await prepararReposicion(db, yo.bodega_id, datos, stockMinimo, ErrorHttp);

            if (codigo && await codigoEnUso(db, yo.bodega_id, codigo, id)) {
                return responder(res, 409, {
                    error: "Código ya registrado, incluso en productos desactivados"
                });
            }

            if (codigoBarras && await codigoEnUso(db, yo.bodega_id, codigoBarras, id)) {
                return responder(res, 409, {
                    error: "Ese código de barras ya pertenece a otro producto o a una caja"
                });
            }

            let resultado;

            try {
                resultado = await db.execute({
                    sql: `
                        UPDATE productos
                        SET codigo = COALESCE(?, codigo),
                            codigo_barras = CASE WHEN ? THEN ? ELSE codigo_barras END,
                            nombre = ?,
                            categoria = ?,
                            unidad = ?,
                            stock_minimo = ?,
                            precio_venta = COALESCE(?, precio_venta),
                            costo = COALESCE(?, costo)
                        WHERE id = ? AND bodega_id = ?
                    `,
                    args: [
                        codigo,
                        cambiaBarras ? 1 : 0,
                        codigoBarras,
                        nombre,
                        categoria,
                        unidad,
                        stockMinimo,
                        precioVenta,
                        costo,
                        id,
                        yo.bodega_id
                    ]
                });
            } catch (error) {
                if (esErrorUnico(error)) {
                    return responder(res, 409, {
                        error: "Código ya registrado"
                    });
                }

                throw error;
            }

            // D4: un ID inexistente responde 404
            if (resultado.rowsAffected === 0) {
                return responder(res, 404, {
                    error: "Producto no encontrado"
                });
            }

            await aplicarReposicion(db, yo.bodega_id, id, reposicion);

            return responder(res, 200, {
                mensaje: "Producto actualizado"
            });
        }

        // Desactivar producto
        if (req.method === "POST" && ruta === "/api/productos/desactivar") {
            exigirDueno(yo);
            const datos = await leerBody(req);
            const id = Number(datos.id);

            if (!Number.isInteger(id) || id <= 0) {
                return responder(res, 400, {
                    error: "ID de producto inválido"
                });
            }

            const resultado = await db.execute({
                sql: "UPDATE productos SET activo = 0 WHERE id = ? AND bodega_id = ?",
                args: [id, yo.bodega_id]
            });

            if (resultado.rowsAffected === 0) {
                return responder(res, 404, {
                    error: "Producto no encontrado"
                });
            }

            return responder(res, 200, {
                mensaje: "Producto desactivado"
            });
        }

        // -----------------------------------------------------------
        // Movimientos
        // -----------------------------------------------------------

        // Consultar movimientos
        if (req.method === "GET" && ruta === "/api/movimientos") {
            const resultado = await db.execute({
                sql: `
                    SELECT
                        m.*,
                        p.nombre AS producto,
                        p.codigo AS codigo_producto,
                        u.nombre AS usuario
                    FROM movimientos m
                    INNER JOIN productos p ON p.id = m.producto_id
                    LEFT JOIN usuarios u ON u.id = m.usuario_id
                    WHERE m.bodega_id = ?
                    ORDER BY m.id DESC
                `,
                args: [yo.bodega_id]
            });

            return responder(
                res,
                200,
                resultado.rows.map(m => ({
                    ...m,
                    created_at: fechaIso(m.created_at)
                }))
            );
        }

        // Registrar movimiento
        if (req.method === "POST" && ruta === "/api/movimientos") {
            const datos = await leerBody(req);

            const productoId = Number(datos.producto_id);
            const tipo = String(datos.tipo || "").toUpperCase();
            const cantidad = Number(datos.cantidad);
            const observacion = String(datos.observacion || "");

            if (!Number.isInteger(productoId) || productoId <= 0) {
                return responder(res, 400, {
                    error: "Producto inválido"
                });
            }

            if (!["ENTRADA", "SALIDA", "AJUSTE"].includes(tipo)) {
                return responder(res, 400, {
                    error: "Tipo inválido. Use ENTRADA, SALIDA o AJUSTE"
                });
            }

            if (
                !Number.isInteger(cantidad) ||
                cantidad < 0 ||
                (tipo !== "AJUSTE" && cantidad === 0)
            ) {
                return responder(res, 400, {
                    error: "Cantidad inválida"
                });
            }

            // El cajero registra entradas y salidas; el ajuste es del dueño
            if (tipo === "AJUSTE") {
                exigirDueno(yo);
            }

            const tx = await db.transaction("write");

            try {
                const producto = await tx.execute({
                    sql: "SELECT stock, activo FROM productos WHERE id = ? AND bodega_id = ?",
                    args: [productoId, yo.bodega_id]
                });

                if (producto.rows.length === 0) {
                    await tx.rollback();

                    return responder(res, 404, {
                        error: "Producto no encontrado"
                    });
                }

                // D3: no se aceptan movimientos de productos desactivados
                if (Number(producto.rows[0].activo) === 0) {
                    await tx.rollback();

                    return responder(res, 409, {
                        error: "El producto está desactivado"
                    });
                }

                const stockActual = Number(producto.rows[0].stock);
                let nuevoStock;

                if (tipo === "ENTRADA") {
                    nuevoStock = stockActual + cantidad;
                } else if (tipo === "SALIDA") {
                    nuevoStock = stockActual - cantidad;
                } else {
                    // AJUSTE establece el stock real indicado
                    nuevoStock = cantidad;
                }

                if (nuevoStock < 0) {
                    await tx.rollback();

                    return responder(res, 400, {
                        error: "Stock insuficiente para realizar la salida"
                    });
                }

                await tx.execute({
                    sql: `
                        INSERT INTO movimientos
                        (bodega_id, usuario_id, producto_id, tipo, cantidad, observacion)
                        VALUES (?, ?, ?, ?, ?, ?)
                    `,
                    args: [
                        yo.bodega_id,
                        yo.id,
                        productoId,
                        tipo,
                        cantidad,
                        observacion
                    ]
                });

                await tx.execute({
                    sql: "UPDATE productos SET stock = ? WHERE id = ? AND bodega_id = ?",
                    args: [nuevoStock, productoId, yo.bodega_id]
                });

                await tx.commit();

                return responder(res, 201, {
                    mensaje: "Movimiento registrado",
                    stock_actual: nuevoStock
                });

            } catch (error) {
                await tx.rollback();
                throw error;
            }
        }

        // Alertas de stock mínimo
        if (req.method === "GET" && ruta === "/api/alertas/stock") {
            const resultado = await db.execute({
                sql: `
                    SELECT *
                    FROM productos
                    WHERE bodega_id = ?
                      AND activo = 1
                      AND stock <= stock_minimo
                    ORDER BY stock ASC
                `,
                args: [yo.bodega_id]
            });

            return responder(
                res,
                200,
                resultado.rows.map(p => sinCostos(productoConFecha(p), yo))
            );
        }

        // -----------------------------------------------------------
        // Ventas
        // -----------------------------------------------------------

        // Consultar ventas con su detalle (las 200 más recientes)
        if (req.method === "GET" && ruta === "/api/ventas") {
            const ventas = await db.execute({
                sql: `
                    SELECT v.*, u.nombre AS usuario
                    FROM ventas v
                    LEFT JOIN usuarios u ON u.id = v.usuario_id
                    WHERE v.bodega_id = ?
                    ORDER BY v.id DESC
                    LIMIT 200
                `,
                args: [yo.bodega_id]
            });

            const detalle = await db.execute({
                sql: `
                    SELECT d.*, p.nombre AS producto, p.codigo AS codigo_producto
                    FROM venta_detalle d
                    INNER JOIN productos p ON p.id = d.producto_id
                    WHERE d.bodega_id = ? AND d.venta_id IN (
                        SELECT id FROM ventas WHERE bodega_id = ? ORDER BY id DESC LIMIT 200
                    )
                    ORDER BY d.id
                `,
                args: [yo.bodega_id, yo.bodega_id]
            });

            return responder(
                res,
                200,
                ventas.rows.map(v => ({
                    ...v,
                    created_at: fechaIso(v.created_at),
                    detalle: detalle.rows
                        .filter(d => Number(d.venta_id) === Number(v.id))
                        .map(d => sinCostos(d, yo))
                }))
            );
        }

        // Registrar venta: { items: [{ producto_id, cantidad }] }
        // El precio se toma de la base de datos, no del navegador.
        if (req.method === "POST" && ruta === "/api/ventas") {
            const datos = await leerBody(req);
            const items = Array.isArray(datos.items) ? datos.items : [];

            // Fase 2: medio de pago y, en efectivo, con cuánto pagó el cliente
            const medioPago = String(datos.medio_pago || "EFECTIVO").trim().toUpperCase();
            const recibido = leerMonto(datos.recibido, "El monto recibido");

            if (!MEDIOS_PAGO.includes(medioPago)) {
                return responder(res, 400, {
                    error: `Medio de pago inválido. Use ${MEDIOS_PAGO.join(", ")}`
                });
            }

            if (items.length === 0 || items.length > 100) {
                return responder(res, 400, {
                    error: "La venta debe tener entre 1 y 100 productos"
                });
            }

            // Fase 4 (E08): cliente opcional; el fiado lo exige
            const clienteId = datos.cliente_id === undefined || datos.cliente_id === null || datos.cliente_id === ""
                ? null
                : Number(datos.cliente_id);

            if (clienteId !== null && (!Number.isInteger(clienteId) || clienteId <= 0)) {
                return responder(res, 400, { error: "Cliente inválido" });
            }

            if (medioPago === "FIADO" && clienteId === null) {
                return responder(res, 400, { error: "Para fiar, elige primero a qué cliente" });
            }

            // Une líneas repetidas del mismo producto
            const cantidades = new Map();

            for (const item of items) {
                const productoId = Number(item?.producto_id);
                const cantidad = Number(item?.cantidad);

                if (
                    !Number.isInteger(productoId) || productoId <= 0 ||
                    !Number.isInteger(cantidad) || cantidad <= 0
                ) {
                    return responder(res, 400, {
                        error: "Cada producto necesita un ID válido y una cantidad entera mayor que cero"
                    });
                }

                cantidades.set(
                    productoId,
                    (cantidades.get(productoId) || 0) + cantidad
                );
            }

            const tx = await db.transaction("write");

            try {
                const lineas = [];

                for (const [productoId, cantidad] of cantidades) {
                    const resultado = await tx.execute({
                        sql: `SELECT id, nombre, stock, activo, precio_venta, costo
                              FROM productos WHERE id = ? AND bodega_id = ?`,
                        args: [productoId, yo.bodega_id]
                    });

                    const p = resultado.rows[0];

                    if (!p) {
                        await tx.rollback();
                        return responder(res, 404, {
                            error: `Producto ${productoId} no encontrado`
                        });
                    }

                    if (Number(p.activo) === 0) {
                        await tx.rollback();
                        return responder(res, 409, {
                            error: `${p.nombre} está desactivado`
                        });
                    }

                    if (Number(p.stock) < cantidad) {
                        await tx.rollback();
                        return responder(res, 400, {
                            error: `Stock insuficiente de ${p.nombre} (quedan ${p.stock})`
                        });
                    }

                    const precio = Number(p.precio_venta);

                    lineas.push({
                        productoId,
                        cantidad,
                        precio,
                        // Fase 4: el costo del momento, para que la ganancia no cambie
                        // si después se edita el costo del producto
                        costo: Number(p.costo) || 0,
                        subtotal: Math.round(precio * cantidad * 100) / 100,
                        nuevoStock: Number(p.stock) - cantidad
                    });
                }

                const total = Math.round(
                    lineas.reduce((suma, l) => suma + l.subtotal, 0) * 100
                ) / 100;

                // El monto recibido solo tiene sentido en efectivo
                const recibidoEfectivo = medioPago === "EFECTIVO" ? recibido : null;

                if (recibidoEfectivo !== null && recibidoEfectivo < total) {
                    await tx.rollback();
                    return responder(res, 400, {
                        error: `El monto recibido no alcanza para el total de S/ ${total.toFixed(2)}`
                    });
                }

                // Fase 4 (E08): el cliente debe existir; al fiado se respeta su tope
                if (clienteId !== null) {
                    const cli = (await tx.execute({
                        sql: "SELECT id, nombre, tope, activo FROM clientes WHERE id = ? AND bodega_id = ?",
                        args: [clienteId, yo.bodega_id]
                    })).rows[0];

                    if (!cli || Number(cli.activo) === 0) {
                        await tx.rollback();
                        return responder(res, 404, { error: "Cliente no encontrado" });
                    }

                    // Pasar el tope de un cliente es decisión del dueño
                    if (datos.pasar_tope === true && medioPago === "FIADO") {
                        exigirDueno(yo, "Solo el dueño puede fiar por encima del tope");
                    }

                    if (medioPago === "FIADO" && cli.tope !== null && datos.pasar_tope !== true) {
                        const deuda = (await tx.execute({
                            sql: `SELECT COALESCE(SUM(CASE WHEN tipo = 'CARGO' THEN monto ELSE -monto END), 0) AS saldo
                                  FROM fiado WHERE cliente_id = ? AND bodega_id = ?`,
                            args: [clienteId, yo.bodega_id]
                        })).rows[0];
                        const despues = Math.round((Number(deuda.saldo) + total) * 100) / 100;

                        if (despues > Number(cli.tope) + 0.005) {
                            await tx.rollback();
                            return responder(res, 409, {
                                error: `Con esta compra ${cli.nombre} debería S/ ${despues.toFixed(2)} y pasa su tope de S/ ${Number(cli.tope).toFixed(2)}`,
                                pasa_tope: true
                            });
                        }
                    }
                }

                const venta = await tx.execute({
                    sql: `INSERT INTO ventas (bodega_id, usuario_id, total, medio_pago, recibido, cliente_id)
                          VALUES (?, ?, ?, ?, ?, ?)`,
                    args: [yo.bodega_id, yo.id, total, medioPago, recibidoEfectivo, clienteId]
                });

                const ventaId = Number(venta.lastInsertRowid);

                if (medioPago === "FIADO" && total > 0) {
                    await tx.execute({
                        sql: `INSERT INTO fiado (bodega_id, usuario_id, cliente_id, tipo, monto, venta_id)
                              VALUES (?, ?, ?, 'CARGO', ?, ?)`,
                        args: [yo.bodega_id, yo.id, clienteId, total, ventaId]
                    });
                }

                for (const l of lineas) {
                    await tx.execute({
                        sql: `INSERT INTO venta_detalle
                              (bodega_id, venta_id, producto_id, cantidad, precio_unitario, subtotal, costo_unitario)
                              VALUES (?, ?, ?, ?, ?, ?, ?)`,
                        args: [yo.bodega_id, ventaId, l.productoId, l.cantidad, l.precio, l.subtotal, l.costo]
                    });

                    await tx.execute({
                        sql: `INSERT INTO movimientos
                              (bodega_id, usuario_id, producto_id, tipo, cantidad, observacion, venta_id)
                              VALUES (?, ?, ?, 'SALIDA', ?, ?, ?)`,
                        args: [yo.bodega_id, yo.id, l.productoId, l.cantidad, `Venta #${ventaId}`, ventaId]
                    });

                    await tx.execute({
                        sql: "UPDATE productos SET stock = ? WHERE id = ? AND bodega_id = ?",
                        args: [l.nuevoStock, l.productoId, yo.bodega_id]
                    });
                }

                await tx.commit();

                return responder(res, 201, {
                    mensaje: "Venta registrada",
                    id: ventaId,
                    total,
                    medio_pago: medioPago,
                    cliente: clienteId === null ? null : await unCliente(db, yo.bodega_id, clienteId),
                    recibido: recibidoEfectivo,
                    vuelto: recibidoEfectivo === null
                        ? null
                        : Math.round((recibidoEfectivo - total) * 100) / 100
                });
            } catch (error) {
                await tx.rollback();
                throw error;
            }
        }

        // -----------------------------------------------------------
        // Empaques (Fase 2): código de una caja o paquete y sus unidades
        // -----------------------------------------------------------

        if (req.method === "GET" && ruta === "/api/empaques") {
            const resultado = await db.execute({
                sql: `
                    SELECT e.*, p.nombre AS producto
                    FROM empaques e
                    INNER JOIN productos p ON p.id = e.producto_id
                    WHERE e.bodega_id = ?
                    ORDER BY e.id DESC
                `,
                args: [yo.bodega_id]
            });

            return responder(
                res,
                200,
                resultado.rows.map(e => ({
                    ...e,
                    created_at: fechaIso(e.created_at)
                }))
            );
        }

        // Registrar empaque: { producto_id, codigo, unidades }
        if (req.method === "POST" && ruta === "/api/empaques") {
            const datos = await leerBody(req);

            const productoId = Number(datos.producto_id);
            const codigo = normalizarCodigo(datos.codigo);
            const unidades = Number(datos.unidades);

            if (!Number.isInteger(productoId) || productoId <= 0 || !codigo) {
                return responder(res, 400, {
                    error: "Producto y código son obligatorios"
                });
            }

            if (!Number.isInteger(unidades) || unidades < 2 || unidades > 1000) {
                return responder(res, 400, {
                    error: "Una caja debe traer entre 2 y 1000 unidades"
                });
            }

            const producto = await db.execute({
                sql: "SELECT id, activo FROM productos WHERE id = ? AND bodega_id = ?",
                args: [productoId, yo.bodega_id]
            });

            if (producto.rows.length === 0) {
                return responder(res, 404, {
                    error: "Producto no encontrado"
                });
            }

            if (Number(producto.rows[0].activo) === 0) {
                return responder(res, 409, {
                    error: "El producto está desactivado"
                });
            }

            // Un código no puede ser a la vez de un producto y de una caja
            if (await codigoEnUso(db, yo.bodega_id, codigo)) {
                return responder(res, 409, {
                    error: "Ese código ya pertenece a un producto o a otra caja"
                });
            }

            try {
                const resultado = await db.execute({
                    sql: `INSERT INTO empaques (bodega_id, producto_id, codigo, unidades)
                          VALUES (?, ?, ?, ?)`,
                    args: [yo.bodega_id, productoId, codigo, unidades]
                });

                return responder(res, 201, {
                    mensaje: "Caja registrada",
                    id: Number(resultado.lastInsertRowid)
                });
            } catch (error) {
                if (esErrorUnico(error)) {
                    return responder(res, 409, {
                        error: "Ese código ya pertenece a otra caja"
                    });
                }

                throw error;
            }
        }

        // -----------------------------------------------------------
        // Recepción de mercadería (Fase 2): varias ENTRADAS en una sola
        // transacción. { items: [{ producto_id, cantidad }] }
        // -----------------------------------------------------------

        if (req.method === "POST" && ruta === "/api/recepciones") {
            const datos = await leerBody(req);
            const items = Array.isArray(datos.items) ? datos.items : [];

            if (items.length === 0 || items.length > 100) {
                return responder(res, 400, {
                    error: "La recepción debe tener entre 1 y 100 productos"
                });
            }

            const cantidades = new Map();

            for (const item of items) {
                const productoId = Number(item?.producto_id);
                const cantidad = Number(item?.cantidad);

                if (
                    !Number.isInteger(productoId) || productoId <= 0 ||
                    !Number.isInteger(cantidad) || cantidad <= 0
                ) {
                    return responder(res, 400, {
                        error: "Cada producto necesita un ID válido y una cantidad entera mayor que cero"
                    });
                }

                cantidades.set(
                    productoId,
                    (cantidades.get(productoId) || 0) + cantidad
                );
            }

            const tx = await db.transaction("write");

            try {
                let unidades = 0;

                for (const [productoId, cantidad] of cantidades) {
                    const resultado = await tx.execute({
                        sql: "SELECT nombre, stock, activo FROM productos WHERE id = ? AND bodega_id = ?",
                        args: [productoId, yo.bodega_id]
                    });

                    const p = resultado.rows[0];

                    if (!p) {
                        await tx.rollback();
                        return responder(res, 404, {
                            error: `Producto ${productoId} no encontrado`
                        });
                    }

                    if (Number(p.activo) === 0) {
                        await tx.rollback();
                        return responder(res, 409, {
                            error: `${p.nombre} está desactivado`
                        });
                    }

                    await tx.execute({
                        sql: `INSERT INTO movimientos
                              (bodega_id, usuario_id, producto_id, tipo, cantidad, observacion)
                              VALUES (?, ?, ?, 'ENTRADA', ?, 'Recepción de mercadería')`,
                        args: [yo.bodega_id, yo.id, productoId, cantidad]
                    });

                    await tx.execute({
                        sql: "UPDATE productos SET stock = ? WHERE id = ? AND bodega_id = ?",
                        args: [Number(p.stock) + cantidad, productoId, yo.bodega_id]
                    });

                    unidades += cantidad;
                }

                await tx.commit();

                return responder(res, 201, {
                    mensaje: "Recepción registrada",
                    productos: cantidades.size,
                    unidades
                });
            } catch (error) {
                await tx.rollback();
                throw error;
            }
        }

        return responder(res, 404, {
            error: "Ruta no encontrada"
        });

    } catch (error) {
        if (error instanceof ErrorHttp) {
            if (!res.headersSent) {
                return responder(res, error.status, { error: error.message });
            }

            return;
        }

        console.error("Error API:", error.message);

        if (!res.headersSent) {
            return responder(res, 500, {
                error: "Error interno del servidor"
            });
        }
    }
});

async function iniciar() {
    // Sin AUTH_SECRET no se pueden firmar sesiones: mejor no arrancar
    // (y no migrar la base) que arrancar sin poder iniciar sesión.
    obtenerSecreto();

    // Aplica las migraciones pendientes antes de aceptar solicitudes,
    // así cada despliegue en Render deja la base al día por sí solo.
    // Si una falla, el servidor no arranca y el despliegue queda marcado como fallido.
    await subir(db);

    server.listen(PORT, "0.0.0.0", () => {
        console.log("==================================");
        console.log(" CONTROL DE INVENTARIO - BACKEND");
        console.log("==================================");
        console.log(`Servidor: http://localhost:${PORT}`);
        console.log("Base de datos: TURSO CLOUD");
        console.log("API lista para recibir solicitudes");
    });
}

iniciar().catch(error => {
    console.error("No se pudo iniciar el servidor:", error.message);
    process.exit(1);
});
