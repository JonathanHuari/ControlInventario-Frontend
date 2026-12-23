// Cuentas por bodega (HU14 CDI-17 y HU16 CDI-19): cada bodega ve solo sus datos.
// - bodegas y usuarios (dueño o cajero) nuevos.
// - bodega_id en todas las tablas de datos. Lo que ya existe queda en la bodega 1.
// - productos.codigo y empaques.codigo dejan de ser únicos en toda la base y pasan
//   a ser únicos dentro de cada bodega (la misma gaseosa tiene el mismo código de
//   barras en todas las bodegas). SQLite no deja quitar un UNIQUE con ALTER, así
//   que esas dos tablas se rehacen copiando su propia definición sin ese UNIQUE.
// Corre con las claves foráneas apagadas (db.migrate) porque rehacer productos
// implica borrar la tabla vieja mientras otras tablas apuntan a ella.

const TABLAS = [
    "productos", "empaques", "proveedores", "pedidos", "pedido_detalle",
    "movimientos", "ventas", "venta_detalle", "clientes", "fiado"
];

const INDICES = [
    "CREATE UNIQUE INDEX productos_bodega_codigo ON productos (bodega_id, codigo)",
    `CREATE UNIQUE INDEX productos_codigo_barras
        ON productos (bodega_id, codigo_barras) WHERE codigo_barras IS NOT NULL`,
    "CREATE UNIQUE INDEX empaques_bodega_codigo ON empaques (bodega_id, codigo)",
    "CREATE INDEX movimientos_bodega ON movimientos (bodega_id)",
    "CREATE INDEX ventas_bodega ON ventas (bodega_id)",
    "CREATE INDEX venta_detalle_bodega ON venta_detalle (bodega_id)",
    "CREATE INDEX fiado_bodega ON fiado (bodega_id)",
    "CREATE INDEX clientes_bodega ON clientes (bodega_id)",
    "CREATE INDEX pedidos_bodega ON pedidos (bodega_id)",
    "CREATE INDEX proveedores_bodega ON proveedores (bodega_id)"
];

async function definicion(db, tabla) {
    const fila = (await db.execute({
        sql: "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
        args: [tabla]
    })).rows[0];

    if (!fila) {
        throw new Error(`No existe la tabla ${tabla}`);
    }

    return String(fila.sql);
}

// Copia la tabla con una definición cambiada por `cambiar` y conserva ids y datos.
async function rehacer(db, tabla, cambiar) {
    const original = await definicion(db, tabla);
    const encabezado = /^CREATE TABLE\s+("?)(\w+)\1\s*\(/i;

    if (!encabezado.test(original)) {
        throw new Error(`No reconozco la definición de ${tabla}`);
    }

    const nueva = cambiar(original.replace(encabezado, `CREATE TABLE ${tabla}__nueva (`));

    return [
        nueva,
        `INSERT INTO ${tabla}__nueva SELECT * FROM ${tabla}`,
        `DROP TABLE ${tabla}`,
        `ALTER TABLE ${tabla}__nueva RENAME TO ${tabla}`
    ];
}

// "codigo TEXT UNIQUE NOT NULL" -> "codigo TEXT NOT NULL"
function sinUnicoEnCodigo(sql) {
    const patron = /(\bcodigo\s+TEXT\b[^,]*?)\s+UNIQUE\b/i;

    if (!patron.test(sql)) {
        throw new Error("No encontré el UNIQUE de la columna codigo");
    }

    return sql.replace(patron, "$1");
}

// Al revertir: vuelve a poner el UNIQUE en codigo
function conUnicoEnCodigo(sql) {
    const patron = /(\bcodigo\s+TEXT)\b/i;

    if (!patron.test(sql)) {
        throw new Error("No encontré la columna codigo");
    }

    return sql.replace(patron, "$1 UNIQUE");
}

// Quita del texto la columna que agregó ALTER TABLE ... ADD COLUMN bodega_id
function sinBodega(sql) {
    const patron = /,\s*"?bodega_id"?\s+INTEGER\s+NOT NULL\s+DEFAULT\s+1/i;

    if (!patron.test(sql)) {
        throw new Error("No encontré la columna bodega_id");
    }

    return sql.replace(patron, "");
}

module.exports = {
    sinClavesForaneas: true,

    async up(db) {
        return [
            `CREATE TABLE bodegas (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                nombre TEXT NOT NULL,
                activo INTEGER NOT NULL DEFAULT 1,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            )`,
            "INSERT INTO bodegas (id, nombre) VALUES (1, 'Mi bodega')",
            `CREATE TABLE usuarios (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                bodega_id INTEGER NOT NULL,
                nombre TEXT NOT NULL,
                celular TEXT,
                password_hash TEXT,
                pin_hash TEXT,
                rol TEXT NOT NULL CHECK (rol IN ('dueno', 'cajero')),
                activo INTEGER NOT NULL DEFAULT 1,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (bodega_id) REFERENCES bodegas(id)
            )`,
            "CREATE UNIQUE INDEX usuarios_celular ON usuarios (celular) WHERE celular IS NOT NULL",
            "CREATE INDEX usuarios_bodega ON usuarios (bodega_id)",
            ...await rehacer(db, "productos", sinUnicoEnCodigo),
            ...await rehacer(db, "empaques", sinUnicoEnCodigo),
            ...TABLAS.map(t => `ALTER TABLE ${t} ADD COLUMN bodega_id INTEGER NOT NULL DEFAULT 1`),
            "ALTER TABLE movimientos ADD COLUMN usuario_id INTEGER",
            "ALTER TABLE ventas ADD COLUMN usuario_id INTEGER",
            "ALTER TABLE fiado ADD COLUMN usuario_id INTEGER",
            ...INDICES
        ];
    },

    async down(db) {
        const nombres = INDICES.map(i => /INDEX\s+(\w+)/i.exec(i)[1]);

        return [
            ...nombres.map(n => `DROP INDEX ${n}`),
            "ALTER TABLE fiado DROP COLUMN usuario_id",
            "ALTER TABLE ventas DROP COLUMN usuario_id",
            "ALTER TABLE movimientos DROP COLUMN usuario_id",
            ...TABLAS.map(t => `ALTER TABLE ${t} DROP COLUMN bodega_id`),
            // La definición se lee antes de quitar bodega_id: se quita del texto
            ...await rehacer(db, "empaques", sql => conUnicoEnCodigo(sinBodega(sql))),
            ...await rehacer(db, "productos", sql => conUnicoEnCodigo(sinBodega(sql))),
            `CREATE UNIQUE INDEX productos_codigo_barras
                ON productos (codigo_barras) WHERE codigo_barras IS NOT NULL`,
            "DROP INDEX usuarios_bodega",
            "DROP INDEX usuarios_celular",
            "DROP TABLE usuarios",
            "DROP TABLE bodegas"
        ];
    }
};
