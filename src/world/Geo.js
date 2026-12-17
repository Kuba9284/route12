/** Minimal indexed-geometry builder producing typed arrays (position, normal, colour, index); THREE-free so world generation can run in tests. */
const lin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
/** sRGB hex -> linear [r,g,b] (vertex colours are interpreted as linear by three.js). */
export const hex = (h) => [lin(((h >> 16) & 255) / 255), lin(((h >> 8) & 255) / 255), lin((h & 255) / 255)];

export class Geo {
  constructor() { this.p = []; this.n = []; this.c = []; this.u = []; this.i = []; this.vc = 0; }
  /** Add a vertex, returns its index. */
  v(x, y, z, nx, ny, nz, col, u = 0, w = 0) { this.p.push(x, y, z); this.n.push(nx, ny, nz); this.c.push(col[0], col[1], col[2]); this.u.push(u, w); return this.vc++; }
  tri(a, b, c) { this.i.push(a, b, c); }
  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); }
  /** Flat-shaded quad from 4 points (counter-clockwise seen from the normal side). */
  face(p0, p1, p2, p3, col, uv = null) {
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2], vx = p3[0] - p0[0], vy = p3[1] - p0[1], vz = p3[2] - p0[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const a = this.v(p0[0], p0[1], p0[2], nx, ny, nz, col, uv ? uv[0] : 0, uv ? uv[1] : 0), b = this.v(p1[0], p1[1], p1[2], nx, ny, nz, col, uv ? uv[2] : 0, uv ? uv[3] : 0),
      c = this.v(p2[0], p2[1], p2[2], nx, ny, nz, col, uv ? uv[4] : 0, uv ? uv[5] : 0), d = this.v(p3[0], p3[1], p3[2], nx, ny, nz, col, uv ? uv[6] : 0, uv ? uv[7] : 0);
    this.quad(a, b, c, d);
  }
  get empty() { return this.i.length === 0; }
  finish() {
    return { position: Float32Array.from(this.p), normal: Float32Array.from(this.n), color: Float32Array.from(this.c), uv: Float32Array.from(this.u), index: (this.vc > 65535 ? Uint32Array : Uint16Array).from(this.i) };
  }
}

/** Axis box (half sizes) rotated by yaw about Y (three.js convention), optionally transformed further by fn(p) -> p. Skips the bottom face. */
Geo.prototype.box = function box(cx, cy, cz, hx, hy, hz, yaw, col, fn = null) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const T = (x, y, z) => { let p = [x, y, z]; if (fn) p = fn(p); return [cx + p[0] * c + p[2] * s, cy + p[1], cz - p[0] * s + p[2] * c]; };
  const P = (a, b, d) => T(a * hx, b * hy, d * hz);
  this.face(P(-1, 1, 1), P(1, 1, 1), P(1, 1, -1), P(-1, 1, -1), col); // top
  this.face(P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1), col); // +z
  this.face(P(1, -1, -1), P(-1, -1, -1), P(-1, 1, -1), P(1, 1, -1), col); // -z
  this.face(P(1, -1, 1), P(1, -1, -1), P(1, 1, -1), P(1, 1, 1), col); // +x
  this.face(P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), P(-1, 1, -1), col); // -x
};
