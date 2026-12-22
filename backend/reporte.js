// Fase 3 · Entender (Jira HU36, CDI-54): reporte del día o del mes para imprimir o
// guardar en PDF. Una sola llamada, GET /api/reporte?periodo=dia|mes, trae todo ya sumado.
//
// Como el panel, cuenta en hora de Lima (UTC-5): "el día" es desde las 00:00 de hoy y
// "el mes" desde el día 1, ambos hasta este momento.

const { fechaLima } = require("./panel");

const L = "datetime(v.created_at, '-5 hours')";
const LF = "datetime(f.created_at, '-5 hours')";
const PERIODOS = ["dia", "mes"];
const MEDIOS = ["EFECTIVO", "YAPE", "PLIN", "TARJETA", "FIADO"];

const redondear = n => Math.round((Number(n) || 0) * 100) / 100;

function rango(periodo, ahora = Date.now()) {
    const hasta = fechaLima(ahora);
    const desde = periodo === "mes"
        ? hasta.slice(0, 8) + "01 00:00:00"
        : hasta.slice(0, 10) + " 00:00:00";
    return { desde, hasta };
}

// Cuánta plata entró a la caja: ventas cobradas más lo que pagaron los que deben.
// Lo vendido al fiado no entra: queda por cobrar.
function cuadreDeCaja(pagos, abonos) {
    const venta = m => pagos.find(p => p.medio === m)?.monto || 0;
    const abono = m => abonos.find(a => a.medio === m)?.monto || 0;
    const medios = ["EFECTIVO", "YAPE", "PLIN", "TARJETA"].map(m => ({
        medio: m,
        ventas: redondear(venta(m)),
        abonos: redondear(abono(m)),
        total: redondear(venta(m) + abono(m))
    }));

    return {
        medios,
        entro: redondear(medios.reduce((s, x) => s + x.total, 0)),
        efectivo: medios[0].total,
        fiado: redondear(venta("FIADO"))
    };
}

async function datosReporte(db, bodegaId, periodo, ahora = Date.now()) {
    const B = bodegaId;
    const { desde, hasta } = rango(periodo, ahora);
    const serie = periodo === "dia"
        ? `SELECT CAST(strftime('%H', ${L}) AS INTEGER) AS k, COUNT(*) AS tickets, SUM(v.total) AS venta
           FROM ventas v WHERE v.bodega_id = ? AND ${L} >= ? AND ${L} <= ? GROUP BY k ORDER BY k`
        : `SELECT date(${L}) AS k, COUNT(*) AS tickets, SUM(v.total) AS venta
           FROM ventas v WHERE v.bodega_id = ? AND ${L} >= ? AND ${L} <= ? GROUP BY k ORDER BY k`;

    const [resumen, porProducto, pagos, abonos, tiempo, bajos] = await db.batch([
        { sql: `SELECT COUNT(*) AS tickets, COALESCE(SUM(v.total), 0) AS venta
                FROM ventas v WHERE v.bodega_id = ? AND ${L} >= ? AND ${L} <= ?`, args: [B, desde, hasta] },
        { sql: `SELECT d.producto_id AS id, p.nombre, p.codigo, SUM(d.cantidad) AS unidades, SUM(d.subtotal) AS venta,
                       SUM(d.subtotal - d.cantidad * COALESCE(d.costo_unitario, p.costo, 0)) AS ganancia
                FROM venta_detalle d
                INNER JOIN ventas v ON v.id = d.venta_id
                INNER JOIN productos p ON p.id = d.producto_id
                WHERE v.bodega_id = ? AND ${L} >= ? AND ${L} <= ?
                GROUP BY d.producto_id`, args: [B, desde, hasta] },
        { sql: `SELECT UPPER(COALESCE(v.medio_pago, 'EFECTIVO')) AS medio, COUNT(*) AS ventas, SUM(v.total) AS monto
                FROM ventas v WHERE v.bodega_id = ? AND ${L} >= ? AND ${L} <= ? GROUP BY medio`, args: [B, desde, hasta] },
        { sql: `SELECT UPPER(COALESCE(f.medio_pago, 'EFECTIVO')) AS medio, COUNT(*) AS abonos, SUM(f.monto) AS monto
                FROM fiado f WHERE f.bodega_id = ? AND f.tipo = 'ABONO' AND ${LF} >= ? AND ${LF} <= ? GROUP BY medio`, args: [B, desde, hasta] },
        { sql: serie, args: [B, desde, hasta] },
        {
            sql: `SELECT p.nombre, p.codigo, p.stock, p.stock_minimo, pr.nombre AS proveedor
                  FROM productos p LEFT JOIN proveedores pr ON pr.id = p.proveedor_id
                  WHERE p.bodega_id = ? AND p.activo = 1 AND p.stock <= p.stock_minimo
                  ORDER BY (p.stock - p.stock_minimo) ASC, p.nombre ASC`,
            args: [B]
        }
    ], "read");

    const venta = redondear(resumen.rows[0]?.venta);
    const tickets = Number(resumen.rows[0]?.tickets) || 0;

    const productos = porProducto.rows.map(r => ({
        nombre: r.nombre,
        codigo: r.codigo,
        unidades: Number(r.unidades) || 0,
        venta: redondear(r.venta),
        ganancia: redondear(r.ganancia)
    })).sort((a, b) => b.venta - a.venta || b.unidades - a.unidades);

    const listaPagos = pagos.rows
        .map(r => ({ medio: String(r.medio), ventas: Number(r.ventas) || 0, monto: redondear(r.monto) }))
        .sort((a, b) => MEDIOS.indexOf(a.medio) - MEDIOS.indexOf(b.medio));
    const listaAbonos = abonos.rows
        .map(r => ({ medio: String(r.medio), abonos: Number(r.abonos) || 0, monto: redondear(r.monto) }));

    return {
        periodo,
        desde,
        hasta,
        generado: new Date(ahora).toISOString(),
        venta,
        tickets,
        ticket_promedio: tickets ? redondear(venta / tickets) : 0,
        ganancia: redondear(productos.reduce((s, p) => s + p.ganancia, 0)),
        unidades: productos.reduce((s, p) => s + p.unidades, 0),
        pagos: listaPagos,
        abonos: listaAbonos,
        caja: cuadreDeCaja(listaPagos, listaAbonos),
        productos: productos.slice(0, 15),
        bajo_minimo: bajos.rows.map(r => ({
            nombre: r.nombre,
            codigo: r.codigo,
            stock: Number(r.stock) || 0,
            minimo: Number(r.stock_minimo) || 0,
            proveedor: r.proveedor || null
        })),
        serie: tiempo.rows.map(r => ({
            clave: periodo === "dia" ? Number(r.k) : String(r.k),
            tickets: Number(r.tickets) || 0,
            venta: redondear(r.venta)
        }))
    };
}

async function manejarReporte(req, res, ruta, url, { db, responder, yo }) {
    if (!(req.method === "GET" && ruta === "/api/reporte")) {
        return false;
    }

    const periodo = String(url.searchParams.get("periodo") || "dia");

    if (!PERIODOS.includes(periodo)) {
        responder(res, 400, { error: "El período debe ser dia o mes" });
        return true;
    }

    responder(res, 200, await datosReporte(db, yo.bodega_id, periodo));
    return true;
}

module.exports = { manejarReporte, datosReporte, rango, cuadreDeCaja };
