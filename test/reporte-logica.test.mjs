// Pruebas del reporte del día o del mes (HU36). Ejecutar desde la raíz:  node --test test/reporte-logica.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { textoFecha, textoMomento, tituloPeriodo, filasPago, htmlReporte } from "../reporte-logica.js";

const base = {
    periodo: "dia",
    desde: "2026-12-22 00:00:00",
    hasta: "2026-12-22 15:04:00",
    venta: 170.5, tickets: 3, ticket_promedio: 56.83, ganancia: 90, unidades: 3,
    pagos: [{ medio: "EFECTIVO", ventas: 2, monto: 120.5 }, { medio: "FIADO", ventas: 1, monto: 50 }],
    abonos: [{ medio: "YAPE", abonos: 1, monto: 20 }],
    caja: {
        medios: [
            { medio: "EFECTIVO", ventas: 120.5, abonos: 0, total: 120.5 },
            { medio: "YAPE", ventas: 0, abonos: 20, total: 20 },
            { medio: "PLIN", ventas: 0, abonos: 0, total: 0 },
            { medio: "TARJETA", ventas: 0, abonos: 0, total: 0 }
        ],
        entro: 140.5, efectivo: 120.5, fiado: 50
    },
    productos: [
        { nombre: "Teclado mecánico RGB", codigo: "PROD003", unidades: 1, venta: 189, ganancia: 64 },
        { nombre: "Mouse <Optical>", codigo: "PROD002", unidades: 2, venta: 50, ganancia: -2 }
    ],
    bajo_minimo: [{ nombre: "Cable USB-C 1 m", codigo: "PROD012", stock: 0, minimo: 10, proveedor: null }],
    serie: [{ clave: 9, tickets: 1, venta: 50 }, { clave: 15, tickets: 2, venta: 120.5 }]
};

test("fechas y horas en español de Perú", () => {
    assert.equal(textoFecha("2026-12-22"), "martes 22 de diciembre de 2026");
    assert.equal(textoFecha("2026-12-01", false), "1 de diciembre de 2026");
    assert.equal(textoMomento("2026-12-22 15:04:00"), "22/12/2026, 3:04 p. m.");
    assert.equal(textoMomento("2026-12-22 00:30:00"), "22/12/2026, 12:30 a. m.");
    assert.equal(textoMomento("2026-12-22 12:00:00"), "22/12/2026, 12:00 m.");
});

test("título del día y del mes", () => {
    assert.deepEqual(tituloPeriodo(base), {
        titulo: "Reporte del día",
        rango: "Martes 22 de diciembre de 2026, hasta las 3:04 p. m."
    });
    const mes = tituloPeriodo({ ...base, periodo: "mes", desde: "2026-12-01 00:00:00" });
    assert.equal(mes.titulo, "Reporte del mes: Diciembre 2026");
    assert.equal(mes.rango, "Del 1 al 22 de diciembre de 2026");
});

test("medios de pago: solo los usados, el fiado no entra a caja", () => {
    const filas = filasPago(base);
    assert.deepEqual(filas.map(f => f.medio), ["EFECTIVO", "YAPE", "FIADO"]);
    assert.deepEqual(filas[1], { medio: "YAPE", nombre: "Yape", ventas: 0, vendido: 0, abonos: 20, entro: 20 });
    assert.equal(filas[2].entro, null);
    // Sin ventas igual se muestra la fila de efectivo
    const vacio = filasPago({ ...base, pagos: [], abonos: [] });
    assert.deepEqual(vacio.map(f => f.medio), ["EFECTIVO"]);
});

test("la hoja trae todo lo que pide la historia y escapa los nombres", () => {
    const h = htmlReporte(base);
    for (const parte of ["Ventas por medio de pago y caja", "Lo más vendido", "Ventas por hora", "Productos bajo el mínimo (1)"]) {
        assert.ok(h.includes(parte), parte);
    }
    assert.ok(h.includes("S/ 170.50"));
    assert.ok(h.includes("Por cobrar"));
    assert.ok(h.includes("Quedó por cobrar al fiado S/ 50.00"));
    assert.ok(h.includes("En efectivo deberías tener S/ 120.50"));
    assert.ok(h.includes("Mouse &lt;Optical&gt;"));
    assert.ok(!h.includes("<Optical>"));
    assert.ok(h.includes('class="num negativo">S/ -2.00'));
    assert.ok(h.includes("Sin proveedor"));
    assert.ok(h.includes("3 p. m."));
});

test("sin ventas la hoja lo dice en vez de quedar vacía", () => {
    const h = htmlReporte({ ...base, periodo: "mes", venta: 0, tickets: 0, pagos: [], abonos: [], productos: [], serie: [], bajo_minimo: [], caja: { ...base.caja, fiado: 0, entro: 0, efectivo: 0 } });
    assert.ok(h.includes("No hubo ventas en este período."));
    assert.ok(h.includes("Ningún producto está bajo el mínimo."));
    assert.ok(h.includes("Ventas por día"));
    assert.ok(!h.includes("Quedó por cobrar"));
});
