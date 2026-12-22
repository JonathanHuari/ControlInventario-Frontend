// Reporte del día o del mes (HU36, CDI-54): arma la hoja A4 sin tocar la pantalla
// (se prueba en test/). Los datos vienen de GET /api/reporte?periodo=dia|mes.

import { soles, textoHora } from "./panel-logica.js";

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio",
    "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const NOMBRES_MEDIO = { EFECTIVO: "Efectivo", YAPE: "Yape", PLIN: "Plin", TARJETA: "Tarjeta", FIADO: "Fiado" };

const escHtml = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// "2026-12-22" -> "martes 22 de diciembre de 2026"
export function textoFecha(f, conDia = true) {
    const [a, m, d] = f.slice(0, 10).split("-").map(Number);
    const dia = DIAS[new Date(Date.UTC(a, m - 1, d, 12)).getUTCDay()];
    return `${conDia ? dia + " " : ""}${d} de ${MESES[m - 1]} de ${a}`;
}

// "2026-12-22 15:04:00" -> "22/12/2026, 3:04 p. m."
export function textoMomento(f) {
    const [fecha, hora] = f.split(" ");
    const [a, m, d] = fecha.split("-");
    const [h, mi] = hora.split(":").map(Number);
    const hora12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
    const sufijo = h === 12 && mi === 0 ? "m." : h < 12 ? "a. m." : "p. m.";
    return `${d}/${m}/${a}, ${hora12}:${String(mi).padStart(2, "0")} ${sufijo}`;
}

export function tituloPeriodo(r) {
    if (r.periodo === "mes") {
        const [a, m] = r.desde.split("-").map(Number);
        const hasta = Number(r.hasta.slice(8, 10));
        const mes = MESES[m - 1];
        return {
            titulo: `Reporte del mes: ${mes[0].toUpperCase() + mes.slice(1)} ${a}`,
            rango: hasta === 1 ? `Del 1 de ${mes}, hasta las ${textoMomento(r.hasta).split(", ")[1]}` : `Del 1 al ${hasta} de ${mes} de ${a}`
        };
    }
    const fecha = textoFecha(r.desde);
    return {
        titulo: "Reporte del día",
        rango: fecha[0].toUpperCase() + fecha.slice(1) + `, hasta las ${textoMomento(r.hasta).split(", ")[1]}`
    };
}

// Medios de pago con su caja: lo vendido, lo que abonaron los que deben y lo que entró.
// El fiado se vende pero no entra a la caja.
export function filasPago(r) {
    const filas = ["EFECTIVO", "YAPE", "PLIN", "TARJETA", "FIADO"].map(medio => {
        const venta = r.pagos.find(p => p.medio === medio);
        const abono = r.abonos.find(a => a.medio === medio);
        const enCaja = r.caja.medios.find(c => c.medio === medio);
        return {
            medio,
            nombre: NOMBRES_MEDIO[medio],
            ventas: venta?.ventas || 0,
            vendido: venta?.monto || 0,
            abonos: abono?.monto || 0,
            entro: medio === "FIADO" ? null : (enCaja?.total || 0)
        };
    });
    // Medios que no se usaron no ocupan espacio; efectivo siempre se muestra
    return filas.filter(f => f.medio === "EFECTIVO" || f.ventas || f.abonos);
}

const tabla = (cabeza, filas, pie = "") => `
    <table>
        <thead><tr>${cabeza.map(c => `<th${c.num ? ' class="num"' : ""}>${escHtml(c.t)}</th>`).join("")}</tr></thead>
        <tbody>${filas}</tbody>
        ${pie ? `<tfoot>${pie}</tfoot>` : ""}
    </table>`;

const vacio = (cols, texto) => `<tr><td colspan="${cols}" class="vacio">${escHtml(texto)}</td></tr>`;

export function htmlReporte(r, negocio = "ControlInventario") {
    const { titulo, rango } = tituloPeriodo(r);
    const pagos = filasPago(r);

    const resumen = `
        <div class="rpt-resumen">
            <div><span>Vendiste</span><strong>${soles(r.venta)}</strong></div>
            <div><span>Te quedó (ganancia)</span><strong>${soles(r.ganancia)}</strong></div>
            <div><span>Ventas</span><strong>${r.tickets}</strong></div>
            <div><span>Ticket promedio</span><strong>${soles(r.ticket_promedio)}</strong></div>
        </div>`;

    const caja = tabla(
        [{ t: "Medio de pago" }, { t: "N.º ventas", num: 1 }, { t: "Vendido", num: 1 }, { t: "Abonos de fiado", num: 1 }, { t: "Entró a caja", num: 1 }],
        pagos.map(f => `<tr>
            <td>${escHtml(f.nombre)}</td>
            <td class="num">${f.ventas}</td>
            <td class="num">${soles(f.vendido)}</td>
            <td class="num">${f.medio === "FIADO" ? "—" : soles(f.abonos)}</td>
            <td class="num">${f.entro === null ? "Por cobrar" : soles(f.entro)}</td>
        </tr>`).join(""),
        `<tr><td>Total</td><td class="num">${r.tickets}</td><td class="num">${soles(r.venta)}</td>
            <td class="num">${soles(r.abonos.reduce((s, a) => s + a.monto, 0))}</td><td class="num">${soles(r.caja.entro)}</td></tr>`
    );

    const top = tabla(
        [{ t: "#" }, { t: "Producto" }, { t: "Código" }, { t: "Unidades", num: 1 }, { t: "Venta", num: 1 }, { t: "Ganancia", num: 1 }],
        r.productos.length
            ? r.productos.map((p, i) => `<tr>
                <td>${i + 1}</td><td>${escHtml(p.nombre)}</td><td class="codigo">${escHtml(p.codigo)}</td>
                <td class="num">${p.unidades}</td><td class="num">${soles(p.venta)}</td>
                <td class="num${p.ganancia < 0 ? " negativo" : ""}">${soles(p.ganancia)}</td></tr>`).join("")
            : vacio(6, "No hubo ventas en este período.")
    );

    const porTiempo = tabla(
        [{ t: r.periodo === "dia" ? "Hora" : "Día" }, { t: "N.º ventas", num: 1 }, { t: "Venta", num: 1 }],
        r.serie.length
            ? r.serie.map(s => `<tr>
                <td>${escHtml(r.periodo === "dia" ? textoHora(s.clave) : textoFecha(s.clave).replace(/ de \d{4}$/, ""))}</td>
                <td class="num">${s.tickets}</td><td class="num">${soles(s.venta)}</td></tr>`).join("")
            : vacio(3, "No hubo ventas en este período.")
    );

    const bajos = tabla(
        [{ t: "Producto" }, { t: "Código" }, { t: "Stock", num: 1 }, { t: "Mínimo", num: 1 }, { t: "Proveedor" }],
        r.bajo_minimo.length
            ? r.bajo_minimo.map(p => `<tr>
                <td>${escHtml(p.nombre)}</td><td class="codigo">${escHtml(p.codigo)}</td>
                <td class="num${p.stock <= 0 ? " negativo" : ""}">${p.stock}</td><td class="num">${p.minimo}</td>
                <td>${escHtml(p.proveedor || "Sin proveedor")}</td></tr>`).join("")
            : vacio(5, "Ningún producto está bajo el mínimo.")
    );

    return `
        <header class="rpt-cabeza">
            <div><p class="rpt-negocio">${escHtml(negocio)}</p><h1>${escHtml(titulo)}</h1><p>${escHtml(rango)}</p></div>
            <p class="rpt-generado">Generado el ${escHtml(textoMomento(r.hasta))}<br>Hora de Lima</p>
        </header>
        ${resumen}
        <section><h2>Ventas por medio de pago y caja</h2>${caja}
            <p class="rpt-nota">Entró a caja = lo cobrado en ventas más los abonos de quienes deben.
            ${r.caja.fiado > 0 ? `Quedó por cobrar al fiado ${soles(r.caja.fiado)}. ` : ""}En efectivo deberías tener ${soles(r.caja.efectivo)} más el sencillo con el que abriste.</p>
        </section>
        <section><h2>Lo más vendido</h2>${top}</section>
        <section><h2>Productos bajo el mínimo (${r.bajo_minimo.length})</h2>${bajos}</section>
        <section><h2>${r.periodo === "dia" ? "Ventas por hora" : "Ventas por día"}</h2>${porTiempo}</section>
        <footer class="rpt-pie">Reporte generado con ${escHtml(negocio)}. Los montos están en soles.</footer>`;
}
