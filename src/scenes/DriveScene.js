import * as THREE from 'three';
import { Environment } from '../world/Environment.js';
import { buildRegion } from '../world/Region.js';
import { Autopilot, AP_MODES } from '../vehicle/Autopilot.js';
import { createBusModel } from '../bus/BusModel.js';
import { createCockpit } from '../bus/Cockpit.js';
import { Powertrain } from '../vehicle/Powertrain.js';
import { Vehicle } from '../vehicle/Vehicle.js';
import { BusControls } from '../vehicle/BusControls.js';
import { DriverInput } from '../input/DriverInput.js';
import { CameraRig, CAMERA_MODES } from '../camera/CameraRig.js';
import { DriveHud } from '../ui/DriveHud.js';
import { MapView } from '../ui/MapView.js';
import { Interaction } from '../cockpit/Interaction.js';
import { LIGHT_MODES, WIPER_MODES } from '../vehicle/BusControls.js';
import { DayClock, formatClock } from '../world/TimeOfDay.js';
import { TouchControls } from '../input/TouchControls.js';
import { currentDevice, resolveTouchControls } from '../core/Device.js';
import { tuneShadowCasters, DetailLOD } from '../rendering/Budget.js';
import { BusAudio } from '../audio/BusAudio.js';
import { WeatherModel, WEATHER_IDS } from '../world/WeatherModel.js';
import { Precipitation } from '../world/Precipitation.js';
import { WindscreenFX } from '../ui/WindscreenFX.js';
import { fogFor } from '../settings/applySettings.js';
import { PauseMenu } from '../ui/PauseMenu.js';
import { gameplayConfig } from '../settings/applySettings.js';
import { TUNING } from '../bus/BusSpec.js';
import { WHEEL_IDS } from '../bus/BusSpec.js';

/** The playable scene: town + bus + driver controls. */
export function buildDriveScene(game, { engineId = 'standard', transmission = 'automatic', camera = 'chase', hud = true, startAir = 4.5, startHour = 8, weather: weatherId = 'clear' } = {}) {
  const { renderer, physics } = game;
  const env = new Environment(renderer);
  const town = buildRegion(renderer.scene, physics);

  const model = createBusModel();
  renderer.scene.add(model.root);

  const pt = new Powertrain({ engineId, transmissionMode: transmission, ambient: 12, startAir });
  const vehicle = new Vehicle({ physics, powertrain: pt, surfaceAt: town.surfaceAt, position: { x: town.spawn.x, y: town.spawn.y, z: town.spawn.z }, heading: town.spawn.heading });
  const cockpit = createCockpit(model.materials, { redlineRpm: pt.spec.maxRpm });
  model.body.add(cockpit.group);
  cockpit.group.traverse((o) => o.layers.set(1)); // cockpit = layer 1, drawn at full resolution by the renderer's split pass
  cockpit.cabLight.layers.mask = 3;
  const shadowStats = tuneShadowCasters(model.root);
  const detailLOD = new DetailLOD(cockpit.group);
  const controls = new BusControls({ powertrain: pt, vehicle, model });
  controls.passengerRequests = true;
  let odo = 0;
  const driver = new DriverInput(game.input);
  const cam = new CameraRig(renderer.camera, renderer.canvas);
  cam.set(camera);
  const hudUi = hud ? new DriveHud(document.getElementById('ui-root')) : null;
  const events = [];
  const uiRoot = document.getElementById('ui-root');
  const map = new MapView(uiRoot, town.mapData, { getRoute: () => (autopilot?.active && autopilot.path ? autopilot.path.routeXZ : null) });
  // Autopilot: drives to the map waypoint (see src/vehicle/Autopilot.js)
  const autopilot = new Autopilot({ vehicle, pt, controls, town: town.net, getWaypoint: () => map.waypoint, say: (t) => controls.say(t) });
  const toggleAutopilot = () => {
    if (autopilot.active) { autopilot.disengage('Autopilot off'); return; }
    const r = autopilot.engage();
    controls.say(r.ok ? `Autopilot on: ${autopilot.mode.label} (hands and feet free; any pedal or steering takes over)` : r.reason);
  };
  const cycleApMode = () => { const m = autopilot.cycleMode(); controls.say(`Autopilot mode: ${m.label}`); };
  const apText = () => (autopilot.active ? `${autopilot.mode.id === 'max' ? 'MAX' : autopilot.mode.label.toUpperCase()} ${Math.max(0, Math.round(autopilot.info.remaining))} m` : null);

  const pos = new THREE.Vector3(), quat = new THREE.Quaternion();
  const refuel = () => { pt.engine.fuel = pt.engine.tank; };
  const state = { time: 0, hudVisible: true, brakeLit: false };
  const clock = new DayClock(startHour, game.settings.get('gameplay.timeSpeed'));
  let cabLightOn = false, skyT = 1;
  const weather = new WeatherModel(weatherId); weather.hours = startHour;
  weather.setDynamic(game.settings.get('gameplay.weatherBehavior') === 'dynamic');
  const precip = new Precipitation(game.renderer.scene, { low: 0.35, medium: 0.7, high: 1 }[game.settings.get('graphics.weatherParticles')] ?? 1);
  const applyTime = () => {
    const sp = clock.sun; env.cloud = weather.cloud; env.flash = weather.flash;
    env.setSunCompass(sp.elevation, sp.azimuth); town.setNight(env.lampLevel);
    town.setWeather(weather.wetness, weather.snowCover);
    game.renderer.weatherFog = weather.fog;
    const fg = game.renderer.scene.fog, f = fogFor(game.settings.get('graphics.drawDistance'), weather.fog); fg.near = f.near; fg.far = f.far;
    vehicle.gripScale = weather.gripScale;
  };

  const tryGear = (sel) => {
    const r = pt.selectGear(sel, { speed: vehicle.speed, brake: driver.brake });
    if (!r.ok) controls.say(r.reason === 'brake' ? 'Press the brake to leave P' : r.reason === 'speed' ? 'Stop the bus first' : 'Not possible');
    else controls.say(`Selector ${sel}`);
  };

  // ---- Clickable cockpit controls (physical switches bound to the simulation) ------------------------------
  let uiHorn = false;
  const onOff = (b) => (b ? 'on' : 'off');
  const B = (id, spec) => cockpit.bind(id, spec);
  B('ign', { get: () => (pt.engine.ignition ? 1 : 0),
    press: () => { controls.cancelStart(); pt.setIgnition(!pt.engine.ignition); controls.say(pt.engine.ignition ? 'Ignition on – self-test' : 'Ignition off'); },
    tooltip: () => `Ignition: ${onOff(pt.engine.ignition)} (click to switch)` });
  B('start', { get: () => pt.engine.starter, led: () => pt.engine.state === 'running',
    press: () => { controls.cancelStart(); if (!pt.engine.ignition) controls.say('Switch the ignition on first'); else if (pt.engine.state === 'running') controls.say('Engine already running'); else pt.setStarter(true); },
    release: () => pt.setStarter(false), tooltip: () => 'Starter (hold until the engine fires)' });
  B('lights', { get: () => controls.lightMode, press: () => controls.cycleLights(), tooltip: () => `Lights: ${LIGHT_MODES[controls.lightMode]}` });
  B('high', { get: () => controls.high, led: () => controls.high, press: () => controls.toggleHigh(), tooltip: () => `High beam: ${onOff(controls.high)} (needs low beam)` });
  B('wipers', { get: () => controls.wiperMode !== 0, led: () => controls.wiperMode !== 0, press: () => controls.cycleWipers(), tooltip: () => `Wipers: ${WIPER_MODES[controls.wiperMode]} (click to change)` });
  B('hazard', { get: () => controls.hazard, led: () => controls.hazard, press: () => controls.toggleHazard(), tooltip: () => `Hazard lights: ${onOff(controls.hazard)}` });
  B('indL', { get: () => controls.indicator === 'left', led: () => controls.indicator === 'left', press: () => controls.setIndicator('left'), tooltip: () => `Left indicator: ${onOff(controls.indicator === 'left')}` });
  B('indR', { get: () => controls.indicator === 'right', led: () => controls.indicator === 'right', press: () => controls.setIndicator('right'), tooltip: () => `Right indicator: ${onOff(controls.indicator === 'right')}` });
  B('doorF', { get: () => controls.doorTarget.front > 0, led: () => controls.doorLedOn('front'), press: () => controls.toggleDoor('front'), tooltip: () => `Front door ${controls.doorTarget.front ? 'open' : 'closed'} (click to toggle)` });
  B('doorR', { get: () => controls.doorTarget.rear > 0, led: () => controls.doorLedOn('rear'), press: () => controls.toggleDoor('rear'), tooltip: () => `Rear door ${controls.doorTarget.rear ? 'open' : 'closed'} (click to toggle)` });
  B('shUp', { get: () => false, press: () => { if (pt.trans.mode === 'manual') pt.trans.shiftUp(); else controls.say('Manual transmission mode only'); }, tooltip: () => 'Upshift (manual mode)' });
  B('shDn', { get: () => false, press: () => { if (pt.trans.mode === 'manual') pt.trans.shiftDown(); else controls.say('Manual transmission mode only'); }, tooltip: () => 'Downshift (manual mode)' });
  for (const sel of ['P', 'R', 'N', 'D']) B(`gear${sel}`, { get: () => pt.trans.selector === sel, led: () => pt.trans.selector === sel, press: () => tryGear(sel), tooltip: () => `Selector ${sel}${pt.trans.selector === sel ? ' (selected)' : ''}` });
  B('sun', { get: () => cabLightOn, led: () => cabLightOn, press: () => { cabLightOn = !cabLightOn; controls.say(`Cab light ${onOff(cabLightOn)}`); }, tooltip: () => `Cab light: ${onOff(cabLightOn)}` });
  B('ap', { get: () => autopilot.active, led: () => autopilot.active, press: toggleAutopilot, tooltip: () => `Autopilot: ${onOff(autopilot.active)} (U) - drives to the map waypoint` });
  B('apMode', { get: () => autopilot.active, led: () => autopilot.active, press: cycleApMode, tooltip: () => `Autopilot mode: ${autopilot.mode.label} (V)` });
  B('park', { get: () => controls.parking, press: () => controls.toggleParking(), tooltip: () => `Parking brake: ${controls.parking ? 'applied (lever up)' : 'released'} (click to toggle)` });
  const hornCtl = { hits: [cockpit.hornPad], hover: false, pressed: false, def: { label: 'Horn', press: () => { uiHorn = true; }, release: () => { uiHorn = false; }, tooltip: () => 'Horn (hold)' } };
  cockpit.hornPad.userData.control = hornCtl;
  const allControls = [...cockpit.controls, hornCtl];
  const interaction = new Interaction({ camera: renderer.camera, canvas: renderer.canvas, root: uiRoot, getControls: () => allControls, onPress: () => game.audio?.click('interior', 0.4), enabled: () => cam.mode === 'cockpit' && !map.fullOpen && !game.paused });
  cam.dragFilter = () => !game.paused && !interaction.hovered;
  const applyCfg = () => {
    const g = gameplayConfig(game.settings);
    vehicle.cfg = { steerRateScale: g.steerRateScale, steerAssistK: g.steerAssistK };
    vehicle.assist.abs = g.assists; vehicle.assist.rollAssist = g.assists;
    cam.configure({ fov: game.settings.get('camera.fov'), mouse: game.settings.get('camera.mouseSensitivity') });
  };
  let lastWeatherSetting = game.settings.get('gameplay.weather');
  const syncWeatherSetting = () => {
    const id = game.settings.get('gameplay.weather'); if (id !== lastWeatherSetting) { lastWeatherSetting = id; weather.set(id); }
    weather.setDynamic(game.settings.get('gameplay.weatherBehavior') === 'dynamic');
    precip.setQuality({ low: 0.35, medium: 0.7, high: 1 }[game.settings.get('graphics.weatherParticles')] ?? 1);
  };
  applyCfg(); game.settings.onChange(() => { applyCfg(); clock.scale = game.settings.get('gameplay.timeSpeed'); syncWeatherSetting(); });
  applyTime();
  const fx = new WindscreenFX(uiRoot, { panes: model.windscreen, wipers: model.wipers.list, camera: game.renderer.camera });
  const busAudio = game.audio ? new BusAudio(game.audio, { spec: pt.spec, cylinders: pt.spec.cylinders }) : null;
  const dev = currentDevice();
  const touch = resolveTouchControls(game.settings.get('gameplay.touchControls'), dev.touchDevice, new URLSearchParams(location.search).get('touch'))
    ? new TouchControls(uiRoot, driver, { size: game.settings.get('gameplay.touchSize') }) : null;
  if (touch && hudUi?.visible) hudUi.toggle(); // the telemetry text would sit under the steering wheel
  if (touch) { game.touch = touch; game.settings.onChange((path) => { if (path === 'gameplay.touchSize') touch.setSize(game.settings.get('gameplay.touchSize')); }); }
  const pause = new PauseMenu(uiRoot, { game, canOpen: () => !map.fullOpen,
    onRestart: () => location.reload(), onQuit: () => { location.href = location.pathname; } });
  let navT = 0;

  game.addSystem({
    update(dt) {
      state.time += dt;
      odo += Math.abs(vehicle.speed) * dt / 1000;
      driver.update(dt);
      controls.update(dt);
      let drive = { throttle: driver.throttle, brake: driver.brake, steer: driver.steer };
      if (autopilot.active) {
        // any deliberate driver input takes over at once
        if (driver.brake > 0.15 || driver.throttle > 0.15 || Math.abs(driver.steer) > 0.25 || controls.anyDoorOpen) autopilot.disengage('Autopilot off: driver took over');
        else drive = autopilot.update(dt);
      }
      if (autopilot.state === 'arrived') { // stopped at the destination: hold the bus, then hand back
        if (autopilot.events.length) { autopilot.events.length = 0; controls.parking = true; }
      }
      vehicle.setInput(drive);
      vehicle.update(dt);
    },
    postStep() { vehicle.capture(); },
    render(alpha, dt) {
      if (game.paused) { busAudio?.update(dt, { paused: true }); touch?.releaseAll(); interaction.update(); return; }
      const inp = game.input;
      const k = driver.keys;
      // --- edge-triggered commands (once per frame)
      if (driver.pressed('engine')) controls.toggleEngine();
      if (driver.pressed('parking')) controls.toggleParking();
      if (driver.pressed('gearD')) tryGear('D');
      if (driver.pressed('gearR')) tryGear('R');
      if (driver.pressed('gearN')) tryGear('N');
      if (driver.pressed('gearP')) tryGear('P');
      if (driver.pressed('shiftUp')) pt.trans.shiftUp();
      if (driver.pressed('shiftDown')) pt.trans.shiftDown(pt.turbineRpm);
      if (driver.pressed('lights')) controls.cycleLights();
      if (driver.pressed('highBeam')) controls.toggleHigh();
      if (driver.pressed('indLeft')) controls.setIndicator('left');
      if (driver.pressed('indRight')) controls.setIndicator('right');
      if (driver.pressed('hazard')) controls.toggleHazard();
      if (driver.pressed('wipers')) controls.cycleWipers();
      if (driver.pressed('doorFront')) controls.toggleDoor('front');
      if (driver.pressed('doorRear')) controls.toggleDoor('rear');
      if (driver.pressed('camera')) { controls.say(`Camera: ${cam.cycle()}`); }
      if (driver.pressed('recover')) { vehicle.recover(town.spawn.x, town.spawn.z, town.spawn.heading, town.spawn.y); controls.say('Bus repositioned'); }
      if (inp.wasPressed('F2')) hudUi?.toggle();
      controls.horn = driver.held('horn') || uiHorn;
      if (driver.pressed('map')) map.toggleFull();
      if (inp.wasPressed('Escape') && map.fullOpen) map.toggleFull(false);
      if (inp.wasPressed('KeyY')) { const id = weather.cycle(); lastWeatherSetting = id; game.settings.set('gameplay.weather', id); controls.say(`Weather: ${weather.label}`); }
      if (inp.wasPressed('KeyU')) toggleAutopilot();
      if (inp.wasPressed('KeyV')) cycleApMode();
      if (inp.wasPressed('KeyJ')) controls.say(`Minimap ${map.toggleMini() ? 'on' : 'off'}`);
      for (const [code, name] of [['Digit1', 'forward'], ['Digit2', 'cluster'], ['Digit3', 'panel'], ['Digit4', 'nav'], ['Digit5', 'wheel'], ['Digit6', 'side']]) if (inp.wasPressed(code)) cam.lookPreset(name);

      // --- visuals
      vehicle.interpolatedPose(alpha, pos, quat);
      model.root.position.copy(pos);
      model.root.quaternion.copy(quat);
      for (const id of WHEEL_IDS) {
        const w = vehicle.wheels[id], vis = model.wheels[id];
        vis.spin.rotation.x = w.spin;
        vis.steer.position.y = TUNING.mountHeight - w.L;
        vis.steer.rotation.y = w.steer;
      }
      const braking = (autopilot.active ? autopilot.out.brake : driver.brake) > 0.05 || pt.air.parkingApplied && false;
      renderer.setDashQuality(cam.mode === 'cockpit');
      model.lights.day = env.lighting.day; // lamps and beams are driven harder in daylight so they stay visible
      controls.applyToModel({ brakeLit: braking, reversing: pt.trans.selector === 'R' && pt.engine.ignition });
      const ls = controls.model.lights.state;
      clock.tick(dt); weather.update(dt, clock.hours); skyT += dt; if (skyT > 0.1) { skyT = 0; applyTime(); }
      detailLOD.update(renderer.camera.position, cam.mode === 'cockpit');
      if (touch) {
        const ls0 = controls.model.lights.state;
        touch.update(dt, { engineOn: pt.engine.ignition, parking: pt.air.parkingApplied, hazard: controls.hazard, indLeft: ls0.indL && controls._blinkOn, indRight: ls0.indR && controls._blinkOn, lights: ls0.position || ls0.low, high: ls0.high, wipers: controls.wiperMode > 0, doorFront: controls.doorTarget.front > 0, doorRear: controls.doorTarget.rear > 0, selector: pt.trans.selector, autopilot: autopilot.active });
      }
      if (busAudio) {
        const p0 = vehicle.body.translation();
        busAudio.update(dt, { snap: pt.snapshot(), pt, controls, vehicle, weather, camInterior: cam.mode === 'cockpit', surface: town.surfaceAt(p0.x, p0.z), dayLight: env.lighting.day, paused: false });
        if (game.audio.locked && !state.audioHint && state.time > 1.5) { state.audioHint = true; controls.say('Click or press a key to enable sound'); }
      }
      // the cab light runs from the battery (works with the ignition off) and is boosted in daylight so it is plainly visible
      cockpit.cabLight.intensity = cabLightOn ? 4.5 * (1 + 1.4 * env.lighting.day) : 0;
      cockpit.cabLampMat.emissiveIntensity = cabLightOn ? 3.2 : 0;
      cockpit.update(dt, pt.snapshot(), {
        kmh: vehicle.state.kmh, high: ls.high, blinkOn: controls._blinkOn, indLeft: ls.indL, indRight: ls.indR, doorsOpen: controls.anyDoorOpen, doorFront: controls.doorLedOn('front'), doorRear: controls.doorLedOn('rear'),
        absActive: vehicle.state.absActive, clock: clock.format(), odo,
        steeringWheel: vehicle.steeringWheel, throttle: autopilot.active ? autopilot.out.throttle : driver.throttle, brake: autopilot.active ? autopilot.out.brake : driver.brake, autoText: apText(), night: ls.position || ls.low || env.lighting.day < 0.35,
      });
      model.root.updateMatrixWorld(true);

      const freeIn = cam.mode === 'free' ? {
        fwd: (inp.isDown('KeyW') ? 1 : 0) - (inp.isDown('KeyS') ? 1 : 0), right: (inp.isDown('KeyD') ? 1 : 0) - (inp.isDown('KeyA') ? 1 : 0),
        up: (inp.isDown('KeyE') ? 1 : 0) - (inp.isDown('KeyQ') ? 1 : 0), fast: inp.isDown('ShiftLeft'),
      } : null;
      driver.locked = cam.mode === 'free'; // WASD flies the free camera instead of driving
      cam.update(pos, quat, vehicle.speed, dt, freeIn);
      renderer.camera.updateMatrixWorld(true);
      // Rain particles and windscreen drops follow the camera, so they must use THIS frame's camera pose (updating them before the
      // camera moved made them lag one frame and jitter back and forth whenever the frame time varied).
      precip.update(dt, game.renderer.camera, { rain: weather.rain, snow: weather.snow, wind: weather.wind, light: Math.max(env.lighting.day, 0.25) });
      fx.update(dt, { rain: weather.rain, snow: weather.snow, speed: Math.abs(vehicle.speed), visible: cam.mode === 'cockpit', wiperActive: controls._wiperPhase > 0 });
      interaction.update();
      map.update(dt, { x: pos.x, z: pos.z, heading: vehicle.state.yaw, kmh: vehicle.state.kmh });
      navT += dt;
      if (navT > 0.2) { navT = 0; map.drawNav(cockpit.nav.g, cockpit.nav.w, cockpit.nav.h); cockpit.nav.tex.needsUpdate = true; }
      cockpit.nav.mat.emissiveIntensity = pt.engine.ignition ? 1.0 : 0;
      env.follow(pos);
      town.state.drawDistance = fogFor(game.settings.get('graphics.drawDistance'), weather.fog).far; town.update(pos.x, pos.z, 1);
      hudUi?.render({ pt: pt.snapshot(), veh: vehicle, input: driver, camera: cam, message: controls.message, messageT: controls.messageT });
    },
  });

  return { autopilot, busAudio, shadowStats, detailLOD, env, town, model, cockpit, interaction, pause, clock, weather, precip, fx, map, pt, vehicle, controls, driver, cam, refuel, tryGear, CAMERA_MODES };
}
