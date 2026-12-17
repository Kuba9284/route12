import * as THREE from 'three';

/**
 * Procedural windows for the instanced buildings (no textures): a grid of darker glass panes on the walls,
 * a random subset of which glows warm at night. `uniforms.uNight.value` is 0 (day) .. 1 (night).
 */
export function applyWindowShader(material, uniforms, { winW = 3.4, base = 3.6, floor = 3.3, key = 'city' } = {}) {
  material.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = uniforms.uNight;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aFound; varying vec3 vLoc; varying vec3 vNo; varying float vFound; varying float vSeed; varying float vTop;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          #ifdef USE_INSTANCING
            vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
            vSeed = fract(instanceMatrix[3].x * 0.0371 + instanceMatrix[3].z * 0.0173) * 50.0;
          #else
            vec3 sc = vec3(1.0); vSeed = 0.0;
          #endif
          vLoc = vec3(position.x * sc.x, (position.y + 0.5) * sc.y, position.z * sc.z);
          vNo = normal; vFound = aFound; vTop = sc.y;
        }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vLoc; varying vec3 vNo; varying float vFound; varying float vSeed; varying float vTop; uniform float uNight;
        float h21(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        float winMask; float winLit; float winVar;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          bool alongX = abs(vNo.x) > 0.5;
          float u = alongX ? vLoc.z : vLoc.x;
          float hh = vLoc.y - vFound;
          vec2 cell = vec2(u / ${winW.toFixed(2)} + vSeed, (hh - ${base.toFixed(2)}) / ${floor.toFixed(2)});
          vec2 f = fract(cell);
          float aboveBase = step(0.0, hh - ${base.toFixed(2)}), belowTop = step(hh, vTop - vFound - 1.1);
          winMask = step(0.2, f.x) * step(f.x, 0.8) * step(0.22, f.y) * step(f.y, 0.78) * aboveBase * belowTop * step(abs(vNo.y), 0.5);
          winLit = step(0.55, h21(floor(cell) + vec2(floor(vSeed), 3.0))) * winMask;
          winVar = h21(floor(cell) + vec2(7.0, floor(vSeed)));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.17, 0.22), winMask * 0.88);
          diffuseColor.rgb *= mix(1.0, 0.8, (1.0 - step(0.0, hh - ${base.toFixed(2)} + 0.4)) * step(abs(vNo.y), 0.5));
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += vec3(1.0, 0.78, 0.45) * winLit * uNight * (0.45 + 0.7 * winVar);`);
  };
  material.customProgramCacheKey = () => `windows-v3-${key}`;
  return material;
}

/** Additive warm light pools on the ground under street lamps (cheap stand-in for real lights). */
export function buildLampPools(positions, radius = 9) {
  const seg = 24, geo = new THREE.CircleGeometry(radius, seg);
  geo.rotateX(-Math.PI / 2);
  const col = new Float32Array(geo.attributes.position.count * 3);
  for (let i = 0; i < geo.attributes.position.count; i++) {
    const x = geo.attributes.position.getX(i), z = geo.attributes.position.getZ(i);
    const r = Math.hypot(x, z) / radius, k = Math.pow(Math.max(0, 1 - r), 1.8) * 0.5;
    col.set([1.0 * k, 0.78 * k, 0.45 * k], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0, fog: true });
  const mesh = new THREE.InstancedMesh(geo, mat, positions.length);
  const M = new THREE.Matrix4();
  positions.forEach(([x, z], i) => { M.makeTranslation(x, 0.19, z); mesh.setMatrixAt(i, M); });
  mesh.frustumCulled = false; mesh.renderOrder = 2; mesh.visible = false;
  return mesh;
}
