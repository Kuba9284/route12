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

const COL = { bg: '#0b1317', text: '#cfe3ea', bus: '#ffb020', wp: '#38e1ff', route: '#38e1ff' };
const FONT = '"DejaVu Sans", Arial, sans-serif';

// road styling: [casing, fill, min px width, scale at which the type appears]
const ROAD_STYLE = {
  highway: ['#6b3d12', '#f0a53a', 3.0, 0.0], arterial: ['#4a4a40', '#e3dcae', 2.6, 0.0], ring: ['#4a4a40', '#e3dcae', 2.4, 0.0], ramp: ['#6b3d12', '#e8b062', 1.8, 0.1],
  rural: ['#3a4348', '#b8c0c4', 1.8, 0.0], village: ['#2f3a40', '#9aa6ab', 1.6, 0.1], street: ['#2f3a40', '#9aa6ab', 1.5, 0.17], service: ['#2f3a40', '#7f8b90', 1.3, 0.3],
};
const ROAD_ORDER = ['service', 'street', 'village', 'rural', 'ring', 'arterial', 'ramp', 'highway'];

// land-cover colours (sRGB) for the base raster
const LAND = { 0: [38, 66, 46], 1: [88, 84, 48], 2: [66, 56, 44], 3: [44, 80, 52], 4: [22, 50, 32], 9: [46, 56, 58], water: [28, 78, 108] };

const BASE_RES = 8; // metres per base-raster pixel

function baseFor(data) {
  if (data._base) return data._base;
  const n = Math.ceil((data.extent * 2) / BASE_RES), canvas = document.createElement('canvas'); canvas.width = n; canvas.height = n;
  const ctx = canvas.getContext('2d'); ctx.fillStyle = '#10201a'; ctx.fillRect(0, 0, n, n);
  return (data._base = { n, canvas, ctx, row: 0, done: false, img: ctx.createImageData(n, 1) });
}

/** Paint more rows of the land-use / hill-shade base raster; called every frame with a small time budget until finished. */
export function advanceBase(data, budgetMs = 3) {
  const b = baseFor(data); if (b.done) return true;
  const t0 = performance.now(), E = data.extent, d = BASE_RES, px = b.img.data;
  while (b.row < b.n && performance.now() - t0 < budgetMs) {
    const j = b.row, z = E - (j + 0.5) * d;
    for (let i = 0; i < b.n; i++) {
      const x = E - (i + 0.5) * d;
      const h = data.heightAt(x, z);
      const cov = data.coverAt(x, z, h);
      const c = LAND[cov] ?? LAND[0];
      // light from the north-west (screen up-left): east of the point is -X
      const dh = data.heightAt(x + d, z - d) - data.heightAt(x - d, z + d);
      const sh = cov === 'water' || cov === 6 ? 1 : Math.max(0.6, Math.min(1.45, 1 + dh * 0.035));
      const lift = cov === 'water' || cov === 6 ? 0 : Math.max(-10, Math.min(18, h * 0.25));
      const k = i * 4, w = cov === 6 ? LAND.water : c;
      px[k] = Math.min(255, w[0] * sh + lift); px[k + 1] = Math.min(255, w[1] * sh + lift); px[k + 2] = Math.min(255, w[2] * sh + lift * 0.8); px[k + 3] = 255;
    }
    b.ctx.putImageData(b.img, 0, j); b.row++;
  }
  if (b.row >= b.n) b.done = true;
  return b.done;
}

/**
 * @param {CanvasRenderingContext2D} g
 * @param {object} v view {cx,cz,scale,rot,w,h}
 * @param {object} data town.mapData
 * @param {{x:number,z:number,heading:number,waypoint:{x:number,z:number}|null, route?:Float64Array|null, labels?:boolean, scaleBar?:boolean, compass?:boolean}} st
 */
export function drawMap(g, v, data, st) {
  g.save();
  g.fillStyle = COL.bg; g.fillRect(0, 0, v.w, v.h);
  const P = (x, z) => worldToScreen(v, x, z);
  const E = data.extent;

  // --- base raster (land use, forests, water, hill shading)
  advanceBase(data, 2);
  {
    const b = baseFor(data), p0 = P(E, E), pa = P(E - BASE_RES, E), pb = P(E, E - BASE_RES);
    g.save(); g.transform(pa.x - p0.x, pa.y - p0.y, pb.x - p0.x, pb.y - p0.y, p0.x, p0.y); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(b.canvas, 0, 0); g.restore();
  }

  // --- visible world rectangle (conservative, from the screen corners)
  let wx0 = 1e9, wx1 = -1e9, wz0 = 1e9, wz1 = -1e9;
  for (const [sx, sy] of [[0, 0], [v.w, 0], [0, v.h], [v.w, v.h]]) { const q = screenToWorld(v, sx, sy); wx0 = Math.min(wx0, q.x); wx1 = Math.max(wx1, q.x); wz0 = Math.min(wz0, q.z); wz1 = Math.max(wz1, q.z); }
  const margin = 20; wx0 -= margin; wx1 += margin; wz0 -= margin; wz1 += margin;
  const visible = (r) => !(r.bbox[2] < wx0 || r.bbox[0] > wx1 || r.bbox[3] < wz0 || r.bbox[1] > wz1);
  const vis = data.roads.filter(visible);

  // --- roads: casing pass then fill pass per type, elevated sections on top of their type
  g.lineCap = 'round'; g.lineJoin = 'round';
  const path = (r) => { const q = r.pts; g.beginPath(); let a = P(q[0], q[1]); g.moveTo(a.x, a.y); for (let i = 2; i < q.length; i += 2) { a = P(q[i], q[i + 1]); g.lineTo(a.x, a.y); } };
  for (const type of ROAD_ORDER) {
    const st0 = ROAD_STYLE[type]; if (v.scale < st0[3]) continue;
    const list = vis.filter((r) => r.type === type); if (!list.length) continue;
    list.sort((a, b) => (a.elev ? 1 : 0) - (b.elev ? 1 : 0));
    const wpx = (r) => Math.max(st0[2], (type === 'highway' ? r.w * 0.8 : r.w) * v.scale);
    g.strokeStyle = st0[0]; for (const r of list) { g.lineWidth = wpx(r) + Math.min(3, 1 + v.scale); path(r); g.stroke(); }
    g.strokeStyle = st0[1]; for (const r of list) { g.lineWidth = wpx(r); path(r); g.stroke(); }
    if (type === 'highway' && v.scale > 0.3) { g.strokeStyle = '#6b3d12'; g.lineWidth = Math.max(1, 4 * v.scale); for (const r of list) { path(r); g.stroke(); } }
  }

  // --- planned route
  if (st.route && st.route.length > 3) {
    g.strokeStyle = 'rgba(56,225,255,0.9)'; g.lineWidth = Math.max(3, 5 * Math.min(1, v.scale * 2)); g.lineJoin = 'round'; g.lineCap = 'round';
    g.beginPath(); const q = st.route; let first = true;
    for (let i = 0; i < q.length; i += 2) { const a = P(q[i], q[i + 1]); if (first) { g.moveTo(a.x, a.y); first = false; } else g.lineTo(a.x, a.y); }
    g.stroke();
  }

  // --- labels (full map)
  if (st.labels) {
    g.textAlign = 'center'; g.textBaseline = 'middle';
    // places
    for (const pl of data.places) {
      const a = P(pl.x, pl.z); if (a.x < -80 || a.x > v.w + 80 || a.y < -30 || a.y > v.h + 30) continue;
      if ((pl.kind === 'industry' && v.scale > 0.5) || (pl.kind === 'city' && v.scale > 0.45) || (pl.kind === 'village' && v.scale > 0.8)) continue;
      const big = pl.kind === 'city'; g.font = `700 ${big ? 17 : 13}px ${FONT}`; const tw = g.measureText(pl.name).width;
      g.lineWidth = 4; g.strokeStyle = 'rgba(8,14,17,0.9)'; g.strokeText(pl.name, a.x, a.y); g.fillStyle = big ? '#fff1c4' : '#d9e8ee'; g.fillText(pl.name, a.x, a.y); void tw;
    }
    // road names / numbers, rotated along the road
    if (v.scale > 0.12) {
      g.font = `600 11px ${FONT}`;
      const placed = [];
      const cand = vis.filter((r) => r.name && (r.type !== 'street' && r.type !== 'service' && r.type !== 'ramp' ? true : v.scale > 0.45)).sort((a, b) => b.rank - a.rank);
      let count = 0;
      for (const r of cand) {
        if (count > 60) break;
        // the polyline point nearest the screen centre that is on screen
        const q = r.pts; let bi = -1, bd = 1e12;
        for (let i = 0; i < q.length; i += 2) { const a = P(q[i], q[i + 1]); if (a.x < 40 || a.x > v.w - 40 || a.y < 30 || a.y > v.h - 30) continue; const d = (a.x - v.w / 2) ** 2 + (a.y - v.h / 2) ** 2; if (d < bd) { bd = d; bi = i; } }
        if (bi < 0) continue;
        const a = P(q[bi], q[bi + 1]);
        const lo = Math.max(0, bi - 4), hi = Math.min(q.length - 2, bi + 4), a0 = P(q[lo], q[lo + 1]), a1 = P(q[hi], q[hi + 1]);
        if (Math.hypot(a1.x - a0.x, a1.y - a0.y) < 8) continue;
        if (placed.some((p) => (p.name === r.name && Math.hypot(p.x - a.x, p.y - a.y) < 260) || Math.hypot(p.x - a.x, p.y - a.y) < 34)) continue;
        let ang = Math.atan2(a1.y - a0.y, a1.x - a0.x); if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI;
        const label = r.type === 'highway' ? 'A12' : r.name;
        g.save(); g.translate(a.x, a.y); g.rotate(ang);
        const tw = g.measureText(label).width; g.fillStyle = 'rgba(8,14,17,0.78)'; g.fillRect(-tw / 2 - 3, -8, tw + 6, 16); g.fillStyle = COL.text; g.fillText(label, 0, 1); g.restore();
        placed.push({ name: r.name, x: a.x, y: a.y }); count++;
      }
    }
  }

  // --- waypoint
  if (st.waypoint) {
    const p = P(st.waypoint.x, st.waypoint.z), me = P(st.x, st.z);
    if (!st.route) { g.strokeStyle = COL.wp; g.lineWidth = 2; g.setLineDash([8, 6]); g.beginPath(); g.moveTo(me.x, me.y); g.lineTo(p.x, p.y); g.stroke(); g.setLineDash([]); }
    const cx = Math.max(14, Math.min(v.w - 14, p.x)), cy = Math.max(14, Math.min(v.h - 14, p.y));
    g.fillStyle = COL.wp; g.strokeStyle = '#04252b'; g.lineWidth = 2; g.beginPath(); g.moveTo(cx, cy - 11); g.lineTo(cx + 9, cy); g.lineTo(cx, cy + 11); g.lineTo(cx - 9, cy); g.closePath(); g.fill(); g.stroke();
  }
  // --- bus marker: arrow pointing along the heading
  {
    const me = P(st.x, st.z);
    const tip = P(st.x + Math.sin(st.heading) * 14, st.z + Math.cos(st.heading) * 14);
    const ang = Math.atan2(tip.y - me.y, tip.x - me.x);
    const L = Math.max(9, Math.min(15, 11 * Math.sqrt(Math.max(0.1, v.scale) / 0.5)));
    g.translate(me.x, me.y); g.rotate(ang);
    g.fillStyle = COL.bus; g.strokeStyle = '#000'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(L, 0); g.lineTo(-L * 0.7, L * 0.62); g.lineTo(-L * 0.35, 0); g.lineTo(-L * 0.7, -L * 0.62); g.closePath(); g.fill(); g.stroke();
  }
  g.restore();
  if (st.compass) {
    // north arrow (north = +Z)
    const n = P(v.cx, v.cz + 1), o = P(v.cx, v.cz), ang = Math.atan2(n.y - o.y, n.x - o.x);
    g.save(); g.translate(v.w - 34, 78); g.fillStyle = 'rgba(11,19,23,0.8)'; g.beginPath(); g.arc(0, 0, 22, 0, 6.2832); g.fill(); g.rotate(ang + Math.PI / 2);
    g.fillStyle = '#ff5a4a'; g.beginPath(); g.moveTo(0, -17); g.lineTo(6, 2); g.lineTo(-6, 2); g.closePath(); g.fill();
    g.fillStyle = '#cfe3ea'; g.beginPath(); g.moveTo(0, 17); g.lineTo(6, 2); g.lineTo(-6, 2); g.closePath(); g.fill();
    g.restore(); g.save(); g.translate(v.w - 34, 78); g.fillStyle = '#fff'; g.font = `700 11px ${FONT}`; g.textAlign = 'center'; g.fillText('N', Math.cos(ang) * 0 + 0, 34); g.restore();
  }
  if (st.scaleBar) {
    const m = [10, 20, 50, 100, 200, 500, 1000, 2000].find((x) => x * v.scale > 60) ?? 2000;
    g.save(); g.fillStyle = 'rgba(11,19,23,0.8)'; g.fillRect(8, v.h - 46, m * v.scale + 18, 36); g.fillStyle = COL.text; g.strokeStyle = COL.text; g.lineWidth = 2; g.font = `12px ${FONT}`; g.textAlign = 'left';
    g.beginPath(); g.moveTo(16, v.h - 22); g.lineTo(16 + m * v.scale, v.h - 22); g.stroke(); g.fillText(m >= 1000 ? `${m / 1000} km` : `${m} m`, 16, v.h - 30); g.restore();
  }
}
