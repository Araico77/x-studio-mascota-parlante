import { ORIGINAL_ASPECT } from '../mascot3d/contourData.js';

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));

/**
 * Compute normalized anchor (ax, ay) for PiP position presets.
 */
export function getPositionAnchor(posKey, marginX = 0.06, marginY = 0.06) {
  const mx = clamp(marginX, 0, 0.35);
  const my = clamp(marginY, 0, 0.35);
  switch (posKey) {
    case 'left':
    case '0.25':
      return { ax: 0.25, ay: 0.5, mode: 'center' };
    case 'right':
    case '0.75':
      return { ax: 0.75, ay: 0.5, mode: 'center' };
    case 'third-left':
      return { ax: 1 / 3, ay: 0.5, mode: 'center' };
    case 'third-right':
      return { ax: 2 / 3, ay: 0.5, mode: 'center' };
    case 'top-left':
      return { ax: mx, ay: my, mode: 'edge-tl' };
    case 'top-right':
      return { ax: 1 - mx, ay: my, mode: 'edge-tr' };
    case 'bottom-left':
      return { ax: mx, ay: 1 - my, mode: 'edge-bl' };
    case 'bottom-right':
      return { ax: 1 - mx, ay: 1 - my, mode: 'edge-br' };
    case 'center':
    case '0.5':
    default:
      return { ax: 0.5, ay: 0.49, mode: 'center' };
  }
}

/**
 * Compute effective export canvas dimensions (supports tight crop around mascot for easy PiP overlay).
 */
export function resolveOutputDimensions(state) {
  let W = Number(state.width) || 1920;
  let H = Number(state.height) || 1080;
  W = Math.max(160, Math.min(3840, Math.round(W / 2) * 2));
  H = Math.max(160, Math.min(3840, Math.round(H / 2) * 2));

  if (state.tightCrop || state.mascotOnly) {
    const mascotH = H * (state.scale / 100);
    const pad = 1.24;
    const cropH = Math.max(256, Math.round((mascotH * pad) / 2) * 2);
    const cropW = Math.max(256, Math.round((cropH * ORIGINAL_ASPECT) / 2) * 2);
    return { width: cropW, height: cropH, isCropped: true };
  }
  return { width: W, height: H, isCropped: false };
}

// Cached background offscreen canvas so gradients & grid lines are never recomputed 60x/sec
let bgCacheCanvas = null;
let bgCacheKey = '';

function getCachedBackground(bg, width, height) {
  const key = `${bg}_${width}x${height}`;
  if (bgCacheCanvas && bgCacheKey === key) return bgCacheCanvas;
  if (!bgCacheCanvas) bgCacheCanvas = document.createElement('canvas');
  bgCacheCanvas.width = width;
  bgCacheCanvas.height = height;
  const bctx = bgCacheCanvas.getContext('2d');
  bctx.clearRect(0, 0, width, height);

  if (bg === 'green') {
    bctx.fillStyle = '#00FF00';
    bctx.fillRect(0, 0, width, height);
  } else if (bg === 'dark') {
    const r = bctx.createRadialGradient(width * 0.23, height * 0.58, 0, width * 0.23, height * 0.58, width * 0.72);
    r.addColorStop(0, '#20444c');
    r.addColorStop(1, '#182630');
    bctx.fillStyle = r;
    bctx.fillRect(0, 0, width, height);
  } else if (bg === 'light') {
    const r = bctx.createRadialGradient(width * 0.23, height * 0.58, 0, width * 0.23, height * 0.58, width * 0.72);
    r.addColorStop(0, '#ddf3f1');
    r.addColorStop(1, '#f6f8f8');
    bctx.fillStyle = r;
    bctx.fillRect(0, 0, width, height);
  } else if (bg === 'slate') {
    const r = bctx.createLinearGradient(0, 0, width, height);
    r.addColorStop(0, '#10242e');
    r.addColorStop(0.55, '#173642');
    r.addColorStop(1, '#0d1b23');
    bctx.fillStyle = r;
    bctx.fillRect(0, 0, width, height);
    bctx.strokeStyle = 'rgba(43, 196, 184, 0.06)';
    bctx.lineWidth = Math.max(1, width * 0.001);
    const step = Math.round(height / 14);
    for (let x = step; x < width; x += step) {
      bctx.beginPath();
      bctx.moveTo(x, 0);
      bctx.lineTo(x, height);
      bctx.stroke();
    }
    for (let y = step; y < height; y += step) {
      bctx.beginPath();
      bctx.moveTo(0, y);
      bctx.lineTo(width, y);
      bctx.stroke();
    }
  }
  bgCacheKey = key;
  return bgCacheCanvas;
}

/**
 * Compute mascot draw height, WebGL stage size, center (cx, cy), and shadow geometry
 * shared identically by both Direct-DOM live preview and offline 2D video export.
 */
export function computeMascotLayout(width, height, state, isCropped = false) {
  const drawHeight = isCropped ? height * 0.92 : height * (state.scale / 100);
  const stageDrawSize = drawHeight / 0.841;

  let cx = width * 0.5;
  let cy = height * 0.5;
  if (!isCropped) {
    const marginX = (state.marginX ?? 6) / 100;
    const marginY = (state.marginY ?? 6) / 100;
    const anchor = getPositionAnchor(state.pos, marginX, marginY);
    const halfW = (drawHeight * ORIGINAL_ASPECT) * 0.5;
    const halfH = drawHeight * 0.5;
    if (anchor.mode === 'center') {
      cx = width * anchor.ax + (marginX - 0.06) * width * (anchor.ax < 0.5 ? 1 : anchor.ax > 0.5 ? -1 : 0);
      cy = height * anchor.ay;
    } else if (anchor.mode === 'edge-tl') {
      cx = width * anchor.ax + halfW;
      cy = height * anchor.ay + halfH;
    } else if (anchor.mode === 'edge-tr') {
      cx = width * anchor.ax - halfW;
      cy = height * anchor.ay + halfH;
    } else if (anchor.mode === 'edge-bl') {
      cx = width * anchor.ax + halfW;
      cy = height * anchor.ay - halfH;
    } else if (anchor.mode === 'edge-br') {
      cx = width * anchor.ax - halfW;
      cy = height * anchor.ay - halfH;
    }
  }

  return { drawHeight, stageDrawSize, cx, cy };
}

/**
 * Render only the 2D overlays (badge, credits, subtitles) onto a transparent overlay canvas.
 * Used on-demand during direct-DOM live preview so idle/talking frames execute ZERO 2D canvas calls.
 */
export function drawOverlaysOnly(ctx, width, height, state, activeSegment, isCropped = false) {
  ctx.clearRect(0, 0, width, height);
  if (state.mascotOnly || isCropped) return;
  const bg = state.bg;
  if (state.brandBadge) {
    drawBrandBadge(ctx, width, height, bg);
  }
  if (state.creditsEnabled && (state.creditsText || '').trim()) {
    drawCreditsLowerThird(ctx, width, height, state.creditsText.trim(), bg);
  }
  if (state.subs && activeSegment && activeSegment.text) {
    drawSubtitles(ctx, width, height, activeSegment.text, state);
  }
}

/**
 * Composite a single frame onto a target 2D canvas context:
 * cached background (dark / light / slate / #00FF00 chroma / transparent alpha) ->
 * fast soft drop-shadow -> 3D mascot with PiP placement ->
 * optional customizable subtitles & eXeLearning badge/credits.
 */
export function compositeFrame({
  ctx,
  width,
  height,
  stage3d,
  rigParams,
  state,
  activeSegment,
  isCropped = false,
  isExport = false,
}) {
  const bg = state.mascotOnly ? 'alpha' : state.bg;
  ctx.save();
  ctx.clearRect(0, 0, width, height);

  // 1. Cached Background layer (1 fast blit instead of per-frame gradient & grid computation)
  if (bg !== 'alpha') {
    ctx.drawImage(getCachedBackground(bg, width, height), 0, 0);
  }

  // 2. Render 3D mascot frame at crisp resolution
  const { drawHeight, stageDrawSize, cx, cy } = computeMascotLayout(width, height, state, isCropped);
  stage3d.ensureResolutionForHeight(stageDrawSize, isExport);
  const glCanvas = stage3d.renderFrame(rigParams);

  // Ultra-fast soft ambient contact shadow (ZERO ctx.shadowBlur GPU stall!)
  const shadowStrength = bg === 'green' ? 0 : (state.shadow ?? 35) / 100;
  if (shadowStrength > 0.02) {
    const shCx = cx;
    const shCy = cy + drawHeight * 0.45;
    const shRx = drawHeight * 0.42;
    const shRy = drawHeight * 0.11;
    ctx.save();
    ctx.translate(shCx, shCy);
    ctx.scale(1, shRy / shRx);
    const sg = ctx.createRadialGradient(0, 0, shRx * 0.08, 0, 0, shRx);
    sg.addColorStop(0, `rgba(6, 18, 24, ${(0.42 * shadowStrength).toFixed(2)})`);
    sg.addColorStop(0.65, `rgba(6, 18, 24, ${(0.18 * shadowStrength).toFixed(2)})`);
    sg.addColorStop(1, 'rgba(6, 18, 24, 0)');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.arc(0, 0, shRx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Draw 3D mascot cleanly (no expensive 2D Gaussian shadowBlur filter!)
  ctx.drawImage(
    glCanvas,
    cx - stageDrawSize * 0.5,
    cy - stageDrawSize * 0.5,
    stageDrawSize,
    stageDrawSize
  );

  // 3. Optional eXeLearning brand badge / credits & subtitles (skipped in mascotOnly / tightCrop)
  if (!state.mascotOnly && !isCropped) {
    if (state.brandBadge) {
      drawBrandBadge(ctx, width, height, bg);
    }
    if (state.creditsEnabled && (state.creditsText || '').trim()) {
      drawCreditsLowerThird(ctx, width, height, state.creditsText.trim(), bg);
    }
    if (state.subs && activeSegment && activeSegment.text) {
      drawSubtitles(ctx, width, height, activeSegment.text, state);
    }
  }

  ctx.restore();
}

function drawBrandBadge(ctx, W, H, bg) {
  const pad = Math.round(Math.min(W, H) * 0.032);
  const fs = Math.round(Math.min(W, H) * 0.026);
  const isLight = bg === 'light';
  ctx.save();
  ctx.font = `700 ${fs}px system-ui, -apple-system, Arial, sans-serif`;
  const label = '✦ eXeLearning';
  const tw = ctx.measureText(label).width;
  const bw = tw + fs * 1.1;
  const bh = fs * 1.7;

  ctx.fillStyle = isLight ? 'rgba(24, 43, 52, 0.88)' : 'rgba(16, 35, 43, 0.78)';
  ctx.strokeStyle = 'rgba(43, 196, 184, 0.65)';
  ctx.lineWidth = Math.max(1.5, fs * 0.08);
  roundRectPath(ctx, pad, pad, bw, bh, bh * 0.32);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#31cdbb';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(label, pad + fs * 0.55, pad + bh * 0.52);
  ctx.restore();
}

function drawCreditsLowerThird(ctx, W, H, text, bg) {
  const pad = Math.round(Math.min(W, H) * 0.032);
  const fs = Math.round(Math.min(W, H) * 0.024);
  ctx.save();
  ctx.font = `600 ${fs}px system-ui, -apple-system, Arial, sans-serif`;
  const tw = Math.min(W * 0.55, ctx.measureText(text).width);
  const bw = tw + fs * 1.2;
  const bh = fs * 1.65;
  const x = pad;
  const y = H - pad - bh;

  ctx.fillStyle = bg === 'light' ? 'rgba(24, 43, 52, 0.88)' : 'rgba(16, 35, 43, 0.82)';
  roundRectPath(ctx, x, y, bw, bh, bh * 0.25);
  ctx.fill();

  // Turquoise accent bar
  ctx.fillStyle = '#2bc4b8';
  roundRectPath(ctx, x, y, Math.max(4, fs * 0.22), bh, bh * 0.12);
  ctx.fill();

  ctx.fillStyle = '#f6f8f8';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(text, x + fs * 0.68, y + bh * 0.52, W * 0.54);
  ctx.restore();
}

function drawSubtitles(ctx, W, H, text, state) {
  const sizeScale = (state.subSize ?? 100) / 100;
  const fs = Math.max(16, Math.round(H * 0.038 * sizeScale));
  const boxAlpha = clamp((state.subBgOpacity ?? 86) / 100, 0, 1);
  const textColor = state.subColor || '#ffffff';
  const boxColor = state.subBgColor || '#10232b';
  const subPos = state.subPos || 'bottom';

  ctx.save();
  ctx.font = `600 ${fs}px system-ui, -apple-system, Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  const words = text.split(/\s+/);
  const lines = [];
  let line = '';
  const maxW = W * 0.82;
  for (const word of words) {
    const cand = line ? `${line} ${word}` : word;
    if (ctx.measureText(cand).width > maxW && line) {
      lines.push(line);
      line = word;
    } else {
      line = cand;
    }
  }
  if (line) lines.push(line);

  const lineH = fs * 1.28;
  let yy =
    subPos === 'top'
      ? Math.round(H * 0.11) + fs
      : Math.round(H * 0.91) - (lines.length - 1) * lineH;

  const padX = Math.round(fs * 0.45);
  const padY = Math.round(fs * 0.22);

  for (const l of lines) {
    const w = ctx.measureText(l).width;
    if (boxAlpha > 0.01) {
      ctx.save();
      ctx.globalAlpha = boxAlpha;
      ctx.fillStyle = boxColor;
      roundRectPath(ctx, W * 0.5 - w * 0.5 - padX, yy - fs - padY * 0.35, w + padX * 2, fs * 1.32, Math.round(fs * 0.24));
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = textColor;
    ctx.fillText(l, W * 0.5, yy);
    yy += lineH;
  }
  ctx.restore();
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
