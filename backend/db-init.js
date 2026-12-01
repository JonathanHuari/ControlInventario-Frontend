
require("dotenv").config();

const { createClient } = require("@libsql/client");

const db = createClient({
    url: process.env.TURSO_DATABASE_URL,
    authToken: process.env.TURSO_AUTH_TOKEN
});

async function crearTablas() {
    try {
        await db.execute(`
            CREATE TABLE IF NOT EXISTS productos (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                codigo TEXT UNIQUE NOT NULL,
                nombre TEXT NOT NULL,
                categoria TEXT,
                unidad TEXT DEFAULT 'UND',
                stock INTEGER DEFAULT 0,
                stock_minimo INTEGER DEFAULT 0,
                activo INTEGER DEFAULT 1,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            )
        `);

        await db.execute(`
            CREATE TABLE IF NOT EXISTS movimientos (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                producto_id INTEGER NOT NULL,
                tipo TEXT NOT NULL
                    CHECK (tipo IN ('ENTRADA', 'SALIDA', 'AJUSTE')),
                cantidad INTEGER NOT NULL,
                observacion TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (producto_id) REFERENCES productos(id)
            )
        `);

        console.log("Tablas creadas correctamente en Turso.");
    } catch (error) {
        console.error("Error creando tablas:", error.message);
    } finally {
        db.close();
    }
}

crearTablas();
