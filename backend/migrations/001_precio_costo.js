// HU18 (CDI-35): precio de venta y costo de cada producto.
// Los productos existentes quedan en 0 hasta que se editen.
module.exports = {
    up: [
        "ALTER TABLE productos ADD COLUMN precio_venta REAL NOT NULL DEFAULT 0",
        "ALTER TABLE productos ADD COLUMN costo REAL NOT NULL DEFAULT 0"
    ],
    down: [
        "ALTER TABLE productos DROP COLUMN costo",
        "ALTER TABLE productos DROP COLUMN precio_venta"
    ]
};
