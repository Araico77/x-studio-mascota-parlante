import * as WebMMuxer from '../../assets/vendor/webm-muxer.mjs';
import * as Mp4Muxer from '../../assets/vendor/mp4-muxer.mjs';

/**
 * Check if browser supports offline WebCodecs encoding for the requested container ('webm' | 'mp4').
 */
export async function probeWebCodecsSupport(container, width, height, fps, bitrate) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return { supported: false, reason: 'WebCodecs VideoEncoder no disponible' };
  }

  const videoCandidates =
    container === 'mp4'
      ? [
          { codec: 'avc1.640028', muxerCodec: 'avc' },
          { codec: 'avc1.4d002a', muxerCodec: 'avc' },
          { codec: 'avc1.42001f', muxerCodec: 'avc' },
        ]
      : [
          { codec: 'vp09.00.10.08', muxerCodec: 'V_VP9' },
          { codec: 'vp8', muxerCodec: 'V_VP8' },
        ];

  let chosenVideo = null;
  for (const cand of videoCandidates) {
    try {
      const res = await VideoEncoder.isConfigSupported({
        codec: cand.codec,
        width,
        height,
        framerate: fps,
        bitrate,
        avc: container === 'mp4' ? { format: 'avc' } : undefined,
      });
      if (res.supported) {
        chosenVideo = cand;
        break;
      }
    } catch {
      // try next candidate
    }
  }
  if (!chosenVideo) {
    return { supported: false, reason: `Códec de vídeo ${container.toUpperCase()} no soportado por WebCodecs` };
  }

  let chosenAudio = null;
  if (typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined') {
    const audioCandidates =
      container === 'mp4'
        ? [{ codec: 'mp4a.40.2', muxerCodec: 'aac', sampleRate: 48000 }]
        : [{ codec: 'opus', muxerCodec: 'A_OPUS', sampleRate: 48000 }];
    for (const ac of audioCandidates) {
      try {
        const res = await AudioEncoder.isConfigSupported({
          codec: ac.codec,
          sampleRate: ac.sampleRate,
          numberOfChannels: 2,
          bitrate: 192000,
        });
        if (res.supported) {
          chosenAudio = ac;
          break;
        }
      } catch {
        // ignore
      }
    }
  }

  return {
    supported: true,
    video: chosenVideo,
    audio: chosenAudio,
  };
}

/**
 * Resample AudioBuffer to stereo 48kHz PCM for reliable Opus / AAC WebCodecs encoding.
 */
async function resampleTo48kStereo(audioBuffer) {
  const targetRate = 48000;
  const targetLen = Math.ceil(audioBuffer.duration * targetRate);
  const off = new OfflineAudioContext(2, targetLen, targetRate);
  const src = off.createBufferSource();
  src.buffer = audioBuffer;
  src.connect(off.destination);
  src.start();
  return off.startRendering();
}

/**
 * Deterministic offline frame-by-frame video export using WebCodecs + webm-muxer / mp4-muxer.
 * Works cleanly even if the browser tab is hidden or minimized, with zero dropped frames.
 */
export async function exportWithWebCodecs({
  container,
  canvas,
  renderAtFrame,
  audioBuffer,
  fps,
  bitrate,
  duration,
  signal,
  onProgress,
}) {
  const width = canvas.width;
  const height = canvas.height;
  const probe = await probeWebCodecsSupport(container, width, height, fps, bitrate);
  if (!probe.supported) {
    throw new Error(probe.reason);
  }

  const hasAudio = Boolean(audioBuffer && probe.audio);
  let muxer;
  let target;

  if (container === 'mp4') {
    target = new Mp4Muxer.ArrayBufferTarget();
    muxer = new Mp4Muxer.Muxer({
      target,
      video: {
        codec: probe.video.muxerCodec,
        width,
        height,
      },
      audio: hasAudio
        ? {
            codec: probe.audio.muxerCodec,
            numberOfChannels: 2,
            sampleRate: probe.audio.sampleRate,
          }
        : undefined,
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });
  } else {
    target = new WebMMuxer.ArrayBufferTarget();
    muxer = new WebMMuxer.Muxer({
      target,
      video: {
        codec: probe.video.muxerCodec,
        width,
        height,
        frameRate: fps,
      },
      audio: hasAudio
        ? {
            codec: probe.audio.muxerCodec,
            numberOfChannels: 2,
            sampleRate: probe.audio.sampleRate,
          }
        : undefined,
      firstTimestampBehavior: 'offset',
    });
  }

  let encoderError = null;
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      encoderError = e;
    },
  });

  videoEncoder.configure({
    codec: probe.video.codec,
    width,
    height,
    bitrate,
    framerate: fps,
    avc: container === 'mp4' ? { format: 'avc' } : undefined,
  });

  // 1. Encode audio offline first (fast)
  if (hasAudio) {
    const resampled = await resampleTo48kStereo(audioBuffer);
    const audioEncoder = new AudioEncoder({
      output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
      error: (e) => {
        encoderError = e;
      },
    });
    audioEncoder.configure({
      codec: probe.audio.codec,
      sampleRate: resampled.sampleRate,
      numberOfChannels: 2,
      bitrate: 192000,
    });

    const sr = resampled.sampleRate;
    const totalSamples = resampled.length;
    const ch0 = resampled.getChannelData(0);
    const ch1 = resampled.getChannelData(1);
    const chunkSize = 4800; // 100ms chunks

    for (let offset = 0; offset < totalSamples; offset += chunkSize) {
      if (signal?.aborted) {
        audioEncoder.close();
        videoEncoder.close();
        throw new DOMException('Aborted', 'AbortError');
      }
      const frames = Math.min(chunkSize, totalSamples - offset);
      const planar = new Float32Array(frames * 2);
      planar.set(ch0.subarray(offset, offset + frames), 0);
      planar.set(ch1.subarray(offset, offset + frames), frames);
      const audioData = new AudioData({
        format: 'f32-planar',
        sampleRate: sr,
        numberOfFrames: frames,
        numberOfChannels: 2,
        timestamp: Math.round((offset / sr) * 1_000_000),
        data: planar,
      });
      audioEncoder.encode(audioData);
      audioData.close();
    }
    await audioEncoder.flush();
    audioEncoder.close();
  }

  // 2. Render & encode video frame-by-frame deterministically
  const totalFrames = Math.max(1, Math.ceil(duration * fps));
  const frameDurationUs = Math.round(1_000_000 / fps);
  const keyFrameInterval = Math.max(1, Math.round(fps * 2));

  for (let i = 0; i < totalFrames; i++) {
    if (signal?.aborted) {
      videoEncoder.close();
      throw new DOMException('Aborted', 'AbortError');
    }
    if (encoderError) {
      videoEncoder.close();
      throw encoderError;
    }

    // Backpressure guard so memory never spikes on Chromebooks
    while (videoEncoder.encodeQueueSize > 8) {
      await new Promise((r) => setTimeout(r, 4));
      if (signal?.aborted) {
        videoEncoder.close();
        throw new DOMException('Aborted', 'AbortError');
      }
    }

    const t = i / fps;
    renderAtFrame(t, 1 / fps);

    const frame = new VideoFrame(canvas, {
      timestamp: i * frameDurationUs,
      duration: frameDurationUs,
    });
    videoEncoder.encode(frame, { keyFrame: i % keyFrameInterval === 0 });
    frame.close();

    onProgress?.({
      frame: i + 1,
      totalFrames,
      ratio: ((i + 1) / totalFrames) * 0.96,
      phase: 'encoding',
    });

    if (i % 4 === 0) await new Promise((r) => setTimeout(r, 0));
  }

  await videoEncoder.flush();
  videoEncoder.close();
  if (encoderError) throw encoderError;

  muxer.finalize();
  onProgress?.({ frame: totalFrames, totalFrames, ratio: 1, phase: 'done' });

  const mime = container === 'mp4' ? 'video/mp4' : 'video/webm';
  return new Blob([target.buffer], { type: mime });
}
