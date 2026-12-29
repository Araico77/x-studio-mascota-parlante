let workerInstance = null;
let jobSeq = 0;

function getWorker() {
  if (!workerInstance) {
    workerInstance = new Worker(new URL('./whisper.worker.js?v=320', import.meta.url), {
      type: 'module',
    });
  }
  return workerInstance;
}

/**
 * Non-blocking local Whisper transcription inside a dedicated Web Worker.
 * Supports progressive chunk streaming, real progress bar, and instant AbortSignal cancellation.
 */
export async function transcribeWithWhisper(audioBuffer, language, onProgress, signal) {
  // Resample audio to 16 kHz mono offline (fast, runs in native audio thread)
  const off = new OfflineAudioContext(1, Math.ceil(audioBuffer.duration * 16000), 16000);
  const src = off.createBufferSource();
  src.buffer = audioBuffer;
  src.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();
  // Clone PCM Float32Array so we can zero-copy transfer it to the Web Worker
  const mono = new Float32Array(rendered.getChannelData(0));

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const worker = getWorker();
  const id = ++jobSeq;

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      worker.removeEventListener('message', onMsg);
      worker.removeEventListener('error', onErr);
      signal?.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      cleanup();
      // Terminate worker immediately so CPU inference stops instantaneously without freezing
      worker.terminate();
      workerInstance = null;
      reject(new DOMException('Aborted', 'AbortError'));
    };

    const onErr = (e) => {
      cleanup();
      worker.terminate();
      workerInstance = null;
      reject(new Error(e.message || 'Error interno en el Worker de Whisper.'));
    };

    const onMsg = (e) => {
      const data = e.data || {};
      if (data.id !== undefined && data.id !== id) return;
      if (data.type === 'progress') {
        onProgress?.(data);
      } else if (data.type === 'partial') {
        onProgress?.({
          stage: 'partial',
          backend: data.backend,
          progress: data.progress,
          chunkIndex: data.chunkIndex,
          totalChunks: data.totalChunks,
          text: data.text,
          segments: data.segments,
        });
      } else if (data.type === 'done') {
        cleanup();
        resolve({ text: data.text, segments: data.segments, backend: data.backend });
      } else if (data.type === 'error') {
        cleanup();
        reject(new Error(data.message));
      }
    };

    worker.addEventListener('message', onMsg);
    worker.addEventListener('error', onErr);
    signal?.addEventListener('abort', onAbort);

    worker.postMessage(
      { id, pcm: mono, language, duration: audioBuffer.duration },
      [mono.buffer]
    );
  });
}
