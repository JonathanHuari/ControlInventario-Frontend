// Cuentas por bodega (HU14 CDI-17 y HU16 CDI-19).
// Cada bodega tiene sus usuarios: dueño (todo) y cajero (vende, fía, cobra y recibe
// mercadería; no ve costos ni ganancias ni cambia precios).
//
// Cómo se entra (elegido por Jonathan, 23 dic 2026: PIN en el celular de la bodega):
// - El dueño entra con su celular y contraseña. Ese celular queda como "equipo" de la
//   bodega por 90 días (sesión de tipo equipo, que solo sirve para elegir quién atiende).
// - Después, cada persona toca su nombre y pone su PIN de 4 cifras; recibe su sesión
//   de persona (12 horas). El dueño también puede tener PIN para volver rápido.
// Rutas públicas: crear una bodega, entrar y el PIN (con la sesión del equipo).
// El resto exige sesión de persona (autenticar).

const { crearHash, verificarPassword, crearToken, leerToken } = require("./auth");
const { normalizarWhatsapp } = require("./reponer");

const ROLES = ["dueno", "cajero"];
const HORAS_EQUIPO = 24 * 90;

// PIN de 4 cifras, sin los más fáciles de adivinar
const PIN_FACILES = ["0000", "1111", "2222", "3333", "4444", "5555", "6666", "7777", "8888", "9999", "1234", "4321", "0123"];

function leerPin(valor, ErrorHttp) {
    const pin = String(valor ?? "").trim();

    if (!/^\d{4}$/.test(pin)) {
        throw new ErrorHttp(400, "El PIN debe tener 4 números");
    }

    if (PIN_FACILES.includes(pin)) {
        throw new ErrorHttp(400, "Ese PIN es muy fácil de adivinar; elige otro");
    }

    return pin;
}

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

    return { ...usuarioPublico(fila), bodega: fila.bodega, tiene_pin: Boolean(fila.pin_hash) };
}

function exigirDueno(yo, mensaje, ErrorHttp) {
    if (yo.rol !== "dueno") {
        throw new ErrorHttp(403, mensaje || "Eso lo hace el dueño de la bodega");
    }
}

// Al entrar el dueño con su contraseña, el celular queda como equipo de la bodega
function sesion(usuario, bodega) {
    return {
        token: crearToken(usuario),
        equipo: usuario.rol === "dueno" ? crearToken(usuario, { tipo: "equipo", horas: HORAS_EQUIPO }) : null,
        usuario: { ...usuarioPublico(usuario), bodega, tiene_pin: Boolean(usuario.pin_hash) }
    };
}

// El equipo vale mientras el dueño que lo abrió siga activo en esa bodega
async function autenticarEquipo(req, db, ErrorHttp) {
    const datos = leerToken(tokenDe(req));

    if (!datos || datos.t !== "equipo") {
        throw new ErrorHttp(401, "Este celular ya no está abierto para la bodega. El dueño debe entrar con su contraseña.");
    }

    const fila = (await db.execute({
        sql: `SELECT b.id, b.nombre FROM usuarios u JOIN bodegas b ON b.id = u.bodega_id
              WHERE u.id = ? AND u.bodega_id = ? AND u.rol = 'dueno' AND u.activo = 1 AND b.activo = 1`,
        args: [datos.id, datos.b]
    })).rows[0];

    if (!fila) {
        throw new ErrorHttp(401, "Este celular ya no está abierto para la bodega. El dueño debe entrar con su contraseña.");
    }

    return { bodega_id: Number(fila.id), bodega: fila.nombre };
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

    // ¿Quién atiende? Nombres de quienes pueden entrar con PIN en este celular.
    if (req.method === "GET" && ruta === "/api/auth/personas") {
        const equipo = await autenticarEquipo(req, db, ErrorHttp);
        const filas = (await db.execute({
            sql: `SELECT id, nombre, rol FROM usuarios
                  WHERE bodega_id = ? AND activo = 1 AND pin_hash IS NOT NULL
                  ORDER BY rol DESC, nombre`,
            args: [equipo.bodega_id]
        })).rows;

        responder(res, 200, {
            bodega: equipo.bodega,
            personas: filas.map(f => ({ id: Number(f.id), nombre: f.nombre, rol: f.rol }))
        });
        return true;
    }

    // Entrar con PIN en el celular de la bodega. { usuario_id, pin }
    if (req.method === "POST" && ruta === "/api/auth/pin") {
        const equipo = await autenticarEquipo(req, db, ErrorHttp);
        const datos = await leerBody(req);
        const usuarioId = Number(datos.usuario_id);
        const pin = String(datos.pin ?? "");
        const llaves = ["ip:" + ipCliente(req), "pin:" + equipo.bodega_id + ":" + usuarioId];

        revisarBloqueo(llaves, ErrorHttp);

        const fila = Number.isInteger(usuarioId) && usuarioId > 0 ? (await db.execute({
            sql: "SELECT * FROM usuarios WHERE id = ? AND bodega_id = ? AND activo = 1",
            args: [usuarioId, equipo.bodega_id]
        })).rows[0] : null;

        if (!fila || !fila.pin_hash || !verificarPassword(pin, fila.pin_hash)) {
            registrarFallo(llaves);
            // pin_incorrecto: la app sabe que el celular sigue abierto y solo se equivocó de PIN
            responder(res, 401, { error: "PIN incorrecto", pin_incorrecto: true });
            return true;
        }

        limpiarFallos(llaves);
        responder(res, 200, {
            token: crearToken(fila),
            usuario: { ...usuarioPublico(fila), bodega: equipo.bodega, tiene_pin: true }
        });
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

    // Tu equipo: quiénes atienden la bodega
    if (req.method === "GET" && ruta === "/api/usuarios") {
        exigirDueno(yo, null, ErrorHttp);

        const filas = (await db.execute({
            sql: "SELECT * FROM usuarios WHERE bodega_id = ? ORDER BY activo DESC, rol DESC, nombre",
            args: [yo.bodega_id]
        })).rows;

        responder(res, 200, filas.map(u => ({ ...usuarioPublico(u), tiene_pin: Boolean(u.pin_hash) })));
        return true;
    }

    // Agregar un cajero con su nombre y su PIN. { nombre, pin }
    if (req.method === "POST" && ruta === "/api/usuarios") {
        exigirDueno(yo, null, ErrorHttp);
        const datos = await leerBody(req);
        const nombre = String(datos.nombre || "").trim().replace(/\s+/g, " ");

        if (!nombre || nombre.length > 60) {
            responder(res, 400, { error: "Escribe el nombre de quien atiende (hasta 60 letras)" });
            return true;
        }

        const pin = leerPin(datos.pin, ErrorHttp);

        const r = await db.execute({
            sql: "INSERT INTO usuarios (bodega_id, nombre, pin_hash, rol) VALUES (?, ?, ?, 'cajero')",
            args: [yo.bodega_id, nombre, crearHash(pin)]
        });

        responder(res, 201, { mensaje: `${nombre} ya puede atender con su PIN`, id: Number(r.lastInsertRowid) });
        return true;
    }

    // Cambiar nombre, PIN o desactivar. { id, nombre?, pin?, activo? }
    // El dueño se pone su propio PIN aquí también (id = el suyo).
    if (req.method === "POST" && ruta === "/api/usuarios/actualizar") {
        exigirDueno(yo, null, ErrorHttp);
        const datos = await leerBody(req);
        const id = Number(datos.id);

        const u = Number.isInteger(id) && id > 0 ? (await db.execute({
            sql: "SELECT * FROM usuarios WHERE id = ? AND bodega_id = ?",
            args: [id, yo.bodega_id]
        })).rows[0] : null;

        if (!u) {
            responder(res, 404, { error: "Esa persona no está en tu bodega" });
            return true;
        }

        const cambios = [];
        const args = [];

        if (datos.nombre !== undefined) {
            const nombre = String(datos.nombre || "").trim().replace(/\s+/g, " ");

            if (!nombre || nombre.length > 60) {
                responder(res, 400, { error: "El nombre debe tener hasta 60 letras" });
                return true;
            }

            cambios.push("nombre = ?");
            args.push(nombre);
        }

        if (datos.pin !== undefined) {
            cambios.push("pin_hash = ?");
            args.push(crearHash(leerPin(datos.pin, ErrorHttp)));
        }

        if (datos.activo !== undefined) {
            const activo = datos.activo === false || datos.activo === 0 ? 0 : 1;

            // La bodega no puede quedarse sin un dueño activo
            if (!activo && u.rol === "dueno" && (id === yo.id || await duenosActivos(db, yo.bodega_id) <= 1)) {
                responder(res, 400, { error: "No puedes desactivar al dueño de la bodega" });
                return true;
            }

            cambios.push("activo = ?");
            args.push(activo);
        }

        if (cambios.length === 0) {
            responder(res, 400, { error: "No hay nada que cambiar" });
            return true;
        }

        await db.execute({
            sql: `UPDATE usuarios SET ${cambios.join(", ")} WHERE id = ? AND bodega_id = ?`,
            args: [...args, id, yo.bodega_id]
        });

        responder(res, 200, { mensaje: "Listo" });
        return true;
    }

    return false;
}

module.exports = {
    ROLES,
    manejarCuentasPublicas,
    manejarCuentas,
    autenticar,
    autenticarEquipo,
    leerPin,
    exigirDueno,
    usuarioPublico,
    normalizarCelular,
    ipCliente,
    revisarBloqueo,
    registrarFallo,
    limpiarFallos,
    reiniciarLimites
};
