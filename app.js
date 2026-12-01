
const API = "https://control-inventario-api-3afl.onrender.com/api";

let products = [];
let moves = [];

const $ = x => document.getElementById(x);

const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;"
}[c]));

const pby = id => products.find(p => p.id === +id);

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
    }, 2200);
};

// Comunicación con el backend
async function api(ruta, opciones = {}) {
    const respuesta = await fetch(API + ruta, {
        ...opciones,
        headers: {
            "Content-Type": "application/json",
            ...(opciones.headers || {})
        }
    });

    const datos = await respuesta.json();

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
        category: p.categoria || "",
        unit: p.unidad || "UND",
        stock: Number(p.stock),
        min: Number(p.stock_minimo),
        active: Number(p.activo) !== 0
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

// Cargar información desde la API
async function cargarDatos() {
    try {
        const [productos, movimientos] = await Promise.all([
            api("/productos"),
            api("/movimientos")
        ]);

        products = productos.map(adaptarProducto);
        moves = movimientos.map(adaptarMovimiento);

        render();

        return true;
    } catch (error) {
        console.error("Error al cargar datos:", error);
        toast("Error al cargar datos: " + error.message);

        return false;
    }
}

// Renderizar toda la información
function render() {
    const active = products.filter(p => p.active);
    const alerts = active.filter(p => p.stock <= p.min);

    // Indicadores del dashboard
    $("count").textContent = active.length;

    $("units").textContent = active.reduce(
        (total, p) => total + p.stock,
        0
    );

    $("low").textContent = alerts.length;
    $("moves").textContent = moves.length;

    // Productos recientes
    // La API devuelve primero los registros más recientes
    $("recent").innerHTML = active
        .slice(0, 5)
        .map(p => `
            <tr>
                <td>${esc(p.name)}</td>
                <td>${esc(p.code)}</td>
                <td>${p.stock}</td>
                <td>
                    <span class="badge ${state(p)[1]}">
                        ${state(p)[0]}
                    </span>
                </td>
            </tr>
        `).join("") || empty(4);

    // Alertas del dashboard
    $("dashalerts").innerHTML =
        alerts.slice(0, 5).map(ahtml).join("") ||
        '<p class="empty">Sin alertas activas.</p>';

    // Búsqueda y filtro
    const q = $("search").value.toLowerCase();
    const cat = $("cat").value;

    const list = active.filter(p =>
        (p.name + " " + p.code).toLowerCase().includes(q) &&
        (!cat || p.category === cat)
    );

    // Catálogo de productos
    $("ptable").innerHTML = list.map(p => `
        <tr>
            <td>
                <b>${esc(p.name)}</b><br>
                <small>${esc(p.unit)}</small>
            </td>
            <td>${esc(p.code)}</td>
            <td>${esc(p.category)}</td>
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
    `).join("") || empty(7);

    // Historial de movimientos
    // La API devuelve los movimientos en orden descendente
    $("mtable").innerHTML = moves
        .map(m => `
            <tr>
                <td>
                    ${new Date(m.date).toLocaleDateString("es-PE")}
                </td>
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

    // Productos disponibles para movimientos
    $("mp").innerHTML = active.map(p => `
        <option value="${p.id}">
            ${esc(p.name)} (stock ${p.stock})
        </option>
    `).join("");
}

// Generar tarjeta de alerta
function ahtml(p) {
    return `
        <div class="alert">
            <div>
                <strong>${esc(p.name)}</strong>
                <small>${esc(p.code)} · Mínimo ${p.min}</small>
            </div>
            <b>${p.stock} ${esc(p.unit)}</b>
        </div>
    `;
}

// Navegación entre secciones
function view(v) {
    document.querySelectorAll(".view").forEach(s =>
        s.classList.add("hidden")
    );

    $(v).classList.remove("hidden");

    document.querySelectorAll("nav button").forEach(b =>
        b.classList.toggle("active", b.dataset.view === v)
    );

    $("title").textContent = {
        dashboard: "Panel principal",
        products: "Productos",
        movements: "Movimientos",
        alerts: "Alertas"
    }[v];
}

document.querySelectorAll("nav button").forEach(b =>
    b.onclick = () => view(b.dataset.view)
);

document.querySelectorAll("[data-goto]").forEach(b =>
    b.onclick = () => view(b.dataset.goto)
);

// Fecha del sistema
$("date").textContent = new Date().toLocaleDateString("es-PE");

// Botones para registrar productos
$("new").onclick = $("add").onclick = () => open();

// Búsqueda y filtros
$("search").oninput = render;
$("cat").onchange = render;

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
    $("code").value = p?.code || "";
    $("category").value = p?.category || "";
    $("unit").value = p?.unit || "Unidad";
    $("min").value = p?.min ?? 5;
    $("stock").value = p?.stock ?? 0;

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
    const code = $("code").value.trim().toUpperCase();

    // Validar código contra productos activos e inactivos
    if (products.some(p =>
        p.code.toLowerCase() === code.toLowerCase() &&
        p.id !== id
    )) {
        toast("Código ya registrado, incluso en productos desactivados");
        return;
    }

    const datos = {
        codigo: code,
        nombre: $("name").value.trim(),
        categoria: $("category").value.trim(),
        unidad: $("unit").value.trim(),
        stock_minimo: +$("min").value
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

        toast("Producto guardado en Turso");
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
            tipo === "AJUSTE"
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

        // Restablecer el campo de cantidad
        $("qty").min = "1";
        $("qtylabel").textContent = "Cantidad";
        $("qty").placeholder = "Ingrese la cantidad";

        toast("Movimiento registrado en Turso");
    } catch (error) {
        console.error(error);
        toast(error.message);
    }
};

// Exportar movimientos a CSV
$("csv").onclick = () => {
    const rows = [
        [
            "Fecha",
            "Producto",
            "Código",
            "Tipo",
            "Cantidad",
            "Motivo"
        ],
        ...moves.map(m => [
            new Date(m.date).toLocaleDateString("es-PE"),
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

// Inicializar aplicación
cargarDatos();
