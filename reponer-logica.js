// Fase 3 · Reponer: cuánto pedir y cómo armar el pedido por WhatsApp.
// Lógica sin pantalla ni red, para probarla con `node --test` y usarla en reponer.js.

// Máximo para reponer: el que se configuró o, si no hay, el doble del mínimo.
// (Con el triple la orden salía demasiado llena; el doble deja margen sin exagerar.)
export function maximoDe(producto) {
    const max = Number(producto.max);

    if (Number.isInteger(max) && max > Number(producto.min || 0)) {
        return max;
    }

    return Math.max(Number(producto.min || 0) * 2, 1);
}

// De cuánto en cuánto se pide: el múltiplo configurado o, si no hay,
// las unidades de la caja más chica registrada en el escáner. Si nada, 1.
export function multiploDe(producto, empaques = []) {
    const propio = Number(producto.multiple);

    if (Number.isInteger(propio) && propio > 0) {
        return propio;
    }

    const cajas = empaques
        .filter(e => Number(e.producto_id) === Number(producto.id))
        .map(e => Number(e.unidades))
        .filter(u => Number.isInteger(u) && u > 1);

    return cajas.length ? Math.min(...cajas) : 1;
}

// HU27: lo que falta para llegar al máximo, redondeado hacia arriba al múltiplo.
// Ejemplo de Jira: mínimo 10, máximo 40, múltiplo 12, stock 8 -> 36.
export function sugerido(producto, empaques = []) {
    const m = multiploDe(producto, empaques);
    const falta = maximoDe(producto) - Math.max(Number(producto.stock || 0), 0);

    return Math.max(Math.ceil(Math.max(falta, 1) / m) * m, m);
}

// Subir o bajar de a un múltiplo, sin bajar de un múltiplo.
export function pasoCantidad(cantidad, multiplo, delta) {
    const m = Math.max(Number(multiplo) || 1, 1);
    const base = Math.ceil(Math.max(Number(cantidad) || 0, 0) / m) * m;

    return Math.max(base + delta * m, m);
}

// Cantidades para elegir con un toque en la orden de compra:
// con caja, de 1 a 6 cajas; sin caja, cantidades redondas. Siempre incluye la sugerida.
export function cantidadesRapidas(multiplo, sugerida) {
    const m = Math.max(Number(multiplo) || 1, 1);
    const base = m > 1 ? [1, 2, 3, 4, 5, 6].map(k => k * m) : [1, 2, 3, 5, 6, 10, 12, 20, 24, 50];

    return [...new Set([...base, Number(sugerida) || m])]
        .filter(n => n > 0)
        .sort((a, b) => a - b);
}

// "2 cajas (24 und)" cuando cuadra con la caja; si no, "24 und".
export function textoCantidad(cantidad, multiplo) {
    const m = Number(multiplo) || 1;

    if (m > 1 && cantidad % m === 0) {
        const cajas = cantidad / m;
        return `${cajas} ${cajas === 1 ? "caja" : "cajas"} (${cantidad} und)`;
    }

    return `${cantidad} und`;
}

// WhatsApp en formato internacional, solo dígitos.
// Un celular peruano de 9 dígitos (empieza con 9) recibe el 51 delante.
export function normalizarWhatsapp(numero) {
    let digitos = String(numero ?? "").replace(/\D/g, "");

    if (digitos.startsWith("00")) {
        digitos = digitos.slice(2);
    }

    if (/^9\d{8}$/.test(digitos)) {
        digitos = "51" + digitos;
    }

    return /^\d{10,15}$/.test(digitos) ? digitos : null;
}

// El texto que llega al proveedor. items: [{ nombre, cantidad, multiplo }]
export function mensajePedido(proveedor, items) {
    const lineas = items.map(i => `• ${textoCantidad(i.cantidad, i.multiplo)} de ${i.nombre}`);

    return [
        `Hola, ${proveedor}. Quisiera hacer este pedido:`,
        ...lineas,
        "¿Me confirma el día de entrega? Gracias."
    ].join("\n");
}

// Enlace que abre el chat del proveedor con el texto ya escrito (sin API de pago).
export function enlaceWhatsapp(numero, texto) {
    const n = normalizarWhatsapp(numero);

    return n ? `https://wa.me/${n}?text=${encodeURIComponent(texto)}` : null;
}

// Lo que falta en un pedido recibido. lineas: [{ producto_id, cantidad, recibido }]
export function faltantes(lineas) {
    return lineas
        .map(l => ({ ...l, falta: Number(l.cantidad) - Number(l.recibido || 0) }))
        .filter(l => l.falta > 0);
}

// Días de entrega guardados como "L,X,V" -> "lunes, miércoles y viernes"
const DIAS = { L: "lunes", M: "martes", X: "miércoles", J: "jueves", V: "viernes", S: "sábado", D: "domingo" };

export function textoDias(dias) {
    const nombres = String(dias || "").split(",").map(d => DIAS[d.trim()]).filter(Boolean);

    if (nombres.length === 0) {
        return "";
    }

    return nombres.length === 1
        ? nombres[0]
        : nombres.slice(0, -1).join(", ") + " y " + nombres[nombres.length - 1];
}

export const CLAVES_DIAS = Object.keys(DIAS);

// ---------------------------------------------------------------
// Historial de pedidos
// ---------------------------------------------------------------

export const ESTADOS_PEDIDO = {
    BORRADOR: "Borrador",
    ENVIADO: "Enviado",
    RECIBIDO: "Recibido",
    CANCELADO: "Cancelado"
};

// Fecha que importa de cada pedido: cuándo llegó, si no cuándo se envió, si no cuándo se armó.
export const fechaDePedido = p => p.recibido_at || p.enviado_at || p.created_at;

// Cuántos productos y unidades tiene, y cuántas faltaron al recibirlo.
export function resumenPedido(p) {
    const items = p.items || [];
    const unidades = items.reduce((s, i) => s + Number(i.cantidad || 0), 0);
    const recibido = p.estado === "RECIBIDO";
    const llegaron = recibido ? items.reduce((s, i) => s + Number(i.recibido || 0), 0) : 0;

    return {
        productos: items.length,
        unidades,
        llegaron,
        faltan: recibido ? items.reduce((s, i) => s + Math.max(Number(i.cantidad) - Number(i.recibido || 0), 0), 0) : 0
    };
}

const claveDia = (fecha, zona) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: zona, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(fecha));

// "Hoy", "Ayer" o "lun 21 dic" en la hora de la bodega.
export function etiquetaDia(fecha, ahora = new Date(), zona = undefined) {
    const dia = claveDia(fecha, zona);

    if (dia === claveDia(ahora, zona)) {
        return "Hoy";
    }

    if (dia === claveDia(new Date(new Date(ahora).getTime() - 86400000), zona)) {
        return "Ayer";
    }

    return new Intl.DateTimeFormat("es-PE", { timeZone: zona, weekday: "short", day: "numeric", month: "short" })
        .format(new Date(fecha))
        .replace(/[.,]/g, "");
}

// Agrupa los pedidos por día (el más reciente primero), con filtros opcionales.
export function historial(pedidos, { estado = null, proveedorId = null, ahora = new Date(), zona = undefined } = {}) {
    const lista = pedidos
        .filter(p => !estado || p.estado === estado)
        .filter(p => !proveedorId || Number(p.proveedor_id) === Number(proveedorId))
        .sort((a, b) => new Date(fechaDePedido(b)) - new Date(fechaDePedido(a)));

    const grupos = [];

    for (const p of lista) {
        const etiqueta = etiquetaDia(fechaDePedido(p), ahora, zona);
        const ultimo = grupos[grupos.length - 1];

        if (ultimo && ultimo.etiqueta === etiqueta) {
            ultimo.pedidos.push(p);
        } else {
            grupos.push({ etiqueta, pedidos: [p] });
        }
    }

    return grupos;
}
