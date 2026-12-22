// Reporte del día o del mes (HU36, CDI-54). Se genera desde el panel: el dueño elige
// "Del día" o "Del mes", la app pide GET /api/reporte una vez, arma la hoja A4 y abre
// la ventana de impresión, donde se puede imprimir o "Guardar como PDF".
// No usa librerías: la hoja se imprime con el CSS de reporte.css, así la app no pesa más.
// Se carga como módulo después de app.js y usa sus globales (api, toast).

import { htmlReporte } from "./reporte-logica.js";

let ocupado = false;

function hoja() {
    let h = document.getElementById("rpt");
    if (!h) {
        h = document.createElement("section");
        h.id = "rpt";
        h.className = "rpt";
        h.setAttribute("aria-hidden", "true");
        document.body.appendChild(h);
    }
    return h;
}

function terminar() {
    document.documentElement.classList.remove("imprimiendo");
}

async function generar(periodo, boton) {
    if (ocupado) return;
    ocupado = true;
    const texto = boton?.textContent;
    if (boton) {
        boton.disabled = true;
        boton.textContent = "Preparando…";
    }

    try {
        const datos = await api(`/reporte?periodo=${periodo}`);
        hoja().innerHTML = htmlReporte(datos);
        const titulo = document.title;
        // El nombre del PDF sale del título de la página
        document.title = `Reporte ${periodo === "mes" ? "del mes" : "del día"} ${datos.hasta.slice(0, 10)}`;
        document.documentElement.classList.add("imprimiendo");
        window.print();
        document.title = titulo;
    } catch (e) {
        toast("No se pudo preparar el reporte: " + (e.message || "intenta de nuevo"));
    } finally {
        ocupado = false;
        if (boton) {
            boton.disabled = false;
            boton.textContent = texto;
        }
    }
}

// Al cerrar la ventana de impresión la página vuelve a imprimirse normal.
// (En el iPhone print() no espera a que se cierre, por eso no se limpia antes.)
window.addEventListener("afterprint", terminar);

document.addEventListener("click", e => {
    const b = e.target.closest("[data-reporte]");
    if (b) {
        generar(b.dataset.reporte, b);
    }
});
