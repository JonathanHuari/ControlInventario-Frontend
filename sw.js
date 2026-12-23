// Fase 2, 3 y 4 · App instalable. Guarda los archivos de la app para que abra rápido
// y funcione aunque Render esté despertando. Las llamadas a la API no se guardan.
const CACHE = "ci-cuentas-v2";

const ARCHIVOS = [
    "./",
    "./index.html",
    "./style.css",
    "./pos.css",
    "./reponer.css",
    "./panel.css",
    "./fiado.css",
    "./reporte.css",
    "./estilo.css",
    "./movil.css",
    "./cuenta.css",
    "./app.js",
    "./equipo.js",
    "./pos.js",
    "./pos-logica.js",
    "./escaner.js",
    "./reponer.js",
    "./reponer-logica.js",
    "./panel.js",
    "./panel-logica.js",
    "./reporte.js",
    "./reporte-logica.js",
    "./fiado.js",
    "./fiado-logica.js",
    "./manifest.webmanifest",
    "./icons/icon-192.png",
    "./vendor/barcode-detector/ponyfill.js",
    "./vendor/barcode-detector/zxing-exported.js",
    "./vendor/barcode-detector/zxing_reader.wasm"
];

self.addEventListener("install", e => {
    e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARCHIVOS)));
    self.skipWaiting();
});

self.addEventListener("activate", e => {
    e.waitUntil(
        caches.keys()
            .then(claves => Promise.all(claves.filter(c => c !== CACHE).map(c => caches.delete(c))))
            .then(() => self.clients.claim())
    );
});

// Primero la red (para ver siempre la última versión) y, sin conexión, lo guardado.
// El lector de códigos (vendor) no cambia, así que se sirve directo de lo guardado.
self.addEventListener("fetch", e => {
    const url = new URL(e.request.url);

    if (e.request.method !== "GET" || url.origin !== location.origin) {
        return;
    }

    if (url.pathname.includes("/vendor/")) {
        e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
        return;
    }

    e.respondWith(
        fetch(e.request)
            .then(r => {
                if (r.ok) {
                    const copia = r.clone();
                    caches.open(CACHE).then(c => c.put(e.request, copia));
                }

                return r;
            })
            .catch(() => caches.match(e.request).then(r => r || caches.match("./index.html")))
    );
});
