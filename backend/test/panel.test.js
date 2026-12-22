// Fase 4 (Entender): panel del negocio, contra una base SQLite temporal (no toca Turso).
// Ejecutar desde la carpeta backend:  npm test
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createClient } = require("@libsql/client");
const { diasDeCobertura, comparar, fechaLima } = require("../panel");

const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), "inventario-panel-"));
const archivo = path.join(carpeta, "prueba.db");
const PORT = 4100 + Math.floor(Math.random() * 90);
const API = `http://127.0.0.1:${PORT}/api`;
const DIA = 24 * 60 * 60 * 1000;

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

// Fecha UTC como la guarda SQLite ("AAAA-MM-DD HH:MM:SS")
const utc = ms => new Date(ms).toISOString().replace("T", " ").slice(0, 19);

// Venta antigua escrita directo en la base, para simular días pasados
async function ventaAntigua(ms, lineas, medio = "EFECTIVO") {
    const total = lineas.reduce((s, l) => s + l.cantidad * l.precio, 0);
    const v = await db.execute({
        sql: "INSERT INTO ventas (total, medio_pago, created_at) VALUES (?, ?, ?)",
        args: [total, medio, utc(ms)]
    });
    for (const l of lineas) {
        await db.execute({
            sql: `INSERT INTO venta_detalle (venta_id, producto_id, cantidad, precio_unitario, subtotal, costo_unitario)
                  VALUES (?, ?, ?, ?, ?, ?)`,
            args: [Number(v.lastInsertRowid), l.producto, l.cantidad, l.precio, l.cantidad * l.precio, l.costo ?? null]
        });
    }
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

test("lógica: días de cobertura y comparación", () => {
    assert.equal(diasDeCobertura(16, 2), 8);
    assert.equal(diasDeCobertura(3, 2), 1);
    assert.equal(diasDeCobertura(10, 0), null, "sin ventas no hay ritmo");
    assert.equal(comparar(10, 8), 25);
    assert.equal(comparar(6, 8), -25);
    assert.equal(comparar(10, 0), null, "sin nada antes no se compara");
    // Lima es UTC-5: las 03:00 UTC del 23 son las 22:00 del 22
    assert.equal(fechaLima(Date.parse("2026-12-23T03:00:00Z")), "2026-12-22 22:00:00");
});

test("el panel vacío responde en ceros y valida el período", async () => {
    const r = await llamar("/panel?dias=1");
    assert.equal(r.status, 200);
    assert.equal(r.datos.venta, 0);
    assert.equal(r.datos.tickets, 0);
    assert.equal(r.datos.comparacion.porcentaje, null);
    assert.equal(r.datos.dormidos.listo, false);
    assert.ok(r.datos.barras.length >= 17, "horas de 6 a. m. a 10 p. m.");

    const malo = await llamar("/panel?dias=5");
    assert.equal(malo.status, 400);
});

let gaseosa, cafe;

test("HU32 y HU35: ventas, ganancia con el costo del momento, pagos y tarjetas", async () => {
    gaseosa = (await llamar("/productos", {
        metodo: "POST",
        cuerpo: { codigo: "G-500", nombre: "Gaseosa 500 ml", stock: 20, stock_minimo: 5, precio_venta: 2.5, costo: 1.7 }
    })).datos.id;
    cafe = (await llamar("/productos", {
        metodo: "POST",
        cuerpo: { codigo: "C-50", nombre: "Café 50 g", stock: 5, stock_minimo: 6, precio_venta: 8.9, costo: 3 }
    })).datos.id;

    const v = await llamar("/ventas", {
        metodo: "POST",
        cuerpo: { items: [{ producto_id: gaseosa, cantidad: 4 }], medio_pago: "YAPE" }
    });
    assert.equal(v.status, 201);

    const linea = (await db.execute("SELECT costo_unitario FROM venta_detalle")).rows[0];
    assert.equal(Number(linea.costo_unitario), 1.7, "la venta guarda el costo de ese momento");

    // Cambiar el costo después no cambia la ganancia de lo ya vendido
    await llamar("/productos/actualizar", {
        metodo: "POST",
        cuerpo: { id: gaseosa, codigo: "G-500", nombre: "Gaseosa 500 ml", stock_minimo: 5, costo: 2 }
    });

    const r = (await llamar("/panel?dias=1")).datos;
    assert.equal(r.venta, 10);
    assert.equal(r.ganancia, 3.2);
    assert.equal(r.tickets, 1);
    assert.equal(r.ticket_promedio, 10);
    assert.deepEqual(r.pagos, [{ medio: "YAPE", ventas: 1, monto: 10 }]);
    assert.equal(r.productos[0].nombre, "Gaseosa 500 ml");
    assert.equal(r.productos[0].unidades, 4);
    assert.equal(r.tarjetas.bajo_minimo, 1, "el café está bajo el mínimo");
    assert.equal(r.tarjetas.inventario_costo, 16 * 2 + 5 * 3);
    assert.equal(r.tarjetas.pedidos_en_camino, 0);
    assert.equal(r.barras.reduce((s, b) => s + b.venta, 0), 10, "la venta cae en una hora del gráfico");
});

test("HU32: hoy se compara con el mismo día de la semana pasada hasta la misma hora", async () => {
    const ahora = Date.now();
    await ventaAntigua(ahora - 7 * DIA - 1000, [{ producto: gaseosa, cantidad: 4, precio: 2 }]);
    // Esta es posterior a la hora actual de hace una semana: no entra en la comparación
    await ventaAntigua(ahora - 7 * DIA + 60 * 1000, [{ producto: gaseosa, cantidad: 1, precio: 50 }]);

    const r = (await llamar("/panel?dias=1")).datos;
    assert.equal(r.comparacion.antes, 8);
    assert.equal(r.comparacion.porcentaje, 25);
});

test("HU33 y HU34: 7 y 30 días, ritmo de venta y días que dura", async () => {
    const siete = (await llamar("/panel?dias=7")).datos;
    assert.equal(siete.venta, 10, "hace 7 días ya no entra en los últimos 7");
    assert.equal(siete.barras.length, 7);
    assert.equal(siete.comparacion.antes, 58);

    const treinta = (await llamar("/panel?dias=30")).datos;
    assert.equal(treinta.venta, 68);
    assert.equal(treinta.barras.length, 30);
    assert.equal(treinta.barras.at(-1).clave, treinta.hoy);

    // 9 gaseosas en 8 días de historia: ~1.1 al día, quedan 16 -> 14 días
    const g = treinta.cobertura.find(c => c.id === gaseosa);
    assert.equal(g.ritmo, 1.1);
    assert.equal(g.dias, 14);
    assert.equal(treinta.cobertura.some(c => c.id === cafe), false, "sin ventas no se calcula");

    const celdas = treinta.calor.matriz.flat().reduce((s, x) => s + x, 0);
    assert.equal(celdas, 68, "el mapa de calor suma las ventas de 30 días");
    assert.ok(treinta.calor.pico);
});

test("dormidos: solo con 2 semanas de historia y productos sin ventas en 2 semanas", async () => {
    const ahora = Date.now();
    await ventaAntigua(ahora - 20 * DIA, [{ producto: gaseosa, cantidad: 1, precio: 2.5 }], "PLIN");
    await db.execute({ sql: "UPDATE productos SET created_at = ? WHERE id IN (?, ?)", args: [utc(ahora - 25 * DIA), cafe, gaseosa] });

    const r = (await llamar("/panel?dias=30")).datos;
    assert.equal(r.dormidos.listo, true);
    assert.deepEqual(r.dormidos.productos.map(p => p.nombre), ["Café 50 g"]);
    assert.equal(r.dormidos.parado, 15);
    assert.equal(r.dormidos.productos[0].dias_sin_venta, null);
});

test("la migración 006 se puede revertir y volver a aplicar", async () => {
    servidor.kill();
    db.close();
    db = null;
    await new Promise(r => setTimeout(r, 200));
    // 007 (clientes y fiado) y 008 (código de barras) van después: se revierten primero
    assert.match(node("migrate.js", "down").toString(), /009_bodegas/);
    assert.match(node("migrate.js", "down").toString(), /008_codigo_barras/);
    assert.match(node("migrate.js", "down").toString(), /007_clientes/);
    const baja = node("migrate.js", "down").toString();
    assert.match(baja, /006_panel/);
    const sube = node("migrate.js", "up").toString();
    assert.match(sube, /006_panel/);
});
