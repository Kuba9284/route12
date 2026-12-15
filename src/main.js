import { installErrorHandling } from './core/ErrorReporter.js';
import { Game } from './core/Game.js';
import { AudioEngine } from './audio/AudioEngine.js';
import { attachUiSounds } from './audio/UiSounds.js';
import { applyMobileDefaults, currentDevice } from './core/Device.js';
import { AdaptiveResolution } from './rendering/Budget.js';
import { Settings } from './settings/Settings.js';
import { DebugOverlay } from './ui/DebugOverlay.js';
import { buildTestScene } from './scenes/TestScene.js';
import { buildViewerScene } from './scenes/ViewerScene.js';
import { buildDriveScene } from './scenes/DriveScene.js';
import { buildMenuScene } from './scenes/MenuScene.js';
import { MenuModel } from './ui/MenuModel.js';
import { MenuUI } from './ui/MenuUI.js';
import { applyGraphics } from './settings/applySettings.js';
import './ui/menu.css';

const errors = installErrorHandling();

async function boot() {
  window.__stage = 'main.js started';
  const canvas = document.getElementById('game-canvas');
  if (!document.createElement('canvas').getContext('webgl2')) {
    throw new Error('WebGL2 is not available in this browser. Please use a recent Chrome, Edge or Firefox with hardware acceleration enabled.');
  }
  const settings = new Settings();
  if (applyMobileDefaults(settings, currentDevice())) console.info('[Route12] phone detected: light graphics preset applied (change it in Settings)');
  window.__stage = 'loading physics (rapier wasm)';
  const game = await Game.create({ canvas, settings });
  window.__stage = 'physics ready, building scene';
  game.audio = new AudioEngine(settings); attachUiSounds(game.audio);
  const qs = new URLSearchParams(location.search);
  const mode = qs.get('scene') ?? 'menu';
  let menu = null;
  const scene = mode === 'menu' ? (() => {
    const bg = buildMenuScene(game);
    const model = new MenuModel({ engine: settings.get('gameplay.engine'), transmission: settings.get('gameplay.transmission'), settings, startHour: settings.get('gameplay.startHour'), weather: settings.get('gameplay.weather') });
    const ui = new MenuUI(document.getElementById('ui-root'), model, {
      onPage: (p) => bg.view(p),
      onLaunch: (m) => { settings.set('gameplay.engine', m.engine); settings.set('gameplay.transmission', m.transmission); settings.set('gameplay.startHour', m.startHour); settings.set('gameplay.weather', m.weather); setTimeout(() => { location.search = m.launchQuery(); }, 60); },
    });
    menu = { bg, model, ui, env: bg.env }; return menu;
  })()
    : mode === 'test' ? buildTestScene(game)
    : mode === 'viewer' ? buildViewerScene(game)
      : buildDriveScene(game, { engineId: qs.get('engine') ?? settings.get('gameplay.engine'), transmission: qs.get('trans') ?? settings.get('gameplay.transmission'), camera: qs.get('cam') ?? 'chase', hud: qs.get('hud') !== '0', startAir: parseFloat(qs.get('air') ?? '4.5'), startHour: qs.has('time') ? parseFloat(qs.get('time')) : settings.get('gameplay.startHour'), weather: qs.get('weather') ?? settings.get('gameplay.weather') });
  if (scene.env) { applyGraphics(game, scene.env); settings.onChange(() => applyGraphics(game, scene.env)); }
  game.addSystem({ render: function removeSplash() { document.getElementById('boot')?.remove(); this.render = () => {}; } });
  const adaptive = new AdaptiveResolution();
  game.adaptive = adaptive;
  game.addSystem({
    render: (alpha, dt) => {
      if (settings.get('graphics.adaptiveResolution')) {
        if (!game.paused && adaptive.push(dt)) { game.renderer.dynamicScale = adaptive.scale; game.renderer.resize(); }
      } else if (game.renderer.dynamicScale !== undefined && game.renderer.dynamicScale !== 1) { adaptive.reset(); game.renderer.dynamicScale = 1; game.renderer.resize(); }
    },
  });
  const overlay = new DebugOverlay(document.getElementById('ui-root'), game);
  if (mode === 'drive' || mode === 'menu') overlay.toggle(); // hidden by default while driving (F3 shows it)
  game.addSystem({
    render: () => {
      if (game.input.wasPressed('F3')) overlay.toggle();
      overlay.render();
    },
  });

  if (mode === 'test') {
    const cam = game.renderer.camera;
    let t = 0;
    game.addSystem({ render: (_a, dt) => { t += dt * 0.15; cam.position.set(Math.sin(t) * 12, 5, Math.cos(t) * 12); cam.lookAt(0, 1, 0); } });
  }

  window.__stage = 'running';
  game.start();
  // Exposed for automated verification only.
  window.__bussim = { game, settings, scene };
}

boot().catch((err) => {
  const el = document.getElementById('boot-err');
  if (el) { document.getElementById('boot-msg').textContent = 'The game could not start'; el.textContent += 'Stage: ' + window.__stage + '\n' + (err && (err.stack || err.message) || String(err)) + '\n' + navigator.userAgent + '\n'; }
  errors.fatal('Failed to start game', err);
});
