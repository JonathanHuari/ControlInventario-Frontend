// HU14 (CDI-17) y HU16 (CDI-19): usuarios con rol e inicio de sesión.
// Roles: admin (todo) y cajero (ventas, entradas y salidas, sin costos).
// movimientos.usuario_id y ventas.usuario_id guardan quién registró cada uno.
// Van sin FOREIGN KEY para que la migración se pueda revertir con DROP COLUMN.
module.exports = {
    up: [
        `CREATE TABLE usuarios (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            usuario TEXT UNIQUE NOT NULL,
            nombre TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            rol TEXT NOT NULL CHECK (rol IN ('admin', 'cajero')),
            activo INTEGER NOT NULL DEFAULT 1,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        )`,
        "ALTER TABLE movimientos ADD COLUMN usuario_id INTEGER",
        "ALTER TABLE ventas ADD COLUMN usuario_id INTEGER"
    ],
    down: [
        "ALTER TABLE ventas DROP COLUMN usuario_id",
        "ALTER TABLE movimientos DROP COLUMN usuario_id",
        "DROP TABLE usuarios"
    ]
};
