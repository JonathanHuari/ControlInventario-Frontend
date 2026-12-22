// Fase 3 · Reponer: de la alerta a la orden de compra y de ahí a WhatsApp.
// Se carga como módulo después de app.js y usa sus globales
// (api, products, suppliers, orders, pby, esc, toast, cargarDatos).
//
// Flujo: en "Por acabarse" cada producto tiene "+ Pedido", que lo añade a la orden
// en borrador de su proveedor con la cantidad sugerida. Se pueden sumar otros
// productos desde la orden. Al final, "Enviar por WhatsApp" abre el chat del
// proveedor con toda la lista escrita. Cuando llega, "Ya llegó" lo recibe en el escáner.

import {
    sugerido, multiploDe, maximoDe, pasoCantidad, textoCantidad, mensajePedido,
    enlaceWhatsapp, normalizarWhatsapp, textoDias, CLAVES_DIAS, cantidadesRapidas,
    historial, resumenPedido, ESTADOS_PEDIDO
} from "./reponer-logica.js";

const el = id => document.getElementById(id);

const ICONO = {
    volver: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
    menos: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>',
    mas: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    quitar: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    chat: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8.5 8.5 0 0 1-12.6 7.4L3 21l1.6-5.2A8.5 8.5 0 1 1 21 12z"/></svg>',
    check: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>'
};

const DIAS_CORTOS = { L: "Lu", M: "Ma", X: "Mi", J: "Ju", V: "Vi", S: "Sá", D: "Do" };

const rp = {
    vista: "faltan",
    anterior: "faltan",
    pendiente: null,      // producto que espera que le asignen proveedor
    busqueda: "",
    empaques: [],
    cargaEmpaques: null,  // las cajas del escáner definen de cuánto en cuánto se pide
    ocupado: false,
    form: null,           // proveedor en edición { id, nombre, whatsapp, dias: Set }
    elegir: null,         // "orden:producto" cuya fila muestra las cantidades rápidas
    guardados: new Map(), // cambios de cantidad que esperan guardarse (se agrupan)
    otros: null,          // orden cuya tarjeta muestra "otros productos de este proveedor"
    hist: { datos: null, cargando: false, estado: null, proveedor: null, abierto: null }
};

// ---------------------------------------------------------------
// Datos
// ---------------------------------------------------------------

const activos = () => suppliers.filter(s => Number(s.activo) === 1);
const proveedorDe = p => activos().find(s => s.id === p?.supplier) || null;
const borradores = () => orders.filter(o => o.estado === "BORRADOR");
const enviados = () => orders.filter(o => o.estado === "ENVIADO");

function lineaEnBorrador(pid) {
    for (const o of borradores()) {
        const i = o.items.find(x => x.producto_id === pid);
        if (i) {
            return { orden: o, item: i };
        }
    }
    return null;
}

const itemsEnBorrador = () => borradores().reduce((n, o) => n + o.items.length, 0);
const faltan = () => products.filter(p => p.active && p.stock <= p.min).sort((a, b) => a.stock - b.stock);

async function cargarEmpaques() {
    try {
        rp.empaques = await api("/empaques");
    } catch {
        rp.empaques = [];
    }
}

// Para ir rápido, cada acción trae de vuelta solo lo que cambió:
// las órdenes abiertas vienen en la misma respuesta de la API.
function usarPedidos(r) {
    if (Array.isArray(r?.pedidos)) {
        orders = r.pedidos;
    }
    pintar();
}

async function recargarPedidos() {
    try {
        orders = await api("/pedidos?estado=BORRADOR,ENVIADO");
    } catch (error) {
        toast(error.message);
    }
    pintar();
}

async function recargarProveedores() {
    try {
        suppliers = await api("/proveedores");
    } catch (error) {
        toast(error.message);
    }
}

function pintarInsignias() {
    const n = itemsEnBorrador();

    document.querySelectorAll("[data-insignia-pedido]").forEach(b => {
        b.textContent = n;
        b.classList.toggle("hidden", n === 0);
    });
}

// ---------------------------------------------------------------
// Acciones
// ---------------------------------------------------------------

async function agregar(pid, cantidad = null) {
    const p = pby(pid);

    if (!p || rp.ocupado) {
        return;
    }

    if (!proveedorDe(p)) {
        rp.pendiente = p.id;
        pintar();
        el("rpcuerpo")?.scrollTo({ top: 0 });
        return;
    }

    rp.ocupado = true;

    try {
        await rp.cargaEmpaques;
        const cant = cantidad ?? sugerido(p, rp.empaques);
        const r = await api("/pedidos/agregar", {
            method: "POST",
            body: JSON.stringify({ producto_id: p.id, cantidad: cant })
        });

        toast(`${textoCantidad(cant, multiploDe(p, rp.empaques))} de ${p.name} en el pedido de ${r.proveedor}`);
        usarPedidos(r);
    } catch (error) {
        toast(error.message);
    } finally {
        rp.ocupado = false;
        pintar();
    }
}

async function agregarTodo() {
    const lista = faltan().filter(p => proveedorDe(p) && !lineaEnBorrador(p.id));

    if (lista.length === 0 || rp.ocupado) {
        return;
    }

    rp.ocupado = true;
    pintar();

    try {
        await rp.cargaEmpaques;

        // Todos en una sola llamada
        const r = await api("/pedidos/agregar", {
            method: "POST",
            body: JSON.stringify({
                items: lista.map(p => ({ producto_id: p.id, cantidad: sugerido(p, rp.empaques) }))
            })
        });

        toast(`${lista.length} ${lista.length === 1 ? "producto añadido" : "productos añadidos"} a sus pedidos`);
        usarPedidos(r);
    } catch (error) {
        toast(error.message);
        await recargarPedidos();
    } finally {
        rp.ocupado = false;
        pintar();
    }
}

async function asignar(pid, proveedorId) {
    try {
        await api("/productos/reposicion", {
            method: "POST",
            body: JSON.stringify({ producto_id: pid, proveedor_id: proveedorId })
        });

        const p = pby(pid);

        if (p) {
            p.supplier = proveedorId;
        }

        rp.pendiente = null;
        recargarProveedores().then(pintar);   // al día el conteo de productos por proveedor
        await agregar(pid);
    } catch (error) {
        toast(error.message);
    }
}

// La cantidad cambia en pantalla al instante; se guarda medio segundo después
// del último toque, así varios toques seguidos van en una sola llamada.
function cambiarCantidad(orden, pid, cantidad) {
    const o = orders.find(x => x.id === orden);
    const item = o?.items.find(i => i.producto_id === pid);

    if (!item) {
        return;
    }

    if (cantidad === 0) {
        o.items = o.items.filter(i => i !== item);
        orders = orders.filter(x => x.items.length > 0);
        rp.elegir = null;
    } else {
        item.cantidad = cantidad;
    }

    pintar();

    const clave = `${orden}:${pid}`;
    const previo = rp.guardados.get(clave);
    clearTimeout(previo?.temporizador);

    const guardar = async () => {
        rp.guardados.delete(clave);

        try {
            const r = await api("/pedidos/cantidad", {
                method: "POST",
                body: JSON.stringify({ pedido_id: orden, producto_id: pid, cantidad })
            });

            // Si mientras tanto se tocó otra cantidad, no se pisa lo que se ve
            if (rp.guardados.size === 0) {
                usarPedidos(r);
            }
        } catch (error) {
            toast(error.message);
            await recargarPedidos();
        }
    };

    rp.guardados.set(clave, { guardar, temporizador: setTimeout(guardar, 500) });
}

// Antes de enviar, guardar ya lo que falte
async function guardarPendientes() {
    const pendientes = [...rp.guardados.values()];

    pendientes.forEach(p => clearTimeout(p.temporizador));
    await Promise.all(pendientes.map(p => p.guardar()));
}

async function marcarEnviado(orden) {
    try {
        await guardarPendientes();
        const r = await api("/pedidos/enviar", { method: "POST", body: JSON.stringify({ pedido_id: orden }) });
        usarPedidos(r);
        toast("Pedido marcado como enviado. Cuando llegue, toca Ya llegó.");
    } catch (error) {
        toast(error.message);
    }
}

async function cancelar(orden) {
    if (!confirm("¿Cancelar este pedido? No se borra: queda como cancelado.")) {
        return;
    }

    try {
        await guardarPendientes();
        const r = await api("/pedidos/cancelar", { method: "POST", body: JSON.stringify({ pedido_id: orden }) });
        usarPedidos(r);
    } catch (error) {
        toast(error.message);
    }
}

function recibir(orden) {
    const o = orders.find(x => x.id === orden);

    if (!o) {
        return;
    }

    cerrar();
    document.dispatchEvent(new CustomEvent("ci:recibir-pedido", { detail: o }));
}

// ---------------------------------------------------------------
// Pantalla
// ---------------------------------------------------------------

function abrir(vista = "faltan", pendiente = null) {
    rp.vista = vista;

    if (vista === "historial") {
        cargarHistorial();
    }

    rp.pendiente = pendiente;
    el("rp").classList.remove("hidden");
    document.documentElement.classList.add("rp-abierta");
    // Las cajas se piden una vez; después se actualizan sin hacer esperar
    if (!rp.cargaEmpaques) {
        rp.cargaEmpaques = cargarEmpaques().then(pintar);
    } else {
        cargarEmpaques().then(pintar);
    }
    pintar();
}

function cerrar() {
    el("rp").classList.add("hidden");
    document.documentElement.classList.remove("rp-abierta");
    rp.pendiente = null;
    rp.form = null;
}

function iniciales(nombre) {
    const partes = String(nombre).split(/\s+/).filter(w => w.length > 2);
    return (partes.slice(0, 2).map(w => w[0]).join("") || String(nombre)[0] || "?").toUpperCase();
}

function htmlElegirProveedor() {
    const p = pby(rp.pendiente);

    if (!p) {
        return "";
    }

    return `
        <div class="rp-elegir" role="group" aria-label="Elegir proveedor">
            <b>¿Quién te trae ${esc(p.name)}?</b>
            <small>Tócalo y queda guardado; la próxima vez se añade solo.</small>
            <div class="rp-chips">
                ${activos().map(s => `<button type="button" data-asignar="${s.id}">${esc(s.nombre)}</button>`).join("")}
                <button type="button" class="oscuro" data-nuevo-proveedor>+ Nuevo proveedor</button>
            </div>
            <button type="button" class="rp-texto" data-olvidar>Ahora no</button>
        </div>`;
}

function htmlFaltan() {
    const lista = faltan();
    const sinAnadir = lista.filter(p => proveedorDe(p) && !lineaEnBorrador(p.id)).length;
    const enPedido = itemsEnBorrador();

    const filas = lista.map(p => {
        const prov = proveedorDe(p);
        const linea = lineaEnBorrador(p.id);
        const barra = Math.max(6, Math.min(100, Math.round(100 * p.stock / maximoDe(p))));
        const boton = linea
            ? `<button type="button" class="rp-en" data-ir-ordenes>${ICONO.check} En el pedido</button>`
            : `<button type="button" class="rp-mas" data-pedir="${p.id}" ${rp.ocupado ? "disabled" : ""}>+ Pedido</button>`;

        return `
            <div class="rp-fila">
                <div class="rp-nombre">
                    <b>${esc(p.name)}</b>
                    <span class="rp-barra" aria-hidden="true"><i style="width: ${barra}%"></i></span>
                    <small>Quedan ${p.stock}, mínimo ${p.min} · ${prov ? esc(prov.nombre) : "sin proveedor"}</small>
                </div>
                ${boton}
            </div>`;
    }).join("");

    return `
        <div class="rp-acciones">
            <button type="button" class="rp-boton claro" data-todo ${sinAnadir === 0 || rp.ocupado ? "disabled" : ""}>Añadir todo lo que falta${sinAnadir ? ` (${sinAnadir})` : ""}</button>
            <button type="button" class="rp-boton oscuro" data-ir-ordenes>Orden de compra${enPedido ? ` · ${enPedido}` : ""}</button>
        </div>
        ${htmlElegirProveedor()}
        ${htmlBuscar()}
        ${lista.length === 0 ? '<p class="rp-vacio">Todo tiene stock suficiente. Si igual quieres pedir algo, búscalo arriba.</p>' : filas}`;
}

function htmlLinea(o, i, editable) {
    const p = pby(i.producto_id);
    const m = p ? multiploDe(p, rp.empaques) : 1;
    const clave = `${o.id}:${i.producto_id}`;
    const abierta = editable && rp.elegir === clave;
    const rapidas = abierta ? cantidadesRapidas(m, p ? sugerido(p, rp.empaques) : i.cantidad) : [];

    return `
        <div class="rp-fila ${abierta ? "abierta" : ""}">
            <div class="rp-nombre">
                <b>${esc(i.nombre)}</b>
                <small>Hay ${p ? p.stock : i.stock}${p ? `, mínimo ${p.min}` : ""}</small>
            </div>
            ${editable ? `
                <div class="rp-paso">
                    <button type="button" data-cant="${clave}:${pasoCantidad(i.cantidad, m, -1)}" aria-label="Pedir menos de ${esc(i.nombre)}" ${i.cantidad <= m ? "disabled" : ""}>${ICONO.menos}</button>
                    <button type="button" class="rp-valor" data-elegir="${clave}" aria-expanded="${abierta}" aria-label="Elegir otra cantidad de ${esc(i.nombre)}">${textoCantidad(i.cantidad, m)}</button>
                    <button type="button" class="lima" data-cant="${clave}:${pasoCantidad(i.cantidad, m, 1)}" aria-label="Pedir más de ${esc(i.nombre)}">${ICONO.mas}</button>
                </div>`
            : `<strong class="rp-cant">${textoCantidad(i.cantidad, m)}</strong>`}
        </div>
        ${abierta ? `
            <div class="rp-rapidas" role="group" aria-label="Cantidades para ${esc(i.nombre)}">
                ${rapidas.map(n => `<button type="button" data-cant="${clave}:${n}" class="${n === i.cantidad ? "on" : ""}" aria-pressed="${n === i.cantidad}">${m > 1 ? `${n / m} ${n / m === 1 ? "caja" : "cajas"}` : n}</button>`).join("")}
                <button type="button" class="quitar" data-cant="${clave}:0">Quitar</button>
            </div>` : ""}`;
}

function mensajeDe(o) {
    return mensajePedido(o.proveedor, o.items.map(i => {
        const p = pby(i.producto_id);
        return { nombre: i.nombre, cantidad: i.cantidad, multiplo: p ? multiploDe(p, rp.empaques) : 1 };
    }));
}

function htmlOrden(o) {
    const borrador = o.estado === "BORRADOR";
    const url = enlaceWhatsapp(o.whatsapp, mensajeDe(o));
    const dias = textoDias(o.dias_entrega);
    const cuando = o.enviado_at ? new Date(o.enviado_at).toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short" }) : "";

    return `
        <article class="rp-orden ${borrador ? "" : "enviada"}">
            <header>
                <span class="rp-avatar" aria-hidden="true">${esc(iniciales(o.proveedor))}</span>
                <div>
                    <b>${esc(o.proveedor)}</b>
                    <small>${borrador ? (dias ? `Viene ${esc(dias)}` : "Orden en borrador") : `Enviado el ${esc(cuando)}`}</small>
                </div>
                ${borrador ? "" : '<span class="rp-etiqueta">Enviado</span>'}
            </header>
            ${o.items.map(i => htmlLinea(o, i, borrador)).join("")}
            ${borrador ? `
                ${htmlOtros(o)}
                <details class="rp-vista">
                    <summary>Ver el mensaje</summary>
                    <p>${esc(mensajeDe(o))}</p>
                </details>
                <a class="rp-wa" href="${url}" target="_blank" rel="noopener" data-enviar="${o.id}">${ICONO.chat} Enviar a ${esc(o.proveedor)} por WhatsApp</a>
                <button type="button" class="rp-texto" data-cancelar="${o.id}">Cancelar este pedido</button>`
            : `
                <div class="rp-acciones">
                    <button type="button" class="rp-boton oscuro" data-recibir="${o.id}">Ya llegó: recibir</button>
                    <a class="rp-boton claro" href="${url}" target="_blank" rel="noopener" data-enviar="${o.id}">Reenviar</a>
                </div>
                <button type="button" class="rp-texto" data-cancelar="${o.id}">Cancelar este pedido</button>`}
        </article>`;
}

// Buscador para pedir cualquier producto, aunque no esté bajo el mínimo.
// Cada uno va a la orden de su proveedor (si no tiene, se pregunta a quién).
function htmlBuscar() {
    const q = rp.busqueda.trim().toLowerCase();
    const resultados = q
        ? products
            .filter(p => p.active && (p.name + " " + p.code).toLowerCase().includes(q))
            .slice(0, 6)
        : [];

    return `
        <div class="rp-buscar">
            <input id="rpbuscar" type="search" placeholder="Pedir otro producto: escribe su nombre" aria-label="Buscar cualquier producto para añadirlo al pedido" autocomplete="off" value="${esc(rp.busqueda)}">
            ${resultados.map(p => {
                const linea = lineaEnBorrador(p.id);
                const prov = proveedorDe(p);
                return `
                    <button type="button" class="rp-resultado" data-pedir="${p.id}" ${linea ? "disabled" : ""}>
                        <span><b>${esc(p.name)}</b><small>Hay ${p.stock} · ${prov ? esc(prov.nombre) : "sin proveedor"}</small></span>
                        <em>${linea ? "Ya está" : "+ Pedido"}</em>
                    </button>`;
            }).join("")}
            ${q && resultados.length === 0 ? '<p class="rp-vacio">No encontré ese producto.</p>' : ""}
        </div>`;
}

// En cada orden en borrador: los demás productos de ese proveedor, a un toque.
function htmlOtros(o) {
    const abierta = rp.otros === o.id;
    const enOrden = new Set(o.items.map(i => i.producto_id));
    const otros = products
        .filter(p => p.active && p.supplier === o.proveedor_id && !enOrden.has(p.id))
        .sort((a, b) => a.name.localeCompare(b.name, "es"));

    if (otros.length === 0) {
        return "";
    }

    return `
        <button type="button" class="rp-texto izquierda" data-otros="${o.id}" aria-expanded="${abierta}">+ Otro producto de ${esc(o.proveedor)} (${otros.length})</button>
        ${abierta ? `
            <div class="rp-rapidas" role="group" aria-label="Otros productos de ${esc(o.proveedor)}">
                ${otros.slice(0, 24).map(p => `<button type="button" data-pedir="${p.id}">${esc(p.name)} <small>· hay ${p.stock}</small></button>`).join("")}
            </div>` : ""}`;
}

function htmlOrdenes() {
    const buscar = htmlBuscar();

    const b = borradores();
    const e = enviados();

    return `
        <div class="rp-acciones">
            <button type="button" class="rp-boton claro" data-ir-historial>Historial de pedidos</button>
        </div>
        ${htmlElegirProveedor()}
        ${buscar}
        ${b.length === 0 && e.length === 0 ? '<p class="rp-vacio">Aún no hay pedidos. Toca + Pedido en lo que se está acabando, o busca arriba cualquier producto.</p>' : ""}
        ${b.map(htmlOrden).join("")}
        ${e.length ? `<h3 class="rp-sub">Enviados, esperando que lleguen</h3>${e.map(htmlOrden).join("")}` : ""}
        <h3 class="rp-sub">Tus proveedores</h3>
        <div class="rp-proveedores">
            ${suppliers.map(s => `
                <button type="button" class="rp-resultado" data-editar-proveedor="${s.id}">
                    <span><b>${esc(s.nombre)}</b><small>${Number(s.activo) ? `${s.productos} ${s.productos === 1 ? "producto" : "productos"}${s.dias_entrega ? " · viene " + esc(textoDias(s.dias_entrega)) : ""}` : "Desactivado"}</small></span>
                    <em>Editar</em>
                </button>`).join("")}
            <button type="button" class="rp-boton claro" data-nuevo-proveedor>+ Nuevo proveedor</button>
        </div>`;
}

// ---------------------------------------------------------------
// Historial de pedidos
// ---------------------------------------------------------------

async function cargarHistorial() {
    rp.hist.cargando = true;
    pintar();

    try {
        rp.hist.datos = await api("/pedidos?limite=300");
    } catch (error) {
        toast(error.message);
        rp.hist.datos = rp.hist.datos || [];
    } finally {
        rp.hist.cargando = false;
        pintar();
    }
}

const hora = f => new Date(f).toLocaleTimeString("es-PE", { hour: "numeric", minute: "2-digit" });
const fechaHora = f => new Date(f).toLocaleString("es-PE", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function htmlPedidoHistorial(p) {
    const r = resumenPedido(p);
    const abierto = rp.hist.abierto === p.id;
    const recibido = p.estado === "RECIBIDO";
    const cuando = p.recibido_at || p.enviado_at || p.created_at;

    const detalle = abierto ? `
        <div class="rp-detalle">
            ${p.items.map(i => {
                const falta = recibido ? Math.max(i.cantidad - (i.recibido || 0), 0) : 0;
                return `
                    <div class="rp-linea">
                        <span>${esc(i.nombre)}</span>
                        <span>${recibido ? `${i.recibido || 0} de ${i.cantidad}` : `${i.cantidad} und`}${falta ? ` <em>faltaron ${falta}</em>` : ""}</span>
                    </div>`;
            }).join("")}
            <small class="rp-fechas">Armado ${esc(fechaHora(p.created_at))}${p.enviado_at ? ` · enviado ${esc(fechaHora(p.enviado_at))}` : ""}${p.recibido_at ? ` · recibido ${esc(fechaHora(p.recibido_at))}` : ""}</small>
            ${p.estado === "BORRADOR" || p.estado === "ENVIADO" ? '<button type="button" class="rp-boton oscuro" data-ir-ordenes>Ir a la orden de compra</button>' : ""}
        </div>` : "";

    return `
        <article class="rp-historia ${abierto ? "abierta" : ""}">
            <button type="button" class="rp-historia-cabecera" data-historia="${p.id}" aria-expanded="${abierto}">
                <span class="rp-avatar" aria-hidden="true">${esc(iniciales(p.proveedor))}</span>
                <span class="rp-historia-texto">
                    <b>${esc(p.proveedor)}</b>
                    <small>${esc(hora(cuando))} · ${r.productos} ${r.productos === 1 ? "producto" : "productos"} · ${r.unidades} und${r.faltan ? ` · faltaron ${r.faltan}` : ""}</small>
                </span>
                <span class="rp-estado ${p.estado.toLowerCase()}">${ESTADOS_PEDIDO[p.estado] || esc(p.estado)}</span>
            </button>
            ${detalle}
        </article>`;
}

function htmlHistorial() {
    const h = rp.hist;

    if (h.datos === null) {
        return '<p class="rp-vacio">Cargando tus pedidos…</p>';
    }

    const filtrosEstado = [[null, "Todos"], ["RECIBIDO", "Recibidos"], ["ENVIADO", "Enviados"], ["BORRADOR", "Borradores"], ["CANCELADO", "Cancelados"]]
        .map(([valor, texto]) => `<button type="button" data-hist-estado="${valor ?? ""}" aria-pressed="${h.estado === valor}" class="${h.estado === valor ? "on" : ""}">${texto}</button>`)
        .join("");

    const proveedores = [...new Map(h.datos.map(p => [p.proveedor_id, p.proveedor])).entries()];
    const filtrosProveedor = proveedores.length > 1
        ? `<div class="rp-rapidas" role="group" aria-label="Filtrar por proveedor">
            <button type="button" data-hist-proveedor="" aria-pressed="${h.proveedor === null}" class="${h.proveedor === null ? "on" : ""}">Todos los proveedores</button>
            ${proveedores.map(([id, nombre]) => `<button type="button" data-hist-proveedor="${id}" aria-pressed="${h.proveedor === id}" class="${h.proveedor === id ? "on" : ""}">${esc(nombre)}</button>`).join("")}
           </div>`
        : "";

    const grupos = historial(h.datos, { estado: h.estado, proveedorId: h.proveedor });

    return `
        <div class="rp-rapidas" role="group" aria-label="Filtrar por estado">${filtrosEstado}</div>
        ${filtrosProveedor}
        ${grupos.length === 0
            ? `<p class="rp-vacio">${h.datos.length === 0 ? "Aún no tienes pedidos." : "No hay pedidos con ese filtro."}</p>`
            : grupos.map(g => `
                <h3 class="rp-sub">${esc(g.etiqueta)}</h3>
                ${g.pedidos.map(htmlPedidoHistorial).join("")}`).join("")}
        ${h.cargando ? '<p class="rp-vacio">Actualizando…</p>' : ""}`;
}

const hayAgenda = () => "contacts" in navigator && typeof navigator.contacts?.select === "function";

function htmlProveedor() {
    const f = rp.form;
    const pendiente = pby(rp.pendiente);

    return `
        <form class="rp-form" id="rpform" novalidate>
            ${hayAgenda() ? `<button type="button" class="rp-boton oscuro" data-agenda>Elegir de mis contactos</button>
            <small class="rp-ayuda">Se copian solos el nombre y el número.</small>` : ""}
            <label>Nombre
                <input id="rpnombre" required maxlength="80" autocomplete="off" value="${esc(f.nombre)}" placeholder="Por ejemplo, Mayorista Central">
            </label>
            <label>WhatsApp
                <input id="rpwhatsapp" required inputmode="tel" autocomplete="off" value="${esc(f.whatsapp)}" placeholder="987 654 321">
            </label>
            <fieldset>
                <legend>¿Qué días suele venir? (opcional)</legend>
                <div class="rp-dias">
                    ${CLAVES_DIAS.map(d => `<button type="button" data-dia="${d}" aria-pressed="${f.dias.has(d)}" class="${f.dias.has(d) ? "on" : ""}">${DIAS_CORTOS[d]}</button>`).join("")}
                </div>
            </fieldset>
            <button class="rp-boton lima" ${rp.ocupado ? "disabled" : ""}>${pendiente ? `Guardar y pedirle ${esc(pendiente.name)}` : "Guardar proveedor"}</button>
            ${f.id ? `<button type="button" class="rp-texto" data-activar="${f.id}" data-valor="${f.activo ? 0 : 1}">${f.activo ? "Desactivar proveedor" : "Volver a activar"}</button>` : ""}
        </form>`;
}

function pintar() {
    pintarInsignias();

    if (el("rp").classList.contains("hidden")) {
        return;
    }

    const titulos = { faltan: "Por acabarse", ordenes: "Orden de compra", historial: "Historial de pedidos", proveedor: rp.form?.id ? "Editar proveedor" : "Nuevo proveedor" };
    el("rptitulo").textContent = titulos[rp.vista];

    // Conservar el foco del buscador mientras se escribe
    const escribiendo = document.activeElement?.id === "rpbuscar";
    const posicion = escribiendo ? document.activeElement.selectionStart : null;

    el("rpcuerpo").innerHTML =
        rp.vista === "faltan" ? htmlFaltan() :
        rp.vista === "ordenes" ? htmlOrdenes() :
        rp.vista === "historial" ? htmlHistorial() :
        htmlProveedor();

    if (escribiendo && el("rpbuscar")) {
        el("rpbuscar").focus();
        el("rpbuscar").setSelectionRange(posicion, posicion);
    }
}

function irA(vista) {
    rp.anterior = rp.vista === "proveedor" || rp.vista === "historial" ? rp.anterior : rp.vista;
    rp.vista = vista;

    if (vista === "historial") {
        cargarHistorial();
    }

    pintar();
    el("rpcuerpo").scrollTo({ top: 0 });
}

function abrirFormulario(proveedor = null) {
    rp.form = proveedor
        ? { id: proveedor.id, nombre: proveedor.nombre, whatsapp: "+" + proveedor.whatsapp, dias: new Set(String(proveedor.dias_entrega || "").split(",").filter(Boolean)), activo: Number(proveedor.activo) === 1 }
        : { id: null, nombre: "", whatsapp: "", dias: new Set(), activo: true };
    irA("proveedor");
}

async function guardarProveedor() {
    const f = rp.form;
    f.nombre = el("rpnombre").value.trim();
    f.whatsapp = el("rpwhatsapp").value.trim();

    if (!f.nombre) {
        toast("Escribe el nombre del proveedor");
        return;
    }

    if (!normalizarWhatsapp(f.whatsapp)) {
        toast("Revisa el WhatsApp: 9 dígitos si es de Perú, o con el código de país");
        return;
    }

    rp.ocupado = true;

    try {
        const r = await api(f.id ? "/proveedores/actualizar" : "/proveedores", {
            method: "POST",
            body: JSON.stringify({ id: f.id, nombre: f.nombre, whatsapp: f.whatsapp, dias_entrega: [...f.dias] })
        });

        const nuevoId = f.id || r.id;
        const pendiente = rp.pendiente;
        rp.form = null;
        rp.vista = rp.anterior || "ordenes";
        rp.ocupado = false;
        await recargarProveedores();
        pintar();

        if (pendiente) {
            await asignar(pendiente, nuevoId);
        } else {
            toast("Proveedor guardado");
        }
    } catch (error) {
        toast(error.message);
    } finally {
        rp.ocupado = false;
        pintar();
    }
}

async function elegirDeAgenda() {
    try {
        const [c] = await navigator.contacts.select(["name", "tel"], { multiple: false });

        if (!c) {
            return;
        }

        el("rpnombre").value = (c.name && c.name[0]) || el("rpnombre").value;
        el("rpwhatsapp").value = (c.tel && c.tel[0]) || el("rpwhatsapp").value;
    } catch {
        // Si el usuario cierra la agenda no pasa nada
    }
}

// ---------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------

el("rpvolver").onclick = () => {
    if (rp.vista === "historial") {
        irA(rp.anterior || "ordenes");
    } else if (rp.vista === "proveedor") {
        rp.form = null;
        irA(rp.anterior || "ordenes");
    } else if (rp.vista === "ordenes" && rp.anterior === "faltan") {
        irA("faltan");
        rp.anterior = null;
    } else {
        cerrar();
    }
};

el("rpcuerpo").addEventListener("click", e => {
    const t = e.target.closest("button, a");

    if (!t || t.disabled) {
        return;
    }

    const d = t.dataset;

    if (d.pedir) agregar(Number(d.pedir));
    else if (d.todo !== undefined) agregarTodo();
    else if (d.irOrdenes !== undefined) irA("ordenes");
    else if (d.asignar) asignar(rp.pendiente, Number(d.asignar));
    else if (d.olvidar !== undefined) { rp.pendiente = null; pintar(); }
    else if (d.nuevoProveedor !== undefined) abrirFormulario();
    else if (d.editarProveedor) abrirFormulario(suppliers.find(s => s.id === Number(d.editarProveedor)));
    else if (d.irHistorial !== undefined) irA("historial");
    else if (d.historia) {
        const id = Number(d.historia);
        rp.hist.abierto = rp.hist.abierto === id ? null : id;
        pintar();
    }
    else if (d.histEstado !== undefined) { rp.hist.estado = d.histEstado || null; rp.hist.abierto = null; pintar(); }
    else if (d.histProveedor !== undefined) { rp.hist.proveedor = d.histProveedor ? Number(d.histProveedor) : null; rp.hist.abierto = null; pintar(); }
    else if (d.otros) {
        const id = Number(d.otros);
        rp.otros = rp.otros === id ? null : id;
        pintar();
    }
    else if (d.elegir) {
        rp.elegir = rp.elegir === d.elegir ? null : d.elegir;
        pintar();
    }
    else if (d.cant) {
        const [orden, pid, cantidad] = d.cant.split(":").map(Number);
        cambiarCantidad(orden, pid, cantidad);
    }
    else if (d.enviar) marcarEnviado(Number(d.enviar));   // el enlace sigue y abre WhatsApp
    else if (d.cancelar) cancelar(Number(d.cancelar));
    else if (d.recibir) recibir(Number(d.recibir));
    else if (d.dia) {
        rp.form.nombre = el("rpnombre").value;
        rp.form.whatsapp = el("rpwhatsapp").value;
        rp.form.dias.has(d.dia) ? rp.form.dias.delete(d.dia) : rp.form.dias.add(d.dia);
        pintar();
    }
    else if (d.agenda !== undefined) elegirDeAgenda();
    else if (d.activar) {
        api(Number(d.valor) ? "/proveedores/activar" : "/proveedores/desactivar", {
            method: "POST",
            body: JSON.stringify({ id: Number(d.activar) })
        }).then(async () => {
            rp.form = null;
            rp.vista = "ordenes";
            await recargarProveedores();
            await recargarPedidos();
            toast(Number(d.valor) ? "Proveedor activado" : "Proveedor desactivado; sus productos quedan sin proveedor");
        }).catch(error => toast(error.message));
    }
});

el("rpcuerpo").addEventListener("input", e => {
    if (e.target.id === "rpbuscar") {
        rp.busqueda = e.target.value;
        pintar();
    }
});

el("rpcuerpo").addEventListener("submit", e => {
    if (e.target.id === "rpform") {
        e.preventDefault();
        guardarProveedor();
    }
});

// Botones de entrada: menú lateral, escáner y alertas del panel
document.querySelectorAll("[data-reponer]").forEach(b =>
    b.onclick = () => abrir(b.dataset.reponer)
);

document.addEventListener("click", e => {
    const t = e.target.closest("[data-pedir-alerta]");

    if (t && !t.closest("#rp")) {
        abrir("faltan");
        agregar(Number(t.dataset.pedirAlerta));
    }
});

document.addEventListener("ci:reponer", e => abrir(e.detail?.vista || "faltan"));
document.addEventListener("ci:datos", pintarInsignias);

pintarInsignias();
