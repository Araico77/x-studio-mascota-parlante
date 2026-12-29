import { detectDefaultLang } from '../i18n/index.js';

const STORAGE_KEY = 'xstudio_mascota3d_prefs_v3';

export const DEFAULT_STATE = Object.freeze({
  uiLang: 'es',
  asrLang: 'spanish',
  script: '',
  template: 'custom',
  bg: 'dark',
  sizePreset: '1920,1080',
  width: 1920,
  height: 1080,
  quality3d: 'medium',
  scale: 62,
  motion: 30,
  express: 65,
  emotion: 'auto',
  demo: false,
  sens: 100,
  pos: 'center',
  marginX: 6,
  marginY: 6,
  shadow: 35,
  tightCrop: false,
  mascotOnly: false,
  subs: false,
  subPos: 'bottom',
  subSize: 100,
  subColor: '#ffffff',
  subBgColor: '#10232b',
  subBgOpacity: 86,
  brandBadge: false,
  creditsEnabled: false,
  creditsText: '',
  exportQuality: 'standard',
  exportFps: 30,
  exportFormat: 'webm',
});

export const TUTORIAL_TEMPLATES = Object.freeze({
  intro: {
    bg: 'dark',
    pos: 'center',
    scale: 66,
    motion: 42,
    express: 80,
    emotion: 'happy',
    marginX: 6,
    marginY: 6,
    shadow: 42,
    tightCrop: false,
    mascotOnly: false,
    brandBadge: true,
    creditsEnabled: true,
  },
  step: {
    bg: 'alpha',
    pos: 'bottom-right',
    scale: 34,
    motion: 22,
    express: 60,
    emotion: 'auto',
    marginX: 4,
    marginY: 5,
    shadow: 45,
    tightCrop: false,
    mascotOnly: false,
    brandBadge: false,
    creditsEnabled: false,
  },
  outro: {
    bg: 'slate',
    pos: 'center',
    scale: 58,
    motion: 32,
    express: 75,
    emotion: 'happy',
    marginX: 6,
    marginY: 6,
    shadow: 40,
    tightCrop: false,
    mascotOnly: false,
    brandBadge: true,
    creditsEnabled: true,
  },
});

export function loadSavedState() {
  const base = { ...DEFAULT_STATE, uiLang: detectDefaultLang() };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return { ...base, ...parsed, demo: false };
    }
  } catch {
    // ignore corrupted storage
  }
  return base;
}

export function savePreferences(state) {
  try {
    const toStore = { ...state };
    delete toStore.demo;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(toStore));
  } catch {
    // ignore quota errors
  }
}

export function clearPreferences() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function serializeProject(state, segments, audioMeta) {
  return JSON.stringify(
    {
      app: 'X Studio · Mascota parlante 3D',
      schemaVersion: 3,
      savedAt: new Date().toISOString(),
      audioMeta: audioMeta || null,
      settings: { ...state },
      segments: segments || [],
    },
    null,
    2
  );
}

export function parseProjectJSON(jsonText) {
  const data = JSON.parse(jsonText);
  if (!data || typeof data !== 'object' || !data.settings) {
    throw new Error('Falta el bloque "settings".');
  }
  return {
    settings: { ...DEFAULT_STATE, ...data.settings },
    segments: Array.isArray(data.segments) ? data.segments : [],
    audioMeta: data.audioMeta || null,
  };
}
