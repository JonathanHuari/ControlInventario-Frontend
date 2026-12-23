// Fase 3 (Reponer): proveedores y órdenes de compra, contra una base SQLite temporal (no toca Turso).
// Ejecutar desde la carpeta backend:  npm test
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), "inventario-test-"));
const archivo = path.join(carpeta, "prueba.db");
const PORT = 4000 + Math.floor(Math.random() * 90);
const API = `http://127.0.0.1:${PORT}/api`;

const env = {
    ...process.env,
    TURSO_DATABASE_URL: `file:${archivo}`,
    TURSO_AUTH_TOKEN: "",
    AUTH_SECRET: "clave-de-prueba-de-al-menos-32-caracteres!!",
    // El dueño de prueba recibe la bodega 1, donde caen los datos que se insertan directo
    CELULAR_DUENO_BODEGA_1: "999000111",
    PORT: String(PORT)
};

const backend = path.join(__dirname, "..");
const node = (...args) =>
    execFileSync(process.execPath, args, { cwd: backend, env, stdio: "pipe" });

let servidor;

let token = null;

async function llamar(ruta, { metodo = "GET", cuerpo, crudo } = {}) {
    const respuesta = await fetch(API + ruta, {
        method: metodo,
        headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: crudo ?? (cuerpo ? JSON.stringify(cuerpo) : undefined)
    });

    return { status: respuesta.status, datos: await respuesta.json() };
}

before(async () => {
    node("db-init.js");
    node("migrate.js", "up");

    servidor = spawn(process.execPath, ["server.js"], { cwd: backend, env });

    for (let i = 0; i < 50; i++) {
        try {
            await fetch(API);
            break;
        } catch {
            await new Promise(r => setTimeout(r, 100));
        }
    }

    // Todo exige sesión: entra el dueño de la bodega 1
    const alta = await llamar("/auth/registro", {
        metodo: "POST",
        cuerpo: { bodega: "Bodega de prueba", nombre: "Dueño", celular: "999000111", password: "clave-segura-1" }
    });
    token = alta.datos.token;
});

after(() => {
    servidor?.kill();
    fs.rmSync(carpeta, { recursive: true, force: true });
});


const crearProducto = async (codigo, nombre, stock, minimo, extra = {}) =>
    (await llamar("/productos", {
        metodo: "POST",
        cuerpo: { codigo, nombre, stock, stock_minimo: minimo, precio_venta: 1, costo: 0.5, ...extra }
    })).datos.id;

let central, norte, gaseosa, aceite, leche, detergente;

test("HU26: registrar proveedores con WhatsApp normalizado y días de entrega", async () => {
    const r = await llamar("/proveedores", {
        metodo: "POST",
        cuerpo: { nombre: "Mayorista Central", whatsapp: "987 654 321", dias_entrega: ["v", "M", "zz"] }
    });
    assert.equal(r.status, 201);
    assert.equal(r.datos.whatsapp, "51987654321");
    central = r.datos.id;

    norte = (await llamar("/proveedores", {
        metodo: "POST",
        cuerpo: { nombre: "Distribuidora Norte", whatsapp: "+51 912 345 678", dias_entrega: "L" }
    })).datos.id;

    const malo = await llamar("/proveedores", { metodo: "POST", cuerpo: { nombre: "Sin número", whatsapp: "123" } });
    assert.equal(malo.status, 400);

    const lista = (await llamar("/proveedores")).datos;
    const c = lista.find(p => p.id === central);
    assert.equal(c.dias_entrega, "M,V");
    assert.equal(c.productos, 0);
});

test("HU26 y HU27: el producto guarda proveedor, máximo y múltiplo, y se validan", async () => {
    gaseosa = await crearProducto("G-500", "Gaseosa 500 ml", 4, 12, { proveedor_id: central, stock_maximo: 36, multiplo_pedido: 12 });
    aceite = await crearProducto("A-1L", "Aceite 1 L", 2, 6, { proveedor_id: central });
    leche = await crearProducto("L-400", "Leche evaporada", 3, 10, { proveedor_id: norte });
    detergente = await crearProducto("D-500", "Detergente 500 g", 1, 6);

    const p = (await llamar("/productos")).datos.find(x => Number(x.id) === gaseosa);
    assert.equal(Number(p.proveedor_id), central);
    assert.equal(Number(p.stock_maximo), 36);
    assert.equal(Number(p.multiplo_pedido), 12);

    const maxBajo = await llamar("/productos", {
        metodo: "POST",
        cuerpo: { codigo: "X-1", nombre: "X", stock: 0, stock_minimo: 10, stock_maximo: 10 }
    });
    assert.equal(maxBajo.status, 400);
    assert.equal((await llamar("/productos")).datos.some(x => x.codigo === "X-1"), false, "no se crea a medias");

    const provMalo = await llamar("/productos/reposicion", { metodo: "POST", cuerpo: { producto_id: aceite, proveedor_id: 999 } });
    assert.equal(provMalo.status, 404);

    // Editar sin mandar los campos nuevos los conserva
    const edit = await llamar("/productos/actualizar", {
        metodo: "POST",
        cuerpo: { id: gaseosa, codigo: "G-500", nombre: "Gaseosa 500 ml", stock_minimo: 12 }
    });
    assert.equal(edit.status, 200);
    const p2 = (await llamar("/productos")).datos.find(x => Number(x.id) === gaseosa);
    assert.equal(Number(p2.proveedor_id), central);
});

test("HU28: añadir a la orden de compra en borrador, una por proveedor", async () => {
    const r1 = await llamar("/pedidos/agregar", { metodo: "POST", cuerpo: { producto_id: gaseosa, cantidad: 36 } });
    assert.equal(r1.status, 201);
    const r2 = await llamar("/pedidos/agregar", { metodo: "POST", cuerpo: { producto_id: aceite, cantidad: 12 } });
    assert.equal(r2.datos.pedido_id, r1.datos.pedido_id, "mismo proveedor, misma orden");
    const r3 = await llamar("/pedidos/agregar", { metodo: "POST", cuerpo: { producto_id: leche, cantidad: 24 } });
    assert.notEqual(r3.datos.pedido_id, r1.datos.pedido_id);

    // Volver a añadir reemplaza la cantidad
    const r4 = await llamar("/pedidos/agregar", { metodo: "POST", cuerpo: { producto_id: gaseosa, cantidad: 24 } });
    assert.equal(r4.status, 200);
    assert.equal(r4.datos.ya_estaba, true);

    const sinProv = await llamar("/pedidos/agregar", { metodo: "POST", cuerpo: { producto_id: detergente, cantidad: 12 } });
    assert.equal(sinProv.status, 409);
    assert.equal(sinProv.datos.sin_proveedor, true);

    // Asignarle proveedor con un toque y ahora sí entra
    await llamar("/productos/reposicion", { metodo: "POST", cuerpo: { producto_id: detergente, proveedor_id: central } });
    const r5 = await llamar("/pedidos/agregar", { metodo: "POST", cuerpo: { producto_id: detergente, cantidad: 12 } });
    assert.equal(r5.datos.pedido_id, r1.datos.pedido_id);

    const borradores = (await llamar("/pedidos?estado=BORRADOR")).datos;
    assert.equal(borradores.length, 2);
    const delCentral = borradores.find(p => p.proveedor_id === central);
    assert.equal(delCentral.whatsapp, "51987654321");
    assert.deepEqual(delCentral.items.map(i => [i.nombre, i.cantidad]), [
        ["Gaseosa 500 ml", 24], ["Aceite 1 L", 12], ["Detergente 500 g", 12]
    ]);

    const cero = await llamar("/pedidos/agregar", { metodo: "POST", cuerpo: { producto_id: gaseosa, cantidad: 0 } });
    assert.equal(cero.status, 400);
});

test("varios a la vez en una sola transacción, y cada respuesta trae las órdenes abiertas", async () => {
    const extra = await crearProducto("E-1", "Fideos 500 g", 2, 10, { proveedor_id: norte });
    const r = await llamar("/pedidos/agregar", {
        metodo: "POST",
        cuerpo: { items: [{ producto_id: extra, cantidad: 20 }, { producto_id: leche, cantidad: 48 }] }
    });
    assert.equal(r.status, 201, "la leche ya estaba, pero los fideos son nuevos");
    assert.equal(r.datos.agregados.length, 2);
    const norteOrden = r.datos.pedidos.find(p => p.proveedor_id === norte);
    assert.deepEqual(norteOrden.items.map(i => [i.nombre, i.cantidad]).sort(), [["Fideos 500 g", 20], ["Leche evaporada", 48]]);

    // Si uno no puede entrar, no se guarda ninguno
    const sinProv = await crearProducto("E-2", "Sin proveedor", 0, 5);
    const malo = await llamar("/pedidos/agregar", {
        metodo: "POST",
        cuerpo: { items: [{ producto_id: extra, cantidad: 40 }, { producto_id: sinProv, cantidad: 5 }] }
    });
    assert.equal(malo.status, 409);
    assert.equal(malo.datos.producto_id, sinProv);
    const sigue = (await llamar("/pedidos?estado=BORRADOR")).datos.find(p => p.proveedor_id === norte);
    assert.equal(sigue.items.find(i => i.nombre === "Fideos 500 g").cantidad, 20);

    // Dejar la orden del norte como estaba para las pruebas siguientes
    await llamar("/pedidos/cantidad", { metodo: "POST", cuerpo: { pedido_id: sigue.id, producto_id: extra, cantidad: 0 } });
    const leche24 = await llamar("/pedidos/cantidad", { metodo: "POST", cuerpo: { pedido_id: sigue.id, producto_id: leche, cantidad: 24 } });
    assert.ok(Array.isArray(leche24.datos.pedidos));
});

test("cambiar cantidades y quitar; un borrador vacío desaparece", async () => {
    const norteId = (await llamar("/pedidos?estado=BORRADOR")).datos.find(p => p.proveedor_id === norte).id;
    const r = await llamar("/pedidos/cantidad", { metodo: "POST", cuerpo: { pedido_id: norteId, producto_id: leche, cantidad: 0 } });
    assert.equal(r.datos.pedido_vacio, true);
    assert.equal((await llamar("/pedidos?estado=BORRADOR")).datos.length, 1);

    const no = await llamar("/pedidos/cantidad", { metodo: "POST", cuerpo: { pedido_id: 999, producto_id: leche, cantidad: 1 } });
    assert.equal(no.status, 404);
});

test("HU29 y HU30: enviar, no cambiar lo enviado, recibir con faltantes", async () => {
    const pedido = (await llamar("/pedidos?estado=BORRADOR")).datos[0];

    const env = await llamar("/pedidos/enviar", { metodo: "POST", cuerpo: { pedido_id: pedido.id } });
    assert.equal(env.status, 200);
    const enviado = (await llamar("/pedidos?estado=ENVIADO")).datos[0];
    assert.equal(enviado.id, pedido.id);
    assert.match(enviado.enviado_at, /Z$/);

    const cambiar = await llamar("/pedidos/cantidad", { metodo: "POST", cuerpo: { pedido_id: pedido.id, producto_id: gaseosa, cantidad: 12 } });
    assert.equal(cambiar.status, 409);

    // Lo nuevo que se añada va a otro borrador del mismo proveedor
    const otro = await llamar("/pedidos/agregar", { metodo: "POST", cuerpo: { producto_id: gaseosa, cantidad: 12 } });
    assert.notEqual(otro.datos.pedido_id, pedido.id);

    const ajeno = await llamar("/pedidos/recibir", { metodo: "POST", cuerpo: { pedido_id: pedido.id, items: [{ producto_id: leche, cantidad: 1 }] } });
    assert.equal(ajeno.status, 400);

    // Llegó toda la gaseosa, la mitad del aceite y nada de detergente
    const rec = await llamar("/pedidos/recibir", {
        metodo: "POST",
        cuerpo: { pedido_id: pedido.id, items: [{ producto_id: gaseosa, cantidad: 24 }, { producto_id: aceite, cantidad: 6 }] }
    });
    assert.equal(rec.status, 200);
    assert.equal(rec.datos.unidades, 30);
    assert.deepEqual(rec.datos.faltantes.map(f => [f.nombre, f.falta]), [["Aceite 1 L", 6], ["Detergente 500 g", 12]]);

    const productos = (await llamar("/productos")).datos;
    assert.equal(Number(productos.find(p => Number(p.id) === gaseosa).stock), 28);
    assert.equal(Number(productos.find(p => Number(p.id) === aceite).stock), 8);
    assert.equal(Number(productos.find(p => Number(p.id) === detergente).stock), 1);

    const movimientos = (await llamar("/movimientos")).datos.filter(m => Number(m.pedido_id) === pedido.id);
    assert.equal(movimientos.length, 2);
    assert.ok(movimientos.every(m => m.tipo === "ENTRADA" && m.observacion === `Pedido #${pedido.id}`));

    const cerrado = (await llamar("/pedidos?estado=RECIBIDO")).datos[0];
    assert.deepEqual(cerrado.items.map(i => i.recibido), [24, 6, 0]);

    const otraVez = await llamar("/pedidos/recibir", { metodo: "POST", cuerpo: { pedido_id: pedido.id, items: [] } });
    assert.equal(otraVez.status, 409);
});

test("cancelar y desactivar proveedor", async () => {
    const borrador = (await llamar("/pedidos?estado=BORRADOR")).datos[0];
    assert.equal((await llamar("/pedidos/cancelar", { metodo: "POST", cuerpo: { pedido_id: borrador.id } })).status, 200);
    assert.equal((await llamar("/pedidos/cancelar", { metodo: "POST", cuerpo: { pedido_id: borrador.id } })).status, 409);

    assert.equal((await llamar("/proveedores/desactivar", { metodo: "POST", cuerpo: { id: central } })).status, 200);
    const r = await llamar("/pedidos/agregar", { metodo: "POST", cuerpo: { producto_id: gaseosa, cantidad: 12 } });
    assert.equal(r.status, 409);
    assert.equal((await llamar("/proveedores/activar", { metodo: "POST", cuerpo: { id: central } })).status, 200);
});

test("historial: sin filtros trae todos los estados, y se puede filtrar por proveedor", async () => {
    const todos = (await llamar("/pedidos")).datos;
    const estados = new Set(todos.map(p => p.estado));
    assert.ok(estados.has("RECIBIDO") && estados.has("CANCELADO"), "trae recibidos y cancelados");
    assert.ok(todos.every((p, i) => i === 0 || todos[i - 1].id > p.id), "el más nuevo primero");

    const recibido = todos.find(p => p.estado === "RECIBIDO");
    assert.match(recibido.recibido_at, /Z$/);
    assert.ok(recibido.items.every(i => i.recibido !== null), "guarda lo que llegó de cada producto");

    const delCentral = (await llamar(`/pedidos?proveedor_id=${central}`)).datos;
    assert.ok(delCentral.length > 0 && delCentral.every(p => p.proveedor_id === central));
    assert.equal((await llamar("/pedidos?limite=1")).datos.length, 1);
});

test("la migración 005 se puede revertir y volver a aplicar", async () => {
    servidor.kill();
    await new Promise(r => setTimeout(r, 200));
    // 006, 007 (Fase 4) y 008 (código de barras) van después: se revierten primero
    assert.match(node("migrate.js", "down").toString(), /009_bodegas/);
    assert.match(node("migrate.js", "down").toString(), /008_codigo_barras/);
    assert.match(node("migrate.js", "down").toString(), /007_clientes/);
    assert.match(node("migrate.js", "down").toString(), /006_panel/);
    const baja = node("migrate.js", "down").toString();
    assert.match(baja, /005_reponer/);
    const sube = node("migrate.js", "up").toString();
    assert.match(sube, /005_reponer/);
});
