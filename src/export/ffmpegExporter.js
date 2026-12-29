import { audioBufferToWavBytes } from '../audio/audioAnalyzer.js';

let ffmpegInstance = null;

async function toBlobURL(url, mimeType) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} al descargar ${url}`);
  const buf = await res.arrayBuffer();
  return URL.createObjectURL(new Blob([buf], { type: mimeType }));
}

async function getFFmpeg(onProgress) {
  if (ffmpegInstance) return ffmpegInstance;
  onProgress?.({ ratio: 0.02, phase: 'ffmpeg-loading' });

  const { FFmpeg } = await import('https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.10/dist/esm/index.js');
  const ffmpeg = new FFmpeg();
  const baseURL = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/esm';
  const coreURL = await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript');
  const wasmURL = await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm');

  await ffmpeg.load({ coreURL, wasmURL });
  ffmpegInstance = ffmpeg;
  return ffmpeg;
}

/**
 * Reliable offline export powered by single-threaded ffmpeg.wasm (works on GitHub Pages
 * without requiring COOP/COEP SharedArrayBuffer headers).
 *
 * Supports:
 * - 'mp4-ffmpeg'        : Universal H.264 (yuv420p) + AAC MP4
 * - 'webm-alpha-ffmpeg' : Deterministic offline WebM VP9 with true alpha (yuva420p) + Opus
 * - 'prores-ffmpeg'     : ProRes 4444 (.mov) with alpha (yuva444p10le) for Premiere/DaVinci (short clips)
 */
export async function exportWithFFmpeg({
  mode,
  canvas,
  renderAtFrame,
  audioBuffer,
  fps,
  bitrate,
  duration,
  signal,
  onProgress,
}) {
  const ffmpeg = await getFFmpeg(onProgress);
  const totalFrames = Math.max(1, Math.ceil(duration * fps));
  const useAlpha = mode === 'webm-alpha-ffmpeg' || mode === 'prores-ffmpeg';
  const imgMime = useAlpha ? 'image/png' : 'image/jpeg';
  const imgExt = useAlpha ? 'png' : 'jpg';
  const imgQuality = useAlpha ? undefined : 0.94;

  // Clean previous run files safely
  const written = [];
  const cleanup = async () => {
    for (const f of written) {
      try {
        await ffmpeg.deleteFile(f);
      } catch {
        // ignore
      }
    }
  };

  try {
    // 1. Render all frames deterministically into MEMFS
    for (let i = 0; i < totalFrames; i++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      renderAtFrame(i / fps, 1 / fps);
      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Error generando fotograma para FFmpeg.'))),
          imgMime,
          imgQuality
        );
      });
      const fname = `f_${String(i + 1).padStart(5, '0')}.${imgExt}`;
      await ffmpeg.writeFile(fname, new Uint8Array(await blob.arrayBuffer()));
      written.push(fname);

      onProgress?.({
        frame: i + 1,
        totalFrames,
        ratio: 0.05 + ((i + 1) / totalFrames) * 0.55,
        phase: 'rendering',
      });
      if (i % 4 === 0) await new Promise((r) => setTimeout(r, 0));
    }

    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    let hasAudio = false;
    if (audioBuffer) {
      await ffmpeg.writeFile('audio.wav', audioBufferToWavBytes(audioBuffer));
      written.push('audio.wav');
      hasAudio = true;
    }

    // Hook progress during transcoding
    const progHandler = ({ progress }) => {
      const p = Math.max(0, Math.min(1, progress || 0));
      onProgress?.({
        frame: totalFrames,
        totalFrames,
        ratio: 0.62 + p * 0.35,
        phase: 'transcoding',
      });
    };
    ffmpeg.on('progress', progHandler);

    const kBitrate = `${Math.max(1500, Math.round(bitrate / 1000))}k`;
    let outName;
    let outMime;
    const args = ['-framerate', String(fps), '-i', `f_%05d.${imgExt}`];
    if (hasAudio) args.push('-i', 'audio.wav');

    if (mode === 'mp4-ffmpeg') {
      outName = 'out.mp4';
      outMime = 'video/mp4';
      args.push(
        '-c:v', 'libx264',
        '-pix_fmt', 'yuv420p',
        '-b:v', kBitrate,
        '-preset', 'veryfast',
        '-movflags', '+faststart'
      );
      if (hasAudio) args.push('-c:a', 'aac', '-b:a', '192k', '-shortest');
    } else if (mode === 'webm-alpha-ffmpeg') {
      outName = 'out.webm';
      outMime = 'video/webm';
      args.push(
        '-c:v', 'libvpx-vp9',
        '-pix_fmt', 'yuva420p',
        '-auto-alt-ref', '0',
        '-b:v', kBitrate,
        '-deadline', 'realtime',
        '-cpu-used', '6'
      );
      if (hasAudio) args.push('-c:a', 'libopus', '-b:a', '192k', '-shortest');
    } else {
      // ProRes 4444 with alpha (.mov)
      outName = 'out.mov';
      outMime = 'video/quicktime';
      args.push(
        '-c:v', 'prores_ks',
        '-profile:v', '4',
        '-pix_fmt', 'yuva444p10le',
        '-alpha_bits', '16'
      );
      if (hasAudio) args.push('-c:a', 'pcm_s16le', '-shortest');
    }
    args.push('-y', outName);
    written.push(outName);

    await ffmpeg.exec(args);
    ffmpeg.off('progress', progHandler);

    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const data = await ffmpeg.readFile(outName);
    onProgress?.({ frame: totalFrames, totalFrames, ratio: 1, phase: 'done' });
    return new Blob([data.buffer], { type: outMime });
  } finally {
    await cleanup();
  }
}
