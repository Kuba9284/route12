/**
 * Top-down map drawing, shared by the minimap, the full-screen map and the in-cab navigation screen.
 * World axes: +Z forward at heading 0, +X is the bus's LEFT. On the map, "up" is +Z (north) when north-up,
 * or the bus's forward direction when heading-up; the bus's left is always the left of the screen.
 */

/** @param {{cx:number, cz:number, scale:number, rot:number, w:number, h:number}} v rot = rotation (rad) that is "up" */
export function worldToScreen(v, x, z) {
  const dx = x - v.cx, dz = z - v.cz;
  const s = Math.sin(v.rot), c = Math.cos(v.rot);
  const fwd = dx * s + dz * c; // component along the "up" direction
  const left = dx * c - dz * s; // component to the screen-left
  return { x: v.w / 2 - left * v.scale, y: v.h / 2 - fwd * v.scale };
}

export function screenToWorld(v, sx, sy) {
  const left = (v.w / 2 - sx) / v.scale, fwd = (v.h / 2 - sy) / v.scale;
  const s = Math.sin(v.rot), c = Math.cos(v.rot);
  return { x: v.cx + left * c + fwd * s, z: v.cz - left * s + fwd * c };
}

export function bearingAndDistance(from, to) {
  const dx = to.x - from.x, dz = to.z - from.z;
  return { dist: Math.hypot(dx, dz), bearing: Math.atan2(dx, dz) }; // bearing as a heading angle (0 = +Z, + toward +X)
}

/** Angle to a bearing relative to the bus heading: positive = to the bus's RIGHT, range (-pi, pi]. */
export function relativeBearing(heading, bearing) {
  let a = heading - bearing;
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a <= -Math.PI) a += 2 * Math.PI;
  return a;
}

/** Compass heading in degrees [0,360): 0 = north (+Z), 90 = east (-X), clockwise seen from above. */
export function compassDeg(heading) { return ((-heading * 180 / Math.PI) % 360 + 360) % 360; }

const COL = { bg: '#0b1317', block: '#1d2a31', park: '#193326', road: '#46545c', roadEdge: '#2b363c', center: '#7b878d', bus: '#ffb020', wp: '#38e1ff', text: '#cfe3ea', grid: '#16222a' };

/**
 * @param {CanvasRenderingContext2D} g
 * @param {object} v view {cx,cz,scale,rot,w,h}
 * @param {object} data town.mapData
 * @param {{x:number,z:number,heading:number,waypoint:{x:number,z:number}|null, labels?:boolean, scaleBar?:boolean}} st
 */
export function drawMap(g, v, data, st) {
  g.save();
  g.fillStyle = COL.bg; g.fillRect(0, 0, v.w, v.h);
  const P = (x, z) => worldToScreen(v, x, z);

  // blocks
  for (const b of data.blocks) {
    const h = b.size / 2;
    const pts = [[b.cx - h, b.cz - h], [b.cx + h, b.cz - h], [b.cx + h, b.cz + h], [b.cx - h, b.cz + h]].map(([x, z]) => P(x, z));
    if (pts.every((p) => p.x < -50 || p.x > v.w + 50) || pts.every((p) => p.y < -50 || p.y > v.h + 50)) continue;
    g.fillStyle = b.kind === 'park' ? COL.park : COL.block;
    g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.closePath(); g.fill();
  }
  // roads
  g.lineCap = 'butt';
  for (const r of data.roads) {
    const a = P(r.x0, r.z0), b = P(r.x1, r.z1);
    g.strokeStyle = COL.roadEdge; g.lineWidth = Math.max(3, (r.w + 6) * v.scale); g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
    g.strokeStyle = COL.road; g.lineWidth = Math.max(2, r.w * v.scale); g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
    if (v.scale > 0.35) { g.strokeStyle = COL.center; g.lineWidth = 1; g.setLineDash([6, 8]); g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); g.setLineDash([]); }
  }
  // street labels (full map)
  if (st.labels) {
    g.fillStyle = COL.text; g.font = '600 12px "DejaVu Sans", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const names = data.roads;
    for (const r of names) {
      const a = P(r.x0, r.z0), b = P(r.x1, r.z1);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      // label near the visible middle: pick the point on the segment nearest the screen centre
      const t = Math.max(0.05, Math.min(0.95, ((v.w / 2 - a.x) * (b.x - a.x) + (v.h / 2 - a.y) * (b.y - a.y)) / (((b.x - a.x) ** 2 + (b.y - a.y) ** 2) || 1)));
      const px = a.x + (b.x - a.x) * t, py = a.y + (b.y - a.y) * t;
      if (px < 20 || px > v.w - 20 || py < 20 || py > v.h - 20) continue;
      g.save(); g.translate(px, py); g.fillStyle = 'rgba(11,19,23,0.8)'; const tw = g.measureText(r.name).width + 8; g.fillRect(-tw / 2, -8, tw, 16);
      g.fillStyle = COL.text; g.fillText(r.name, 0, 0); g.restore(); void mid;
    }
  }
  // waypoint
  if (st.waypoint) {
    const p = P(st.waypoint.x, st.waypoint.z), me = P(st.x, st.z);
    g.strokeStyle = COL.wp; g.lineWidth = 2; g.setLineDash([8, 6]); g.beginPath(); g.moveTo(me.x, me.y); g.lineTo(p.x, p.y); g.stroke(); g.setLineDash([]);
    const cx = Math.max(14, Math.min(v.w - 14, p.x)), cy = Math.max(14, Math.min(v.h - 14, p.y));
    g.fillStyle = COL.wp; g.beginPath(); g.moveTo(cx, cy - 10); g.lineTo(cx + 8, cy); g.lineTo(cx, cy + 10); g.lineTo(cx - 8, cy); g.closePath(); g.fill();
  }
  // bus marker: arrow pointing along the heading
  {
    const me = P(st.x, st.z);
    const tip = P(st.x + Math.sin(st.heading) * 14, st.z + Math.cos(st.heading) * 14);
    const ang = Math.atan2(tip.y - me.y, tip.x - me.x);
    const L = Math.max(10, Math.min(16, 12 * Math.sqrt(v.scale / 0.5)));
    g.translate(me.x, me.y); g.rotate(ang);
    g.fillStyle = COL.bus; g.strokeStyle = '#000'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(L, 0); g.lineTo(-L * 0.7, L * 0.62); g.lineTo(-L * 0.35, 0); g.lineTo(-L * 0.7, -L * 0.62); g.closePath(); g.fill(); g.stroke();
  }
  g.restore();
  if (st.scaleBar) {
    const m = [10, 20, 50, 100, 200, 500].find((x) => x * v.scale > 60) ?? 500;
    g.save(); g.fillStyle = COL.text; g.strokeStyle = COL.text; g.lineWidth = 2; g.font = '12px "DejaVu Sans", Arial, sans-serif'; g.textAlign = 'left';
    g.beginPath(); g.moveTo(16, v.h - 22); g.lineTo(16 + m * v.scale, v.h - 22); g.stroke(); g.fillText(`${m} m`, 16, v.h - 30); g.restore();
  }
}
