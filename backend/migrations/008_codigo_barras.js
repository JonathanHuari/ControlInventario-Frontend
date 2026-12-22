// El código de barras para escanear pasa a ser un dato aparte y opcional.
// `codigo` queda como código interno (los nuevos se asignan solos: PROD015, PROD016…).
// Los códigos que ya existen no cambian y se siguen pudiendo escanear.
module.exports = {
    up: [
        "ALTER TABLE productos ADD COLUMN codigo_barras TEXT",
        `CREATE UNIQUE INDEX productos_codigo_barras
            ON productos (codigo_barras) WHERE codigo_barras IS NOT NULL`
    ],
    down: [
        "DROP INDEX productos_codigo_barras",
        "ALTER TABLE productos DROP COLUMN codigo_barras"
    ]
};
