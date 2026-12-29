import * as THREE from '../../assets/vendor/three.module.min.js';
import { MascotRig } from './mascotRig.js';

/**
 * Offscreen / On-demand Three.js WebGL stage for rendering the 3D mascot with true RGBA alpha.
 * Renders cleanly into its own WebGL canvas, which the 2D compositor draws onto the output canvas
 * (allowing crisp drop shadows, PiP positioning, exact #00FF00 chroma, alpha transparency, subtitles,
 * and deterministic offline frame-by-frame export without WebGL readback pitfalls).
 */
export class MascotStage3D {
  constructor(quality = 'medium') {
    this.quality = quality;
    this.canvas = document.createElement('canvas');
    this.size = 768; // square transparent render buffer for the mascot

    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        alpha: true,
        antialias: quality !== 'low',
        premultipliedAlpha: false,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
    } catch (err) {
      throw new Error(`WebGL no está disponible en este navegador: ${err.message}`);
    }

    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping; // Preserves exact #31CDBB brand turquoise
    this.renderer.shadowMap.enabled = false;

    this.scene = new THREE.Scene();

    // Narrow 26-deg perspective camera gives genuine 3D parallax & volume while preserving exact 2D silhouette
    this.camera = new THREE.PerspectiveCamera(26, 1, 0.1, 30);
    this.camera.position.set(0, 0, 5.15);
    this.camera.lookAt(0, 0, 0);

    this._setupLights();
    this.rig = new MascotRig(quality);
    this.scene.add(this.rig.root);

    this.setQuality(quality);

    // Handle context loss cleanly
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
    });
  }

  _setupLights() {
    // 1. Bright soft hemisphere ambient so the #31CDBB turquoise stays faithful and luminous
    this.hemiLight = new THREE.HemisphereLight(0xf6fffe, 0x3ba8a0, 1.55);
    this.scene.add(this.hemiLight);

    // 2. Main soft studio key light from top-left-front (matches original highlight direction)
    this.keyLight = new THREE.DirectionalLight(0xffffff, 0.82);
    this.keyLight.position.set(-2.4, 3.0, 4.8);
    this.scene.add(this.keyLight);

    // 3. Gentle front fill so the face stays clean, friendly, and shadow-free
    this.fillLight = new THREE.DirectionalLight(0xeafffd, 0.45);
    this.fillLight.position.set(2.0, -1.0, 4.2);
    this.scene.add(this.fillLight);

    // 4. Crisp aqua rim light from back-right for clean 3D depth separation
    this.rimLight = new THREE.DirectionalLight(0xbffff8, 0.85);
    this.rimLight.position.set(3.4, 2.2, -3.2);
    this.scene.add(this.rimLight);
  }

  setQuality(quality) {
    this.quality = quality;
    const targetRes = quality === 'low' ? 480 : quality === 'high' ? 1024 : 720;
    this.size = targetRes;
    this.renderer.setPixelRatio(1); // explicit pixel buffer control for consistent Chromebook 30-60fps
    this.renderer.setSize(targetRes, targetRes, false);
    this.rig.setQuality(quality);
  }

  /**
   * Ensure render buffer is sharp enough for the requested destination pixel height.
   */
  ensureResolutionForHeight(pixelHeight) {
    const cap = this.quality === 'low' ? 540 : this.quality === 'high' ? 1280 : 860;
    const desired = Math.min(cap, Math.max(360, Math.ceil(pixelHeight * 1.25)));
    if (Math.abs(desired - this.size) > 96) {
      this.size = desired;
      this.renderer.setSize(desired, desired, false);
    }
  }

  renderFrame(rigParams) {
    if (this.contextLost) return this.canvas;
    this.rig.update(rigParams);
    this.renderer.render(this.scene, this.camera);
    return this.canvas;
  }

  resetPhysics() {
    this.rig.resetPhysics();
  }

  dispose() {
    this.rig.dispose();
    this.renderer.dispose();
  }
}
