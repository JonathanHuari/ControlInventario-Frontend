require("dotenv").config();

const http = require("node:http");
const { createClient } = require("@libsql/client");
const {
    obtenerSecreto,
    crearHash,
    verificarPassword,
    crearToken,
    leerToken
} = require("./auth");
const { pendientes } = require("./migrate");

const PORT = process.env.PORT || 3000;

// Origen permitido para CORS (por ejemplo la URL del frontend).
// Si no se define, se acepta cualquier origen como antes.
const ORIGEN_PERMITIDO = process.env.CORS_ORIGIN || "*";

const ROLES = ["admin", "cajero"];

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

function esErrorUnico(error) {
    return /UNIQUE constraint failed/i.test(String(error?.message));
}

// El cajero no ve el costo de los productos
function productoParaRol(p, rol) {
    const producto = { ...p, created_at: fechaIso(p.created_at) };

    if (rol !== "admin") {
        delete producto.costo;
    }

    return producto;
}

const usuarioPublico = u => ({
    id: Number(u.id),
    usuario: u.usuario,
    nombre: u.nombre,
    rol: u.rol,
    activo: Number(u.activo) !== 0,
    created_at: fechaIso(u.created_at)
});

// ---------------------------------------------------------------
// Autenticación
// ---------------------------------------------------------------

// Lee el token "Authorization: Bearer ..." y confirma que el usuario
// sigue activo. Así un usuario desactivado pierde el acceso al instante.
async function autenticar(req) {
    const cabecera = String(req.headers.authorization || "");
    const token = cabecera.startsWith("Bearer ") ? cabecera.slice(7) : "";
    const datos = leerToken(token);

    if (!datos) {
        throw new ErrorHttp(401, "Inicia sesión para continuar");
    }

    const resultado = await db.execute({
        sql: "SELECT * FROM usuarios WHERE id = ? AND activo = 1",
        args: [datos.id]
    });

    if (resultado.rows.length === 0) {
        throw new ErrorHttp(401, "Tu sesión ya no es válida");
    }

    return usuarioPublico(resultado.rows[0]);
}

function exigirRol(usuario, ...roles) {
    if (!roles.includes(usuario.rol)) {
        throw new ErrorHttp(403, "No tienes permiso para esta operación");
    }
}

// Límite de intentos de inicio de sesión: 5 fallos seguidos
// bloquean esa IP durante 15 minutos.
const intentos = new Map();
const MAX_INTENTOS = 5;
const BLOQUEO_MS = 15 * 60 * 1000;

function ipCliente(req) {
    const reenviada = String(req.headers["x-forwarded-for"] || "");
    return reenviada.split(",")[0].trim() || req.socket.remoteAddress || "";
}

function revisarBloqueo(ip) {
    const registro = intentos.get(ip);

    if (registro && registro.hasta > Date.now()) {
        throw new ErrorHttp(429, "Demasiados intentos. Prueba en 15 minutos.");
    }
}

function registrarFallo(ip) {
    const registro = intentos.get(ip) || { fallos: 0, hasta: 0 };

    registro.fallos += 1;

    if (registro.fallos >= MAX_INTENTOS) {
        registro.fallos = 0;
        registro.hasta = Date.now() + BLOQUEO_MS;
    }

    intentos.set(ip, registro);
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
        // Estado de la API (pública)
        if (req.method === "GET" && ruta === "/api") {
            return responder(res, 200, {
                mensaje: "API Control de Inventario funcionando",
                base_datos: "Turso",
                version: "1.1.0"
            });
        }

        // Iniciar sesión (pública)
        if (req.method === "POST" && ruta === "/api/auth/login") {
            const ip = ipCliente(req);
            revisarBloqueo(ip);

            const datos = await leerBody(req);
            const usuario = String(datos.usuario || "").trim().toLowerCase();
            const password = String(datos.password || "");

            const resultado = await db.execute({
                sql: "SELECT * FROM usuarios WHERE usuario = ? AND activo = 1",
                args: [usuario]
            });

            const encontrado = resultado.rows[0];

            if (!encontrado || !verificarPassword(password, encontrado.password_hash)) {
                registrarFallo(ip);

                return responder(res, 401, {
                    error: "Usuario o contraseña incorrectos"
                });
            }

            intentos.delete(ip);

            return responder(res, 200, {
                token: crearToken(encontrado),
                usuario: usuarioPublico(encontrado)
            });
        }

        // Desde aquí todas las rutas exigen sesión iniciada
        if (!ruta.startsWith("/api/")) {
            return responder(res, 404, { error: "Ruta no encontrada" });
        }

        const yo = await autenticar(req);

        // Usuario de la sesión actual
        if (req.method === "GET" && ruta === "/api/auth/yo") {
            return responder(res, 200, yo);
        }

        // -----------------------------------------------------------
        // Productos
        // -----------------------------------------------------------

        // Consultar productos
        if (req.method === "GET" && ruta === "/api/productos") {
            const resultado = await db.execute(`
                SELECT *
                FROM productos
                ORDER BY id DESC
            `);

            return responder(
                res,
                200,
                resultado.rows.map(p => productoParaRol(p, yo.rol))
            );
        }

        // Registrar producto (solo admin)
        if (req.method === "POST" && ruta === "/api/productos") {
            exigirRol(yo, "admin");

            const datos = await leerBody(req);

            const codigo = normalizarCodigo(datos.codigo);
            const nombre = String(datos.nombre || "").trim();
            const categoria = String(datos.categoria || "").trim();
            const unidad = String(datos.unidad || "UND").trim();
            const stock = Number(datos.stock ?? 0);
            const stockMinimo = Number(datos.stock_minimo ?? 0);
            const precioVenta = leerMonto(datos.precio_venta, "El precio de venta") ?? 0;
            const costo = leerMonto(datos.costo, "El costo") ?? 0;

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

            // D1/D2: código repetido (sin importar mayúsculas) responde 409
            const repetido = await db.execute({
                sql: "SELECT id FROM productos WHERE UPPER(codigo) = ?",
                args: [codigo]
            });

            if (repetido.rows.length > 0) {
                return responder(res, 409, {
                    error: "Código ya registrado, incluso en productos desactivados"
                });
            }

            try {
                const resultado = await db.execute({
                    sql: `
                        INSERT INTO productos
                        (codigo, nombre, categoria, unidad, stock,
                         stock_minimo, precio_venta, costo)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    `,
                    args: [
                        codigo,
                        nombre,
                        categoria,
                        unidad,
                        stock,
                        stockMinimo,
                        precioVenta,
                        costo
                    ]
                });

                return responder(res, 201, {
                    mensaje: "Producto registrado",
                    id: Number(resultado.lastInsertRowid)
                });
            } catch (error) {
                if (esErrorUnico(error)) {
                    return responder(res, 409, {
                        error: "Código ya registrado"
                    });
                }

                throw error;
            }
        }

        // Actualizar producto (solo admin)
        if (req.method === "POST" && ruta === "/api/productos/actualizar") {
            exigirRol(yo, "admin");

            const datos = await leerBody(req);

            const id = Number(datos.id);
            const codigo = normalizarCodigo(datos.codigo);
            const nombre = String(datos.nombre || "").trim();
            const categoria = String(datos.categoria || "").trim();
            const unidad = String(datos.unidad || "UND").trim();
            const stockMinimo = Number(datos.stock_minimo ?? 0);
            // Si no se envían, se conservan los valores actuales
            const precioVenta = leerMonto(datos.precio_venta, "El precio de venta");
            const costo = leerMonto(datos.costo, "El costo");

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

            const repetido = await db.execute({
                sql: "SELECT id FROM productos WHERE UPPER(codigo) = ? AND id <> ?",
                args: [codigo, id]
            });

            if (repetido.rows.length > 0) {
                return responder(res, 409, {
                    error: "Código ya registrado, incluso en productos desactivados"
                });
            }

            let resultado;

            try {
                resultado = await db.execute({
                    sql: `
                        UPDATE productos
                        SET codigo = ?,
                            nombre = ?,
                            categoria = ?,
                            unidad = ?,
                            stock_minimo = ?,
                            precio_venta = COALESCE(?, precio_venta),
                            costo = COALESCE(?, costo)
                        WHERE id = ?
                    `,
                    args: [
                        codigo,
                        nombre,
                        categoria,
                        unidad,
                        stockMinimo,
                        precioVenta,
                        costo,
                        id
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

            return responder(res, 200, {
                mensaje: "Producto actualizado"
            });
        }

        // Desactivar producto (solo admin)
        if (req.method === "POST" && ruta === "/api/productos/desactivar") {
            exigirRol(yo, "admin");

            const datos = await leerBody(req);
            const id = Number(datos.id);

            if (!Number.isInteger(id) || id <= 0) {
                return responder(res, 400, {
                    error: "ID de producto inválido"
                });
            }

            const resultado = await db.execute({
                sql: "UPDATE productos SET activo = 0 WHERE id = ?",
                args: [id]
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
            const resultado = await db.execute(`
                SELECT
                    m.*,
                    p.nombre AS producto,
                    p.codigo AS codigo_producto,
                    u.nombre AS usuario
                FROM movimientos m
                INNER JOIN productos p ON p.id = m.producto_id
                LEFT JOIN usuarios u ON u.id = m.usuario_id
                ORDER BY m.id DESC
            `);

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
        // Admin y cajero registran entradas y salidas; solo admin hace ajustes.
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

            if (tipo === "AJUSTE") {
                exigirRol(yo, "admin");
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
                    sql: "SELECT stock, activo FROM productos WHERE id = ?",
                    args: [productoId]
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
                        (producto_id, tipo, cantidad, observacion, usuario_id)
                        VALUES (?, ?, ?, ?, ?)
                    `,
                    args: [
                        productoId,
                        tipo,
                        cantidad,
                        observacion,
                        yo.id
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

            return responder(
                res,
                200,
                resultado.rows.map(p => productoParaRol(p, yo.rol))
            );
        }

        // -----------------------------------------------------------
        // Ventas (admin y cajero)
        // -----------------------------------------------------------

        // Consultar ventas con su detalle (las 200 más recientes)
        if (req.method === "GET" && ruta === "/api/ventas") {
            const ventas = await db.execute(`
                SELECT v.*, u.nombre AS usuario
                FROM ventas v
                LEFT JOIN usuarios u ON u.id = v.usuario_id
                ORDER BY v.id DESC
                LIMIT 200
            `);

            const detalle = await db.execute(`
                SELECT d.*, p.nombre AS producto, p.codigo AS codigo_producto
                FROM venta_detalle d
                INNER JOIN productos p ON p.id = d.producto_id
                WHERE d.venta_id IN (
                    SELECT id FROM ventas ORDER BY id DESC LIMIT 200
                )
                ORDER BY d.id
            `);

            return responder(
                res,
                200,
                ventas.rows.map(v => ({
                    ...v,
                    created_at: fechaIso(v.created_at),
                    detalle: detalle.rows.filter(
                        d => Number(d.venta_id) === Number(v.id)
                    )
                }))
            );
        }

        // Registrar venta: { items: [{ producto_id, cantidad }] }
        // El precio se toma de la base de datos, no del navegador.
        if (req.method === "POST" && ruta === "/api/ventas") {
            const datos = await leerBody(req);
            const items = Array.isArray(datos.items) ? datos.items : [];

            if (items.length === 0 || items.length > 100) {
                return responder(res, 400, {
                    error: "La venta debe tener entre 1 y 100 productos"
                });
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
                        sql: `SELECT id, nombre, stock, activo, precio_venta
                              FROM productos WHERE id = ?`,
                        args: [productoId]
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
                        subtotal: Math.round(precio * cantidad * 100) / 100,
                        nuevoStock: Number(p.stock) - cantidad
                    });
                }

                const total = Math.round(
                    lineas.reduce((suma, l) => suma + l.subtotal, 0) * 100
                ) / 100;

                const venta = await tx.execute({
                    sql: "INSERT INTO ventas (usuario_id, total) VALUES (?, ?)",
                    args: [yo.id, total]
                });

                const ventaId = Number(venta.lastInsertRowid);

                for (const l of lineas) {
                    await tx.execute({
                        sql: `INSERT INTO venta_detalle
                              (venta_id, producto_id, cantidad, precio_unitario, subtotal)
                              VALUES (?, ?, ?, ?, ?)`,
                        args: [ventaId, l.productoId, l.cantidad, l.precio, l.subtotal]
                    });

                    await tx.execute({
                        sql: `INSERT INTO movimientos
                              (producto_id, tipo, cantidad, observacion, usuario_id, venta_id)
                              VALUES (?, 'SALIDA', ?, ?, ?, ?)`,
                        args: [l.productoId, l.cantidad, `Venta #${ventaId}`, yo.id, ventaId]
                    });

                    await tx.execute({
                        sql: "UPDATE productos SET stock = ? WHERE id = ?",
                        args: [l.nuevoStock, l.productoId]
                    });
                }

                await tx.commit();

                return responder(res, 201, {
                    mensaje: "Venta registrada",
                    id: ventaId,
                    total
                });
            } catch (error) {
                await tx.rollback();
                throw error;
            }
        }

        // -----------------------------------------------------------
        // Usuarios (solo admin)
        // -----------------------------------------------------------

        if (req.method === "GET" && ruta === "/api/usuarios") {
            exigirRol(yo, "admin");

            const resultado = await db.execute(
                "SELECT * FROM usuarios ORDER BY id"
            );

            return responder(res, 200, resultado.rows.map(usuarioPublico));
        }

        // Crear usuario
        if (req.method === "POST" && ruta === "/api/usuarios") {
            exigirRol(yo, "admin");

            const datos = await leerBody(req);
            const usuario = String(datos.usuario || "").trim().toLowerCase();
            const nombre = String(datos.nombre || "").trim();
            const password = String(datos.password || "");
            const rol = String(datos.rol || "");

            if (!/^[a-z0-9._-]{3,30}$/.test(usuario) || !nombre) {
                return responder(res, 400, {
                    error: "Usuario (3 a 30 letras, números, punto o guion) y nombre son obligatorios"
                });
            }

            if (password.length < 8) {
                return responder(res, 400, {
                    error: "La contraseña debe tener al menos 8 caracteres"
                });
            }

            if (!ROLES.includes(rol)) {
                return responder(res, 400, {
                    error: "Rol inválido. Use admin o cajero"
                });
            }

            try {
                const resultado = await db.execute({
                    sql: `
                        INSERT INTO usuarios (usuario, nombre, password_hash, rol)
                        VALUES (?, ?, ?, ?)
                    `,
                    args: [usuario, nombre, crearHash(password), rol]
                });

                return responder(res, 201, {
                    mensaje: "Usuario creado",
                    id: Number(resultado.lastInsertRowid)
                });
            } catch (error) {
                if (esErrorUnico(error)) {
                    return responder(res, 409, {
                        error: "Ese nombre de usuario ya existe"
                    });
                }

                throw error;
            }
        }

        // Actualizar usuario: nombre, rol, activo y, si se envía, contraseña
        if (req.method === "POST" && ruta === "/api/usuarios/actualizar") {
            exigirRol(yo, "admin");

            const datos = await leerBody(req);
            const id = Number(datos.id);
            const nombre = String(datos.nombre || "").trim();
            const rol = String(datos.rol || "");
            const activo = datos.activo === false || datos.activo === 0 ? 0 : 1;
            const password = String(datos.password || "");

            if (!Number.isInteger(id) || id <= 0 || !nombre || !ROLES.includes(rol)) {
                return responder(res, 400, {
                    error: "Datos del usuario inválidos"
                });
            }

            if (password && password.length < 8) {
                return responder(res, 400, {
                    error: "La contraseña debe tener al menos 8 caracteres"
                });
            }

            // Evita que el administrador se quede sin acceso a sí mismo
            if (id === yo.id && (rol !== "admin" || activo === 0)) {
                return responder(res, 400, {
                    error: "No puedes quitarte el rol de administrador ni desactivarte"
                });
            }

            const resultado = await db.execute({
                sql: `
                    UPDATE usuarios
                    SET nombre = ?,
                        rol = ?,
                        activo = ?,
                        password_hash = COALESCE(?, password_hash)
                    WHERE id = ?
                `,
                args: [
                    nombre,
                    rol,
                    activo,
                    password ? crearHash(password) : null,
                    id
                ]
            });

            if (resultado.rowsAffected === 0) {
                return responder(res, 404, {
                    error: "Usuario no encontrado"
                });
            }

            return responder(res, 200, {
                mensaje: "Usuario actualizado"
            });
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
    obtenerSecreto();

    const faltan = await pendientes(db);

    if (faltan.length > 0) {
        console.warn(
            "Hay migraciones pendientes: " +
            faltan.map(m => m.nombre).join(", ") +
            ". Ejecuta: npm run migrate"
        );
    }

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
