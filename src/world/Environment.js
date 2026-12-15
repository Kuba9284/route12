import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { lightingFor } from './TimeOfDay.js';

/** Sky, sun, ambient light, fog and reflection environment. Sun position is data-driven for the later time system. */
export class Environment {
  constructor(renderer) {
    this.renderer = renderer;
    const { scene, three } = renderer;

    this.sky = new Sky();
    this.sky.scale.setScalar(4500);
    scene.add(this.sky);
    const u = this.sky.material.uniforms;
    u.uSkyFade = { value: 1 };
    this.sky.material.fragmentShader = this.sky.material.fragmentShader.replace('void main()', 'uniform float uSkyFade;\nvoid main()').replace(/gl_FragColor\s*=\s*vec4\(\s*retColor\s*,\s*1\.0\s*\)\s*;/, 'gl_FragColor = vec4( retColor * uSkyFade, 1.0 );');
    this.sky.material.needsUpdate = true;
    u.turbidity.value = 4; u.rayleigh.value = 1.6; u.mieCoefficient.value = 0.005; u.mieDirectionalG.value = 0.8;

    this.sun = new THREE.DirectionalLight(0xfff4e0, 3.0);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    Object.assign(sc, { left: -22, right: 22, top: 22, bottom: -22, near: 1, far: 220 });
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    scene.add(this.sun, this.sun.target);

    this.hemi = new THREE.HemisphereLight(0xbcd4ee, 0x4a4a42, 0.6);
    scene.add(this.hemi);

    // Faint cool "moon" fill so night scenes keep readable shapes, and a star dome that fades in after dusk.
    this.moon = new THREE.DirectionalLight(0x8fa6d8, 0);
    this.moon.position.set(-40, 80, 30);
    scene.add(this.moon);
    const N = 1600, pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, r = Math.sqrt(1 - u * u);
      const y = Math.abs(u) * 0.97 + 0.03; // upper hemisphere only
      pos.set([Math.cos(a) * r * 3900, y * 3900, Math.sin(a) * r * 3900], i * 3);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.stars = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false }));
    this.stars.frustumCulled = false; this.stars.renderOrder = -1;
    scene.add(this.stars);
    this.lampLevel = 0; this.nightListeners = []; this.cloud = 0; this.flash = 0;
    this._envElev = null;

    this.pmrem = new THREE.PMREMGenerator(three);
    this.sunDir = new THREE.Vector3();
    scene.background = null;
    scene.fog = new THREE.Fog(0xaec3d6, 120, 900);
    this.setSun(42, 150, { force: true });
  }

  /** elevation in degrees; azimuth is a three.js spherical angle in degrees (kept for the showroom / tests). */
  setSun(elevationDeg, azimuthDeg, { force = false } = {}) {
    const phi = THREE.MathUtils.degToRad(90 - elevationDeg);
    const theta = THREE.MathUtils.degToRad(azimuthDeg);
    this.sunDir.setFromSphericalCoords(1, phi, theta);
    this.sky.material.uniforms.sunPosition.value.copy(this.sunDir);
    const L = lightingFor(elevationDeg);
    const c = this.cloud, fl = this.flash;
    this.sun.intensity = L.sunIntensity * (1 - 0.82 * c);
    this.sun.color.setRGB(...L.sunColor);
    this.hemi.intensity = L.hemiIntensity * (1 - 0.3 * c) + fl * 1.6; this.hemi.color.setRGB(...L.hemiColor);
    this.hemi.color.lerp(new THREE.Color(0.55, 0.58, 0.62), c * 0.6 * L.day);
    this.moon.intensity = L.moonIntensity;
    this.stars.material.opacity = L.starLevel;
    const fog = this.renderer.scene.fog;
    if (fog) {
      fog.color.setRGB(...L.fogColor);
      const grey = (L.fogColor[0] + L.fogColor[1] + L.fogColor[2]) / 3 * (1 - 0.3 * c * L.day) + fl * 0.4;
      fog.color.lerp(new THREE.Color(grey, grey, grey * 1.04), c * 0.75);
    }
    const u = this.sky.material.uniforms; u.rayleigh.value = 0.03 + 1.57 * L.skyHaze; u.mieCoefficient.value = 0.0005 + 0.0045 * L.skyHaze; u.uSkyFade.value = (0.04 + 0.96 * Math.sqrt(L.skyHaze)) * (1 - 0.4 * c) + fl * 0.6; u.turbidity.value = 2 + 18 * c;
    this.lampLevel = L.lampLevel; this.lighting = L;
    this.elevation = elevationDeg;
    // The reflection map is expensive to rebuild: only refresh when the sky has changed noticeably.
    if (force || this._envElev === null || (Math.abs(elevationDeg - this._envElev) > 1.5 && performance.now() - (this._envT ?? 0) > 1500)) { this._envT = performance.now(); this._refreshEnv(L.envIntensity * (1 - 0.5 * c)); this._envElev = elevationDeg; }
    else this.renderer.scene.environmentIntensity = L.envIntensity * (1 - 0.5 * c);
    for (const f of this.nightListeners) f(L);
  }

  /** Set the sky for a compass azimuth (clockwise from north). World north is +Z and east is -X. */
  setSunCompass(elevationDeg, compassAzimuthDeg, opts) { this.setSun(elevationDeg, -compassAzimuthDeg, opts); }

  /** Re-centre the shadow frustum on a focus point (the bus). */
  follow(pos) {
    this.sun.position.copy(pos).addScaledVector(this.sunDir, 90);
    this.sun.target.position.copy(pos);
    this.sun.target.updateMatrixWorld();
  }

  _refreshEnv(intensity = 0.5) {
    const { scene } = this.renderer;
    const envScene = new THREE.Scene();
    const skyClone = this.sky.clone();
    skyClone.material = this.sky.material;
    envScene.add(skyClone);
    if (this._envRT) this._envRT.dispose();
    this._envRT = this.pmrem.fromScene(envScene, 0.02);
    scene.environment = this._envRT.texture;
    scene.environmentIntensity = intensity;
  }
}
