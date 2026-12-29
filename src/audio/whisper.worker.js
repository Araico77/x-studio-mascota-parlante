// Dedicated Module Web Worker for local Whisper ASR:
// WebGPU-first (3x-5x faster) with automatic fallback to WASM q8, throttled progress,
// pause-aware chunking, and 100% browser-local execution.
let transformersModPromise = null;
let pipePromise = null;
let activeBackend = null; // 'webgpu' | 'wasm'
let webgpuDisabled = false;

async function getTransformers() {
  if (!transformersModPromise) {
    transformersModPromise = import(
      'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2/dist/transformers.min.js'
    ).then((mod) => {
      mod.env.allowLocalModels = false;
      mod.env.useBrowserCache = true;
      if (mod.env.backends?.onnx?.wasm) {
        mod.env.backends.onnx.wasm.proxy = false;
        mod.env.backends.onnx.wasm.numThreads = self.crossOriginIsolated
          ? Math.min(4, navigator.hardwareConcurrency || 2)
          : 1;
      }
      return mod;
    });
  }
  return transformersModPromise;
}

async function detectWebGPU() {
  if (webgpuDisabled || !self.navigator?.gpu) {
    return { supported: false, hasF16: false };
  }
  try {
    const adapter = await self.navigator.gpu.requestAdapter();
    if (!adapter) return { supported: false, hasF16: false };
    return {
      supported: true,
      hasF16: Boolean(adapter.features?.has?.('shader-f16')),
    };
  } catch {
    return { supported: false, hasF16: false };
  }
}

function makeThrottledProgressCallback(backendLabel, expectedBytes) {
  const fileProgress = new Map();
  let lastPct = -1;
  let lastSentAt = 0;

  return (p) => {
    if (p.status !== 'progress' || !p.file || (p.total || 0) <= 200_000) return;
    fileProgress.set(p.file, { loaded: p.loaded || 0, total: p.total || 1 });
    let sumL = 0;
    let sumT = 0;
    for (const v of fileProgress.values()) {
      sumL += v.loaded;
      sumT += v.total;
    }
    const denom = Math.max(expectedBytes, sumT);
    const pct = Math.min(99, Math.round((sumL / denom) * 100));
    const now = performance.now();
    // Only emit when integer percentage strictly increases and at most ~8x/sec
    if (pct > lastPct && (now - lastSentAt >= 120 || pct >= 99)) {
      lastPct = pct;
      lastSentAt = now;
      self.postMessage({
        type: 'progress',
        stage: 'downloading',
        progress: pct,
        backend: backendLabel,
      });
    }
  };
}

async function createPipelineForBackend(preferWebGPU) {
  const { pipeline } = await getTransformers();
  if (preferWebGPU) {
    const gpu = await detectWebGPU();
    if (gpu.supported) {
      activeBackend = 'webgpu';
      self.postMessage({ type: 'progress', stage: 'loading', progress: 0, backend: 'WebGPU' });
      try {
        return await pipeline('automatic-speech-recognition', 'onnx-community/whisper-tiny', {
          device: 'webgpu',
          dtype: {
            encoder_model: gpu.hasF16 ? 'fp16' : 'fp32',
            decoder_model_merged: 'q4',
          },
          progress_callback: makeThrottledProgressCallback('WebGPU', 44_000_000),
        });
      } catch (err) {
        // Gracefully fall back to WASM if WebGPU shader/device fails on this GPU
        console.warn('[Whisper Worker] WebGPU unavailable, falling back to WASM:', err);
        webgpuDisabled = true;
      }
    }
  }

  activeBackend = 'wasm';
  self.postMessage({ type: 'progress', stage: 'loading', progress: 0, backend: 'WASM' });
  return pipeline('automatic-speech-recognition', 'onnx-community/whisper-tiny', {
    device: 'wasm',
    dtype: 'q8',
    progress_callback: makeThrottledProgressCallback('WASM', 40_500_000),
  });
}

async function getPipeline() {
  if (!pipePromise) {
    pipePromise = createPipelineForBackend(!webgpuDisabled).catch((err) => {
      pipePromise = null;
      throw err;
    });
  }
  return pipePromise;
}

/**
 * Split 16kHz mono PCM into <= 16s chunks at local energy minima (pauses),
 * skipping leading & trailing silence for faster inference and progressive UI feedback.
 */
function buildSmartChunks(mono, sampleRate = 16000) {
  const totalSamples = mono.length;
  const threshold = 0.008;

  let firstActive = 0;
  while (firstActive < totalSamples && Math.abs(mono[firstActive]) < threshold) firstActive++;
  if (firstActive >= totalSamples) {
    return [];
  }
  let lastActive = totalSamples - 1;
  while (lastActive > firstActive && Math.abs(mono[lastActive]) < threshold) lastActive--;

  const pad = Math.floor(0.15 * sampleRate);
  const startIdx = Math.max(0, firstActive - pad);
  const endIdx = Math.min(totalSamples, lastActive + pad);

  const maxChunkSamples = 16 * sampleRate;
  if (endIdx - startIdx <= maxChunkSamples) {
    return [{ offsetSec: startIdx / sampleRate, pcm: mono.subarray(startIdx, endIdx) }];
  }

  const chunks = [];
  let cursor = startIdx;
  const searchHalfWin = Math.floor(2.0 * sampleRate);
  const winRms = Math.floor(0.08 * sampleRate);

  while (cursor < endIdx) {
    const remaining = endIdx - cursor;
    if (remaining <= maxChunkSamples) {
      chunks.push({ offsetSec: cursor / sampleRate, pcm: mono.subarray(cursor, endIdx) });
      break;
    }

    const target = cursor + 14 * sampleRate;
    const lo = Math.max(cursor + 9 * sampleRate, target - searchHalfWin);
    const hi = Math.min(endIdx - 2 * sampleRate, target + searchHalfWin);
    let bestSplit = target;
    let bestEnergy = Infinity;

    for (let pos = lo; pos < hi; pos += winRms) {
      let e = 0;
      const stop = Math.min(endIdx, pos + winRms);
      for (let i = pos; i < stop; i += 4) e += mono[i] * mono[i];
      if (e < bestEnergy) {
        bestEnergy = e;
        bestSplit = pos + (winRms >> 1);
      }
    }

    chunks.push({ offsetSec: cursor / sampleRate, pcm: mono.subarray(cursor, bestSplit) });
    cursor = bestSplit;
  }
  return chunks;
}

async function runTranscription(id, pcm, language, duration) {
  let pipe = await getPipeline();
  const chunks = buildSmartChunks(pcm, 16000);

  if (!chunks.length) {
    self.postMessage({
      type: 'done',
      id,
      text: '',
      segments: [],
      backend: activeBackend === 'webgpu' ? 'WebGPU' : 'WASM',
    });
    return;
  }

  const allSegments = [];
  const textParts = [];

  for (let ci = 0; ci < chunks.length; ci++) {
    const ch = chunks[ci];
    const backendLabel = activeBackend === 'webgpu' ? 'WebGPU' : 'WASM';
    self.postMessage({
      type: 'progress',
      id,
      stage: 'transcribing',
      backend: backendLabel,
      chunkIndex: ci + 1,
      totalChunks: chunks.length,
      progress: Math.round((ci / chunks.length) * 100),
    });

    const opts = {
      return_timestamps: true,
      task: 'transcribe',
      chunk_length_s: 30,
      stride_length_s: 0,
      max_new_tokens: 128,
      no_repeat_ngram_size: 3,
    };
    if (language) opts.language = language;

    let res;
    try {
      res = await pipe(ch.pcm, opts);
    } catch (err) {
      // If WebGPU inference throws at runtime (driver quirk / OOM), transparently retry on WASM!
      if (activeBackend === 'webgpu' && !webgpuDisabled) {
        console.warn('[Whisper Worker] WebGPU inference error, retrying on WASM:', err);
        webgpuDisabled = true;
        pipePromise = null;
        pipe = await getPipeline();
        self.postMessage({
          type: 'progress',
          id,
          stage: 'transcribing',
          backend: 'WASM',
          chunkIndex: ci + 1,
          totalChunks: chunks.length,
          progress: Math.round((ci / chunks.length) * 100),
        });
        res = await pipe(ch.pcm, opts);
      } else {
        throw err;
      }
    }

    const chunkText = (res.text || '').trim();
    if (chunkText) textParts.push(chunkText);

    const chunkDur = ch.pcm.length / 16000;
    const rawSegs = (res.chunks || [])
      .map((c) => {
        const s0 = (c.timestamp?.[0] ?? 0) + ch.offsetSec;
        const s1 = (c.timestamp?.[1] ?? chunkDur) + ch.offsetSec;
        return {
          start: Math.max(0, Math.min(duration, s0)),
          end: Math.max(s0 + 0.05, Math.min(duration, s1)),
          text: (c.text || '').trim(),
        };
      })
      .filter((s) => s.text.length > 0);

    if (rawSegs.length) {
      allSegments.push(...rawSegs);
    } else if (chunkText) {
      allSegments.push({
        start: ch.offsetSec,
        end: Math.min(duration, ch.offsetSec + chunkDur),
        text: chunkText,
      });
    }

    self.postMessage({
      type: 'partial',
      id,
      backend: activeBackend === 'webgpu' ? 'WebGPU' : 'WASM',
      chunkIndex: ci + 1,
      totalChunks: chunks.length,
      progress: Math.round(((ci + 1) / chunks.length) * 100),
      text: textParts.join(' '),
      segments: allSegments,
    });
  }

  self.postMessage({
    type: 'done',
    id,
    backend: activeBackend === 'webgpu' ? 'WebGPU' : 'WASM',
    text: textParts.join(' '),
    segments: allSegments,
  });
}

self.onmessage = async (event) => {
  const { id, pcm, language, duration } = event.data || {};
  try {
    await runTranscription(id, pcm, language, duration);
  } catch (err) {
    self.postMessage({
      type: 'error',
      id,
      message: err?.message || String(err),
    });
  }
};
