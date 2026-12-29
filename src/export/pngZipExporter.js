import { zipSync, strToU8 } from '../../assets/vendor/fflate.esm.js';
import { audioBufferToWavBytes } from '../audio/audioAnalyzer.js';

/**
 * Deterministic offline frame-by-frame RGBA PNG sequence exporter packed into a ZIP.
 * Works in ALL desktop/Chromebook browsers, preserves 100% true alpha transparency,
 * never requires tab focus, and imports directly into Premiere Pro, DaVinci Resolve,
 * Shotcut, Kdenlive, and CapCut.
 */
export async function exportPngSequenceZip({
  canvas,
  renderAtFrame,
  audioBuffer,
  fps,
  duration,
  signal,
  onProgress,
}) {
  const totalFrames = Math.max(1, Math.ceil(duration * fps));
  const files = {};
  const digits = String(totalFrames).length;

  for (let i = 0; i < totalFrames; i++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const t = i / fps;
    renderAtFrame(t, 1 / fps);

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('No se pudo codificar el fotograma PNG.'))), 'image/png');
    });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const name = `frames/frame_${String(i + 1).padStart(Math.max(4, digits), '0')}.png`;
    files[name] = [bytes, { level: 0 }]; // PNG is already compressed -> store without re-deflating for blazing speed!

    onProgress?.({
      frame: i + 1,
      totalFrames,
      ratio: ((i + 1) / totalFrames) * 0.92,
      phase: 'rendering',
    });

    // Yield briefly to UI so progress bar and Cancel button stay responsive
    if (i % 3 === 0) await new Promise((r) => setTimeout(r, 0));
  }

  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  onProgress?.({ frame: totalFrames, totalFrames, ratio: 0.95, phase: 'packaging' });
  await new Promise((r) => setTimeout(r, 0));

  if (audioBuffer) {
    files['audio.wav'] = [audioBufferToWavBytes(audioBuffer), { level: 0 }];
  }

  const guide = [
    'X Studio · Mascota parlante 3.0 — Secuencia PNG con canal alfa',
    '==============================================================',
    `FPS: ${fps}`,
    `Resolución: ${canvas.width} x ${canvas.height}`,
    `Fotogramas: ${totalFrames}`,
    '',
    'Cómo importar en editores de vídeo:',
    '- DaVinci Resolve: Arrasta la carpeta frames/ al Media Pool (la detecta como secuencia de imágenes con alfa) y añade audio.wav.',
    '- Adobe Premiere Pro: Archivo > Importar > selecciona frames/frame_0001.png y marca "Secuencia de imágenes". Ajusta Interpretar material a ' + fps + ' fps.',
    '- Kdenlive / Shotcut: Añadir clip de secuencia de imágenes seleccionando frames/frame_0001.png a ' + fps + ' fps y sincroniza audio.wav.',
    '- CapCut: Importa el vídeo WebM/MP4 o la secuencia PNG en una pista superior sobre tu captura de pantalla.',
  ].join('\r\n');
  files['LEEME_IMPORTAR.txt'] = strToU8(guide);

  const zipped = zipSync(files, { level: 0 });
  onProgress?.({ frame: totalFrames, totalFrames, ratio: 1, phase: 'done' });
  return new Blob([zipped], { type: 'application/zip' });
}
