import { compositeFrame, resolveOutputDimensions } from './compositor.js';
import { exportPngSequenceZip } from './pngZipExporter.js';
import { exportWithWebCodecs, probeWebCodecsSupport } from './webcodecsExporter.js';
import { exportWithFFmpeg } from './ffmpegExporter.js';
import { exportWithMediaRecorder } from './mediaRecorderFallback.js';

export const QUALITY_PRESETS = Object.freeze({
  draft:    { id: 'draft',    defaultW: 1280, defaultH: 720,  bitrate: 2_500_000 },
  standard: { id: 'standard', defaultW: 1920, defaultH: 1080, bitrate: 6_000_000 },
  high:     { id: 'high',     defaultW: 1920, defaultH: 1080, bitrate: 12_000_000 },
  max:      { id: 'max',      defaultW: 1920, defaultH: 1080, bitrate: 22_000_000 },
});

/**
 * Orchestrate reliable export across formats & quality presets.
 * Supports offline deterministic frame-by-frame rendering (WebCodecs, PNG ZIP, ffmpeg.wasm)
 * and transparent MediaRecorder fallback.
 */
export async function runExport({
  state,
  stage3d,
  audioBuffer,
  audioEl,
  audioDestStream,
  getFrameInputs,
  signal,
  onProgress,
}) {
  if (!audioBuffer) {
    throw new Error('Carga un audio antes de exportar.');
  }

  const preset = QUALITY_PRESETS[state.exportQuality] || QUALITY_PRESETS.standard;
  const fps = Number(state.exportFps) || 30;
  const format = state.exportFormat || 'webm';
  const duration = audioBuffer.duration;
  const bg = state.mascotOnly ? 'alpha' : state.bg;

  if (bg === 'alpha' && (format === 'mp4' || format === 'mp4-ffmpeg')) {
    throw new Error('MP4 (H.264) no admite canal alfa transparente. Selecciona WebM con alfa, Secuencia PNG (ZIP), ProRes 4444 o fondo verde croma (#00FF00).');
  }

  const { width, height, isCropped } = resolveOutputDimensions(state);
  const offCanvas = document.createElement('canvas');
  offCanvas.width = width;
  offCanvas.height = height;
  const offCtx = offCanvas.getContext('2d', { alpha: true });

  // Reset mascot physics so offline export is 100% deterministic from t=0
  stage3d.resetPhysics();

  const renderAtFrame = (t, dt) => {
    const { rigParams, activeSegment } = getFrameInputs(t, dt);
    compositeFrame({
      ctx: offCtx,
      width,
      height,
      stage3d,
      rigParams,
      state,
      activeSegment,
      isCropped,
      isExport: true,
    });
  };

  let blob;
  let ext;
  let engineUsed;

  if (format === 'png-zip') {
    ext = 'zip';
    engineUsed = 'PNG RGBA Sequence (ZIP offline)';
    blob = await exportPngSequenceZip({
      canvas: offCanvas,
      renderAtFrame,
      audioBuffer,
      fps,
      duration,
      signal,
      onProgress,
    });
  } else if (format === 'mp4-ffmpeg' || format === 'webm-alpha-ffmpeg' || format === 'prores-ffmpeg') {
    ext = format === 'mp4-ffmpeg' ? 'mp4' : format === 'webm-alpha-ffmpeg' ? 'webm' : 'mov';
    engineUsed = `ffmpeg.wasm (${ext.toUpperCase()} offline)`;
    blob = await exportWithFFmpeg({
      mode: format,
      canvas: offCanvas,
      renderAtFrame,
      audioBuffer,
      fps,
      bitrate: preset.bitrate,
      duration,
      signal,
      onProgress,
    });
  } else if (format === 'webm' && bg === 'alpha') {
    // WebCodecs VP9 currently strips alpha in Chromium; MediaRecorder VP9 preserves true alpha!
    ext = 'webm';
    engineUsed = 'MediaRecorder WebM VP9 (alfa)';
    blob = await exportWithMediaRecorder({
      container: 'webm',
      canvas: offCanvas,
      audioEl,
      audioDestStream,
      fps,
      bitrate: preset.bitrate,
      duration,
      renderAtTime: renderAtFrame,
      signal,
      onProgress,
    });
  } else {
    // 'webm' (opaque/chroma) or 'mp4' (native): prefer deterministic offline WebCodecs!
    const container = format === 'mp4' ? 'mp4' : 'webm';
    ext = container;
    const probe = await probeWebCodecsSupport(container, width, height, fps, preset.bitrate);
    if (probe.supported) {
      engineUsed = `WebCodecs (${container.toUpperCase()} offline)`;
      blob = await exportWithWebCodecs({
        container,
        canvas: offCanvas,
        renderAtFrame,
        audioBuffer,
        fps,
        bitrate: preset.bitrate,
        duration,
        signal,
        onProgress,
      });
    } else {
      engineUsed = `MediaRecorder (${container.toUpperCase()})`;
      blob = await exportWithMediaRecorder({
        container,
        canvas: offCanvas,
        audioEl,
        audioDestStream,
        fps,
        bitrate: preset.bitrate,
        duration,
        renderAtTime: renderAtFrame,
        signal,
        onProgress,
      });
    }
  }

  return {
    blob,
    ext,
    engineUsed,
    filename: `Mascota_X_${width}x${height}_${fps}fps_${preset.id}.${ext}`,
    width,
    height,
    fps,
  };
}
