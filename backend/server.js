
require("dotenv").config();

const http = require("node:http");
const { createClient } = require("@libsql/client");

const PORT = process.env.PORT || 3000;

const db = createClient({
    url: process.env.TURSO_DATABASE_URL,
    authToken: process.env.TURSO_AUTH_TOKEN
});

function responder(res, status, datos) {
    res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*"
    });

    res.end(JSON.stringify(datos));
}

function leerBody(req) {
    return new Promise((resolve, reject) => {
        let body = "";

        req.on("data", chunk => {
            body += chunk;

            if (body.length > 1_000_000) {
                reject(new Error("Solicitud demasiado grande"));
                req.destroy();
            }
        });

        req.on("end", () => {
            try {
                resolve(JSON.parse(body || "{}"));
            } catch {
                reject(new Error("JSON inválido"));
            }
        });

        req.on("error", reject);
    });
}

const server = http.createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");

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
                version: "1.0.0"
            });
        }

        // Consultar productos
        if (req.method === "GET" && ruta === "/api/productos") {
            const resultado = await db.execute(`
                SELECT *
                FROM productos
                ORDER BY id DESC
            `);

            return responder(res, 200, resultado.rows);
        }

        // Registrar producto
        if (req.method === "POST" && ruta === "/api/productos") {
            const datos = await leerBody(req);

            const codigo = String(datos.codigo || "").trim();
            const nombre = String(datos.nombre || "").trim();
            const categoria = String(datos.categoria || "");
            const unidad = String(datos.unidad || "UND");
            const stock = Number(datos.stock ?? 0);
            const stockMinimo = Number(datos.stock_minimo ?? 0);

            if (!codigo || !nombre) {
                return responder(res, 400, {
                    error: "Código y nombre son obligatorios"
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

            const resultado = await db.execute({
                sql: `
                    INSERT INTO productos
                    (codigo, nombre, categoria, unidad, stock, stock_minimo)
                    VALUES (?, ?, ?, ?, ?, ?)
                `,
                args: [
                    codigo,
                    nombre,
                    categoria,
                    unidad,
                    stock,
                    stockMinimo
                ]
            });

            return responder(res, 201, {
                mensaje: "Producto registrado",
                id: Number(resultado.lastInsertRowid)
            });
        }
// Actualizar producto
if (req.method === "POST" && ruta === "/api/productos/actualizar") {
    const datos = await leerBody(req);

    const id = Number(datos.id);
    const codigo = String(datos.codigo || "").trim();
    const nombre = String(datos.nombre || "").trim();
    const categoria = String(datos.categoria || "");
    const unidad = String(datos.unidad || "UND");
    const stockMinimo = Number(datos.stock_minimo ?? 0);

    if (!Number.isInteger(id) || id <= 0 || !codigo || !nombre) {
        return responder(res, 400, {
            error: "Datos del producto inválidos"
        });
    }

    if (!Number.isInteger(stockMinimo) || stockMinimo < 0) {
        return responder(res, 400, {
            error: "Stock mínimo inválido"
        });
    }

    await db.execute({
        sql: `
            UPDATE productos
            SET codigo = ?,
                nombre = ?,
                categoria = ?,
                unidad = ?,
                stock_minimo = ?
            WHERE id = ?
        `,
        args: [codigo, nombre, categoria, unidad, stockMinimo, id]
    });

    return responder(res, 200, {
        mensaje: "Producto actualizado"
    });
}

// Desactivar producto
if (req.method === "POST" && ruta === "/api/productos/desactivar") {
    const datos = await leerBody(req);
    const id = Number(datos.id);

    if (!Number.isInteger(id) || id <= 0) {
        return responder(res, 400, {
            error: "ID de producto inválido"
        });
    }

    await db.execute({
        sql: "UPDATE productos SET activo = 0 WHERE id = ?",
        args: [id]
    });

    return responder(res, 200, {
        mensaje: "Producto desactivado"
    });
}

        // Consultar movimientos
        if (req.method === "GET" && ruta === "/api/movimientos") {
            const resultado = await db.execute(`
                SELECT
                    m.*,
                    p.nombre AS producto,
                    p.codigo AS codigo_producto
                FROM movimientos m
                INNER JOIN productos p ON p.id = m.producto_id
                ORDER BY m.id DESC
            `);

            return responder(res, 200, resultado.rows);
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

            const tx = await db.transaction("write");

            try {
                const producto = await tx.execute({
                    sql: "SELECT stock FROM productos WHERE id = ?",
                    args: [productoId]
                });

                if (producto.rows.length === 0) {
                    await tx.rollback();

                    return responder(res, 404, {
                        error: "Producto no encontrado"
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
                        (producto_id, tipo, cantidad, observacion)
                        VALUES (?, ?, ?, ?)
                    `,
                    args: [
                        productoId,
                        tipo,
                        cantidad,
                        observacion
                    ]
                });

                await tx.execute({
                    sql: "UPDATE productos SET stock = ? WHERE id = ?",
                    args: [nuevoStock, productoId]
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
            const resultado = await db.execute(`
                SELECT *
                FROM productos
                WHERE activo = 1
                  AND stock <= stock_minimo
                ORDER BY stock ASC
            `);

            return responder(res, 200, resultado.rows);
        }

        return responder(res, 404, {
            error: "Ruta no encontrada"
        });

    } catch (error) {
        console.error("Error API:", error.message);

        if (!res.headersSent) {
            return responder(res, 500, {
                error: "Error interno del servidor"
            });
        }
    }
});

server.listen(PORT, "0.0.0.0", () => {
    console.log("==================================");
    console.log(" CONTROL DE INVENTARIO - BACKEND");
    console.log("==================================");
    console.log(`Servidor: http://localhost:${PORT}`);
    console.log("Base de datos: TURSO CLOUD");
    console.log("API lista para recibir solicitudes");
});
