// Migraciones reversibles de la base de datos.
//   node migrate.js estado   -> muestra qué migraciones están aplicadas
//   node migrate.js up       -> aplica las pendientes
//   node migrate.js down     -> revierte la última aplicada
// Cada migración se aplica o se revierte en una sola transacción.
require("dotenv").config();

const fs = require("node:fs");
const path = require("node:path");
const { createClient } = require("@libsql/client");

const CARPETA = path.join(__dirname, "migrations");

function listarMigraciones() {
    return fs.readdirSync(CARPETA)
        .filter(archivo => /^\d+_.+\.js$/.test(archivo))
        .sort()
        .map(archivo => ({
            nombre: archivo.replace(/\.js$/, ""),
            ...require(path.join(CARPETA, archivo))
        }));
}

// up y down pueden ser una lista de sentencias o una función que la arma
// leyendo la base (por ejemplo, para copiar la definición de una tabla).
async function pasos(db, lista) {
    return typeof lista === "function" ? await lista(db) : lista;
}

// Una migración marcada con sinClavesForaneas corre con las claves foráneas
// apagadas (db.migrate de @libsql/client), por ejemplo para rehacer una tabla
// a la que otras apuntan. Siempre en una sola transacción.
function ejecutar(db, m, sentencias) {
    return m.sinClavesForaneas
        ? db.migrate(sentencias)
        : db.batch(sentencias, "write");
}

async function aplicadas(db) {
    await db.execute(`
        CREATE TABLE IF NOT EXISTS migraciones (
            nombre TEXT PRIMARY KEY,
            aplicada_en TEXT DEFAULT CURRENT_TIMESTAMP
        )
    `);

    const resultado = await db.execute(
        "SELECT nombre FROM migraciones ORDER BY nombre"
    );

    return resultado.rows.map(fila => fila.nombre);
}

async function pendientes(db) {
    const hechas = await aplicadas(db);

    return listarMigraciones().filter(m => !hechas.includes(m.nombre));
}

async function subir(db) {
    const lista = await pendientes(db);

    if (lista.length === 0) {
        console.log("No hay migraciones pendientes.");
        return;
    }

    for (const m of lista) {
        await ejecutar(db, m, [
            ...await pasos(db, m.up),
            {
                sql: "INSERT INTO migraciones (nombre) VALUES (?)",
                args: [m.nombre]
            }
        ]);

        console.log(`Aplicada: ${m.nombre}`);
    }
}

async function bajar(db) {
    const hechas = await aplicadas(db);
    const ultima = hechas[hechas.length - 1];

    if (!ultima) {
        console.log("No hay migraciones para revertir.");
        return;
    }

    const m = listarMigraciones().find(x => x.nombre === ultima);

    if (!m) {
        throw new Error(`No encuentro el archivo de la migración ${ultima}`);
    }

    await ejecutar(db, m, [
        ...await pasos(db, m.down),
        {
            sql: "DELETE FROM migraciones WHERE nombre = ?",
            args: [m.nombre]
        }
    ]);

    console.log(`Revertida: ${m.nombre}`);
}

async function estado(db) {
    const hechas = await aplicadas(db);

    for (const m of listarMigraciones()) {
        const marca = hechas.includes(m.nombre) ? "[x]" : "[ ]";
        console.log(`${marca} ${m.nombre}`);
    }
}

async function main() {
    const accion = process.argv[2] || "estado";
    const acciones = { up: subir, down: bajar, estado };

    if (!acciones[accion]) {
        console.error("Uso: node migrate.js [estado|up|down]");
        process.exitCode = 1;
        return;
    }

    const db = createClient({
        url: process.env.TURSO_DATABASE_URL,
        authToken: process.env.TURSO_AUTH_TOKEN
    });

    try {
        await acciones[accion](db);
    } catch (error) {
        console.error("Error en la migración:", error.message);
        process.exitCode = 1;
    } finally {
        db.close();
    }
}

if (require.main === module) {
    main();
}

module.exports = { pendientes, subir };
