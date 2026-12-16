import * as THREE from 'three';

/** Solid-colour PBR materials, shared across bus parts. No image textures. */
export function createBusMaterials() {
  const std = (color, rough = 0.6, metal = 0, extra = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });
  return {
    bodyWhite: std(0xe8ebec, 0.38, 0.05),
    bodyTeal: std(0x0f6b73, 0.42, 0.08),
    accentAmber: std(0xf2a31b, 0.5, 0.0),
    plasticBlack: std(0x141618, 0.7, 0.0),
    rubber: std(0x0c0d0e, 0.92, 0.0),
    steel: std(0x9aa1a8, 0.35, 0.85),
    darkSteel: std(0x3a3f45, 0.5, 0.8),
    aluminium: std(0xc5cbd1, 0.32, 0.9),
    chassis: std(0x1b1d20, 0.8, 0.3),
    glass: std(0x2a3a44, 0.06, 0.6, { transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false }),
    glassDark: std(0x10181d, 0.05, 0.7, { transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }),
    mirrorGlass: std(0xdfe6ea, 0.02, 1.0),
    floorGrey: std(0x34383c, 0.9, 0.0),
    ceilingWhite: std(0xd9dcdd, 0.8, 0.0),
    linerDark: std(0x0b0c0d, 0.95, 0.0, { side: THREE.DoubleSide }),
    seatFabric: std(0x1d4f8a, 0.95, 0.0),
    seatFabric2: std(0x153a66, 0.95, 0.0),
    seatFrame: std(0x23272b, 0.7, 0.2),
    poleYellow: std(0xe0b400, 0.4, 0.3),
    plateWhite: std(0xf2f2f0, 0.5, 0.0),
    // Emissive light lenses; intensity is driven by BusLights.
    lensHead: new THREE.MeshStandardMaterial({ color: 0x3a4044, emissive: 0xfff4d6, emissiveIntensity: 0, roughness: 0.15, metalness: 0.2 }),
    lensDrl: new THREE.MeshStandardMaterial({ color: 0x3a4044, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.2 }),
    lensIndicator: new THREE.MeshStandardMaterial({ color: 0x6a4a10, emissive: 0xffa000, emissiveIntensity: 0, roughness: 0.3 }),
    lensBrake: new THREE.MeshStandardMaterial({ color: 0x4a0a0a, emissive: 0xff1a1a, emissiveIntensity: 0, roughness: 0.3 }),
    lensTail: new THREE.MeshStandardMaterial({ color: 0x4a0a0a, emissive: 0xff2a2a, emissiveIntensity: 0, roughness: 0.3 }),
    lensReverse: new THREE.MeshStandardMaterial({ color: 0x3a4044, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.2 }),
    interiorLight: new THREE.MeshStandardMaterial({ color: 0xe8ecee, emissive: 0xfff2d0, emissiveIntensity: 0, roughness: 0.5 }),
    destSign: new THREE.MeshStandardMaterial({ color: 0x120c02, emissive: 0xffa31a, emissiveIntensity: 0.0, roughness: 0.5 }),
  };
}
