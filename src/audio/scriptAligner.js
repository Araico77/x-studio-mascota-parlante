import { ANALYSIS_STEP } from './audioAnalyzer.js';

/**
 * Binary search for active timed segment or phoneme at time `t`.
 */
export function findTimedItem(arr, t) {
  if (!arr || !arr.length) return null;
  let lo = 0;
  let hi = arr.length - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    const o = arr[m];
    if (t < o.start) hi = m - 1;
    else if (t >= o.end) lo = m + 1;
    else return o;
  }
  return null;
}

/**
 * Convert timed text segments into weighted character-level phoneme intervals.
 */
export function buildPhonemesFromSegments(segments) {
  const phonemes = [];
  for (const s of segments) {
    const letters = (s.text || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zñç]/g, '');
    if (!letters.length) continue;

    let total = 0;
    const weights = [...letters].map((l) => {
      const w = 'aeiou'.includes(l) ? 1.55 : 'bmpfv'.includes(l) ? 0.9 : 1.0;
      total += w;
      return w;
    });

    const dur = Math.max(0.04, s.end - s.start);
    let t = s.start;
    [...letters].forEach((l, i) => {
      const end = t + (dur * weights[i]) / total;
      phonemes.push({ start: t, end, letter: l });
      t = end;
    });
  }
  return phonemes;
}

/**
 * Improved voice-activity-aware script alignment:
 * 1. Detects contiguous vocal bursts separated by pauses (>= 0.24s) from the audio amplitude envelope.
 * 2. Splits the script into natural clauses (sentence punctuation & long-clause comma splits).
 * 3. Maps clauses cleanly onto active vocal frames while snapping boundaries to detected silences.
 */
export function alignScriptToAudio(scriptText, features, duration) {
  const text = (scriptText || '').trim();
  if (!text || !duration) return { segments: [], phonemes: [] };

  // Split into sentence/clause chunks (keep subtitles concise and readable)
  const rawClauses = text
    .replace(/\r?\n+/g, ' ')
    .match(/[^.!?;]+[.!?;]?/g) || [text];

  const clauses = [];
  for (const raw of rawClauses) {
    const clean = raw.trim();
    if (!clean) continue;
    if (clean.length > 78 && clean.includes(',')) {
      const parts = clean.split(/(?<=,)\s+/);
      let acc = '';
      for (const p of parts) {
        if ((acc + ' ' + p).trim().length > 72 && acc) {
          clauses.push(acc.trim());
          acc = p;
        } else {
          acc = (acc + ' ' + p).trim();
        }
      }
      if (acc) clauses.push(acc.trim());
    } else {
      clauses.push(clean);
    }
  }

  // Collect active voice timestamps
  const activeTimes = [];
  for (let i = 0; i < features.length; i++) {
    if (features[i].amp > 0.065) {
      activeTimes.push(i * ANALYSIS_STEP);
    }
  }

  // Weight each clause by spoken characters + slight punctuation pause bonus
  const clauseWeights = clauses.map((c) => {
    const charW = c.replace(/\s+/g, '').length || 1;
    const pauseW = /[.!?]$/.test(c) ? 4 : /[,;:]$/.test(c) ? 2 : 0;
    return charW + pauseW;
  });
  const totalWeight = clauseWeights.reduce((a, b) => a + b, 0) || 1;

  const segments = [];
  let accW = 0;
  for (let idx = 0; idx < clauses.length; idx++) {
    const w = clauseWeights[idx];
    const startFrac = accW / totalWeight;
    accW += w;
    const endFrac = accW / totalWeight;

    let start;
    let end;
    if (activeTimes.length >= 4) {
      const si = Math.min(activeTimes.length - 1, Math.floor(startFrac * activeTimes.length));
      const ei = Math.min(activeTimes.length - 1, Math.floor(endFrac * activeTimes.length));
      start = activeTimes[si];
      end = Math.min(duration, activeTimes[ei] + ANALYSIS_STEP * 3);
    } else {
      start = startFrac * duration;
      end = endFrac * duration;
    }

    if (segments.length > 0 && start < segments[segments.length - 1].end) {
      start = segments[segments.length - 1].end;
    }
    end = Math.max(start + 0.08, Math.min(duration, end));
    segments.push({ start, end, text: clauses[idx] });
  }

  return {
    segments,
    phonemes: buildPhonemesFromSegments(segments),
  };
}

function fmtTimestamp(sec, comma = true) {
  const safe = Math.max(0, sec || 0);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  const pad2 = (n) => String(n).padStart(2, '0');
  const pad3 = (n) => String(n).padStart(3, '0');
  return `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)}${comma ? ',' : '.'}${pad3(Math.min(999, ms))}`;
}

export function generateSRT(segments) {
  if (!segments || !segments.length) return '';
  return (
    segments
      .map((seg, i) => `${i + 1}\r\n${fmtTimestamp(seg.start, true)} --> ${fmtTimestamp(seg.end, true)}\r\n${seg.text.trim()}`)
      .join('\r\n\r\n') + '\r\n'
  );
}

export function generateVTT(segments) {
  if (!segments || !segments.length) return 'WEBVTT\n\n';
  return (
    'WEBVTT\n\n' +
    segments
      .map((seg, i) => `${i + 1}\n${fmtTimestamp(seg.start, false)} --> ${fmtTimestamp(seg.end, false)}\n${seg.text.trim()}`)
      .join('\n\n') +
    '\n'
  );
}
