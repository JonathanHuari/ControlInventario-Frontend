// Pruebas de la lógica de Clientes y fiado (Fase 4, Jira E08). Ejecutar desde la raíz:  node --test test/fiado-logica.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    iniciales, primerNombre, textoHace, etiquetaDeuda, estadoTope, montosAbono, pasoAbono,
    mensajeRecordatorio, lineaDeTiempo, fechaCorta, resumenCuaderno, deudaVieja
} from "../fiado-logica.js";

test("nombres e iniciales", () => {
    assert.equal(iniciales("Carmen Quispe"), "CQ");
    assert.equal(iniciales("  rosa "), "R");
    assert.equal(iniciales(""), "?");
    assert.equal(primerNombre("Don Lucho"), "Don");
    assert.equal(textoHace(0), "hoy");
    assert.equal(textoHace(1), "ayer");
    assert.equal(textoHace(18), "hace 18 días");
});

test("HU39: la etiqueta separa al día, de 7 a 15 y más de 15 días", () => {
    assert.equal(etiquetaDeuda({ saldo: 0 }).clase, "ok");
    assert.equal(etiquetaDeuda({ saldo: 12, dias_deuda: 0 }).texto, "de hoy");
    assert.equal(etiquetaDeuda({ saldo: 12, dias_deuda: 3 }).clase, "nueva");
    assert.equal(etiquetaDeuda({ saldo: 12, dias_deuda: 7 }).clase, "media");
    assert.equal(etiquetaDeuda({ saldo: 12, dias_deuda: 15 }).clase, "media");
    assert.equal(etiquetaDeuda({ saldo: 12, dias_deuda: 16 }).clase, "vieja");
    assert.equal(deudaVieja({ saldo: 0, dias_deuda: 40 }), false);
});

test("HU38: el tope avisa cuando la compra lo pasa", () => {
    const ok = estadoTope(32.5, 80, 14.5);
    assert.equal(ok.despues, 47);
    assert.equal(ok.pasa, false);
    assert.equal(ok.pctAntes, 41);

    const pasa = estadoTope(86, 100, 14.5);
    assert.equal(pasa.pasa, true);
    assert.equal(pasa.exceso, 0.5);
    assert.ok(pasa.pctAntes + pasa.pctCompra <= 100);

    const sinTope = estadoTope(500, null, 20);
    assert.equal(sinTope.conTope, false);
    assert.equal(sinTope.pasa, false);
});

test("HU38: pagos con botones y de a S/ 1, sin pasar la deuda", () => {
    assert.deepEqual(montosAbono(32.5).map(m => m.texto), ["Todo", "S/ 20", "S/ 10", "S/ 5"]);
    assert.deepEqual(montosAbono(8).map(m => m.texto), ["Todo", "S/ 5"]);
    assert.deepEqual(montosAbono(0), []);
    assert.equal(pasoAbono(32.5, 1, 32.5), 32.5);
    assert.equal(pasoAbono(20, -1, 32.5), 19);
    assert.equal(pasoAbono(1, -1, 32.5), 1);
    assert.equal(pasoAbono(0.5, -1, 0.5), 0.5);
});

test("HU39: el recordatorio lleva el monto y es amable", () => {
    const c = { nombre: "Carmen Quispe", saldo: 32.5, dias_deuda: 18 };
    const amable = mensajeRecordatorio(c);
    assert.match(amable, /^Hola, Carmen\./);
    assert.match(amable, /S\/ 32\.50/);
    assert.match(amable, /hace 18 días/);
    assert.match(mensajeRecordatorio({ ...c, dias_deuda: 0 }), /en la bodega\. Puedes/);
    assert.match(mensajeRecordatorio(c, "yape"), /Yape/);
    assert.ok(mensajeRecordatorio(c, "corto").length < amable.length);
});

test("HU37: la línea de tiempo une fiados, pagos y compras pagadas", () => {
    const linea = lineaDeTiempo({
        movimientos: [
            { tipo: "ABONO", monto: 10, medio_pago: "YAPE", created_at: "2026-12-17T15:00:00Z" },
            { tipo: "CARGO", monto: 22.5, productos: "Arroz 5 kg", created_at: "2026-12-04T15:00:00Z" }
        ],
        compras: [
            { total: 22.5, medio_pago: "FIADO", productos: "Arroz 5 kg", created_at: "2026-12-04T15:00:00Z" },
            { total: 2, medio_pago: "EFECTIVO", productos: "Pan ×4", created_at: "2026-12-20T15:00:00Z" }
        ]
    });
    assert.deepEqual(linea.map(x => x.clase), ["pagada", "abono", "cargo"], "la compra fiada no sale dos veces");
    assert.equal(linea[1].titulo, "Pago con Yape");
    assert.equal(linea[2].monto, "+ S/ 22.50");
});

test("fechas en Lima y resumen del cuaderno", () => {
    assert.equal(fechaCorta("2026-12-23T03:00:00Z"), "22 dic");
    assert.deepEqual(resumenCuaderno([
        { saldo: 86, dias_deuda: 26 }, { saldo: 32.5, dias_deuda: 18 }, { saldo: 12, dias_deuda: 3 }, { saldo: 0 }
    ]), { total: 130.5, deudores: 3, viejos: 2 });
});
