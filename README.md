<p align="center"><img src="public/icon.svg" width="120" alt="Route 12 icon" /></p>

# Route 12

A city bus driving simulator that runs in the browser (Three.js, Rapier.js, Web Audio). Play it: <https://kuba9284.github.io/route12/>

**Status: beta 0.1.** Drivable low-floor city bus with a working cockpit, three diesel engines (heavy flywheel), automatic or manual gearbox,
pneumatics, weather, procedural audio and a phone mode. AI traffic and pedestrians are not in yet.

## Requirements
- Node.js 18+ and npm
- A recent Chrome, Edge or Firefox with WebGL2 (hardware acceleration enabled)

## Install and run
```bash
npm install
npm run dev        # http://127.0.0.1:5173
npm test           # unit tests (fixed-step loop, settings persistence)
npm run build      # production build into dist/
```

## Menu (milestone 35%)

Opening the page shows the main menu over a 3D showroom view of the bus. **Drive** opens vehicle setup: pick one of three diesel engines
(cards show displacement, idle/max rpm, peak power and torque, and the torque/power curves from the same data the simulation uses)
and automatic or manual transmission, then **Start driving**. The choice is remembered in the saved settings. Keys: arrows,
`T` toggles transmission, `Enter` starts, `Esc` goes back. **Controls** lists the keys. **Settings** opens the settings screen (see below).
Starting a drive reloads the page with `?scene=drive&engine=…&trans=…` (a simple, leak-free way to switch scenes; a quit-to-menu entry will do the same).

## Engine and sound
The engine has a heavy flywheel: in neutral it takes about 1.5 s to rev from idle to 2000 rpm and several seconds to fall back, and the revs
sink gradually through a gear change instead of dropping at once. The engine sound is synthesised per cylinder (combustion pulses with a slightly
different strength per cylinder, block/exhaust resonances, diesel knock, intake noise) in an AudioWorklet (`src/audio/EngineSynth.js`);
browsers without worklets fall back to a simpler oscillator voice.

## Current controls
| Key | Action |
|-----|--------|
| F3  | Toggle debug overlay |

Planned bindings (W/S/A/D, Space, E, F, ...) follow the spec and arrive with the vehicle milestones.

## Project layout
```
src/
  core/        FixedStepLoop (pure, tested), Game orchestrator, EventBus, error reporting
  physics/     Rapier wrapper, pose interpolation for rendering
  rendering/   Three.js renderer, scene, camera
  input/       Keyboard state
  settings/    Defaults, validation, localStorage persistence
  ui/          Base CSS, debug overlay
  scenes/      Milestone test scene
tests/         node:test unit tests
docs/screenshots/  Milestone verification screenshots
```

## Architecture notes
- Simulation runs at a fixed 120 Hz step; rendering interpolates between the previous and current physics pose (`alpha`), so physics is independent of frame rate.
- Frame time is clamped (0.25 s) and sub-steps capped (10) to avoid a spiral of death.
- Settings are validated against defaults on load; unknown keys and wrong types are ignored.

## Driving (milestone 20%)

`npm run dev`, then open `http://127.0.0.1:5173/` (the default scene is the drive scene).
Query options: `?engine=small|standard|powerful`, `?trans=automatic|manual`, `?cam=cockpit|chase|front|rear|side|free`, `?air=<bar>` (start air pressure, default 4.5), `?hud=0`, `?scene=viewer|test`.

Cold start: **F** (ignition, dash self-test, auto-crank) → hold **S** and press **G** (Drive) → **Space** releases the parking brake (the spring brake only lets go once the air tank has built pressure, watch the HUD) → **W** to accelerate.

| Key | Action | Key | Action |
|---|---|---|---|
| W / S | throttle / brake | A / D | steer |
| Space | parking brake | F | engine start / stop |
| G / R / N / P | Drive / Reverse / Neutral / Park | ↑ / ↓ | shift up / down (manual) |
| C | cycle camera | H | horn |
| L | lights (off / position / low) | B | high beam |
| Q / Z | indicators | X | hazards |
| I | wipers (off/int/slow/fast) | O / K | front / rear door |
| Backspace | reposition bus | F2 / F3 | telemetry / debug overlay |

Mouse drag looks around (cockpit) or orbits (chase); double click recentres. Free camera: WASD + Q/E + Shift, mouse look.

## Cockpit, instruments and map (milestones 25–30%)

The cab follows a modern low-floor city-bus layout: recessed cluster (analogue speedometer 0–120 km/h, tachometer with
per-engine redline, air-pressure, fuel and coolant dials, colour display, warning-lamp strip), rotary light switch,
left and right switch blocks, D/N/R/P keys, hazard button, two round door buttons, left side console with parking lever,
4-spoke steering wheel with horn pad, and a navigation tablet.

* **Mouse**: in the cockpit camera hover any switch (tooltip) and click it. Click and hold the START key, click the wheel hub for the horn.
  Switches without simulation behind them say "(not connected in this version)" in their tooltip.
* **Look presets**: `1` forward, `2` cluster, `3` right-hand switches, `4` navigation tablet, `5` steering wheel, `6` left console.
* **World**: a 4.8 × 4.8 km region – a 7×7 city grid with ring-road roundabouts, suburbs, four villages, a river with bridges, a lake, forests and fields, rural roads, the DK 12 link and the A12 dual-carriageway highway with a diamond interchange over/under-pass. Tiles stream in around the bus (draw distance setting applies). Speed limits are posted on signs; the autopilot follows them.
* **Map**: `M` full map (whole region: land use, hill shading, road types, names, route line) (drag = pan, wheel = zoom, click = set destination, right-click = clear, `Esc`/`M` = close), `J` minimap on/off.
* **Autopilot**: set a destination on the map, start the engine, close the doors, then press `U` (or the AP button on the dash / AUTO in the phone MORE panel). `V` cycles the mode: Grandma, Relaxed, Normal, Sport, Max Verstappen. It plans a lane route over the road grid, computes the fastest speed profile inside the mode's limits (lateral and longitudinal acceleration, engine, brakes), steers with feed-forward plus feedback and stops with the bus centre on the destination. Touching the pedals or the wheel takes over at once.

## Settings and pause menu (milestone 40%)

* **Settings** (main menu or pause menu) – graphics: render resolution, shadow quality (off/low/medium/high), draw distance, anti-aliasing (needs a reload);
  gameplay: steering speed, speed-sensitive steering, ABS and roll assist; camera: cockpit field of view, mouse look sensitivity.
  Changes apply immediately, are saved in the browser (localStorage) and can be reset to defaults. Only options that currently do something are listed.
* **Pause** – `Esc` while driving freezes the simulation (the map's `Esc` still just closes the map). Resume, Settings, Controls, Restart drive (reload), Quit to menu.
  The game also pauses automatically when the tab is hidden.

## Time of day (milestone 45%)

A 24 h clock drives the sun (central-Europe latitude, late-September date: about 12 h days), sky, fog, hemisphere/moon light, stars,
glowing street lamps with light pools, and lit/dark building windows. The cluster display shows the game clock. Pick **Morning / Noon / Dusk / Night**
in vehicle setup (or `?time=HOUR`, e.g. `?scene=drive&time=17.5`), and set **Clock speed** (1× real time … 120×) in Settings.
The "interior lighting" button on the dash switches a small cab light; headlights are switched with `L` as before (engine/battery on).

## Weather (milestone 50%)
Seven conditions: clear, cloudy, rain, storm, fog, snow, freezing rain. Pick one in the vehicle setup of the main menu, in
Settings → Gameplay (also *Weather behaviour*: manual or dynamic), or press **Y** while driving to cycle through them.
- Dynamic mode runs a slow random chain between clear / cloudy / rain / storm / fog (snow and ice are not generated
  automatically because the fixed date is late September).
- Overcast dims the sun and sky, fog pulls in the draw distance, storms add lightning flashes, roads and pavements get
  darker and shinier when wet and white when snow settles (it settles below ~1.5 °C and melts above).
- The grip multiplier follows the surface: dry 1.0, wet 0.62, snow 0.3, ice 0.12 (stopping from 50 km/h: ~13 / 17 / 32 / 95 m).
- Rain streaks and snowflakes surround the camera (Settings → Graphics → *Weather particles* low / medium / high).
- In the cockpit view raindrops collect on the windscreen and slide down; the wipers (key **I**, ignition on) clear
  the area their blades actually sweep.
Limitations: no puddles or road spray, no rain sound yet (audio comes later), the temperature is not shown on the cluster yet.

## Audio (milestone 55%)
All sound is synthesised in the browser with Web Audio (no audio files). Browsers keep sound off until the first click or
key press, so the game shows "Click or press a key to enable sound" if needed.
- Engine: a diesel-style harmonic oscillator at the real firing frequency (rpm/60 x cylinders/2), a half-order "lope",
  a combustion noise layer, turbo whine, starter motor, spin-down after shut-down, gearbox whine.
- Road: tyre roar, low rumble, wet-road hiss, snow muffling, squeal when the tyres slip, ABS pulsing, wind.
- Weather: rain on the body and roof (muffled in the cab), thunder after each lightning flash, birds on fair days.
- Cab: indicator relay tick-tock, wiper thumps, air compressor, low-air buzzer, switch clicks, rejected-gear buzzer.
- Effects: horn (two-tone), door hiss and thump, parking brake, brake release, gear shifts.
- Sound is muffled inside the cab (cockpit camera) and opens up when the front door is open or the camera is outside.
- Settings -> Audio: master, engine, environment, cab and effects faders. The pause menu silences the simulation sounds.
Limitations: all sounds are synthetic and tuned by numbers, not by ear; there are no collision or suspension sounds and no
passing traffic (no traffic yet).

## Phone mode (milestone 60%)
On touch screens (or with `?touch=1`, or Settings -> Gameplay -> On-screen touch controls = on) the game shows touch controls:
a steering wheel you turn with one finger (it springs back to centre), analog brake and gas pedals (touch higher on the
pedal for more), gear buttons P R N D, quick buttons for engine, parking brake, horn and indicators, and a MORE panel with
lights, high beam, hazards, wipers, doors, reposition and weather. Top left: pause, camera and map. Drag on the view to look
around, pinch to zoom, FULL for full screen. Every finger is tracked on its own, so steering, gas and a button work together.
Buttons send the same key events as the keyboard, so the keyboard still works alongside.
- First run on a phone-sized screen applies a light graphics preset once (65 % resolution, low shadows, 350 m draw distance,
  low particles). Your later changes are never overwritten.
- Portrait shows a "rotate your phone" screen while driving; the menus fit short landscape screens and portrait.
- Settings: touch controls auto/on/off and a size slider (70-150 %).
Limitations: tested with an emulated phone in desktop Chrome, not on real hardware; no tilt steering; the cockpit switches
can be tapped but are small on a phone, so the buttons are the reliable route.

## Performance (milestone 65%)
Measured with the debug overlay logic in a software-rendered headless browser (relative numbers only; no real GPU was available):
- Draw calls in the chase view fell from 559 to 367 and shadow-casting meshes from 256 to 138. Tiny parts and the whole cockpit
  no longer cast sun shadows, and the ~150 tiny cockpit parts (buttons, LEDs) are switched off when the camera is more than 7 m
  from the bus (always shown with the cockpit camera). The picture looks the same.
- Settings -> Graphics -> *Automatic resolution* lowers the render scale (down to 50 %) when frames take over 30 ms and raises it
  slowly when there is room. It is on by default on phones, off on desktop. F3 shows draw calls, triangles and the current scale.
- The lighting environment map is rebuilt at most every 1.5 s when the clock runs fast (it used to rebuild every 1.5 degrees of sun).
- Unheard audio events are discarded so nothing piles up. A 5-minute soak run (engine, driving, dynamic weather, fast clock)
  stayed flat: 29-38 MB JS heap, 372-378 geometries, 11 textures, 20 shader programs.
- Production build: `npm run build` -> three chunks (app 181 kB, three 525 kB, physics 2 MB; about 960 kB gzip in total).

## Beta 0.1 - running it
    npm install
    npm run dev          # http://127.0.0.1:5173
    npm run build && npm run preview   # production build on http://127.0.0.1:4173
    npm test             # 112 unit tests
Open it, press Enter or click *Drive*, pick engine, transmission, time and weather, then *Start driving*.
In the bus: F starts the engine (wait for the self-test), G selects drive, Space releases the parking brake, W accelerates.

### Known limitations of this beta
- No AI traffic, pedestrians or larger city yet (one test district with a ring road).
- Sounds are synthesised and tuned by numbers; nobody has judged them by ear yet.
- Performance has only been measured relative to itself on a software renderer, never on a real GPU or phone.
- Phone mode is tested with emulated touch only. No tilt steering.
- Some cockpit switches are decorative ("not connected in this version"); mirrors cannot be adjusted.
- The date is fixed (late September), so there are no seasons; street lamps glow but are not light sources.
- No collision sounds; kerbs do not stop the bus; the automatic gearbox shifting is not fully tuned.

## GitHub Pages
The game is a static site, so it runs on GitHub Pages. `vite.config.js` uses `base: './'` (relative paths), which works from
`https://<user>.github.io/<repo>/`, and `.github/workflows/pages.yml` tests, builds and deploys on every push to `main`.
One-time setup in the repository: **Settings -> Pages -> Build and deployment -> Source: GitHub Actions**.
After the first run the game is at https://kuba9284.github.io/route12/ (the run's *deploy* step prints the address too).
Pages is served over HTTPS, which browsers need for full screen and sound, and the game works from a phone browser there.
