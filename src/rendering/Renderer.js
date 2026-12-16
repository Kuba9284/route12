import * as THREE from 'three';

const MAX_DASH_RATIO = 3;
const BLIT_VS = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const BLIT_FS = `uniform sampler2D tDiffuse; varying vec2 vUv;
void main() {
  gl_FragColor = texture2D(tDiffuse, vUv);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/**
 * Owns the WebGL renderer, main scene and main camera. Applies graphics settings.
 *
 * Split render ("dash quality"): the 3D world is drawn at the user's chosen render scale (cheap, e.g. 65 % on a phone) into an
 * off-screen target, which is then blitted onto a canvas that runs at the device's full pixel ratio; only the cockpit
 * (scene layer 1) is then drawn on top at that full resolution. So the dashboard, gauges and switches are always crisp, whatever
 * the graphics settings. When the render scale already is full, or the GPU cannot render to half-float targets, a normal single
 * pass is used.
 */
export class Renderer {
  constructor(canvas, settings) {
    this.canvas = canvas;
    this.settings = settings;
    this.three = new THREE.WebGLRenderer({
      canvas,
      antialias: settings.get('graphics.antialiasing'),
      powerPreference: 'high-performance',
    });
    this.three.outputColorSpace = THREE.SRGBColorSpace;
    this.three.toneMapping = THREE.ACESFilmicToneMapping;
    this.three.shadowMap.enabled = settings.get('graphics.shadowQuality') !== 'off';
    this.three.shadowMap.type = THREE.PCFSoftShadowMap;
    this.three.info.autoReset = false;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x87a5c0);
    this.scene.fog = new THREE.Fog(0x87a5c0, 80, settings.get('graphics.drawDistance'));

    this.camera = new THREE.PerspectiveCamera(settings.get('camera.fov'), 1, 0.1, settings.get('graphics.drawDistance') * 1.5);
    this.camera.position.set(6, 4, 10);
    this.camera.lookAt(0, 1, 0);
    this.camera.layers.enable(1); // layer 0 = world, layer 1 = cockpit; the single pass draws both

    // split-render state
    const gl = this.three.getContext();
    this.splitSupported = !!(this.three.capabilities.isWebGL2 && (gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')));
    this._msaa = !!gl.getExtension('EXT_color_buffer_float');
    this.dashQuality = false; // set by the drive scene while the cockpit camera is active
    this.split = false; // true while the two-pass path is really in use
    this.splitDisabled = false; // set if the split path ever threw: never try again
    this.rt = null; this.blit = null; this._lightT = 0; this._lightCount = -1;

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  /** Ask for crisp full-resolution cockpit rendering (true while the cockpit camera is active). */
  setDashQuality(on) {
    on = !!on; if (on === this.dashQuality) return;
    this.dashQuality = on; this.resize();
  }

  get worldRatio() { return Math.min(window.devicePixelRatio, 2) * this.settings.get('graphics.resolutionScale') * (this.dynamicScale ?? 1); }
  get dashRatio() { return Math.min(window.devicePixelRatio, MAX_DASH_RATIO); }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const world = this.worldRatio, dash = this.dashRatio;
    this.split = this.dashQuality && this.splitSupported && !this.splitDisabled && dash > world * 1.1;
    this.three.setPixelRatio(this.split ? dash : world);
    this.three.setSize(w, h, false);
    if (this.split) {
      const rw = Math.max(2, Math.round(w * world)), rh = Math.max(2, Math.round(h * world));
      if (!this.rt) {
        this.rt = new THREE.WebGLRenderTarget(rw, rh, { type: THREE.HalfFloatType, depthBuffer: true, samples: this._msaa && this.settings.get('graphics.antialiasing') ? 4 : 0 });
        this.rt.texture.minFilter = this.rt.texture.magFilter = THREE.LinearFilter; this.rt.texture.generateMipmaps = false;
        this.blit = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: { tDiffuse: { value: this.rt.texture } }, vertexShader: BLIT_VS, fragmentShader: BLIT_FS, depthTest: false, depthWrite: false }));
        this.blit.frustumCulled = false; this.blitScene = new THREE.Scene(); this.blitScene.add(this.blit); this.blitCam = new THREE.Camera();
      } else this.rt.setSize(rw, rh);
    }
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  /** Lights only light the layers they are on: every light must reach both the world (0) and the cockpit (1) layer. */
  _shareLights() {
    let n = 0;
    this.scene.traverse((o) => { if (o.isLight) { n++; if (o.layers.mask !== 3) o.layers.mask = 3; } });
    this._lightCount = n;
  }

  render() {
    const r = this.three, info = r.info;
    info.reset();
    if (!this.split) { r.render(this.scene, this.camera); return; }
    try {
      this._lightT -= 1; if (this._lightT <= 0) { this._lightT = 60; this._shareLights(); }
      const cam = this.camera, scene = this.scene, bg = scene.background, auto = r.autoClear, shadows = r.shadowMap.autoUpdate;
      // 1) the world at the chosen render scale, to the off-screen target (linear HDR)
      cam.layers.set(0);
      r.setRenderTarget(this.rt); r.autoClear = true; r.render(scene, cam);
      // 2) blit it to the full-resolution canvas with tone mapping and colour-space conversion
      r.setRenderTarget(null); r.autoClear = false; r.clear(true, true, true);
      r.render(this.blitScene, this.blitCam);
      // 3) the cockpit alone, at the canvas' full resolution, over the world (shadow map kept from pass 1)
      cam.layers.set(1); scene.background = null; r.clearDepth(); r.shadowMap.autoUpdate = false;
      r.render(scene, cam);
      cam.layers.mask = 3; scene.background = bg; r.autoClear = auto; r.shadowMap.autoUpdate = shadows;
    } catch (e) {
      console.error('split render failed, falling back to single pass', e);
      this.splitDisabled = true; this.camera.layers.mask = 3; this.scene.background = this.scene.background; this.three.setRenderTarget(null); this.three.autoClear = true; this.three.shadowMap.autoUpdate = true;
      this.resize();
    }
  }

  get info() { return this.three.info; }
}
