// Para probar con el backend local:
// localStorage.setItem("ci_api", "http://localhost:3000/api")
const API =
    localStorage.getItem("ci_api") ||
    "https://control-inventario-api-3afl.onrender.com/api";

let products = [];
let moves = [];
let sales = [];
let users = [];
let cart = [];

// Sesión guardada en el navegador
let token = localStorage.getItem("ci_token") || "";
let me = JSON.parse(localStorage.getItem("ci_usuario") || "null");

const $ = x => document.getElementById(x);

const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;"
}[c]));

const pby = id => products.find(p => p.id === +id);

const isAdmin = () => me?.rol === "admin";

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
                ...(token ? { Authorization: "Bearer " + token } : {}),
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

    // Sesión vencida o usuario desactivado: volver al inicio de sesión
    if (respuesta.status === 401 && ruta !== "/auth/login") {
        logout();
        throw new Error(datos.error || "Inicia sesión para continuar");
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
        category: p.categoria || "",
        unit: p.unidad || "UND",
        stock: Number(p.stock),
        min: Number(p.stock_minimo),
        price: Number(p.precio_venta || 0),
        // El cajero no recibe el costo desde la API
        cost: p.costo === undefined ? null : Number(p.costo),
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
        reason: m.observacion || "",
        user: m.usuario || ""
    };
}

// ---------------------------------------------------------------
// Sesión e interfaz según el rol
// ---------------------------------------------------------------

function aplicarSesion() {
    const conectado = !!token && !!me;

    $("login").classList.toggle("hidden", conectado);
    document.body.classList.toggle("rol-cajero", conectado && !isAdmin());

    if (!conectado) {
        return;
    }

    $("unombre").textContent = me.nombre;
    $("urol").textContent = isAdmin() ? "Administrador" : "Cajero";
    $("uinicial").textContent = me.nombre
        .split(" ")
        .map(x => x[0])
        .join("")
        .slice(0, 2)
        .toUpperCase();

    // Solo el administrador puede registrar ajustes
    const ajuste = [...$("type").options].find(o => o.text === "Ajuste");

    if (!isAdmin() && ajuste) {
        ajuste.remove();
    } else if (isAdmin() && !ajuste) {
        $("type").add(new Option("Ajuste"));
    }
}

function logout() {
    token = "";
    me = null;
    cart = [];

    localStorage.removeItem("ci_token");
    localStorage.removeItem("ci_usuario");

    aplicarSesion();
    view("dashboard");
}

$("lform").onsubmit = async e => {
    e.preventDefault();
    $("lerror").textContent = "";

    try {
        const datos = await api("/auth/login", {
            method: "POST",
            body: JSON.stringify({
                usuario: $("lusuario").value.trim(),
                password: $("lpassword").value
            })
        });

        token = datos.token;
        me = datos.usuario;

        localStorage.setItem("ci_token", token);
        localStorage.setItem("ci_usuario", JSON.stringify(me));

        $("lform").reset();
        aplicarSesion();
        await cargarDatos();
    } catch (error) {
        $("lerror").textContent = error.message;
    }
};

$("salir").onclick = logout;

// ---------------------------------------------------------------
// Cargar información desde la API
// ---------------------------------------------------------------

async function cargarDatos() {
    if (!token) {
        aplicarSesion();
        return false;
    }

    try {
        const [productos, movimientos, ventas] = await Promise.all([
            api("/productos"),
            api("/movimientos"),
            api("/ventas")
        ]);

        products = productos.map(adaptarProducto);
        moves = movimientos.map(adaptarMovimiento);
        sales = ventas;

        if (isAdmin()) {
            users = await api("/usuarios");
        }

        render();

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
        .filter(p => (p.name + " " + p.code).toLowerCase().includes(texto))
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
            <td>${money(p.price)}</td>
            <td>${p.stock}</td>
            <td>${p.min}</td>
            <td>
                <span class="badge ${state(p)[1]}">
                    ${state(p)[0]}
                </span>
            </td>
            <td class="solo-admin">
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
                <td>${esc(m.user)}</td>
            </tr>
        `).join("") || empty(6);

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

    // Productos disponibles para movimientos y ventas
    fillSelect("mp", "mpsearch", active);
    fillSelect("vp", "vpsearch", active.filter(p => p.stock > 0));

    renderSales();
    renderUsers();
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
            <td>${esc(v.usuario || "")}</td>
        </tr>
    `).join("") || empty(5);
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
// Usuarios (solo administrador)
// ---------------------------------------------------------------

function renderUsers() {
    if (!isAdmin()) {
        $("utable").innerHTML = "";
        return;
    }

    $("utable").innerHTML = users.map(u => `
        <tr>
            <td>${esc(u.nombre)}</td>
            <td>${esc(u.usuario)}</td>
            <td>${u.rol === "admin" ? "Administrador" : "Cajero"}</td>
            <td>
                <span class="badge ${u.activo ? "ok" : "out"}">
                    ${u.activo ? "Activo" : "Inactivo"}
                </span>
            </td>
            <td>
                ${u.id === me.id ? "<small>Tu cuenta</small>" : `
                    <button class="secondary" data-urol="${u.id}">
                        ${u.rol === "admin" ? "Hacer cajero" : "Hacer admin"}
                    </button>
                    <button class="secondary" data-uactivo="${u.id}">
                        ${u.activo ? "Desactivar" : "Activar"}
                    </button>
                `}
                <button class="secondary" data-upass="${u.id}">
                    Cambiar contraseña
                </button>
            </td>
        </tr>
    `).join("") || empty(5);
}

async function guardarUsuario(u, cambios) {
    try {
        await api("/usuarios/actualizar", {
            method: "POST",
            body: JSON.stringify({
                id: u.id,
                nombre: u.nombre,
                rol: u.rol,
                activo: u.activo,
                ...cambios
            })
        });

        await cargarDatos();
        toast("Usuario actualizado");
    } catch (error) {
        console.error(error);
        toast(error.message);
    }
}

$("utable").onclick = async e => {
    const d = e.target.dataset;
    const u = users.find(x => x.id === +(d.urol || d.uactivo || d.upass));

    if (!u) {
        return;
    }

    if (d.urol) {
        await guardarUsuario(u, {
            rol: u.rol === "admin" ? "cajero" : "admin"
        });
    }

    if (d.uactivo) {
        await guardarUsuario(u, { activo: !u.activo });
    }

    if (d.upass) {
        const password = prompt(
            `Nueva contraseña para ${u.nombre} (mínimo 8 caracteres)`
        );

        if (password) {
            await guardarUsuario(u, { password });
        }
    }
};

$("uform").onsubmit = async e => {
    e.preventDefault();

    try {
        await api("/usuarios", {
            method: "POST",
            body: JSON.stringify({
                nombre: $("unuevo_nombre").value.trim(),
                usuario: $("unuevo_usuario").value.trim().toLowerCase(),
                password: $("unuevo_password").value,
                rol: $("unuevo_rol").value
            })
        });

        $("uform").reset();
        await cargarDatos();
        toast("Usuario creado");
    } catch (error) {
        console.error(error);
        toast(error.message);
    }
};

// ---------------------------------------------------------------
// Navegación entre secciones
// ---------------------------------------------------------------

function view(v) {
    // El cajero no entra a la sección de usuarios
    if (v === "users" && !isAdmin()) {
        v = "dashboard";
    }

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
        sales: "Ventas",
        movements: "Movimientos",
        alerts: "Alertas",
        users: "Usuarios"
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
    $("code").value = p?.code || "";
    $("category").value = p?.category || "";
    $("unit").value = p?.unit || "Unidad";
    $("min").value = p?.min ?? 5;
    $("stock").value = p?.stock ?? 0;
    $("price").value = (p?.price ?? 0).toFixed(2);
    $("cost").value = (p?.cost ?? 0).toFixed(2);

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
        stock_minimo: +$("min").value,
        precio_venta: +$("price").value,
        costo: +$("cost").value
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
            "Motivo",
            "Usuario"
        ],
        ...moves.map(m => [
            fdate(m.date),
            pby(m.pid)?.name || "",
            pby(m.pid)?.code || "",
            m.type,
            m.qty,
            m.reason,
            m.user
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
aplicarSesion();
cargarDatos();
