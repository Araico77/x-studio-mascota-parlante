import * as THREE from '../../assets/vendor/three.module.min.js';
import { CONTOUR_2D, HIGHLIGHT_CURVE_2D } from './contourData.js';

const MAX_DEPTH_DEFAULT = 0.38;

/**
 * Exact unsigned Euclidean distance from 2D point (x, y) to the closed polygon CONTOUR_2D.
 */
export function distToContour(x, y) {
  const pts = CONTOUR_2D;
  const n = pts.length;
  let minDist2 = Infinity;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    let t = 0;
    if (len2 > 1e-12) {
      t = ((x - a[0]) * dx + (y - a[1]) * dy) / len2;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
    }
    const px = a[0] + t * dx;
    const py = a[1] + t * dy;
    const ex = x - px;
    const ey = y - py;
    const d2 = ex * ex + ey * ey;
    if (d2 < minDist2) minDist2 = d2;
  }
  return Math.sqrt(minDist2);
}

/**
 * Smooth organic pillow elevation Z(x, y) on the front half of the 3D mascot.
 * Guarantees z = 0 on the exact silhouette contour and smooth plump curvature inward.
 */
export function sampleMascotZ(x, y, maxDepth = MAX_DEPTH_DEFAULT) {
  const d = distToContour(x, y);
  if (d <= 1e-6) return 0;
  const u = Math.min(1, d / 0.56);
  // Steep rounded edge near silhouette transitioning into a soft plump pillow across lobes & center
  const pillow = Math.pow(1 - Math.pow(1 - u, 2.35), 0.5);
  // Subtle dome fullness at center so facial plane feels gently convex like plush vinyl
  const r2 = x * x + y * y;
  const centerBoost = 0.14 * Math.exp(-r2 * 1.45) * Math.min(1, d / 0.18);
  return maxDepth * (pillow + centerBoost);
}

// Fast O(1) bilinear lookup grid for sampleMascotZ (eliminates ~30,000 contour-segment checks per frame!)
const ZGRID_N = 96;
const ZGRID_MIN = -1.15;
const ZGRID_MAX = 1.15;
const ZGRID_SPAN = ZGRID_MAX - ZGRID_MIN;
let zGridCache = null;
let zGridDepth = -1;

function ensureZGrid(maxDepth) {
  if (zGridCache && zGridDepth === maxDepth) return zGridCache;
  const grid = new Float32Array(ZGRID_N * ZGRID_N);
  for (let iy = 0; iy < ZGRID_N; iy++) {
    const y = ZGRID_MIN + (iy / (ZGRID_N - 1)) * ZGRID_SPAN;
    for (let ix = 0; ix < ZGRID_N; ix++) {
      const x = ZGRID_MIN + (ix / (ZGRID_N - 1)) * ZGRID_SPAN;
      grid[iy * ZGRID_N + ix] = sampleMascotZ(x, y, maxDepth);
    }
  }
  zGridCache = grid;
  zGridDepth = maxDepth;
  return grid;
}

/**
 * O(1) bilinear-interpolated surface Z lookup — ~500x faster than sampleMascotZ for per-frame facial rig updates.
 */
export function sampleMascotZFast(x, y, maxDepth = MAX_DEPTH_DEFAULT) {
  const grid = ensureZGrid(maxDepth);
  const fx = ((x - ZGRID_MIN) / ZGRID_SPAN) * (ZGRID_N - 1);
  const fy = ((y - ZGRID_MIN) / ZGRID_SPAN) * (ZGRID_N - 1);
  if (fx <= 0 || fx >= ZGRID_N - 1 || fy <= 0 || fy >= ZGRID_N - 1) return 0;
  const x0 = fx | 0;
  const y0 = fy | 0;
  const tx = fx - x0;
  const ty = fy - y0;
  const row0 = y0 * ZGRID_N + x0;
  const row1 = row0 + ZGRID_N;
  const v0 = grid[row0] + (grid[row0 + 1] - grid[row0]) * tx;
  const v1 = grid[row1] + (grid[row1 + 1] - grid[row1]) * tx;
  return v0 + (v1 - v0) * ty;
}

/**
 * Estimate outward surface normal on the front face at (x, y) via central differences.
 */
export function sampleMascotNormal(x, y, maxDepth = MAX_DEPTH_DEFAULT) {
  const eps = 0.012;
  const dzdx = (sampleMascotZ(x + eps, y, maxDepth) - sampleMascotZ(x - eps, y, maxDepth)) / (2 * eps);
  const dzdy = (sampleMascotZ(x, y + eps, maxDepth) - sampleMascotZ(x, y - eps, maxDepth)) / (2 * eps);
  return new THREE.Vector3(-dzdx, -dzdy, 1).normalize();
}

/**
 * Build a watertight, smooth pillow-inflated 3D BufferGeometry whose XY silhouette matches
 * CONTOUR_2D (extracted directly from base.png) with zero silhouette distortion.
 *
 * @param {object} [opts]
 * @param {number} [opts.ringCount=20] Number of radial rings from perimeter to center
 * @param {number} [opts.contourStride=1] 1 = full 192 perimeter points, 2 = 96 points (low quality)
 * @param {number} [opts.maxDepth=0.38] Half-thickness of the 3D mascot
 */
export function createMascotBodyGeometry({
  ringCount = 20,
  contourStride = 1,
  maxDepth = MAX_DEPTH_DEFAULT,
} = {}) {
  const raw = CONTOUR_2D;
  const ringPts = [];
  for (let i = 0; i < raw.length; i += contourStride) {
    ringPts.push(raw[i]);
  }
  const N = ringPts.length;

  // Non-uniform ring factors s in [0, 1): denser near boundary (s ≈ 0) for ultra-smooth rounded rim
  const sValues = [];
  for (let r = 0; r < ringCount; r++) {
    const t = r / ringCount;
    // Cubic ease-in keeps first 5 rings tightly hugging the bevel curve
    const s = 0.65 * Math.pow(t, 1.85) + 0.35 * t;
    sValues.push(s);
  }

  // Generate smoothed inner ring XY coordinates (Ring 0 is UNTOUCHED exact CONTOUR_2D)
  const ringsXY = [];
  let curX = ringPts.map((p) => p[0]);
  let curY = ringPts.map((p) => p[1]);

  for (let r = 0; r < ringCount; r++) {
    const s = sValues[r];
    if (r === 0) {
      ringsXY.push(ringPts.map((p) => [p[0], p[1]]));
      continue;
    }
    // Gentle progressive smoothing only on deep interior rings so inner quads stay well-conditioned near V-notches
    if (r >= 4) {
      const nextX = new Array(N);
      const nextY = new Array(N);
      const smoothAmt = Math.min(0.32, (r - 3) * 0.035);
      for (let i = 0; i < N; i++) {
        const p = (i - 1 + N) % N;
        const q = (i + 1) % N;
        nextX[i] = curX[i] * (1 - smoothAmt) + (curX[p] + curX[q]) * 0.5 * smoothAmt;
        nextY[i] = curY[i] * (1 - smoothAmt) + (curY[p] + curY[q]) * 0.5 * smoothAmt;
      }
      curX = nextX;
      curY = nextY;
    }
    const scale = 1 - s;
    const ring = new Array(N);
    for (let i = 0; i < N; i++) {
      ring[i] = [curX[i] * scale, curY[i] * scale];
    }
    ringsXY.push(ring);
  }

  // Vertex layout:
  // [0 .. N-1]                          : Shared silhouette rim ring (z = 0)
  // [N .. N + (ringCount-1)*N - 1]      : Front interior rings (r = 1 .. ringCount-1)
  // [frontCenterIdx]                    : Front center (0, 0, +zCenter)
  // [backStart .. backStart + (ringCount-1)*N - 1] : Back interior rings (r = 1 .. ringCount-1)
  // [backCenterIdx]                     : Back center (0, 0, -zCenter)
  const interiorRings = ringCount - 1;
  const frontStart = N;
  const frontCenterIdx = frontStart + interiorRings * N;
  const backStart = frontCenterIdx + 1;
  const backCenterIdx = backStart + interiorRings * N;
  const totalVerts = backCenterIdx + 1;

  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  const setVert = (idx, x, y, z) => {
    positions[idx * 3] = x;
    positions[idx * 3 + 1] = y;
    positions[idx * 3 + 2] = z;
    uvs[idx * 2] = x * 0.5 + 0.5;
    uvs[idx * 2 + 1] = y * 0.5 + 0.5;
  };

  // Ring 0 (shared rim at z = 0)
  for (let i = 0; i < N; i++) {
    const [x, y] = ringsXY[0][i];
    setVert(i, x, y, 0);
  }

  // Front & back interior rings
  for (let r = 1; r < ringCount; r++) {
    const ring = ringsXY[r];
    for (let i = 0; i < N; i++) {
      const [x, y] = ring[i];
      const z = sampleMascotZ(x, y, maxDepth);
      setVert(frontStart + (r - 1) * N + i, x, y, z);
      setVert(backStart + (r - 1) * N + i, x, y, -z);
    }
  }

  const zCenter = sampleMascotZ(0, 0, maxDepth);
  setVert(frontCenterIdx, 0, 0, zCenter);
  setVert(backCenterIdx, 0, 0, -zCenter);

  // Smooth interior Z values lightly to remove medial-axis ridge creases along the 4 lobes
  // while keeping Ring 0 (silhouette at z = 0) 100% untouched.
  const frontRingOffset = (r) => (r === 0 ? 0 : frontStart + (r - 1) * N);
  const backRingOffset = (r) => (r === 0 ? 0 : backStart + (r - 1) * N);
  const zSmoothPasses = ringCount >= 20 ? 5 : 3;
  for (let pass = 0; pass < zSmoothPasses; pass++) {
    const zNext = new Float32Array(interiorRings * N);
    for (let r = 1; r < ringCount; r++) {
      const fCur = frontRingOffset(r);
      const fOuter = frontRingOffset(r - 1);
      const isLast = r === ringCount - 1;
      const fInner = isLast ? frontCenterIdx : frontRingOffset(r + 1);
      for (let i = 0; i < N; i++) {
        const p = (i - 1 + N) % N;
        const q = (i + 1) % N;
        const zC = positions[(fCur + i) * 3 + 2];
        const zP = positions[(fCur + p) * 3 + 2];
        const zQ = positions[(fCur + q) * 3 + 2];
        const zO = positions[(fOuter + i) * 3 + 2];
        const zI = isLast ? positions[frontCenterIdx * 3 + 2] : positions[(fInner + i) * 3 + 2];
        // Blend slightly less on the first 2 bevel rings so the rim stays crisp and plump
        const w = r <= 2 ? 0.22 : 0.45;
        const avg = (zP + zQ + zO + zI) * 0.25;
        zNext[(r - 1) * N + i] = zC * (1 - w) + avg * w;
      }
    }
    for (let r = 1; r < ringCount; r++) {
      const fCur = frontRingOffset(r);
      const bCur = backRingOffset(r);
      for (let i = 0; i < N; i++) {
        const z = zNext[(r - 1) * N + i];
        positions[(fCur + i) * 3 + 2] = z;
        positions[(bCur + i) * 3 + 2] = -z;
      }
    }
    // Smooth center vertex to match innermost ring average
    let sumLast = 0;
    const fLastRing = frontRingOffset(ringCount - 1);
    for (let i = 0; i < N; i++) sumLast += positions[(fLastRing + i) * 3 + 2];
    const newCenterZ = positions[frontCenterIdx * 3 + 2] * 0.55 + (sumLast / N) * 0.45;
    positions[frontCenterIdx * 3 + 2] = newCenterZ;
    positions[backCenterIdx * 3 + 2] = -newCenterZ;
  }

  // Indices (CCW outward winding on both front and back)
  const indices = [];

  for (let r = 0; r < ringCount - 1; r++) {
    const f0 = frontRingOffset(r);
    const f1 = frontRingOffset(r + 1);
    const b0 = backRingOffset(r);
    const b1 = backRingOffset(r + 1);
    for (let i = 0; i < N; i++) {
      const ni = (i + 1) % N;
      // Front face (CCW when viewed from +Z)
      indices.push(f0 + i, f0 + ni, f1 + ni);
      indices.push(f0 + i, f1 + ni, f1 + i);
      // Back face (CCW when viewed from -Z => reversed winding)
      indices.push(b0 + i, b1 + ni, b0 + ni);
      indices.push(b0 + i, b1 + i, b1 + ni);
    }
  }

  // Center triangle fans
  const fLast = frontRingOffset(ringCount - 1);
  const bLast = backRingOffset(ringCount - 1);
  for (let i = 0; i < N; i++) {
    const ni = (i + 1) % N;
    indices.push(fLast + i, fLast + ni, frontCenterIdx);
    indices.push(bLast + i, backCenterIdx, bLast + ni);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Create an inverted-hull subtle contour mesh matching the original ~1.5px dark teal outline.
 */
export function createMascotOutlineGeometry(bodyGeometry, thickness = 0.017) {
  const geo = bodyGeometry.clone();
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  for (let i = 0; i < pos.count; i++) {
    const nx = norm.getX(i);
    const ny = norm.getY(i);
    const nz = norm.getZ(i);
    // Keep Z expansion slightly gentler so outline is sharpest on silhouette rim
    pos.setXYZ(
      i,
      pos.getX(i) + nx * thickness,
      pos.getY(i) + ny * thickness,
      pos.getZ(i) + nz * thickness * 0.7
    );
  }
  pos.needsUpdate = true;
  return geo;
}

/**
 * Build the signature top-left glossy curved capsule highlight conformed directly to the 3D surface.
 */
export function createHighlightGeometry(maxDepth = MAX_DEPTH_DEFAULT) {
  const pts2D = HIGHLIGHT_CURVE_2D;
  if (!pts2D || pts2D.length < 3) return new THREE.BufferGeometry();

  // Smooth curve via CatmullRom in 2D
  const curve2D = new THREE.SplineCurve(pts2D.map(([x, y]) => new THREE.Vector2(x, y)));
  const segs = 28;
  const sampled = curve2D.getPoints(segs);
  const halfWidth = 0.048; // Matches original ~12px capsule thickness in 263px height

  // Build rounded capsule ribbon (semicircular endcaps + smooth body)
  const capSteps = 6;
  const leftEdge = [];
  const rightEdge = [];

  for (let i = 0; i <= segs; i++) {
    const p = sampled[i];
    const prev = sampled[Math.max(0, i - 1)];
    const next = sampled[Math.min(segs, i + 1)];
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const tl = Math.hypot(tx, ty) || 1;
    const nx = -ty / tl;
    const ny = tx / tl;

    // Slight taper near ends
    const u = i / segs;
    const w = halfWidth * (0.86 + 0.14 * Math.sin(u * Math.PI));
    leftEdge.push([p.x + nx * w, p.y + ny * w]);
    rightEdge.push([p.x - nx * w, p.y - ny * w]);
  }

  // Construct closed 2D outline polygon for capsule with rounded endcaps
  const outline = [];
  // Start cap
  {
    const p0 = sampled[0];
    const t0 = new THREE.Vector2(sampled[1].x - p0.x, sampled[1].y - p0.y).normalize();
    const baseAngle = Math.atan2(t0.y, t0.x);
    const w0 = halfWidth * 0.86;
    for (let k = 0; k <= capSteps; k++) {
      const ang = baseAngle + Math.PI * 0.5 + (Math.PI * k) / capSteps;
      outline.push([p0.x + Math.cos(ang) * w0, p0.y + Math.sin(ang) * w0]);
    }
  }
  for (let i = 1; i < segs; i++) outline.push(rightEdge[i]);
  // End cap
  {
    const p1 = sampled[segs];
    const t1 = new THREE.Vector2(p1.x - sampled[segs - 1].x, p1.y - sampled[segs - 1].y).normalize();
    const baseAngle = Math.atan2(t1.y, t1.x);
    const w1 = halfWidth * 0.86;
    for (let k = 0; k <= capSteps; k++) {
      const ang = baseAngle - Math.PI * 0.5 + (Math.PI * k) / capSteps;
      outline.push([p1.x + Math.cos(ang) * w1, p1.y + Math.sin(ang) * w1]);
    }
  }
  for (let i = segs - 1; i >= 1; i--) outline.push(leftEdge[i]);

  // Triangulate 2D capsule shape, then project every vertex smoothly onto the 3D pillow surface
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const flatGeo = new THREE.ShapeGeometry(shape, 1);
  const pos = flatGeo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = sampleMascotZ(x, y, maxDepth) + 0.0085;
    pos.setZ(i, z);
  }
  pos.needsUpdate = true;
  flatGeo.computeVertexNormals();
  return flatGeo;
}
