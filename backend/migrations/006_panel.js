// Fase 4 (Entender): cada línea de venta guarda el costo del producto en ese momento,
// para que la ganancia del panel no cambie si después se edita el costo.
// Las ventas anteriores quedan en NULL y el panel usa el costo actual del producto.
module.exports = {
    up: [
        "ALTER TABLE venta_detalle ADD COLUMN costo_unitario REAL"
    ],
    down: [
        "ALTER TABLE venta_detalle DROP COLUMN costo_unitario"
    ]
};
