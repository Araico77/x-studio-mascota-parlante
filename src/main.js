import { MascotStage3D } from './mascot3d/stage3d.js';
import { analyzeAudioBuffer, sampleFeaturesAt } from './audio/audioAnalyzer.js';
import { computeVisemeTarget, selectAutoMood } from './audio/visemeEngine.js';
import {
  alignScriptToAudio,
  buildPhonemesFromSegments,
  findTimedItem,
  generateSRT,
  generateVTT,
} from './audio/scriptAligner.js';
import { transcribeWithWhisper } from './audio/whisperWorker.js';
import {
  computeMascotLayout,
  drawOverlaysOnly,
  resolveOutputDimensions,
} from './export/compositor.js';
import { QUALITY_PRESETS, runExport } from './export/exportManager.js';
import { setLanguage, t } from './i18n/index.js';
import {
  clearPreferences,
  DEFAULT_STATE,
  loadSavedState,
  parseProjectJSON,
  savePreferences,
  serializeProject,
  TUTORIAL_TEMPLATES,
} from './ui/state.js';

const $ = (id) => document.getElementById(id);

const previewStage = $('previewStage');
const previewBg = $('previewBg');
const previewShadow = $('previewShadow');
const previewGlSlot = $('previewGlSlot');
const overlayCanvas = $('overlayCanvas');
const overlayCtx = overlayCanvas.getContext('2d', { alpha: true });
const audioEl = $('audio');

// Runtime state
let state = loadSavedState();
let stage3d = null;
let audioCtx = null;
let audioSource = null;
let audioDest = null;
let audioBuffer = null;
let audioMeta = null;
let features = [];
let segments = [];
let phonemes = [];
let fileURL = null;
let downloadURLs = [];
let loadId = 0;
let isExporting = false;
let isTranscribing = false;
let exportAbortController = null;
let asrAbortController = null;
let previewWidth = 960;
let previewHeight = 540;
let lastOverlayKey = '';

// WCAG prefers-reduced-motion live query
const reducedMotionMQ = window.matchMedia?.('(prefers-reduced-motion: reduce)');
let prefersReducedMotion = Boolean(reducedMotionMQ?.matches);
reducedMotionMQ?.addEventListener?.('change', (e) => {
  prefersReducedMotion = e.matches;
});

function setStatus(msg) {
  $('status').textContent = msg;
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function addDownloadLink(blob, filename) {
  const url = URL.createObjectURL(blob);
  downloadURLs.push(url);
  const sizeMB = (blob.size / 1048576).toFixed(2);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.textContent = t('stDownloadLink', { name: filename, size: sizeMB });
  $('download').appendChild(link);
  return sizeMB;
}

function clearDownloads() {
  downloadURLs.forEach((u) => URL.revokeObjectURL(u));
  downloadURLs = [];
  $('download').replaceChildren();
}

function ensureAudioContext() {
  if (audioCtx) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  audioCtx = new AC();
  audioSource = audioCtx.createMediaElementSource(audioEl);
  audioDest = audioCtx.createMediaStreamDestination();
  audioSource.connect(audioDest);
  audioSource.connect(audioCtx.destination);
}

function updateLockState() {
  const hasAudio = Boolean(audioBuffer);
  const hasSegs = segments.length > 0;
  const allIds = [
    'file', 'lang', 'asr', 'script', 'align', 'exportSrt', 'exportVtt',
    'template', 'mascotOnlyBtn', 'bg', 'size', 'customW', 'customH', 'quality3d',
    'scale', 'motion', 'express', 'emotion', 'demo', 'sens', 'pos',
    'marginX', 'marginY', 'shadow', 'tightCrop', 'subs', 'subPos', 'subColor',
    'subSize', 'subBgOpacity', 'brandBadge', 'creditsEnabled', 'creditsText',
    'saveProject', 'loadProjectBtn', 'resetPrefs', 'play', 'export',
    'exportQuality', 'exportFps', 'format', 'uiLang',
  ];
  const busy = isExporting || isTranscribing;
  for (const id of allIds) {
    const el = $(id);
    if (!el) continue;
    if (isExporting) {
      el.disabled = true;
    } else if (isTranscribing && ['file', 'lang', 'asr', 'export'].includes(id)) {
      el.disabled = true;
    } else if (['asr', 'align', 'play', 'export'].includes(id)) {
      el.disabled = !hasAudio;
    } else if (['exportSrt', 'exportVtt'].includes(id)) {
      el.disabled = !hasSegs;
    } else {
      el.disabled = false;
    }
  }
  $('stop').disabled = !busy;
  audioEl.controls = !isExporting;
}

/**
 * Sync Direct-DOM live preview layers (CSS background, CSS shadow, direct WebGL slot,
 * and on-demand 2D overlay canvas) with zero per-frame ctx2d.drawImage(glCanvas) overhead!
 */
function syncPreviewLayout() {
  const { width, height, isCropped } = resolveOutputDimensions(state);
  const maxPreviewSide = state.quality3d === 'low' ? 640 : state.quality3d === 'high' ? 1120 : 960;
  const scale = Math.min(1, maxPreviewSide / Math.max(width, height));
  previewWidth = Math.max(160, Math.round((width * scale) / 2) * 2);
  previewHeight = Math.max(160, Math.round((height * scale) / 2) * 2);

  // Aspect ratio of stage container
  previewStage.style.setProperty('--ar', (width / height).toFixed(5));

  // Pure CSS background class (0 GPU readback, 0 per-frame repaint)
  const effectiveBg = state.mascotOnly ? 'alpha' : state.bg;
  previewBg.className = `preview-bg bg-${effectiveBg}`;

  // Compute exact shared mascot layout (identical math to offline export!)
  const { drawHeight, stageDrawSize, cx, cy } = computeMascotLayout(width, height, state, isCropped);

  // Position direct-DOM WebGL canvas slot in % coordinates
  previewGlSlot.style.left = `${((cx - stageDrawSize * 0.5) / width) * 100}%`;
  previewGlSlot.style.top = `${((cy - stageDrawSize * 0.5) / height) * 100}%`;
  previewGlSlot.style.width = `${(stageDrawSize / width) * 100}%`;
  previewGlSlot.style.height = `${(stageDrawSize / height) * 100}%`;

  // Position soft GPU-composited floor contact shadow
  const shadowStrength = effectiveBg === 'green' ? 0 : (state.shadow ?? 35) / 100;
  if (shadowStrength > 0.02) {
    previewShadow.style.display = 'block';
    previewShadow.style.left = `${(cx / width) * 100}%`;
    previewShadow.style.top = `${((cy + drawHeight * 0.45) / height) * 100}%`;
    previewShadow.style.width = `${((drawHeight * 0.84) / width) * 100}%`;
    previewShadow.style.height = `${((drawHeight * 0.22) / height) * 100}%`;
    previewShadow.style.background = `radial-gradient(ellipse at center, rgba(6, 18, 24, ${(0.42 * shadowStrength).toFixed(2)}) 8%, rgba(6, 18, 24, ${(0.18 * shadowStrength).toFixed(2)}) 65%, rgba(6, 18, 24, 0) 100%)`;
  } else {
    previewShadow.style.display = 'none';
  }

  // Size transparent 2D overlay canvas (only redrawn when overlays/subtitles actually change)
  if (overlayCanvas.width !== previewWidth || overlayCanvas.height !== previewHeight) {
    overlayCanvas.width = previewWidth;
    overlayCanvas.height = previewHeight;
  }
  lastOverlayKey = ''; // force overlay redraw on next tick

  // Keep WebGL backing buffer crisp for live preview without resizing during animation ticks
  if (stage3d && !isExporting) {
    const previewStageDrawSize = stageDrawSize * scale;
    stage3d.ensureResolutionForHeight(previewStageDrawSize, false);
  }

  $('metaRes').textContent = `${width} × ${height}${isCropped ? ' (crop)' : ''}`;
}

function updateOverlayIfNeeded(activeSegment, isCropped) {
  const segText = state.subs && activeSegment?.text ? activeSegment.text : '';
  const key = [
    previewWidth,
    previewHeight,
    isCropped ? 1 : 0,
    state.mascotOnly ? 1 : 0,
    state.bg,
    state.brandBadge ? 1 : 0,
    state.creditsEnabled ? (state.creditsText || '').trim() : '',
    segText,
    segText ? `${state.subPos}|${state.subColor}|${state.subSize}|${state.subBgOpacity}` : '',
  ].join('\u0001');

  if (key === lastOverlayKey) return;
  lastOverlayKey = key;
  drawOverlaysOnly(overlayCtx, previewWidth, previewHeight, state, activeSegment, isCropped);
}

function syncControlsFromState() {
  $('uiLang').value = state.uiLang;
  $('lang').value = state.asrLang;
  $('script').value = state.script;
  $('template').value = state.template;
  $('bg').value = state.bg;
  $('size').value = state.sizePreset;
  $('customW').value = state.width;
  $('customH').value = state.height;
  $('customSizeRow').classList.toggle('hidden', state.sizePreset !== 'custom');
  $('quality3d').value = state.quality3d;
  $('scale').value = state.scale;
  $('motion').value = state.motion;
  $('express').value = state.express;
  $('emotion').value = state.emotion;
  $('demo').checked = state.demo;
  $('sens').value = state.sens;
  $('pos').value = state.pos;
  $('marginX').value = state.marginX;
  $('marginY').value = state.marginY;
  $('shadow').value = state.shadow;
  $('tightCrop').checked = state.tightCrop;
  $('mascotOnlyBtn').classList.toggle('active-toggle', state.mascotOnly);
  $('mascotOnlyBtn').setAttribute('aria-pressed', String(state.mascotOnly));
  $('subs').checked = state.subs;
  $('subPos').value = state.subPos;
  $('subColor').value = state.subColor;
  $('subSize').value = state.subSize;
  $('subBgOpacity').value = state.subBgOpacity;
  $('brandBadge').checked = state.brandBadge;
  $('creditsEnabled').checked = state.creditsEnabled;
  $('creditsText').value = state.creditsText;
  $('exportQuality').value = state.exportQuality;
  $('exportFps').value = String(state.exportFps);
  $('format').value = state.exportFormat;

  $('scaleVal').textContent = `${state.scale} %`;
  $('motionVal').textContent = `${state.motion} %`;
  $('expressVal').textContent = `${state.express} %`;
  $('sensVal').textContent = `${state.sens} %`;
  $('marginXVal').textContent = `${state.marginX} %`;
  $('marginYVal').textContent = `${state.marginY} %`;
  $('shadowVal').textContent = `${state.shadow} %`;
  $('subSizeVal').textContent = `${state.subSize} %`;
  $('subBgOpacityVal').textContent = `${state.subBgOpacity} %`;

  if (stage3d) stage3d.setQuality(state.quality3d);
  syncPreviewLayout();
}

function getFrameInputs(tSec, dt, isLiveDemo = false) {
  let feat;
  let seg = null;
  let letter = '';

  if (isLiveDemo) {
    const amp = (0.18 + 0.56 * Math.pow(Math.sin(tSec * 5.2), 2)) * (state.sens / 100);
    const demoSeq = ['a', 'e', 'i', 'o', 'u', 'm', 'f', 'a', 'e', 'o'];
    letter = amp > 0.22 ? demoSeq[Math.floor(tSec * 3.2) % demoSeq.length] : '';
    feat = { amp: Math.min(1, amp), z: 0.08, lowRatio: 0.35, midRatio: 0.4, highRatio: 0.25 };
  } else {
    feat = sampleFeaturesAt(features, tSec, state.sens / 100);
    seg = findTimedItem(segments, tSec);
    letter = findTimedItem(phonemes, tSec)?.letter || '';
  }

  const mood =
    state.emotion === 'auto'
      ? selectAutoMood({ text: seg?.text || '', demo: isLiveDemo, t: tSec })
      : state.emotion;

  const visemeTarget = computeVisemeTarget({ ...feat, letter });

  return {
    activeSegment: seg,
    mood,
    rigParams: {
      t: tSec,
      dt,
      amp: feat.amp,
      visemeTarget,
      mood,
      motion: state.motion / 100,
      express: state.express / 100,
      reducedMotion: prefersReducedMotion,
    },
  };
}

function applyScript() {
  if (!audioBuffer) return;
  const text = $('script').value.trim();
  state.script = text;
  savePreferences(state);
  if (!text) {
    segments = [];
    phonemes = [];
    lastOverlayKey = '';
    updateLockState();
    return;
  }
  const aligned = alignScriptToAudio(text, features, audioBuffer.duration);
  segments = aligned.segments;
  phonemes = aligned.phonemes;
  lastOverlayKey = '';
  updateLockState();
  setStatus(t('stAligned', { n: segments.length }));
}

function bindEvents() {
  $('uiLang').addEventListener('change', (e) => {
    state.uiLang = setLanguage(e.target.value);
    savePreferences(state);
  });

  // Audio upload
  $('file').addEventListener('change', async () => {
    const f = $('file').files?.[0];
    if (!f) return;
    const myLoad = ++loadId;
    audioEl.pause();
    audioBuffer = null;
    audioMeta = null;
    updateLockState();

    try {
      ensureAudioContext();
      await audioCtx.resume();
      setStatus(t('stAnalyzing'));
      const decoded = await audioCtx.decodeAudioData(await f.arrayBuffer());
      if (myLoad !== loadId) return;

      audioBuffer = decoded;
      audioMeta = { name: f.name, size: f.size, duration: decoded.duration };
      features = analyzeAudioBuffer(decoded);

      if (fileURL) URL.revokeObjectURL(fileURL);
      fileURL = URL.createObjectURL(f);
      audioEl.src = fileURL;
      segments = [];
      phonemes = [];
      lastOverlayKey = '';

      if ($('script').value.trim()) {
        applyScript();
      } else {
        setStatus(t('stAudioReady', { dur: decoded.duration.toFixed(1) }));
      }
      updateLockState();
    } catch (err) {
      setStatus(t('stAudioError', { err: err.message }));
      updateLockState();
    }
  });

  // Whisper ASR (WebGPU-first in Web Worker + WASM fallback + live elapsed timer + instant Cancel)
  $('asr').addEventListener('click', async () => {
    if (!audioBuffer || isExporting || isTranscribing) return;
    const myLoad = loadId;
    isTranscribing = true;
    asrAbortController = new AbortController();
    $('progress').value = 0;
    updateLockState();

    const startedAt = performance.now();
    let currentStage = 'loading';
    let currentBackend = 'Whisper';
    let currentPct = 0;
    let currentChunk = 1;
    let totalChunks = 1;

    const renderWhisperStatus = () => {
      const elapsed = Math.max(0, Math.round((performance.now() - startedAt) / 1000));
      if (currentStage === 'loading') {
        setStatus(`${t('stWhisperLoading')} (${currentBackend} · ${elapsed} s)`);
      } else if (currentStage === 'downloading') {
        setStatus(`${t('stWhisperProgress', { pct: currentPct })} (${currentBackend} · ${elapsed} s)`);
      } else {
        setStatus(
          `${t('stWhisperChunk', { i: currentChunk, total: totalChunks, pct: currentPct })} [${currentBackend} · ${elapsed} s]`
        );
      }
    };

    renderWhisperStatus();
    const timerId = setInterval(() => {
      if (isTranscribing && myLoad === loadId) renderWhisperStatus();
    }, 1000);

    try {
      const res = await transcribeWithWhisper(
        audioBuffer,
        $('lang').value,
        (p) => {
          if (myLoad !== loadId) return;
          if (p.backend) currentBackend = p.backend;
          if (p.stage === 'loading') {
            currentStage = 'loading';
          } else if (p.stage === 'downloading') {
            currentStage = 'downloading';
            currentPct = p.progress || 0;
            $('progress').value = currentPct / 100;
          } else if (p.stage === 'transcribing') {
            currentStage = 'transcribing';
            currentChunk = p.chunkIndex || 1;
            totalChunks = p.totalChunks || 1;
            currentPct = p.progress || 0;
            $('progress').value = currentPct / 100;
          } else if (p.stage === 'partial') {
            currentStage = 'transcribing';
            currentChunk = p.chunkIndex || currentChunk;
            totalChunks = p.totalChunks || totalChunks;
            currentPct = p.progress || 0;
            $('progress').value = currentPct / 100;
            if (p.text) {
              $('script').value = p.text;
              state.script = p.text;
            }
            if (p.segments?.length) {
              segments = p.segments;
              phonemes = buildPhonemesFromSegments(segments);
              lastOverlayKey = '';
            }
          }
          renderWhisperStatus();
        },
        asrAbortController.signal
      );
      if (myLoad !== loadId) return;
      const totalSec = ((performance.now() - startedAt) / 1000).toFixed(1);
      $('script').value = res.text;
      state.script = res.text;
      savePreferences(state);
      if (res.segments.length) {
        segments = res.segments;
        phonemes = buildPhonemesFromSegments(segments);
        lastOverlayKey = '';
        setStatus(`${t('stWhisperDone', { n: segments.length })} (${res.backend || currentBackend} · ${totalSec} s)`);
      } else {
        applyScript();
      }
      $('progress').value = 1;
    } catch (err) {
      if (err?.name === 'AbortError') {
        setStatus(t('stWhisperCanceled'));
      } else {
        setStatus(t('stWhisperErr', { err: err.message }));
      }
    } finally {
      clearInterval(timerId);
      if (myLoad === loadId) {
        isTranscribing = false;
        asrAbortController = null;
        updateLockState();
      }
    }
  });

  $('align').addEventListener('click', applyScript);

  $('exportSrt').addEventListener('click', () => {
    if (!segments.length) {
      setStatus(t('stNoSegments'));
      return;
    }
    const content = generateSRT(segments);
    triggerDownload(new Blob([content], { type: 'text/plain;charset=utf-8' }), 'Mascota_X.srt');
    setStatus(t('stSubExported', { ext: 'SRT' }));
  });

  $('exportVtt').addEventListener('click', () => {
    if (!segments.length) {
      setStatus(t('stNoSegments'));
      return;
    }
    const content = generateVTT(segments);
    triggerDownload(new Blob([content], { type: 'text/vtt;charset=utf-8' }), 'Mascota_X.vtt');
    setStatus(t('stSubExported', { ext: 'VTT' }));
  });

  // Template presets
  $('template').addEventListener('change', (e) => {
    const key = e.target.value;
    state.template = key;
    if (TUTORIAL_TEMPLATES[key]) {
      Object.assign(state, TUTORIAL_TEMPLATES[key]);
      syncControlsFromState();
    }
    savePreferences(state);
  });

  // One-click "Mascot only (transparent)" toggle (restores prior settings on toggle off)
  let prevBeforeMascotOnly = null;
  $('mascotOnlyBtn').addEventListener('click', () => {
    state.mascotOnly = !state.mascotOnly;
    if (state.mascotOnly) {
      prevBeforeMascotOnly = { bg: state.bg, tightCrop: state.tightCrop, pos: state.pos };
      state.bg = 'alpha';
      state.tightCrop = true;
      state.pos = 'center';
    } else if (prevBeforeMascotOnly) {
      state.bg = prevBeforeMascotOnly.bg;
      state.tightCrop = prevBeforeMascotOnly.tightCrop;
      state.pos = prevBeforeMascotOnly.pos;
      prevBeforeMascotOnly = null;
    } else {
      state.tightCrop = false;
    }
    syncControlsFromState();
    savePreferences(state);
  });

  // Generic state bindings
  const bindVal = (id, key, transform = (v) => v) => {
    const el = $(id);
    const ev = el.type === 'checkbox' ? 'change' : el.tagName === 'SELECT' ? 'change' : 'input';
    el.addEventListener(ev, () => {
      state[key] = el.type === 'checkbox' ? el.checked : transform(el.value);
      if (['bg', 'pos', 'scale', 'motion', 'express', 'emotion'].includes(key)) {
        state.template = 'custom';
      }
      if (key === 'bg' && state.bg !== 'alpha' && state.mascotOnly) {
        state.mascotOnly = false;
      }
      syncControlsFromState();
      savePreferences(state);
    });
  };

  bindVal('lang', 'asrLang');
  bindVal('script', 'script');
  bindVal('bg', 'bg');
  bindVal('quality3d', 'quality3d');
  bindVal('scale', 'scale', Number);
  bindVal('motion', 'motion', Number);
  bindVal('express', 'express', Number);
  bindVal('emotion', 'emotion');
  bindVal('demo', 'demo');
  bindVal('sens', 'sens', Number);
  bindVal('pos', 'pos');
  bindVal('marginX', 'marginX', Number);
  bindVal('marginY', 'marginY', Number);
  bindVal('shadow', 'shadow', Number);
  bindVal('tightCrop', 'tightCrop');
  bindVal('subs', 'subs');
  bindVal('subPos', 'subPos');
  bindVal('subColor', 'subColor');
  bindVal('subSize', 'subSize', Number);
  bindVal('subBgOpacity', 'subBgOpacity', Number);
  bindVal('brandBadge', 'brandBadge');
  bindVal('creditsEnabled', 'creditsEnabled');
  bindVal('creditsText', 'creditsText');
  bindVal('exportFps', 'exportFps', Number);
  bindVal('format', 'exportFormat');

  // Resolution preset & custom dimensions
  $('size').addEventListener('change', () => {
    const val = $('size').value;
    state.sizePreset = val;
    if (val !== 'custom') {
      const [w, h] = val.split(',').map(Number);
      state.width = w;
      state.height = h;
    }
    syncControlsFromState();
    savePreferences(state);
  });

  $('customW').addEventListener('change', () => {
    state.width = Math.max(256, Math.min(3840, Number($('customW').value) || 1920));
    syncControlsFromState();
    savePreferences(state);
  });

  $('customH').addEventListener('change', () => {
    state.height = Math.max(256, Math.min(3840, Number($('customH').value) || 1080));
    syncControlsFromState();
    savePreferences(state);
  });

  // Export quality preset auto-adjusts default resolution if on standard presets
  $('exportQuality').addEventListener('change', () => {
    const q = $('exportQuality').value;
    state.exportQuality = q;
    const preset = QUALITY_PRESETS[q];
    if (preset && state.sizePreset !== 'custom' && state.sizePreset !== '1080,1080' && state.sizePreset !== '1080,1920') {
      state.width = preset.defaultW;
      state.height = preset.defaultH;
      state.sizePreset = `${preset.defaultW},${preset.defaultH}`;
    }
    syncControlsFromState();
    savePreferences(state);
  });

  // Project JSON save / load / reset
  $('saveProject').addEventListener('click', () => {
    const json = serializeProject(state, segments, audioMeta);
    triggerDownload(new Blob([json], { type: 'application/json;charset=utf-8' }), 'x-studio-mascota-proyecto.json');
    setStatus(t('stProjectSaved'));
  });

  $('loadProjectBtn').addEventListener('click', () => $('loadProjectFile').click());
  $('loadProjectFile').addEventListener('change', async () => {
    const f = $('loadProjectFile').files?.[0];
    if (!f) return;
    try {
      const parsed = parseProjectJSON(await f.text());
      state = parsed.settings;
      setLanguage(state.uiLang);
      if (parsed.segments.length) {
        segments = parsed.segments;
        phonemes = buildPhonemesFromSegments(segments);
      }
      syncControlsFromState();
      savePreferences(state);
      updateLockState();
      setStatus(t('stProjectLoaded'));
    } catch (err) {
      setStatus(t('stProjectErr', { err: err.message }));
    } finally {
      $('loadProjectFile').value = '';
    }
  });

  $('resetPrefs').addEventListener('click', () => {
    clearPreferences();
    const keepLang = state.uiLang;
    state = { ...DEFAULT_STATE, uiLang: keepLang };
    syncControlsFromState();
    updateLockState();
    setStatus(t('stResetDone'));
  });

  // Play / pause + keyboard shortcut (Space outside inputs)
  const togglePlay = async () => {
    if (!audioBuffer || isExporting) return;
    try {
      ensureAudioContext();
      await audioCtx.resume();
      if (audioEl.paused) {
        if (audioEl.ended) audioEl.currentTime = 0;
        await audioEl.play();
      } else {
        audioEl.pause();
      }
    } catch (err) {
      setStatus(err.message);
    }
  };
  $('play').addEventListener('click', togglePlay);

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(document.activeElement?.tagName)) {
      if (audioBuffer && !isExporting) {
        e.preventDefault();
        togglePlay();
      }
    }
  });

  // Export video / PNG ZIP
  $('export').addEventListener('click', async () => {
    if (!audioBuffer || isExporting) return;
    isExporting = true;
    exportAbortController = new AbortController();
    audioEl.pause();
    clearDownloads();
    $('progress').value = 0;
    updateLockState();

    try {
      ensureAudioContext();
      await audioCtx.resume();
      setStatus(t('stExportStart', { engine: state.exportFormat.toUpperCase() }));

      const result = await runExport({
        state,
        stage3d,
        audioBuffer,
        audioEl,
        audioDestStream: audioDest?.stream,
        getFrameInputs: (tSec, dt) => getFrameInputs(tSec, dt, false),
        signal: exportAbortController.signal,
        onProgress: (p) => {
          $('progress').value = p.ratio ?? 0;
          const pct = Math.round((p.ratio ?? 0) * 100);
          if (p.phase === 'ffmpeg-loading') setStatus('Descargando ffmpeg.wasm (una sola vez)…');
          else if (p.phase === 'rendering' || p.phase === 'encoding') {
            setStatus(t('stExportRendering', { frame: p.frame, total: p.totalFrames, pct }));
          } else if (p.phase === 'packaging') setStatus(t('stExportPackaging'));
          else if (p.phase === 'transcoding') setStatus(t('stExportTranscoding', { pct }));
          else if (p.phase === 'realtime') setStatus(t('stExportRealtime', { pct }));
        },
      });

      const sizeMB = addDownloadLink(result.blob, result.filename);
      setStatus(t('stExportDone', { engine: result.engineUsed, size: sizeMB }));
    } catch (err) {
      if (err?.name === 'AbortError') {
        setStatus(t('stExportCanceled'));
      } else {
        setStatus(t('stExportError', { err: err?.message || String(err) }));
      }
    } finally {
      isExporting = false;
      exportAbortController = null;
      syncPreviewLayout();
      updateLockState();
    }
  });

  $('stop').addEventListener('click', () => {
    exportAbortController?.abort();
    asrAbortController?.abort();
  });
}

// Direct-DOM WebGL live preview loop: locked 60 fps (zero ctx2d.drawImage GPU readback!)
let lastRaf = performance.now();
let lastRenderMs = 0;
let fpsAcc = 0;
let fpsFrames = 0;
let fpsDisplay = 60;
let lastMoodShown = '';

function tick(now) {
  requestAnimationFrame(tick);
  if (!stage3d || isExporting || document.hidden) return;

  // During Whisper transcription, yield GPU/CPU to the worker (~15fps preview) so transcription finishes fast
  if (isTranscribing && now - lastRenderMs < 65) return;
  lastRenderMs = now;

  const dt = Math.min(0.08, Math.max(0.001, (now - lastRaf) / 1000));
  lastRaf = now;
  fpsAcc += dt;
  fpsFrames++;
  if (fpsAcc >= 0.6) {
    fpsDisplay = Math.round(fpsFrames / fpsAcc);
    $('metaFps').textContent = `${fpsDisplay} fps`;
    fpsAcc = 0;
    fpsFrames = 0;
  }

  const isLiveDemo = state.demo && audioEl.paused;
  const tSec = isLiveDemo ? now / 1000 : audioEl.currentTime || 0;
  const { rigParams, activeSegment, mood } = getFrameInputs(tSec, dt, isLiveDemo);
  const { isCropped } = resolveOutputDimensions(state);

  // Render directly into the live DOM-mounted WebGL canvas (zero 2D copy!)
  stage3d.renderFrame(rigParams);

  // Redraw transparent 2D overlay canvas ONLY when subtitle/badge/credits actually change
  updateOverlayIfNeeded(activeSegment, isCropped);

  if (mood !== lastMoodShown) {
    lastMoodShown = mood;
    $('metaMood').textContent = mood;
  }
  if (audioBuffer && !isExporting && !isTranscribing) {
    $('progress').value = (audioEl.currentTime || 0) / Math.max(0.01, audioBuffer.duration);
  }
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloaded && !isExporting && !isTranscribing) {
        reloaded = true;
        location.reload();
      }
    });
    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => reg.update().catch(() => {}))
      .catch(() => {
        // ignore SW registration failure in restricted environments
      });
  }
}

function bootstrap() {
  setLanguage(state.uiLang);
  try {
    stage3d = new MascotStage3D(state.quality3d);
    // Mount WebGL canvas directly in the DOM for zero-readback 60 fps live compositing!
    previewGlSlot.replaceChildren(stage3d.canvas);
  } catch (err) {
    setStatus(err.message);
    return;
  }
  syncControlsFromState();
  bindEvents();
  updateLockState();
  setStatus(t('stIdle'));
  registerServiceWorker();
  requestAnimationFrame(tick);

  // Expose lightweight debug/test handle for automated verification
  window.__xStudio = {
    version: '3.2.0',
    getState: () => ({ ...state }),
    setQuality: (q) => {
      state.quality3d = q;
      syncControlsFromState();
    },
    getFps: () => fpsDisplay,
  };
}

bootstrap();
