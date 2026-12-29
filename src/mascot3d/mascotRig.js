import * as THREE from '../../assets/vendor/three.module.min.js';
import { LANDMARKS, ORIGINAL_HEIGHT, PALETTE, pxTo3D } from './contourData.js';
import {
  createHighlightGeometry,
  createMascotBodyGeometry,
  createMascotOutlineGeometry,
  sampleMascotNormal,
  sampleMascotZ,
  sampleMascotZFast,
} from './mascotGeometry.js';

const PX_TO_UNIT = 2 / ORIGINAL_HEIGHT; // height 263px -> 2.0 3D units
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const mix = (a, b, u) => a + (b - a) * u;

/**
 * Viseme shape descriptors in original pixel-space dimensions (so neutral/open scales
 * match X_Studio_Mascota_Parlante_v2.html faithfully while distinguishing 8 clear visemes).
 */
export const VISEME_PROFILES = Object.freeze({
  rest: { halfW: 20.0, depth: 10.0, upperLift: 0.0, puckerZ: 0.0, cornerLift: 0.0, tongueLift: 0.0 },
  A:    { halfW: 22.0, depth: 25.5, upperLift: 4.5, puckerZ: 0.0, cornerLift: -0.5, tongueLift: 0.25 },
  E:    { halfW: 25.5, depth: 14.5, upperLift: 2.8, puckerZ: 0.0, cornerLift: 2.2, tongueLift: 0.15 },
  I:    { halfW: 24.5, depth: 9.5,  upperLift: 1.8, puckerZ: 0.0, cornerLift: 3.0, tongueLift: 0.08 },
  O:    { halfW: 13.0, depth: 22.0, upperLift: 4.2, puckerZ: 0.026, cornerLift: -2.0, tongueLift: 0.18 },
  U:    { halfW: 9.6,  depth: 14.8, upperLift: 2.5, puckerZ: 0.036, cornerLift: -1.8, tongueLift: 0.06 },
  MBP:  { halfW: 19.0, depth: 2.2,  upperLift: -0.8, puckerZ: 0.012, cornerLift: 0.4, tongueLift: -0.4 },
  FV:   { halfW: 19.5, depth: 6.2,  upperLift: 0.6, puckerZ: 0.014, cornerLift: 0.8, tongueLift: -0.1 },
});

/**
 * Create a curved happy-eye arc ("^") matching ojos_cerrados.png in 3D.
 */
function createHappyEyeArcMesh(material) {
  const w = 10.5 * PX_TO_UNIT;
  const h = 6.2 * PX_TO_UNIT;
  const curve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(-w, -h * 0.22, 0),
    new THREE.Vector3(0, h * 1.05, 0.018),
    new THREE.Vector3(w, -h * 0.22, 0)
  );
  const tubeGeo = new THREE.TubeGeometry(curve, 18, 2.35 * PX_TO_UNIT, 10, false);
  // Add rounded endcap spheres so the arc ends look identical to round lineCap
  const group = new THREE.Group();
  const tube = new THREE.Mesh(tubeGeo, material);
  group.add(tube);
  const capGeo = new THREE.SphereGeometry(2.35 * PX_TO_UNIT, 10, 8);
  const leftCap = new THREE.Mesh(capGeo, material);
  leftCap.position.set(-w, -h * 0.22, 0);
  const rightCap = new THREE.Mesh(capGeo, material);
  rightCap.position.set(w, -h * 0.22, 0);
  group.add(leftCap, rightCap);
  return group;
}

/**
 * Procedural 3D Mouth with dynamic cavity + contoured turquoise lip cushion + rounded 3D tongue.
 * Uses pre-allocated BufferGeometries updated in-place for 60fps zero-GC rendering.
 */
class Mouth3D {
  constructor(bodyMaterial, inkMaterial, tongueMaterial, maxDepth) {
    this.group = new THREE.Group();
    this.maxDepth = maxDepth;
    this.segs = 32; // smooth perimeter with low vertex upload cost
    this._lastKey = null;

    const [mx, my] = pxTo3D(LANDMARKS.mouth.px, LANDMARKS.mouth.py);
    this.baseX = mx;
    this.baseY = my;

    // 1. Dark recessed mouth cavity mesh (conforms to mascot surface)
    const cavityVerts = (this.segs + 1) * 2 + 1;
    this.cavityPos = new Float32Array(cavityVerts * 3);
    const cavityNorms = new Float32Array(cavityVerts * 3);
    for (let i = 0; i < cavityVerts; i++) cavityNorms[i * 3 + 2] = 1;
    const cavityIdx = [];
    const innerOffset = this.segs + 1;
    const centerIdx = (this.segs + 1) * 2;
    for (let i = 0; i < this.segs; i++) {
      cavityIdx.push(i, i + 1, innerOffset + i);
      cavityIdx.push(i + 1, innerOffset + i + 1, innerOffset + i);
      cavityIdx.push(innerOffset + i, innerOffset + i + 1, centerIdx);
    }
    this.cavityGeo = new THREE.BufferGeometry();
    this.cavityGeo.setAttribute('position', new THREE.BufferAttribute(this.cavityPos, 3));
    this.cavityGeo.setAttribute('normal', new THREE.BufferAttribute(cavityNorms, 3));
    this.cavityGeo.setIndex(cavityIdx);
    this.cavityMesh = new THREE.Mesh(this.cavityGeo, inkMaterial);
    this.cavityMesh.renderOrder = 2;
    this.group.add(this.cavityMesh);

    // 2. Subtle volumetric turquoise lip rim cushion around the mouth opening
    const lipVerts = (this.segs + 1) * 2;
    this.lipPos = new Float32Array(lipVerts * 3);
    const lipNorms = new Float32Array(lipVerts * 3);
    for (let i = 0; i < lipVerts; i++) lipNorms[i * 3 + 2] = 1;
    const lipIdx = [];
    const lipOuter = this.segs + 1;
    for (let i = 0; i < this.segs; i++) {
      lipIdx.push(i, lipOuter + i, i + 1);
      lipIdx.push(i + 1, lipOuter + i, lipOuter + i + 1);
    }
    this.lipGeo = new THREE.BufferGeometry();
    this.lipGeo.setAttribute('position', new THREE.BufferAttribute(this.lipPos, 3));
    this.lipGeo.setAttribute('normal', new THREE.BufferAttribute(lipNorms, 3));
    this.lipGeo.setIndex(lipIdx);
    this.lipMesh = new THREE.Mesh(this.lipGeo, bodyMaterial);
    this.lipMesh.renderOrder = 1;
    this.group.add(this.lipMesh);

    // 3. Clipped rounded 3D coral-pink tongue inside the lower portion of the mouth cavity
    const tSegs = 18;
    this.tSegs = tSegs;
    const tongueVerts = tSegs + 2;
    this.tonguePos = new Float32Array(tongueVerts * 3);
    const tongueNorms = new Float32Array(tongueVerts * 3);
    for (let i = 0; i < tongueVerts; i++) tongueNorms[i * 3 + 2] = 1;
    const tIdx = [];
    for (let i = 1; i <= tSegs; i++) {
      tIdx.push(0, i, i + 1);
    }
    this.tongueGeo = new THREE.BufferGeometry();
    this.tongueGeo.setAttribute('position', new THREE.BufferAttribute(this.tonguePos, 3));
    this.tongueGeo.setAttribute('normal', new THREE.BufferAttribute(tongueNorms, 3));
    this.tongueGeo.setIndex(tIdx);
    this.tongueMesh = new THREE.Mesh(this.tongueGeo, tongueMaterial);
    this.tongueMesh.renderOrder = 3;
    this.group.add(this.tongueMesh);

    this.updateShape({
      halfW: 20,
      depth: 10,
      upperLift: 0,
      cornerLift: 0,
      puckerZ: 0,
      tongueLift: 0,
    });
  }

  /**
   * Sample the exact original 2D bezier mouth perimeter in pixel offsets relative to (cx, cy).
   * Top curve goes left -> right, bottom curve goes right -> left (CCW in Three.js XY).
   */
  _sampleMouthContour(halfW, depth, upperLift, cornerLift) {
    const topHalf = Math.floor(this.segs / 2);
    const botHalf = this.segs - topHalf;
    const pts = [];

    // Cubic bezier evaluator
    const bez = (p0, p1, p2, p3, t) => {
      const m = 1 - t;
      const m2 = m * m;
      const t2 = t * t;
      return [
        m2 * m * p0[0] + 3 * m2 * t * p1[0] + 3 * m * t2 * p2[0] + t2 * t * p3[0],
        m2 * m * p0[1] + 3 * m2 * t * p1[1] + 3 * m * t2 * p2[1] + t2 * t * p3[1],
      ];
    };

    // Original 2D drawFace coordinates (in Y-down px, we flip Y -> -Y for Three.js):
    // Left corner: (-halfW, -cornerLift)
    // Right corner: (+halfW, -cornerLift)
    // Upper lip control y: -(2 + upperLift)
    // Bottom curve: (+halfW, -cornerLift) -> (+halfW*0.72, depth*0.55) -> (+halfW*0.35, depth) -> (0, depth)
    //               -> (-halfW*0.35, depth) -> (-halfW*0.72, depth*0.55) -> (-halfW, -cornerLift)
    const L = [-halfW, cornerLift];
    const R = [halfW, cornerLift];
    const topC1 = [-halfW * 0.65, 2 + upperLift];
    const topC2 = [halfW * 0.65, 2 + upperLift];

    const B = [0, -depth];
    const brC1 = [halfW * 0.72, -depth * 0.55];
    const brC2 = [halfW * 0.35, -depth];
    const blC1 = [-halfW * 0.35, -depth];
    const blC2 = [-halfW * 0.72, -depth * 0.55];

    // Go CCW: Left -> Bottom -> Right -> Top -> Left
    const q1 = Math.floor(botHalf / 2);
    const q2 = botHalf - q1;
    // Left -> Bottom
    for (let i = 0; i < q1; i++) {
      pts.push(bez(L, blC2, blC1, B, i / q1));
    }
    // Bottom -> Right
    for (let i = 0; i < q2; i++) {
      pts.push(bez(B, brC2, brC1, R, i / q2));
    }
    // Right -> Left along upper lip
    for (let i = 0; i <= topHalf; i++) {
      pts.push(bez(R, topC2, topC1, L, i / topHalf));
    }
    return pts;
  }

  updateShape({ halfW, depth, upperLift = 0, cornerLift = 0, puckerZ = 0, tongueLift = 0 }) {
    const safeHalfW = Math.max(4.5, halfW);
    const safeDepth = Math.max(1.8, depth);

    // Dirty check: skip GPU buffer update when mouth is practically unchanged (e.g. pauses/idle)
    const lp = this._lastKey;
    if (
      lp &&
      Math.abs(lp[0] - safeHalfW) < 0.04 &&
      Math.abs(lp[1] - safeDepth) < 0.04 &&
      Math.abs(lp[2] - upperLift) < 0.04 &&
      Math.abs(lp[3] - cornerLift) < 0.04 &&
      Math.abs(lp[4] - puckerZ) < 0.001 &&
      Math.abs(lp[5] - tongueLift) < 0.02
    ) {
      return;
    }
    this._lastKey = [safeHalfW, safeDepth, upperLift, cornerLift, puckerZ, tongueLift];

    const ptsPx = this._sampleMouthContour(safeHalfW, safeDepth, upperLift, cornerLift);
    const n = this.segs;
    const innerOffset = n + 1;
    const centerIdx = (n + 1) * 2;

    // Centroid in 3D XY
    const cx = this.baseX;
    const cy = this.baseY + (cornerLift * 0.25 - safeDepth * 0.42) * PX_TO_UNIT;
    const cSurfZ = sampleMascotZFast(cx, cy, this.maxDepth);

    // Build cavity & lip rim using O(1) Z-grid lookup
    const lipThickness = (2.6 + puckerZ * 45) * PX_TO_UNIT;
    for (let i = 0; i <= n; i++) {
      const [oxPx, oyPx] = ptsPx[i];
      const wx = this.baseX + oxPx * PX_TO_UNIT;
      const wy = this.baseY + oyPx * PX_TO_UNIT;
      const surfZ = sampleMascotZFast(wx, wy, this.maxDepth);

      const rimZ = surfZ + 0.014 + puckerZ * 0.45;
      this.cavityPos[i * 3] = wx;
      this.cavityPos[i * 3 + 1] = wy;
      this.cavityPos[i * 3 + 2] = rimZ;

      const ix = mix(wx, cx, 0.48);
      const iy = mix(wy, cy, 0.48);
      const iSurfZ = sampleMascotZFast(ix, iy, this.maxDepth);
      this.cavityPos[(innerOffset + i) * 3] = ix;
      this.cavityPos[(innerOffset + i) * 3 + 1] = iy;
      this.cavityPos[(innerOffset + i) * 3 + 2] = iSurfZ + 0.0125 + puckerZ * 0.25;

      const dx = wx - cx;
      const dy = wy - cy;
      const dl = Math.hypot(dx, dy) || 1;
      const lx = wx + (dx / dl) * lipThickness;
      const ly = wy + (dy / dl) * lipThickness;
      const lSurfZ = sampleMascotZFast(lx, ly, this.maxDepth);

      this.lipPos[i * 3] = wx;
      this.lipPos[i * 3 + 1] = wy;
      this.lipPos[i * 3 + 2] = rimZ + 0.0015;
      this.lipPos[(n + 1 + i) * 3] = lx;
      this.lipPos[(n + 1 + i) * 3 + 1] = ly;
      this.lipPos[(n + 1 + i) * 3 + 2] = lSurfZ + 0.002;
    }

    this.cavityPos[centerIdx * 3] = cx;
    this.cavityPos[centerIdx * 3 + 1] = cy;
    this.cavityPos[centerIdx * 3 + 2] = cSurfZ + 0.0115;
    this.cavityGeo.attributes.position.needsUpdate = true;
    this.lipGeo.attributes.position.needsUpdate = true;

    // Rounded coral-pink 3D tongue strictly contained inside bottom arc of mouth cavity
    const showTongue = safeDepth > 5.8 && tongueLift > -0.25;
    this.tongueMesh.visible = showTongue;
    if (showTongue) {
      const tHalfW = safeHalfW * 0.48;
      const tBotY = -safeDepth * 0.93;
      const tTopY = Math.min(-safeDepth * 0.42 + tongueLift * 3.0, -1.2);
      const tCenterY = (tBotY + tTopY) * 0.5;
      const tRy = Math.max(1.5, (tTopY - tBotY) * 0.5);

      const tcx = this.baseX;
      const tcy = this.baseY + tCenterY * PX_TO_UNIT;
      const tcz = sampleMascotZFast(tcx, tcy, this.maxDepth) + 0.021 + puckerZ * 0.25;
      this.tonguePos[0] = tcx;
      this.tonguePos[1] = tcy;
      this.tonguePos[2] = tcz;

      for (let i = 0; i <= this.tSegs; i++) {
        const ang = (i / this.tSegs) * Math.PI * 2;
        const px = Math.cos(ang) * tHalfW;
        let py = tCenterY + Math.sin(ang) * tRy;
        const normX = clamp(Math.abs(px) / safeHalfW, 0, 0.96);
        const mouthFloorY = -safeDepth * Math.pow(1 - normX * normX, 0.62) + 1.1;
        if (py < mouthFloorY) py = mouthFloorY;

        const wx = this.baseX + px * PX_TO_UNIT;
        const wy = this.baseY + py * PX_TO_UNIT;
        const wz = sampleMascotZFast(wx, wy, this.maxDepth) + 0.0175 + puckerZ * 0.2;
        this.tonguePos[(i + 1) * 3] = wx;
        this.tonguePos[(i + 1) * 3 + 1] = wy;
        this.tonguePos[(i + 1) * 3 + 2] = wz;
      }
      this.tongueGeo.attributes.position.needsUpdate = true;
    }
  }

  dispose() {
    this.cavityGeo.dispose();
    this.lipGeo.dispose();
    this.tongueGeo.dispose();
  }
}

/**
 * Full 3D eXeLearning Mascot Rig with faithful geometry, independent eyes & 8-viseme mouth,
 * volumetric eyelids/brow contours, squash & stretch, anticipation/follow-through, and parallax.
 */
export class MascotRig {
  constructor(quality = 'medium') {
    this.root = new THREE.Group();
    this.motionGroup = new THREE.Group();
    this.root.add(this.motionGroup);

    this.maxDepth = 0.38;
    this.quality = quality;

    // Materials calibrated to reproduce exact vibrant #31CDBB under soft satin PBR studio lighting
    this.bodyMaterial = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(PALETTE.body),
      emissive: new THREE.Color('#14857a'),
      emissiveIntensity: 0.42,
      roughness: 0.66,
      metalness: 0.0,
      clearcoat: 0.08,
      clearcoatRoughness: 0.62,
      sheen: 0.22,
      sheenRoughness: 0.72,
      sheenColor: new THREE.Color('#a7f7ef'),
    });

    this.outlineMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(PALETTE.outline),
      side: THREE.BackSide,
    });

    this.highlightMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(PALETTE.highlight),
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });

    this.inkMaterial = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(PALETTE.ink),
      emissive: new THREE.Color('#0c1c21'),
      emissiveIntensity: 0.28,
      roughness: 0.22,
      metalness: 0.0,
      clearcoat: 0.75,
      clearcoatRoughness: 0.16,
    });

    this.mouthInkMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color(PALETTE.ink),
      emissive: new THREE.Color('#0c1c21'),
      emissiveIntensity: 0.45,
      roughness: 0.78,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });

    this.glintMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(PALETTE.glint),
    });

    this.tongueMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color(PALETTE.tongue),
      emissive: new THREE.Color('#7a2b3d'),
      emissiveIntensity: 0.36,
      roughness: 0.48,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });

    // Build body, outline, highlight, eyes, and mouth
    this._buildBody(quality);
    this._buildEyes();
    this.mouth = new Mouth3D(this.bodyMaterial, this.mouthInkMaterial, this.tongueMaterial, this.maxDepth);
    this.motionGroup.add(this.mouth.group);

    // Physics / secondary motion state (resettable for deterministic offline export!)
    this.resetPhysics();
  }

  _qualityParams(quality) {
    if (quality === 'low') return { ringCount: 11, contourStride: 2 };
    if (quality === 'high') return { ringCount: 24, contourStride: 1 };
    return { ringCount: 16, contourStride: 1 };
  }

  _buildBody(quality) {
    if (this.bodyMesh) {
      this.motionGroup.remove(this.bodyMesh, this.outlineMesh, this.highlightMesh);
      this.bodyMesh.geometry.dispose();
      this.outlineMesh.geometry.dispose();
      this.highlightMesh.geometry.dispose();
    }
    const qp = this._qualityParams(quality);
    const bodyGeo = createMascotBodyGeometry({ ...qp, maxDepth: this.maxDepth });
    const outlineGeo = createMascotOutlineGeometry(bodyGeo, 0.0165);
    const highlightGeo = createHighlightGeometry(this.maxDepth);

    this.bodyMesh = new THREE.Mesh(bodyGeo, this.bodyMaterial);
    this.bodyMesh.castShadow = true;
    this.bodyMesh.receiveShadow = true;

    this.outlineMesh = new THREE.Mesh(outlineGeo, this.outlineMaterial);
    this.highlightMesh = new THREE.Mesh(highlightGeo, this.highlightMaterial);
    this.highlightMesh.renderOrder = 1;

    this.motionGroup.add(this.bodyMesh, this.outlineMesh, this.highlightMesh);
  }

  setQuality(quality) {
    if (quality === this.quality) return;
    this.quality = quality;
    this._buildBody(quality);
  }

  _buildEyes() {
    this.eyes = [];
    const specs = [LANDMARKS.leftEye, LANDMARKS.rightEye];
    const eyeSphereGeo = new THREE.SphereGeometry(1, 24, 20);
    const glintSphereGeo = new THREE.SphereGeometry(1, 14, 12);
    // Volumetric turquoise brow/eyelid contour capsule (subtle, same color as body — no foreign black eyebrows!)
    const lidCapGeo = new THREE.SphereGeometry(1.18, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52);

    specs.forEach((spec, idx) => {
      const [ex, ey] = pxTo3D(spec.px, spec.py);
      const ez = sampleMascotZ(ex, ey, this.maxDepth);
      const normal = sampleMascotNormal(ex, ey, this.maxDepth);

      const container = new THREE.Group();
      container.position.set(ex, ey, ez + 0.004);
      // Gently align eye plane with the subtle 3D curvature of the face
      const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
      container.quaternion.slerp(quat, 0.55);

      const baseRx = spec.rx * PX_TO_UNIT;
      const baseRy = spec.ry * PX_TO_UNIT;
      const baseRz = 0.044;

      // Glossy 3D oval eyeball
      const eyeGroup = new THREE.Group();
      eyeGroup.rotation.z = -spec.tilt; // flip Y-down canvas rotation -> Y-up 3D
      const ball = new THREE.Mesh(eyeSphereGeo, this.inkMaterial);
      ball.scale.set(baseRx, baseRy, baseRz);
      eyeGroup.add(ball);

      // Crisp 3D white catchlight
      const glint = new THREE.Mesh(glintSphereGeo, this.glintMaterial);
      glint.scale.set(3.9 * PX_TO_UNIT, 4.3 * PX_TO_UNIT, 0.018);
      glint.position.set(3.0 * PX_TO_UNIT, 6.0 * PX_TO_UNIT, baseRz * 0.88);
      eyeGroup.add(glint);

      // Soft volumetric turquoise upper eyelid (subtle sculptural lid that stays retracted in neutral)
      const upperLidPivot = new THREE.Group();
      const upperLid = new THREE.Mesh(lidCapGeo, this.bodyMaterial);
      upperLid.scale.set(baseRx * 1.05, baseRy * 0.92, baseRz * 1.18);
      upperLid.position.set(0, baseRy * 0.12, 0.004);
      upperLidPivot.add(upperLid);
      upperLidPivot.visible = false;
      eyeGroup.add(upperLidPivot);

      // Soft volumetric turquoise lower cheek-lid (rises gently on happy/squint/think)
      const lowerLidPivot = new THREE.Group();
      const lowerLid = new THREE.Mesh(lidCapGeo, this.bodyMaterial);
      lowerLid.rotation.x = Math.PI;
      lowerLid.scale.set(baseRx * 1.06, baseRy * 0.85, baseRz * 1.18);
      lowerLid.position.set(0, -baseRy * 0.15, 0.004);
      lowerLidPivot.add(lowerLid);
      lowerLidPivot.visible = false;
      eyeGroup.add(lowerLidPivot);

      // Happy / tightly closed "^" 3D arc (identical to ojos_cerrados.png)
      const happyArc = createHappyEyeArcMesh(this.inkMaterial);
      happyArc.position.set(0, -1.5 * PX_TO_UNIT, 0.014);
      happyArc.visible = false;

      container.add(eyeGroup, happyArc);
      this.motionGroup.add(container);

      this.eyes.push({
        idx,
        baseX: ex,
        baseY: ey,
        baseZ: ez + 0.004,
        baseRx,
        baseRy,
        baseRz,
        container,
        eyeGroup,
        ball,
        glint,
        upperLidPivot,
        lowerLidPivot,
        happyArc,
      });
    });
  }

  resetPhysics() {
    this._smoothMood = { neutral: 1, happy: 0, question: 0, think: 0, surprise: 0 };
    this._lastMood = 'neutral';
    this._moodPulse = 0; // anticipation / follow-through impulse on mood change
    this._smoothAmp = 0;
    this._prevAmp = 0;
    this._speechBounce = 0;
    this._speechBounceVel = 0;
    this._viseme = { ...VISEME_PROFILES.rest };
    this._gazeX = 0;
    this._gazeY = 0;
  }

  /**
   * Update the 3D mascot deterministically for time `t` and step `dt`.
   *
   * @param {object} p
   * @param {number} p.t Time in seconds
   * @param {number} p.dt Delta time in seconds (fixed 1/fps in offline export)
   * @param {number} p.amp Smoothed speech amplitude 0..1
   * @param {object} p.visemeTarget Target viseme shape (blended from visemeEngine)
   * @param {string} p.mood One of 'neutral' | 'happy' | 'question' | 'think' | 'surprise'
   * @param {number} p.motion Motion intensity 0..1
   * @param {number} p.express Expressiveness 0..1
   * @param {boolean} [p.reducedMotion=false] WCAG prefers-reduced-motion damping
   */
  update({
    t = 0,
    dt = 1 / 60,
    amp = 0,
    visemeTarget = VISEME_PROFILES.rest,
    mood = 'neutral',
    motion = 0.3,
    express = 0.65,
    reducedMotion = false,
  }) {
    const safeDt = clamp(dt, 0.001, 0.1);
    const mScale = reducedMotion ? motion * 0.25 : motion;
    const ex = express;

    // 1. Anticipation & follow-through pulse on mood changes
    if (mood !== this._lastMood) {
      this._moodPulse = 1.0;
      this._lastMood = mood;
    }
    this._moodPulse = Math.max(0, this._moodPulse - safeDt * 2.6);
    const anticipation = Math.sin(this._moodPulse * Math.PI * 2) * this._moodPulse * 0.55;

    // Smooth expression blend weights
    const moodRate = 1 - Math.exp(-safeDt * 9.5);
    for (const key of ['neutral', 'happy', 'question', 'think', 'surprise']) {
      const target = key === mood ? 1 : 0;
      this._smoothMood[key] += (target - this._smoothMood[key]) * moodRate;
    }
    const joy = this._smoothMood.happy * ex;
    const cur = this._smoothMood.question * ex;
    const thought = this._smoothMood.think * ex;
    const surprise = this._smoothMood.surprise * ex;

    // 2. Speech onset energy -> subtle spring squash & stretch bounce
    const ampRate = 1 - Math.exp(-safeDt * 22);
    this._smoothAmp += (amp - this._smoothAmp) * ampRate;
    const ampDelta = Math.max(0, this._smoothAmp - this._prevAmp);
    this._prevAmp = this._smoothAmp;

    // Damped spring for speech accent squash & stretch
    this._speechBounceVel += (ampDelta * 6.5 - this._speechBounce * 75 - this._speechBounceVel * 11) * safeDt;
    this._speechBounce = clamp(this._speechBounce + this._speechBounceVel * safeDt, -0.08, 0.1);

    // 3. Natural breathing + idle micro-movements + 3D parallax head turn
    const breath = Math.sin(t * 1.55);
    const sway = Math.sin(t * 1.15);
    const micro = Math.sin(t * 2.4 + 0.7) * 0.5 + Math.cos(t * 0.63) * 0.5;

    // Vertical float (matches original H * 0.012 * m)
    const floatY = (breath * 0.04 + this._speechBounce * 0.18 + joy * Math.abs(Math.sin(t * 3.2)) * 0.025) * (0.2 + mScale);
    this.motionGroup.position.set(
      micro * 0.016 * mScale,
      floatY,
      surprise * 0.06 - thought * 0.03
    );

    // 3D rotations: gentle roll (matching original), yaw & pitch for rich 3D parallax
    const rollZ =
      -(sway * 0.035 + (cur * 0.055 - thought * 0.042)) * Math.max(0.2, mScale) +
      anticipation * 0.04 * mScale;
    const yawY =
      (Math.sin(t * 0.72) * 0.14 + thought * 0.16 - cur * 0.11 + this._smoothAmp * Math.sin(t * 3.4) * 0.05) *
      (0.35 + mScale * 0.9);
    const pitchX =
      (Math.cos(t * 0.92) * 0.06 - thought * 0.09 + cur * 0.05 - surprise * 0.08 + this._smoothAmp * 0.045) *
      (0.35 + mScale * 0.9) -
      anticipation * 0.04;
    this.motionGroup.rotation.set(pitchX, yawY, rollZ);

    // Volume-preserving squash & stretch
    const stretchY =
      1 +
      breath * 0.014 * (0.3 + mScale) +
      this._speechBounce * 0.42 * (0.3 + mScale) +
      surprise * 0.045 -
      anticipation * 0.035;
    const squashXZ = 1 / Math.sqrt(Math.max(0.85, stretchY));
    this.motionGroup.scale.set(squashXZ, stretchY, squashXZ);

    // 4. Independent 3D Eyes: natural blinking, 3D gaze, volumetric lids, and happy "^ ^" arcs
    const cycle = t % 5.1;
    const blinkCenter = 3.38 + 0.23 * Math.sin(Math.floor(t / 5.1) * 2.7);
    const blink = Math.exp(-Math.pow((cycle - blinkCenter) / 0.072, 2));

    const targetGazeX = (3.0 * Math.sin(t * 0.75) * ex + thought * 3.4 - cur * 1.4) * PX_TO_UNIT;
    const targetGazeY = (thought * 2.6 + cur * 1.2 + Math.cos(t * 0.55) * 0.8 * ex) * PX_TO_UNIT;
    const gazeRate = 1 - Math.exp(-safeDt * 12);
    this._gazeX += (targetGazeX - this._gazeX) * gazeRate;
    this._gazeY += (targetGazeY - this._gazeY) * gazeRate;

    const smileEyeWave = joy * (0.4 + 0.6 * Math.pow(Math.max(0, Math.sin(t * 0.9)), 3));

    for (const eye of this.eyes) {
      const isRight = eye.idx === 1;
      // Subtle asymmetric vertical shift in curiosity (matches original drawFace!)
      const yShiftPx = isRight ? -cur * 2.4 : cur * 2.4;
      eye.container.position.y = eye.baseY + yShiftPx * PX_TO_UNIT + surprise * 2.0 * PX_TO_UNIT;

      const rxPx = 11.5 + surprise * 1.8;
      let ryPx = (16.0 + surprise * 3.4 - thought * 4.2 - (isRight ? cur * 3.2 : 0)) * (1 - blink * 0.96);

      const useHappyArc = smileEyeWave > 0.62 || (ryPx < 2.4 && joy > 0.3);
      if (useHappyArc) {
        eye.eyeGroup.visible = false;
        eye.happyArc.visible = true;
        const arcLift = 0.88 + 0.22 * smileEyeWave;
        eye.happyArc.scale.set(1.04, arcLift, 1);
      } else {
        eye.eyeGroup.visible = true;
        eye.happyArc.visible = false;

        ryPx = Math.max(2.2, ryPx * (1 - smileEyeWave * 0.32));
        const rx = rxPx * PX_TO_UNIT;
        const ry = ryPx * PX_TO_UNIT;
        eye.ball.scale.set(rx, ry, eye.baseRz);

        // 3D catchlight tracks gaze while staying bounded inside the glossy eyeball surface
        const gx = clamp(3.0 * PX_TO_UNIT + this._gazeX, -rx * 0.45, rx * 0.52);
        const gy = clamp(6.0 * PX_TO_UNIT + this._gazeY, -ry * 0.35, ry * 0.52);
        eye.glint.position.set(gx, gy, eye.baseRz * 0.9);
        eye.glint.scale.set(3.9 * PX_TO_UNIT, Math.min(4.3 * PX_TO_UNIT, ry * 0.46), 0.018);

        // Subtle volumetric turquoise eyelids (sleek visor-contour, never baggy!)
        const upperClose = clamp(thought * 0.36 + (isRight ? cur * 0.24 : 0) + blink * 0.55, 0, 0.78);
        eye.upperLidPivot.visible = upperClose > 0.12;
        if (eye.upperLidPivot.visible) {
          eye.upperLidPivot.position.set(0, ry * (1.28 - upperClose * 0.85), 0.002);
          eye.upperLidPivot.rotation.z = isRight ? cur * 0.22 - thought * 0.06 : -cur * 0.14 + thought * 0.06;
          eye.upperLidPivot.scale.set((rx / eye.baseRx) * 1.04, 0.36 + upperClose * 0.24, 0.92);
        }

        eye.lowerLidPivot.visible = false;
      }
    }

    // 5. Independent 3D Mouth: smooth interpolation across 8 visemes + mood modulation
    const vRate = 1 - Math.exp(-safeDt * 24);
    for (const k of ['halfW', 'depth', 'upperLift', 'puckerZ', 'cornerLift', 'tongueLift']) {
      const target = visemeTarget[k] ?? VISEME_PROFILES.rest[k];
      this._viseme[k] += (target - this._viseme[k]) * vRate;
    }

    let halfW = this._viseme.halfW + joy * 3.0 - thought * 3.6;
    let depth = this._viseme.depth + joy * 3.2;
    let cornerLift = this._viseme.cornerLift + joy * 3.2 + cur * 1.4 - thought * 0.8;
    let upperLift = this._viseme.upperLift;
    let puckerZ = this._viseme.puckerZ;

    if (surprise > 0.02) {
      halfW = mix(halfW, 12.2, surprise * 0.62);
      depth += surprise * 5.2;
      puckerZ += surprise * 0.018;
    }
    if (thought > 0.02) {
      depth *= 1 - thought * 0.26;
    }

    this.mouth.updateShape({
      halfW,
      depth,
      upperLift,
      cornerLift,
      puckerZ,
      tongueLift: this._viseme.tongueLift,
    });
  }

  dispose() {
    this.bodyMesh?.geometry.dispose();
    this.outlineMesh?.geometry.dispose();
    this.highlightMesh?.geometry.dispose();
    this.mouth?.dispose();
    this.bodyMaterial.dispose();
    this.outlineMaterial.dispose();
    this.highlightMaterial.dispose();
    this.inkMaterial.dispose();
    this.mouthInkMaterial.dispose();
    this.glintMaterial.dispose();
    this.tongueMaterial.dispose();
  }
}
