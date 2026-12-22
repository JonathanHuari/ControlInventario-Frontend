// Reporte del día o del mes (HU36, CDI-54). No necesita base: usa una base simulada.
// Ejecutar desde la carpeta backend:  node --test test/reporte.test.js
const { test } = require("node:test");
const assert = require("node:assert");
const { rango, cuadreDeCaja, datosReporte, manejarReporte } = require("../reporte");

// 22 dic 2026, 17:30 en UTC = 12:30 en Lima
const AHORA = Date.parse("2026-12-22T17:30:00Z");

test("el día va desde las 00:00 de Lima y el mes desde el día 1", () => {
    assert.deepStrictEqual(rango("dia", AHORA), { desde: "2026-12-22 00:00:00", hasta: "2026-12-22 12:30:00" });
    assert.deepStrictEqual(rango("mes", AHORA), { desde: "2026-12-01 00:00:00", hasta: "2026-12-22 12:30:00" });
    // A las 2 a. m. en UTC todavía es el día anterior en Lima
    const madrugada = Date.parse("2027-01-01T02:00:00Z");
    assert.deepStrictEqual(rango("mes", madrugada), { desde: "2026-12-01 00:00:00", hasta: "2026-12-31 21:00:00" });
});

test("caja: suma ventas cobradas y abonos de fiado; lo fiado queda aparte", () => {
    const caja = cuadreDeCaja(
        [{ medio: "EFECTIVO", monto: 100 }, { medio: "YAPE", monto: 40.5 }, { medio: "FIADO", monto: 30 }],
        [{ medio: "EFECTIVO", monto: 10 }, { medio: "PLIN", monto: 5 }]
    );
    assert.strictEqual(caja.efectivo, 110);
    assert.strictEqual(caja.entro, 155.5);
    assert.strictEqual(caja.fiado, 30);
    assert.deepStrictEqual(caja.medios.map(m => m.medio), ["EFECTIVO", "YAPE", "PLIN", "TARJETA"]);
    assert.deepStrictEqual(caja.medios[2], { medio: "PLIN", ventas: 0, abonos: 5, total: 5 });
});

// Base simulada: devuelve las filas en el orden de las consultas del reporte
function baseSimulada(filas) {
    const llamadas = [];
    return {
        llamadas,
        batch: async (consultas, modo) => {
            llamadas.push({ consultas, modo });
            return filas.map(rows => ({ rows }));
        }
    };
}

test("datos del reporte: totales, orden y listas", async () => {
    const db = baseSimulada([
        [{ tickets: 3, venta: 170.5 }],
        [
            { id: 2, nombre: "Mouse Optical", codigo: "PROD002", unidades: 2, venta: 50, ganancia: 26 },
            { id: 3, nombre: "Teclado mecánico RGB", codigo: "PROD003", unidades: 1, venta: 189, ganancia: 64 }
        ],
        [{ medio: "FIADO", ventas: 1, monto: 50 }, { medio: "EFECTIVO", ventas: 2, monto: 120.5 }],
        [{ medio: "YAPE", abonos: 1, monto: 20 }],
        [{ k: 9, tickets: 1, venta: 50 }, { k: 11, tickets: 2, venta: 120.5 }],
        [{ nombre: "Cable USB-C 1 m", codigo: "PROD012", stock: 0, stock_minimo: 10, proveedor: "Jonathan Huari" }]
    ]);

    const r = await datosReporte(db, 7, "dia", AHORA);

    assert.strictEqual(db.llamadas[0].modo, "read");
    // Cada consulta va limitada a la bodega (7) antes del rango de fechas
    assert.deepStrictEqual(db.llamadas[0].consultas[0].args, [7, "2026-12-22 00:00:00", "2026-12-22 12:30:00"]);
    assert.ok(db.llamadas[0].consultas.every(c => c.args[0] === 7 && /bodega_id = \?/.test(c.sql)));
    assert.strictEqual(r.venta, 170.5);
    assert.strictEqual(r.tickets, 3);
    assert.strictEqual(r.ticket_promedio, 56.83);
    assert.strictEqual(r.ganancia, 90);
    assert.strictEqual(r.unidades, 3);
    assert.deepStrictEqual(r.productos.map(p => p.codigo), ["PROD003", "PROD002"]);
    assert.deepStrictEqual(r.pagos.map(p => p.medio), ["EFECTIVO", "FIADO"]);
    assert.strictEqual(r.caja.entro, 140.5);
    assert.strictEqual(r.caja.fiado, 50);
    assert.deepStrictEqual(r.bajo_minimo[0], { nombre: "Cable USB-C 1 m", codigo: "PROD012", stock: 0, minimo: 10, proveedor: "Jonathan Huari" });
    assert.deepStrictEqual(r.serie, [{ clave: 9, tickets: 1, venta: 50 }, { clave: 11, tickets: 2, venta: 120.5 }]);
});

test("sin ventas el reporte sale en cero, sin errores", async () => {
    const db = baseSimulada([[{ tickets: 0, venta: 0 }], [], [], [], [], []]);
    const r = await datosReporte(db, 1, "mes", AHORA);
    assert.strictEqual(r.venta, 0);
    assert.strictEqual(r.ticket_promedio, 0);
    assert.strictEqual(r.caja.entro, 0);
    assert.deepStrictEqual(r.productos, []);
    assert.deepStrictEqual(db.llamadas[0].consultas[0].args, [1, "2026-12-01 00:00:00", "2026-12-22 12:30:00"]);
});

test("la ruta solo acepta dia o mes", async () => {
    let respuesta;
    const responder = (res, status, cuerpo) => { respuesta = { status, cuerpo }; };
    const url = q => new URL("http://x/api/reporte" + q);

    assert.strictEqual(await manejarReporte({ method: "GET" }, {}, "/api/panel", url(""), { responder }), false);

    await manejarReporte({ method: "GET" }, {}, "/api/reporte", url("?periodo=semana"), { responder });
    assert.strictEqual(respuesta.status, 400);

    const db = baseSimulada([[{ tickets: 0, venta: 0 }], [], [], [], [], []]);
    await manejarReporte({ method: "GET" }, {}, "/api/reporte", url("?periodo=mes"), { db, responder, yo: { bodega_id: 1 } });
    assert.strictEqual(respuesta.status, 200);
    assert.strictEqual(respuesta.cuerpo.periodo, "mes");
});
