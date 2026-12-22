// Para probar con el backend local:
// localStorage.setItem("ci_api", "http://localhost:3000/api")
const API =
    localStorage.getItem("ci_api") ||
    "https://control-inventario-api-3afl.onrender.com/api";

let products = [];
let moves = [];
let sales = [];
let suppliers = [];   // Fase 3: proveedores
let orders = [];      // Fase 3: órdenes de compra en borrador o enviadas
let cart = [];

const $ = x => document.getElementById(x);

const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;"
}[c]));

const pby = id => products.find(p => p.id === +id);

const money = n => "S/ " + Number(n || 0).toFixed(2);

// D6: la API devuelve la fecha en UTC con "Z"; se muestra en hora local.
// Si llega una fecha antigua sin zona, se interpreta como UTC.
const toDate = d => new Date(
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(d || "")
        ? d.replace(" ", "T") + "Z"
        : d
);

const fdate = d => toDate(d).toLocaleString("es-PE", {
    dateStyle: "short",
    timeStyle: "short"
});

const state = p =>
    p.stock <= 0 ? ["Agotado", "out"] :
    p.stock <= p.min ? ["Stock bajo", "low"] :
    ["Disponible", "ok"];

const empty = n =>
    `<tr><td colspan="${n}" class="empty">Sin registros.</td></tr>`;

const toast = t => {
    $("toast").textContent = t;
    $("toast").classList.add("show");

    setTimeout(() => {
        $("toast").classList.remove("show");
    }, 2600);
};

// Comunicación con el backend
async function api(ruta, opciones = {}) {
    // CDI-25: si la API tarda (Render "despertando"), se muestra un aviso
    const aviso = setTimeout(
        () => $("conexion").classList.remove("hidden"),
        1500
    );

    let respuesta;

    try {
        respuesta = await fetch(API + ruta, {
            ...opciones,
            headers: {
                "Content-Type": "application/json",
                ...(opciones.headers || {})
            }
        });
    } catch {
        throw new Error("No se pudo conectar con el servidor");
    } finally {
        clearTimeout(aviso);
        $("conexion").classList.add("hidden");
    }

    let datos = {};

    try {
        datos = await respuesta.json();
    } catch {
        // Render responde texto mientras arranca
        if (respuesta.status === 503) {
            throw new Error("El servidor está iniciando, intenta en unos segundos");
        }
    }

    if (!respuesta.ok) {
        throw new Error(datos.error || "Error en la API");
    }

    return datos;
}

// Convertir los nombres de la base de datos
// a los nombres utilizados por el frontend
function adaptarProducto(p) {
    return {
        id: Number(p.id),
        name: p.nombre,
        code: p.codigo,
        // Código de barras para escanear (opcional); el interno es `code`
        barcode: p.codigo_barras || "",
        category: p.categoria || "",
        unit: p.unidad || "UND",
        stock: Number(p.stock),
        min: Number(p.stock_minimo),
        price: Number(p.precio_venta || 0),
        cost: Number(p.costo || 0),
        active: Number(p.activo) !== 0,
        // Fase 3: proveedor principal, máximo y de cuánto en cuánto se pide
        supplier: p.proveedor_id ? Number(p.proveedor_id) : null,
        max: p.stock_maximo ? Number(p.stock_maximo) : null,
        multiple: p.multiplo_pedido ? Number(p.multiplo_pedido) : null
    };
}

function adaptarMovimiento(m) {
    return {
        id: Number(m.id),
        date: m.created_at,
        pid: Number(m.producto_id),
        type: m.tipo,
        qty: Number(m.cantidad),
        reason: m.observacion || ""
    };
}

// ---------------------------------------------------------------
// Cargar información desde la API
// ---------------------------------------------------------------

async function cargarDatos() {
    try {
        const [productos, movimientos, ventas, proveedores, pedidos] = await Promise.all([
            api("/productos"),
            api("/movimientos"),
            api("/ventas"),
            // Fase 3: si la API aún no tiene proveedores, la app sigue sin ellos
            api("/proveedores").catch(() => []),
            api("/pedidos?estado=BORRADOR,ENVIADO").catch(() => [])
        ]);

        products = productos.map(adaptarProducto);
        moves = movimientos.map(adaptarMovimiento);
        sales = ventas;

        guardarCopia({ productos, ventas, proveedores, pedidos });
        suppliers = proveedores;
        orders = pedidos;

        render();

        // Fase 2: avisa al escáner (pos.js) que hay datos nuevos
        document.dispatchEvent(new Event("ci:datos"));

        return true;
    } catch (error) {
        console.error("Error al cargar datos:", error);
        toast("Error al cargar datos: " + error.message);

        return false;
    }
}

// Opciones de producto filtradas por texto (selector con búsqueda)
function productOptions(lista, q) {
    const texto = q.toLowerCase();

    return lista
        .filter(p => (p.name + " " + p.code + " " + p.barcode).toLowerCase().includes(texto))
        .map(p => `
            <option value="${p.id}">
                ${esc(p.name)} · ${esc(p.code)} (stock ${p.stock})
            </option>
        `).join("");
}

function fillSelect(selectId, searchId, lista) {
    const prev = $(selectId).value;

    $(selectId).innerHTML =
        productOptions(lista, $(searchId).value) ||
        '<option value="">Sin coincidencias</option>';

    if ([...$(selectId).options].some(o => o.value === prev)) {
        $(selectId).value = prev;
    }
}

// Renderizar toda la información
function render() {
    const active = products.filter(p => p.active);
    const alerts = active.filter(p => p.stock <= p.min);

    // El panel principal (Tu bodega) lo pinta panel.js con GET /api/panel

    // Búsqueda y filtro
    const q = $("search").value.toLowerCase();
    const cat = $("cat").value;

    const list = active.filter(p =>
        (p.name + " " + p.code + " " + p.barcode).toLowerCase().includes(q) &&
        (!cat || p.category === cat)
    );

    // Catálogo de productos
    $("ptable").innerHTML = list.map(p => `
        <tr>
            <td>
                <b>${esc(p.name)}</b><br>
                <small>${esc(p.unit)}</small>
            </td>
            <td>${esc(p.code)}${p.barcode ? `<br><small>${esc(p.barcode)}</small>` : ""}</td>
            <td>${esc(p.category)}</td>
            <td>${money(p.price)}</td>
            <td>${p.stock}</td>
            <td>${p.min}</td>
            <td>
                <span class="badge ${state(p)[1]}">
                    ${state(p)[0]}
                </span>
            </td>
            <td>
                <button class="secondary" data-edit="${p.id}">
                    Editar
                </button>
                <button class="secondary" data-off="${p.id}">
                    Desactivar
                </button>
            </td>
        </tr>
    `).join("") || empty(8);

    // Historial de movimientos
    // La API devuelve los movimientos en orden descendente
    $("mtable").innerHTML = moves
        .map(m => `
            <tr>
                <td>${fdate(m.date)}</td>
                <td>${esc(pby(m.pid)?.name || "Producto")}</td>
                <td>${esc(m.type)}</td>
                <td>${m.qty}</td>
                <td>${esc(m.reason)}</td>
            </tr>
        `).join("") || empty(5);

    // Todas las alertas
    $("allalerts").innerHTML =
        alerts.map(ahtml).join("") ||
        '<p class="empty">Todos los productos tienen stock suficiente.</p>';

    // Categorías
    const prev = $("cat").value;
    const cats = [...new Set(active.map(p => p.category))];

    $("cat").innerHTML =
        '<option value="">Todas las categorías</option>' +
        cats.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join("");

    $("cat").value = cats.includes(prev) ? prev : "";

    // Chips de categoría: un toque filtra (el select queda oculto y guarda el valor)
    $("catchips").innerHTML = ["", ...cats].map(c => `
        <button type="button" data-cat="${esc(c)}" aria-pressed="${$("cat").value === c}">
            ${c ? esc(c) : "Todas"}
        </button>
    `).join("");

    // Cuántas alertas hay, junto a Alertas en el menú
    $("navalertas").textContent = alerts.length;
    $("navalertas").classList.toggle("hidden", alerts.length === 0);

    // Fase 3: proveedores activos en la ficha del producto
    const provPrev = $("supplier").value;

    $("supplier").innerHTML =
        '<option value="">Sin proveedor</option>' +
        suppliers
            .filter(s => Number(s.activo) === 1)
            .map(s => `<option value="${s.id}">${esc(s.nombre)}</option>`)
            .join("");

    $("supplier").value = provPrev;

    // Productos disponibles para movimientos y ventas
    fillSelect("mp", "mpsearch", active);
    fillSelect("vp", "vpsearch", active.filter(p => p.stock > 0));

    renderSales();
}

// Generar tarjeta de alerta: el stock en un cuadro de color, cuánto falta para el
// mínimo y "+ Pedido" (lo atiende reponer.js), o "En el pedido" si ya está en una orden
const enBorrador = id => orders.some(o =>
    o.estado === "BORRADOR" && (o.items || []).some(i => Number(i.producto_id) === Number(id))
);

function ahtml(p) {
    const color = p.stock <= 0 || p.stock * 2 < p.min ? "rojo" : "ambar";
    const ancho = p.min > 0 ? Math.max(2, Math.min(100, Math.round(100 * p.stock / p.min))) : 2;
    const accion = enBorrador(p.id)
        ? '<span class="alerta-puesto">En el pedido</span>'
        : `<button type="button" class="alerta-pedir" data-pedir-alerta="${p.id}">+ Pedido</button>`;

    return `
        <div class="alerta">
            <div class="alerta-stock ${color}">
                <strong>${p.stock}</strong>
                <span>${p.stock === 1 ? "queda" : "quedan"}</span>
            </div>
            <div class="alerta-nombre">
                <b>${esc(p.name)}</b>
                <small>${esc(p.code)} · mínimo ${p.min}</small>
                <div class="alerta-pista" aria-hidden="true"><span class="${color}" style="width: ${ancho}%"></span></div>
            </div>
            ${accion}
        </div>
    `;
}

// ---------------------------------------------------------------
// Ventas
// ---------------------------------------------------------------

function renderSales() {
    $("vcart").innerHTML = cart.map((item, i) => {
        const p = pby(item.pid);

        return `
            <tr>
                <td>${esc(p?.name || "Producto")}</td>
                <td>${item.qty}</td>
                <td>${money(p?.price)}</td>
                <td>${money((p?.price || 0) * item.qty)}</td>
                <td>
                    <button
                        type="button"
                        class="quitar"
                        data-remove="${i}"
                        aria-label="Quitar"
                    >×</button>
                </td>
            </tr>
        `;
    }).join("") || empty(5);

    $("vtotal").textContent = money(
        cart.reduce((t, item) => t + (pby(item.pid)?.price || 0) * item.qty, 0)
    );

    $("vtable").innerHTML = sales.map(v => `
        <tr>
            <td>${v.id}</td>
            <td>${fdate(v.created_at)}</td>
            <td class="detalle">
                ${v.detalle.map(d =>
                    `${d.cantidad} × ${esc(d.producto)}`
                ).join("<br>")}
            </td>
            <td><b>${money(v.total)}</b></td>
        </tr>
    `).join("") || empty(4);
}

$("vpsearch").oninput = () =>
    fillSelect("vp", "vpsearch", products.filter(p => p.active && p.stock > 0));

$("vadd").onclick = () => {
    const p = pby($("vp").value);
    const qty = +$("vqty").value;

    if (!p || !Number.isInteger(qty) || qty < 1) {
        toast("Elige un producto y una cantidad entera mayor que cero");
        return;
    }

    const enCarrito = cart.find(item => item.pid === p.id);
    const total = (enCarrito?.qty || 0) + qty;

    if (total > p.stock) {
        toast(`Solo quedan ${p.stock} de ${p.name}`);
        return;
    }

    if (enCarrito) {
        enCarrito.qty = total;
    } else {
        cart.push({ pid: p.id, qty });
    }

    $("vqty").value = 1;
    $("vpsearch").value = "";
    fillSelect("vp", "vpsearch", products.filter(x => x.active && x.stock > 0));
    renderSales();
};

$("vcart").onclick = e => {
    const i = e.target.dataset.remove;

    if (i !== undefined) {
        cart.splice(+i, 1);
        renderSales();
    }
};

$("vform").onsubmit = async e => {
    e.preventDefault();

    if (cart.length === 0) {
        toast("Agrega al menos un producto");
        return;
    }

    try {
        const venta = await api("/ventas", {
            method: "POST",
            body: JSON.stringify({
                items: cart.map(item => ({
                    producto_id: item.pid,
                    cantidad: item.qty
                }))
            })
        });

        cart = [];
        await cargarDatos();

        toast(`Venta #${venta.id} registrada por ${money(venta.total)}`);
    } catch (error) {
        console.error(error);
        toast(error.message);
    }
};

// ---------------------------------------------------------------
// Navegación entre secciones
// ---------------------------------------------------------------

function view(v) {
    document.querySelectorAll(".view").forEach(s =>
        s.classList.add("hidden")
    );

    $(v).classList.remove("hidden");

    document.querySelectorAll("nav button").forEach(b =>
        b.classList.toggle("active", b.dataset.view === v)
    );

    $("title").textContent = {
        dashboard: "Tu bodega",
        products: "Productos",
        sales: "Ventas",
        movements: "Movimientos",
        alerts: "Alertas"
    }[v];

    document.dispatchEvent(new CustomEvent("ci:vista", { detail: v }));
}

document.querySelectorAll("nav button").forEach(b =>
    b.onclick = () => view(b.dataset.view)
);

document.querySelectorAll("[data-goto]").forEach(b =>
    b.onclick = () => view(b.dataset.goto)
);

// Botones para registrar productos
$("new").onclick = $("add").onclick = () => open();

// Búsqueda y filtros
$("search").oninput = render;
$("cat").onchange = render;
$("catchips").onclick = e => {
    const b = e.target.closest("[data-cat]");
    if (b) {
        $("cat").value = b.dataset.cat;
        render();
    }
};

// Selector de producto con búsqueda en Movimientos (CDI-27)
$("mpsearch").oninput = () =>
    fillSelect("mp", "mpsearch", products.filter(p => p.active));

// Actualizar campo de cantidad según el tipo de movimiento
$("type").onchange = () => {
    const ajuste = $("type").value.toUpperCase() === "AJUSTE";

    $("qty").min = ajuste ? "0" : "1";

    $("qtylabel").textContent = ajuste
        ? "Stock final"
        : "Cantidad";

    $("qty").placeholder = ajuste
        ? "Ingrese el stock final"
        : "Ingrese la cantidad";
};

// Formulario de productos
function open(p = null) {
    $("pform").reset();

    $("pid").value = p?.id || "";

    $("dlgtitle").textContent = p
        ? "Editar producto"
        : "Nuevo producto";

    $("name").value = p?.name || "";
    // El código interno se asigna solo; al crear se muestra cuál será
    $("code").value = p?.code || "";
    $("code").placeholder = "Se asigna solo";
    $("barcode").value = p?.barcode || "";

    if (!p) {
        api("/productos/siguiente-codigo")
            .then(r => {
                if (!$("pid").value && !$("code").value) {
                    $("code").placeholder = `Se asigna solo: ${r.codigo}`;
                }
            })
            .catch(() => {});
    }
    $("category").value = p?.category || "";
    $("unit").value = p?.unit || "Unidad";
    $("min").value = p?.min ?? 5;
    $("stock").value = p?.stock ?? 0;
    $("price").value = (p?.price ?? 0).toFixed(2);
    $("cost").value = (p?.cost ?? 0).toFixed(2);
    $("supplier").value = p?.supplier ?? "";
    $("max").value = p?.max ?? "";
    $("multiple").value = p?.multiple ?? "";

    // El stock inicial solo se registra al crear
    $("stock").disabled = !!p;

    $("dlg").showModal();
}

// Cerrar formulario
$("close").onclick = $("cancel").onclick = () =>
    $("dlg").close();

// Guardar producto
$("pform").onsubmit = async e => {
    e.preventDefault();

    const id = +$("pid").value;
    const barras = $("barcode").value.trim().toUpperCase();

    // El código de barras (si se pone) no puede ser de otro producto
    if (barras && products.some(p =>
        p.id !== id &&
        [p.code, p.barcode].some(c => c && c.toUpperCase() === barras)
    )) {
        toast("Ese código de barras ya pertenece a otro producto");
        return;
    }

    // El código interno no se envía: al crear se asigna solo y al editar se conserva
    const datos = {
        codigo_barras: barras,
        nombre: $("name").value.trim(),
        categoria: $("category").value.trim(),
        unidad: $("unit").value.trim(),
        stock_minimo: +$("min").value,
        precio_venta: +$("price").value,
        costo: +$("cost").value,
        // Fase 3: vacíos = sin proveedor, máximo automático, la caja del escáner
        proveedor_id: $("supplier").value ? +$("supplier").value : null,
        stock_maximo: $("max").value ? +$("max").value : null,
        multiplo_pedido: $("multiple").value ? +$("multiple").value : null
    };

    try {
        if (id) {
            await api("/productos/actualizar", {
                method: "POST",
                body: JSON.stringify({
                    id,
                    ...datos
                })
            });
        } else {
            datos.stock = +$("stock").value;

            await api("/productos", {
                method: "POST",
                body: JSON.stringify(datos)
            });
        }

        const cargado = await cargarDatos();

        if (!cargado) {
            return;
        }

        $("dlg").close();

        toast("Producto guardado");
    } catch (error) {
        console.error(error);
        toast(error.message);
    }
};

// Editar y desactivar productos
$("ptable").onclick = async e => {
    const id = e.target.dataset.edit;
    const off = e.target.dataset.off;

    if (id) {
        open(pby(id));
    }

    if (off && confirm("¿Deseas desactivar este producto?")) {
        try {
            await api("/productos/desactivar", {
                method: "POST",
                body: JSON.stringify({
                    id: +off
                })
            });

            const cargado = await cargarDatos();

            if (cargado) {
                toast("Producto desactivado");
            }
        } catch (error) {
            console.error(error);
            toast(error.message);
        }
    }
};

// Registrar movimientos
$("mform").onsubmit = async e => {
    e.preventDefault();

    const p = pby($("mp").value);
    const tipo = $("type").value.toUpperCase();
    const cantidad = +$("qty").value;

    const minimo = tipo === "AJUSTE" ? 0 : 1;

    if (
        !p ||
        !Number.isInteger(cantidad) ||
        cantidad < minimo
    ) {
        toast(
            !p
                ? "Elige un producto"
                : tipo === "AJUSTE"
                    ? "El stock final debe ser un entero desde cero"
                    : "La cantidad debe ser un entero mayor que cero"
        );

        return;
    }

    if (tipo === "SALIDA" && cantidad > p.stock) {
        toast("Stock insuficiente");
        return;
    }

    try {
        await api("/movimientos", {
            method: "POST",
            body: JSON.stringify({
                producto_id: p.id,
                tipo,
                cantidad,
                observacion: $("reason").value.trim()
            })
        });

        const cargado = await cargarDatos();

        if (!cargado) {
            return;
        }

        $("mform").reset();
        fillSelect("mp", "mpsearch", products.filter(x => x.active));

        // Restablecer el campo de cantidad
        $("qty").min = "1";
        $("qtylabel").textContent = "Cantidad";
        $("qty").placeholder = "Ingrese la cantidad";

        toast("Movimiento registrado");
    } catch (error) {
        console.error(error);
        toast(error.message);
    }
};

// Exportar movimientos a CSV
$("csv").onclick = () => {
    const rows = [
        [
            "Fecha y hora",
            "Producto",
            "Código",
            "Tipo",
            "Cantidad",
            "Motivo"
        ],
        ...moves.map(m => [
            fdate(m.date),
            pby(m.pid)?.name || "",
            pby(m.pid)?.code || "",
            m.type,
            m.qty,
            m.reason
        ])
    ];

    const csv = "\uFEFF" + rows.map(r =>
        r.map(x =>
            '"' + String(x).replace(/"/g, '""') + '"'
        ).join(",")
    ).join("\r\n");

    const blob = new Blob([csv], {
        type: "text/csv;charset=utf-8"
    });

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");

    a.href = url;
    a.download = "inventario_movimientos.csv";
    a.click();

    URL.revokeObjectURL(url);

    toast("CSV descargado");
};

// ---------------------------------------------------------------
// Copia local de los datos: la app (y el escáner) abre al instante con lo
// último que vio mientras la API responde. Vender y recibir siempre pasan
// por la API, que valida el stock real.
// ---------------------------------------------------------------

const COPIA = "ci_datos";

function guardarCopia(datos) {
    try {
        localStorage.setItem(COPIA, JSON.stringify({
            ...datos,
            ventas: datos.ventas.slice(0, 200),
            guardado: Date.now()
        }));
    } catch {
        // Sin espacio en el navegador: se sigue sin copia
    }
}

function usarCopia() {
    try {
        const c = JSON.parse(localStorage.getItem(COPIA) || "null");

        if (!c || !Array.isArray(c.productos)) {
            return;
        }

        products = c.productos.map(adaptarProducto);
        sales = c.ventas || [];
        suppliers = c.proveedores || [];
        orders = c.pedidos || [];

        render();
    } catch {
        // Copia dañada: se espera a la API
    }
}

// Inicializar aplicación
usarCopia();
cargarDatos();
