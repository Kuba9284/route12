export const SHADOW_SIZES = { off: 0, low: 512, medium: 1024, high: 2048 };

/** Pure: what the renderer should look like for these settings. */
export function graphicsPlan(settings) {
  const q = settings.get('graphics.shadowQuality');
  const dd = settings.get('graphics.drawDistance');
  return {
    shadowsOn: q !== 'off', shadowSize: SHADOW_SIZES[q] || 0,
    fogNear: Math.round(dd * 0.15), fogFar: dd, cameraFar: dd * 1.5,
  };
}

/** Apply the live graphics settings to the renderer and the environment's sun. */
export function applyGraphics(game, env) {
  const { renderer, settings } = game;
  const plan = graphicsPlan(settings);
  renderer.resize(); // reads render resolution
  const wasOn = renderer.three.shadowMap.enabled;
  renderer.three.shadowMap.enabled = plan.shadowsOn;
  if (env?.sun) {
    env.sun.castShadow = plan.shadowsOn;
    if (plan.shadowsOn && env.sun.shadow.mapSize.x !== plan.shadowSize) {
      env.sun.shadow.mapSize.set(plan.shadowSize, plan.shadowSize);
      env.sun.shadow.map?.dispose(); env.sun.shadow.map = null;
    }
  }
  if (wasOn !== plan.shadowsOn) renderer.scene.traverse((o) => { if (o.material) for (const m of [].concat(o.material)) m.needsUpdate = true; });
  const fog = renderer.scene.fog;
  if (fog) { const f = fogFor(settings.get('graphics.drawDistance'), renderer.weatherFog ?? 0); fog.near = f.near; fog.far = f.far; }
  renderer.camera.far = plan.cameraFar; renderer.camera.updateProjectionMatrix();
}

/** Gameplay numbers the vehicle reads (kept separate so the vehicle never touches Settings directly). */
export function gameplayConfig(settings) {
  return {
    steerRateScale: settings.get('gameplay.steeringSensitivity'),
    steerAssistK: settings.get('gameplay.steeringAssist') * 2, // 0.5 (default) == original tuning
    assists: settings.get('gameplay.drivingAssists'),
  };
}

/** Fog distances for a given draw distance and weather fog density 0..1 (pure). */
export function fogFor(drawDistance, density = 0) {
  const far = drawDistance / (1 + 14 * density * density);
  return { near: Math.max(2, far * (density > 0.5 ? 0.04 : 0.15)), far };
}
