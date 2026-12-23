// Tu equipo (HU14 CDI-17): el dueño agrega a quienes atienden con su nombre y un PIN
// de 4 números, se pone su propio PIN, cambia PIN o quita a alguien.
// Usa api(), esc(), toast() y la sesión de app.js.

const eq = { lista: [], editando: null, ocupado: false };

function eqHtml() {
    const yo = window.ciSesion()?.usuario;
    const mio = eq.lista.find(u => u.id === yo?.id);
    const otros = eq.lista.filter(u => u.id !== yo?.id);

    const fila = u => `
        <li class="eq-fila${u.activo ? "" : " apagado"}">
            <b>${esc(iniciales(u.nombre))}</b>
            <span>${esc(u.nombre)}<small>${u.rol === "dueno" ? "Dueño" : "Cajero"}${u.activo ? (u.tiene_pin ? " · con PIN" : " · sin PIN") : " · ya no atiende"}</small></span>
            ${u.activo
                ? `<button type="button" class="eq-chico" data-eq-pin="${u.id}">Cambiar PIN</button>
                   ${u.rol === "cajero" ? `<button type="button" class="eq-chico" data-eq-quitar="${u.id}">Quitar</button>` : ""}`
                : `<button type="button" class="eq-chico" data-eq-volver="${u.id}">Volver a activar</button>`}
        </li>
        ${eq.editando === u.id ? `
        <li><form class="eq-form eq-form-pin" data-eq-guardar-pin="${u.id}">
            <input inputmode="numeric" pattern="\\d{4}" maxlength="4" autocomplete="off" placeholder="Nuevo PIN de 4 números" aria-label="Nuevo PIN de ${esc(u.nombre)}" required>
            <button class="eq-boton" ${eq.ocupado ? "disabled" : ""}>Guardar</button>
        </form></li>` : ""}
    `;

    return `
        <div class="eq-app">
            <div class="eq-arriba">
                <h2 id="eqtitulo">Tu equipo</h2>
                <button type="button" class="eq-cerrar" data-eq-cerrar aria-label="Cerrar">✕</button>
            </div>
            <p class="eq-sub">En el celular de la bodega cada uno toca su nombre y pone su PIN para atender. El cajero vende, fía, cobra y recibe mercadería, pero no ve costos ni ganancias.</p>

            ${mio && !mio.tiene_pin ? `
            <form class="eq-caja eq-form" data-eq-guardar-pin="${mio.id}">
                <p><b>Ponte un PIN</b> para volver rápido cuando otra persona haya atendido.</p>
                <input inputmode="numeric" pattern="\\d{4}" maxlength="4" autocomplete="off" placeholder="Tu PIN de 4 números" aria-label="Tu PIN" required>
                <button class="eq-boton" ${eq.ocupado ? "disabled" : ""}>Guardar mi PIN</button>
            </form>` : ""}

            <ul class="eq-lista">${mio ? fila(mio) : ""}${otros.map(fila).join("")}</ul>

            <form class="eq-caja eq-form" id="eqnuevo">
                <p><b>Agregar a alguien que atiende</b></p>
                <input id="eqnombre" maxlength="60" autocomplete="off" placeholder="Nombre, por ejemplo Marco" aria-label="Nombre" required>
                <input id="eqpin" inputmode="numeric" pattern="\\d{4}" maxlength="4" autocomplete="off" placeholder="Su PIN de 4 números" aria-label="PIN" required>
                <button class="eq-boton" ${eq.ocupado ? "disabled" : ""}>Agregar</button>
            </form>

            <button type="button" class="eq-salir" data-eq-salir>Cerrar la bodega en este celular</button>
        </div>
    `;
}

function eqPintar() {
    $("eq").innerHTML = eqHtml();
}

async function eqCargar() {
    try {
        eq.lista = await api("/usuarios");
        eqPintar();
    } catch (error) {
        toast(error.message);
    }
}

function abrirEquipo() {
    eq.editando = null;
    $("eq").classList.remove("hidden");
    $("eq").innerHTML = '<div class="eq-app"><p class="eq-sub">Cargando…</p></div>';
    eqCargar();
}

async function eqEnviar(ruta, cuerpo, mensaje) {
    eq.ocupado = true;
    eqPintar();

    try {
        const r = await api(ruta, { method: "POST", body: JSON.stringify(cuerpo) });
        toast(mensaje || r.mensaje);
        eq.editando = null;
        eq.lista = await api("/usuarios");
    } catch (error) {
        toast(error.message);
    } finally {
        eq.ocupado = false;
        eqPintar();
    }
}

$("eq").addEventListener("click", e => {
    const d = e.target.closest("button")?.dataset || {};

    if ("eqSalir" in d) {
        if (confirm("¿Cerrar la bodega en este celular? Después habrá que entrar con la contraseña del dueño.")) {
            cerrarCelular();
        }
    } else if ("eqCerrar" in d) {
        $("eq").classList.add("hidden");
    } else if (d.eqPin) {
        eq.editando = eq.editando === Number(d.eqPin) ? null : Number(d.eqPin);
        eqPintar();
        $("eq").querySelector(`[data-eq-guardar-pin="${d.eqPin}"] input`)?.focus();
    } else if (d.eqQuitar) {
        const u = eq.lista.find(x => x.id === Number(d.eqQuitar));

        if (u && confirm(`¿${u.nombre} ya no atiende? No podrá entrar, pero sus ventas quedan registradas.`)) {
            eqEnviar("/usuarios/actualizar", { id: u.id, activo: false }, `${u.nombre} ya no atiende`);
        }
    } else if (d.eqVolver) {
        eqEnviar("/usuarios/actualizar", { id: Number(d.eqVolver), activo: true }, "Volvió a tu equipo");
    }
});

$("eq").addEventListener("submit", e => {
    e.preventDefault();
    const f = e.target;

    if (f.id === "eqnuevo") {
        eqEnviar("/usuarios", { nombre: $("eqnombre").value, pin: $("eqpin").value });
    } else if (f.dataset.eqGuardarPin) {
        eqEnviar("/usuarios/actualizar", { id: Number(f.dataset.eqGuardarPin), pin: f.querySelector("input").value }, "PIN guardado");
    }
});

document.querySelectorAll("[data-equipo]").forEach(b => b.onclick = abrirEquipo);
