let cachedPipeline = null;

/**
 * Lazy-load Whisper tiny in-browser (100% local WASM processing, audio never leaves the device).
 * Supports Spanish, Catalan, Basque, English, or automatic language detection.
 */
export async function transcribeWithWhisper(audioBuffer, language, onProgress) {
  if (!cachedPipeline) {
    onProgress?.({ stage: 'loading', progress: 0 });
    const { pipeline, env } = await import(
      'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2/dist/transformers.min.js'
    );
    env.allowLocalModels = false;
    cachedPipeline = await pipeline('automatic-speech-recognition', 'onnx-community/whisper-tiny', {
      device: 'wasm',
      dtype: 'q8',
      progress_callback: (p) => {
        if (p.status === 'progress') {
          onProgress?.({ stage: 'downloading', progress: Math.round(p.progress || 0) });
        }
      },
    });
  }

  // Resample audio to 16 kHz mono offline
  const off = new OfflineAudioContext(1, Math.ceil(audioBuffer.duration * 16000), 16000);
  const src = off.createBufferSource();
  src.buffer = audioBuffer;
  src.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();
  const mono = rendered.getChannelData(0);

  onProgress?.({ stage: 'transcribing', progress: 100 });
  const opts = {
    return_timestamps: true,
    chunk_length_s: 25,
    stride_length_s: 4,
    task: 'transcribe',
  };
  if (language) opts.language = language;

  const result = await cachedPipeline(mono, opts);
  const segments = (result.chunks || [])
    .map((c) => ({
      start: c.timestamp?.[0] || 0,
      end: c.timestamp?.[1] ?? audioBuffer.duration,
      text: (c.text || '').trim(),
    }))
    .filter((s) => s.text.length > 0);

  return {
    text: (result.text || '').trim(),
    segments,
  };
}
