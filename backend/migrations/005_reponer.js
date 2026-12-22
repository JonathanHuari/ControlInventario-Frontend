// Fase 3 (Reponer): proveedores y órdenes de compra que se envían por WhatsApp.
// - proveedores: nombre, WhatsApp en formato internacional (solo dígitos) y días de entrega ("M,V").
// - productos.proveedor_id: su proveedor principal (HU26).
// - productos.stock_maximo y multiplo_pedido: para sugerir cuánto pedir (HU27).
//   Si quedan vacíos, la app usa el doble del mínimo y las unidades de la caja.
// - pedidos y pedido_detalle: la orden de compra; nace en BORRADOR, pasa a ENVIADO
//   y al recibirla a RECIBIDO, guardando lo que llegó de cada producto (HU28 a HU30).
// - movimientos.pedido_id: las ENTRADAS que generó la recepción del pedido.
module.exports = {
    up: [
        `CREATE TABLE proveedores (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nombre TEXT NOT NULL,
            whatsapp TEXT NOT NULL,
            dias_entrega TEXT NOT NULL DEFAULT '',
            activo INTEGER NOT NULL DEFAULT 1,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        )`,
        "ALTER TABLE productos ADD COLUMN proveedor_id INTEGER",
        "ALTER TABLE productos ADD COLUMN stock_maximo INTEGER",
        "ALTER TABLE productos ADD COLUMN multiplo_pedido INTEGER",
        `CREATE TABLE pedidos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            proveedor_id INTEGER NOT NULL,
            estado TEXT NOT NULL DEFAULT 'BORRADOR'
                CHECK (estado IN ('BORRADOR', 'ENVIADO', 'RECIBIDO', 'CANCELADO')),
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            enviado_at TEXT,
            recibido_at TEXT,
            FOREIGN KEY (proveedor_id) REFERENCES proveedores(id)
        )`,
        `CREATE TABLE pedido_detalle (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            pedido_id INTEGER NOT NULL,
            producto_id INTEGER NOT NULL,
            cantidad INTEGER NOT NULL CHECK (cantidad > 0),
            recibido INTEGER,
            UNIQUE (pedido_id, producto_id),
            FOREIGN KEY (pedido_id) REFERENCES pedidos(id),
            FOREIGN KEY (producto_id) REFERENCES productos(id)
        )`,
        "ALTER TABLE movimientos ADD COLUMN pedido_id INTEGER"
    ],
    down: [
        "ALTER TABLE movimientos DROP COLUMN pedido_id",
        "DROP TABLE pedido_detalle",
        "DROP TABLE pedidos",
        "ALTER TABLE productos DROP COLUMN multiplo_pedido",
        "ALTER TABLE productos DROP COLUMN stock_maximo",
        "ALTER TABLE productos DROP COLUMN proveedor_id",
        "DROP TABLE proveedores"
    ]
};
