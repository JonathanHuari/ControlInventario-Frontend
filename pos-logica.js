// Fase 2 · Escáner primero: lógica del punto de venta sin pantalla ni red,
// para poder probarla con `node --test test/` y reutilizarla en pos.js.

export const normalizarCodigo = codigo => String(codigo ?? "").trim().toUpperCase();

// ¿A qué corresponde un código leído? Un producto suma 1; una caja suma sus unidades.
export function resolverCodigo(codigo, productos, empaques = []) {
    const c = normalizarCodigo(codigo);

    if (!c) {
        return null;
    }

    // Primero el código de barras; el interno también se acepta (productos antiguos)
    const producto =
        productos.find(p => p.active && p.barcode && normalizarCodigo(p.barcode) === c) ||
        productos.find(p => p.active && normalizarCodigo(p.code) === c);

    if (producto) {
        return { tipo: "producto", producto, unidades: 1 };
    }

    const caja = empaques.find(e => normalizarCodigo(e.codigo) === c);
    const deCaja = caja && productos.find(p => p.active && p.id === Number(caja.producto_id));

    if (deCaja) {
        return { tipo: "caja", producto: deCaja, unidades: Number(caja.unidades) };
    }

    return null;
}

// Evita sumar dos veces el mismo código mientras sigue frente a la cámara.
// `ultimo.visto` es la última vez que la cámara lo vio (aunque no se sumara):
// mientras el producto no salga del cuadro, no se vuelve a sumar aunque pase el tiempo.
// Para sumar otra unidad basta con retirarlo un momento y volver a apuntar.
export function esRepetido(codigo, ultimo, ahora, hueco = 800) {
    return Boolean(ultimo) &&
        ultimo.codigo === normalizarCodigo(codigo) &&
        ahora - (ultimo.visto ?? ultimo.momento) < hueco;
}

// Sin tildes ni mayúsculas, para buscar "azucar" y encontrar "Azúcar"
export const sinTildes = texto =>
    String(texto ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Productos para elegir de la lista sin escanear: busca por nombre o código
// (cada palabra por separado) y pone primero lo que más se vende.
export function buscarEnLista(productos, texto, ventas = []) {
    const palabras = sinTildes(texto).split(/\s+/).filter(Boolean);
    const vendidos = new Map(masVendidos(ventas, productos, Infinity).map((p, i) => [p.id, i]));

    return productos
        .filter(p => p.active)
        .filter(p => {
            const donde = sinTildes(p.name + " " + p.code + " " + (p.barcode || ""));
            return palabras.every(w => donde.includes(w));
        })
        .sort((a, b) =>
            (vendidos.get(a.id) ?? Infinity) - (vendidos.get(b.id) ?? Infinity) ||
            a.name.localeCompare(b.name, "es")
        );
}

// Suma unidades a una lista [{ pid, qty }]. El último tocado queda primero.
// Con `tope` (el stock en la venta) no deja pasar de lo que hay.
export function sumar(lista, pid, unidades, tope = Infinity) {
    const actual = lista.find(x => x.pid === pid)?.qty || 0;
    const nueva = actual + unidades;

    if (nueva > tope) {
        return { lista, ok: false, disponible: Math.max(0, tope) };
    }

    const resto = lista.filter(x => x.pid !== pid);

    return {
        lista: nueva > 0 ? [{ pid, qty: nueva }, ...resto] : resto,
        ok: true
    };
}

// Cambia la cantidad con + y − sin mover la fila de lugar.
export function cambiar(lista, pid, delta, tope = Infinity) {
    return lista
        .map(x => x.pid === pid
            ? { ...x, qty: Math.min(Math.max(x.qty + delta, 0), Math.max(tope, x.qty)) }
            : x)
        .filter(x => x.qty > 0);
}

export const redondear = n => Math.round(n * 100) / 100;

export function totalDe(lista, productos) {
    return redondear(lista.reduce((suma, x) => {
        const p = productos.find(y => y.id === x.pid);
        return suma + (p?.price || 0) * x.qty;
    }, 0));
}

export const unidadesDe = lista => lista.reduce((suma, x) => suma + x.qty, 0);

// Billetes y monedas que el cliente probablemente entrega: el monto exacto
// y los siguientes billetes peruanos que alcanzan, como los montos sugeridos de Square.
export function montosSugeridos(total, cuantos = 4) {
    const billetes = [10, 20, 50, 100, 200];
    const sugeridos = [redondear(total)];

    const redondeo = Math.ceil(total);
    if (redondeo > total && redondeo % 10 !== 0) {
        sugeridos.push(redondeo);
    }

    for (const b of billetes) {
        if (b > total && !sugeridos.includes(b)) {
            sugeridos.push(b);
        }
    }

    return sugeridos.slice(0, cuantos);
}

export function vuelto(total, recibido) {
    return redondear(recibido - total);
}

// Botones de un toque: lo que más se vendió en las ventas recientes.
// Sirve para lo que se vende rápido o no tiene código a mano (pan, huevos, sueltos).
export function masVendidos(ventas, productos, cuantos = 6) {
    const conteo = new Map();

    for (const venta of ventas) {
        for (const d of venta.detalle || []) {
            const id = Number(d.producto_id);
            conteo.set(id, (conteo.get(id) || 0) + Number(d.cantidad));
        }
    }

    return [...conteo.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([id]) => productos.find(p => p.id === id && p.active && p.stock > 0))
        .filter(Boolean)
        .slice(0, cuantos);
}

// Ventas de hoy según la hora del celular.
export function ventasDeHoy(ventas, hoy = new Date()) {
    const mismoDia = d =>
        d.getFullYear() === hoy.getFullYear() &&
        d.getMonth() === hoy.getMonth() &&
        d.getDate() === hoy.getDate();

    const deHoy = ventas.filter(v => mismoDia(new Date(v.created_at)));

    return {
        cantidad: deHoy.length,
        total: redondear(deHoy.reduce((s, v) => s + Number(v.total || 0), 0))
    };
}

export const porAcabarse = productos =>
    productos
        .filter(p => p.active && p.stock <= p.min)
        .sort((a, b) => a.stock - b.stock);
