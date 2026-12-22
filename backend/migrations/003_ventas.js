// HU19 (CDI-36): ventas con cabecera y detalle.
// Cada línea de venta genera una SALIDA en movimientos (con venta_id)
// en la misma transacción. El precio unitario se guarda al momento de vender.
module.exports = {
    up: [
        `CREATE TABLE ventas (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            usuario_id INTEGER NOT NULL,
            total REAL NOT NULL DEFAULT 0,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        )`,
        `CREATE TABLE venta_detalle (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            venta_id INTEGER NOT NULL,
            producto_id INTEGER NOT NULL,
            cantidad INTEGER NOT NULL CHECK (cantidad > 0),
            precio_unitario REAL NOT NULL,
            subtotal REAL NOT NULL,
            FOREIGN KEY (venta_id) REFERENCES ventas(id),
            FOREIGN KEY (producto_id) REFERENCES productos(id)
        )`,
        "ALTER TABLE movimientos ADD COLUMN venta_id INTEGER"
    ],
    down: [
        "ALTER TABLE movimientos DROP COLUMN venta_id",
        "DROP TABLE venta_detalle",
        "DROP TABLE ventas"
    ]
};
