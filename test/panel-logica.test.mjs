// Pruebas de la lógica del panel (Fase 4). Ejecutar desde la raíz:  node --test test/panel-logica.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    soles, textoHora, tituloVenta, textoComparacion, barrasPrincipales, masVendidos,
    partesPago, colorDias, textoDias, textoRitmo, mapaDeCalor
} from "../panel-logica.js";

const base = { dias: 1, venta: 65.1, promedio_diario: 65.1, dia_semana: "martes", comparacion: { antes: 77.5, porcentaje: -16 } };

test("montos y horas en español de Perú", () => {
    assert.equal(soles(3.2), "S/ 3.20");
    assert.equal(soles(undefined), "S/ 0.00");
    assert.equal(textoHora(7), "7 a. m.");
    assert.equal(textoHora(12), "12 m.");
    assert.equal(textoHora(19), "7 p. m.");
    assert.equal(textoHora(0), "12 a. m.");
    assert.equal(tituloVenta(1), "Hoy vendiste");
    assert.equal(tituloVenta(7), "En 7 días vendiste");
});

test("HU32: la comparación dice contra qué se compara", () => {
    assert.equal(textoComparacion(base), "▼ 16% vs. el martes pasado a esta hora");
    assert.equal(textoComparacion({ ...base, dias: 7, comparacion: { porcentaje: 25 } }), "▲ 25% vs. la semana anterior");
    assert.equal(textoComparacion({ ...base, dias: 30, promedio_diario: 107.78 }), "Unos S/ 107.78 por día");
    assert.equal(textoComparacion({ ...base, venta: 0, comparacion: { antes: 0, porcentaje: null } }), "Todavía no hay ventas hoy");
    assert.equal(textoComparacion({ ...base, comparacion: { antes: 0, porcentaje: null } }), "Sin ventas registradas el martes pasado a esta hora");
});

test("barras: alto relativo, horas que faltan y eje", () => {
    const p = { dias: 1, barras: [{ clave: "6", venta: 0 }, { clave: "7", venta: 20 }, { clave: "8", venta: 10, futuro: true }] };
    const r = barrasPrincipales(p);
    assert.deepEqual(r.barras.map(b => b.alto), [4, 100, 50]);
    assert.equal(r.barras[2].futuro, true);
    assert.deepEqual(r.eje, ["6 a. m.", "8 a. m."]);

    const s = barrasPrincipales({ dias: 7, barras: [{ clave: "2026-12-16", venta: 5 }, { clave: "2026-12-22", venta: 10 }] });
    assert.deepEqual(s.eje, ["Miércoles", "Hoy"]);
    assert.equal(s.barras.at(-1).ultima, true, "el día de hoy se resalta");
    assert.deepEqual(barrasPrincipales({ dias: 1, barras: [] }).eje, ["", ""]);
});

test("HU33 y HU35: lo más vendido por ventas o por ganancia", () => {
    const productos = [
        { nombre: "Gaseosa", unidades: 9, venta: 22.5, ganancia: 7.2 },
        { nombre: "Café", unidades: 2, venta: 17.8, ganancia: 8.2 },
        { nombre: "Agua", unidades: 0, venta: 0, ganancia: 0 }
    ];
    const v = masVendidos(productos, "venta");
    assert.deepEqual(v.map(x => x.nombre), ["Gaseosa", "Café"]);
    assert.equal(v[0].ancho, 100);
    assert.equal(v[0].dato, "9 u · S/ 22.50");
    const g = masVendidos(productos, "ganancia");
    assert.deepEqual(g.map(x => x.nombre), ["Café", "Gaseosa"]);
    assert.equal(g[0].dato, "te dejó S/ 8.20");
});

test("pagos: nombre, porcentaje y sin medios en cero", () => {
    const r = partesPago([{ medio: "EFECTIVO", monto: 58 }, { medio: "YAPE", monto: 42 }, { medio: "PLIN", monto: 0 }]);
    assert.deepEqual(r.map(x => [x.nombre, x.porcentaje, x.clase]), [["Efectivo", 58, "efectivo"], ["Yape", 42, "yape"]]);
});

test("HU34: colores y texto de los días que dura", () => {
    assert.equal(colorDias(0), "rojo");
    assert.equal(colorDias(2), "rojo");
    assert.equal(colorDias(3), "ambar");
    assert.equal(colorDias(7), "ambar");
    assert.equal(colorDias(8), "verde");
    assert.deepEqual(textoDias(0), { numero: "<1", unidad: "día" });
    assert.deepEqual(textoDias(1), { numero: "1", unidad: "día" });
    assert.deepEqual(textoDias(5), { numero: "5", unidad: "días" });
    assert.equal(textoRitmo(1.125), "1,1");
    assert.equal(textoRitmo(3), "3");
});

test("HU33: mapa de calor de lunes a domingo y su momento más fuerte", () => {
    const matriz = Array.from({ length: 7 }, () => Array(24).fill(0));
    matriz[6][19] = 40; // sábado 7 p. m.
    matriz[1][6] = 10;  // lunes 6 a. m.: amplía el mapa
    const m = mapaDeCalor({ matriz, pico: { dia: 6, hora: 19, venta: 40 } });
    assert.deepEqual(m.filas.map(f => f.letra), ["L", "M", "M", "J", "V", "S", "D"]);
    assert.equal(m.desde, 6);
    assert.equal(m.hasta, 21);
    assert.equal(m.filas[5].celdas[19 - 6].intensidad, 1);
    assert.equal(m.pico, "Tu momento más fuerte: los sábados a las 7 p. m.");
    assert.equal(mapaDeCalor({ matriz, pico: { dia: 0, hora: 13, venta: 40 } }).pico, "Tu momento más fuerte: los domingos a la 1 p. m.");
    assert.equal(mapaDeCalor(null).pico, "");
});
