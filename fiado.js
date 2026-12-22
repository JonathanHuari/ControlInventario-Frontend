// Fase 4 (Jira E08) · Clientes y fiado: el cuaderno de la bodega.
// Se carga como módulo después de app.js y usa sus globales (api, esc, toast).
//
// - En el cobro (pos.js) se elige a quién con un toque; "Fiado" aparece solo con cliente
//   y avisa si la compra pasa su tope (HU37, HU38).
// - El cuaderno (#fd) muestra cuánto te deben, quién debe hace más de 15 días y la ficha
//   de cada cliente con "Me pagó", "Recordar" y su historial (HU37 a HU39).
// - Recordar solo abre WhatsApp con el mensaje escrito: el bodeguero lo envía.

import {
    soles, iniciales, primerNombre, textoHace, etiquetaDeuda, deudaVieja, estadoTope,
    montosAbono, pasoAbono, mensajeRecordatorio, TONOS, TOPES, lineaDeTiempo, fechaCorta, resumenCuaderno
} from "./fiado-logica.js";
import { enlaceWhatsapp } from "./reponer-logica.js";

const el = id => document.getElementById(id);

const ICONO = {
    chat: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8.5 8.5 0 0 1-12.6 7.4L3 21l1.6-5.2A8.5 8.5 0 1 1 21 12z"/></svg>',
    menos: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>',
    mas: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'
};

const fd = {
    clientes: [],
    cargado: false,
    vista: "cuaderno",     // cuaderno | ficha | wa | cliente
    filtro: "todos",       // todos | viejos
    detalle: null,         // ficha abierta (GET /clientes/detalle)
    pago: null,            // { monto, medio } mientras se anota un pago
    tono: "amable",
    form: null,            // cliente en edición
    desdeCobro: false,     // el formulario se abrió desde el cobro: al guardar vuelve allí
    ocupado: false
};

// ---------------------------------------------------------------
// Datos
// ---------------------------------------------------------------

export async function recargarClientes() {
    try {
        fd.clientes = await api("/clientes");
        fd.cargado = true;
    } catch {
        // Si la API aún no tiene clientes, la venta sigue funcionando sin ellos
    }

    pintar();
    document.dispatchEvent(new Event("ci:clientes"));
}

export const clientePorId = id => fd.clientes.find(c => c.id === Number(id)) || null;

function usarCliente(c) {
    const i = fd.clientes.findIndex(x => x.id === c.id);
    if (i >= 0) {
        fd.clientes[i] = c;
    } else {
        fd.clientes.unshift(c);
    }
    document.dispatchEvent(new Event("ci:clientes"));
}

async function cargarDetalle(id) {
    try {
        fd.detalle = await api(`/clientes/detalle?id=${id}`);
        usarCliente(fd.detalle);
    } catch (error) {
        toast(error.message);
    }
    pintar();
}

// ---------------------------------------------------------------
// Para el cobro (pos.js)
// ---------------------------------------------------------------

export function htmlClientesCobro(seleccionado) {
    // Los que deben o compraron hace poco van primero (la API ya los ordena)
    const sel = clientePorId(seleccionado);
    const lista = [...(sel ? [sel] : []), ...fd.clientes.filter(c => c.id !== sel?.id)].slice(0, 12);

    return `
        <div class="fd-quien-arriba">
            <b>¿Para quién? <small>opcional</small></b>
            <button type="button" class="fd-enlace" data-fiado>Ver cuaderno</button>
        </div>
        <div class="fd-caritas" role="group" aria-label="Cliente de esta venta">
            <button type="button" data-cliente-ninguno aria-pressed="${!sel}">
                <span class="fd-cara${!sel ? " on" : ""}">—</span><small>Nadie</small>
            </button>
            ${lista.map(c => `
                <button type="button" data-cliente="${c.id}" aria-pressed="${c.id === sel?.id}" aria-label="${esc(c.nombre)}${c.saldo > 0 ? ", debe " + soles(c.saldo) : ""}">
                    <span class="fd-cara${c.id === sel?.id ? " on" : ""}${deudaVieja(c) ? " vieja" : ""}">${esc(iniciales(c.nombre))}</span>
                    <small>${esc(primerNombre(c.nombre))}</small>
                </button>`).join("")}
            <button type="button" data-cliente-nuevo>
                <span class="fd-cara nueva">+</span><small>Nuevo</small>
            </button>
        </div>`;
}

export function topeCobro(clienteId, total) {
    const c = clientePorId(clienteId);
    return c ? { cliente: c, ...estadoTope(c.saldo, c.tope, total) } : null;
}

export function htmlTopeCobro(clienteId, total) {
    const t = topeCobro(clienteId, total);

    if (!t) {
        return "";
    }

    return `
        <div class="fd-tope${t.pasa ? " pasa" : ""}">
            <div class="fd-tope-arriba"><b>${esc(t.cliente.nombre)}</b><span>${t.conTope ? "tope " + soles(t.cliente.tope) : "sin tope"}</span></div>
            <div class="fd-tope-barra" aria-hidden="true"><i style="width: ${t.pctAntes}%"></i><i class="compra" style="width: ${t.pctCompra}%"></i></div>
            <p>${t.pasa
                ? `Con esta compra debería ${soles(t.despues)} y pasa su tope por ${soles(t.exceso)}. Puedes anotar igual o cobrar con otro medio.`
                : t.antes > 0
                    ? `Ya debía ${soles(t.antes)}. Con esta compra serán ${soles(t.despues)}.`
                    : `Con esta compra deberá ${soles(t.despues)}.`}</p>
        </div>`;
}

// ---------------------------------------------------------------
// Pantallas del cuaderno
// ---------------------------------------------------------------

function htmlFila(c) {
    const e = etiquetaDeuda(c);
    const sub = c.saldo > 0
        ? `Debe desde ${textoHace(c.dias_deuda)} · ${c.dias_recordatorio === null ? "sin recordar" : "recordado " + textoHace(c.dias_recordatorio)}`
        : c.ultima_compra ? `Compró ${fechaCorta(c.ultima_compra)}` : "Sin compras aún";

    return `
        <button type="button" class="fd-fila" data-ficha="${c.id}">
            <span class="fd-avatar" aria-hidden="true">${esc(iniciales(c.nombre))}</span>
            <span class="fd-nombre"><b>${esc(c.nombre)}</b><small>${esc(sub)}</small></span>
            <span class="fd-saldo"><b>${c.saldo > 0 ? soles(c.saldo) : ""}</b><em class="fd-etiqueta ${e.clase}">${esc(e.texto)}</em></span>
        </button>`;
}

function htmlCuaderno() {
    const r = resumenCuaderno(fd.clientes);
    const lista = fd.filtro === "viejos" ? fd.clientes.filter(deudaVieja) : fd.clientes;

    return `
        <div class="fd-resumen">
            <span>Te deben</span>
            <strong>${soles(r.total)}</strong>
            <small>${r.deudores} ${r.deudores === 1 ? "cliente" : "clientes"} con deuda · ${r.viejos} con más de 15 días</small>
        </div>
        <div class="fd-filtros" role="group" aria-label="Filtrar">
            <button type="button" data-filtro="todos" aria-pressed="${fd.filtro === "todos"}" class="${fd.filtro === "todos" ? "on" : ""}">Todos</button>
            <button type="button" data-filtro="viejos" aria-pressed="${fd.filtro === "viejos"}" class="${fd.filtro === "viejos" ? "on naranja" : ""}">Más de 15 días · ${r.viejos}</button>
        </div>
        ${!fd.cargado
            ? '<p class="fd-vacio">Cargando clientes…</p>'
            : lista.length === 0
                ? `<p class="fd-vacio">${fd.filtro === "viejos" ? "Nadie te debe hace más de 15 días." : "Aún no tienes clientes. Agrégalos aquí o al cobrar, en ¿Para quién?"}</p>`
                : lista.map(htmlFila).join("")}
        <button type="button" class="fd-boton claro" data-nuevo>+ Nuevo cliente</button>`;
}

function htmlFicha() {
    const c = fd.detalle;

    if (!c) {
        return '<p class="fd-vacio">Cargando…</p>';
    }

    const debe = c.saldo > 0;
    const linea = lineaDeTiempo(c);

    return `
        <div class="fd-cabeza">
            <div>
                <small>${c.celular ? "+" + esc(c.celular) : "Sin celular"}${c.nota ? " · " + esc(c.nota) : ""}</small>
                <span>${debe ? "Debe" : "Está al día"}</span>
                <strong class="${debe ? "" : "cero"}">${soles(c.saldo)}</strong>
                <small>${debe ? `Desde ${textoHace(c.dias_deuda)} · ${c.dias_recordatorio === null ? "sin recordar" : "recordado " + textoHace(c.dias_recordatorio)}` : ""}</small>
            </div>
            <button type="button" class="fd-enlace claro" data-editar>Editar</button>
        </div>
        <div class="fd-acciones">
            <button type="button" class="fd-boton lima" data-pagar ${debe ? "" : "disabled"}>Me pagó</button>
            <button type="button" class="fd-boton verde" data-recordar ${debe ? "" : "disabled"}>${ICONO.chat} Recordar</button>
        </div>
        ${fd.pago ? htmlPago(c) : ""}
        <div class="fd-tope-elegir">
            <b>Tope de fiado</b>
            <div class="fd-chips" role="group" aria-label="Tope de fiado">
                ${[...TOPES.map(v => [v, "S/ " + v]), [null, "Sin tope"]].map(([v, t]) =>
                    `<button type="button" data-tope="${v ?? ""}" aria-pressed="${c.tope === v}" class="${c.tope === v ? "on" : ""}">${t}</button>`).join("")}
            </div>
        </div>
        <h3 class="fd-sub">Sus compras y pagos</h3>
        ${!Array.isArray(c.movimientos) ? '<p class="fd-vacio">Cargando su historial…</p>' : linea.length === 0 ? '<p class="fd-vacio">Todavía no tiene compras.</p>' : `
        <ul class="fd-linea">
            ${linea.map(x => `
                <li class="${x.clase}">
                    <i aria-hidden="true"></i>
                    <span><b>${esc(x.titulo)}</b><small>${esc(x.detalle)} · ${fechaCorta(x.fecha)}</small></span>
                    <strong>${x.monto}</strong>
                </li>`).join("")}
        </ul>`}`;
}

function htmlPago(c) {
    const p = fd.pago;

    return `
        <div class="fd-pago">
            <b>¿Cuánto te dio?</b>
            <div class="fd-chips cuatro">
                ${montosAbono(c.saldo).map(m =>
                    `<button type="button" data-monto="${m.valor}" class="${p.monto === m.valor ? "on" : ""}">${m.texto}</button>`).join("")}
            </div>
            <div class="fd-paso">
                <button type="button" data-paso="-1" aria-label="Un sol menos">${ICONO.menos}</button>
                <strong>${soles(p.monto)}</strong>
                <button type="button" data-paso="1" class="lima" aria-label="Un sol más">${ICONO.mas}</button>
            </div>
            <div class="fd-chips" role="group" aria-label="Cómo pagó">
                ${[["EFECTIVO", "Efectivo"], ["YAPE", "Yape"], ["PLIN", "Plin"]].map(([k, t]) =>
                    `<button type="button" data-medio-pago="${k}" aria-pressed="${p.medio === k}" class="${p.medio === k ? "on" : ""}">${t}</button>`).join("")}
            </div>
            <div class="fd-acciones">
                <button type="button" class="fd-boton claro" data-pago-cancelar>Cancelar</button>
                <button type="button" class="fd-boton oscuro" data-pago-guardar ${fd.ocupado ? "disabled" : ""}>Anotar pago</button>
            </div>
        </div>`;
}

function htmlWhatsapp() {
    const c = fd.detalle;
    const texto = mensajeRecordatorio(c, fd.tono);
    const enlace = c.celular ? enlaceWhatsapp(c.celular, texto) : null;

    return `
        <div class="fd-chips" role="group" aria-label="Tono del mensaje">
            ${TONOS.map(([k, t]) => `<button type="button" data-tono="${k}" aria-pressed="${fd.tono === k}" class="${fd.tono === k ? "on" : ""}">${t}</button>`).join("")}
        </div>
        <div class="fd-chat">
            <p class="fd-burbuja">${esc(texto)}</p>
            <small>Se abre tu WhatsApp con este texto. Tú lo envías desde ahí.</small>
        </div>
        ${enlace
            ? `<a class="fd-boton verde" href="${esc(enlace)}" target="_blank" rel="noopener" data-recordado>${ICONO.chat} Abrir WhatsApp</a>`
            : `<p class="fd-vacio">Falta el celular de ${esc(primerNombre(c.nombre))} para abrir el chat.</p>
               <button type="button" class="fd-boton oscuro" data-editar>Agregar su celular</button>`}`;
}

const hayAgenda = () => "contacts" in navigator && typeof navigator.contacts?.select === "function";

function htmlFormulario() {
    const f = fd.form;

    return `
        <form class="fd-form" id="fdform" novalidate>
            ${hayAgenda() ? `<button type="button" class="fd-boton oscuro" data-agenda>Elegir de mis contactos</button>
            <small class="fd-ayuda">Se copian solos el nombre y el celular.</small>` : ""}
            <label>Nombre
                <input id="fdnombre" required maxlength="80" autocomplete="off" value="${esc(f.nombre)}" placeholder="Por ejemplo, Carmen Quispe">
            </label>
            <label>Celular (para recordarle por WhatsApp)
                <input id="fdcelular" inputmode="tel" autocomplete="off" value="${esc(f.celular)}" placeholder="987 654 321">
            </label>
            <label>Nota (opcional)
                <input id="fdnota" maxlength="200" autocomplete="off" value="${esc(f.nota)}" placeholder="Por ejemplo, vecina del 3er piso">
            </label>
            <fieldset>
                <legend>¿Hasta cuánto le fías?</legend>
                <div class="fd-chips">
                    ${[...TOPES.map(v => [v, "S/ " + v]), [null, "Sin tope"]].map(([v, t]) =>
                        `<button type="button" data-form-tope="${v ?? ""}" aria-pressed="${f.tope === v}" class="${f.tope === v ? "on" : ""}">${t}</button>`).join("")}
                </div>
            </fieldset>
            <button class="fd-boton lima" ${fd.ocupado ? "disabled" : ""}>${f.id ? "Guardar cambios" : fd.desdeCobro ? "Guardar y elegirlo en esta venta" : "Guardar cliente"}</button>
        </form>`;
}

function pintar() {
    if (el("fd").classList.contains("hidden")) {
        return;
    }

    const titulos = {
        cuaderno: "Cuaderno de fiado",
        ficha: fd.detalle?.nombre || "Cliente",
        wa: "Recordar a " + primerNombre(fd.detalle?.nombre),
        cliente: fd.form?.id ? "Editar cliente" : "Nuevo cliente"
    };

    el("fdtitulo").textContent = titulos[fd.vista];
    el("fdcuerpo").innerHTML =
        fd.vista === "cuaderno" ? htmlCuaderno() :
        fd.vista === "ficha" ? htmlFicha() :
        fd.vista === "wa" ? htmlWhatsapp() :
        htmlFormulario();
}

function irA(vista) {
    fd.vista = vista;
    pintar();
    el("fdcuerpo").scrollTo({ top: 0 });
}

export function abrirFiado(vista = "cuaderno", { clienteId = null, desdeCobro = false } = {}) {
    fd.desdeCobro = desdeCobro;
    fd.pago = null;
    el("fd").classList.remove("hidden");
    document.documentElement.classList.add("fd-abierta");

    if (vista === "ficha" && clienteId) {
        abrirFicha(clienteId);
    } else if (vista === "cliente") {
        abrirFormulario(null);
    } else {
        irA("cuaderno");
    }

    recargarClientes();
}

function cerrar() {
    el("fd").classList.add("hidden");
    document.documentElement.classList.remove("fd-abierta");
    fd.form = null;
    fd.pago = null;
    fd.desdeCobro = false;
}

function abrirFicha(id) {
    fd.detalle = fd.detalle?.id === Number(id) ? fd.detalle : clientePorId(id);
    fd.pago = null;
    irA("ficha");
    cargarDetalle(id);
}

function abrirFormulario(c) {
    fd.form = c
        ? { id: c.id, nombre: c.nombre, celular: c.celular ? "+" + c.celular : "", nota: c.nota || "", tope: c.tope }
        : { id: null, nombre: "", celular: "", nota: "", tope: 50 };
    irA("cliente");
}

function leerFormulario() {
    fd.form.nombre = el("fdnombre").value;
    fd.form.celular = el("fdcelular").value;
    fd.form.nota = el("fdnota").value;
}

async function guardarCliente() {
    leerFormulario();
    const f = fd.form;

    if (!f.nombre.trim()) {
        toast("Escribe el nombre del cliente");
        return;
    }

    fd.ocupado = true;
    pintar();

    try {
        const c = await api(f.id ? "/clientes/actualizar" : "/clientes", {
            method: "POST",
            body: JSON.stringify({ id: f.id, nombre: f.nombre, celular: f.celular, nota: f.nota, tope: f.tope })
        });

        usarCliente(c);
        fd.ocupado = false;

        if (fd.desdeCobro && !f.id) {
            cerrar();
            document.dispatchEvent(new CustomEvent("ci:cliente-elegido", { detail: { id: c.id } }));
            toast(`${primerNombre(c.nombre)} quedó registrado y elegido en esta venta`);
            return;
        }

        fd.form = null;
        toast(f.id ? "Cliente actualizado" : "Cliente guardado");
        abrirFicha(c.id);
    } catch (error) {
        toast(error.message);
    } finally {
        fd.ocupado = false;
        pintar();
    }
}

async function elegirDeAgenda() {
    try {
        const [c] = await navigator.contacts.select(["name", "tel"], { multiple: false });

        if (c) {
            el("fdnombre").value = (c.name && c.name[0]) || el("fdnombre").value;
            el("fdcelular").value = (c.tel && c.tel[0]) || el("fdcelular").value;
        }
    } catch {
        // Si el usuario cierra la agenda no pasa nada
    }
}

async function guardarPago() {
    const c = fd.detalle;
    fd.ocupado = true;
    pintar();

    try {
        const r = await api("/clientes/abono", {
            method: "POST",
            body: JSON.stringify({ cliente_id: c.id, monto: fd.pago.monto, medio_pago: fd.pago.medio })
        });

        toast(r.saldo > 0 ? `Pago anotado. Queda ${soles(r.saldo)}` : `${primerNombre(c.nombre)} quedó al día`);
        fd.pago = null;
        await cargarDetalle(c.id);
    } catch (error) {
        toast(error.message);
    } finally {
        fd.ocupado = false;
        pintar();
    }
}

async function cambiarTope(valor) {
    const c = fd.detalle;
    const tope = valor === "" ? null : Number(valor);
    fd.detalle = { ...c, tope };
    pintar();

    try {
        usarCliente(await api("/clientes/actualizar", { method: "POST", body: JSON.stringify({ id: c.id, tope }) }));
    } catch (error) {
        fd.detalle = c;
        toast(error.message);
        pintar();
    }
}

// ---------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------

el("fdvolver").onclick = () => {
    if (fd.vista === "wa") {
        irA("ficha");
    } else if (fd.vista === "cliente" && fd.form?.id) {
        fd.form = null;
        irA("ficha");
    } else if (fd.vista === "ficha" || (fd.vista === "cliente" && !fd.desdeCobro)) {
        fd.detalle = null;
        fd.form = null;
        irA("cuaderno");
    } else {
        cerrar();
    }
};

el("fdcuerpo").addEventListener("click", e => {
    const t = e.target.closest("button, a");

    if (!t) {
        return;
    }

    const d = t.dataset;

    if (d.ficha) abrirFicha(Number(d.ficha));
    else if (d.filtro) { fd.filtro = d.filtro; pintar(); }
    else if (d.nuevo !== undefined) { fd.desdeCobro = false; abrirFormulario(null); }
    else if (d.editar !== undefined) abrirFormulario(fd.detalle);
    else if (d.pagar !== undefined) { fd.pago = { monto: fd.detalle.saldo, medio: "EFECTIVO" }; pintar(); }
    else if (d.monto) { fd.pago.monto = Number(d.monto); pintar(); }
    else if (d.paso) { fd.pago.monto = pasoAbono(fd.pago.monto, Number(d.paso), fd.detalle.saldo); pintar(); }
    else if (d.medioPago) { fd.pago.medio = d.medioPago; pintar(); }
    else if (d.pagoCancelar !== undefined) { fd.pago = null; pintar(); }
    else if (d.pagoGuardar !== undefined) guardarPago();
    else if (d.recordar !== undefined) { fd.pago = null; irA("wa"); }
    else if (d.tono) { fd.tono = d.tono; pintar(); }
    else if (d.tope !== undefined) cambiarTope(d.tope);
    else if (d.formTope !== undefined) { leerFormulario(); fd.form.tope = d.formTope === "" ? null : Number(d.formTope); pintar(); }
    else if (d.agenda !== undefined) elegirDeAgenda();
    else if (d.recordado !== undefined) {
        // El enlace sigue y abre WhatsApp; aquí solo se anota la fecha del recordatorio
        const id = fd.detalle.id;
        api("/clientes/recordatorio", { method: "POST", body: JSON.stringify({ cliente_id: id }) })
            .then(c => {
                usarCliente(c);
                fd.detalle = { ...fd.detalle, ...c };
                irA("ficha");
                toast("Quedó anotado que le recordaste hoy");
            })
            .catch(error => toast(error.message));
    }
});

el("fdcuerpo").addEventListener("submit", e => {
    if (e.target.id === "fdform") {
        e.preventDefault();
        guardarCliente();
    }
});

// Entradas: menú lateral (reemplaza el onclick genérico del menú) y "Ver cuaderno" del cobro
document.querySelectorAll("[data-fiado]").forEach(b =>
    b.onclick = () => abrirFiado("cuaderno")
);

document.addEventListener("click", e => {
    const t = e.target.closest("[data-fiado]");

    if (t && !t.onclick) {
        abrirFiado("cuaderno");
    }
});

recargarClientes();
