# ✦ X Studio · Talking Mascot 3.0 (3D)

🌐 **Languages**: [Castellano](./README.md) · [Català](./README.ca.md) · **English**  
🚀 **Live Public App (GitHub Pages)**: <https://araico77.github.io/x-studio-mascota-parlante/>

A **100% browser-local, privacy-first** web app built for educators creating **eXeLearning** video tutorials. It turns any voiceover audio track into an animated **3D X-mascot** video—faithfully preserving the original 2D silhouette, proportions, and turquoise palette—ready to overlay in video editors with **alpha transparency**, **exact `#00FF00` chroma green**, or **Picture-in-Picture (PiP)** presets.

> 🔒 **Complete privacy**: Audio analysis, Three.js WebGL rendering, optional Whisper transcription, and video encoding all run locally inside your browser. **Your audio is never uploaded to any server.**

## Screenshots

![X Studio · Talking Mascot 3.0 Preview](./assets/screenshots/app-preview-3d.png)

![2D Original vs 3D Reconstruction Comparison](./assets/screenshots/comparison-2d-3d.png)

## Key Features

- **Faithful 3D Mascot (Three.js / WebGL)**:
  - Procedural inflated 3D mesh derived directly from the original mascot contour (`#31CDBB` body, `#84DBD2` top-left gloss highlight, `#15827A` subtle contour, `#19343C` glossy eyes & sculpted 3D mouth cavity, `#ED7894` 3D tongue).
  - 3-point studio lighting, organic blinking, breathing, squash & stretch, anticipation/follow-through, and 3D head/body parallax.
  - Independent eyes & mouth with all 5 expressions (*serene*, *happy*, *curiosity*, *reflection*, *surprise*) and **8 interpolated visemes** (`A`, `E`, `I`, `O`, `U`, `M/B/P`, `F/V`, `rest`).
  - **Low / Medium / High** 3D quality selector tuned for 30–60 fps on school laptops and Chromebooks.
- **Editor-Ready Offline Export**:
  - 4 quality presets (**Draft** 720p, **Standard** 1080p, **High** 1080p, **Maximum**), **24 / 30 / 60 fps**, and `1920×1080`, `1280×720`, `1080×1080`, `1080×1920`, custom size, and **tight mascot crop**.
  - **WebM (VP9/VP8 + alpha)**, **MP4 (H.264)** via offline **WebCodecs**, **RGBA PNG Sequence (ZIP)** (universal import into Premiere Pro, DaVinci Resolve, Shotcut, Kdenlive, CapCut), plus optional lazy-loaded **`ffmpeg.wasm`** for reliable H.264 MP4, offline WebM VP9+alpha, and short-clip ProRes 4444 (`.mov`).
- **PiP, Subtitles, Templates, i18n, WCAG 2.2 AA & Offline PWA**:
  - Corner/third/center PiP placement, X/Y margins, drop shadow, one-click **"Mascot only (transparent)"**, eXeLearning tutorial presets (*Introduction*, *Step-by-step*, *Conclusion*), optional badge & lower-third credits.
  - Exportable **SRT / VTT** subtitles with customizable appearance and improved pause-aware alignment.
  - Save/load **JSON** projects + `localStorage` preferences.
  - Full UI in **Spanish, Catalan, Basque, and English**.
  - Keyboard-accessible **WCAG 2.2 AA** UI with `prefers-reduced-motion` support and installable offline **PWA** (`sw.js`).

## Step-by-Step Guide for eXeLearning Tutorials

1. Upload your voiceover (MP3, WAV, M4A, OGG) in **1 · Audio & script**.
2. Paste your script and click **Apply script** (or click **Transcribe with Whisper** locally). Download `.srt` or `.vtt` subtitles if needed.
3. Choose an eXeLearning template (*Introduction*, *Step-by-step*, *Conclusion*), or click **Mascot only (transparent)** / pick **Exact Chroma Green (`#00FF00`)**.
4. Pick your export quality, FPS, and format (**PNG Sequence ZIP** or **WebM alpha** for NLE alpha compositing; **MP4 H.264** for direct sharing or chroma keying) and click **Generate video**.

## Browser Requirements & Known Limitations

- Requires a modern browser with **WebGL** (Chrome, Edge, Firefox, or Chromebook). Switch **3D Quality** to **Low** on entry-level Chromebooks.
- Lip-sync is acoustic/letter-driven approximation rather than forced phonetic alignment.
- Chromium's WebCodecs `VideoEncoder` currently omits VP9 alpha, so *WebM + Transparent* uses real-time `MediaRecorder` VP9; use **PNG Sequence (ZIP)** or **WebM alpha (ffmpeg.wasm)** for deterministic background-tab alpha rendering.
- ProRes 4444 (`.mov`) via `ffmpeg.wasm` is intended for short clips (≤ 15 s) due to browser memory limits.

## License

Source code is licensed under the **MIT License** ([LICENSE](./LICENSE)). See `LICENSE` for notes regarding the original eXeLearning-style mascot artwork.
