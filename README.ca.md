# ✦ X Studio · Mascota parlant 3.0 (3D)

🌐 **Idiomes**: [Castellano](./README.md) · **Català** · [English](./README.en.md)  
🚀 **Aplicació pública (GitHub Pages)**: <https://araico77.github.io/x-studio-mascota-parlante/>

Aplicació web **100 % local i privada** pensada per a docents que creen videotutorials sobre **eXeLearning**. Converteix qualsevol locució d’àudio en un vídeo animat amb la mascota **X en 3D** (fidel a la silueta, les proporcions i la paleta originals), llesta per superposar en qualsevol editor de vídeo (*picture-in-picture*, fons transparent o verd croma `#00FF00`).

> 🔒 **Privacitat total**: Tot es processa localment al teu navegador (anàlisi vocal, renderitzat 3D WebGL, transcripció opcional amb Whisper i exportació). **L’àudio no es puja mai a cap servidor.**

## Captures

![Vista prèvia de X Studio · Mascota parlant 3.0](./assets/screenshots/app-preview-3d.png)

![Comparativa 2D original vs 3D](./assets/screenshots/comparison-2d-3d.png)

## Ús pas a pas per a videotutorials d’eXeLearning

1. **Carrega la locució** (MP3, WAV, M4A o OGG) al bloc **1 · Àudio i guió**.
2. **Afegeix el guió (opcional)**: enganxa el text i prem **Aplica el guió**, o genera’l localment amb **Transcriu amb Whisper** (català, castellà, euskera, anglès o automàtic). També pots descarregar els subtítols en **SRT** o **VTT**.
3. **Configura la mascota 3D i el PiP**: escull una plantilla (*Introducció*, *Pas a pas*, *Conclusió*), activa **Només mascota (transparent)** o tria **Verd croma exacte (#00FF00)**, ajusta la posició, marges, ombra i qualitat 3D (*Baixa / Mitjana / Alta*).
4. **Exporta per al teu editor de vídeo**:
   - **Premiere Pro / DaVinci Resolve / Kdenlive / Shotcut**: fons **Transparent** + **Seqüència PNG amb alfa (ZIP)** (offline, màxima compatibilitat) o **WebM VP9 amb alfa**.
   - **CapCut i editors lleugers**: fons **Verd croma (#00FF00)** + **MP4 (H.264)** via WebCodecs o `ffmpeg.wasm`.

## Requisits i limitacions conegudes

- Funciona a **Chrome, Edge, Firefox actuals i Chromebooks** amb WebGL habilitat. En dispositius modestos, selecciona **Qualitat 3D → Baixa**.
- La sincronització labial és aproximada (energia vocal + espectre + lletres del guió).
- WebM amb canal alfa natiu utilitza `MediaRecorder` en temps real; per a exportació offline amb alfa en segon pla, utilitza **Seqüència PNG (ZIP)** o **WebM alfa (ffmpeg.wasm)**.
- ProRes 4444 (`.mov`) es recomana només per a clips curts (≤ 15 s) per consum de memòria al navegador.

## Llicència

Codi sota llicència **MIT** ([LICENSE](./LICENSE)). Consulta `LICENSE` per als recursos gràfics de la mascota.
