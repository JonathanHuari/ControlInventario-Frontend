// Fase 4 · Entender: el panel del negocio (HU32 a HU35).
// Una sola llamada, GET /api/panel?dias=1|7|30, trae todo lo que muestra el panel
// para que el celular no tenga que pedir y sumar cientos de ventas.
//
// Las fechas se guardan en UTC (CURRENT_TIMESTAMP); la bodega vive en Lima (UTC-5,
// sin horario de verano), así que "hoy" y las horas se cuentan con 5 horas menos.

const DIA_MS = 24 * 60 * 60 * 1000;
const LIMA_MS = 5 * 60 * 60 * 1000;
const L = "datetime(v.created_at, '-5 hours')";
const PERIODOS = [1, 7, 30];
const NOMBRES_DIA = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

const redondear = n => Math.round((Number(n) || 0) * 100) / 100;

// "2026-12-22 17:05:00" en hora de Lima, a partir de un instante en milisegundos
const fechaLima = ms => new Date(ms - LIMA_MS).toISOString().replace("T", " ").slice(0, 19);
const diaLima = ms => fechaLima(ms).slice(0, 10);
const inicioDia = (ahora, haceDias) => diaLima(ahora - haceDias * DIA_MS) + " 00:00:00";

// Días entre dos fechas "AAAA-MM-DD"
const diasEntre = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / DIA_MS);

// Días que dura el stock al ritmo de venta. Sin ventas no hay ritmo: null.
function diasDeCobertura(stock, ritmo) {
    if (!(ritmo > 0)) {
        return null;
    }
    return Math.max(0, Math.floor((Number(stock) || 0) / ritmo));
}

function comparar(venta, antes) {
    if (!(antes > 0)) {
        return null;
    }
    return Math.round(100 * (venta - antes) / antes);
}

async function datosPanel(db, bodegaId, dias, ahora = Date.now()) {
    const B = bodegaId;
    const ahoraL = fechaLima(ahora);
    const hoy = ahoraL.slice(0, 10);
    const horaActual = Number(ahoraL.slice(11, 13));
    const desde = inicioDia(ahora, dias - 1);
    const desde30 = inicioDia(ahora, 29);
    const desde14 = inicioDia(ahora, 13);

    // Con qué se compara: hoy contra el mismo día de la semana pasada hasta la misma hora;
    // 7 y 30 días contra el período igual de antes.
    const antes = dias === 1
        ? [inicioDia(ahora, 7), fechaLima(ahora - 7 * DIA_MS)]
        : [inicioDia(ahora, 2 * dias - 1), fechaLima(Date.parse(desde.replace(" ", "T") + "Z") + LIMA_MS - 1000)];

    const serie = dias === 1
        ? `SELECT CAST(strftime('%H', ${L}) AS INTEGER) AS k, SUM(v.total) AS venta
           FROM ventas v WHERE v.bodega_id = ? AND ${L} >= ? AND ${L} <= ? GROUP BY k`
        : `SELECT date(${L}) AS k, SUM(v.total) AS venta
           FROM ventas v WHERE v.bodega_id = ? AND ${L} >= ? AND ${L} <= ? GROUP BY k`;

    const [resumen, previo, porProducto, porTiempo, pagos, calor, ritmos, productos, pedidos, primera] = await db.batch([
        { sql: `SELECT COUNT(*) AS tickets, COALESCE(SUM(v.total), 0) AS venta
                FROM ventas v WHERE v.bodega_id = ? AND ${L} >= ? AND ${L} <= ?`, args: [B, desde, ahoraL] },
        { sql: `SELECT COALESCE(SUM(v.total), 0) AS venta
                FROM ventas v WHERE v.bodega_id = ? AND ${L} >= ? AND ${L} <= ?`, args: [B, ...antes] },
        { sql: `SELECT d.producto_id AS id, p.nombre, SUM(d.cantidad) AS unidades, SUM(d.subtotal) AS venta,
                       SUM(d.subtotal - d.cantidad * COALESCE(d.costo_unitario, p.costo, 0)) AS ganancia
                FROM venta_detalle d
                INNER JOIN ventas v ON v.id = d.venta_id
                INNER JOIN productos p ON p.id = d.producto_id
                WHERE v.bodega_id = ? AND ${L} >= ? AND ${L} <= ?
                GROUP BY d.producto_id`, args: [B, desde, ahoraL] },
        { sql: serie, args: [B, desde, ahoraL] },
        { sql: `SELECT COALESCE(v.medio_pago, 'EFECTIVO') AS medio, COUNT(*) AS ventas, SUM(v.total) AS monto
                FROM ventas v WHERE v.bodega_id = ? AND ${L} >= ? AND ${L} <= ? GROUP BY medio`, args: [B, desde, ahoraL] },
        { sql: `SELECT CAST(strftime('%w', ${L}) AS INTEGER) AS dia, CAST(strftime('%H', ${L}) AS INTEGER) AS hora,
                       SUM(v.total) AS venta
                FROM ventas v WHERE v.bodega_id = ? AND ${L} >= ? GROUP BY dia, hora`, args: [B, desde30] },
        { sql: `SELECT d.producto_id AS id,
                       SUM(CASE WHEN ${L} >= ? THEN d.cantidad ELSE 0 END) AS u30,
                       MAX(${L}) AS ultima
                FROM venta_detalle d INNER JOIN ventas v ON v.id = d.venta_id
                WHERE v.bodega_id = ?
                GROUP BY d.producto_id`, args: [desde30, B] },
        { sql: "SELECT id, nombre, stock, stock_minimo, costo, created_at FROM productos WHERE bodega_id = ? AND activo = 1", args: [B] },
        { sql: "SELECT COUNT(*) AS n FROM pedidos WHERE bodega_id = ? AND estado = 'ENVIADO'", args: [B] },
        { sql: `SELECT MIN(${L}) AS primera FROM ventas v WHERE v.bodega_id = ?`, args: [B] }
    ], "read");

    const venta = redondear(resumen.rows[0]?.venta);
    const tickets = Number(resumen.rows[0]?.tickets) || 0;
    const ventaAntes = redondear(previo.rows[0]?.venta);

    const lineas = porProducto.rows.map(r => ({
        id: Number(r.id),
        nombre: r.nombre,
        unidades: Number(r.unidades) || 0,
        venta: redondear(r.venta),
        ganancia: redondear(r.ganancia)
    })).sort((a, b) => b.venta - a.venta);

    // Desde cuándo hay ventas: con menos de 30 días de historia, el ritmo se divide
    // entre los días que realmente hubo, para no subestimarlo.
    const primeraVenta = primera.rows[0]?.primera ? String(primera.rows[0].primera).slice(0, 10) : null;
    const diasHistoria = primeraVenta ? diasEntre(primeraVenta, hoy) + 1 : 0;
    const diasRitmo = Math.min(30, Math.max(1, diasHistoria));

    // Serie del gráfico principal
    let barras;
    if (dias === 1) {
        const porHora = new Map(porTiempo.rows.map(r => [Number(r.k), Number(r.venta) || 0]));
        const horas = [...porHora.keys()];
        const desdeH = Math.min(6, ...horas), hastaH = Math.max(22, ...horas);
        barras = [];
        for (let h = desdeH; h <= hastaH; h++) {
            barras.push({ clave: String(h), venta: redondear(porHora.get(h)), futuro: h > horaActual });
        }
    } else {
        const porDia = new Map(porTiempo.rows.map(r => [String(r.k), Number(r.venta) || 0]));
        barras = [];
        for (let k = dias - 1; k >= 0; k--) {
            const dia = diaLima(ahora - k * DIA_MS);
            barras.push({ clave: dia, venta: redondear(porDia.get(dia)), futuro: false });
        }
    }

    // Días de cobertura (HU34) y productos dormidos
    const ritmoDe = new Map(ritmos.rows.map(r => [Number(r.id), { u30: Number(r.u30) || 0, ultima: r.ultima }]));
    const activos = productos.rows.map(p => {
        const r = ritmoDe.get(Number(p.id));
        const ritmo = r ? r.u30 / diasRitmo : 0;
        return {
            id: Number(p.id),
            nombre: p.nombre,
            stock: Number(p.stock) || 0,
            minimo: Number(p.stock_minimo) || 0,
            costo: Number(p.costo) || 0,
            creado: String(p.created_at || "").slice(0, 19),
            ultima: r?.ultima ? String(r.ultima) : null,
            ritmo
        };
    });

    const cobertura = activos
        .filter(p => p.ritmo > 0)
        .map(p => ({
            id: p.id,
            nombre: p.nombre,
            stock: p.stock,
            minimo: p.minimo,
            ritmo: Math.round(p.ritmo * 10) / 10,
            dias: diasDeCobertura(p.stock, p.ritmo)
        }))
        .sort((a, b) => a.dias - b.dias || b.ritmo - a.ritmo)
        .slice(0, 6);

    // Dormidos: con stock, registrados hace más de 2 semanas y sin ventas en 2 semanas.
    // Solo se calcula cuando la bodega ya tiene 2 semanas vendiendo con la app.
    const listoDormidos = diasHistoria >= 14;
    const hace14Utc = fechaLima(ahora - 14 * DIA_MS + LIMA_MS);
    const dormidos = listoDormidos
        ? activos
            .filter(p => p.stock > 0 && p.creado && p.creado <= hace14Utc && (!p.ultima || p.ultima < desde14))
            .map(p => ({
                id: p.id,
                nombre: p.nombre,
                stock: p.stock,
                parado: redondear(p.stock * p.costo),
                dias_sin_venta: p.ultima ? diasEntre(p.ultima.slice(0, 10), hoy) : null
            }))
            .sort((a, b) => b.parado - a.parado)
        : [];

    // Mapa de calor (HU33): 7 días (0 = domingo) x 24 horas, últimos 30 días
    const matriz = Array.from({ length: 7 }, () => Array(24).fill(0));
    let pico = null;
    for (const r of calor.rows) {
        const d = Number(r.dia), h = Number(r.hora), v = redondear(r.venta);
        matriz[d][h] = v;
        if (!pico || v > pico.venta) {
            pico = { dia: d, hora: h, venta: v };
        }
    }

    const diasPromedio = Math.max(1, Math.min(dias, diasHistoria || 1));

    return {
        dias,
        generado: new Date(ahora).toISOString(),
        hoy,
        hora: horaActual,
        dia_semana: NOMBRES_DIA[new Date(Date.parse(hoy + "T12:00:00Z")).getUTCDay()],
        venta,
        ganancia: redondear(lineas.reduce((s, l) => s + l.ganancia, 0)),
        tickets,
        ticket_promedio: tickets ? redondear(venta / tickets) : 0,
        promedio_diario: redondear(venta / diasPromedio),
        comparacion: { antes: ventaAntes, porcentaje: comparar(venta, ventaAntes) },
        barras,
        productos: lineas.slice(0, 50),
        pagos: pagos.rows
            .map(r => ({ medio: String(r.medio).toUpperCase(), ventas: Number(r.ventas) || 0, monto: redondear(r.monto) }))
            .sort((a, b) => b.monto - a.monto),
        tarjetas: {
            inventario_costo: redondear(activos.reduce((s, p) => s + Math.max(0, p.stock) * p.costo, 0)),
            bajo_minimo: activos.filter(p => p.stock <= p.minimo).length,
            pedidos_en_camino: Number(pedidos.rows[0]?.n) || 0
        },
        cobertura,
        dormidos: {
            listo: listoDormidos,
            parado: redondear(dormidos.reduce((s, p) => s + p.parado, 0)),
            productos: dormidos.slice(0, 8)
        },
        calor: { matriz, pico },
        dias_historia: diasHistoria
    };
}

async function manejarPanel(req, res, ruta, url, { db, responder, yo }) {
    if (!(req.method === "GET" && ruta === "/api/panel")) {
        return false;
    }

    const dias = Number(url.searchParams.get("dias") || 1);

    if (!PERIODOS.includes(dias)) {
        responder(res, 400, { error: "El período debe ser 1, 7 o 30 días" });
        return true;
    }

    responder(res, 200, await datosPanel(db, yo.bodega_id, dias));
    return true;
}

module.exports = { manejarPanel, datosPanel, diasDeCobertura, comparar, fechaLima };
