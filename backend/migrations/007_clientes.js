// Fase 4 (Jira E08): clientes y fiado.
// - clientes: nombre, celular (WhatsApp en formato internacional, solo dígitos), nota,
//   tope de fiado (NULL = sin tope) y fecha del último recordatorio (HU37 a HU39).
// - ventas.cliente_id: a quién se le vendió (opcional, en cualquier medio de pago).
// - fiado: la libreta. Cada venta al fiado es un CARGO y cada pago a cuenta un ABONO;
//   el saldo es la suma de cargos menos la de abonos.
module.exports = {
    up: [
        `CREATE TABLE clientes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nombre TEXT NOT NULL,
            celular TEXT,
            nota TEXT NOT NULL DEFAULT '',
            tope REAL,
            activo INTEGER NOT NULL DEFAULT 1,
            ultimo_recordatorio TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        )`,
        "ALTER TABLE ventas ADD COLUMN cliente_id INTEGER",
        `CREATE TABLE fiado (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            cliente_id INTEGER NOT NULL,
            tipo TEXT NOT NULL CHECK (tipo IN ('CARGO', 'ABONO')),
            monto REAL NOT NULL CHECK (monto > 0),
            venta_id INTEGER,
            medio_pago TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (cliente_id) REFERENCES clientes(id),
            FOREIGN KEY (venta_id) REFERENCES ventas(id)
        )`,
        "CREATE INDEX fiado_cliente ON fiado (cliente_id)"
    ],
    down: [
        "DROP INDEX fiado_cliente",
        "DROP TABLE fiado",
        "ALTER TABLE ventas DROP COLUMN cliente_id",
        "DROP TABLE clientes"
    ]
};
