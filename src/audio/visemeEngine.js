import { VISEME_PROFILES } from '../mascot3d/mascotRig.js';

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));

/**
 * Map a normalized letter from the aligned script/Whisper output to one of the 8 viseme classes:
 * A, E, I, O, U, MBP, FV, rest.
 */
export function letterToVisemeKey(letter) {
  if (!letter) return null;
  const c = letter.toLowerCase();
  if (c === 'a') return 'A';
  if (c === 'e') return 'E';
  if (c === 'i' || c === 'y') return 'I';
  if (c === 'o') return 'O';
  if (c === 'u' || c === 'w') return 'U';
  if ('bmp'.includes(c)) return 'MBP';
  if ('fv'.includes(c)) return 'FV';
  if ('szcxj'.includes(c)) return 'I';
  if ('tdnlrkgqh'.includes(c)) return 'E';
  return null;
}

/**
 * Infer a continuous viseme target blending acoustic energy + 3-band spectral ratios + optional letter cue.
 * Guarantees crisp lip motion even without a script, and accurate vowel/consonant articulation with a script.
 */
export function computeVisemeTarget({ amp, z = 0, lowRatio = 0.33, midRatio = 0.34, highRatio = 0.33, letter = '' }) {
  const active = clamp((amp - 0.025) / 0.72);
  if (active <= 0.01) {
    return { ...VISEME_PROFILES.rest };
  }

  // Acoustic spectral distribution -> weights across viseme classes
  const weights = { rest: 1 - active, A: 0, E: 0, I: 0, O: 0, U: 0, MBP: 0, FV: 0 };
  const letterKey = letterToVisemeKey(letter);

  if (letterKey) {
    // Script/Whisper provides strong articulatory cue, modulated by real voice energy
    weights[letterKey] += active * 0.78;
    // Blend 22% acoustic energy so loud peaks open wider and soft syllables stay natural
    if (highRatio > 0.34 || z > 0.16) weights.FV += active * 0.12;
    else if (lowRatio > 0.56) weights.O += active * 0.12;
    else weights.A += active * 0.12;
    weights.rest += active * 0.10;
  } else {
    // Pure acoustic spectral approximation (no script needed!)
    if (z > 0.19 || highRatio > 0.36) {
      // Sibilants / fricatives -> narrow F/V + I
      weights.FV += active * 0.52;
      weights.I += active * 0.38;
      weights.E += active * 0.1;
    } else if (lowRatio > 0.62 && midRatio < 0.32) {
      // Dark low-formant vowels -> O / U
      weights.O += active * (0.55 + 0.25 * active);
      weights.U += active * (0.45 - 0.25 * active);
    } else if (midRatio > 0.38 && lowRatio < 0.52) {
      // Bright mid/high vowels -> E / I
      weights.E += active * 0.65;
      weights.I += active * 0.35;
    } else {
      // Open vowel energy -> A blended with O on softer levels
      weights.A += active * (0.68 + 0.22 * active);
      weights.E += active * 0.18;
      weights.O += active * (0.14 - 0.08 * active);
    }
  }

  // Normalize weights & blend profile attributes
  let sumW = 0;
  for (const k in weights) sumW += weights[k];
  const inv = sumW > 1e-6 ? 1 / sumW : 1;

  const out = { halfW: 0, depth: 0, upperLift: 0, puckerZ: 0, cornerLift: 0, tongueLift: 0 };
  for (const k in weights) {
    const w = weights[k] * inv;
    if (w <= 0) continue;
    const p = VISEME_PROFILES[k];
    out.halfW += p.halfW * w;
    out.depth += p.depth * w;
    out.upperLift += p.upperLift * w;
    out.puckerZ += p.puckerZ * w;
    out.cornerLift += p.cornerLift * w;
    out.tongueLift += p.tongueLift * w;
  }

  // Modulate openness naturally with live vocal amplitude so speech dynamically breathes
  const openBoost = 0.55 + 0.58 * active;
  if (letterKey !== 'MBP') {
    out.depth = clamp(out.depth * openBoost, 2.2, 28.5);
  }
  return out;
}

/**
 * Automatic expression selector preserving 100% of v2.0 Spanish/Basque cues
 * plus Catalan and English equivalents for multilingual eXeLearning tutorials.
 */
export function selectAutoMood({ text = '', demo = false, t = 0 }) {
  if (demo) {
    const cycle = ['neutral', 'happy', 'question', 'think', 'surprise'];
    return cycle[Math.floor(t / 3) % cycle.length];
  }
  if (!text) return 'neutral';
  if (/[?¿]/.test(text)) return 'question';
  if (/sorpresa|incre[ií]ble|atenci[oó]n|kontuz|atenci[oó]|sorprenent|amazing|watch out|!|¡/i.test(text)) {
    return 'surprise';
  }
  if (/bienvenid|gracias|genial|perfect|excelente|enhorabuena|zorion|eskerr|benvingu|gr[aà]cies|welcome|thank|great|awesome/i.test(text)) {
    return 'happy';
  }
  if (/piensa|reflex|imagina|consider|pentsa|record|pensa|think|consider|remember|reflect/i.test(text)) {
    return 'think';
  }
  return 'neutral';
}
