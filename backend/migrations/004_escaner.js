// Fase 2 (escáner): medio de pago en la venta y códigos de caja.
// - ventas.medio_pago: EFECTIVO, YAPE, PLIN o TARJETA (las ventas anteriores quedan como EFECTIVO).
// - ventas.recibido: con cuánto pagó el cliente en efectivo, para guardar el vuelto.
// - empaques: el código de barras de una caja o paquete y cuántas unidades trae,
//   así al escanear la caja se suman todas sus unidades de una vez.
module.exports = {
    up: [
        "ALTER TABLE ventas ADD COLUMN medio_pago TEXT NOT NULL DEFAULT 'EFECTIVO'",
        "ALTER TABLE ventas ADD COLUMN recibido REAL",
        `CREATE TABLE empaques (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            producto_id INTEGER NOT NULL,
            codigo TEXT NOT NULL UNIQUE,
            unidades INTEGER NOT NULL CHECK (unidades > 1),
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (producto_id) REFERENCES productos(id)
        )`
    ],
    down: [
        "DROP TABLE empaques",
        "ALTER TABLE ventas DROP COLUMN recibido",
        "ALTER TABLE ventas DROP COLUMN medio_pago"
    ]
};
