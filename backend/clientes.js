// Fase 4 (Jira E08) · Clientes y fiado: el cuaderno de la bodega en la app.
// HU37: registrar clientes (nombre, celular, nota) y ver sus compras.
// HU38: vender al fiado y llevar el saldo por cliente, con tope opcional.
// HU39: recordar la deuda por WhatsApp (la app solo arma el enlace; el bodeguero envía)
//       y anotar la fecha del último recordatorio.
//
// La venta al fiado se registra en POST /api/ventas (server.js) con medio_pago FIADO;
// aquí están las rutas de clientes, pagos a cuenta y recordatorios.

const { normalizarWhatsapp } = require("./reponer");

const DIA_MS = 24 * 60 * 60 * 1000;
const LIMA_MS = 5 * 60 * 60 * 1000;
const MEDIOS_ABONO = ["EFECTIVO", "YAPE", "PLIN"];

// Tope con el que la app registra a un cliente nuevo (el mismo que propone fiado.js).
// El cajero registra clientes con este tope; cambiarlo es decisión del dueño.
const TOPE_INICIAL = 50;

const redondear = n => Math.round((Number(n) || 0) * 100) / 100;

// "2026-12-22 17:05:00" (UTC, como lo guarda SQLite) -> milisegundos
const msDe = fecha => Date.parse(String(fecha).replace(" ", "T") + (String(fecha).endsWith("Z") ? "" : "Z"));

// Días calendario en Lima entre dos instantes (hoy = 0, ayer = 1)
function diasLima(desdeMs, hastaMs) {
    const dia = ms => Math.floor((ms - LIMA_MS) / DIA_MS);
    return Math.max(0, dia(hastaMs) - dia(desdeMs));
}

// Estado de la cuenta de un cliente a partir de sus cargos y abonos.
// Los abonos pagan primero lo más antiguo: la deuda "empieza" en el primer cargo
// que todavía no está cubierto. movimientos: [{ tipo, monto, created_at }]
function cuenta(movimientos, ahora = Date.now()) {
    const cargos = movimientos
        .filter(m => m.tipo === "CARGO")
        .sort((a, b) => msDe(a.created_at) - msDe(b.created_at) || Number(a.id || 0) - Number(b.id || 0));

    const totalCargos = cargos.reduce((s, m) => s + Number(m.monto), 0);
    const totalAbonos = movimientos.filter(m => m.tipo === "ABONO").reduce((s, m) => s + Number(m.monto), 0);
    const saldo = redondear(totalCargos - totalAbonos);

    let cubierto = totalAbonos;
    let desde = null;

    for (const c of cargos) {
        if (cubierto + 0.005 >= Number(c.monto)) {
            cubierto -= Number(c.monto);
        } else {
            desde = c.created_at;
            break;
        }
    }

    return {
        saldo: saldo > 0 ? saldo : 0,
        deuda_desde: saldo > 0 ? desde : null,
        dias_deuda: saldo > 0 && desde ? diasLima(msDe(desde), ahora) : null
    };
}

// Fecha UTC de SQLite a ISO con Z, para que el navegador la convierta bien
const iso = v => (typeof v === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v) ? v.replace(" ", "T") + "Z" : v);

function armarCliente(c, movimientos, extra = {}, ahora = Date.now()) {
    const estado = cuenta(movimientos, ahora);

    return {
        id: Number(c.id),
        nombre: c.nombre,
        celular: c.celular || null,
        nota: c.nota || "",
        tope: c.tope === null || c.tope === undefined ? null : Number(c.tope),
        activo: Number(c.activo),
        ultimo_recordatorio: iso(c.ultimo_recordatorio) || null,
        dias_recordatorio: c.ultimo_recordatorio ? diasLima(msDe(c.ultimo_recordatorio), ahora) : null,
        ...estado,
        deuda_desde: iso(estado.deuda_desde),
        compras: Number(extra.compras || 0),
        ultima_compra: iso(extra.ultima_compra) || null
    };
}

async function listarClientes(db, bodegaId, ahora = Date.now()) {
    const [clientes, movs, compras] = await db.batch([
        { sql: "SELECT * FROM clientes WHERE bodega_id = ? AND activo = 1", args: [bodegaId] },
        { sql: "SELECT id, cliente_id, tipo, monto, created_at FROM fiado WHERE bodega_id = ?", args: [bodegaId] },
        {
            sql: `SELECT cliente_id, COUNT(*) AS compras, MAX(created_at) AS ultima_compra
                  FROM ventas WHERE bodega_id = ? AND cliente_id IS NOT NULL GROUP BY cliente_id`,
            args: [bodegaId]
        }
    ], "read");

    const lista = clientes.rows.map(c => armarCliente(
        c,
        movs.rows.filter(m => Number(m.cliente_id) === Number(c.id)),
        compras.rows.find(x => Number(x.cliente_id) === Number(c.id)),
        ahora
    ));

    // Primero quien debe hace más tiempo; luego los que compraron hace poco
    return lista.sort((a, b) =>
        (b.saldo > 0) - (a.saldo > 0) ||
        (b.dias_deuda ?? -1) - (a.dias_deuda ?? -1) ||
        String(b.ultima_compra || "").localeCompare(String(a.ultima_compra || "")) ||
        a.nombre.localeCompare(b.nombre, "es")
    );
}

async function unCliente(db, bodegaId, id, ahora = Date.now()) {
    const [cli, movs, compras] = await db.batch([
        { sql: "SELECT * FROM clientes WHERE id = ? AND bodega_id = ?", args: [id, bodegaId] },
        { sql: "SELECT id, cliente_id, tipo, monto, created_at FROM fiado WHERE cliente_id = ? AND bodega_id = ?", args: [id, bodegaId] },
        {
            sql: `SELECT COUNT(*) AS compras, MAX(created_at) AS ultima_compra
                  FROM ventas WHERE cliente_id = ? AND bodega_id = ?`,
            args: [id, bodegaId]
        }
    ], "read");

    if (!cli.rows[0]) {
        return null;
    }

    return armarCliente(cli.rows[0], movs.rows, compras.rows[0], ahora);
}

// Texto corto de lo que llevó: "Leche 400 g ×2, Pan ×5"
function resumenProductos(lineas) {
    return lineas
        .map(l => `${l.producto}${Number(l.cantidad) > 1 ? " ×" + Number(l.cantidad) : ""}`)
        .join(", ");
}

async function detalleCliente(db, bodegaId, id, ahora = Date.now()) {
    const cliente = await unCliente(db, bodegaId, id, ahora);

    if (!cliente) {
        return null;
    }

    const [movs, ventas, lineas] = await db.batch([
        {
            sql: `SELECT id, tipo, monto, venta_id, medio_pago, created_at
                  FROM fiado WHERE cliente_id = ? AND bodega_id = ? ORDER BY created_at DESC, id DESC LIMIT 100`,
            args: [id, bodegaId]
        },
        {
            sql: `SELECT id, total, medio_pago, created_at FROM ventas
                  WHERE cliente_id = ? AND bodega_id = ? ORDER BY id DESC LIMIT 50`,
            args: [id, bodegaId]
        },
        {
            sql: `SELECT d.venta_id, d.cantidad, p.nombre AS producto
                  FROM venta_detalle d
                  JOIN productos p ON p.id = d.producto_id
                  JOIN ventas v ON v.id = d.venta_id
                  WHERE v.cliente_id = ? AND v.bodega_id = ?
                  ORDER BY d.id`,
            args: [id, bodegaId]
        }
    ], "read");

    const productosDe = ventaId => resumenProductos(lineas.rows.filter(l => Number(l.venta_id) === Number(ventaId)));

    return {
        ...cliente,
        movimientos: movs.rows.map(m => ({
            id: Number(m.id),
            tipo: m.tipo,
            monto: Number(m.monto),
            venta_id: m.venta_id === null ? null : Number(m.venta_id),
            medio_pago: m.medio_pago || null,
            productos: m.venta_id === null ? "" : productosDe(m.venta_id),
            created_at: iso(m.created_at)
        })),
        compras: ventas.rows.map(v => ({
            id: Number(v.id),
            total: Number(v.total),
            medio_pago: v.medio_pago,
            productos: productosDe(v.id),
            created_at: iso(v.created_at)
        }))
    };
}

// Lee y valida los datos de un cliente. Devuelve solo los campos enviados.
function leerCliente(datos, ErrorHttp, nuevo) {
    const salida = {};

    if (nuevo || datos.nombre !== undefined) {
        const nombre = String(datos.nombre ?? "").trim().replace(/\s+/g, " ");

        if (!nombre || nombre.length > 80) {
            throw new ErrorHttp(400, "Escribe el nombre del cliente (hasta 80 letras)");
        }

        salida.nombre = nombre;
    }

    if (datos.celular !== undefined) {
        const texto = String(datos.celular ?? "").trim();

        if (texto === "") {
            salida.celular = null;
        } else {
            const celular = normalizarWhatsapp(texto);

            if (!celular) {
                throw new ErrorHttp(400, "Revisa el celular: 9 dígitos si es de Perú, o con el código de país");
            }

            salida.celular = celular;
        }
    }

    if (datos.nota !== undefined) {
        salida.nota = String(datos.nota ?? "").trim().slice(0, 200);
    }

    if (datos.tope !== undefined) {
        if (datos.tope === null || datos.tope === "" || Number(datos.tope) === 0) {
            salida.tope = null;
        } else {
            const tope = Number(datos.tope);

            if (!Number.isFinite(tope) || tope < 0 || tope > 100000) {
                throw new ErrorHttp(400, "El tope debe ser un monto mayor que cero, o vacío para no poner tope");
            }

            salida.tope = redondear(tope);
        }
    }

    return salida;
}

const idDe = valor => {
    const id = Number(valor);
    return Number.isInteger(id) && id > 0 ? id : null;
};

async function manejarClientes(req, res, ruta, url, { db, responder, leerBody, ErrorHttp, yo, exigirDueno }) {
    if (!ruta.startsWith("/api/clientes")) {
        return false;
    }

    const B = yo.bodega_id;

    // Lista de clientes activos con su saldo
    if (req.method === "GET" && ruta === "/api/clientes") {
        responder(res, 200, await listarClientes(db, B));
        return true;
    }

    // Ficha: saldo, cargos y abonos, y sus compras
    if (req.method === "GET" && ruta === "/api/clientes/detalle") {
        const id = idDe(url.searchParams.get("id"));

        if (!id) {
            throw new ErrorHttp(400, "Falta el cliente");
        }

        const detalle = await detalleCliente(db, B, id);

        if (!detalle) {
            throw new ErrorHttp(404, "Cliente no encontrado");
        }

        responder(res, 200, detalle);
        return true;
    }

    if (req.method === "POST" && ruta === "/api/clientes") {
        const cuerpo = await leerBody(req);

        const datos = leerCliente(cuerpo, ErrorHttp, true);

        // El tope de fiado lo pone el dueño; el cajero registra con el tope de siempre
        if (yo.rol !== "dueno") {
            if (datos.tope !== undefined && datos.tope !== TOPE_INICIAL) {
                exigirDueno(yo, "El tope de fiado lo pone el dueño");
            }

            datos.tope = TOPE_INICIAL;
        }

        const r = await db.execute({
            sql: "INSERT INTO clientes (bodega_id, nombre, celular, nota, tope) VALUES (?, ?, ?, ?, ?)",
            args: [B, datos.nombre, datos.celular ?? null, datos.nota ?? "", datos.tope ?? null]
        });

        responder(res, 201, await unCliente(db, B, Number(r.lastInsertRowid)));
        return true;
    }

    if (req.method === "POST" && ruta === "/api/clientes/actualizar") {
        const cuerpo = await leerBody(req);
        const id = idDe(cuerpo.id);

        if (!id) {
            throw new ErrorHttp(400, "Falta el cliente");
        }

        const datos = leerCliente(cuerpo, ErrorHttp, false);

        // El cajero puede corregir nombre, celular o nota; el tope solo si no cambia
        if (yo.rol !== "dueno" && datos.tope !== undefined) {
            const actual = await unCliente(db, B, id);

            if (actual && actual.tope !== datos.tope) {
                exigirDueno(yo, "El tope de fiado lo pone el dueño");
            }

            delete datos.tope;
        }

        const campos = Object.keys(datos);

        if (campos.length > 0) {
            const r = await db.execute({
                sql: `UPDATE clientes SET ${campos.map(c => `${c} = ?`).join(", ")} WHERE id = ? AND bodega_id = ?`,
                args: [...campos.map(c => datos[c]), id, B]
            });

            if (Number(r.rowsAffected) === 0) {
                throw new ErrorHttp(404, "Cliente no encontrado");
            }
        }

        const cliente = await unCliente(db, B, id);

        if (!cliente) {
            throw new ErrorHttp(404, "Cliente no encontrado");
        }

        responder(res, 200, cliente);
        return true;
    }

    // Pago a cuenta: no puede pasar de lo que debe
    if (req.method === "POST" && ruta === "/api/clientes/abono") {
        const cuerpo = await leerBody(req);
        const id = idDe(cuerpo.cliente_id);
        const monto = redondear(cuerpo.monto);
        const medio = String(cuerpo.medio_pago || "EFECTIVO").trim().toUpperCase();

        if (!id) {
            throw new ErrorHttp(400, "Falta el cliente");
        }

        if (!(monto > 0)) {
            throw new ErrorHttp(400, "El pago debe ser mayor que cero");
        }

        if (!MEDIOS_ABONO.includes(medio)) {
            throw new ErrorHttp(400, `Medio de pago inválido. Use ${MEDIOS_ABONO.join(", ")}`);
        }

        const antes = await unCliente(db, B, id);

        if (!antes) {
            throw new ErrorHttp(404, "Cliente no encontrado");
        }

        if (monto > antes.saldo + 0.005) {
            throw new ErrorHttp(400, `${antes.nombre} debe S/ ${antes.saldo.toFixed(2)}; el pago no puede ser mayor`);
        }

        await db.execute({
            sql: "INSERT INTO fiado (bodega_id, usuario_id, cliente_id, tipo, monto, medio_pago) VALUES (?, ?, ?, 'ABONO', ?, ?)",
            args: [B, yo.id, id, monto, medio]
        });

        responder(res, 201, await unCliente(db, B, id));
        return true;
    }

    // Anota que se le recordó hoy. El mensaje lo envía el bodeguero desde su WhatsApp.
    if (req.method === "POST" && ruta === "/api/clientes/recordatorio") {
        const id = idDe((await leerBody(req)).cliente_id);

        if (!id) {
            throw new ErrorHttp(400, "Falta el cliente");
        }

        const r = await db.execute({
            sql: "UPDATE clientes SET ultimo_recordatorio = CURRENT_TIMESTAMP WHERE id = ? AND bodega_id = ?",
            args: [id, B]
        });

        if (Number(r.rowsAffected) === 0) {
            throw new ErrorHttp(404, "Cliente no encontrado");
        }

        responder(res, 200, await unCliente(db, B, id));
        return true;
    }

    return false;
}

module.exports = { manejarClientes, cuenta, diasLima, unCliente };
