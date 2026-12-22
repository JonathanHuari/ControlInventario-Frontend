// Fase 4 · Entender: cálculos del panel sin tocar la pantalla (se prueban en test/).

export const soles = n => "S/ " + (Number(n) || 0).toFixed(2);

// 0..23 -> "6 a. m.", "12 m.", "7 p. m."
export function textoHora(h) {
    if (h === 0) return "12 a. m.";
    if (h === 12) return "12 m.";
    return h < 12 ? `${h} a. m.` : `${h - 12} p. m.`;
}

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const DIAS_PLURAL = ["domingos", "lunes", "martes", "miércoles", "jueves", "viernes", "sábados"];
const LETRAS = ["D", "L", "M", "M", "J", "V", "S"];

const diaDeFecha = f => new Date(f + "T12:00:00Z").getUTCDay();

export function tituloVenta(dias) {
    return dias === 1 ? "Hoy vendiste" : `En ${dias} días vendiste`;
}

// La frase bajo la venta: cómo va frente a antes
export function textoComparacion(p) {
    if (p.dias === 30) {
        return p.venta > 0 ? `Unos ${soles(p.promedio_diario)} por día` : "Todavía no hay ventas en estos 30 días";
    }

    const contra = p.dias === 1 ? `el ${p.dia_semana} pasado a esta hora` : "la semana anterior";
    const pct = p.comparacion?.porcentaje;

    if (pct === null || pct === undefined) {
        if (p.venta === 0) {
            return p.dias === 1 ? "Todavía no hay ventas hoy" : "Todavía no hay ventas esta semana";
        }
        return `Sin ventas registradas ${contra}`;
    }

    const flecha = pct >= 0 ? "▲" : "▼";
    return `${flecha} ${Math.abs(pct)}% vs. ${contra}`;
}

// Barras del gráfico principal, con su altura en % y el texto del eje
export function barrasPrincipales(p) {
    const lista = p.barras || [];
    const max = Math.max(0, ...lista.map(b => b.venta));

    const barras = lista.map((b, i) => ({
        alto: max > 0 ? Math.max(4, Math.round(100 * b.venta / max)) : 4,
        futuro: !!b.futuro,
        ultima: p.dias !== 1 && i === lista.length - 1,
        titulo: (p.dias === 1 ? textoHora(Number(b.clave)) : b.clave) + ": " + soles(b.venta)
    }));

    let eje = ["", ""];
    if (lista.length) {
        if (p.dias === 1) {
            eje = [textoHora(Number(lista[0].clave)), textoHora(Number(lista.at(-1).clave))];
        } else if (p.dias === 7) {
            const d = DIAS[diaDeFecha(lista[0].clave)];
            eje = [d[0].toUpperCase() + d.slice(1), "Hoy"];
        } else {
            eje = ["Hace 30 días", "Hoy"];
        }
    }

    return { barras, eje };
}

// Lo más vendido: por ventas o por ganancia, con el ancho de su barra
export function masVendidos(productos, criterio = "venta", n = 5) {
    const lista = (productos || [])
        .filter(x => x.unidades > 0)
        .slice()
        .sort((a, b) => b[criterio] - a[criterio])
        .slice(0, n);
    const max = Math.max(0, ...lista.map(x => x[criterio]));

    return lista.map(x => ({
        ...x,
        ancho: max > 0 ? Math.max(3, Math.round(100 * Math.max(0, x[criterio]) / max)) : 3,
        dato: criterio === "venta"
            ? `${x.unidades} u · ${soles(x.venta)}`
            : `te dejó ${soles(x.ganancia)}`
    }));
}

const NOMBRES_MEDIO = { EFECTIVO: "Efectivo", YAPE: "Yape", PLIN: "Plin", TARJETA: "Tarjeta" };

export function partesPago(pagos) {
    const total = (pagos || []).reduce((s, x) => s + x.monto, 0);
    return (pagos || []).filter(x => x.monto > 0).map(x => ({
        ...x,
        nombre: NOMBRES_MEDIO[x.medio] || x.medio,
        clase: String(x.medio).toLowerCase(),
        porcentaje: total > 0 ? Math.round(100 * x.monto / total) : 0
    }));
}

// Rojo: menos de 3 días; ámbar: 3 a 7; verde: más de 7 (HU34)
export function colorDias(dias) {
    if (dias < 3) return "rojo";
    if (dias <= 7) return "ambar";
    return "verde";
}

export function textoDias(dias) {
    if (dias < 1) return { numero: "<1", unidad: "día" };
    return { numero: String(dias), unidad: dias === 1 ? "día" : "días" };
}

export function textoRitmo(ritmo) {
    const r = Math.round(ritmo * 10) / 10;
    return String(r).replace(".", ",");
}

// Mapa de calor: filas de lunes a domingo, columnas de 7 a. m. a 9 p. m.
// (se amplía si hubo ventas antes o después)
export function mapaDeCalor(calor) {
    const m = calor?.matriz || Array.from({ length: 7 }, () => Array(24).fill(0));
    let desde = 7, hasta = 21;
    m.forEach(fila => fila.forEach((v, h) => {
        if (v > 0) {
            desde = Math.min(desde, h);
            hasta = Math.max(hasta, h);
        }
    }));

    const max = Math.max(0, ...m.flat());
    const filas = [1, 2, 3, 4, 5, 6, 0].map(d => ({
        letra: LETRAS[d],
        celdas: Array.from({ length: hasta - desde + 1 }, (_, k) => {
            const v = m[d][desde + k] || 0;
            return { valor: v, intensidad: max > 0 ? Math.round(100 * (0.08 + 0.92 * v / max)) / 100 : 0.08 };
        })
    }));

    const pico = calor?.pico && calor.pico.venta > 0
        ? `Tu momento más fuerte: los ${DIAS_PLURAL[calor.pico.dia]} ${[1, 13].includes(calor.pico.hora) ? "a la" : "a las"} ${textoHora(calor.pico.hora)}`
        : "";

    return { filas, desde, hasta, pico };
}
