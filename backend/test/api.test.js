// Pruebas de la API contra una base SQLite local temporal (no toca Turso).
// Ejecutar desde la carpeta backend:  npm test
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), "inventario-test-"));
const archivo = path.join(carpeta, "prueba.db");
const PORT = 3900 + Math.floor(Math.random() * 90);
const API = `http://127.0.0.1:${PORT}/api`;

const env = {
    ...process.env,
    TURSO_DATABASE_URL: `file:${archivo}`,
    TURSO_AUTH_TOKEN: "",
    AUTH_SECRET: "clave-de-prueba-de-al-menos-32-caracteres!!",
    PORT: String(PORT)
};

const backend = path.join(__dirname, "..");
const node = (...args) =>
    execFileSync(process.execPath, args, { cwd: backend, env, stdio: "pipe" });

let servidor;
let tokenAdmin;
let tokenCajero;

async function llamar(ruta, { metodo = "GET", token, cuerpo, crudo } = {}) {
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
    node("crear-usuario.js", "admin", "admin12345", "admin", "Dueño");
    node("crear-usuario.js", "caja1", "caja12345", "cajero", "Cajera");

    servidor = spawn(process.execPath, ["server.js"], { cwd: backend, env });

    for (let i = 0; i < 50; i++) {
        try {
            await fetch(API);
            break;
        } catch {
            await new Promise(r => setTimeout(r, 100));
        }
    }

    tokenAdmin = (await llamar("/auth/login", {
        metodo: "POST",
        cuerpo: { usuario: "admin", password: "admin12345" }
    })).datos.token;

    tokenCajero = (await llamar("/auth/login", {
        metodo: "POST",
        cuerpo: { usuario: "caja1", password: "caja12345" }
    })).datos.token;
});

after(() => {
    servidor?.kill();
    fs.rmSync(carpeta, { recursive: true, force: true });
});

test("sin sesión la API responde 401", async () => {
    assert.equal((await llamar("/productos")).status, 401);
    assert.equal((await llamar("/productos", { token: "falso.token" })).status, 401);
});

test("contraseña incorrecta responde 401", async () => {
    const r = await llamar("/auth/login", {
        metodo: "POST",
        cuerpo: { usuario: "admin", password: "otra-clave" }
    });

    assert.equal(r.status, 401);
});

test("D5: JSON malformado responde 400", async () => {
    const r = await llamar("/productos", {
        metodo: "POST",
        token: tokenAdmin,
        crudo: "{codigo:"
    });

    assert.equal(r.status, 400);
    assert.equal(r.datos.error, "JSON inválido");
});

test("HU18 y D1/D2: precio, costo y código único sin importar mayúsculas", async () => {
    const creado = await llamar("/productos", {
        metodo: "POST",
        token: tokenAdmin,
        cuerpo: {
            codigo: "arroz-1",
            nombre: "Arroz 1 kg",
            categoria: "Abarrotes",
            stock: 10,
            stock_minimo: 2,
            precio_venta: 4.5,
            costo: 3.2
        }
    });

    assert.equal(creado.status, 201);

    const repetido = await llamar("/productos", {
        metodo: "POST",
        token: tokenAdmin,
        cuerpo: { codigo: "ARROZ-1", nombre: "Otro" }
    });

    assert.equal(repetido.status, 409);

    const lista = await llamar("/productos", { token: tokenAdmin });
    const arroz = lista.datos.find(p => p.codigo === "ARROZ-1");

    assert.equal(arroz.precio_venta, 4.5);
    assert.equal(arroz.costo, 3.2);

    const negativo = await llamar("/productos", {
        metodo: "POST",
        token: tokenAdmin,
        cuerpo: { codigo: "X1", nombre: "X", precio_venta: -1 }
    });

    assert.equal(negativo.status, 400);
});

test("el cajero no ve el costo ni puede crear productos", async () => {
    const lista = await llamar("/productos", { token: tokenCajero });

    assert.equal(lista.status, 200);
    assert.ok(!("costo" in lista.datos[0]));
    assert.ok("precio_venta" in lista.datos[0]);

    const crear = await llamar("/productos", {
        metodo: "POST",
        token: tokenCajero,
        cuerpo: { codigo: "Z9", nombre: "Z" }
    });

    assert.equal(crear.status, 403);
});

test("D4: actualizar un ID inexistente responde 404", async () => {
    const r = await llamar("/productos/actualizar", {
        metodo: "POST",
        token: tokenAdmin,
        cuerpo: { id: 9999, codigo: "NO", nombre: "No existe" }
    });

    assert.equal(r.status, 404);
});

test("movimientos: el cajero registra salidas pero no ajustes", async () => {
    const lista = await llamar("/productos", { token: tokenAdmin });
    const id = lista.datos[0].id;

    const salida = await llamar("/movimientos", {
        metodo: "POST",
        token: tokenCajero,
        cuerpo: { producto_id: id, tipo: "SALIDA", cantidad: 1 }
    });

    assert.equal(salida.status, 201);

    const ajuste = await llamar("/movimientos", {
        metodo: "POST",
        token: tokenCajero,
        cuerpo: { producto_id: id, tipo: "AJUSTE", cantidad: 50 }
    });

    assert.equal(ajuste.status, 403);
});

test("D6: las fechas salen en ISO 8601 con zona UTC", async () => {
    const r = await llamar("/movimientos", { token: tokenAdmin });

    assert.match(r.datos[0].created_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    assert.equal(r.datos[0].usuario, "Cajera");
});

test("HU19: una venta guarda detalle, baja el stock y usa el precio de la base", async () => {
    const lista = await llamar("/productos", { token: tokenAdmin });
    const arroz = lista.datos.find(p => p.codigo === "ARROZ-1");

    const venta = await llamar("/ventas", {
        metodo: "POST",
        token: tokenCajero,
        cuerpo: { items: [{ producto_id: arroz.id, cantidad: 2, precio: 0.01 }] }
    });

    assert.equal(venta.status, 201);
    assert.equal(venta.datos.total, 9);

    const despues = await llamar("/productos", { token: tokenAdmin });
    assert.equal(
        despues.datos.find(p => p.id === arroz.id).stock,
        arroz.stock - 2
    );

    const ventas = await llamar("/ventas", { token: tokenCajero });
    assert.equal(ventas.datos[0].detalle.length, 1);
    assert.equal(ventas.datos[0].detalle[0].precio_unitario, 4.5);

    const demasiado = await llamar("/ventas", {
        metodo: "POST",
        token: tokenCajero,
        cuerpo: { items: [{ producto_id: arroz.id, cantidad: 999 }] }
    });

    assert.equal(demasiado.status, 400);
});

test("D3: no se aceptan movimientos ni ventas de productos desactivados", async () => {
    const lista = await llamar("/productos", { token: tokenAdmin });
    const id = lista.datos[0].id;

    assert.equal((await llamar("/productos/desactivar", {
        metodo: "POST",
        token: tokenAdmin,
        cuerpo: { id }
    })).status, 200);

    const movimiento = await llamar("/movimientos", {
        metodo: "POST",
        token: tokenAdmin,
        cuerpo: { producto_id: id, tipo: "ENTRADA", cantidad: 5 }
    });

    assert.equal(movimiento.status, 409);

    const venta = await llamar("/ventas", {
        metodo: "POST",
        token: tokenAdmin,
        cuerpo: { items: [{ producto_id: id, cantidad: 1 }] }
    });

    assert.equal(venta.status, 409);
});

test("usuarios: solo el admin los administra y no puede quitarse su rol", async () => {
    assert.equal((await llamar("/usuarios", { token: tokenCajero })).status, 403);

    const lista = await llamar("/usuarios", { token: tokenAdmin });
    assert.equal(lista.status, 200);
    assert.ok(lista.datos.every(u => !("password_hash" in u)));

    const yo = lista.datos.find(u => u.usuario === "admin");

    const quitarme = await llamar("/usuarios/actualizar", {
        metodo: "POST",
        token: tokenAdmin,
        cuerpo: { id: yo.id, nombre: yo.nombre, rol: "cajero", activo: true }
    });

    assert.equal(quitarme.status, 400);

    const cajera = lista.datos.find(u => u.usuario === "caja1");

    await llamar("/usuarios/actualizar", {
        metodo: "POST",
        token: tokenAdmin,
        cuerpo: { id: cajera.id, nombre: cajera.nombre, rol: "cajero", activo: false }
    });

    // Un usuario desactivado pierde el acceso aunque tenga token
    assert.equal((await llamar("/productos", { token: tokenCajero })).status, 401);
});

test("migraciones reversibles: down y up dejan la base igual", () => {
    node("migrate.js", "down");
    node("migrate.js", "down");
    node("migrate.js", "down");

    const estado = node("migrate.js", "estado").toString();
    assert.ok(!estado.includes("[x]"));

    node("migrate.js", "up");
    assert.ok(!node("migrate.js", "estado").toString().includes("[ ]"));
});
