// Fase 4 (Jira E08) · Clientes y fiado: cálculos sin pantalla, para poder probarlos.

const redondear = n => Math.round((Number(n) || 0) * 100) / 100;

export const soles = n => "S/ " + redondear(n).toFixed(2);

export function primerNombre(nombre) {
    return String(nombre || "").trim().split(/\s+/)[0] || "";
}

// "Carmen Quispe" -> "CQ"; "Don Lucho" -> "DL"
export function iniciales(nombre) {
    return String(nombre || "")
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map(p => p[0].toUpperCase())
        .join("") || "?";
}

export function textoHace(dias) {
    if (dias === null || dias === undefined) {
        return "";
    }
    return dias === 0 ? "hoy" : dias === 1 ? "ayer" : `hace ${dias} días`;
}

// Etiqueta por antigüedad de la deuda: al día, de 7 a 15 días y más de 15 (HU39)
export function etiquetaDeuda(cliente) {
    if (!(cliente?.saldo > 0)) {
        return { texto: "al día", clase: "ok" };
    }

    const d = Number(cliente.dias_deuda) || 0;

    if (d > 15) {
        return { texto: `${d} días`, clase: "vieja" };
    }

    if (d >= 7) {
        return { texto: `${d} días`, clase: "media" };
    }

    return { texto: d === 0 ? "de hoy" : `${d} ${d === 1 ? "día" : "días"}`, clase: "nueva" };
}

export const deudaVieja = c => c?.saldo > 0 && Number(c.dias_deuda) > 15;

// Cómo queda la cuenta con la compra que se va a fiar (HU38)
export function estadoTope(saldo, tope, compra) {
    const antes = redondear(saldo);
    const despues = redondear(antes + Number(compra || 0));
    const conTope = tope !== null && tope !== undefined && Number(tope) > 0;
    const pasa = conTope && despues > Number(tope) + 0.005;
    const escala = Math.max(conTope ? Number(tope) : despues, despues) || 1;

    return {
        antes,
        despues,
        conTope,
        pasa,
        exceso: pasa ? redondear(despues - Number(tope)) : 0,
        pctAntes: Math.round(100 * antes / escala),
        pctCompra: Math.max(0, Math.min(100, Math.round(100 * despues / escala)) - Math.round(100 * antes / escala))
    };
}

// Botones de pago a cuenta: Todo y montos redondos menores a lo que debe
export function montosAbono(saldo) {
    const s = redondear(saldo);

    if (!(s > 0)) {
        return [];
    }

    return [{ valor: s, texto: "Todo" }, ...[50, 20, 10, 5]
        .filter(v => v < s)
        .slice(0, 3)
        .map(v => ({ valor: v, texto: "S/ " + v }))];
}

// Subir o bajar el pago de a S/ 1, sin pasar de lo que debe
export function pasoAbono(monto, delta, saldo) {
    const s = redondear(saldo);
    const minimo = Math.min(1, s);
    return redondear(Math.min(s, Math.max(minimo, redondear(monto) + delta)));
}

export const TONOS = [
    ["amable", "Amable"],
    ["corto", "Corto"],
    ["yape", "Con Yape"]
];

// Mensaje del recordatorio (HU39). Sin datos del negocio: lo envía el bodeguero desde su WhatsApp.
export function mensajeRecordatorio(cliente, tono = "amable") {
    const nombre = primerNombre(cliente.nombre);
    const monto = soles(cliente.saldo);
    const hace = textoHace(cliente.dias_deuda);

    if (tono === "corto") {
        return `Hola, ${nombre}. Tu cuenta en la bodega es de ${monto}. Gracias.`;
    }

    if (tono === "yape") {
        return `Hola, ${nombre}. Tu cuenta en la bodega es de ${monto}. Si te queda más fácil, puedes pagarla por Yape a este número. ¡Gracias!`;
    }

    return `Hola, ${nombre}. Te recuerdo con cariño que tienes una cuenta de ${monto} en la bodega` +
        (hace && hace !== "hoy" ? `, desde ${hace}` : "") +
        ". Puedes pagarla cuando pases por la tienda. ¡Gracias!";
}

export const TOPES = [30, 50, 100, 200];

// Une cargos, abonos y compras pagadas en una sola línea de tiempo, lo más nuevo arriba
export function lineaDeTiempo(detalle) {
    const movs = (Array.isArray(detalle?.movimientos) ? detalle.movimientos : []).map(m => ({
        clase: m.tipo === "CARGO" ? "cargo" : "abono",
        titulo: m.tipo === "CARGO" ? (m.productos || "Compra al fiado") : `Pago${m.medio_pago ? " con " + nombreMedio(m.medio_pago) : ""}`,
        detalle: m.tipo === "CARGO" ? "Fiado" : "Pago a cuenta",
        monto: (m.tipo === "CARGO" ? "+ " : "− ") + soles(m.monto),
        fecha: m.created_at
    }));

    const pagadas = (Array.isArray(detalle?.compras) ? detalle.compras : [])
        .filter(v => v.medio_pago !== "FIADO")
        .map(v => ({
            clase: "pagada",
            titulo: v.productos || "Compra",
            detalle: `Pagó con ${nombreMedio(v.medio_pago)}`,
            monto: soles(v.total),
            fecha: v.created_at
        }));

    return [...movs, ...pagadas].sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
}

export function nombreMedio(medio) {
    return { EFECTIVO: "efectivo", YAPE: "Yape", PLIN: "Plin", TARJETA: "tarjeta", FIADO: "fiado" }[medio] || String(medio || "").toLowerCase();
}

// "22 dic" en hora de Lima
export function fechaCorta(iso) {
    const ms = Date.parse(iso);

    if (!Number.isFinite(ms)) {
        return "";
    }

    const d = new Date(ms - 5 * 60 * 60 * 1000);
    const meses = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "set", "oct", "nov", "dic"];
    return `${d.getUTCDate()} ${meses[d.getUTCMonth()]}`;
}

// Total de lo que deben y cuántos pasan los 15 días
export function resumenCuaderno(clientes) {
    const conDeuda = clientes.filter(c => c.saldo > 0);

    return {
        total: redondear(conDeuda.reduce((s, c) => s + c.saldo, 0)),
        deudores: conDeuda.length,
        viejos: conDeuda.filter(deudaVieja).length
    };
}
