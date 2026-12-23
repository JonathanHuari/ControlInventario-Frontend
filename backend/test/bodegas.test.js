// Cuentas por bodega: cada bodega ve y toca solo lo suyo, y el cajero no ve costos
// ni hace lo que es del dueño. Base SQLite temporal (no toca Turso).
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createClient } = require("@libsql/client");

const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), "inventario-bodegas-"));
const archivo = path.join(carpeta, "prueba.db");
const PORT = 3990 + Math.floor(Math.random() * 9);
const API = `http://127.0.0.1:${PORT}/api`;
const SECRETO = "clave-de-prueba-de-al-menos-32-caracteres!!";

const env = {
    ...process.env,
    TURSO_DATABASE_URL: `file:${archivo}`,
    TURSO_AUTH_TOKEN: "",
    AUTH_SECRET: SECRETO,
    CELULAR_DUENO_BODEGA_1: "999000111",
    PORT: String(PORT)
};

process.env.AUTH_SECRET = SECRETO;
const { crearToken, crearHash } = require("../auth");

const backend = path.join(__dirname, "..");
const node = (...args) =>
    execFileSync(process.execPath, args, { cwd: backend, env, stdio: "pipe" });

let servidor;
let db;

async function llamar(ruta, { metodo = "GET", cuerpo, token, ip } = {}) {
    const respuesta = await fetch(API + ruta, {
        method: metodo,
        headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            // Cada prueba de entrada usa su propia "IP" para que el límite no se cruce
            "X-Forwarded-For": ip || "10.0.0.1"
        },
        body: cuerpo ? JSON.stringify(cuerpo) : undefined
    });

    return { status: respuesta.status, datos: await respuesta.json() };
}

const alta = (bodega, celular, extra = {}) => llamar("/auth/registro", {
    metodo: "POST",
    ip: extra.ip || `10.1.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
    cuerpo: { bodega, nombre: "Dueño " + bodega, celular, password: "clave-segura-1", ...extra }
});

// Datos de las dos bodegas
const A = {};
const B = {};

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
});

after(() => {
    servidor?.kill();
    db?.close();
    fs.rmSync(carpeta, { recursive: true, force: true });
});

test("sin sesión no se ve nada, y una sesión alterada no sirve", async () => {
    for (const ruta of ["/productos", "/ventas", "/clientes", "/proveedores", "/pedidos", "/panel", "/movimientos", "/usuarios", "/auth/yo"]) {
        assert.equal((await llamar(ruta)).status, 401, ruta);
    }

    assert.equal((await llamar("/productos", { token: "abc.def" })).status, 401);
    assert.equal((await llamar("")).status, 200);
});

test("crear bodega: valida datos y un celular tiene una sola cuenta", async () => {
    assert.equal((await alta("X", "999111222")).status, 400);
    assert.equal((await alta("Bodega Rosa", "12")).status, 400);
    assert.equal((await alta("Bodega Rosa", "999111222", { password: "corta" })).status, 400);

    const r = await alta("Bodega Rosa", "999 111 222");
    assert.equal(r.status, 201);
    assert.ok(r.datos.token);
    assert.equal(r.datos.usuario.rol, "dueno");
    assert.equal(r.datos.usuario.bodega, "Bodega Rosa");
    assert.equal(r.datos.usuario.celular, "51999111222");
    assert.equal(r.datos.datos_previos, false);
    assert.notEqual(r.datos.usuario.bodega_id, 1);
    B.token = r.datos.token;
    B.bodega = r.datos.usuario.bodega_id;

    assert.equal((await alta("Otra", "+51 999111222")).status, 409);
});

test("los datos que ya existían quedan para el celular de CELULAR_DUENO_BODEGA_1, una sola vez", async () => {
    // Un producto de antes de las cuentas (bodega 1 por defecto)
    await db.execute("INSERT INTO productos (codigo, nombre, stock, precio_venta, costo) VALUES ('PROD001', 'Inca Kola 500 ml', 10, 3, 2)");

    const r = await alta("Bodega Jonathan", "999000111");
    assert.equal(r.status, 201);
    assert.equal(r.datos.usuario.bodega_id, 1);
    assert.equal(r.datos.datos_previos, true);
    A.token = r.datos.token;

    const yo = await llamar("/auth/yo", { token: A.token });
    assert.equal(yo.datos.bodega, "Bodega Jonathan");

    const lista = (await llamar("/productos", { token: A.token })).datos;
    assert.deepEqual(lista.map(p => p.codigo), ["PROD001"]);
    A.producto = lista[0].id;

    // La bodega 1 ya tiene dueño: otro registro con otro celular crea bodega nueva
    const otro = await alta("Intrusa", "988777666");
    assert.notEqual(otro.datos.usuario.bodega_id, 1);
    assert.deepEqual((await llamar("/productos", { token: otro.datos.token })).datos, []);
});

test("entrar: contraseña equivocada, bloqueo tras 5 fallos y entrada correcta", async () => {
    const entrar = (password, ip = "10.9.9.9") => llamar("/auth/entrar", {
        metodo: "POST", ip, cuerpo: { celular: "999111222", password }
    });

    const ok = await entrar("clave-segura-1", "10.9.9.1");
    assert.equal(ok.status, 200);
    assert.equal(ok.datos.usuario.bodega, "Bodega Rosa");

    for (let i = 0; i < 5; i++) {
        assert.equal((await entrar("mala-clave-123")).status, 401);
    }

    // Bloqueado aunque ahora la clave sea la buena, y también desde otra IP (por celular)
    assert.equal((await entrar("clave-segura-1")).status, 429);
    assert.equal((await entrar("clave-segura-1", "10.9.9.2")).status, 429);
});

test("dos bodegas pueden tener el mismo código de barras y el mismo correlativo", async () => {
    const pa = await llamar("/productos", {
        metodo: "POST", token: A.token,
        cuerpo: { nombre: "Coca Cola 1 L", codigo_barras: "7751271001", stock: 20, stock_minimo: 30, precio_venta: 5, costo: 3.5 }
    });
    assert.equal(pa.status, 201);
    assert.equal(pa.datos.codigo, "PROD002");
    A.coca = pa.datos.id;

    const pb = await llamar("/productos", {
        metodo: "POST", token: B.token,
        cuerpo: { nombre: "Coca Cola 1 L", codigo_barras: "7751271001", stock: 5, precio_venta: 5.5, costo: 3.6 }
    });
    assert.equal(pb.status, 201);
    assert.equal(pb.datos.codigo, "PROD001");
    B.coca = pb.datos.id;

    // Dentro de la misma bodega sigue sin poder repetirse
    const repetido = await llamar("/productos", {
        metodo: "POST", token: B.token, cuerpo: { nombre: "Otra", codigo_barras: "7751271001" }
    });
    assert.equal(repetido.status, 409);

    assert.equal((await llamar("/productos/siguiente-codigo", { token: B.token })).datos.codigo, "PROD002");
});

test("la bodega A arma su día: proveedor, caja, cliente, venta, fiado y pedido", async () => {
    const t = A.token;
    A.proveedor = (await llamar("/proveedores", { metodo: "POST", token: t, cuerpo: { nombre: "Backus", whatsapp: "999888777" } })).datos.id;
    assert.equal((await llamar("/productos/reposicion", { metodo: "POST", token: t, cuerpo: { producto_id: A.coca, proveedor_id: A.proveedor } })).status, 200);
    assert.equal((await llamar("/empaques", { metodo: "POST", token: t, cuerpo: { producto_id: A.coca, codigo: "CAJA-COCA", unidades: 6 } })).status, 201);
    A.cliente = (await llamar("/clientes", { metodo: "POST", token: t, cuerpo: { nombre: "Doña Carmen" } })).datos.id;

    const venta = await llamar("/ventas", {
        metodo: "POST", token: t,
        cuerpo: { items: [{ producto_id: A.coca, cantidad: 2 }], medio_pago: "FIADO", cliente_id: A.cliente }
    });
    assert.equal(venta.status, 201);
    A.venta = venta.datos.id;

    assert.equal((await llamar("/clientes/abono", { metodo: "POST", token: t, cuerpo: { cliente_id: A.cliente, monto: 4 } })).status, 201);

    const pedido = await llamar("/pedidos/agregar", { metodo: "POST", token: t, cuerpo: { producto_id: A.coca, cantidad: 12 } });
    assert.equal(pedido.status, 201);
    A.pedido = pedido.datos.pedido_id;

    // Lo que hizo queda a nombre de quien lo hizo
    const ventas = (await llamar("/ventas", { token: t })).datos;
    assert.equal(ventas[0].usuario, "Dueño Bodega Jonathan");
});

test("la bodega B no ve nada de la bodega A", async () => {
    const t = B.token;
    const nombresA = ["Inca Kola 500 ml", "Backus", "Doña Carmen", "CAJA-COCA"];
    const texto = async ruta => JSON.stringify((await llamar(ruta, { token: t })).datos);

    for (const ruta of ["/productos", "/movimientos", "/ventas", "/alertas/stock", "/empaques", "/proveedores", "/pedidos", "/clientes", "/panel?dias=30", "/reporte?periodo=mes", "/usuarios"]) {
        const cuerpo = await texto(ruta);
        for (const nombre of nombresA) {
            assert.ok(!cuerpo.includes(nombre), `${ruta} muestra ${nombre} de la otra bodega`);
        }
    }

    assert.deepEqual((await llamar("/ventas", { token: t })).datos, []);
    assert.equal((await llamar("/panel?dias=30", { token: t })).datos.venta, 0);
    assert.equal((await llamar("/reporte?periodo=mes", { token: t })).datos.venta, 0);
    // Mientras que A sí ve su venta
    assert.equal((await llamar("/panel?dias=30", { token: A.token })).datos.venta, 10);
    assert.equal((await llamar("/reporte?periodo=mes", { token: A.token })).datos.venta, 10);
    assert.equal((await llamar(`/clientes/detalle?id=${A.cliente}`, { token: t })).status, 404);
});

test("la bodega B no puede tocar nada de la bodega A con sus ids", async () => {
    const t = B.token;
    const post = (ruta, cuerpo) => llamar(ruta, { metodo: "POST", token: t, cuerpo });
    const intentos = [
        ["/productos/actualizar", { id: A.coca, nombre: "Hackeado", stock_minimo: 0 }],
        ["/productos/desactivar", { id: A.coca }],
        ["/productos/reposicion", { producto_id: A.coca, proveedor_id: null }],
        ["/movimientos", { producto_id: A.coca, tipo: "SALIDA", cantidad: 1 }],
        ["/ventas", { items: [{ producto_id: A.coca, cantidad: 1 }] }],
        ["/recepciones", { items: [{ producto_id: A.coca, cantidad: 1 }] }],
        ["/empaques", { producto_id: A.coca, codigo: "CAJA-X", unidades: 6 }],
        ["/proveedores/actualizar", { id: A.proveedor, nombre: "Hackeado", whatsapp: "999888777" }],
        ["/proveedores/desactivar", { id: A.proveedor }],
        ["/pedidos/agregar", { producto_id: A.coca, cantidad: 1 }],
        ["/pedidos/cantidad", { pedido_id: A.pedido, producto_id: A.coca, cantidad: 0 }],
        ["/pedidos/enviar", { pedido_id: A.pedido }],
        ["/pedidos/cancelar", { pedido_id: A.pedido }],
        ["/pedidos/recibir", { pedido_id: A.pedido, items: [] }],
        ["/clientes/actualizar", { id: A.cliente, nombre: "Hackeado" }],
        ["/clientes/abono", { cliente_id: A.cliente, monto: 1 }],
        ["/clientes/recordatorio", { cliente_id: A.cliente }]
    ];

    for (const [ruta, cuerpo] of intentos) {
        assert.equal((await post(ruta, cuerpo)).status, 404, ruta);
    }

    // Venta propia fiada a un cliente ajeno, y producto propio con proveedor ajeno
    assert.equal((await post("/ventas", { items: [{ producto_id: B.coca, cantidad: 1 }], medio_pago: "FIADO", cliente_id: A.cliente })).status, 404);
    assert.equal((await post("/productos/reposicion", { producto_id: B.coca, proveedor_id: A.proveedor })).status, 404);

    // Nada de A cambió
    const coca = (await llamar("/productos", { token: A.token })).datos.find(p => p.id === A.coca);
    assert.equal(coca.nombre, "Coca Cola 1 L");
    assert.equal(coca.activo, 1);
    assert.equal(coca.stock, 18);
    const pedidos = (await llamar("/pedidos", { token: A.token })).datos;
    assert.equal(pedidos[0].estado, "BORRADOR");
    assert.equal(pedidos[0].items[0].cantidad, 12);
    const carmen = (await llamar(`/clientes/detalle?id=${A.cliente}`, { token: A.token })).datos;
    assert.equal(carmen.nombre, "Doña Carmen");
    assert.equal(carmen.saldo, 6);
});

test("cajero: vende, fía, cobra y recibe, sin ver costos ni hacer lo del dueño", async () => {
    const r = await db.execute({
        sql: "INSERT INTO usuarios (bodega_id, nombre, pin_hash, rol) VALUES (1, 'Luchito', ?, 'cajero')",
        args: [crearHash("1234")]
    });
    const cajero = { id: Number(r.lastInsertRowid), bodega_id: 1, rol: "cajero" };
    const t = crearToken(cajero);
    const post = (ruta, cuerpo) => llamar(ruta, { metodo: "POST", token: t, cuerpo });

    const productos = (await llamar("/productos", { token: t })).datos;
    assert.ok(productos.length >= 2);
    assert.ok(productos.every(p => !("costo" in p)));
    assert.ok(productos.every(p => "precio_venta" in p));

    // Lo que sí puede
    assert.equal((await post("/ventas", { items: [{ producto_id: A.coca, cantidad: 1 }] })).status, 201);
    assert.equal((await post("/ventas", { items: [{ producto_id: A.coca, cantidad: 1 }], medio_pago: "FIADO", cliente_id: A.cliente })).status, 201);
    assert.equal((await post("/clientes/abono", { cliente_id: A.cliente, monto: 1 })).status, 201);
    assert.equal((await post("/movimientos", { producto_id: A.coca, tipo: "ENTRADA", cantidad: 6 })).status, 201);
    assert.equal((await post("/recepciones", { items: [{ producto_id: A.coca, cantidad: 6 }] })).status, 201);
    const pepe = await post("/clientes", { nombre: "Don Pepe", tope: 50 });
    assert.equal(pepe.status, 201);
    assert.equal(pepe.datos.tope, 50);
    // Corregir su celular mandando el mismo tope (como lo hace la app) sí puede
    assert.equal((await post("/clientes/actualizar", { id: pepe.datos.id, celular: "987654321", tope: 50 })).status, 200);
    assert.equal((await post("/pedidos/agregar", { producto_id: A.coca, cantidad: 24 })).status, 200);

    const ventas = (await llamar("/ventas", { token: t })).datos;
    assert.equal(ventas[0].usuario, "Luchito");
    assert.ok(ventas.every(v => v.detalle.every(d => !("costo_unitario" in d))));

    // Lo que es del dueño
    const prohibidos = [
        ["/productos", { nombre: "Nuevo" }],
        ["/productos/actualizar", { id: A.coca, nombre: "X", stock_minimo: 0, precio_venta: 1 }],
        ["/productos/desactivar", { id: A.coca }],
        ["/productos/reposicion", { producto_id: A.coca, stock_maximo: 99 }],
        ["/movimientos", { producto_id: A.coca, tipo: "AJUSTE", cantidad: 0 }],
        ["/proveedores", { nombre: "Otro", whatsapp: "999888777" }],
        ["/proveedores/desactivar", { id: A.proveedor }],
        ["/pedidos/enviar", { pedido_id: A.pedido }],
        ["/pedidos/cancelar", { pedido_id: A.pedido }],
        ["/clientes", { nombre: "Con tope", tope: 500 }],
        ["/clientes/actualizar", { id: A.cliente, tope: 1000 }],
        ["/ventas", { items: [{ producto_id: A.coca, cantidad: 1 }], medio_pago: "FIADO", cliente_id: A.cliente, pasar_tope: true }],
        ["/bodega", { nombre: "Otra" }]
    ];

    for (const [ruta, cuerpo] of prohibidos) {
        assert.equal((await post(ruta, cuerpo)).status, 403, ruta);
    }

    for (const ruta of ["/panel?dias=1", "/reporte?periodo=dia", "/usuarios"]) {
        assert.equal((await llamar(ruta, { token: t })).status, 403, ruta);
    }

    // Si el dueño lo desactiva, su sesión deja de servir al instante
    await db.execute({ sql: "UPDATE usuarios SET activo = 0 WHERE id = ?", args: [cajero.id] });
    assert.equal((await llamar("/productos", { token: t })).status, 401);

    // Una sesión que dice ser de otra bodega no sirve
    const falsa = crearToken({ ...cajero, bodega_id: B.bodega });
    await db.execute({ sql: "UPDATE usuarios SET activo = 1 WHERE id = ?", args: [cajero.id] });
    assert.equal((await llamar("/productos", { token: falsa })).status, 401);
});

test("el dueño ve costos y puede renombrar su bodega", async () => {
    const productos = (await llamar("/productos", { token: A.token })).datos;
    assert.ok(productos.every(p => "costo" in p));

    assert.equal((await llamar("/bodega", { metodo: "POST", token: A.token, cuerpo: { nombre: "Bodega Don Jonathan" } })).status, 200);
    assert.equal((await llamar("/auth/yo", { token: A.token })).datos.bodega, "Bodega Don Jonathan");
});

test("PIN en el celular de la bodega: el dueño arma su equipo y cada uno entra con su PIN", async () => {
    // Al entrar con contraseña, el dueño recibe también la sesión del equipo (este celular)
    const dueno = await llamar("/auth/entrar", {
        metodo: "POST", ip: "10.7.7.1", cuerpo: { celular: "999000111", password: "clave-segura-1" }
    });
    assert.equal(dueno.status, 200);
    assert.ok(dueno.datos.equipo);
    assert.equal(dueno.datos.usuario.tiene_pin, false);
    const t = dueno.datos.token;
    const equipo = dueno.datos.equipo;
    const yo = dueno.datos.usuario.id;
    const post = (ruta, cuerpo, token = t) => llamar(ruta, { metodo: "POST", token, cuerpo });

    // PIN del dueño: 4 números y no de los fáciles
    assert.equal((await post("/usuarios/actualizar", { id: yo, pin: "123" })).status, 400);
    assert.equal((await post("/usuarios/actualizar", { id: yo, pin: "1234" })).status, 400);
    assert.equal((await post("/usuarios/actualizar", { id: yo, pin: "2580" })).status, 200);

    // Un cajero con su nombre y su PIN
    assert.equal((await post("/usuarios", { nombre: "Marco", pin: "0000" })).status, 400);
    const marco = await post("/usuarios", { nombre: "Marco", pin: "4826" });
    assert.equal(marco.status, 201);

    const lista = (await llamar("/usuarios", { token: t })).datos;
    assert.ok(lista.find(u => u.nombre === "Marco" && u.rol === "cajero" && u.tiene_pin));
    assert.ok(lista.every(u => !("pin_hash" in u) && !("password_hash" in u)));

    // ¿Quién atiende? Solo con la sesión del equipo
    assert.equal((await llamar("/auth/personas")).status, 401);
    assert.equal((await llamar("/auth/personas", { token: t })).status, 401);
    const personas = (await llamar("/auth/personas", { token: equipo })).datos;
    assert.deepEqual(personas.personas.map(p => p.nombre).sort(), ["Dueño Bodega Jonathan", "Luchito", "Marco"]);
    assert.equal(personas.bodega, "Bodega Don Jonathan");

    const pin = (usuario_id, p, ip = "10.7.7.2") => llamar("/auth/pin", { metodo: "POST", token: equipo, ip, cuerpo: { usuario_id, pin: p } });

    const mal = await pin(marco.datos.id, "1111");
    assert.equal(mal.status, 401);
    assert.equal(mal.datos.pin_incorrecto, true);
    const entra = await pin(marco.datos.id, "4826");
    assert.equal(entra.status, 200);
    assert.equal(entra.datos.usuario.rol, "cajero");
    assert.equal(entra.datos.equipo, undefined);

    // Marco vende sin ver costos y no puede armar el equipo
    const productos = (await llamar("/productos", { token: entra.datos.token })).datos;
    assert.ok(productos.length > 0 && productos.every(p => !("costo" in p)));
    assert.equal((await post("/usuarios", { nombre: "Otro", pin: "4827" }, entra.datos.token)).status, 403);
    assert.equal((await llamar("/auth/personas", { token: entra.datos.token })).status, 401);

    // El dueño vuelve con su PIN y ve todo
    const vuelve = await pin(yo, "2580");
    assert.equal(vuelve.datos.usuario.rol, "dueno");
    assert.equal((await llamar("/panel?dias=1", { token: vuelve.datos.token })).status, 200);

    // Con el equipo de otra bodega no se entra como alguien de esta
    const otra = await llamar("/auth/entrar", { metodo: "POST", ip: "10.7.7.3", cuerpo: { celular: "988777666", password: "clave-segura-1" } });
    const ajeno = await llamar("/auth/pin", { metodo: "POST", token: otra.datos.equipo, ip: "10.7.7.4", cuerpo: { usuario_id: marco.datos.id, pin: "4826" } });
    assert.equal(ajeno.status, 401);
    assert.equal((await post("/usuarios/actualizar", { id: marco.datos.id, nombre: "X" }, otra.datos.token)).status, 404);

    // Cinco PIN equivocados bloquean a esa persona 15 minutos
    for (let i = 0; i < 4; i++) {
        assert.equal((await pin(yo, "9753", `10.7.8.${i}`)).status, 401);
    }
    assert.equal((await pin(yo, "9753", "10.7.8.9")).status, 401);
    assert.equal((await pin(yo, "2580", "10.7.8.10")).status, 429);

    // El dueño no puede desactivarse; si desactiva a Marco, Marco ya no aparece ni entra
    assert.equal((await post("/usuarios/actualizar", { id: yo, activo: false })).status, 400);
    assert.equal((await post("/usuarios/actualizar", { id: marco.datos.id, activo: false })).status, 200);
    assert.ok(!(await llamar("/auth/personas", { token: equipo })).datos.personas.some(p => p.nombre === "Marco"));
    assert.equal((await pin(marco.datos.id, "4826", "10.7.9.1")).status, 401);
    assert.equal((await llamar("/productos", { token: entra.datos.token })).status, 401);
});
