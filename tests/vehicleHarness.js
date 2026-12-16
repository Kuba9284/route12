import { PhysicsWorld } from '../src/physics/PhysicsWorld.js';
import { Powertrain } from '../src/vehicle/Powertrain.js';
import { Vehicle } from '../src/vehicle/Vehicle.js';
import * as THREE from 'three';

export const DT = 1 / 120;

export async function makeRig({ engineId = 'standard', ambient = 20, mode = 'automatic', airFull = true, surfaceAt, heading = 0, grip = 1, position } = {}) {
  const physics = await PhysicsWorld.create();
  physics.setTimestep(DT);
  physics.createGround(2000);
  const pt = new Powertrain({ engineId, transmissionMode: mode, ambient });
  pt.engine.coolant = 85; pt.engine.oilTemp = 85;
  if (airFull) { pt.air.primary = pt.air.secondary = 8.4; pt.air.accessory = 8.4; }
  const veh = new Vehicle({ physics, powertrain: pt, surfaceAt, heading, ...(position ? { position } : {}) });
  veh.gripScale = grip;
  const rig = {
    physics, pt, veh, t: 0,
    step(n = 1) {
      for (let i = 0; i < n; i++) { veh.update(DT); physics.step(); veh.capture(); rig.t += DT; }
    },
    run(seconds, hook) {
      const n = Math.round(seconds / DT);
      for (let i = 0; i < n; i++) { rig.step(1); if (hook) hook(rig, i); }
    },
    pos() { const p = veh.body.translation(); return new THREE.Vector3(p.x, p.y, p.z); },
    startEngine() {
      pt.setIgnition(true); rig.run(2.6);
      pt.setStarter(true);
      let g = 0; while (pt.engine.state !== 'running' && g++ < 720) rig.step(1);
      pt.setStarter(false); rig.run(4);
    },
    drive() { rig.veh.setInput({ brake: 1, parking: false }); pt.selectGear('D', { speed: 0, brake: 1 }); rig.run(2.5); rig.veh.setInput({ brake: 0 }); },
  };
  return rig;
}
