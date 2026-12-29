/**
 * Real-time MediaRecorder fallback exporter (preserves v2.0 WebM VP9/VP8 alpha & native MP4 support).
 */
export async function exportWithMediaRecorder({
  container,
  canvas,
  audioEl,
  audioDestStream,
  fps,
  bitrate,
  duration,
  renderAtTime,
  signal,
  onProgress,
}) {
  if (!canvas.captureStream || typeof MediaRecorder === 'undefined') {
    throw new Error('Este navegador no admite MediaRecorder sobre Canvas. Prueba Secuencia PNG (ZIP) o ffmpeg.wasm.');
  }

  const candidates =
    container === 'mp4'
      ? ['video/mp4;codecs=avc1.42001f,mp4a.40.2', 'video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4']
      : ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9', 'video/webm'];

  const mimeType = candidates.find((m) => MediaRecorder.isTypeSupported(m));
  if (!mimeType) {
    throw new Error(`El formato ${container.toUpperCase()} no está soportado por MediaRecorder en este navegador.`);
  }

  const stream = canvas.captureStream(fps);
  const videoTracks = stream.getVideoTracks();
  if (audioDestStream) {
    audioDestStream.getAudioTracks().forEach((tr) => stream.addTrack(tr));
  }

  const chunks = [];
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: bitrate,
    audioBitsPerSecond: 192000,
  });

  return new Promise((resolve, reject) => {
    let rafId = 0;
    let finished = false;
    let lastT = 0;

    const cleanup = () => {
      cancelAnimationFrame(rafId);
      videoTracks.forEach((tr) => tr.stop());
      audioEl.removeEventListener('ended', onEnded);
      signal?.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      if (finished) return;
      finished = true;
      audioEl.pause();
      if (recorder.state !== 'inactive') recorder.stop();
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };

    const onEnded = () => {
      if (recorder.state === 'recording') recorder.stop();
    };

    signal?.addEventListener('abort', onAbort);
    audioEl.addEventListener('ended', onEnded);

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    recorder.onerror = (e) => {
      if (finished) return;
      finished = true;
      audioEl.pause();
      cleanup();
      reject(new Error(e.error?.message || 'Error en MediaRecorder'));
    };

    recorder.onstop = () => {
      if (finished) return;
      finished = true;
      cleanup();
      onProgress?.({ ratio: 1, phase: 'done' });
      resolve(new Blob(chunks, { type: recorder.mimeType || mimeType }));
    };

    const pump = () => {
      if (finished) return;
      const cur = audioEl.currentTime || 0;
      const dt = Math.max(1 / 120, Math.min(0.1, cur - lastT || 1 / fps));
      lastT = cur;
      renderAtTime(cur, dt);
      onProgress?.({
        ratio: Math.min(0.99, cur / Math.max(0.1, duration)),
        phase: 'realtime',
      });
      if (!audioEl.paused && !audioEl.ended) {
        rafId = requestAnimationFrame(pump);
      }
    };

    audioEl.pause();
    audioEl.currentTime = 0;
    renderAtTime(0, 1 / fps);
    recorder.start(250);
    audioEl
      .play()
      .then(() => {
        rafId = requestAnimationFrame(pump);
      })
      .catch((err) => {
        if (!finished) {
          finished = true;
          if (recorder.state !== 'inactive') recorder.stop();
          cleanup();
          reject(err);
        }
      });
  });
}
