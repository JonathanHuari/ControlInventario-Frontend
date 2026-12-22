// Utilidades de autenticación sin dependencias externas:
// contraseñas y PIN con scrypt, y sesiones firmadas con HMAC-SHA256.
// La sesión guarda quién es (id), de qué bodega (bodega_id) y su rol.
const crypto = require("node:crypto");

const DURACION_TOKEN_HORAS = Number(process.env.AUTH_HORAS || 12);

function obtenerSecreto() {
    const secreto = process.env.AUTH_SECRET;

    if (!secreto || secreto.length < 32) {
        throw new Error(
            "Falta AUTH_SECRET (mínimo 32 caracteres) en las variables de entorno"
        );
    }

    return secreto;
}

// Guarda la contraseña como "scrypt$sal$hash"
function crearHash(password) {
    const sal = crypto.randomBytes(16).toString("hex");
    const hash = crypto.scryptSync(password, sal, 64).toString("hex");

    return `scrypt$${sal}$${hash}`;
}

function verificarPassword(password, guardado) {
    const [algoritmo, sal, hash] = String(guardado || "").split("$");

    if (algoritmo !== "scrypt" || !sal || !hash) {
        return false;
    }

    const calculado = crypto.scryptSync(String(password), sal, 64);
    const esperado = Buffer.from(hash, "hex");

    return esperado.length === calculado.length &&
        crypto.timingSafeEqual(esperado, calculado);
}

const b64 = texto => Buffer.from(texto).toString("base64url");

function firmar(contenido) {
    return crypto
        .createHmac("sha256", obtenerSecreto())
        .update(contenido)
        .digest("base64url");
}

// tipo "persona": la sesión de alguien (dueño o cajero).
// tipo "equipo": el celular de la bodega, solo sirve para elegir quién atiende.
function crearToken(usuario, { tipo = "persona", horas = DURACION_TOKEN_HORAS } = {}) {
    const contenido = b64(JSON.stringify({
        t: tipo,
        id: Number(usuario.id),
        b: Number(usuario.bodega_id),
        rol: usuario.rol,
        exp: Date.now() + horas * 60 * 60 * 1000
    }));

    return `${contenido}.${firmar(contenido)}`;
}

// Devuelve { t, id, b, rol, exp } si el token es válido y no venció; si no, null
function leerToken(token) {
    const [contenido, firma] = String(token || "").split(".");

    if (!contenido || !firma) {
        return null;
    }

    const esperada = Buffer.from(firmar(contenido));
    const recibida = Buffer.from(firma);

    if (
        esperada.length !== recibida.length ||
        !crypto.timingSafeEqual(esperada, recibida)
    ) {
        return null;
    }

    try {
        const datos = JSON.parse(
            Buffer.from(contenido, "base64url").toString()
        );

        if (!datos.exp || datos.exp < Date.now()) {
            return null;
        }

        return datos;
    } catch {
        return null;
    }
}

module.exports = {
    obtenerSecreto,
    crearHash,
    verificarPassword,
    crearToken,
    leerToken
};
