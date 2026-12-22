// Crea un usuario desde la terminal (sirve para el primer administrador).
//   node crear-usuario.js <usuario> <contraseña> <admin|cajero> "<nombre>"
require("dotenv").config();

const { createClient } = require("@libsql/client");
const { crearHash } = require("./auth");

async function main() {
    const [usuario, password, rol, ...resto] = process.argv.slice(2);
    const nombre = resto.join(" ").trim() || usuario;

    if (!usuario || !password || !["admin", "cajero"].includes(rol)) {
        console.error(
            'Uso: node crear-usuario.js <usuario> <contraseña> <admin|cajero> "<nombre>"'
        );
        process.exitCode = 1;
        return;
    }

    if (password.length < 8) {
        console.error("La contraseña debe tener al menos 8 caracteres.");
        process.exitCode = 1;
        return;
    }

    const db = createClient({
        url: process.env.TURSO_DATABASE_URL,
        authToken: process.env.TURSO_AUTH_TOKEN
    });

    try {
        await db.execute({
            sql: `INSERT INTO usuarios (usuario, nombre, password_hash, rol)
                  VALUES (?, ?, ?, ?)`,
            args: [
                usuario.trim().toLowerCase(),
                nombre,
                crearHash(password),
                rol
            ]
        });

        console.log(`Usuario "${usuario}" creado con rol ${rol}.`);
    } catch (error) {
        console.error("No se pudo crear el usuario:", error.message);
        process.exitCode = 1;
    } finally {
        db.close();
    }
}

main();
