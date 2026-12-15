/** What the settings screen shows. Only settings that currently change something are listed here. */
export const SETTING_GROUPS = [
  { id: 'graphics', label: 'Graphics', rows: [
    { path: 'graphics.resolutionScale', label: 'Render resolution', type: 'slider', min: 0.5, max: 1.5, step: 0.05, fmt: 'pct', hint: 'Lower this first if the frame rate is poor.' },
    { path: 'graphics.adaptiveResolution', label: 'Automatic resolution', type: 'toggle', hint: 'Lowers the render resolution when the frame rate drops, raises it again when there is room.' },
    { path: 'graphics.shadowQuality', label: 'Shadows', type: 'select', options: ['off', 'low', 'medium', 'high'], hint: 'Resolution of the sun shadow map.' },
    { path: 'graphics.drawDistance', label: 'Draw distance', type: 'slider', min: 200, max: 1200, step: 50, fmt: 'm', hint: 'Where the haze fully hides the world.' },
    { path: 'graphics.weatherParticles', label: 'Rain and snow particles', type: 'select', options: ['low', 'medium', 'high'], hint: 'Number of drops and flakes.' },
    { path: 'graphics.antialiasing', label: 'Anti-aliasing', type: 'toggle', restart: true, hint: 'Takes effect after reloading the page.' },
  ] },
  { id: 'gameplay', label: 'Gameplay', rows: [
    { path: 'gameplay.steeringSensitivity', label: 'Steering speed', type: 'slider', min: 0.4, max: 2, step: 0.05, fmt: 'x', hint: 'How fast the keyboard turns the wheel.' },
    { path: 'gameplay.steeringAssist', label: 'Speed-sensitive steering', type: 'slider', min: 0, max: 1, step: 0.05, fmt: 'pct', hint: 'Reduces steering lock as speed rises.' },
    { path: 'gameplay.timeSpeed', label: 'Clock speed', type: 'select', options: [1, 10, 30, 60, 120], hint: '1× is real time; 60× turns a day into 24 minutes.' },
    { path: 'gameplay.weather', label: 'Weather', type: 'select', options: ['clear', 'cloudy', 'rain', 'storm', 'fog', 'snow', 'freezing'], hint: 'Changes smoothly. Key Y cycles it while driving.' },
    { path: 'gameplay.weatherBehavior', label: 'Weather changes', type: 'select', options: ['manual', 'dynamic'], hint: 'Dynamic: the weather drifts on its own (no snow or ice).' },
    { path: 'gameplay.touchControls', label: 'On-screen touch controls', type: 'select', options: ['auto', 'on', 'off'], hint: 'Auto shows them on touch screens.' },
    { path: 'gameplay.touchSize', label: 'Touch control size', type: 'slider', min: 0.7, max: 1.5, step: 0.05, fmt: 'pct' },
    { path: 'gameplay.drivingAssists', label: 'ABS and roll assist', type: 'toggle', hint: 'Anti-lock brakes and anti-rollover recovery.' },
  ] },
  { id: 'audio', label: 'Audio', rows: [
    { path: 'audio.master', label: 'Master volume', type: 'slider', min: 0, max: 1, step: 0.05, fmt: 'pct' },
    { path: 'audio.engine', label: 'Engine and drivetrain', type: 'slider', min: 0, max: 1, step: 0.05, fmt: 'pct' },
    { path: 'audio.environment', label: 'Road, wind, rain and ambience', type: 'slider', min: 0, max: 1, step: 0.05, fmt: 'pct' },
    { path: 'audio.interior', label: 'Cab sounds', type: 'slider', min: 0, max: 1, step: 0.05, fmt: 'pct', hint: 'Indicator relay, buzzers, compressor, wipers.' },
    { path: 'audio.effects', label: 'Horn, doors and air brakes', type: 'slider', min: 0, max: 1, step: 0.05, fmt: 'pct' },
  ] },
  { id: 'camera', label: 'Camera', rows: [
    { path: 'camera.fov', label: 'Cockpit field of view', type: 'slider', min: 40, max: 100, step: 1, fmt: 'deg', hint: 'Mouse wheel also zooms in the cockpit.' },
    { path: 'camera.mouseSensitivity', label: 'Mouse look sensitivity', type: 'slider', min: 0.3, max: 3, step: 0.05, fmt: 'x' },
  ] },
];

export const ALL_ROWS = SETTING_GROUPS.flatMap((g) => g.rows);

export function formatSetting(row, v) {
  switch (row.fmt) {
    case 'pct': return `${Math.round(v * 100)} %`;
    case 'm': return `${Math.round(v)} m`;
    case 'x': return `${v.toFixed(2)}×`;
    case 'deg': return `${Math.round(v)}°`;
    default: return String(v);
  }
}

/** Clamp/snap a UI value to what the row allows. */
export function sanitizeSetting(row, v) {
  if (row.type === 'toggle') return !!v;
  if (row.type === 'select') return row.options.includes(v) ? v : row.options[0];
  const n = Math.min(row.max, Math.max(row.min, Number(v)));
  const snapped = Math.round((n - row.min) / row.step) * row.step + row.min;
  return Math.min(row.max, +snapped.toFixed(4));
}
