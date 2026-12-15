/** Temporary development telemetry (replaced by the cockpit dashboard in the next milestone). Toggle with F2. */
export class DriveHud {
  constructor(root) {
    this.el = document.createElement('pre');
    this.el.id = 'drive-hud';
    Object.assign(this.el.style, {
      position: 'fixed', left: '12px', bottom: '12px', margin: 0, padding: '10px 12px', font: '12px/1.45 ui-monospace,Consolas,monospace',
      color: '#cfe8cf', background: 'rgba(8,10,12,0.72)', border: '1px solid #2c3a2c', borderRadius: '4px', pointerEvents: 'none', whiteSpace: 'pre', zIndex: 5,
    });
    this.msg = document.createElement('div');
    Object.assign(this.msg.style, {
      position: 'fixed', left: '50%', top: '14%', transform: 'translateX(-50%)', font: '600 18px system-ui,sans-serif', color: '#f3f0e6',
      background: 'rgba(8,10,12,0.7)', padding: '6px 16px', borderRadius: '4px', opacity: 0, transition: 'opacity .25s', pointerEvents: 'none', zIndex: 5,
    });
    root.append(this.el, this.msg);
    this.visible = true;
  }
  toggle() { this.visible = !this.visible; this.el.style.display = this.visible ? '' : 'none'; }
  render(s) {
    const p = s.pt, v = s.veh;
    const f = (x, d = 0) => x.toFixed(d);
    if (this.visible) {
      this.el.textContent =
`${f(v.state.kmh).padStart(3)} km/h   gear ${p.gearLabel}  [${p.selector}] ${p.mode}
engine ${p.engineState}${p.ignition ? '' : ' (ign off)'}  ${f(p.rpm).padStart(4)} rpm  ${f(p.torque).padStart(4)} Nm
coolant ${f(p.coolant)}°C  oil ${f(p.oilPressure, 1)} bar  fuel ${f(p.fuelFraction * 100)}%  ${f(p.voltage, 1)} V
air ${f(p.airPrimary, 1)} / ${f(p.airSecondary, 1)} bar   parking ${f(p.airParking, 1)} bar ${p.parkingApplied ? '[APPLIED]' : ''}
throttle ${f(s.input.throttle * 100)}%  brake ${f(s.input.brake * 100)}%  steer ${f(v.steerAngle * 57.3, 1)}°
${v.state.absActive ? 'ABS ' : ''}${v.state.slipping ? 'SLIP ' : ''}lat ${f(v.state.lateralG, 2)}g  long ${f(v.state.longG, 2)}g
camera: ${s.camera.mode}`;
    }
    if (s.message && s.messageT > 0) { this.msg.textContent = s.message; this.msg.style.opacity = 1; } else this.msg.style.opacity = 0;
  }
}
