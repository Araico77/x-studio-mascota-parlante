export const ANALYSIS_STEP = 0.02; // 50 Hz feature frames

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));

/**
 * Analyze decoded AudioBuffer into 50Hz voice features:
 * - amp: noise-gated normalized amplitude (0..1)
 * - z: zero-crossing rate (sibilant/fricative proxy)
 * - lowRatio / midRatio / highRatio: 3-band spectral energy distribution (formant proxy for O/U vs A vs E/I/FV)
 */
export function analyzeAudioBuffer(audioBuffer) {
  const ch0 = audioBuffer.getChannelData(0);
  const sr = audioBuffer.sampleRate;
  const nFrames = Math.ceil(audioBuffer.duration / ANALYSIS_STEP);
  const winLen = Math.max(64, Math.floor(0.03 * sr));

  // Simple 1-pole IIR filter coefficients for low (<650 Hz) and mid (<2200 Hz) separation
  const alphaLow = 1 - Math.exp((-2 * Math.PI * 650) / sr);
  const alphaMid = 1 - Math.exp((-2 * Math.PI * 2200) / sr);

  const raw = new Array(nFrames);
  let maxRms = 0;

  for (let j = 0; j < nFrames; j++) {
    const start = Math.floor(j * ANALYSIS_STEP * sr);
    const end = Math.min(ch0.length, start + winLen);
    const count = Math.max(1, end - start);

    let sumSq = 0;
    let zc = 0;
    let prev = 0;
    let lpLow = 0;
    let lpMid = 0;
    let eLow = 0;
    let eMid = 0;
    let eHigh = 0;

    for (let i = start; i < end; i++) {
      const v = ch0[i];
      sumSq += v * v;
      if (i > start && v * prev < 0) zc++;
      prev = v;

      lpLow += alphaLow * (v - lpLow);
      lpMid += alphaMid * (v - lpMid);
      const bandMid = lpMid - lpLow;
      const bandHigh = v - lpMid;
      eLow += lpLow * lpLow;
      eMid += bandMid * bandMid;
      eHigh += bandHigh * bandHigh;
    }

    const rms = Math.sqrt(sumSq / count);
    if (rms > maxRms) maxRms = rms;
    const totalBand = eLow + eMid + eHigh + 1e-12;
    raw[j] = {
      rms,
      z: zc / count,
      lowRatio: eLow / totalBand,
      midRatio: eMid / totalBand,
      highRatio: eHigh / totalBand,
    };
  }

  // Adaptive percentile noise floor & reference loudness (matching v2.0 robustness)
  const sortedRms = raw.map((x) => x.rms).sort((a, b) => a - b);
  const ref = Math.max(0.015, sortedRms[Math.floor(sortedRms.length * 0.94)] || maxRms);
  const noise = Math.min(0.025, sortedRms[Math.floor(sortedRms.length * 0.15)] || 0);
  const denom = Math.max(0.008, ref - noise);

  return raw.map((x) => ({
    amp: clamp((x.rms - noise * 1.5 - 0.002) / denom),
    z: x.z,
    lowRatio: x.lowRatio,
    midRatio: x.midRatio,
    highRatio: x.highRatio,
  }));
}

/**
 * Sample temporally smoothed audio features around time `t`.
 */
export function sampleFeaturesAt(features, t, sensitivity = 1.0) {
  if (!features || !features.length) {
    return { amp: 0, z: 0, lowRatio: 0.33, midRatio: 0.34, highRatio: 0.33 };
  }
  const idx = Math.floor(t / ANALYSIS_STEP);
  const center = features[clamp(idx, 0, features.length - 1)] || {
    amp: 0,
    z: 0,
    lowRatio: 0.33,
    midRatio: 0.34,
    highRatio: 0.33,
  };
  const weights = [1, 2, 3, 2, 1];
  let amp = 0;
  for (let i = -2; i <= 2; i++) {
    const f = features[idx + i];
    if (f) amp += f.amp * (weights[i + 2] / 9);
  }
  return {
    amp: clamp(amp * sensitivity),
    z: center.z,
    lowRatio: center.lowRatio,
    midRatio: center.midRatio,
    highRatio: center.highRatio,
  };
}

/**
 * Encode an AudioBuffer into a standard 16-bit PCM WAV Uint8Array (for ZIP bundle & ffmpeg.wasm muxing).
 */
export function audioBufferToWavBytes(audioBuffer) {
  const numChannels = Math.min(2, audioBuffer.numberOfChannels);
  const sampleRate = audioBuffer.sampleRate;
  const length = audioBuffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);

  const writeStr = (off, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels = [];
  for (let c = 0; c < numChannels; c++) channels.push(audioBuffer.getChannelData(c));

  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < numChannels; c++) {
      const s = clamp(channels[c][i], -1, 1);
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }
  return new Uint8Array(buf);
}
