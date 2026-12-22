// Fase 2 · Lector de códigos con la cámara del celular.
// Usa el BarcodeDetector del navegador cuando existe (Chrome en Android) y,
// si no (iPhone, Firefox), la versión de ZXing que viene en vendor/barcode-detector,
// servida desde este mismo sitio para que funcione también sin internet.

const FORMATOS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf", "qr_code"];

let detectorListo = null;

async function crearDetector() {
    if ("BarcodeDetector" in window) {
        try {
            const soportados = await window.BarcodeDetector.getSupportedFormats();
            const formats = FORMATOS.filter(f => soportados.includes(f));

            if (formats.includes("ean_13")) {
                return new window.BarcodeDetector({ formats });
            }
        } catch {
            // Se usa la versión incluida
        }
    }

    const { BarcodeDetector, prepareZXingModule } =
        await import("./vendor/barcode-detector/ponyfill.js");

    const wasm = new URL("./vendor/barcode-detector/zxing_reader.wasm", import.meta.url).href;

    prepareZXingModule({
        overrides: {
            locateFile: (ruta, prefijo) => ruta.endsWith(".wasm") ? wasm : prefijo + ruta
        }
    });

    return new BarcodeDetector({ formats: FORMATOS });
}

export const obtenerDetector = () => (detectorListo ??= crearDetector());

export class Escaner {
    constructor(video, alLeer) {
        this.video = video;
        this.alLeer = alLeer;
        this.flujo = null;
        this.activo = false;
        this.ocupado = false;
    }

    // Abre la cámara trasera y empieza a buscar códigos.
    // Devuelve false si no hay cámara o el permiso fue negado.
    async iniciar() {
        if (this.activo) {
            return true;
        }

        if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error("Este navegador no permite usar la cámara (se necesita https)");
        }

        // El lector (en iPhone, la copia de ZXing de casi 1 MB) se prepara
        // mientras el celular pide permiso para la cámara
        const detector = obtenerDetector();
        this.alEstado?.("permiso");

        this.flujo = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
                facingMode: { ideal: "environment" },
                width: { ideal: 1280 },
                height: { ideal: 720 }
            }
        });

        this.video.srcObject = this.flujo;
        this.video.setAttribute("playsinline", "");
        this.video.muted = true;
        await this.video.play();

        this.alEstado?.("lector");
        this.detector = await detector;
        this.activo = true;
        this.alEstado?.("listo");
        this.buscar();

        return true;
    }

    detener() {
        this.activo = false;
        clearTimeout(this.temporizador);
        this.flujo?.getTracks().forEach(t => t.stop());
        this.flujo = null;
        this.video.srcObject = null;
    }

    async buscar() {
        if (!this.activo) {
            return;
        }

        if (!this.ocupado && this.video.readyState >= 2) {
            this.ocupado = true;

            try {
                const codigos = await this.detector.detect(this.video);
                const leido = codigos.find(c => c.rawValue);

                if (leido) {
                    this.alLeer(leido.rawValue, leido.format);
                }
            } catch {
                // Un cuadro que no se pudo leer no detiene el lector
            } finally {
                this.ocupado = false;
            }
        }

        this.temporizador = setTimeout(() => this.buscar(), 180);
    }
}

// Pitido corto al leer y uno grave si algo no se pudo sumar.
let audio;

export function avisar(bien = true) {
    try {
        audio ??= new (window.AudioContext || window.webkitAudioContext)();

        const osc = audio.createOscillator();
        const vol = audio.createGain();

        osc.frequency.value = bien ? 1250 : 220;
        vol.gain.value = 0.08;
        osc.connect(vol).connect(audio.destination);
        osc.start();
        osc.stop(audio.currentTime + (bien ? 0.08 : 0.25));
    } catch {
        // Sin sonido no pasa nada
    }

    navigator.vibrate?.(bien ? 40 : [60, 40, 60]);
}
