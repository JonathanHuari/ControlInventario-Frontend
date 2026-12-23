// Fase 3 · Reponer: proveedores y órdenes de compra (HU26 a HU30).
// server.js llama a manejarReponer() con cada solicitud; si la ruta no es de
// esta fase, devuelve false y el servidor sigue con sus otras rutas.

const ESTADOS_ABIERTOS = ["BORRADOR", "ENVIADO"];
const DIAS_VALIDOS = ["L", "M", "X", "J", "V", "S", "D"];

// WhatsApp en formato internacional, solo dígitos (igual que reponer-logica.js).
function normalizarWhatsapp(numero) {
    let digitos = String(numero ?? "").replace(/\D/g, "");

    if (digitos.startsWith("00")) {
        digitos = digitos.slice(2);
    }

    if (/^9\d{8}$/.test(digitos)) {
        digitos = "51" + digitos;
    }

    return /^\d{10,15}$/.test(digitos) ? digitos : null;
}

function normalizarDias(valor) {
    const lista = Array.isArray(valor) ? valor : String(valor ?? "").split(",");
    const dias = lista.map(d => String(d).trim().toUpperCase()).filter(d => DIAS_VALIDOS.includes(d));

    return DIAS_VALIDOS.filter(d => dias.includes(d)).join(",");
}

const idValido = v => Number.isInteger(Number(v)) && Number(v) > 0;

// Entero opcional: undefined = no se envió; null o "" = borrar el valor.
function enteroOpcional(valor, campo, minimo, ErrorHttp) {
    if (valor === undefined) {
        return undefined;
    }

    if (valor === null || valor === "") {
        return null;
    }

    const n = Number(valor);

    if (!Number.isInteger(n) || n < minimo) {
        throw new ErrorHttp(400, `${campo} debe ser un entero mayor o igual a ${minimo}`);
    }

    return n;
}

// Proveedor, máximo y múltiplo de un producto: valida solo los campos enviados
// y devuelve los cambios, para aplicarlos después con aplicarReposicion().
// Así, al crear un producto, nada se guarda si algún dato está mal.
async function prepararReposicion(db, bodegaId, datos, minimo, ErrorHttp) {
    const proveedorId = enteroOpcional(datos.proveedor_id, "El proveedor", 1, ErrorHttp);
    const maximo = enteroOpcional(datos.stock_maximo, "El stock máximo", 1, ErrorHttp);
    const multiplo = enteroOpcional(datos.multiplo_pedido, "El múltiplo de pedido", 1, ErrorHttp);

    if (proveedorId === undefined && maximo === undefined && multiplo === undefined) {
        return null;
    }

    if (maximo !== undefined && maximo !== null && maximo <= Number(minimo || 0)) {
        throw new ErrorHttp(400, "El stock máximo debe ser mayor que el mínimo");
    }

    if (proveedorId) {
        const prov = (await db.execute({
            sql: "SELECT activo FROM proveedores WHERE id = ? AND bodega_id = ?",
            args: [proveedorId, bodegaId]
        })).rows[0];

        if (!prov) {
            throw new ErrorHttp(404, "Proveedor no encontrado");
        }

        if (Number(prov.activo) === 0) {
            throw new ErrorHttp(409, "Ese proveedor está desactivado");
        }
    }

    const cambios = [];
    const args = [];

    if (proveedorId !== undefined) { cambios.push("proveedor_id = ?"); args.push(proveedorId); }
    if (maximo !== undefined) { cambios.push("stock_maximo = ?"); args.push(maximo); }
    if (multiplo !== undefined) { cambios.push("multiplo_pedido = ?"); args.push(multiplo); }

    return { cambios, args };
}

async function aplicarReposicion(db, bodegaId, productoId, preparado) {
    if (!preparado) {
        return;
    }

    await db.execute({
        sql: `UPDATE productos SET ${preparado.cambios.join(", ")} WHERE id = ? AND bodega_id = ?`,
        args: [...preparado.args, productoId, bodegaId]
    });
}

async function leerPedidos(db, bodegaId, fechaIso, filtro = {}) {
    const condiciones = ["p.bodega_id = ?"];
    const args = [bodegaId];

    if (filtro.id) {
        condiciones.push("p.id = ?");
        args.push(filtro.id);
    }

    if (filtro.estados?.length) {
        condiciones.push(`p.estado IN (${filtro.estados.map(() => "?").join(", ")})`);
        args.push(...filtro.estados);
    }

    if (filtro.proveedorId) {
        condiciones.push("p.proveedor_id = ?");
        args.push(filtro.proveedorId);
    }

    const limite = Math.min(Math.max(Number(filtro.limite) || 100, 1), 500);

    const pedidos = (await db.execute({
        sql: `SELECT p.*, pr.nombre AS proveedor, pr.whatsapp, pr.dias_entrega
              FROM pedidos p
              JOIN proveedores pr ON pr.id = p.proveedor_id
              WHERE ${condiciones.join(" AND ")}
              ORDER BY p.id DESC
              LIMIT ${limite}`,
        args
    })).rows;

    if (pedidos.length === 0) {
        return [];
    }

    const ids = pedidos.map(p => Number(p.id));
    const detalle = (await db.execute({
        sql: `SELECT d.pedido_id, d.producto_id, d.cantidad, d.recibido,
                     pr.nombre, pr.codigo, pr.stock, pr.stock_minimo
              FROM pedido_detalle d
              JOIN productos pr ON pr.id = d.producto_id
              WHERE d.bodega_id = ? AND d.pedido_id IN (${ids.map(() => "?").join(", ")})
              ORDER BY d.id`,
        args: [bodegaId, ...ids]
    })).rows;

    return pedidos.map(p => ({
        id: Number(p.id),
        proveedor_id: Number(p.proveedor_id),
        proveedor: p.proveedor,
        whatsapp: p.whatsapp,
        dias_entrega: p.dias_entrega,
        estado: p.estado,
        created_at: fechaIso(p.created_at),
        enviado_at: fechaIso(p.enviado_at),
        recibido_at: fechaIso(p.recibido_at),
        items: detalle
            .filter(d => Number(d.pedido_id) === Number(p.id))
            .map(d => ({
                producto_id: Number(d.producto_id),
                nombre: d.nombre,
                codigo: d.codigo,
                stock: Number(d.stock),
                stock_minimo: Number(d.stock_minimo),
                cantidad: Number(d.cantidad),
                recibido: d.recibido === null || d.recibido === undefined ? null : Number(d.recibido)
            }))
    }));
}

async function pedidoDe(db, bodegaId, id, ErrorHttp) {
    if (!idValido(id)) {
        throw new ErrorHttp(400, "ID de pedido inválido");
    }

    const p = (await db.execute({
        sql: "SELECT id, estado, proveedor_id FROM pedidos WHERE id = ? AND bodega_id = ?",
        args: [Number(id), bodegaId]
    })).rows[0];

    if (!p) {
        throw new ErrorHttp(404, "Pedido no encontrado");
    }

    return p;
}

async function manejarReponer(req, res, ruta, url, ctx) {
    const { db, responder, leerBody, ErrorHttp, fechaIso, yo, exigirDueno } = ctx;
    const B = yo.bodega_id;
    const abiertos = () => leerPedidos(db, B, fechaIso, { estados: ESTADOS_ABIERTOS });

    // -----------------------------------------------------------
    // Proveedores (HU26)
    // -----------------------------------------------------------

    if (req.method === "GET" && ruta === "/api/proveedores") {
        const filas = (await db.execute({
            sql: `SELECT pr.*,
                         (SELECT COUNT(*) FROM productos p
                           WHERE p.proveedor_id = pr.id AND p.activo = 1 AND p.bodega_id = pr.bodega_id) AS productos
                  FROM proveedores pr
                  WHERE pr.bodega_id = ?
                  ORDER BY pr.activo DESC, pr.nombre`,
            args: [B]
        })).rows;

        responder(res, 200, filas.map(f => ({
            ...f,
            id: Number(f.id),
            activo: Number(f.activo),
            productos: Number(f.productos),
            created_at: fechaIso(f.created_at)
        })));
        return true;
    }

    if (req.method === "POST" && (ruta === "/api/proveedores" || ruta === "/api/proveedores/actualizar")) {
        exigirDueno(yo);
        const datos = await leerBody(req);
        const nombre = String(datos.nombre || "").trim();
        const whatsapp = normalizarWhatsapp(datos.whatsapp);
        const dias = normalizarDias(datos.dias_entrega);
        const nuevo = ruta === "/api/proveedores";

        if (!nombre || nombre.length > 80) {
            responder(res, 400, { error: "El nombre del proveedor es obligatorio (hasta 80 letras)" });
            return true;
        }

        if (!whatsapp) {
            responder(res, 400, { error: "El WhatsApp debe tener entre 10 y 15 dígitos con el código de país, o 9 dígitos si es un celular de Perú" });
            return true;
        }

        if (nuevo) {
            const r = await db.execute({
                sql: "INSERT INTO proveedores (bodega_id, nombre, whatsapp, dias_entrega) VALUES (?, ?, ?, ?)",
                args: [B, nombre, whatsapp, dias]
            });

            responder(res, 201, { mensaje: "Proveedor registrado", id: Number(r.lastInsertRowid), whatsapp });
            return true;
        }

        if (!idValido(datos.id)) {
            responder(res, 400, { error: "ID de proveedor inválido" });
            return true;
        }

        const r = await db.execute({
            sql: "UPDATE proveedores SET nombre = ?, whatsapp = ?, dias_entrega = ? WHERE id = ? AND bodega_id = ?",
            args: [nombre, whatsapp, dias, Number(datos.id), B]
        });

        if (r.rowsAffected === 0) {
            responder(res, 404, { error: "Proveedor no encontrado" });
            return true;
        }

        responder(res, 200, { mensaje: "Proveedor actualizado", whatsapp });
        return true;
    }

    // No se borra: se desactiva, y sus productos quedan sin proveedor (HU26).
    if (req.method === "POST" && (ruta === "/api/proveedores/desactivar" || ruta === "/api/proveedores/activar")) {
        exigirDueno(yo);
        const datos = await leerBody(req);

        if (!idValido(datos.id)) {
            responder(res, 400, { error: "ID de proveedor inválido" });
            return true;
        }

        const activar = ruta.endsWith("/activar");
        const r = await db.execute({
            sql: "UPDATE proveedores SET activo = ? WHERE id = ? AND bodega_id = ?",
            args: [activar ? 1 : 0, Number(datos.id), B]
        });

        if (r.rowsAffected === 0) {
            responder(res, 404, { error: "Proveedor no encontrado" });
            return true;
        }

        responder(res, 200, { mensaje: activar ? "Proveedor activado" : "Proveedor desactivado" });
        return true;
    }

    // Asignar (o quitar con null) el proveedor de un producto con un toque.
    if (req.method === "POST" && ruta === "/api/productos/reposicion") {
        exigirDueno(yo);
        const datos = await leerBody(req);

        if (!idValido(datos.producto_id)) {
            responder(res, 400, { error: "ID de producto inválido" });
            return true;
        }

        const producto = (await db.execute({
            sql: "SELECT stock_minimo FROM productos WHERE id = ? AND bodega_id = ?",
            args: [Number(datos.producto_id), B]
        })).rows[0];

        if (!producto) {
            responder(res, 404, { error: "Producto no encontrado" });
            return true;
        }

        const preparado = await prepararReposicion(db, B, {
            proveedor_id: datos.proveedor_id,
            stock_maximo: datos.stock_maximo,
            multiplo_pedido: datos.multiplo_pedido
        }, producto.stock_minimo, ErrorHttp);

        await aplicarReposicion(db, B, Number(datos.producto_id), preparado);

        responder(res, 200, { mensaje: "Producto actualizado" });
        return true;
    }

    // -----------------------------------------------------------
    // Órdenes de compra (HU28 a HU30)
    // -----------------------------------------------------------

    // Órdenes de compra. Historial: sin filtros trae todas, la más nueva primero.
    // ?estado=BORRADOR,ENVIADO  ?proveedor_id=3  ?limite=200 (máximo 500)
    if (req.method === "GET" && ruta === "/api/pedidos") {
        const estados = (url.searchParams.get("estado") || "")
            .split(",").map(e => e.trim().toUpperCase()).filter(Boolean);
        const proveedorId = Number(url.searchParams.get("proveedor_id")) || null;
        const limite = Number(url.searchParams.get("limite")) || 100;

        responder(res, 200, await leerPedidos(db, B, fechaIso, { estados, proveedorId, limite }));
        return true;
    }

    // Añadir productos a la orden en borrador de su proveedor (una por proveedor).
    // Si el proveedor no tiene una orden en borrador, se crea.
    // Si el producto ya está, se reemplaza la cantidad.
    // Acepta uno ({ producto_id, cantidad }) o varios ({ items: [...] }) en una
    // sola transacción: si uno falla, no se guarda ninguno.
    // Responde las órdenes abiertas para que la app no tenga que volver a pedirlas.
    if (req.method === "POST" && ruta === "/api/pedidos/agregar") {
        const datos = await leerBody(req);
        const items = Array.isArray(datos.items)
            ? datos.items
            : [{ producto_id: datos.producto_id, cantidad: datos.cantidad }];

        if (items.length === 0 || items.length > 100) {
            responder(res, 400, { error: "Envía entre 1 y 100 productos" });
            return true;
        }

        for (const item of items) {
            const cantidad = Number(item?.cantidad);

            if (!idValido(item?.producto_id) || !Number.isInteger(cantidad) || cantidad <= 0 || cantidad > 100000) {
                responder(res, 400, { error: "Producto y cantidad (entero mayor que cero) son obligatorios" });
                return true;
            }
        }

        const tx = await db.transaction("write");
        const agregados = [];

        try {
            for (const item of items) {
                const productoId = Number(item.producto_id);
                const cantidad = Number(item.cantidad);

                const producto = (await tx.execute({
                    sql: "SELECT nombre, activo, proveedor_id FROM productos WHERE id = ? AND bodega_id = ?",
                    args: [productoId, B]
                })).rows[0];

                if (!producto) {
                    await tx.rollback();
                    responder(res, 404, { error: "Producto no encontrado" });
                    return true;
                }

                if (Number(producto.activo) === 0) {
                    await tx.rollback();
                    responder(res, 409, { error: `${producto.nombre} está desactivado` });
                    return true;
                }

                const proveedorId = Number(producto.proveedor_id);
                const proveedor = proveedorId
                    ? (await tx.execute({ sql: "SELECT nombre, activo FROM proveedores WHERE id = ? AND bodega_id = ?", args: [proveedorId, B] })).rows[0]
                    : null;

                if (!proveedor || Number(proveedor.activo) === 0) {
                    await tx.rollback();
                    responder(res, 409, { error: `${producto.nombre} no tiene un proveedor activo`, sin_proveedor: true, producto_id: productoId });
                    return true;
                }

                const pedido = (await tx.execute({
                    sql: "SELECT id FROM pedidos WHERE bodega_id = ? AND proveedor_id = ? AND estado = 'BORRADOR' ORDER BY id DESC LIMIT 1",
                    args: [B, proveedorId]
                })).rows[0];

                let pedidoId = pedido ? Number(pedido.id) : null;

                if (!pedidoId) {
                    const r = await tx.execute({
                        sql: "INSERT INTO pedidos (bodega_id, proveedor_id) VALUES (?, ?)",
                        args: [B, proveedorId]
                    });
                    pedidoId = Number(r.lastInsertRowid);
                }

                const existe = (await tx.execute({
                    sql: "SELECT id FROM pedido_detalle WHERE pedido_id = ? AND producto_id = ?",
                    args: [pedidoId, productoId]
                })).rows[0];

                if (existe) {
                    await tx.execute({ sql: "UPDATE pedido_detalle SET cantidad = ? WHERE id = ?", args: [cantidad, Number(existe.id)] });
                } else {
                    await tx.execute({
                        sql: "INSERT INTO pedido_detalle (bodega_id, pedido_id, producto_id, cantidad) VALUES (?, ?, ?, ?)",
                        args: [B, pedidoId, productoId, cantidad]
                    });
                }

                agregados.push({ pedido_id: pedidoId, proveedor: proveedor.nombre, ya_estaba: Boolean(existe) });
            }

            await tx.commit();
        } catch (error) {
            await tx.rollback();
            throw error;
        }

        const primero = agregados[0];

        responder(res, agregados.some(a => !a.ya_estaba) ? 201 : 200, {
            mensaje: agregados.length === 1
                ? `Va en el pedido de ${primero.proveedor}`
                : `${agregados.length} productos añadidos a sus pedidos`,
            pedido_id: primero.pedido_id,
            proveedor: primero.proveedor,
            ya_estaba: primero.ya_estaba,
            agregados,
            pedidos: await abiertos()
        });
        return true;
    }

    // Cambiar la cantidad de un producto en un borrador; 0 lo quita.
    // Si el borrador queda vacío, se borra.
    if (req.method === "POST" && ruta === "/api/pedidos/cantidad") {
        const datos = await leerBody(req);
        const pedido = await pedidoDe(db, B, datos.pedido_id, ErrorHttp);
        const productoId = Number(datos.producto_id);
        const cantidad = Number(datos.cantidad);

        if (!idValido(productoId) || !Number.isInteger(cantidad) || cantidad < 0 || cantidad > 100000) {
            responder(res, 400, { error: "Producto o cantidad inválidos" });
            return true;
        }

        if (pedido.estado !== "BORRADOR") {
            responder(res, 409, { error: "Solo se puede cambiar un pedido que aún no se envió" });
            return true;
        }

        const r = cantidad === 0
            ? await db.execute({ sql: "DELETE FROM pedido_detalle WHERE pedido_id = ? AND producto_id = ?", args: [Number(pedido.id), productoId] })
            : await db.execute({ sql: "UPDATE pedido_detalle SET cantidad = ? WHERE pedido_id = ? AND producto_id = ?", args: [cantidad, Number(pedido.id), productoId] });

        if (r.rowsAffected === 0) {
            responder(res, 404, { error: "Ese producto no está en el pedido" });
            return true;
        }

        const quedan = Number((await db.execute({
            sql: "SELECT COUNT(*) AS n FROM pedido_detalle WHERE pedido_id = ?",
            args: [Number(pedido.id)]
        })).rows[0].n);

        if (quedan === 0) {
            await db.execute({ sql: "DELETE FROM pedidos WHERE id = ? AND estado = 'BORRADOR'", args: [Number(pedido.id)] });
        }

        responder(res, 200, { mensaje: cantidad === 0 ? "Quitado del pedido" : "Cantidad actualizada", pedido_vacio: quedan === 0, pedidos: await abiertos() });
        return true;
    }

    // Marcar como enviado (también sirve para reenviar: actualiza la fecha).
    if (req.method === "POST" && ruta === "/api/pedidos/enviar") {
        exigirDueno(yo, "El pedido al proveedor lo envía el dueño");
        const datos = await leerBody(req);
        const pedido = await pedidoDe(db, B, datos.pedido_id, ErrorHttp);

        if (!ESTADOS_ABIERTOS.includes(pedido.estado)) {
            responder(res, 409, { error: "Ese pedido ya está cerrado" });
            return true;
        }

        const n = Number((await db.execute({
            sql: "SELECT COUNT(*) AS n FROM pedido_detalle WHERE pedido_id = ?",
            args: [Number(pedido.id)]
        })).rows[0].n);

        if (n === 0) {
            responder(res, 409, { error: "El pedido está vacío" });
            return true;
        }

        await db.execute({
            sql: "UPDATE pedidos SET estado = 'ENVIADO', enviado_at = CURRENT_TIMESTAMP WHERE id = ?",
            args: [Number(pedido.id)]
        });

        responder(res, 200, { mensaje: "Pedido marcado como enviado", pedidos: await abiertos() });
        return true;
    }

    if (req.method === "POST" && ruta === "/api/pedidos/cancelar") {
        exigirDueno(yo);
        const datos = await leerBody(req);
        const pedido = await pedidoDe(db, B, datos.pedido_id, ErrorHttp);

        if (!ESTADOS_ABIERTOS.includes(pedido.estado)) {
            responder(res, 409, { error: "Ese pedido ya está cerrado" });
            return true;
        }

        await db.execute({ sql: "UPDATE pedidos SET estado = 'CANCELADO' WHERE id = ?", args: [Number(pedido.id)] });
        responder(res, 200, { mensaje: "Pedido cancelado", pedidos: await abiertos() });
        return true;
    }

    // Recibir el pedido: suma al stock lo que llego de cada producto (ENTRADA con
    // pedido_id) y guarda lo recibido; la diferencia queda como faltante (HU30).
    // { pedido_id, items: [{ producto_id, cantidad }] }  (lo que no se envía cuenta como 0)
    if (req.method === "POST" && ruta === "/api/pedidos/recibir") {
        const datos = await leerBody(req);
        const pedido = await pedidoDe(db, B, datos.pedido_id, ErrorHttp);
        const items = Array.isArray(datos.items) ? datos.items : [];

        if (!ESTADOS_ABIERTOS.includes(pedido.estado)) {
            responder(res, 409, { error: "Ese pedido ya está cerrado" });
            return true;
        }

        const llego = new Map();

        for (const item of items) {
            const productoId = Number(item?.producto_id);
            const cantidad = Number(item?.cantidad);

            if (!idValido(productoId) || !Number.isInteger(cantidad) || cantidad < 0 || cantidad > 100000) {
                responder(res, 400, { error: "Cada producto necesita un ID válido y una cantidad entera" });
                return true;
            }

            llego.set(productoId, (llego.get(productoId) || 0) + cantidad);
        }

        const tx = await db.transaction("write");

        try {
            const lineas = (await tx.execute({
                sql: `SELECT d.id, d.producto_id, d.cantidad, p.nombre, p.stock
                      FROM pedido_detalle d JOIN productos p ON p.id = d.producto_id
                      WHERE d.pedido_id = ?`,
                args: [Number(pedido.id)]
            })).rows;

            const ajenos = [...llego.keys()].filter(id => !lineas.some(l => Number(l.producto_id) === id));

            if (ajenos.length > 0) {
                await tx.rollback();
                responder(res, 400, { error: "Hay productos que no están en este pedido; recíbelos en Recibir" });
                return true;
            }

            let unidades = 0;
            const falta = [];

            for (const l of lineas) {
                const productoId = Number(l.producto_id);
                const recibido = llego.get(productoId) || 0;

                await tx.execute({ sql: "UPDATE pedido_detalle SET recibido = ? WHERE id = ?", args: [recibido, Number(l.id)] });

                if (recibido > 0) {
                    await tx.execute({
                        sql: `INSERT INTO movimientos (bodega_id, usuario_id, producto_id, tipo, cantidad, observacion, pedido_id)
                              VALUES (?, ?, ?, 'ENTRADA', ?, ?, ?)`,
                        args: [B, yo.id, productoId, recibido, `Pedido #${Number(pedido.id)}`, Number(pedido.id)]
                    });

                    await tx.execute({ sql: "UPDATE productos SET stock = stock + ? WHERE id = ? AND bodega_id = ?", args: [recibido, productoId, B] });
                    unidades += recibido;
                }

                if (recibido < Number(l.cantidad)) {
                    falta.push({ producto_id: productoId, nombre: l.nombre, falta: Number(l.cantidad) - recibido });
                }
            }

            await tx.execute({
                sql: "UPDATE pedidos SET estado = 'RECIBIDO', recibido_at = CURRENT_TIMESTAMP WHERE id = ?",
                args: [Number(pedido.id)]
            });

            await tx.commit();

            responder(res, 200, { mensaje: "Pedido recibido", unidades, faltantes: falta, pedidos: await abiertos() });
            return true;
        } catch (error) {
            await tx.rollback();
            throw error;
        }
    }

    return false;
}

module.exports = { manejarReponer, prepararReposicion, aplicarReposicion, normalizarWhatsapp };
