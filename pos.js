// Fase 2 · Escáner primero: vender y recibir apuntando la cámara al código.
// Se carga como módulo después de app.js y usa sus funciones globales
// (api, cargarDatos, products, sales, money, esc, toast, open, view).

import { Escaner, avisar, obtenerDetector } from "./escaner.js";
import {
    resolverCodigo, esRepetido, sumar, cambiar, totalDe, unidadesDe,
    montosSugeridos, vuelto, masVendidos, ventasDeHoy, porAcabarse, normalizarCodigo,
    buscarEnLista
} from "./pos-logica.js";
import { htmlClientesCobro, htmlTopeCobro, topeCobro, clientePorId, recargarClientes, abrirFiado } from "./fiado.js";

const el = id => document.getElementById(id);

const ICONO = {
    menos: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>',
    mas: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    buscar: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>'
};

// Fase 4 (E08): Fiado aparece solo si se eligió a quién
const MEDIOS = [["EFECTIVO", "Efectivo"], ["YAPE", "Yape"], ["PLIN", "Plin"], ["FIADO", "Fiado"]];
const UNIDADES_CAJA = [6, 12, 24, 30, 48];

const estado = {
    abierto: false,
    modo: "vender",
    carrito: [],
    recepcion: [],
    ultimo: null,
    empaques: [],
    datosListos: false,
    medio: "EFECTIVO",
    recibido: null,
    cliente: null,    // Fase 4: cliente de esta venta (opcional)
    guardando: false,
    nuevo: null,
    pedido: null      // Fase 3: orden de compra que se está recibiendo
};

const escaner = new Escaner(el("posvideo"), (codigo) => leer(codigo));

// En el celular se empieza a preparar el lector apenas carga la página
if (document.documentElement.classList.contains("pos-inicio")) {
    obtenerDetector().catch(() => {});
}

// ---------------------------------------------------------------
// Abrir y cerrar
// ---------------------------------------------------------------

async function abrir() {
    estado.abierto = true;
    el("pos").classList.remove("hidden");
    document.documentElement.classList.add("pos-abierta");
    document.documentElement.classList.remove("pos-inicio");
    pintar();
    cargarEmpaques();
    await encenderCamara();
}

function cerrar() {
    estado.abierto = false;
    escaner.detener();
    el("pos").classList.add("hidden");
    document.documentElement.classList.remove("pos-abierta", "pos-inicio");
    view("dashboard");
}

// Qué ve la persona mientras la cámara y el lector se preparan
const ESTADOS = {
    permiso: "Abriendo la cámara… Si el celular lo pide, toca Permitir.",
    lector: "Preparando el lector de códigos…"
};

escaner.alEstado = paso => {
    el("posestado").textContent = ESTADOS[paso] || "";
    el("posestado").classList.toggle("hidden", !ESTADOS[paso]);
};

async function encenderCamara() {
    el("possincamara").classList.add("hidden");

    try {
        await escaner.iniciar();
    } catch (error) {
        el("posestado").classList.add("hidden");
        console.warn("Cámara no disponible:", error);
        el("possincamaratexto").textContent =
            error?.name === "NotAllowedError"
                ? "No diste permiso para usar la cámara. Puedes activarlo en los ajustes del navegador, o escribir el código abajo."
                : "No encontramos una cámara. Puedes escribir el código abajo o usar un lector USB.";
        el("possincamara").classList.remove("hidden");
    }
}

// Si el celular se bloquea o se cambia de app, se libera la cámara
document.addEventListener("visibilitychange", () => {
    if (!estado.abierto) {
        return;
    }

    if (document.hidden) {
        escaner.detener();
    } else {
        encenderCamara();
    }
});

async function cargarEmpaques() {
    try {
        estado.empaques = await api("/empaques");
    } catch {
        // Si la API aún no tiene empaques, se sigue sin cajas
        estado.empaques = [];
    }
}

// ---------------------------------------------------------------
// Lectura de códigos
// ---------------------------------------------------------------

function leer(codigo) {
    const ahora = Date.now();

    if (!estado.abierto) {
        return;
    }

    // Mientras el mismo producto siga frente a la cámara no se suma otra vez;
    // al retirarlo y volver a apuntar, sí (así se escanean varios seguidos)
    if (esRepetido(codigo, estado.ultimo, ahora)) {
        estado.ultimo.visto = ahora;
        return;
    }

    estado.ultimo = { codigo: normalizarCodigo(codigo), momento: ahora, visto: ahora };

    // Con un panel abierto (cobro, alta de caja, pedidos) no se suma nada
    if (document.querySelector(".pos-panel:not(.hidden), .rp:not(.hidden)")) {
        return;
    }

    if (!estado.datosListos) {
        mostrarLeido("Cargando productos, espera un momento", false);
        return;
    }

    const r = resolverCodigo(codigo, products, estado.empaques);

    if (!r) {
        avisar(false);
        abrirNuevo(normalizarCodigo(codigo));
        return;
    }

    agregar(r.producto, r.unidades, r.tipo === "caja");
}

function agregar(producto, unidades, esCaja = false) {
    if (estado.modo === "vender") {
        const r = sumar(estado.carrito, producto.id, unidades, producto.stock);

        if (!r.ok) {
            avisar(false);
            mostrarLeido(`Solo quedan ${r.disponible} de ${producto.name}`, false);
            return;
        }

        estado.carrito = r.lista;
    } else {
        // Fase 3: al recibir un pedido solo cuenta lo que se pidió
        if (estado.pedido && !estado.pedido.items.some(i => i.producto_id === producto.id)) {
            avisar(false);
            mostrarLeido(`${producto.name} no está en este pedido`, false);
            return;
        }

        estado.recepcion = sumar(estado.recepcion, producto.id, unidades).lista;
    }

    avisar(true);
    mostrarLeido(`+${unidades} ${producto.name}${esCaja ? " (caja)" : ""}`, true);
    pintar();
}

let temporizadorLeido;

function mostrarLeido(texto, bien) {
    const caja = el("posleido");
    caja.textContent = texto;
    caja.classList.toggle("error", !bien);
    caja.classList.remove("hidden");
    el("posmarco").classList.toggle("leido", bien);
    el("posmarco").classList.toggle("error", !bien);

    clearTimeout(temporizadorLeido);
    temporizadorLeido = setTimeout(() => {
        caja.classList.add("hidden");
        el("posmarco").classList.remove("leido", "error");
    }, 1400);
}

// Lectores USB o Bluetooth: escriben el código muy rápido y terminan con Enter
let teclado = { texto: "", ultima: 0 };

document.addEventListener("keydown", e => {
    if (!estado.abierto || e.target.closest?.("input, textarea, select, dialog")) {
        return;
    }

    const ahora = Date.now();

    if (ahora - teclado.ultima > 100) {
        teclado.texto = "";
    }

    teclado.ultima = ahora;

    if (e.key === "Enter" && teclado.texto.length >= 4) {
        // Cada lectura del lector USB es intencional, aunque repita el código
        estado.ultimo = null;
        leer(teclado.texto);
        teclado.texto = "";
    } else if (e.key.length === 1) {
        teclado.texto += e.key;
    }
});

el("posmanual").onsubmit = e => {
    e.preventDefault();
    const codigo = el("poscodigo").value;

    if (codigo.trim()) {
        estado.ultimo = null;
        leer(codigo);
        el("poscodigo").value = "";
    }
};

// ---------------------------------------------------------------
// Pantalla principal: cámara arriba, lista abajo
// ---------------------------------------------------------------

function pintar() {
    const vender = estado.modo === "vender";

    el("modovender").classList.toggle("on", vender);
    el("modorecibir").classList.toggle("on", !vender);
    el("modovender").setAttribute("aria-pressed", vender);
    el("modorecibir").setAttribute("aria-pressed", !vender);

    el("pospista").textContent = vender
        ? "Apunta al código: cada lectura suma 1"
        : "Escanea la caja: suma la caja completa";

    const hoy = ventasDeHoy(sales);
    el("poshoy").textContent = `Hoy ${money(hoy.total)}`;

    const faltan = porAcabarse(products);
    el("posbadge").textContent = faltan.length;
    el("posbadge").classList.toggle("hidden", faltan.length === 0);

    // Buscar en la lista sin escanear y, al vender, botones de un toque con lo más vendido
    el("posrapidos").innerHTML =
        `<button type="button" class="pos-buscarchip" data-catalogo>${ICONO.buscar} Buscar en la lista</button>` +
        (vender
            ? masVendidos(sales, products).map(p =>
                `<button type="button" data-rapido="${p.id}">+ ${esc(p.name)}</button>`
            ).join("")
            : "");

    el("postitulo").textContent = vender ? "" : "Llegó del proveedor";
    el("postitulo").classList.toggle("hidden", vender);

    if (!vender && estado.pedido) {
        pintarPedido();
        return;
    }

    const lista = vender ? estado.carrito : estado.recepcion;

    el("poslista").innerHTML = lista.length === 0
        ? `<p class="pos-vacio">${!estado.datosListos
            ? "Conectando con el servidor para traer tus productos. La primera vez del día puede tardar hasta un minuto."
            : vender
            ? "Apunta la cámara al código. Escanear el mismo producto otra vez suma uno; lo que se vende seguido está en los botones de arriba."
            : "Escanea cada caja tal como llega. Si su código ya está registrado, suma todas sus unidades de una vez."}</p>`
        : lista.map(x => {
            const p = pby(x.pid);
            const detalle = vender
                ? `${money(p?.price)} c/u · ${money((p?.price || 0) * x.qty)}`
                : `Quedará en ${(p?.stock || 0) + x.qty}`;

            return `
                <div class="pos-fila">
                    <div class="pos-cant">${vender ? x.qty + "×" : "+" + x.qty}</div>
                    <div class="pos-nombre"><b>${esc(p?.name || "Producto")}</b><small>${detalle}</small></div>
                    <button type="button" class="pos-menos" data-menos="${x.pid}" aria-label="Quitar uno de ${esc(p?.name || "")}">${ICONO.menos}</button>
                    <button type="button" class="pos-mas" data-mas="${x.pid}" aria-label="Agregar uno de ${esc(p?.name || "")}">${ICONO.mas}</button>
                </div>`;
        }).join("");

    const accion = el("posaccion");

    if (vender) {
        accion.className = "pos-accion";
        accion.innerHTML = `<span>Cobrar</span><span>${money(totalDe(estado.carrito, products))}</span>`;
        accion.disabled = estado.carrito.length === 0;
    } else {
        accion.className = "pos-accion oscuro centro";
        accion.textContent = `Sumar ${unidadesDe(estado.recepcion)} al stock`;
        accion.disabled = estado.recepcion.length === 0 || estado.guardando;
    }
}

// ---------------------------------------------------------------
// Fase 3: recibir una orden de compra escaneando lo que llegó.
// Lo que no se escanea queda como faltante en el pedido.
// ---------------------------------------------------------------

function pintarPedido() {
    const p = estado.pedido;
    const llego = pid => estado.recepcion.find(x => x.pid === pid)?.qty || 0;
    const completo = p.items.every(i => llego(i.producto_id) >= i.cantidad);

    el("postitulo").innerHTML = `Pedido de ${esc(p.proveedor)}
        <button type="button" class="pos-mini" id="pedidotodo" ${completo ? "disabled" : ""}>Llegó todo</button>
        <button type="button" class="pos-mini" id="pedidosoltar">Otra entrada</button>`;

    el("poslista").innerHTML = p.items.map(i => {
        const n = llego(i.producto_id);
        const clase = n >= i.cantidad ? "ok" : (n > 0 ? "medio" : "");

        return `
            <div class="pos-fila pos-pedido ${clase}">
                <div class="pos-cant">${n}<small>/${i.cantidad}</small></div>
                <div class="pos-nombre"><b>${esc(i.nombre)}</b><small>${n >= i.cantidad ? "Completo" : `Faltan ${i.cantidad - n}`}</small></div>
                <button type="button" class="pos-menos" data-menos="${i.producto_id}" aria-label="Quitar uno de ${esc(i.nombre)}">${ICONO.menos}</button>
                <button type="button" class="pos-mas" data-mas="${i.producto_id}" aria-label="Agregar uno de ${esc(i.nombre)}">${ICONO.mas}</button>
            </div>`;
    }).join("");

    const accion = el("posaccion");
    accion.className = "pos-accion oscuro centro";
    accion.textContent = completo ? "Guardar: llegó completo" : "Guardar con faltantes";
    accion.disabled = estado.guardando;
}

el("postitulo").addEventListener("click", e => {
    if (e.target.id === "pedidotodo" && estado.pedido) {
        estado.recepcion = estado.pedido.items.map(i => ({ pid: i.producto_id, qty: i.cantidad }));
        avisar(true);
        pintar();
    } else if (e.target.id === "pedidosoltar") {
        estado.pedido = null;
        estado.recepcion = [];
        pintar();
    }
});

document.addEventListener("ci:recibir-pedido", e => {
    estado.pedido = e.detail;
    estado.modo = "recibir";
    estado.recepcion = [];
    estado.ultimo = null;

    if (estado.abierto) {
        pintar();
    } else {
        abrir();
    }
});

async function guardarPedido() {
    const p = estado.pedido;
    estado.guardando = true;
    pintar();

    try {
        const r = await api("/pedidos/recibir", {
            method: "POST",
            body: JSON.stringify({
                pedido_id: p.id,
                items: estado.recepcion.map(x => ({ producto_id: x.pid, cantidad: x.qty }))
            })
        });

        estado.pedido = null;
        estado.recepcion = [];
        await cargarDatos();
        toast(r.faltantes.length === 0
            ? `Pedido completo: ${r.unidades} unidades sumadas al stock`
            : `Guardado. Faltó: ${r.faltantes.map(f => `${f.falta} de ${f.nombre}`).join(", ")}`);
    } catch (error) {
        toast(error.message);
    } finally {
        estado.guardando = false;
        pintar();
    }
}

el("modovender").onclick = () => { estado.modo = "vender"; estado.ultimo = null; pintar(); };
el("modorecibir").onclick = () => { estado.modo = "recibir"; estado.ultimo = null; pintar(); };

el("posrapidos").onclick = e => {
    if (e.target.closest("[data-catalogo]")) {
        abrirCatalogo();
        return;
    }

    const id = e.target.closest("[data-rapido]")?.dataset.rapido;

    if (id) {
        const p = pby(id);
        p && agregar(p, 1);
    }
};

el("poslista").onclick = e => {
    const mas = e.target.closest("[data-mas]")?.dataset.mas;
    const menos = e.target.closest("[data-menos]")?.dataset.menos;
    const id = Number(mas || menos);

    if (id) {
        cambiarCantidad(id, mas ? 1 : -1);
    }
};

// + y − sobre una fila de la venta o de lo que llegó
function cambiarCantidad(id, delta) {
    if (estado.modo === "vender") {
        const p = pby(id);

        if (delta > 0 && (estado.carrito.find(x => x.pid === id)?.qty || 0) >= (p?.stock || 0)) {
            avisar(false);
            toast(`Solo quedan ${p?.stock || 0} de ${p?.name || "este producto"}`);
            return;
        }

        estado.carrito = cambiar(estado.carrito, id, delta, p?.stock ?? Infinity);
    } else {
        estado.recepcion = cambiar(estado.recepcion, id, delta);
    }

    pintar();
}

// ---------------------------------------------------------------
// Buscar en la lista: agregar productos tocando, sin escanear.
// Sirve para lo que no tiene código, o cuando es más rápido buscarlo.
// ---------------------------------------------------------------

function abrirCatalogo() {
    el("catalogobuscar").value = "";
    pintarCatalogo();
    mostrar("poscatalogo");
}

function pintarCatalogo() {
    const vender = estado.modo === "vender";
    const lista = vender ? estado.carrito : estado.recepcion;
    const cuanto = id => lista.find(x => x.pid === id)?.qty || 0;

    // Al recibir un pedido, solo lo que se pidió
    const base = !vender && estado.pedido
        ? products.filter(p => estado.pedido.items.some(i => i.producto_id === p.id))
        : products;

    const encontrados = buscarEnLista(base, el("catalogobuscar").value, sales).slice(0, 60);

    el("catalogotitulo").textContent = vender ? "Agregar a la venta" : "Agregar a lo que llegó";

    el("catalogolista").innerHTML = encontrados.length === 0
        ? '<p class="pos-vacio">No hay productos con ese nombre o código.</p>'
        : encontrados.map(p => {
            const n = cuanto(p.id);
            const agotado = vender && p.stock <= 0;
            const detalle = vender
                ? (agotado ? "Sin stock" : `${money(p.price)} · quedan ${p.stock}`)
                : `Hay ${p.stock}`;

            return `
                <div class="pos-fila pos-cat${n > 0 ? " elegido" : ""}">
                    <button type="button" class="pos-cat-nombre" data-cat-mas="${p.id}" ${agotado ? "disabled" : ""}>
                        <b>${esc(p.name)}</b><small>${detalle}</small>
                    </button>
                    ${n > 0 ? `
                        <button type="button" class="pos-menos" data-cat-menos="${p.id}" aria-label="Quitar uno de ${esc(p.name)}">${ICONO.menos}</button>
                        <span class="pos-cat-cant" aria-label="${n} en la ${vender ? "venta" : "recepción"}">${n}</span>` : ""}
                    <button type="button" class="pos-mas" data-cat-mas="${p.id}" aria-label="Agregar uno de ${esc(p.name)}" ${agotado ? "disabled" : ""}>${ICONO.mas}</button>
                </div>`;
        }).join("");

    const accion = el("catalogolisto");

    if (vender) {
        accion.innerHTML = `<span>Listo · ${unidadesDe(estado.carrito)} en la venta</span><span>${money(totalDe(estado.carrito, products))}</span>`;
    } else {
        accion.innerHTML = `<span>Listo · ${unidadesDe(estado.recepcion)} unidades</span><span></span>`;
    }
}

el("catalogobuscar").oninput = pintarCatalogo;

// Enter en el buscador agrega el primero de la lista (útil con teclado)
el("catalogobuscar").onkeydown = e => {
    if (e.key === "Enter") {
        e.preventDefault();
        el("catalogolista").querySelector("[data-cat-mas]:not(:disabled)")?.click();
    }
};

el("catalogolista").onclick = e => {
    const mas = e.target.closest("[data-cat-mas]")?.dataset.catMas;
    const menos = e.target.closest("[data-cat-menos]")?.dataset.catMenos;

    if (mas) {
        const p = pby(mas);
        p && agregar(p, 1);
    } else if (menos) {
        cambiarCantidad(Number(menos), -1);
    }

    pintarCatalogo();
};

el("catalogovolver").onclick = el("catalogolisto").onclick = () => {
    mostrar("poscatalogo", false);
    estado.ultimo = null;
    pintar();
};

el("posaccion").onclick = () =>
    estado.modo === "vender" ? abrirCobro() :
    estado.pedido ? guardarPedido() : guardarRecepcion();

async function guardarRecepcion() {
    if (estado.recepcion.length === 0 || estado.guardando) {
        return;
    }

    estado.guardando = true;
    pintar();

    try {
        const r = await api("/recepciones", {
            method: "POST",
            body: JSON.stringify({
                items: estado.recepcion.map(x => ({ producto_id: x.pid, cantidad: x.qty }))
            })
        });

        estado.recepcion = [];
        await cargarDatos();
        toast(`Listo: ${r.unidades} unidades sumadas al stock`);
    } catch (error) {
        toast(error.message);
    } finally {
        estado.guardando = false;
        pintar();
    }
}

// ---------------------------------------------------------------
// Cobro: medio de pago y vuelto con un toque
// ---------------------------------------------------------------

const mostrar = (id, si = true) => el(id).classList.toggle("hidden", !si);

function abrirCobro() {
    if (estado.carrito.length === 0) {
        return;
    }

    estado.medio = "EFECTIVO";
    estado.recibido = totalDe(estado.carrito, products);
    pintarCobro();
    mostrar("poscobro");
}

function pintarCobro() {
    const total = totalDe(estado.carrito, products);
    const unidades = unidadesDe(estado.carrito);

    el("cobrounidades").textContent = `Total · ${unidades} ${unidades === 1 ? "producto" : "productos"}`;
    el("cobrototal").textContent = money(total);

    // Fase 4: a quién se le vende; sin cliente no se puede fiar
    if (!clientePorId(estado.cliente)) {
        estado.cliente = null;
    }

    if (estado.medio === "FIADO" && !estado.cliente) {
        estado.medio = "EFECTIVO";
    }

    el("cobrocliente").innerHTML = htmlClientesCobro(estado.cliente);

    el("cobromedios").innerHTML = MEDIOS.map(([clave, nombre]) => {
        const fiado = clave === "FIADO";
        const bloqueado = fiado && !estado.cliente;
        return `<button type="button" class="pos-opcion${fiado ? " fiado" : ""}${estado.medio === clave ? " on" : ""}" data-medio="${clave}" aria-pressed="${estado.medio === clave}"${bloqueado ? ` disabled title="Para fiar, primero toca a quién"` : ""}>${nombre}</button>`;
    }).join("");

    const efectivo = estado.medio === "EFECTIVO";
    const fiado = estado.medio === "FIADO";
    mostrar("cobroefectivo", efectivo);
    mostrar("cobroqr", !efectivo && !fiado);
    mostrar("cobrofiado", fiado);

    const tope = fiado ? topeCobro(estado.cliente, total) : null;
    el("cobrar").textContent = tope
        ? `${tope.pasa ? "Anotar igual a" : "Anotar a la cuenta de"} ${tope.cliente.nombre.split(" ")[0]}`
        : "Confirmar venta";

    if (fiado) {
        el("cobrofiado").innerHTML = htmlTopeCobro(estado.cliente, total);
        return;
    }

    if (efectivo) {
        el("cobrobilletes").innerHTML = montosSugeridos(total).map((m, i) =>
            `<button type="button" class="pos-opcion${estado.recibido === m ? " on" : ""}" data-recibido="${m}">${i === 0 ? "Exacto" : "S/ " + m}</button>`
        ).join("");

        el("cobrovuelto").textContent = money(vuelto(total, estado.recibido ?? total));
    } else {
        const qr = localStorage.getItem("ci_qr_" + estado.medio);
        const nombre = estado.medio === "YAPE" ? "Yape" : "Plin";

        el("cobroqrimg").classList.toggle("hidden", !qr);
        el("cobroqrimg").alt = `QR de ${nombre} del negocio`;

        if (qr) {
            el("cobroqrimg").src = qr;
        }

        el("cobroqrtexto").textContent = qr
            ? `Que lo escanee con ${nombre}. Confirma cuando veas el aviso del pago.`
            : `Agrega una vez la imagen de tu QR de ${nombre} y aparecerá aquí en cada cobro.`;

        el("cobroqrbotontexto").textContent = qr ? "Cambiar mi QR" : "Elegir la imagen de mi QR";
    }
}

el("cobromedios").onclick = e => {
    const medio = e.target.closest("[data-medio]")?.dataset.medio;

    if (medio) {
        estado.medio = medio;
        pintarCobro();
    }
};

// Fase 4: elegir cliente, ninguno o uno nuevo
el("cobrocliente").onclick = e => {
    const t = e.target.closest("button");

    if (!t) {
        return;
    }

    if (t.dataset.cliente) {
        estado.cliente = Number(t.dataset.cliente);
        pintarCobro();
    } else if (t.dataset.clienteNinguno !== undefined) {
        estado.cliente = null;
        pintarCobro();
    } else if (t.dataset.clienteNuevo !== undefined) {
        abrirFiado("cliente", { desdeCobro: true });
    }
};

document.addEventListener("ci:cliente-elegido", e => {
    estado.cliente = e.detail.id;
    pintarCobro();
});

document.addEventListener("ci:clientes", () => {
    if (!el("poscobro").classList.contains("hidden")) {
        pintarCobro();
    }
});

el("cobrobilletes").onclick = e => {
    const monto = e.target.closest("[data-recibido]")?.dataset.recibido;

    if (monto) {
        estado.recibido = Number(monto);
        pintarCobro();
    }
};

// El QR del negocio se guarda solo en este celular
el("cobroqrarchivo").onchange = e => {
    const archivo = e.target.files?.[0];

    if (!archivo) {
        return;
    }

    const lector = new FileReader();

    lector.onload = () => {
        const imagen = new Image();

        imagen.onload = () => {
            // Se reduce para que quepa en el almacenamiento del navegador
            const lado = Math.min(600, imagen.width, imagen.height) || 600;
            const lienzo = document.createElement("canvas");
            const escala = lado / Math.max(imagen.width, imagen.height);
            lienzo.width = Math.round(imagen.width * escala);
            lienzo.height = Math.round(imagen.height * escala);
            lienzo.getContext("2d").drawImage(imagen, 0, 0, lienzo.width, lienzo.height);

            try {
                localStorage.setItem("ci_qr_" + estado.medio, lienzo.toDataURL("image/png"));
            } catch {
                toast("La imagen es muy grande, prueba con otra");
            }

            pintarCobro();
        };

        imagen.src = lector.result;
    };

    lector.readAsDataURL(archivo);
    e.target.value = "";
};

el("cobrovolver").onclick = () => mostrar("poscobro", false);

el("cobrar").onclick = async () => {
    if (estado.guardando) {
        return;
    }

    estado.guardando = true;
    el("cobrar").disabled = true;

    try {
        const venta = await api("/ventas", {
            method: "POST",
            body: JSON.stringify({
                items: estado.carrito.map(x => ({ producto_id: x.pid, cantidad: x.qty })),
                medio_pago: estado.medio,
                recibido: estado.medio === "EFECTIVO" ? estado.recibido : undefined,
                cliente_id: estado.cliente ?? undefined,
                // Si la pantalla mostró que pasa el tope y aun así se anota, va a propósito
                pasar_tope: estado.medio === "FIADO" ? Boolean(topeCobro(estado.cliente, totalDe(estado.carrito, products))?.pasa) : undefined
            })
        });

        estado.carrito = [];
        estado.cliente = null;
        mostrar("poscobro", false);

        el("listototal").textContent = money(venta.total);
        el("listovuelto").textContent = venta.medio_pago === "FIADO" && venta.cliente
            ? `Anotado a la cuenta de ${venta.cliente.nombre}. Ahora debe ${money(venta.cliente.saldo)}.`
            : venta.vuelto > 0
            ? `Da ${money(venta.vuelto)} de vuelto.`
            : venta.medio_pago && venta.medio_pago !== "EFECTIVO"
                ? `Pagado con ${venta.medio_pago === "YAPE" ? "Yape" : "Plin"}.`
                : "Pago exacto.";
        mostrar("poslisto");

        if (venta.cliente) {
            recargarClientes();
        }

        await cargarDatos();
    } catch (error) {
        avisar(false);
        toast(error.message);

        // Si cambió el saldo de su cliente (por ejemplo, pasa el tope), se muestra al día
        if (estado.cliente) {
            recargarClientes();
        }
    } finally {
        estado.guardando = false;
        el("cobrar").disabled = false;
        pintar();
    }
};

el("listoseguir").onclick = () => {
    mostrar("poslisto", false);
    estado.ultimo = null;
};

// ---------------------------------------------------------------
// Código nuevo: crear el producto o registrarlo como caja
// ---------------------------------------------------------------

function abrirNuevo(codigo) {
    estado.nuevo = { codigo, producto: null, unidades: 12, paso: 1 };
    el("nuevobuscar").value = "";
    pintarNuevo();
    mostrar("posnuevo");
}

function pintarNuevo() {
    const n = estado.nuevo;

    el("nuevocodigo").textContent = n.codigo;
    mostrar("nuevopaso1", n.paso === 1);
    mostrar("nuevopaso2", n.paso === 2);
    mostrar("nuevopaso3", n.paso === 3);

    if (n.paso === 2) {
        const q = el("nuevobuscar").value.trim().toLowerCase();

        el("nuevoproductos").innerHTML = products
            .filter(p => p.active && (p.name + " " + p.code + " " + p.barcode).toLowerCase().includes(q))
            .slice(0, 30)
            .map(p => `<button type="button" data-producto="${p.id}"><b>${esc(p.name)}</b><small>${esc(p.code)} · stock ${p.stock}</small></button>`)
            .join("") || '<p class="pos-vacio">Sin coincidencias.</p>';
    }

    if (n.paso === 3) {
        el("nuevonombre").textContent = n.producto.name;
        el("nuevounidades").textContent = n.unidades;
        el("nuevorapidas").innerHTML = UNIDADES_CAJA.map(u =>
            `<button type="button" class="pos-opcion${n.unidades === u ? " on" : ""}" data-unidades="${u}">${u}</button>`
        ).join("");
    }
}

el("nuevocerrar").onclick = () => mostrar("posnuevo", false);

el("nuevocrear").onclick = () => {
    const codigo = estado.nuevo.codigo;
    mostrar("posnuevo", false);
    open();
    el("barcode").value = codigo;
    el("name").focus();
};

el("nuevocaja").onclick = () => {
    estado.nuevo.paso = 2;
    pintarNuevo();
};

el("nuevobuscar").oninput = pintarNuevo;

el("nuevoproductos").onclick = e => {
    const id = e.target.closest("[data-producto]")?.dataset.producto;

    if (id) {
        estado.nuevo.producto = pby(id);
        estado.nuevo.paso = 3;
        pintarNuevo();
    }
};

el("nuevorapidas").onclick = e => {
    const u = e.target.closest("[data-unidades]")?.dataset.unidades;

    if (u) {
        estado.nuevo.unidades = Number(u);
        pintarNuevo();
    }
};

el("nuevomenos").onclick = () => {
    estado.nuevo.unidades = Math.max(2, estado.nuevo.unidades - 1);
    pintarNuevo();
};

el("nuevomas").onclick = () => {
    estado.nuevo.unidades = Math.min(1000, estado.nuevo.unidades + 1);
    pintarNuevo();
};

el("nuevoguardar").onclick = async () => {
    const n = estado.nuevo;

    try {
        await api("/empaques", {
            method: "POST",
            body: JSON.stringify({
                producto_id: n.producto.id,
                codigo: n.codigo,
                unidades: n.unidades
            })
        });

        await cargarEmpaques();
        mostrar("posnuevo", false);
        toast(`Caja de ${n.unidades} guardada. La próxima vez se suma sola.`);
        agregar(n.producto, n.unidades, true);
    } catch (error) {
        toast(error.message);
    }
};

// ---------------------------------------------------------------
// Inicio
// ---------------------------------------------------------------

document.addEventListener("ci:datos", () => {
    estado.datosListos = true;

    if (estado.abierto) {
        pintar();
    }
});

estado.datosListos = products.length > 0;

document.querySelectorAll("[data-pos]").forEach(b => b.onclick = abrir);
el("poscerrar").onclick = cerrar;
el("possincamarareintentar").onclick = encenderCamara;

// En el celular la app abre directo en el escáner (después de entrar)
if (matchMedia("(max-width: 700px)").matches) {
    if (window.ciSesion?.()) {
        abrir();
    } else {
        document.addEventListener("ci:sesion", () => abrir(), { once: true });
    }
}

// App instalable: el service worker guarda la app para que abra rápido
if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
}
