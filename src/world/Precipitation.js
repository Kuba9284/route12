import * as THREE from 'three';

const BOX = 36, HEIGHT = 24;

function makeField(count, kind) {
  const geo = new THREE.BufferGeometry();
  const verts = kind === 'rain' ? count * 2 : count;
  const base = new Float32Array(verts * 3), rnd = new Float32Array(verts), end = new Float32Array(verts);
  for (let i = 0; i < count; i++) {
    const x = Math.random() * BOX, y = Math.random() * HEIGHT, z = Math.random() * BOX, r = Math.random();
    for (let k = 0; k < (kind === 'rain' ? 2 : 1); k++) {
      const v = kind === 'rain' ? i * 2 + k : i;
      base.set([x, y, z], v * 3); rnd[v] = r; end[v] = k;
    }
  }
  geo.setAttribute('position', new THREE.BufferAttribute(base, 3));
  geo.setAttribute('aRand', new THREE.BufferAttribute(rnd, 1));
  geo.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
  return geo;
}

const VERT = `
  uniform float uTime, uAmount, uFall, uStreak, uSway, uSize; uniform vec3 uCam, uWind;
  attribute float aRand, aEnd; varying float vA;
  void main() {
    vec3 vel = vec3(uWind.x, -uFall, uWind.z);
    vec3 p = position + vel * uTime * (0.85 + 0.3 * aRand);
    p.x += sin(uTime * 0.9 + aRand * 40.0) * uSway; p.z += cos(uTime * 0.7 + aRand * 31.0) * uSway;
    vec3 box = vec3(${BOX.toFixed(1)}, ${HEIGHT.toFixed(1)}, ${BOX.toFixed(1)});
    vec3 rel = mod(p - uCam + box * 0.5, box) - box * 0.5;
    vec3 w = uCam + rel;
    w -= normalize(vel) * uStreak * aEnd;
    vec4 mv = viewMatrix * vec4(w, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = uSize * (0.6 + aRand) / max(1.0, -mv.z * 0.12);
    float vis = step(aRand, uAmount);
    float fade = smoothstep(${(BOX * 0.5).toFixed(1)}, ${(BOX * 0.25).toFixed(1)}, length(rel.xz)) * smoothstep(0.0, 1.5, w.y);
    vA = vis * fade;
    if (vis < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }`;
const FRAG = (soft) => `
  uniform vec3 uColor; uniform float uOpacity; varying float vA;
  void main() {
    ${soft ? 'vec2 d = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.15, length(d));' : 'float a = 1.0;'}
    gl_FragColor = vec4(uColor, a * vA * uOpacity);
  }`;

/** GPU-animated rain streaks and snowflakes that wrap around the camera. */
export class Precipitation {
  constructor(scene, quality = 1) {
    this.scene = scene; this.quality = quality;
    const common = () => ({ uTime: { value: 0 }, uAmount: { value: 0 }, uCam: { value: new THREE.Vector3() }, uWind: { value: new THREE.Vector3() }, uColor: { value: new THREE.Color() }, uOpacity: { value: 0.5 } });
    this.rainU = { ...common(), uFall: { value: 14 }, uStreak: { value: 0.55 }, uSway: { value: 0 }, uSize: { value: 1 } };
    this.snowU = { ...common(), uFall: { value: 1.4 }, uStreak: { value: 0 }, uSway: { value: 1.2 }, uSize: { value: 26 } };
    this.rainU.uColor.value.set(0xc9d6e4); this.snowU.uColor.value.set(0xffffff);
    const mk = (geo, u, soft, Cls) => { const m = new Cls(geo, new THREE.ShaderMaterial({ uniforms: u, vertexShader: VERT, fragmentShader: FRAG(soft), transparent: true, depthWrite: false })); m.frustumCulled = false; m.renderOrder = 5; m.visible = false; scene.add(m); return m; };
    this.build(quality, mk);
    this.t = 0;
  }
  build(quality, mk = this._mk) {
    this._mk = mk;
    for (const m of [this.rain, this.snow]) if (m) { this.scene.remove(m); m.geometry.dispose(); m.material.dispose(); }
    const n = Math.round(9000 * quality);
    this.rain = mk(makeField(n, 'rain'), this.rainU, false, THREE.LineSegments);
    this.snow = mk(makeField(Math.round(n * 0.45), 'snow'), this.snowU, true, THREE.Points);
  }
  /** quality scales the particle count (rebuilds the buffers); amounts 0..1 */
  setQuality(q) { if (Math.abs(q - this.quality) > 0.01) { this.quality = q; this.build(q); } }
  update(dt, camera, { rain = 0, snow = 0, wind = 0, light = 1 }) {
    this.t += dt;
    const lit = new THREE.Color().setScalar(0.25 + 0.75 * light);
    for (const [m, u, amt] of [[this.rain, this.rainU, rain], [this.snow, this.snowU, snow]]) {
      u.uTime.value = this.t; u.uCam.value.copy(camera.position); u.uAmount.value = amt; m.visible = amt > 0.01;
      u.uWind.value.set(wind * 0.35, 0, wind * 0.12);
    }
    this.rainU.uColor.value.set(0xc9d6e4).multiply(lit); this.snowU.uColor.value.set(0xffffff).multiply(lit);
    this.rainU.uOpacity.value = 0.22 + 0.25 * rain;
  }
}
