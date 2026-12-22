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

test("D5: JSON malformado responde 400", async () => {
    const r = await llamar("/productos", {
        metodo: "POST",
        crudo: "{codigo:"
    });

    assert.equal(r.status, 400);
    assert.equal(r.datos.error, "JSON inválido");
});

test("HU18 y D1/D2: precio, costo y código único sin importar mayúsculas", async () => {
    const creado = await llamar("/productos", {
        metodo: "POST",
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
        cuerpo: { codigo: "ARROZ-1", nombre: "Otro" }
    });

    assert.equal(repetido.status, 409);

    const lista = await llamar("/productos");
    const arroz = lista.datos.find(p => p.codigo === "ARROZ-1");

    assert.equal(arroz.precio_venta, 4.5);
    assert.equal(arroz.costo, 3.2);

    const negativo = await llamar("/productos", {
        metodo: "POST",
        cuerpo: { codigo: "X1", nombre: "X", precio_venta: -1 }
    });

    assert.equal(negativo.status, 400);
});

test("D4: actualizar un ID inexistente responde 404", async () => {
    const r = await llamar("/productos/actualizar", {
        metodo: "POST",
        cuerpo: { id: 9999, codigo: "NO", nombre: "No existe" }
    });

    assert.equal(r.status, 404);
});

test("movimientos: salida y ajuste actualizan el stock", async () => {
    const lista = await llamar("/productos");
    const id = lista.datos[0].id;

    const salida = await llamar("/movimientos", {
        metodo: "POST",
        cuerpo: { producto_id: id, tipo: "SALIDA", cantidad: 1 }
    });

    assert.equal(salida.status, 201);
    assert.equal(salida.datos.stock_actual, 9);

    const ajuste = await llamar("/movimientos", {
        metodo: "POST",
        cuerpo: { producto_id: id, tipo: "AJUSTE", cantidad: 12 }
    });

    assert.equal(ajuste.status, 201);
    assert.equal(ajuste.datos.stock_actual, 12);
});

test("D6: las fechas salen en ISO 8601 con zona UTC", async () => {
    const r = await llamar("/movimientos");

    assert.match(r.datos[0].created_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
});

test("HU19: una venta guarda detalle, baja el stock y usa el precio de la base", async () => {
    const lista = await llamar("/productos");
    const arroz = lista.datos.find(p => p.codigo === "ARROZ-1");

    const venta = await llamar("/ventas", {
        metodo: "POST",
        cuerpo: { items: [{ producto_id: arroz.id, cantidad: 2, precio: 0.01 }] }
    });

    assert.equal(venta.status, 201);
    assert.equal(venta.datos.total, 9);

    const despues = await llamar("/productos");
    assert.equal(
        despues.datos.find(p => p.id === arroz.id).stock,
        arroz.stock - 2
    );

    const ventas = await llamar("/ventas");
    assert.equal(ventas.datos[0].detalle.length, 1);
    assert.equal(ventas.datos[0].detalle[0].precio_unitario, 4.5);

    const demasiado = await llamar("/ventas", {
        metodo: "POST",
        cuerpo: { items: [{ producto_id: arroz.id, cantidad: 999 }] }
    });

    assert.equal(demasiado.status, 400);
});

test("Fase 2: la venta guarda el medio de pago y el vuelto en efectivo", async () => {
    const creado = await llamar("/productos", {
        metodo: "POST",
        cuerpo: {
            codigo: "7751234000017",
            nombre: "Leche evaporada 400 g",
            categoria: "Abarrotes",
            stock: 4,
            stock_minimo: 10,
            precio_venta: 4.2,
            costo: 3.5
        }
    });

    assert.equal(creado.status, 201);
    const id = creado.datos.id;

    const efectivo = await llamar("/ventas", {
        metodo: "POST",
        cuerpo: {
            items: [{ producto_id: id, cantidad: 2 }],
            medio_pago: "efectivo",
            recibido: 10
        }
    });

    assert.equal(efectivo.status, 201);
    assert.equal(efectivo.datos.total, 8.4);
    assert.equal(efectivo.datos.medio_pago, "EFECTIVO");
    assert.equal(efectivo.datos.vuelto, 1.6);

    const yape = await llamar("/ventas", {
        metodo: "POST",
        cuerpo: {
            items: [{ producto_id: id, cantidad: 1 }],
            medio_pago: "YAPE",
            recibido: 50
        }
    });

    assert.equal(yape.status, 201);
    assert.equal(yape.datos.medio_pago, "YAPE");
    assert.equal(yape.datos.recibido, null);

    const ventas = await llamar("/ventas");
    assert.equal(ventas.datos[0].medio_pago, "YAPE");
    assert.equal(ventas.datos[1].recibido, 10);

    const noAlcanza = await llamar("/ventas", {
        metodo: "POST",
        cuerpo: {
            items: [{ producto_id: id, cantidad: 1 }],
            medio_pago: "EFECTIVO",
            recibido: 1
        }
    });

    assert.equal(noAlcanza.status, 400);

    const medioRaro = await llamar("/ventas", {
        metodo: "POST",
        cuerpo: { items: [{ producto_id: id, cantidad: 1 }], medio_pago: "TRUEQUE" }
    });

    assert.equal(medioRaro.status, 400);

    // Sin medio de pago se mantiene el comportamiento anterior (efectivo)
    const anterior = await llamar("/ventas", {
        metodo: "POST",
        cuerpo: { items: [{ producto_id: id, cantidad: 1 }] }
    });

    assert.equal(anterior.status, 201);
    assert.equal(anterior.datos.medio_pago, "EFECTIVO");
});

test("Fase 2: una caja con código propio y recepción en una sola transacción", async () => {
    const lista = await llamar("/productos");
    const leche = lista.datos.find(p => p.codigo === "7751234000017");

    const caja = await llamar("/empaques", {
        metodo: "POST",
        cuerpo: { producto_id: leche.id, codigo: "17751234000014", unidades: 12 }
    });

    assert.equal(caja.status, 201);

    const empaques = await llamar("/empaques");
    assert.equal(empaques.datos[0].unidades, 12);
    assert.equal(empaques.datos[0].producto, "Leche evaporada 400 g");

    const repetida = await llamar("/empaques", {
        metodo: "POST",
        cuerpo: { producto_id: leche.id, codigo: "17751234000014", unidades: 6 }
    });

    assert.equal(repetida.status, 409);

    const codigoDeProducto = await llamar("/empaques", {
        metodo: "POST",
        cuerpo: { producto_id: leche.id, codigo: "arroz-1", unidades: 6 }
    });

    assert.equal(codigoDeProducto.status, 409);

    const unaUnidad = await llamar("/empaques", {
        metodo: "POST",
        cuerpo: { producto_id: leche.id, codigo: "CAJA-1", unidades: 1 }
    });

    assert.equal(unaUnidad.status, 400);

    const recepcion = await llamar("/recepciones", {
        metodo: "POST",
        cuerpo: {
            items: [
                { producto_id: leche.id, cantidad: 12 },
                { producto_id: leche.id, cantidad: 12 }
            ]
        }
    });

    assert.equal(recepcion.status, 201);
    assert.equal(recepcion.datos.unidades, 24);

    const despues = await llamar("/productos");
    assert.equal(
        despues.datos.find(p => p.id === leche.id).stock,
        leche.stock + 24
    );

    const movimientos = await llamar("/movimientos");
    assert.equal(movimientos.datos[0].tipo, "ENTRADA");
    assert.equal(movimientos.datos[0].cantidad, 24);

    // Si un producto falla, no se suma nada
    const fallida = await llamar("/recepciones", {
        metodo: "POST",
        cuerpo: {
            items: [
                { producto_id: leche.id, cantidad: 6 },
                { producto_id: 9999, cantidad: 6 }
            ]
        }
    });

    assert.equal(fallida.status, 404);

    const igual = await llamar("/productos");
    assert.equal(
        igual.datos.find(p => p.id === leche.id).stock,
        leche.stock + 24
    );
});

test("código interno correlativo automático y código de barras opcional", async () => {
    // Productos con el formato de siempre: PROD002 y otros formatos que no cuentan
    for (const [codigo, nombre] of [["PROD002", "Fideos"], ["PROD014", "Atún"], ["PRB-025", "Prueba"], ["J3", "Otro"]]) {
        assert.equal((await llamar("/productos", {
            metodo: "POST",
            cuerpo: { codigo, nombre, precio_venta: 1 }
        })).status, 201);
    }

    const siguiente = await llamar("/productos/siguiente-codigo");
    assert.equal(siguiente.datos.codigo, "PROD015");

    // Sin código: se asigna el correlativo; sin código de barras también vale
    const sinBarras = await llamar("/productos", {
        metodo: "POST",
        cuerpo: { nombre: "Pan francés", precio_venta: 0.2, stock: 50 }
    });

    assert.equal(sinBarras.status, 201);
    assert.equal(sinBarras.datos.codigo, "PROD015");

    const conBarras = await llamar("/productos", {
        metodo: "POST",
        cuerpo: { nombre: "Gaseosa 500 ml", codigo_barras: " 7750001000011 ", precio_venta: 2.5, stock: 10 }
    });

    assert.equal(conBarras.status, 201);
    assert.equal(conBarras.datos.codigo, "PROD016");

    const lista = await llamar("/productos");
    const gaseosa = lista.datos.find(p => p.id === conBarras.datos.id);
    assert.equal(gaseosa.codigo_barras, "7750001000011");
    assert.equal(lista.datos.find(p => p.id === sinBarras.datos.id).codigo_barras, null);

    // El mismo código de barras no puede estar en dos productos ni ser el código interno de otro
    const repetido = await llamar("/productos", {
        metodo: "POST",
        cuerpo: { nombre: "Otra gaseosa", codigo_barras: "7750001000011" }
    });
    assert.equal(repetido.status, 409);

    const comoInterno = await llamar("/productos", {
        metodo: "POST",
        cuerpo: { nombre: "Choca", codigo_barras: "prod002" }
    });
    assert.equal(comoInterno.status, 409);

    // Editar sin mandar códigos conserva ambos; mandar codigo_barras vacío lo quita
    const editado = await llamar("/productos/actualizar", {
        metodo: "POST",
        cuerpo: { id: gaseosa.id, nombre: "Gaseosa 500 ml fría", stock_minimo: 3 }
    });
    assert.equal(editado.status, 200);

    let ahora = (await llamar("/productos")).datos.find(p => p.id === gaseosa.id);
    assert.equal(ahora.codigo, "PROD016");
    assert.equal(ahora.codigo_barras, "7750001000011");
    assert.equal(ahora.nombre, "Gaseosa 500 ml fría");

    await llamar("/productos/actualizar", {
        metodo: "POST",
        cuerpo: { id: gaseosa.id, nombre: "Gaseosa 500 ml fría", stock_minimo: 3, codigo_barras: "" }
    });
    ahora = (await llamar("/productos")).datos.find(p => p.id === gaseosa.id);
    assert.equal(ahora.codigo_barras, null);

    // Una caja no puede usar un código de barras de producto
    await llamar("/productos/actualizar", {
        metodo: "POST",
        cuerpo: { id: gaseosa.id, nombre: "Gaseosa 500 ml fría", stock_minimo: 3, codigo_barras: "7750001000011" }
    });
    const caja = await llamar("/empaques", {
        metodo: "POST",
        cuerpo: { producto_id: sinBarras.datos.id, codigo: "7750001000011", unidades: 6 }
    });
    assert.equal(caja.status, 409);

    // Sin nombre no se registra
    assert.equal((await llamar("/productos", { metodo: "POST", cuerpo: { codigo_barras: "123" } })).status, 400);
});

test("D3: no se aceptan movimientos ni ventas de productos desactivados", async () => {
    const lista = await llamar("/productos");
    const id = lista.datos[0].id;

    assert.equal((await llamar("/productos/desactivar", {
        metodo: "POST",
        cuerpo: { id }
    })).status, 200);

    const movimiento = await llamar("/movimientos", {
        metodo: "POST",
        cuerpo: { producto_id: id, tipo: "ENTRADA", cantidad: 5 }
    });

    assert.equal(movimiento.status, 409);

    const venta = await llamar("/ventas", {
        metodo: "POST",
        cuerpo: { items: [{ producto_id: id, cantidad: 1 }] }
    });

    assert.equal(venta.status, 409);
});

test("migraciones reversibles: down y up dejan la base igual", () => {
    // Revierte todas, una por una (hay una por archivo en migrations/)
    const total = fs.readdirSync(path.join(backend, "migrations")).filter(a => a.endsWith(".js")).length;

    for (let i = 0; i < total; i++) {
        node("migrate.js", "down");
    }

    const estado = node("migrate.js", "estado").toString();
    assert.ok(!estado.includes("[x]"));

    node("migrate.js", "up");
    assert.ok(!node("migrate.js", "estado").toString().includes("[ ]"));
});
