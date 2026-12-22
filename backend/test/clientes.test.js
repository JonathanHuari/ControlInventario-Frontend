// Fase 4 (Jira E08): clientes y fiado, contra una base SQLite temporal (no toca Turso).
// Ejecutar desde la carpeta backend:  npm test
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createClient } = require("@libsql/client");
const { cuenta, diasLima } = require("../clientes");

const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), "inventario-fiado-"));
const archivo = path.join(carpeta, "prueba.db");
const PORT = 4200 + Math.floor(Math.random() * 90);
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
let db;

let token = null;

async function llamar(ruta, { metodo = "GET", cuerpo } = {}) {
    const respuesta = await fetch(API + ruta, {
        method: metodo,
        headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: cuerpo ? JSON.stringify(cuerpo) : undefined
    });

    return { status: respuesta.status, datos: await respuesta.json() };
}

before(async () => {
    node("db-init.js");
    node("migrate.js", "up");

    db = createClient({ url: `file:${archivo}` });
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
    db?.close();
    fs.rmSync(carpeta, { recursive: true, force: true });
});

test("lógica: los pagos cubren primero la deuda más antigua", () => {
    const ahora = Date.parse("2026-12-22T17:00:00Z");
    const movs = [
        { id: 1, tipo: "CARGO", monto: 22.5, created_at: "2026-12-04 15:00:00" },
        { id: 2, tipo: "CARGO", monto: 20, created_at: "2026-12-13 15:00:00" },
        { id: 3, tipo: "ABONO", monto: 22.5, created_at: "2026-12-17 15:00:00" }
    ];
    // El primer cargo quedó pagado: la deuda viene del segundo, de hace 9 días
    assert.deepEqual(cuenta(movs, ahora), { saldo: 20, deuda_desde: "2026-12-13 15:00:00", dias_deuda: 9 });
    assert.deepEqual(cuenta([...movs, { id: 4, tipo: "ABONO", monto: 20, created_at: "2026-12-20 10:00:00" }], ahora),
        { saldo: 0, deuda_desde: null, dias_deuda: null });
    // Días de Lima: las 03:00 UTC del 23 aún son el 22 en Lima
    assert.equal(diasLima(Date.parse("2026-12-22T15:00:00Z"), Date.parse("2026-12-23T03:00:00Z")), 0);
    assert.equal(diasLima(Date.parse("2026-12-22T15:00:00Z"), Date.parse("2026-12-23T06:00:00Z")), 1);
});

let carmen, lucho, leche, pan;

test("HU37: registrar clientes con celular, nota y tope", async () => {
    const r = await llamar("/clientes", {
        metodo: "POST",
        cuerpo: { nombre: "  Carmen   Quispe ", celular: "987 654 321", nota: "Vecina del 3er piso", tope: 50 }
    });
    assert.equal(r.status, 201);
    assert.equal(r.datos.nombre, "Carmen Quispe");
    assert.equal(r.datos.celular, "51987654321", "un celular peruano recibe el 51");
    assert.equal(r.datos.tope, 50);
    assert.equal(r.datos.saldo, 0);
    carmen = r.datos.id;

    lucho = (await llamar("/clientes", { metodo: "POST", cuerpo: { nombre: "Don Lucho" } })).datos.id;

    assert.equal((await llamar("/clientes", { metodo: "POST", cuerpo: { nombre: "" } })).status, 400);
    assert.equal((await llamar("/clientes", { metodo: "POST", cuerpo: { nombre: "X", celular: "123" } })).status, 400);

    const lista = (await llamar("/clientes")).datos;
    assert.equal(lista.length, 2);
});

test("HU37: vender con cliente en cualquier medio guarda la compra en su historial", async () => {
    leche = (await llamar("/productos", {
        metodo: "POST",
        cuerpo: { codigo: "L-400", nombre: "Leche 400 g", stock: 30, stock_minimo: 5, precio_venta: 4.5, costo: 3.6 }
    })).datos.id;
    pan = (await llamar("/productos", {
        metodo: "POST",
        cuerpo: { codigo: "PAN", nombre: "Pan", stock: 100, stock_minimo: 10, precio_venta: 0.5, costo: 0.3 }
    })).datos.id;

    const v = await llamar("/ventas", {
        metodo: "POST",
        cuerpo: { items: [{ producto_id: pan, cantidad: 4 }], medio_pago: "YAPE", cliente_id: lucho }
    });
    assert.equal(v.status, 201);
    assert.equal(v.datos.cliente.saldo, 0, "pagado al momento: no suma deuda");

    const d = (await llamar(`/clientes/detalle?id=${lucho}`)).datos;
    assert.equal(d.compras.length, 1);
    assert.equal(d.compras[0].productos, "Pan ×4");
    assert.equal(d.movimientos.length, 0);

    assert.equal((await llamar("/ventas", {
        metodo: "POST",
        cuerpo: { items: [{ producto_id: pan, cantidad: 1 }], cliente_id: 999 }
    })).status, 404);
});

test("HU38: el fiado exige cliente, suma al saldo y descuenta stock", async () => {
    const sin = await llamar("/ventas", {
        metodo: "POST",
        cuerpo: { items: [{ producto_id: leche, cantidad: 1 }], medio_pago: "FIADO" }
    });
    assert.equal(sin.status, 400);

    const v = await llamar("/ventas", {
        metodo: "POST",
        cuerpo: { items: [{ producto_id: leche, cantidad: 2 }, { producto_id: pan, cantidad: 5 }], medio_pago: "FIADO", cliente_id: carmen, recibido: 50 }
    });
    assert.equal(v.status, 201);
    assert.equal(v.datos.total, 11.5);
    assert.equal(v.datos.recibido, null, "en fiado no hay vuelto");
    assert.equal(v.datos.cliente.saldo, 11.5);
    assert.equal(v.datos.cliente.dias_deuda, 0);

    const stock = (await db.execute({ sql: "SELECT stock FROM productos WHERE id = ?", args: [leche] })).rows[0];
    assert.equal(Number(stock.stock), 28);

    const d = (await llamar(`/clientes/detalle?id=${carmen}`)).datos;
    assert.equal(d.movimientos.length, 1);
    assert.equal(d.movimientos[0].tipo, "CARGO");
    assert.equal(d.movimientos[0].productos, "Leche 400 g ×2, Pan ×5");
});

test("HU38: el tope avisa antes de fiar y se puede pasar a propósito", async () => {
    // Debe 11.50, tope 50: 9 leches (40.50) la llevarían a 52.00
    const cuerpo = { items: [{ producto_id: leche, cantidad: 9 }], medio_pago: "FIADO", cliente_id: carmen };
    const tope = await llamar("/ventas", { metodo: "POST", cuerpo });
    assert.equal(tope.status, 409);
    assert.equal(tope.datos.pasa_tope, true);
    assert.match(tope.datos.error, /52\.00/);

    const stock = (await db.execute({ sql: "SELECT stock FROM productos WHERE id = ?", args: [leche] })).rows[0];
    assert.equal(Number(stock.stock), 28, "el aviso no vende nada");

    const igual = await llamar("/ventas", { metodo: "POST", cuerpo: { ...cuerpo, pasar_tope: true } });
    assert.equal(igual.status, 201);
    assert.equal(igual.datos.cliente.saldo, 52);

    // Sin tope no hay aviso
    await llamar("/clientes/actualizar", { metodo: "POST", cuerpo: { id: carmen, tope: null } });
    const libre = await llamar("/ventas", {
        metodo: "POST",
        cuerpo: { items: [{ producto_id: pan, cantidad: 2 }], medio_pago: "FIADO", cliente_id: carmen }
    });
    assert.equal(libre.status, 201);
    assert.equal(libre.datos.cliente.saldo, 53);
    assert.equal(libre.datos.cliente.tope, null);
});

test("HU38: los pagos a cuenta bajan el saldo y no pueden pasar de la deuda", async () => {
    const mucho = await llamar("/clientes/abono", { metodo: "POST", cuerpo: { cliente_id: carmen, monto: 60 } });
    assert.equal(mucho.status, 400);

    const r = await llamar("/clientes/abono", { metodo: "POST", cuerpo: { cliente_id: carmen, monto: 20, medio_pago: "yape" } });
    assert.equal(r.status, 201);
    assert.equal(r.datos.saldo, 33);

    assert.equal((await llamar("/clientes/abono", { metodo: "POST", cuerpo: { cliente_id: carmen, monto: 0 } })).status, 400);
    assert.equal((await llamar("/clientes/abono", { metodo: "POST", cuerpo: { cliente_id: carmen, monto: 5, medio_pago: "FIADO" } })).status, 400);

    const d = (await llamar(`/clientes/detalle?id=${carmen}`)).datos;
    assert.equal(d.movimientos[0].tipo, "ABONO");
    assert.equal(d.movimientos[0].medio_pago, "YAPE");
});

test("HU39: la lista pone primero la deuda más antigua y anota el recordatorio", async () => {
    // Un cargo de hace 20 días para Don Lucho
    await db.execute({
        sql: "INSERT INTO fiado (cliente_id, tipo, monto, created_at) VALUES (?, 'CARGO', 15, datetime('now', '-20 days'))",
        args: [lucho]
    });

    const lista = (await llamar("/clientes")).datos;
    assert.equal(lista[0].id, lucho);
    assert.ok(lista[0].dias_deuda >= 19 && lista[0].dias_deuda <= 21);
    assert.equal(lista[0].dias_recordatorio, null);

    const r = await llamar("/clientes/recordatorio", { metodo: "POST", cuerpo: { cliente_id: lucho } });
    assert.equal(r.status, 200);
    assert.equal(r.datos.dias_recordatorio, 0);
    assert.ok(r.datos.ultimo_recordatorio.endsWith("Z"));

    assert.equal((await llamar("/clientes/recordatorio", { metodo: "POST", cuerpo: { cliente_id: 999 } })).status, 404);
});

test("la migración 007 se puede revertir y volver a aplicar", async () => {
    servidor.kill();
    db.close();
    db = null;
    await new Promise(r => setTimeout(r, 200));
    // 008 (código de barras) va después: se revierte primero para llegar a la 007
    assert.match(node("migrate.js", "down").toString(), /009_bodegas/);
    assert.match(node("migrate.js", "down").toString(), /008_codigo_barras/);
    const baja = node("migrate.js", "down").toString();
    assert.match(baja, /007_clientes/);
    const sube = node("migrate.js", "up").toString();
    assert.match(sube, /007_clientes/);
});
