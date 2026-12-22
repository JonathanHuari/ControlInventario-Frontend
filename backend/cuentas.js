// Cuentas por bodega (HU14 CDI-17 y HU16 CDI-19).
// Cada bodega tiene sus usuarios: dueño (todo) y cajero (vende, fía, cobra y recibe
// mercadería; no ve costos ni ganancias ni cambia precios).
// Rutas públicas: crear una bodega y entrar. El resto exige sesión (autenticar).

const { crearHash, verificarPassword, crearToken, leerToken } = require("./auth");
const { normalizarWhatsapp } = require("./reponer");

const ROLES = ["dueno", "cajero"];

// Celular de Perú o internacional, solo dígitos con código de país
const normalizarCelular = normalizarWhatsapp;

const fechaIso = v => (typeof v === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v)
    ? v.replace(" ", "T") + "Z"
    : v);

const usuarioPublico = u => ({
    id: Number(u.id),
    bodega_id: Number(u.bodega_id),
    nombre: u.nombre,
    celular: u.celular || null,
    rol: u.rol,
    activo: Number(u.activo) !== 0,
    created_at: fechaIso(u.created_at)
});

// ---------------------------------------------------------------
// Límite de intentos: 5 fallos seguidos bloquean 15 minutos.
// Se cuenta por IP y por llave (celular o persona), lo que llegue primero.
// ---------------------------------------------------------------

const intentos = new Map();
const MAX_FALLOS = 5;
const BLOQUEO_MS = 15 * 60 * 1000;

function ipCliente(req) {
    const reenviada = String(req.headers["x-forwarded-for"] || "");
    return reenviada.split(",")[0].trim() || req.socket?.remoteAddress || "";
}

function revisarBloqueo(llaves, ErrorHttp) {
    const ahora = Date.now();

    if (llaves.some(k => (intentos.get(k)?.hasta || 0) > ahora)) {
        throw new ErrorHttp(429, "Demasiados intentos. Prueba otra vez en 15 minutos.");
    }
}

function registrarFallo(llaves) {
    for (const k of llaves) {
        const r = intentos.get(k) || { fallos: 0, hasta: 0 };
        r.fallos += 1;

        if (r.fallos >= MAX_FALLOS) {
            r.fallos = 0;
            r.hasta = Date.now() + BLOQUEO_MS;
        }

        intentos.set(k, r);
    }
}

const limpiarFallos = llaves => llaves.forEach(k => intentos.delete(k));

// Altas de bodegas: hasta 5 por IP cada hora, para que nadie llene la base
const altas = new Map();

function revisarAltas(ip, ErrorHttp) {
    const hora = Date.now() - 60 * 60 * 1000;
    const lista = (altas.get(ip) || []).filter(t => t > hora);

    if (lista.length >= 5) {
        throw new ErrorHttp(429, "Se crearon muchas bodegas desde aquí. Prueba en una hora.");
    }

    lista.push(Date.now());
    altas.set(ip, lista);
}

// Solo para las pruebas
function reiniciarLimites() {
    intentos.clear();
    altas.clear();
}

// ---------------------------------------------------------------
// Sesión
// ---------------------------------------------------------------

function tokenDe(req) {
    const cabecera = String(req.headers.authorization || "");
    return cabecera.startsWith("Bearer ") ? cabecera.slice(7) : "";
}

// Confirma la sesión contra la base: si al usuario lo desactivaron o le cambiaron
// el rol, vale lo de la base y no lo que dice la sesión.
async function autenticar(req, db, ErrorHttp) {
    const datos = leerToken(tokenDe(req));

    if (!datos || datos.t !== "persona") {
        throw new ErrorHttp(401, "Inicia sesión para continuar");
    }

    const fila = (await db.execute({
        sql: `SELECT u.*, b.nombre AS bodega
              FROM usuarios u JOIN bodegas b ON b.id = u.bodega_id
              WHERE u.id = ? AND u.bodega_id = ? AND u.activo = 1 AND b.activo = 1`,
        args: [datos.id, datos.b]
    })).rows[0];

    if (!fila) {
        throw new ErrorHttp(401, "Tu sesión ya no es válida");
    }

    return { ...usuarioPublico(fila), bodega: fila.bodega };
}

function exigirDueno(yo, mensaje, ErrorHttp) {
    if (yo.rol !== "dueno") {
        throw new ErrorHttp(403, mensaje || "Eso lo hace el dueño de la bodega");
    }
}

function sesion(usuario, bodega) {
    return {
        token: crearToken(usuario),
        usuario: { ...usuarioPublico(usuario), bodega }
    };
}

// ---------------------------------------------------------------
// Rutas públicas: crear bodega y entrar
// ---------------------------------------------------------------

function leerAlta(datos, ErrorHttp) {
    const bodega = String(datos.bodega || "").trim();
    const nombre = String(datos.nombre || "").trim();
    const celular = normalizarCelular(datos.celular);
    const password = String(datos.password || "");

    if (bodega.length < 2 || bodega.length > 60) {
        throw new ErrorHttp(400, "Escribe el nombre de tu bodega (2 a 60 letras)");
    }

    if (!nombre || nombre.length > 60) {
        throw new ErrorHttp(400, "Escribe tu nombre (hasta 60 letras)");
    }

    if (!celular) {
        throw new ErrorHttp(400, "El celular debe tener 9 dígitos, o el código de país si no es de Perú");
    }

    if (password.length < 8 || password.length > 200) {
        throw new ErrorHttp(400, "La contraseña debe tener al menos 8 caracteres");
    }

    return { bodega, nombre, celular, password };
}

async function manejarCuentasPublicas(req, res, ruta, { db, responder, leerBody, ErrorHttp }) {
    // Crear una bodega nueva con su dueño.
    // { bodega, nombre, celular, password }
    // Si el celular es el de CELULAR_DUENO_BODEGA_1 y la bodega 1 (los datos que ya
    // existían antes de las cuentas) aún no tiene dueño, esa persona la recibe.
    if (req.method === "POST" && ruta === "/api/auth/registro") {
        const ip = ipCliente(req);
        const datos = leerAlta(await leerBody(req), ErrorHttp);
        revisarAltas(ip, ErrorHttp);

        const ocupado = (await db.execute({
            sql: "SELECT 1 FROM usuarios WHERE celular = ?",
            args: [datos.celular]
        })).rows.length > 0;

        if (ocupado) {
            responder(res, 409, { error: "Ese celular ya tiene una cuenta. Entra con tu contraseña." });
            return true;
        }

        const reclamo = normalizarCelular(process.env.CELULAR_DUENO_BODEGA_1);
        const tx = await db.transaction("write");

        try {
            let bodegaId = null;

            if (reclamo && reclamo === datos.celular) {
                const libre = (await tx.execute(
                    "SELECT 1 FROM usuarios WHERE bodega_id = 1"
                )).rows.length === 0;

                if (libre) {
                    bodegaId = 1;
                    await tx.execute({
                        sql: "UPDATE bodegas SET nombre = ? WHERE id = 1",
                        args: [datos.bodega]
                    });
                }
            }

            if (bodegaId === null) {
                const r = await tx.execute({
                    sql: "INSERT INTO bodegas (nombre) VALUES (?)",
                    args: [datos.bodega]
                });
                bodegaId = Number(r.lastInsertRowid);
            }

            const u = await tx.execute({
                sql: `INSERT INTO usuarios (bodega_id, nombre, celular, password_hash, rol)
                      VALUES (?, ?, ?, ?, 'dueno')`,
                args: [bodegaId, datos.nombre, datos.celular, crearHash(datos.password)]
            });

            await tx.commit();

            const usuario = (await db.execute({
                sql: "SELECT * FROM usuarios WHERE id = ?",
                args: [Number(u.lastInsertRowid)]
            })).rows[0];

            responder(res, 201, { ...sesion(usuario, datos.bodega), datos_previos: bodegaId === 1 });
            return true;
        } catch (error) {
            await tx.rollback();

            if (/UNIQUE constraint failed/i.test(String(error?.message))) {
                responder(res, 409, { error: "Ese celular ya tiene una cuenta. Entra con tu contraseña." });
                return true;
            }

            throw error;
        }
    }

    // Entrar con celular y contraseña. { celular, password }
    if (req.method === "POST" && ruta === "/api/auth/entrar") {
        const datos = await leerBody(req);
        const celular = normalizarCelular(datos.celular);
        const password = String(datos.password || "");
        const llaves = ["ip:" + ipCliente(req), "cel:" + (celular || "")];

        revisarBloqueo(llaves, ErrorHttp);

        const fila = celular ? (await db.execute({
            sql: `SELECT u.*, b.nombre AS bodega
                  FROM usuarios u JOIN bodegas b ON b.id = u.bodega_id
                  WHERE u.celular = ? AND u.activo = 1 AND b.activo = 1`,
            args: [celular]
        })).rows[0] : null;

        if (!fila || !verificarPassword(password, fila.password_hash)) {
            registrarFallo(llaves);
            responder(res, 401, { error: "Celular o contraseña incorrectos" });
            return true;
        }

        limpiarFallos(llaves);
        responder(res, 200, sesion(fila, fila.bodega));
        return true;
    }

    return false;
}

// ---------------------------------------------------------------
// Rutas con sesión: quién soy y usuarios de la bodega (dueño)
// ---------------------------------------------------------------

async function duenosActivos(db, bodegaId) {
    return Number((await db.execute({
        sql: "SELECT COUNT(*) AS n FROM usuarios WHERE bodega_id = ? AND rol = 'dueno' AND activo = 1",
        args: [bodegaId]
    })).rows[0].n);
}

async function manejarCuentas(req, res, ruta, { db, responder, leerBody, ErrorHttp, yo }) {
    if (req.method === "GET" && ruta === "/api/auth/yo") {
        responder(res, 200, yo);
        return true;
    }

    // Cambiar el nombre de la bodega
    if (req.method === "POST" && ruta === "/api/bodega") {
        exigirDueno(yo, null, ErrorHttp);
        const nombre = String((await leerBody(req)).nombre || "").trim();

        if (nombre.length < 2 || nombre.length > 60) {
            responder(res, 400, { error: "El nombre de la bodega debe tener de 2 a 60 letras" });
            return true;
        }

        await db.execute({ sql: "UPDATE bodegas SET nombre = ? WHERE id = ?", args: [nombre, yo.bodega_id] });
        responder(res, 200, { mensaje: "Nombre actualizado", nombre });
        return true;
    }

    if (req.method === "GET" && ruta === "/api/usuarios") {
        exigirDueno(yo, null, ErrorHttp);

        const filas = (await db.execute({
            sql: "SELECT * FROM usuarios WHERE bodega_id = ? ORDER BY activo DESC, rol DESC, nombre",
            args: [yo.bodega_id]
        })).rows;

        responder(res, 200, filas.map(usuarioPublico));
        return true;
    }

    return false;
}

module.exports = {
    ROLES,
    manejarCuentasPublicas,
    manejarCuentas,
    autenticar,
    exigirDueno,
    usuarioPublico,
    normalizarCelular,
    ipCliente,
    revisarBloqueo,
    registrarFallo,
    limpiarFallos,
    reiniciarLimites
};
