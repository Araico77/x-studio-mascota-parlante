# ✦ X Studio · Mascota parlante 3.0 (3D)

🌐 **Idiomas / Llengües / Languages**: **Castellano** · [Català](./README.ca.md) · [English](./README.en.md)  
🚀 **Aplicación pública (GitHub Pages)**: <https://araico77.github.io/x-studio-mascota-parlante/>

Aplicación web **100 % local y privada** diseñada para docentes que crean videotutoriales sobre **eXeLearning**. Convierte cualquier locución de audio en un vídeo animado con la mascota **X en 3D** (fiel a la silueta, proporciones y paleta originales), lista para publicar o superponer en cualquier editor de vídeo (*picture-in-picture*, fondo transparente o verde croma `#00FF00`).

> 🔒 **Privacidad total**: Todo el procesamiento (análisis vocal, renderizado 3D WebGL, transcripción opcional con Whisper y exportación de vídeo) se ejecuta en tu navegador. **Tu audio nunca se sube a ningún servidor.**

---

## Capturas

### Interfaz principal y mascota 3D en tiempo real
![Vista previa de X Studio · Mascota parlante 3.0](./assets/screenshots/app-preview-3d.png)

### Comparativa de fidelidad: Mascota 2D original vs reconstrucción 3D
![Comparativa 2D original vs 3D](./assets/screenshots/comparison-2d-3d.png)

---

## Novedades principales en la versión 3.0

- **Mascota 3D fiel al diseño original (Three.js / WebGL)**:
  - Geometría procedural inflada a partir del contorno exacto original (conservando los 4 lóbulos asimétricos, las 4 muescas interiores, el color `#31CDBB`, el brillo superior izquierdo `#84DBD2` y el contorno sutil `#15827A`).
  - Iluminación de estudio de 3 puntos (principal, relleno y luz de borde), volumen suave y paralaje 3D con rotación natural de cabeza/cuerpo, respiración, parpadeo, *squash & stretch* y anticipación/seguimiento.
  - Ojos y boca independientes con **5 expresiones** (*sereno*, *alegre*, *curiosidad*, *reflexión*, *sorpresa*) y **8 visemas** interpolados (`A`, `E`, `I`, `O`, `U`, `M/B/P`, `F/V` y reposo).
  - Selector de calidad **Baja / Media / Alta** para funcionar con fluidez (30–60 fps) incluso en Chromebooks escolares.
- **Exportación profesional offline para editores de vídeo**:
  - **4 calidades**: Borrador (720p), Estándar (1080p), Alta (1080p bitrate alto) y Máxima.
  - **FPS**: 24 / 30 / 60 fps.
  - **Resoluciones**: `1920×1080`, `1280×720`, `1080×1080`, vertical `1080×1920`, tamaño personalizado y **recorte ajustado a la mascota**.
  - **Formatos**: WebM (VP9/VP8 con soporte alfa), MP4 (H.264 offline vía WebCodecs), **Secuencia PNG con alfa (ZIP)** con `audio.wav` y guía de importación, y motor opcional **`ffmpeg.wasm`** para MP4 universal H.264, WebM VP9+alfa offline y ProRes 4444 (`.mov` para clips breves).
  - Renderizado fotograma a fotograma sin necesidad de mantener la pestaña activa (modos offline), con barra de progreso y botón **Cancelar**.
- **Preparada para Picture-in-Picture (PiP) y eXeLearning**:
  - Posiciones (centro, laterales, 4 esquinas, tercios), márgenes X/Y, sombra paralela, botón rápido **«Solo mascota (transparente)»** y verde croma exacto `#00FF00`.
  - Plantillas de videotutorial (**Introducción**, **Paso a paso**, **Conclusión**), distintivo `✦ eXeLearning` y rótulo de créditos opcionales.
- **Subtítulos, proyectos, multilingüe, accesibilidad y PWA**:
  - Exportación de subtítulos **SRT y VTT**, estilos personalizables y alineación mejorada con pausas de voz.
  - Guardar/cargar proyecto en **JSON** y preferencias automáticas en `localStorage`.
  - Interfaz en **castellano, catalán, euskera e inglés**.
  - Accesibilidad **WCAG 2.2 AA** (teclado, foco visible, ARIA, contraste y `prefers-reduced-motion`).
  - **PWA instalable y offline** mediante Service Worker.

---

## Guía paso a paso para videotutoriales de eXeLearning

1. **Prepara tu locución**: Graba tu audio en MP3, WAV, M4A u OGG (por ejemplo con Audacity o tu grabadora habitual) y cárgalo en el paso **1 · Audio y guion**.
2. **Añade el guion (opcional pero recomendado)**:
   - Pega tu guion y pulsa **Aplicar guion**, o pulsa **Transcribir con Whisper** para generarlo automáticamente en castellano, catalán, euskera o inglés.
   - El guion mejora los visemas y activa automáticamente expresiones según el texto (`¿?` → curiosidad, `¡!` / *sorpresa* → sorpresa, *bienvenidos* / *gracias* → alegre, *piensa* / *recuerda* → reflexión).
   - Puedes descargar los subtítulos en `.srt` o `.vtt` para YouTube, Moodle o tu editor.
3. **Elige una plantilla o configura el PiP**:
   - Para la apertura del tutorial: selecciona la plantilla **Introducción**.
   - Para superponer la mascota sobre tu captura de pantalla de eXeLearning: selecciona **Paso a paso (PiP)** o pulsa **Solo mascota (transparente)**.
4. **Exporta para tu editor de vídeo**:
   - **DaVinci Resolve / Premiere Pro / Kdenlive / Shotcut**: elige fondo **Transparente** + formato **Secuencia PNG con alfa (ZIP)** (máxima fidelidad y 100 % compatible) o **WebM VP9 con alfa**.
   - **CapCut / editores sencillos**: elige fondo **Verde croma exacto (#00FF00)** + formato **MP4 (H.264)** y aplica el efecto *Chroma Key* en verde puro.
   - Pulsa **Generar vídeo**, espera a que finalice la barra de progreso y descarga tu archivo.

---

## Requisitos de navegador y compatibilidad

| Navegador / Dispositivo | Vista previa 3D | WebM / MP4 offline (WebCodecs) | Secuencia PNG Alfa (ZIP) | `ffmpeg.wasm` |
| --- | :---: | :---: | :---: | :---: |
| **Chrome / Edge (escritorio y Chromebook)** | ✅ 30–60 fps | ✅ Offline rápido | ✅ 100 % | ✅ |
| **Firefox actual** | ✅ 30–60 fps | ⚠️ Fallback MediaRecorder / PNG ZIP | ✅ 100 % | ✅ |
| **Safari / macOS** | ✅ | ⚠️ Según versión de WebCodecs | ✅ 100 % | ✅ |

- Requiere **WebGL** habilitado. En portátiles antiguos o Chromebooks con poca GPU, selecciona **Calidad 3D → Baja**.
- Todo funciona sin conexión una vez visitada la app, **excepto** la primera descarga opcional de los modelos de Whisper o del motor `ffmpeg.wasm`.

---

## Limitaciones conocidas

- **Sincronización labial aproximada**: Los visemas se calculan a partir de la energía vocal, el espectro en 3 bandas y las letras del guion alineado; no realiza reconocimiento fonético forzado (*forced alignment*) ni captura facial por cámara.
- **WebM con alfa en Chromium**: El codificador `VideoEncoder` de WebCodecs actualmente no conserva el canal alfa en VP9; por ello, al elegir *WebM + Transparente* la app usa automáticamente `MediaRecorder` VP9 (tiempo real, requiere pestaña visible). Para alfa 100 % offline en segundo plano, utiliza **Secuencia PNG con alfa (ZIP)** o **WebM VP9 con alfa (ffmpeg.wasm)**.
- **ProRes 4444 (`.mov`)**: Al ejecutarse dentro de la memoria del navegador con `ffmpeg.wasm`, se recomienda solo para clips breves (≤ 15 segundos). Para vídeos más largos, utiliza **Secuencia PNG (ZIP)** o **WebM con alfa**.
- **Whisper en navegador**: La primera ejecución descarga el modelo `whisper-tiny` (~40 MB) desde Hugging Face CDN y puede ser lenta en equipos modestos.
- **Proyectos JSON**: Por rendimiento y tamaño, el archivo `.json` guarda todos los ajustes y el guion/segmentos, pero no incrusta el binario del audio (basta con volver a seleccionar el audio local al reabrir).

---

## Estructura del proyecto

```text
├── index.html                   # Interfaz accesible (WCAG 2.2 AA)
├── manifest.webmanifest         # Metadatos PWA
├── sw.js                        # Service Worker offline
├── assets/
│   ├── icons/                   # Iconos PWA
│   ├── screenshots/             # Capturas de documentación
│   └── vendor/                  # Three.js, fflate, webm-muxer y mp4-muxer locales
└── src/
    ├── main.js                  # Controlador principal
    ├── mascot3d/                # Contorno exacto, geometría 3D, rig facial y escena WebGL
    ├── audio/                   # Análisis espectral, 8 visemas, alineador SRT/VTT y Whisper
    ├── export/                  # Compositor PiP, WebCodecs, PNG ZIP, ffmpeg.wasm y MediaRecorder
    ├── ui/                      # Estado, plantillas eXeLearning, localStorage y JSON
    ├── i18n/                    # Traducciones ES, CA, EU, EN
    └── styles/                  # CSS responsive y WCAG AA
```

---

## Desarrollo local

No requiere paso de compilación ni Node.js obligatorio: basta cualquier servidor HTTP estático desde la raíz del proyecto, por ejemplo:

```bash
python -m http.server 8080
# o con Node:
npx serve .
```

## Licencia

El código fuente se distribuye bajo licencia **MIT** ([LICENSE](./LICENSE)). Consulta también en `LICENSE` la nota sobre los recursos gráficos originales de la mascota de estilo eXeLearning.
