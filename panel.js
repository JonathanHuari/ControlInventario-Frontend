// Fase 4 · Entender: "Tu bodega", el panel para ver cómo va el negocio de un vistazo.
// Se carga como módulo después de app.js y usa sus globales (api, esc, orders, toast).
// Se ve en dos lugares con los mismos datos: como panel principal (#dashboard) y,
// desde el escáner, a pantalla completa al tocar el monto de Hoy (#pn).
//
// Rápido a propósito: cada período (Hoy, 7 días, 30 días) se pide UNA vez con
// GET /api/panel?dias=N, que ya viene sumado. Cambiar de período muestra al instante
// lo que ya se tenía y lo actualiza por detrás solo si tiene más de un minuto.

import {
    soles, tituloVenta, textoComparacion, barrasPrincipales, masVendidos,
    partesPago, colorDias, textoDias, textoRitmo, mapaDeCalor
} from "./panel-logica.js";

const el = id => document.getElementById(id);
const FRESCO_MS = 60 * 1000;

const pn = {
    dias: 1,
    orden: "venta",
    cache: new Map(),   // dias -> { datos, en }
    pidiendo: new Map(), // dias -> promesa en curso (no se piden dos veces)
    error: null
};

// ---------------------------------------------------------------
// Datos
// ---------------------------------------------------------------

function pedir(dias) {
    if (pn.pidiendo.has(dias)) {
        return pn.pidiendo.get(dias);
    }

    const promesa = api(`/panel?dias=${dias}`)
        .then(datos => {
            pn.cache.set(dias, { datos, en: Date.now() });
            pn.error = null;
        })
        .catch(e => {
            pn.error = e.message || "No se pudo cargar el panel";
        })
        .finally(() => {
            pn.pidiendo.delete(dias);
            if (dias === pn.dias) {
                pintar();
            }
        });

    pn.pidiendo.set(dias, promesa);
    return promesa;
}

function asegurar(dias) {
    const c = pn.cache.get(dias);
    if (!c || Date.now() - c.en > FRESCO_MS) {
        pedir(dias);
    }
}

// Los dos lugares donde se pinta el panel
const VISTAS = [
    { raiz: () => el("pn"), cuerpo: () => el("pncuerpo"), periodos: () => el("pnperiodos") },
    { raiz: () => el("dashboard"), cuerpo: () => el("pnfijocuerpo"), periodos: () => el("pnfijoperiodos") }
];
const visible = v => !v.raiz().classList.contains("hidden");
const algunaVisible = () => VISTAS.some(visible);

const enPedido = id => (typeof orders !== "undefined" ? orders : [])
    .some(o => o.estado === "BORRADOR" && o.items.some(i => i.producto_id === id));

// ---------------------------------------------------------------
// Pantalla
// ---------------------------------------------------------------

function abrir() {
    el("pn").classList.remove("hidden");
    document.documentElement.classList.add("pn-abierta");
    mostrar();
}

function cerrar() {
    el("pn").classList.add("hidden");
    document.documentElement.classList.remove("pn-abierta");
}

function pintarPeriodos(v) {
    v.periodos().querySelectorAll("button").forEach(b => {
        const activo = Number(b.dataset.dias) === pn.dias;
        b.classList.toggle("activo", activo);
        b.setAttribute("aria-pressed", activo ? "true" : "false");
    });
}

function htmlHero(p) {
    const { barras, eje } = barrasPrincipales(p);

    return `
        <section class="pn-hero">
            <span class="pn-hero-titulo">${tituloVenta(p.dias)}</span>
            <strong class="pn-hero-monto">${soles(p.venta)}</strong>
            <div class="pn-hero-fila">
                <span class="pn-ganancia">Te quedó ${soles(p.ganancia)}</span>
                <span class="pn-compara">${esc(textoComparacion(p))}</span>
            </div>
            <div class="pn-barras" role="img" aria-label="Ventas por ${p.dias === 1 ? "hora" : "día"}">
                ${barras.map(b => `<span class="${b.futuro ? "futuro" : ""}${b.ultima ? " ultima" : ""}" style="height: ${b.alto}%" title="${esc(b.titulo)}"></span>`).join("")}
            </div>
            <div class="pn-eje"><span>${esc(eje[0])}</span><span>${esc(eje[1])}</span></div>
        </section>`;
}

function htmlTarjetas(p) {
    const t = p.tarjetas;
    const ventas = p.tickets === 1 ? "1 venta" : `${p.tickets} ventas`;

    return `
        <section class="pn-tarjetas">
            <button type="button" class="pn-tarjeta" data-pn-ir="pagos">
                <span>Ventas</span><strong>${ventas}</strong>
                <small>${p.tickets ? `Cada cliente deja ${soles(p.ticket_promedio)}` : "Aún sin ventas"}</small>
            </button>
            <button type="button" class="pn-tarjeta" data-pn-ir="duermen">
                <span>Tu mercadería vale</span><strong>${soles(t.inventario_costo)}</strong>
                <small>a precio de costo</small>
            </button>
            <button type="button" class="pn-tarjeta" data-pn-reponer="faltan">
                <span>Bajo el mínimo</span><strong class="${t.bajo_minimo ? "naranja" : ""}">${t.bajo_minimo}</strong>
                <small>${t.bajo_minimo === 1 ? "producto por pedir" : "productos por pedir"}</small>
            </button>
            <button type="button" class="pn-tarjeta" data-pn-reponer="ordenes">
                <span>Pedidos en camino</span><strong>${t.pedidos_en_camino}</strong>
                <small>${t.pedidos_en_camino ? "por recibir" : "ninguno enviado"}</small>
            </button>
        </section>`;
}

function htmlTop(p) {
    const lista = masVendidos(p.productos, pn.orden);
    const cuerpo = lista.length
        ? lista.map(x => `
            <div class="pn-top">
                <div class="pn-top-fila"><b>${esc(x.nombre)}</b><span>${esc(x.dato)}</span></div>
                <div class="pn-pista" aria-hidden="true"><span class="${pn.orden === "venta" ? "lima" : "naranja"}" style="width: ${x.ancho}%"></span></div>
            </div>`).join("")
        : `<p class="pn-vacio">Aún no hay ventas en este período.</p>`;

    return `
        <section class="pn-bloque">
            <div class="pn-cabeza">
                <h3>Lo que más se vende</h3>
                <button type="button" class="pn-chip" data-pn-orden>${pn.orden === "venta" ? "Por ventas" : "Por ganancia"}</button>
            </div>
            ${cuerpo}
        </section>`;
}

function htmlPagos(p) {
    const partes = partesPago(p.pagos);
    const cuerpo = partes.length
        ? `<div class="pn-apilada" role="img" aria-label="${esc(partes.map(x => `${x.nombre} ${x.porcentaje}%`).join(", "))}">
               ${partes.map(x => `<span class="${esc(x.clase)}" style="flex: ${x.monto}"></span>`).join("")}
           </div>
           <div class="pn-leyenda">
               ${partes.map(x => `<span><i class="${esc(x.clase)}" aria-hidden="true"></i>${esc(x.nombre)} <b>${soles(x.monto)}</b></span>`).join("")}
           </div>`
        : `<p class="pn-vacio">Cuando cobres, aquí verás cuánto entró en efectivo, Yape o Plin.</p>`;

    return `<section class="pn-bloque" data-pn-seccion="pagos"><h3>Cómo te pagaron</h3>${cuerpo}</section>`;
}

function htmlAcaba(p) {
    const cuerpo = p.cobertura.length
        ? p.cobertura.map(c => {
            const d = textoDias(c.dias);
            const accion = enPedido(c.id)
                ? `<span class="pn-puesto">En el pedido</span>`
                : `<button type="button" class="pn-pedir" data-pedir-alerta="${c.id}">+ Pedido</button>`;
            return `
                <div class="pn-acaba">
                    <div class="pn-dias ${colorDias(c.dias)}"><strong>${d.numero}</strong><span>${d.unidad}</span></div>
                    <div class="pn-nombre"><b>${esc(c.nombre)}</b><small>Quedan ${c.stock} · vendes ${textoRitmo(c.ritmo)} al día</small></div>
                    ${accion}
                </div>`;
        }).join("")
        : `<p class="pn-vacio">Cuando tengas ventas te diré cuántos días te dura cada producto.</p>`;

    return `
        <section class="pn-bloque" data-pn-seccion="acaba">
            <h3>Se te acaba pronto</h3>
            <p class="pn-nota">Días que te dura, al ritmo de venta de los últimos 30 días</p>
            ${cuerpo}
        </section>`;
}

function htmlDuermen(p) {
    const d = p.dormidos;
    let cuerpo;

    if (!d.listo) {
        cuerpo = `<p class="pn-vacio">Cuando tengas 2 semanas vendiendo con la app te diré qué productos no se mueven.</p>`;
    } else if (!d.productos.length) {
        cuerpo = `<p class="pn-vacio">Todo se está moviendo: nada lleva 2 semanas sin venderse.</p>`;
    } else {
        cuerpo = `
            <p class="pn-texto">Tienes <b class="naranja">${soles(d.parado)}</b> parados en productos que no se venden hace 2 semanas.</p>
            ${d.productos.map(x => `<div class="pn-dormido"><b>${esc(x.nombre)}</b><span>${x.stock} u · ${soles(x.parado)}</span></div>`).join("")}`;
    }

    return `<section class="pn-bloque" data-pn-seccion="duermen"><h3>Duermen en el estante</h3>${cuerpo}</section>`;
}

function htmlCalor(p) {
    const m = mapaDeCalor(p.calor);

    return `
        <section class="pn-bloque">
            <h3>Tus horas fuertes</h3>
            <p class="pn-nota">Últimos 30 días. Más verde, más ventas.</p>
            <div class="pn-calor" aria-hidden="true">
                ${m.filas.map(f => `<div><span>${f.letra}</span>${f.celdas.map(c => `<i style="opacity: ${c.intensidad}"></i>`).join("")}</div>`).join("")}
            </div>
            <div class="pn-eje claro"><span>${esc(textoHoraCorta(m.desde))}</span><span>${esc(textoHoraCorta(m.hasta))}</span></div>
            ${m.pico ? `<p class="pn-texto">${esc(m.pico)}</p>` : `<p class="pn-vacio">Aquí verás a qué hora vendes más.</p>`}
        </section>`;
}

// HU36: el reporte para imprimir o guardar en PDF (lo atiende reporte.js)
function htmlReporteBoton() {
    return `
        <section class="pn-bloque">
            <h3>Reporte para imprimir</h3>
            <p class="pn-nota">Ventas por medio de pago, caja, lo más vendido y lo que está bajo el mínimo, en una hoja A4. Puedes imprimirlo o guardarlo como PDF.</p>
            <div class="pn-reporte-botones">
                <button type="button" class="pn-pedir" data-reporte="dia">Del día</button>
                <button type="button" class="pn-pedir claro" data-reporte="mes">Del mes</button>
            </div>
        </section>`;
}

const textoHoraCorta = h => (h === 12 ? "12 m." : h < 12 ? `${h} a. m.` : `${h - 12} p. m.`);

function pintar() {
    VISTAS.filter(visible).forEach(pintarEn);
}

function pintarEn(v) {
    pintarPeriodos(v);
    const cuerpo = v.cuerpo();
    const c = pn.cache.get(pn.dias);

    if (!c) {
        cuerpo.innerHTML = pn.error && !pn.pidiendo.has(pn.dias)
            ? `<div class="pn-error"><p>${esc(pn.error)}</p><button type="button" class="pn-pedir" data-pn-reintentar>Intentar de nuevo</button></div>`
            : `<section class="pn-hero cargando" aria-busy="true"><span class="pn-hero-titulo">Sumando tus ventas…</span><strong class="pn-hero-monto">S/ …</strong></section>`;
        return;
    }

    const p = c.datos;
    const arriba = cuerpo.scrollTop;
    cuerpo.innerHTML =
        htmlHero(p) + htmlTarjetas(p) + htmlTop(p) + htmlPagos(p) +
        htmlAcaba(p) + htmlDuermen(p) + htmlCalor(p) + htmlReporteBoton();
    cuerpo.scrollTop = arriba;
}

function mostrar() {
    pintar();
    asegurar(pn.dias);
}

// ---------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------

el("pnvolver").onclick = cerrar;

function alElegirPeriodo(e) {
    const b = e.target.closest("button[data-dias]");
    if (!b) return;
    pn.dias = Number(b.dataset.dias);
    mostrar();
}

function alTocarCuerpo(e) {
    const ir = e.target.closest("[data-pn-ir]");
    if (ir) {
        const suave = !matchMedia("(prefers-reduced-motion: reduce)").matches;
        e.currentTarget.querySelector(`[data-pn-seccion="${ir.dataset.pnIr}"]`)
            ?.scrollIntoView({ behavior: suave ? "smooth" : "auto", block: "start" });
        return;
    }

    const rep = e.target.closest("[data-pn-reponer]");
    if (rep) {
        document.dispatchEvent(new CustomEvent("ci:reponer", { detail: { vista: rep.dataset.pnReponer } }));
        return;
    }

    if (e.target.closest("[data-pn-orden]")) {
        pn.orden = pn.orden === "venta" ? "ganancia" : "venta";
        pintar();
        return;
    }

    if (e.target.closest("[data-pn-reintentar]")) {
        pedir(pn.dias);
        pintar();
    }
    // "+ Pedido" (data-pedir-alerta) lo atiende reponer.js: abre la orden con el producto
}

VISTAS.forEach(v => {
    v.periodos().addEventListener("click", alElegirPeriodo);
    v.cuerpo().addEventListener("click", alTocarCuerpo);
});

// Entrada a pantalla completa: el monto de Hoy en el escáner
document.addEventListener("click", e => {
    if (e.target.closest("[data-panel]")) {
        abrir();
    }
});

// Al entrar al panel principal se pinta y, si hace falta, se actualiza
document.addEventListener("ci:vista", e => {
    if (e.detail === "dashboard") {
        mostrar();
    }
});

// Después de vender, recibir o editar, lo guardado ya no está al día
document.addEventListener("ci:datos", () => {
    pn.cache.forEach(c => { c.en = 0; });
    if (algunaVisible()) {
        mostrar();
    }
});

// Al volver de la orden de compra, "+ Pedido" pasa a "En el pedido"
new MutationObserver(() => {
    if (el("rp").classList.contains("hidden") && algunaVisible()) {
        pintar();
    }
}).observe(el("rp"), { attributes: true, attributeFilter: ["class"] });

// La app abre en el panel principal en la computadora
if (visible(VISTAS[1])) {
    mostrar();
}
