// Pruebas de la lógica del escáner (Fase 2). Ejecutar desde la raíz:  node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    resolverCodigo, esRepetido, sumar, cambiar, totalDe, unidadesDe,
    montosSugeridos, vuelto, masVendidos, ventasDeHoy, porAcabarse, buscarEnLista
} from "../pos-logica.js";

const productos = [
    { id: 1, name: "Gaseosa 500 ml", code: "7750001000011", price: 2.5, stock: 18, min: 12, active: true },
    { id: 2, name: "Leche evaporada", code: "7751234000016", price: 4.2, stock: 4, min: 10, active: true },
    { id: 3, name: "Pan francés", code: "PAN", price: 0.2, stock: 100, min: 20, active: true },
    { id: 4, name: "Producto viejo", code: "VIEJO", price: 1, stock: 5, min: 1, active: false }
];
const empaques = [{ producto_id: 2, codigo: "17751234000014", unidades: 12 }];

test("se escanea por el código de barras y también por el código interno", () => {
    const lista = [
        { id: 7, name: "Gaseosa", code: "PROD015", barcode: "7750001000011", price: 2.5, stock: 5, min: 1, active: true },
        { id: 8, name: "Pan", code: "PROD016", barcode: "", price: 0.2, stock: 50, min: 1, active: true }
    ];

    assert.equal(resolverCodigo("7750001000011", lista).producto.id, 7);
    assert.equal(resolverCodigo("prod016", lista).producto.id, 8);
    assert.equal(resolverCodigo("", lista), null);
    assert.equal(buscarEnLista(lista, "77500010").length, 1);
});

test("un código de producto suma 1 y uno de caja suma sus unidades", () => {
    assert.equal(resolverCodigo(" 7751234000016 ", productos, empaques).producto.id, 2);
    assert.equal(resolverCodigo("pan", productos, empaques).unidades, 1);

    const caja = resolverCodigo("17751234000014", productos, empaques);
    assert.equal(caja.tipo, "caja");
    assert.equal(caja.unidades, 12);
    assert.equal(caja.producto.id, 2);

    assert.equal(resolverCodigo("VIEJO", productos, empaques), null);
    assert.equal(resolverCodigo("999", productos, empaques), null);
    assert.equal(resolverCodigo("", productos, empaques), null);
});

test("el mismo código frente a la cámara no se suma dos veces seguidas", () => {
    const ultimo = { codigo: "PAN", momento: 1000, visto: 1000 };
    assert.equal(esRepetido("pan", ultimo, 1500), true);

    // Sigue frente a la cámara: aunque pase el tiempo, no se vuelve a sumar
    ultimo.visto = 1500;
    assert.equal(esRepetido("pan", ultimo, 2200), true);

    // Se retiró y volvió a apuntar: suma otra unidad
    ultimo.visto = 2200;
    assert.equal(esRepetido("pan", ultimo, 3100), false);

    assert.equal(esRepetido("7751234000016", ultimo, 2300), false);
    assert.equal(esRepetido("pan", null, 1100), false);
});

test("buscar en la lista sin tildes, por palabras y con lo más vendido primero", () => {
    const lista = [
        ...productos,
        { id: 5, name: "Azúcar rubia 1 kg", code: "7750002", price: 4, stock: 9, min: 2, active: true },
        { id: 6, name: "Leche condensada", code: "7750003", price: 5, stock: 3, min: 2, active: true }
    ];
    const ventas = [{ detalle: [{ producto_id: 6, cantidad: 5 }] }];

    assert.deepEqual(buscarEnLista(lista, "azucar", ventas).map(p => p.id), [5]);
    assert.deepEqual(buscarEnLista(lista, "LECHE", ventas).map(p => p.id), [6, 2]);
    assert.deepEqual(buscarEnLista(lista, "leche evap", ventas).map(p => p.id), [2]);
    assert.deepEqual(buscarEnLista(lista, "7750003", ventas).map(p => p.id), [6]);
    assert.equal(buscarEnLista(lista, "", ventas)[0].id, 6);
    assert.ok(!buscarEnLista(lista, "viejo", ventas).length);
});

test("escanear de nuevo suma uno, lo último queda arriba y no pasa del stock", () => {
    let r = sumar([], 1, 1, 18);
    r = sumar(r.lista, 2, 1, 4);
    r = sumar(r.lista, 1, 1, 18);

    assert.deepEqual(r.lista, [{ pid: 1, qty: 2 }, { pid: 2, qty: 1 }]);

    const tope = sumar([{ pid: 2, qty: 4 }], 2, 1, 4);
    assert.equal(tope.ok, false);
    assert.equal(tope.disponible, 4);
    assert.deepEqual(tope.lista, [{ pid: 2, qty: 4 }]);
});

test("más y menos cambian la cantidad y en cero quitan la fila", () => {
    const lista = [{ pid: 1, qty: 2 }, { pid: 2, qty: 1 }];
    assert.deepEqual(cambiar(lista, 2, -1), [{ pid: 1, qty: 2 }]);
    assert.deepEqual(cambiar(lista, 1, 1, 18), [{ pid: 1, qty: 3 }, { pid: 2, qty: 1 }]);
    assert.deepEqual(cambiar([{ pid: 2, qty: 4 }], 2, 1, 4), [{ pid: 2, qty: 4 }]);
});

test("total, unidades y vuelto en soles", () => {
    const lista = [{ pid: 1, qty: 3 }, { pid: 2, qty: 1 }, { pid: 3, qty: 5 }];
    assert.equal(totalDe(lista, productos), 12.7);
    assert.equal(unidadesDe(lista), 9);
    assert.equal(vuelto(12.7, 20), 7.3);
});

test("montos sugeridos: exacto y los billetes que alcanzan", () => {
    assert.deepEqual(montosSugeridos(12.7), [12.7, 13, 20, 50]);
    assert.deepEqual(montosSugeridos(8.4), [8.4, 9, 10, 20]);
    assert.deepEqual(montosSugeridos(20), [20, 50, 100, 200]);
    assert.deepEqual(montosSugeridos(150), [150, 200]);
});

test("botones rápidos con lo más vendido que tenga stock", () => {
    const ventas = [
        { detalle: [{ producto_id: 3, cantidad: 10 }, { producto_id: 1, cantidad: 2 }] },
        { detalle: [{ producto_id: 4, cantidad: 50 }, { producto_id: 1, cantidad: 1 }] }
    ];

    assert.deepEqual(masVendidos(ventas, productos).map(p => p.id), [3, 1]);
});

test("ventas de hoy y productos por acabarse", () => {
    const hoy = new Date(2026, 11, 22, 18, 0);
    const ventas = [
        { total: 8.4, created_at: new Date(2026, 11, 22, 9, 30).toISOString() },
        { total: 3, created_at: new Date(2026, 11, 22, 17, 0).toISOString() },
        { total: 99, created_at: new Date(2026, 11, 21, 20, 0).toISOString() }
    ];

    assert.deepEqual(ventasDeHoy(ventas, hoy), { cantidad: 2, total: 11.4 });
    assert.deepEqual(porAcabarse(productos).map(p => p.id), [2]);
});
