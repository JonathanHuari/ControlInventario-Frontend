require("dotenv").config();

const { createClient } = require("@libsql/client");

const db = createClient({
    url: process.env.TURSO_DATABASE_URL,
    authToken: process.env.TURSO_AUTH_TOKEN
});

async function probarConexion() {
    try {
        const resultado = await db.execute("SELECT 1 AS conectado");

        console.log("Conexión a Turso exitosa");
        console.log("Resultado:", resultado.rows[0].conectado);

    } catch (error) {
        console.error("Error al conectar con Turso:");
        console.error(error.message);

    } finally {
        db.close();
    }
}

probarConexion();