// Pruebas de la lógica de Reponer (Fase 3). Ejecutar desde la raíz:  node --test test/reponer-logica.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    maximoDe, multiploDe, sugerido, pasoCantidad, textoCantidad, cantidadesRapidas,
    normalizarWhatsapp, mensajePedido, enlaceWhatsapp, faltantes, textoDias
} from "../reponer-logica.js";

test("HU27: el ejemplo de Jira sugiere 36", () => {
    assert.equal(sugerido({ id: 1, stock: 8, min: 10, max: 40, multiple: 12 }), 36);
});

test("sin máximo usa el doble del mínimo y sin múltiplo usa la caja del escáner", () => {
    const p = { id: 2, stock: 4, min: 12 };
    const empaques = [{ producto_id: 2, unidades: 24 }, { producto_id: 2, unidades: 12 }, { producto_id: 9, unidades: 6 }];
    assert.equal(maximoDe(p), 24);
    assert.equal(multiploDe(p, empaques), 12);
    assert.equal(sugerido(p, empaques), 24);
    assert.equal(sugerido(p), 20);
    // Casos de sus datos reales: cable USB-C (0 de mínimo 10) y monitor (2 de mínimo 3)
    assert.equal(sugerido({ id: 12, stock: 0, min: 10 }), 20);
    assert.equal(sugerido({ id: 6, stock: 2, min: 3 }), 4);
});

test("un máximo que no supera al mínimo no se usa", () => {
    assert.equal(maximoDe({ min: 10, max: 10 }), 20);
});

test("cantidades para elegir con un toque", () => {
    assert.deepEqual(cantidadesRapidas(12, 24), [12, 24, 36, 48, 60, 72]);
    assert.deepEqual(cantidadesRapidas(12, 96), [12, 24, 36, 48, 60, 72, 96]);
    assert.deepEqual(cantidadesRapidas(1, 7), [1, 2, 3, 5, 6, 7, 10, 12, 20, 24, 50]);
});

test("siempre sugiere al menos un múltiplo, aunque el stock esté lleno", () => {
    assert.equal(sugerido({ id: 1, stock: 50, min: 5, multiple: 6 }), 6);
    assert.equal(sugerido({ id: 1, stock: 0, min: 0 }), 1);
});

test("subir y bajar de a una caja sin bajar de una", () => {
    assert.equal(pasoCantidad(24, 12, 1), 36);
    assert.equal(pasoCantidad(24, 12, -1), 12);
    assert.equal(pasoCantidad(12, 12, -1), 12);
    assert.equal(pasoCantidad(10, 12, 1), 24);
});

test("cantidad en cajas cuando cuadra", () => {
    assert.equal(textoCantidad(24, 12), "2 cajas (24 und)");
    assert.equal(textoCantidad(12, 12), "1 caja (12 und)");
    assert.equal(textoCantidad(5, 1), "5 und");
    assert.equal(textoCantidad(30, 12), "30 und");
});

test("WhatsApp: celular peruano recibe el 51 y se rechaza lo que no es número", () => {
    assert.equal(normalizarWhatsapp("987 654 321"), "51987654321");
    assert.equal(normalizarWhatsapp("+51 987-654-321"), "51987654321");
    assert.equal(normalizarWhatsapp("0051987654321"), "51987654321");
    assert.equal(normalizarWhatsapp("12345"), null);
    assert.equal(normalizarWhatsapp(""), null);
});

test("el mensaje lista todo el pedido y el enlace lo lleva escrito", () => {
    const texto = mensajePedido("Mayorista Central", [
        { nombre: "Gaseosa 500 ml", cantidad: 24, multiplo: 12 },
        { nombre: "Arroz 1 kg", cantidad: 5, multiplo: 1 }
    ]);
    assert.equal(texto, "Hola, Mayorista Central. Quisiera hacer este pedido:\n• 2 cajas (24 und) de Gaseosa 500 ml\n• 5 und de Arroz 1 kg\n¿Me confirma el día de entrega? Gracias.");
    const url = enlaceWhatsapp("987654321", texto);
    assert.ok(url.startsWith("https://wa.me/51987654321?text="));
    assert.equal(decodeURIComponent(url.split("text=")[1]), texto);
    assert.equal(enlaceWhatsapp("x", texto), null);
});

test("faltantes y días de entrega", () => {
    assert.deepEqual(
        faltantes([{ producto_id: 1, cantidad: 24, recibido: 12 }, { producto_id: 2, cantidad: 6, recibido: 6 }]).map(f => [f.producto_id, f.falta]),
        [[1, 12]]
    );
    assert.equal(textoDias("M,V"), "martes y viernes");
    assert.equal(textoDias("L,X,V"), "lunes, miércoles y viernes");
    assert.equal(textoDias(""), "");
});
