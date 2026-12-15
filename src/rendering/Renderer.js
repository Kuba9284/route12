import * as THREE from 'three';

/** Owns the WebGL renderer, main scene and main camera. Applies graphics settings. */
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

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x87a5c0);
    this.scene.fog = new THREE.Fog(0x87a5c0, 80, settings.get('graphics.drawDistance'));

    this.camera = new THREE.PerspectiveCamera(settings.get('camera.fov'), 1, 0.1, settings.get('graphics.drawDistance') * 1.5);
    this.camera.position.set(6, 4, 10);
    this.camera.lookAt(0, 1, 0);

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const scale = this.settings.get('graphics.resolutionScale') * (this.dynamicScale ?? 1);
    this.three.setPixelRatio(Math.min(window.devicePixelRatio, 2) * scale);
    this.three.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  render() { this.three.render(this.scene, this.camera); }

  get info() { return this.three.info; }
}
