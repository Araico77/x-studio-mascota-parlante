// Dedicated Module Web Worker for local Whisper ASR — keeps UI & 3D animation 100% fluid (zero freeze!)
let pipePromise = null;

async function getPipeline() {
  if (!pipePromise) {
    pipePromise = (async () => {
      self.postMessage({ type: 'progress', stage: 'loading', progress: 0 });
      const { pipeline, env } = await import(
        'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2/dist/transformers.min.js'
      );
      env.allowLocalModels = false;
      env.useBrowserCache = true;
      // We are already inside a dedicated Web Worker, so avoid nested WASM proxy overhead
      if (env.backends?.onnx?.wasm) {
        env.backends.onnx.wasm.proxy = false;
        env.backends.onnx.wasm.numThreads = self.crossOriginIsolated
          ? Math.min(4, navigator.hardwareConcurrency || 2)
          : 1;
      }

      const fileProgress = new Map();
      let maxPct = 0;
      return pipeline('automatic-speech-recognition', 'onnx-community/whisper-tiny', {
        device: 'wasm',
        dtype: 'q8',
        progress_callback: (p) => {
          if (p.status === 'progress' && p.file && (p.total || 0) > 200_000) {
            fileProgress.set(p.file, { loaded: p.loaded || 0, total: p.total || 1 });
            let sumL = 0;
            let sumT = 0;
            for (const v of fileProgress.values()) {
              sumL += v.loaded;
              sumT += v.total;
            }
            // Expect ~40.5 MB combined encoder+decoder q8 weights so progress never jumps 100% -> 0%
            const denom = Math.max(40_500_000, sumT);
            const pct = Math.min(99, Math.round((sumL / denom) * 100));
            if (pct >= maxPct) {
              maxPct = pct;
              self.postMessage({ type: 'progress', stage: 'downloading', progress: pct });
            }
          }
        },
      });
    })();
  }
  return pipePromise;
}

/**
 * Split 16kHz mono PCM into <= 24s chunks at local energy minima (pauses),
 * skipping leading & trailing silence for faster inference and progressive UI feedback.
 */
function buildSmartChunks(mono, sampleRate = 16000) {
  const totalSamples = mono.length;
  const threshold = 0.008;

  // Trim leading & trailing silence (leave 0.15s safety pad)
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

    // Find quietest pause around cursor + 14s for fast progressive text appearance & low RAM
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

self.onmessage = async (event) => {
  const { id, pcm, language, duration } = event.data || {};
  try {
    const pipe = await getPipeline();
    const chunks = buildSmartChunks(pcm, 16000);

    if (!chunks.length) {
      self.postMessage({ type: 'done', id, text: '', segments: [] });
      return;
    }

    const allSegments = [];
    const textParts = [];

    for (let ci = 0; ci < chunks.length; ci++) {
      const ch = chunks[ci];
      self.postMessage({
        type: 'progress',
        id,
        stage: 'transcribing',
        chunkIndex: ci + 1,
        totalChunks: chunks.length,
        progress: Math.round((ci / chunks.length) * 100),
      });

      const opts = {
        return_timestamps: true,
        task: 'transcribe',
        // No redundant sliding-window overlap since we already split cleanly at <= 24s pauses!
        chunk_length_s: 30,
        stride_length_s: 0,
        // Prevent whisper-tiny hallucination loops that can stall decoding for minutes
        max_new_tokens: 128,
        no_repeat_ngram_size: 3,
      };
      if (language) opts.language = language;

      const res = await pipe(ch.pcm, opts);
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
      text: textParts.join(' '),
      segments: allSegments,
    });
  } catch (err) {
    self.postMessage({
      type: 'error',
      id,
      message: err?.message || String(err),
    });
  }
};
