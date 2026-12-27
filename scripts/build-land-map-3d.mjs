/**
 * Offline v10 full-3D Greater Tokyo–Yokohama map baker for the game product.
 *
 * Outputs three lazy-loaded classic JS bundles under img/map3d/ (base64-wrapped gzip streams),
 * so BOTH direct file:// double-click launch and http:// dev/preview load the full 2.15M-building
 * 3D city with zero duplicate files:
 *   - img/map3d/v10-core.js      (~3.3 MB): metadata, 200 archetypes, 60 grouped parcels, skyline, exact fallback
 *   - img/map3d/v10-vector.js    (~12.7 MB): 2D quantized indexed vector base (water, green, roads, railways)
 *   - img/map3d/v10-instances.js (~22.3 MB): 2.41M archetype-sorted 9B/instance SoA stream
 *
 * Run via: npm run map:bake
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import * as THREE from '../lib/three/three.module.js';

const RAW_ROOT = 'res/地图';
const SHAPE_DIR = 'res/地图预览/instanced/shape-analysis';
const OUT_DIR = 'img/map3d';
fs.mkdirSync(OUT_DIR, { recursive: true });

// Projection constants matching res/地图预览 & js/landMap3d.js
const MIN_LON = 139.4486444;
const MAX_LON = 139.8209504;
const MIN_LAT = 35.419299;
const MAX_LAT = 35.7315479;
const CENTER = { lon: (MIN_LON + MAX_LON) / 2, lat: (MIN_LAT + MAX_LAT) / 2 };
const M_LAT = 111320;
const M_LON = 111320 * Math.cos(35.575 * Math.PI / 180);
const CLIP_MIN_X = (MIN_LON - CENTER.lon) * M_LON;
const CLIP_MAX_X = (MAX_LON - CENTER.lon) * M_LON;
const CLIP_MIN_Z = -(MAX_LAT - CENTER.lat) * M_LAT;
const CLIP_MAX_Z = -(MIN_LAT - CENTER.lat) * M_LAT;
const WORLD = {
  center: CENTER,
  bounds: [MIN_LON, MIN_LAT, MAX_LON, MAX_LAT],
  metersPerDegLon: M_LON,
  metersPerDegLat: M_LAT,
  minX: CLIP_MIN_X,
  maxX: CLIP_MAX_X,
  minZ: CLIP_MIN_Z,
  maxZ: CLIP_MAX_Z,
  widthM: CLIP_MAX_X - CLIP_MIN_X,
  heightM: CLIP_MAX_Z - CLIP_MIN_Z,
};

const ARCH_BUDGET = 200;
const TOP_SIG_COUNT = 19;
const IOU_MIN = 0.80;
const RRRR_STYLES = 20;
const QUAD_VARIANTS = 20;
const LARGE_COMPLEX_AREA = 600;
const LARGE_COMPLEX_IOU_MIN = 0.88;
const SHRINK_MIN_IOU = 0.50;
const SHRINK_MIN_SCALE = 0.60;
const SHRINK_LARGE_MIN_IOU = 0.65;
const SHRINK_LARGE_MIN_SCALE = 0.75;
const SHRINK_SCALES = [1.0, 0.95, 0.90, 0.85, 0.80, 0.75, 0.70, 0.65, 0.60];
const RDP_TOLERANCES = [0.03, 0.05, 0.08];
const COMPOUND_MAX_AREA = 1e9;
const COMPOUND_MAX_PARTS = 12;
const COMPOUND_MIN_ORTHO = 0.85;
const GRID = 16;

const regions = fs
  .readdirSync(RAW_ROOT)
  .filter((d) => /^region_\d+$/.test(d))
  .sort((a, b) => parseInt(a.split('_')[1], 10) - parseInt(b.split('_')[1], 10));

// ---------------------------------------------------------------------------
// Shared builders
// ---------------------------------------------------------------------------
class FloatBuilder {
  constructor(cap = 1 << 20) { this.a = new Float32Array(cap); this.n = 0; }
  ensure(k) { if (this.n + k <= this.a.length) return; let cap = this.a.length; while (cap < this.n + k) cap *= 2; const next = new Float32Array(cap); next.set(this.a.subarray(0, this.n)); this.a = next; }
  push2(x, z) { this.ensure(2); const p = this.n; this.a[p] = x; this.a[p + 1] = z; this.n = p + 2; return p >> 1; }
  push6(a, b, c, d, e, f) { this.ensure(6); const p = this.n, x = this.a; x[p] = a; x[p + 1] = b; x[p + 2] = c; x[p + 3] = d; x[p + 4] = e; x[p + 5] = f; this.n = p + 6; }
}
class Uint8Builder {
  constructor(cap = 1 << 20) { this.a = new Uint8Array(cap); this.n = 0; }
  ensure(k) { if (this.n + k <= this.a.length) return; let cap = this.a.length; while (cap < this.n + k) cap *= 2; const next = new Uint8Array(cap); next.set(this.a.subarray(0, this.n)); this.a = next; }
}
class Uint32Builder {
  constructor(cap = 1 << 16) { this.a = new Uint32Array(cap); this.n = 0; }
  ensure(k) { if (this.n + k <= this.a.length) return; let cap = this.a.length; while (cap < this.n + k) cap *= 2; const next = new Uint32Array(cap); next.set(this.a.subarray(0, this.n)); this.a = next; }
  push3(a, b, c) { this.ensure(3); const p = this.n; this.a[p] = a; this.a[p + 1] = b; this.a[p + 2] = c; this.n = p + 3; }
}
class ByteBuilder {
  constructor(cap = 1 << 16) { this.b = Buffer.allocUnsafe(cap); this.n = 0; }
  ensure(k) { if (this.n + k <= this.b.length) return; let cap = this.b.length; while (cap < this.n + k) cap *= 2; const next = Buffer.allocUnsafe(cap); this.b.copy(next, 0, 0, this.n); this.b = next; }
  subarray() { return this.b.subarray(0, this.n); }
}

// 2D quantized footprint stream (0.01m precision)
class FootprintStream {
  constructor(cap = 1 << 16) { this.buf = new ByteBuilder(cap); this.parts = 0; this.triangles = 0; this.maxH = 0; }
  push(xs, zs, n, h) {
    if (h > this.maxH) this.maxH = h;
    const x0 = Math.round(xs[0] * 100), z0 = Math.round(zs[0] * 100);
    const dxs = new Int32Array(n), dzs = new Int32Array(n);
    let wide = false;
    for (let i = 1; i < n; i++) {
      const dx = Math.round(xs[i] * 100) - x0;
      const dz = Math.round(zs[i] * 100) - z0;
      dxs[i] = dx; dzs[i] = dz;
      if (dx < -32767 || dx > 32767 || dz < -32767 || dz > 32767) wide = true;
    }
    const recBytes = 4 + 8 + (n - 1) * (wide ? 8 : 4);
    this.buf.ensure(recBytes);
    const b = this.buf.b; let o = this.buf.n;
    const hCm = Math.max(1, Math.min(65535, Math.round(h * 100)));
    b.writeUInt16LE((wide ? 0x8000 : 0) | n, o); o += 2;
    b.writeUInt16LE(hCm, o); o += 2;
    b.writeInt32LE(x0, o); o += 4;
    b.writeInt32LE(z0, o); o += 4;
    if (wide) {
      for (let i = 1; i < n; i++) { b.writeInt32LE(dxs[i], o); o += 4; b.writeInt32LE(dzs[i], o); o += 4; }
    } else {
      for (let i = 1; i < n; i++) { b.writeInt16LE(dxs[i], o); o += 2; b.writeInt16LE(dzs[i], o); o += 2; }
    }
    this.buf.n = o;
    const qxs = new Float32Array(n), qzs = new Float32Array(n);
    qxs[0] = x0 * 0.01; qzs[0] = z0 * 0.01;
    for (let i = 1; i < n; i++) { qxs[i] = (x0 + dxs[i]) * 0.01; qzs[i] = (z0 + dzs[i]) * 0.01; }
    let tris = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (Math.hypot(qxs[j] - qxs[i], qzs[j] - qzs[i]) >= 1e-4) tris += 2;
    }
    const contour = new Array(n);
    for (let i = 0; i < n; i++) contour[i] = new THREE.Vector2(qxs[i], qzs[i]);
    tris += THREE.ShapeUtils.triangulateShape(contour, []).length;
    this.triangles += tris;
    this.parts++;
  }
}

// Archetype vertex colors are stored as linear-light RGB bytes: THREE.Color converts the sRGB
// hex to linear, and the runtime chunk fragment shader converts linear back to sRGB on output.
const rgb = (hex) => { const c = new THREE.Color(hex); return [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255)]; };

// ===========================================================================
// PART 1: True Vector Base (2D Int16 quantized indexed groups + OSM coastline sea)
// ===========================================================================
function buildVectorBase() {
  const t0 = Date.now();
  const buckets = new Map();
  let maxAbsCoord = 1;
  // Buckets keyed by (renderOrder, hexColor) so client draws with depthWrite=false + strict painter's order (zero Z-fighting!)
  const getBucket = (order, hexColor) => {
    const key = `${order}|${hexColor}`;
    let b = buckets.get(key);
    if (!b) { b = { order, color: hexColor, verts: new FloatBuilder(1 << 14), idx: new Uint32Builder(1 << 15) }; buckets.set(key, b); }
    return b;
  };
  const track = (x, z) => { const ax = Math.abs(x), az = Math.abs(z); if (ax > maxAbsCoord) maxAbsCoord = ax; if (az > maxAbsCoord) maxAbsCoord = az; };
  const projectRing = (ring) => {
    const out = []; let n = ring.length;
    if (n > 2 && ring[n - 1][0] === ring[0][0] && ring[n - 1][1] === ring[0][1]) n--;
    for (let i = 0; i < n; i++) out.push(new THREE.Vector2((ring[i][0] - CENTER.lon) * M_LON, -(ring[i][1] - CENTER.lat) * M_LAT));
    return out;
  };
  // Liang-Barsky 2D segment clipping to exact sandbox rectangle [CLIP_MIN_X..CLIP_MAX_X, CLIP_MIN_Z..CLIP_MAX_Z]
  const clipSegment = (x0, z0, x1, z1) => {
    let t0 = 0, t1 = 1;
    const dx = x1 - x0, dz = z1 - z0;
    const tests = [
      [-dx, x0 - CLIP_MIN_X],
      [dx, CLIP_MAX_X - x0],
      [-dz, z0 - CLIP_MIN_Z],
      [dz, CLIP_MAX_Z - z0],
    ];
    for (let i = 0; i < 4; i++) {
      const p = tests[i][0], q = tests[i][1];
      if (Math.abs(p) < 1e-12) { if (q < 0) return null; }
      else {
        const r = q / p;
        if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
        else { if (r < t0) return null; if (r < t1) t1 = r; }
      }
    }
    return [x0 + t0 * dx, z0 + t0 * dz, x0 + t1 * dx, z0 + t1 * dz];
  };

  // Sutherland-Hodgman 2D polygon clipping against sandbox rectangle
  const clipRing2D = (pts) => {
    if (!pts || pts.length < 3) return [];
    let out = pts;
    const edges = [
      { inside: (p) => p.x >= CLIP_MIN_X, isect: (a, b) => { const t = (CLIP_MIN_X - a.x) / (b.x - a.x); return new THREE.Vector2(CLIP_MIN_X, a.y + t * (b.y - a.y)); } },
      { inside: (p) => p.x <= CLIP_MAX_X, isect: (a, b) => { const t = (CLIP_MAX_X - a.x) / (b.x - a.x); return new THREE.Vector2(CLIP_MAX_X, a.y + t * (b.y - a.y)); } },
      { inside: (p) => p.y >= CLIP_MIN_Z, isect: (a, b) => { const t = (CLIP_MIN_Z - a.y) / (b.y - a.y); return new THREE.Vector2(a.x + t * (b.x - a.x), CLIP_MIN_Z); } },
      { inside: (p) => p.y <= CLIP_MAX_Z, isect: (a, b) => { const t = (CLIP_MAX_Z - a.y) / (b.y - a.y); return new THREE.Vector2(a.x + t * (b.x - a.x), CLIP_MAX_Z); } },
    ];
    for (let ei = 0; ei < 4; ei++) {
      const e = edges[ei], inp = out;
      out = [];
      if (!inp.length) break;
      let prev = inp[inp.length - 1], prevIn = e.inside(prev);
      for (let i = 0; i < inp.length; i++) {
        const cur = inp[i], curIn = e.inside(cur);
        if (curIn) {
          if (!prevIn) out.push(e.isect(prev, cur));
          out.push(cur);
        } else if (prevIn) {
          out.push(e.isect(prev, cur));
        }
        prev = cur; prevIn = curIn;
      }
    }
    return out.length >= 3 ? out : [];
  };

  const addTriangulatedRing = (contour, holes, order, hexColor) => {
    const clippedContour = clipRing2D(contour);
    if (clippedContour.length < 3) return;
    const clippedHoles = [];
    for (let hi = 0; hi < holes.length; hi++) {
      const ch = clipRing2D(holes[hi]);
      if (ch.length >= 3) clippedHoles.push(ch);
    }
    const faces = THREE.ShapeUtils.triangulateShape(clippedContour, clippedHoles);
    if (!faces.length) return;
    const b = getBucket(order, hexColor);
    const all = clippedContour.concat(...clippedHoles);
    const base = b.verts.n >> 1;
    for (let i = 0; i < all.length; i++) { track(all[i].x, all[i].y); b.verts.push2(all[i].x, all[i].y); }
    for (const f of faces) b.idx.push3(base + f[0], base + f[1], base + f[2]);
  };
  const addFlatPolygon = (feature, order, hexColor) => {
    const g = feature.geometry; if (!g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon')) return;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    for (const poly of polys) {
      if (!poly.length) continue;
      const contour = projectRing(poly[0]); if (contour.length < 3) continue;
      const holes = [];
      for (let ri = 1; ri < poly.length; ri++) { const h = projectRing(poly[ri]); if (h.length >= 3) holes.push(h); }
      addTriangulatedRing(contour, holes, order, hexColor);
    }
  };
  const addRibbonCoords = (line, width, order, hexColor) => {
    if (!line || line.length < 2) return;
    const b = getBucket(order, hexColor); const half = width / 2;
    for (let i = 0; i + 1 < line.length; i++) {
      const rx0 = (line[i][0] - CENTER.lon) * M_LON, rz0 = -(line[i][1] - CENTER.lat) * M_LAT;
      const rx1 = (line[i + 1][0] - CENTER.lon) * M_LON, rz1 = -(line[i + 1][1] - CENTER.lat) * M_LAT;
      const seg = clipSegment(rx0, rz0, rx1, rz1);
      if (!seg) continue;
      const x0 = seg[0], z0 = seg[1], x1 = seg[2], z1 = seg[3];
      const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz); if (len < 1e-4) continue;
      const nx = -dz / len * half, nz = dx / len * half;
      const ax = Math.max(CLIP_MIN_X, Math.min(CLIP_MAX_X, x0 + nx)), az = Math.max(CLIP_MIN_Z, Math.min(CLIP_MAX_Z, z0 + nz));
      const bx = Math.max(CLIP_MIN_X, Math.min(CLIP_MAX_X, x1 + nx)), bz = Math.max(CLIP_MIN_Z, Math.min(CLIP_MAX_Z, z1 + nz));
      const cx = Math.max(CLIP_MIN_X, Math.min(CLIP_MAX_X, x1 - nx)), cz = Math.max(CLIP_MIN_Z, Math.min(CLIP_MAX_Z, z1 - nz));
      const dx2 = Math.max(CLIP_MIN_X, Math.min(CLIP_MAX_X, x0 - nx)), dz2 = Math.max(CLIP_MIN_Z, Math.min(CLIP_MAX_Z, z0 - nz));
      track(ax, az); track(bx, bz); track(cx, cz); track(dx2, dz2);
      const i0 = b.verts.push2(ax, az), i1 = b.verts.push2(bx, bz), i2 = b.verts.push2(cx, cz), i3 = b.verts.push2(dx2, dz2);
      b.idx.push3(i0, i1, i2); b.idx.push3(i0, i2, i3);
    }
  };
  const addRibbonLine = (feature, width, order, hexColor) => {
    const g = feature.geometry; if (!g) return;
    const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    for (const line of lines) addRibbonCoords(line, width, order, hexColor);
  };

  // 0. OSM Coastline -> Tokyo Bay & Yokohama Port sea fill (order -90) + 81 reclaimed islands (order -85) + seawall outline (-55)
  {
    const seen = new Set(), segs = [];
    for (const region of regions) {
      const idx = region.split('_')[1];
      const j = JSON.parse(fs.readFileSync(path.join(RAW_ROOT, region, `water_${idx}.geojson`), 'utf8'));
      for (const f of j.features) {
        const p = f.properties || {}, key = (p.type || 'way') + '/' + p.id;
        if (seen.has(key)) continue; seen.add(key);
        if ((p.tags || {}).natural !== 'coastline' || !f.geometry) continue;
        const coords = f.geometry.type === 'Polygon' ? f.geometry.coordinates[0] : f.geometry.coordinates;
        if (coords && coords.length >= 2) {
          segs.push(coords);
          // Crisp seawall / pier shoreline stroke
          addRibbonCoords(coords, 3.8, -55, '#2e6c80');
        }
      }
    }
    const pk = (pt) => pt[0].toFixed(6) + ',' + pt[1].toFixed(6);
    const startMap = new Map(), used = new Uint8Array(segs.length);
    for (let i = 0; i < segs.length; i++) {
      const k = pk(segs[i][0]);
      if (!startMap.has(k)) startMap.set(k, []);
      startMap.get(k).push(i);
    }
    const endSet = new Set(segs.map((s) => pk(s[s.length - 1])));
    const orderIdx = [];
    for (let i = 0; i < segs.length; i++) if (!endSet.has(pk(segs[i][0]))) orderIdx.push(i);
    for (let i = 0; i < segs.length; i++) if (endSet.has(pk(segs[i][0]))) orderIdx.push(i);

    let islands = 0, seaChains = 0;
    for (const startIdx of orderIdx) {
      if (used[startIdx]) continue;
      used[startIdx] = 1;
      const pts = segs[startIdx].slice();
      while (true) {
        const ek = pk(pts[pts.length - 1]);
        if (ek === pk(pts[0])) break;
        const cands = startMap.get(ek);
        const nxt = cands && cands.find((idx) => !used[idx]);
        if (nxt == null) break;
        used[nxt] = 1;
        for (let k = 1; k < segs[nxt].length; k++) pts.push(segs[nxt][k]);
      }
      const isClosed = pk(pts[0]) === pk(pts[pts.length - 1]);
      if (isClosed) {
        // Reclaimed islands & piers (Odaiba, Haneda, Daikoku, Higashi-Ogishima, etc.) painted in land color above sea
        addTriangulatedRing(projectRing(pts), [], -85, '#111922');
        islands++;
      } else if (pts.length >= 10) {
        // Open mainland coastline (SW Yokohama -> NE Tokyo Bay): close flush along exact SE sandbox border
        const seaRing = pts.slice();
        const first = pts[0], last = pts[pts.length - 1];
        seaRing.push([MAX_LON + 0.01, last[1]], [MAX_LON + 0.01, MIN_LAT - 0.01], [first[0], MIN_LAT - 0.01]);
        addTriangulatedRing(projectRing(seaRing), [], -90, '#0b2b3b');
        seaChains++;
      }
    }
    console.log('coastline sea:', seaChains, 'main chain(s),', islands, 'reclaimed islands');
  }

  // 1. Landuse / Parks / Forests / Airports / Port & Industrial Yards (region_0..8 + supplement GeoJSONs)
  {
    const seen = new Set();
    const forestSet = new Set(['forest']);
    const farmSet = new Set(['farmland', 'orchard', 'vineyard', 'allotments', 'plant_nursery', 'farmyard']);
    const grassSet = new Set(['grass', 'meadow', 'recreation_ground', 'greenfield', 'village_green', 'military', 'greenery']);
    const yardSet = new Set(['industrial', 'port', 'harbour', 'railway', 'construction', 'brownfield', 'garages']);
    const leisureParkSet = new Set(['park', 'garden', 'nature_reserve', 'recreation_ground', 'dog_park']);
    const leisureSportSet = new Set(['golf_course', 'pitch', 'playground', 'stadium', 'track']);
    const naturalWoodSet = new Set(['wood', 'scrub']);
    const naturalGrassSet = new Set(['grassland', 'heath']);
    const naturalShoreSet = new Set(['wetland', 'sand', 'beach']);

    const processLandFeature = (f, dedupKey) => {
      if (dedupKey) {
        if (seen.has(dedupKey)) return;
        seen.add(dedupKey);
      }
      const tg = (f.properties && f.properties.tags) || f.properties || {};
      const g = f.geometry;
      if (!g) return;

      // Airports (Haneda, Chofu): aerodrome base (-80), apron (-76), taxiway (-75), runway (-74)
      if (tg.aeroway === 'aerodrome') { addFlatPolygon(f, -80, '#214c39'); return; }
      if (tg.aeroway === 'apron') { addFlatPolygon(f, -76, '#2b3645'); return; }
      if (tg.aeroway === 'taxiway') {
        if (g.type === 'Polygon' || g.type === 'MultiPolygon') addFlatPolygon(f, -75, '#394657');
        else addRibbonLine(f, 18, -75, '#394657');
        return;
      }
      if (tg.aeroway === 'runway') {
        if (g.type === 'Polygon' || g.type === 'MultiPolygon') addFlatPolygon(f, -74, '#546477');
        else addRibbonLine(f, 48, -74, '#546477');
        return;
      }

      // Piers / Quays / Industrial & Port Yards (fills reclaimed-island dark voids cleanly at order -80)
      if (tg.man_made === 'pier' || tg.man_made === 'quay' || tg.man_made === 'breakwater' || tg.man_made === 'groyne') {
        if (g.type === 'Polygon' || g.type === 'MultiPolygon') addFlatPolygon(f, -80, '#222d3b');
        else addRibbonLine(f, 8, -80, '#222d3b');
        return;
      }
      if (yardSet.has(tg.landuse)) { addFlatPolygon(f, -80, '#18212c'); return; }

      // Ecological green / forests / parks / golf / riverside pitches (order -70; sport pitches -68 above park base)
      if (leisureSportSet.has(tg.leisure)) { addFlatPolygon(f, -68, tg.leisure === 'golf_course' ? '#2f6a4f' : '#33705a'); return; }
      if (leisureParkSet.has(tg.leisure)) { addFlatPolygon(f, -70, '#2c664c'); return; }
      if (naturalWoodSet.has(tg.natural)) { addFlatPolygon(f, -70, '#214c39'); return; }
      if (naturalGrassSet.has(tg.natural)) { addFlatPolygon(f, -70, '#387356'); return; }
      if (naturalShoreSet.has(tg.natural)) { addFlatPolygon(f, -70, '#2f5a4f'); return; }
      if (forestSet.has(tg.landuse)) { addFlatPolygon(f, -70, '#214c39'); return; }
      if (grassSet.has(tg.landuse)) { addFlatPolygon(f, -70, '#356e52'); return; }
      if (farmSet.has(tg.landuse)) { addFlatPolygon(f, -70, '#3a5a3a'); return; }
      if (tg.landuse === 'cemetery') { addFlatPolygon(f, -70, '#2c4a42'); return; }
    };

    for (const region of regions) {
      const idx = region.split('_')[1];
      const j = JSON.parse(fs.readFileSync(path.join(RAW_ROOT, region, `landuse_${idx}.geojson`), 'utf8'));
      for (const f of j.features) {
        const p = f.properties || {};
        processLandFeature(f, (p.type || 'way') + '/' + p.id);
      }
    }
    for (const supName of ['supplement_airport_port.geojson', 'supplement_green.geojson']) {
      const supPath = path.join(RAW_ROOT, supName);
      if (!fs.existsSync(supPath)) continue;
      const sj = JSON.parse(fs.readFileSync(supPath, 'utf8'));
      for (const f of sj.features || []) {
        const p = f.properties || {};
        processLandFeature(f, p.id != null ? (p.type || 'way') + '/' + p.id : null);
      }
      console.log(supName, 'merged:', (sj.features || []).length, 'features');
    }
  }
  // 2. Inland water polygons (rivers, moats, canals, ponds: order -60) + OSM MultiPolygon water relations & supplements
  {
    const seen = new Set();
    for (const region of regions) {
      const idx = region.split('_')[1];
      const j = JSON.parse(fs.readFileSync(path.join(RAW_ROOT, region, `water_${idx}.geojson`), 'utf8'));
      for (const f of j.features) {
        const p = f.properties || {}, key = (p.type || 'way') + '/' + p.id;
        if (seen.has(key)) continue; seen.add(key);
        const g = f.geometry;
        if (g && (g.type === 'Polygon' || g.type === 'MultiPolygon')) {
          addFlatPolygon(f, -60, '#123f50');
        }
      }
    }
    for (const extraName of ['water_relations.geojson', 'supplement_water.geojson', 'arakawa_water.geojson']) {
      const extraPath = path.join(RAW_ROOT, extraName);
      if (!fs.existsSync(extraPath)) continue;
      const rj = JSON.parse(fs.readFileSync(extraPath, 'utf8'));
      let added = 0;
      for (const f of rj.features || []) {
        const p = f.properties || {};
        const key = p.id != null ? (p.type || 'rel') + '/' + p.id : null;
        if (key) { if (seen.has(key)) continue; seen.add(key); }
        const g = f.geometry;
        if (g && (g.type === 'Polygon' || g.type === 'MultiPolygon')) {
          addFlatPolygon(f, -60, '#123f50');
          added++;
        }
      }
      console.log(extraName, 'merged:', added, 'features');
    }
  }
  // 3. Water lines (rivers, canals, streams: order -50)
  {
    const seen = new Set();
    const widths = { river: 12, canal: 8, stream: 4.5, drain: 2.4, ditch: 2.4 };
    for (const region of regions) {
      const idx = region.split('_')[1];
      const j = JSON.parse(fs.readFileSync(path.join(RAW_ROOT, region, `water_${idx}.geojson`), 'utf8'));
      for (const f of j.features) {
        const p = f.properties || {}, key = (p.type || 'way') + '/' + p.id;
        if (seen.has(key)) continue; seen.add(key);
        const ww = (p.tags || {}).waterway;
        if (widths[ww]) addRibbonLine(f, widths[ww], -50, '#2e6c80');
      }
    }
  }
  // 4. Roads strictly layered by hierarchy (tertiary -40 < secondary -35 < primary -30 < trunk -25 < motorway -20)
  {
    const seen = new Set();
    const widths = { motorway: 26, trunk: 22, primary: 16, secondary: 12, tertiary: 9, motorway_link: 10, trunk_link: 9, primary_link: 7, secondary_link: 6, tertiary_link: 5 };
    const colors = { motorway: '#9fadbb', trunk: '#94a2b1', primary: '#8897a7', secondary: '#7b8a9a', tertiary: '#6d7c8b', motorway_link: '#92a1b0', trunk_link: '#8896a6', primary_link: '#7d8c9c', secondary_link: '#728191', tertiary_link: '#63717f' };
    const orders = { tertiary_link: -42, tertiary: -40, secondary_link: -37, secondary: -35, primary_link: -32, primary: -30, trunk_link: -27, trunk: -25, motorway_link: -22, motorway: -20 };
    for (const region of regions) {
      const idx = region.split('_')[1];
      const j = JSON.parse(fs.readFileSync(path.join(RAW_ROOT, region, `roads_${idx}.geojson`), 'utf8'));
      for (const f of j.features) {
        const p = f.properties || {}, key = (p.type || 'way') + '/' + p.id;
        if (seen.has(key)) continue; seen.add(key);
        const hw = (p.tags || {}).highway;
        if (widths[hw]) addRibbonLine(f, widths[hw], orders[hw], colors[hw]);
      }
    }
  }
  // 5. Railways (order -10, always crisp above roads)
  {
    const seen = new Set();
    const widths = { rail: 4.6, subway: 2.6, light_rail: 3.2, monorail: 3.0, tram: 3.0 };
    const colors = { rail: '#c08a55', subway: '#ad7d58', light_rail: '#bd8a5e', monorail: '#bd8a5e', tram: '#bd8a5e' };
    for (const region of regions) {
      const idx = region.split('_')[1];
      const j = JSON.parse(fs.readFileSync(path.join(RAW_ROOT, region, `railways_${idx}.geojson`), 'utf8'));
      for (const f of j.features) {
        const p = f.properties || {}, key = (p.type || 'way') + '/' + p.id;
        if (seen.has(key)) continue; seen.add(key);
        const tg = p.tags || {}, rw = tg.railway;
        if (!widths[rw]) continue;
        if (tg.service && ['yard', 'siding', 'spur', 'crossover'].includes(tg.service)) continue;
        addRibbonLine(f, widths[rw], -10, colors[rw]);
      }
    }
  }

  const coordScale = maxAbsCoord / 32767;
  const invScale = 1 / coordScale;
  const sortedBuckets = [...buckets.values()].sort((a, b) => a.order - b.order || a.color.localeCompare(b.color));
  const chunks = [], groups = [];
  let byteOffset = 0, totalTriangles = 0;
  const appendAligned = (buf, align) => {
    const pad = (align - (byteOffset % align)) % align;
    if (pad) { chunks.push(Buffer.alloc(pad)); byteOffset += pad; }
    const start = byteOffset; chunks.push(buf); byteOffset += buf.byteLength; return start;
  };
  for (const b of sortedBuckets) {
    const vertCount = b.verts.n >> 1, indexCount = b.idx.n;
    if (!vertCount || !indexCount) continue;
    const qv = new Int16Array(b.verts.n), src = b.verts.a;
    for (let i = 0; i < b.verts.n; i++) {
      let q = Math.round(src[i] * invScale);
      if (q < -32767) q = -32767; else if (q > 32767) q = 32767;
      qv[i] = q;
    }
    const useU16 = vertCount <= 65535;
    const idxArr = useU16 ? Uint16Array.from(b.idx.a.subarray(0, indexCount)) : b.idx.a.subarray(0, indexCount);
    const vertByteOffset = appendAligned(Buffer.from(qv.buffer, qv.byteOffset, qv.byteLength), 2);
    const indexByteOffset = appendAligned(Buffer.from(idxArr.buffer, idxArr.byteOffset, idxArr.byteLength), useU16 ? 2 : 4);
    groups.push({ order: b.order, color: b.color, vertCount, indexCount, indexType: useU16 ? 'u16' : 'u32', vertByteOffset, indexByteOffset });
    totalTriangles += indexCount / 3;
  }
  const rawBuf = Buffer.concat(chunks);
  const gzBuf = zlib.gzipSync(rawBuf, { level: 9 });
  console.log('vector base DONE:', totalTriangles, 'tris,', groups.length, 'groups, raw', (rawBuf.byteLength / 1048576).toFixed(2), 'MB -> gz', (gzBuf.byteLength / 1048576).toFixed(2), 'MB in', Date.now() - t0, 'ms');
  return { gzBuf, meta: { triangles: totalTriangles, coordScale, groups, rawBytes: rawBuf.byteLength, gzBytes: gzBuf.byteLength } };
}

// ===========================================================================
// PART 2: 60 Parcels + Skyline + Exact + 200-Archetype Instanced Buildings
// ===========================================================================
const seedSrc = fs.readFileSync('src/engine/multi/data/realJapan60Land.ts', 'utf8');
const seedRe = /\{\s*id:\s*'([^']+)',\s*name:\s*'([^']+)',\s*district:\s*'([^']+)',\s*kind:\s*'([^']+)',\s*lon:\s*([0-9.]+),\s*lat:\s*([0-9.]+),\s*radiusM:\s*([0-9.]+)/g;
const parcels = []; let sm;
while ((sm = seedRe.exec(seedSrc))) parcels.push({ id: sm[1], name: sm[2], district: sm[3], kind: sm[4], lon: +sm[5], lat: +sm[6], radiusM: +sm[7] });
if (parcels.length < 60) throw new Error('parcel seed parse failed: ' + parcels.length);
const parcelStreams = new Map();
for (const p of parcels) {
  p.cx = (p.lon - CENTER.lon) * M_LON;
  p.cz = -(p.lat - CENTER.lat) * M_LAT;
  p.r2 = p.radiusM * p.radiusM;
  parcelStreams.set(p.id, new FootprintStream(1 << 14));
}
function findParcel(x, z) { for (const p of parcels) { const dx = x - p.cx, dz = z - p.cz; if (dx * dx + dz * dz <= p.r2) return p; } return null; }

function heightFallback(tags) {
  const b = String(tags.building || '').toLowerCase();
  if (['house', 'detached', 'semidetached_house', 'bungalow', 'villa', 'roof', 'greenhouse', 'shed', 'carport', 'garages', 'garage', 'kiosk', 'hut', 'cabin', 'barn', 'farm_auxiliary', 'stilt'].includes(b)) return 3.5;
  if (['apartments', 'residential', 'dormitory'].includes(b)) return 8.0;
  if (['commercial', 'office', 'retail', 'hotel', 'supermarket', 'department_store', 'mall'].includes(b)) return 10.5;
  if (['train_station', 'hospital', 'university', 'school', 'public', 'civic', 'government', 'townhall'].includes(b)) return 12.0;
  if (['industrial', 'warehouse', 'manufacture', 'factory'].includes(b)) return 8.5;
  return 6.4;
}
function resolveHeight(tags) {
  if (tags.height != null) { const m = String(tags.height).trim().match(/^([0-9]+(?:\.[0-9]+)?)/); if (m) { const h = parseFloat(m[1]); if (h > 0) return Math.max(2.5, Math.min(200, h)); } }
  if (tags['building:levels'] != null) { const l = parseFloat(tags['building:levels']); if (Number.isFinite(l) && l > 0) return Math.max(3, Math.min(200, l * 3)); }
  return heightFallback(tags);
}

function simplifyCanonical(points) {
  let pts = points.map((p) => [p[0], p[1]]); let changed = true;
  while (changed && pts.length > 3) {
    changed = false; const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i - 1 + pts.length) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
      const v1x = b[0] - a[0], v1y = b[1] - a[1], v2x = c[0] - b[0], v2y = c[1] - b[1];
      const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
      if (l1 < 1e-6 || l2 < 1e-6 || Math.abs((v1x * v2y - v1y * v2x) / (l1 * l2)) < 0.10) { changed = true; continue; }
      out.push(b);
    }
    pts = out;
  }
  if (pts.length < 3) return null;
  let area2 = 0; for (let i = 0; i < pts.length; i++) { const j = (i + 1) % pts.length; area2 += pts[i][0] * pts[j][1] - pts[j][0] * pts[i][1]; }
  if (area2 > 0) pts.reverse();
  const m = pts.length; let s = '', reflex = 0;
  for (let i = 0; i < m; i++) {
    const a = pts[(i - 1 + m) % m], b = pts[i], c = pts[(i + 1) % m];
    const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    const ch = cr < 0 ? 'R' : 'L'; s += ch; if (ch === 'L') reflex++;
  }
  let bestK = 0, best = s;
  for (let k = 1; k < m; k++) { const r = s.slice(k) + s.slice(0, k); if (r < best) { best = r; bestK = k; } }
  return { sig: best, pts: pts.slice(bestK).concat(pts.slice(0, bestK)), m, reflex };
}
function obbNormalize(xs, zs, n) {
  let mx = 0, mz = 0; for (let i = 0; i < n; i++) { mx += xs[i]; mz += zs[i]; } mx /= n; mz /= n;
  let sxx = 0, szz = 0, sxz = 0;
  for (let i = 0; i < n; i++) { const dx = xs[i] - mx, dz = zs[i] - mz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz; }
  const a = (Math.abs(sxx - szz) > 1e-7 || Math.abs(sxz) > 1e-7) ? 0.5 * Math.atan2(2 * sxz, sxx - szz) : 0;
  const ca = Math.cos(a), sa = Math.sin(a);
  let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
  for (let i = 0; i < n; i++) { const dx = xs[i] - mx, dz = zs[i] - mz; const u = dx * ca + dz * sa, v = -dx * sa + dz * ca; if (u < uMin) uMin = u; if (u > uMax) uMax = u; if (v < vMin) vMin = v; if (v > vMax) vMax = v; }
  const uExt = Math.max(0.5, uMax - uMin), vExt = Math.max(0.5, vMax - vMin);
  const cu = (uMin + uMax) / 2, cv = (vMin + vMax) / 2;
  const cx = mx + ca * cu - sa * cv, cz = mz + sa * cu + ca * cv;
  const swapped = uExt < vExt;
  const width = swapped ? vExt : uExt, depth = swapped ? uExt : vExt;
  const ux = swapped ? -sa : ca, uz = swapped ? ca : sa, vx = swapped ? -ca : -sa, vz = swapped ? -sa : ca;
  const points = new Array(n);
  for (let i = 0; i < n; i++) { const dx = xs[i] - cx, dz = zs[i] - cz; points[i] = [(dx * ux + dz * uz) / width, (dx * vx + dz * vz) / depth]; }
  return { cx, cz, width, depth, yaw: swapped ? -(a + Math.PI / 2) : -a, points };
}
function rasterMask(points) {
  const g = new Uint8Array(GRID * GRID), m = points.length;
  for (let r = 0; r < GRID; r++) {
    const y = (r + 0.5) / GRID - 0.5; const xs = [];
    for (let i = 0; i < m; i++) { const a = points[i], b = points[(i + 1) % m]; if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0])); }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      let c0 = Math.ceil((xs[k] + 0.5) * GRID - 0.5 - 1e-7), c1 = Math.floor((xs[k + 1] + 0.5) * GRID - 0.5 + 1e-7);
      if (c0 < 0) c0 = 0; if (c1 >= GRID) c1 = GRID - 1;
      for (let c = c0; c <= c1; c++) g[r * GRID + c] = 1;
    }
  }
  return g;
}
function iouMasks(a, b) { let inter = 0, union = 0; for (let i = 0; i < a.length; i++) { if (a[i] || b[i]) union++; if (a[i] && b[i]) inter++; } return union ? inter / union : 0; }
function rdpSimplifyClosed(points, tol) {
  let pts = points.map((p) => [p[0], p[1]]);
  while (pts.length > 4) {
    let best = -1, bestD = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i - 1 + pts.length) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
      const dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz);
      const d = len < 1e-9 ? Math.hypot(b[0] - a[0], b[1] - a[1]) : Math.abs((b[0] - a[0]) * dz - (b[1] - a[1]) * dx) / len;
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best < 0 || bestD > tol) break;
    pts.splice(best, 1);
  }
  return pts;
}
function partIdHash(key, partIndex) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619) >>> 0;
  return (Math.imul(h ^ (partIndex + 1), 0x9e3779b1) >>> 0);
}

// 200 archetypes
const palettes = [
  { px: rgb('#818a94'), nx: rgb('#919ca7'), pz: rgb('#89939d'), nz: rgb('#747d85'), roof: rgb('#a1adb9') },
  { px: rgb('#84837e'), nx: rgb('#95948e'), pz: rgb('#8c8b86'), nz: rgb('#777672'), roof: rgb('#a5a49e') },
  { px: rgb('#76828e'), nx: rgb('#8493a0'), pz: rgb('#7d8b97'), nz: rgb('#6a7580'), roof: rgb('#93a3b2') },
  { px: rgb('#8e8271'), nx: rgb('#a0937f'), pz: rgb('#978b78'), nz: rgb('#807566'), roof: rgb('#b2a38d') },
];
const newMesh = () => ({ p: [], c: [], tris: 0 });
const tri = (m, ax, ay, az, bx, by, bz, cx, cy, cz, col) => { m.p.push(ax, ay, az, bx, by, bz, cx, cy, cz); m.c.push(...col, ...col, ...col); m.tris++; };
const quad = (m, a, b, c, d, col) => { tri(m, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], col); tri(m, a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2], col); };
function addBox(m, x0, x1, z0, z1, y0, y1, pal, top = true) {
  quad(m, [x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], pal.px);
  quad(m, [x0, y0, z1], [x0, y0, z0], [x0, y1, z0], [x0, y1, z1], pal.nx);
  quad(m, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], pal.pz);
  quad(m, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], pal.nz);
  if (top) { tri(m, x0, y1, z1, x1, y1, z1, x1, y1, z0, pal.roof); tri(m, x0, y1, z1, x1, y1, z0, x0, y1, z0, pal.roof); }
}
function buildRectangleStyle(styleIndex) {
  const m = newMesh(), pal = palettes[styleIndex % palettes.length], kind = styleIndex % 8;
  const flat = kind === 0 || kind === 6, wallH = flat ? 1.0 : 0.58 + (styleIndex % 3) * 0.04;
  addBox(m, -0.5, 0.5, -0.5, 0.5, 0, wallH, pal, flat);
  if (!flat) {
    tri(m, -0.5, wallH, -0.5, -0.5, wallH, 0.5, -0.5, 1, 0, pal.px);
    tri(m, 0.5, wallH, 0.5, 0.5, wallH, -0.5, 0.5, 1, 0, pal.nx);
    quad(m, [-0.5, wallH, 0.5], [0.5, wallH, 0.5], [0.5, 1, 0], [-0.5, 1, 0], pal.roof);
    quad(m, [0.5, wallH, -0.5], [-0.5, wallH, -0.5], [-0.5, 1, 0], [0.5, 1, 0], pal.roof);
  }
  if (kind === 2 || kind === 7) {
    tri(m, -0.5, wallH, 0.5, 0.5, wallH, 0.5, 0, 1, 0, pal.roof);
    tri(m, 0.5, wallH, -0.5, -0.5, wallH, -0.5, 0, 1, 0, pal.roof);
    tri(m, 0.5, wallH, 0.5, 0.5, wallH, -0.5, 0, 1, 0, pal.roof);
    tri(m, -0.5, wallH, -0.5, -0.5, wallH, 0.5, 0, 1, 0, pal.roof);
  }
  if (kind === 3 || kind === 7) addBox(m, 0.2, 0.32, 0.08, 0.2, 0.5, 1.02, pal, true);
  if (kind === 4) addBox(m, -0.18, 0.18, 0.18, 0.48, wallH, 0.82, pal, true);
  if (kind === 5) addBox(m, -0.2, 0.2, -0.09, 0.09, 0.9, 1.04, pal, true);
  if (kind === 6) addBox(m, -0.24, 0.24, -0.22, 0.22, 1.0, 1.05, pal, true);
  return m;
}
function buildPolygonGeometry(points, variantSeed) {
  const m = newMesh(), pal = palettes[variantSeed % palettes.length], n = points.length;
  let area2 = 0; for (let i = 0; i < n; i++) { const j = (i + 1) % n; area2 += points[i][0] * points[j][1] - points[j][0] * points[i][1]; }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n; const dx = points[j][0] - points[i][0], dz = points[j][1] - points[i][1], len = Math.hypot(dx, dz);
    if (len < 1e-5) continue;
    const nx = (area2 > 0 ? dz : -dz) / len, col = nx < -0.25 ? pal.nx : nx > 0.25 ? pal.px : pal.pz;
    const a = points[i], b = points[j];
    tri(m, a[0], 0, a[1], b[0], 0, b[1], b[0], 1, b[1], col);
    tri(m, a[0], 0, a[1], b[0], 1, b[1], a[0], 1, a[1], col);
  }
  const faces = THREE.ShapeUtils.triangulateShape(points.map((p) => new THREE.Vector2(p[0], p[1])), []);
  for (const f of faces) { const a = points[f[0]], b = points[f[1]], c = points[f[2]]; tri(m, a[0], 1, a[1], b[0], 1, b[1], c[0], 1, c[1], pal.roof); }
  return m;
}

const fullSig = JSON.parse(fs.readFileSync(path.join(SHAPE_DIR, 'turn-signatures-full.json'), 'utf8')).signatures;
const topSigs = fullSig.slice(0, TOP_SIG_COUNT);
const restSigs = topSigs.filter((s) => s.sig !== 'RRRR');
const restWeights = restSigs.map((s) => Math.sqrt(s.count)), restSum = restWeights.reduce((a, b) => a + b, 0);
const restBudget = ARCH_BUDGET - RRRR_STYLES - QUAD_VARIANTS;
const restAlloc = restWeights.map((w) => Math.max(1, Math.floor((w / restSum) * restBudget)));
for (let i = 0, rem = restBudget - restAlloc.reduce((a, b) => a + b, 0); i < rem; i++) restAlloc[i % restAlloc.length]++;
const sigAlloc = new Map();
sigAlloc.set('RRRR', { sig: 'RRRR', count: topSigs.find((s) => s.sig === 'RRRR').count, variants: RRRR_STYLES });
restSigs.forEach((s, i) => sigAlloc.set(s.sig, { sig: s.sig, count: s.count, variants: restAlloc[i] }));

const sample = JSON.parse(fs.readFileSync(path.join(SHAPE_DIR, 'sample.json'), 'utf8')).items;
const sigSamples = new Map(); for (const s of topSigs) sigSamples.set(s.sig, []);
for (const it of sample) { const can = simplifyCanonical(it.points); if (!can) continue; const arr = sigSamples.get(can.sig); if (arr && arr.length < 12000) arr.push(can.pts); }
let rngState = 19850101 >>> 0;
const rnd = () => { rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0; return rngState / 4294967296; };
const flatPts = (pts) => { const out = new Float32Array(pts.length * 2); for (let i = 0; i < pts.length; i++) { out[i * 2] = pts[i][0]; out[i * 2 + 1] = pts[i][1]; } return out; };
const dist2 = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; } return s; };
function kmeansVariants(vectors, k) {
  const n = vectors.length; if (!n) return [new Float32Array(8)];
  k = Math.max(1, Math.min(k, n)); const centers = [vectors[0]];
  while (centers.length < k) {
    let best = -1, bestD = -1;
    for (let i = 0; i < n; i++) { let md = Infinity; for (const c of centers) { const d = dist2(vectors[i], c); if (d < md) md = d; } if (md > bestD) { bestD = md; best = i; } }
    centers.push(bestD <= 1e-12 ? vectors[Math.floor(rnd() * n)] : vectors[best]);
  }
  const dim = vectors[0].length;
  for (let iter = 0; iter < 14; iter++) {
    const sums = centers.map(() => new Float64Array(dim)), counts = new Int32Array(k);
    for (const v of vectors) { let best = 0, bd = Infinity; for (let c = 0; c < k; c++) { const d = dist2(v, centers[c]); if (d < bd) { bd = d; best = c; } } counts[best]++; const s = sums[best]; for (let d = 0; d < dim; d++) s[d] += v[d]; }
    for (let c = 0; c < k; c++) if (counts[c]) { const s = sums[c]; for (let d = 0; d < dim; d++) centers[c][d] = s[d] / counts[c]; }
  }
  return centers.map((c) => Float32Array.from(c));
}

const archetypes = [], sigVariants = new Map();
for (const s of topSigs) {
  const k = sigAlloc.get(s.sig).variants;
  let pointsList;
  if (s.sig === 'RRRR') pointsList = Array.from({ length: k }, () => [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]);
  else {
    const arr = sigSamples.get(s.sig) || [];
    if (!arr.length) pointsList = Array.from({ length: k }, () => [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]);
    else pointsList = kmeansVariants(arr.map(flatPts), k).map((c) => { const p = []; for (let i = 0; i < c.length; i += 2) p.push([c[i], c[i + 1]]); return p; });
  }
  const variants = [];
  for (let vi = 0; vi < k; vi++) {
    const pts = pointsList[vi], mesh = s.sig === 'RRRR' ? buildRectangleStyle(vi) : buildPolygonGeometry(pts, vi), id = archetypes.length;
    archetypes.push({ id, tris: mesh.tris, positions: mesh.p, colors: mesh.c });
    variants.push({ id, points: pts, mask: s.sig === 'RRRR' ? null : rasterMask(pts), styleKind: s.sig === 'RRRR' ? vi % 8 : -1 });
  }
  sigVariants.set(s.sig, variants);
}
const exactQuads = JSON.parse(fs.readFileSync(path.join(SHAPE_DIR, 'quad-archetype-samples.json'), 'utf8'));
const quadCenters = kmeansVariants(exactQuads.map((q) => flatPts(q.points)), QUAD_VARIANTS);
const quadVariants = [];
for (let vi = 0; vi < quadCenters.length; vi++) {
  const c = quadCenters[vi], pts = []; for (let i = 0; i < c.length; i += 2) pts.push([c[i], c[i + 1]]);
  const mesh = buildPolygonGeometry(pts, 100 + vi), id = archetypes.length;
  archetypes.push({ id, tris: mesh.tris, positions: mesh.p, colors: mesh.c });
  const v = { id, points: pts, mask: rasterMask(pts), styleKind: -1, isQuad: true };
  quadVariants.push(v); sigVariants.get('RRRR').push(v);
}

const rrrrFlat = sigVariants.get('RRRR').filter((v) => v.styleKind === 0 || v.styleKind === 6);
const rrrrPitched = sigVariants.get('RRRR').filter((v) => v.styleKind >= 0 && v.styleKind !== 0 && v.styleKind !== 6);
const flatBoxVariant = sigVariants.get('RRRR').find((v) => v.isQuad !== true && v.styleKind === 0);
const scalePoints = (pts, s) => pts.map((p) => [p[0] * s, p[1] * s]);
const squarePts = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
const rectScaledMasks = SHRINK_SCALES.map((s) => rasterMask(scalePoints(squarePts, s)));
const fullSquareMask = new Uint8Array(GRID * GRID).fill(1);
const rectCandidate = { points: squarePts, mask: fullSquareMask, isRect: true };
for (const arr of sigVariants.values()) for (const v of arr) if (v.styleKind < 0) v.scaledMasks = SHRINK_SCALES.map((s) => rasterMask(scalePoints(v.points, s)));

function fitScaleInside(maskP, scaledMasks) {
  for (let i = 0; i < scaledMasks.length; i++) {
    const q = scaledMasks[i]; let ok = true;
    for (let k = 0; k < q.length; k++) if (q[k] && !maskP[k]) { ok = false; break; }
    if (ok) return SHRINK_SCALES[i];
  }
  return 0;
}
function matchFootprint(can, maskOrig, area, h, tags, hash) {
  const variants = sigVariants.get(can.sig);
  let chosen = null, matchIoU = 0, shrinkScale = 1, bestCandidate = null;
  if (variants) {
    if (can.sig === 'RRRR') {
      const btag = String(tags.building || '').toLowerCase();
      const flatWant = area > 300 || h >= 14 || ['industrial', 'warehouse', 'manufacture', 'factory', 'commercial', 'office', 'retail', 'hotel', 'supermarket', 'department_store', 'mall'].includes(btag);
      const rectPool = flatWant ? rrrrFlat : rrrrPitched;
      const rectIoU = iouMasks(maskOrig, fullSquareMask);
      let bestQ = null, bestQi = 0;
      if (rectIoU < IOU_MIN) for (const q of quadVariants) { const qi = iouMasks(maskOrig, q.mask); if (qi > bestQi) { bestQi = qi; bestQ = q; } }
      bestCandidate = rectIoU >= bestQi ? rectCandidate : bestQ;
      if (rectIoU >= IOU_MIN) { matchIoU = rectIoU; chosen = rectPool[hash % rectPool.length]; }
      else if (bestQi >= IOU_MIN) { matchIoU = bestQi; chosen = bestQ; }
      else if (rectIoU >= bestQi) {
        matchIoU = rectIoU;
        if (matchIoU >= SHRINK_MIN_IOU) { shrinkScale = fitScaleInside(maskOrig, rectScaledMasks); if (shrinkScale >= SHRINK_MIN_SCALE) chosen = rectPool[hash % rectPool.length]; }
      } else {
        matchIoU = bestQi;
        if (matchIoU >= SHRINK_MIN_IOU) { shrinkScale = fitScaleInside(maskOrig, bestQ.scaledMasks); if (shrinkScale >= SHRINK_MIN_SCALE) chosen = bestQ; }
      }
    } else {
      const vec = flatPts(can.pts); let best = variants[0], bestD = Infinity;
      for (const v of variants) { const d = dist2(vec, flatPts(v.points)); if (d < bestD) { bestD = d; best = v; } }
      bestCandidate = best; matchIoU = iouMasks(maskOrig, best.mask);
      const largeComplex = area > LARGE_COMPLEX_AREA && can.reflex >= 2;
      if (matchIoU >= IOU_MIN) { if (!largeComplex || matchIoU >= LARGE_COMPLEX_IOU_MIN) chosen = best; }
      else {
        const minScale = largeComplex ? SHRINK_LARGE_MIN_SCALE : SHRINK_MIN_SCALE;
        const minIoU = largeComplex ? SHRINK_LARGE_MIN_IOU : SHRINK_MIN_IOU;
        if (matchIoU >= minIoU) { shrinkScale = fitScaleInside(maskOrig, best.scaledMasks); if (shrinkScale >= minScale) chosen = best; }
      }
    }
  }
  return { chosen, matchIoU, shrinkScale, bestCandidate };
}

// Collision index
const COLLISION_CELL = 25;
const gridKey = (ix, iz) => (ix + 32768) * 131072 + (iz + 32768);
function buildCollisionIndex() {
  const grid = new Map(), coords = new FloatBuilder(1 << 24), offsets = [0], ids = [], bboxes = [], seenB = new Set();
  for (const region of regions) {
    const idx = region.split('_')[1];
    const j = JSON.parse(fs.readFileSync(path.join(RAW_ROOT, region, `buildings_${idx}.geojson`), 'utf8'));
    for (const f of j.features) {
      const props = f.properties || {}, key = String(props.type || 'way') + '/' + props.id;
      if (seenB.has(key)) continue; seenB.add(key);
      if (!f.geometry) continue;
      const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
      let partIndex = 0;
      for (const poly of polys) {
        const outer = poly[0]; if (!outer || outer.length < 4) { partIndex++; continue; }
        let n = outer.length; if (outer[n - 1][0] === outer[0][0] && outer[n - 1][1] === outer[0][1]) n--;
        if (n < 3) { partIndex++; continue; }
        coords.ensure(2 * n); const base = coords.n;
        let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
        for (let i = 0; i < n; i++) {
          const x = (outer[i][0] - CENTER.lon) * M_LON, z = -(outer[i][1] - CENTER.lat) * M_LAT;
          coords.a[base + i * 2] = x; coords.a[base + i * 2 + 1] = z;
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
        }
        coords.n = base + 2 * n; offsets.push(coords.n);
        const pidx = ids.length; ids.push(partIdHash(key, partIndex)); bboxes.push(x0, z0, x1, z1);
        for (let ix = Math.floor(x0 / COLLISION_CELL), ix1 = Math.floor(x1 / COLLISION_CELL); ix <= ix1; ix++)
          for (let iz = Math.floor(z0 / COLLISION_CELL), iz1 = Math.floor(z1 / COLLISION_CELL); iz <= iz1; iz++) {
            const gk = gridKey(ix, iz); let arr = grid.get(gk); if (!arr) { arr = []; grid.set(gk, arr); } arr.push(pidx);
          }
        partIndex++;
      }
    }
    j.features = null;
  }
  return { grid, coords, offsets, ids, bboxes };
}
const pointInPolygonArray = (x, z, poly) => { let inside = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const xi = poly[i][0], zi = poly[i][1], xj = poly[j][0], zj = poly[j][1]; if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) inside = !inside; } return inside; };
const pointInPolygonCoords = (x, z, a, start, end) => { let inside = false; for (let i = start, j = end - 2; i < end; j = i, i += 2) { const xi = a[i], zi = a[i + 1], xj = a[j], zj = a[j + 1]; if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) inside = !inside; } return inside; };
const orient2 = (ax, az, bx, bz, cx, cz) => (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
const properSegmentCross = (a, b, c, d, eps = 1e-7) => { const o1 = orient2(a[0], a[1], b[0], b[1], c[0], c[1]), o2 = orient2(a[0], a[1], b[0], b[1], d[0], d[1]), o3 = orient2(c[0], c[1], d[0], d[1], a[0], a[1]), o4 = orient2(c[0], c[1], d[0], d[1], b[0], b[1]); return ((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps)) && ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps)); };
const prototypeWorldPolygon = (obb, pts) => { const c = Math.cos(obb.yaw), s = Math.sin(obb.yaw), ux = c, uz = -s, vx = s, vz = c; return pts.map((p) => [obb.cx + (p[0] * obb.width) * ux + (p[1] * obb.depth) * vx, obb.cz + (p[0] * obb.width) * uz + (p[1] * obb.depth) * vz]); };

function buildAll() {
  const tStart = Date.now();
  const vectorOut = buildVectorBase();
  const collisionIndex = buildCollisionIndex();

  const prototypeOverlapsBuildings = (obb, pts, selfId) => {
    const poly = prototypeWorldPolygon(obb, pts); let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const p of poly) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < z0) z0 = p[1]; if (p[1] > z1) z1 = p[1]; }
    const { grid, coords, offsets, ids, bboxes } = collisionIndex, ca = coords.a, checked = new Set();
    for (let ix = Math.floor(x0 / COLLISION_CELL), ix1 = Math.floor(x1 / COLLISION_CELL); ix <= ix1; ix++)
      for (let iz = Math.floor(z0 / COLLISION_CELL), iz1 = Math.floor(z1 / COLLISION_CELL); iz <= iz1; iz++) {
        const arr = grid.get(gridKey(ix, iz)); if (!arr) continue;
        for (const idx of arr) {
          if (checked.has(idx)) continue; checked.add(idx);
          if (ids[idx] === selfId) continue;
          if (bboxes[idx * 4] >= x1 || bboxes[idx * 4 + 2] <= x0 || bboxes[idx * 4 + 1] >= z1 || bboxes[idx * 4 + 3] <= z0) continue;
          const start = offsets[idx], end = offsets[idx + 1];
          for (const p of poly) if (pointInPolygonCoords(p[0], p[1], ca, start, end)) return true;
          for (let q = start; q < end; q += 2) if (pointInPolygonArray(ca[q], ca[q + 1], poly)) return true;
          for (let i = 0; i < poly.length; i++) {
            const a = poly[i], b = poly[(i + 1) % poly.length];
            for (let q = start, qj = end - 2; q < end; qj = q, q += 2) if (properSegmentCross(a, b, [ca[qj], ca[qj + 1]], [ca[q], ca[q + 1]])) return true;
          }
        }
      }
    return false;
  };
  const decomposeMaskRects = (mask, maxParts) => {
    const covered = new Uint8Array(mask.length), rects = [];
    for (let r = 0; r < GRID; r++) {
      let c = 0;
      while (c < GRID) {
        const idx = r * GRID + c; if (!mask[idx] || covered[idx]) { c++; continue; }
        let c2 = c + 1; while (c2 < GRID && mask[r * GRID + c2] && !covered[r * GRID + c2]) c2++;
        let r2 = r + 1; while (r2 < GRID) { let ok = true; for (let cc = c; cc < c2; cc++) if (!mask[r2 * GRID + cc] || covered[r2 * GRID + cc]) { ok = false; break; } if (!ok) break; r2++; }
        let c3 = c2; while (c3 < GRID) { let ok = true; for (let rr = r; rr < r2; rr++) if (!mask[rr * GRID + c3] || covered[rr * GRID + c3]) { ok = false; break; } if (!ok) break; c3++; }
        for (let rr = r; rr < r2; rr++) for (let cc = c; cc < c3; cc++) covered[rr * GRID + cc] = 1;
        rects.push({ x0: c, x1: c3, z0: r, z1: r2 }); if (rects.length > maxParts) return null; c = c3;
      }
    }
    return rects.length ? rects : null;
  };
  const orthogonalOrientation = (poly) => {
    let sc = 0, ss = 0, total = 0; const edges = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
      if (len < 1e-6) continue; const ang = Math.atan2(dz, dx);
      sc += len * Math.cos(4 * ang); ss += len * Math.sin(4 * ang); total += len; edges.push({ ang, len });
    }
    if (!edges.length) return { theta: 0, ortho: 0 };
    const theta = 0.25 * Math.atan2(ss, sc); let aligned = 0;
    for (const e of edges) { const d = e.ang - theta; if (Math.abs(Math.atan2(Math.sin(4 * d), Math.cos(4 * d)) / 4) < 0.21) aligned += e.len; }
    return { theta, ortho: aligned / total };
  };
  const compoundFromFootprint = (obb, polyNorm, selfId) => {
    const polyWorld = prototypeWorldPolygon(obb, polyNorm);
    const { theta, ortho } = orthogonalOrientation(polyWorld);
    if (ortho < COMPOUND_MIN_ORTHO) return null;
    const c = Math.cos(theta), s = Math.sin(theta);
    let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity; const rot = [];
    for (const p of polyWorld) { const u = p[0] * c + p[1] * s, v = -p[0] * s + p[1] * c; rot.push([u, v]); if (u < uMin) uMin = u; if (u > uMax) uMax = u; if (v < vMin) vMin = v; if (v > vMax) vMax = v; }
    const du = uMax - uMin, dv = vMax - vMin; if (du <= 1e-6 || dv <= 1e-6) return null;
    const mask = rasterMask(rot.map((p) => [(p[0] - uMin) / du - 0.5, (p[1] - vMin) / dv - 0.5]));
    const rects = decomposeMaskRects(mask, COMPOUND_MAX_PARTS); if (!rects) return null;
    const comps = [];
    for (const rect of rects) {
      const u0 = uMin + (rect.x0 / GRID) * du, u1 = uMin + (rect.x1 / GRID) * du, v0 = vMin + (rect.z0 / GRID) * dv, v1 = vMin + (rect.z1 / GRID) * dv;
      const uc = (u0 + u1) / 2, vc = (v0 + v1) / 2, width = u1 - u0, depth = v1 - v0;
      if (width <= 1e-5 || depth <= 1e-5) continue;
      const wx = uc * c - vc * s, wz = uc * s + vc * c, yaw = -theta;
      if (prototypeOverlapsBuildings({ cx: wx, cz: wz, yaw, width, depth }, squarePts, selfId)) return null;
      comps.push({ cx: wx, cz: wz, yaw, width, depth });
    }
    return comps.length ? comps : null;
  };

  const skyFp = new FootprintStream(1 << 20);
  const exactFp = new FootprintStream(1 << 21);
  const instFloat = new FloatBuilder(1 << 25);
  const instMeta = new Uint8Builder(1 << 23);
  const archetypeCounts = new Int32Array(ARCH_BUDGET);
  const tints = [[1, 1, 1], [0.94, 0.96, 0.98], [0.98, 0.95, 0.91], [0.92, 0.96, 0.93], [0.88, 0.90, 0.94], [0.96, 0.91, 0.87], [0.9, 0.9, 0.88], [0.95, 0.93, 0.97]].map((t) => t.map((v) => Math.round(v * 255)));

  const seen = new Set();
  let parcelParts = 0, skyParts = 0, exactParts = 0, instParts = 0, instancedBuildings = 0;
  for (const region of regions) {
    const idx = region.split('_')[1];
    const j = JSON.parse(fs.readFileSync(path.join(RAW_ROOT, region, `buildings_${idx}.geojson`), 'utf8'));
    for (const f of j.features) {
      const props = f.properties || {}, key = String(props.type || 'way') + '/' + props.id;
      if (seen.has(key)) continue; seen.add(key);
      if (!f.geometry) continue;
      const tags = props.tags || {}, h = resolveHeight(tags);
      const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
      let partIndex = 0;
      for (const poly of polys) {
        const outer = poly[0]; if (!outer || outer.length < 4) { partIndex++; continue; }
        let n = outer.length; if (outer[n - 1][0] === outer[0][0] && outer[n - 1][1] === outer[0][1]) n--;
        if (n < 3) { partIndex++; continue; }
        const xs = new Float32Array(n), zs = new Float32Array(n); let sx = 0, sz = 0;
        for (let i = 0; i < n; i++) { const x = (outer[i][0] - CENTER.lon) * M_LON, z = -(outer[i][1] - CENTER.lat) * M_LAT; xs[i] = x; zs[i] = z; sx += x; sz += z; }
        const parcel = findParcel(sx / n, sz / n);
        if (parcel) { parcelStreams.get(parcel.id).push(xs, zs, n, h); parcelParts++; partIndex++; continue; }
        if (h >= 25) { skyFp.push(xs, zs, n, h); skyParts++; partIndex++; continue; }
        let area2 = 0; for (let i = 0; i < n; i++) { const q = (i + 1) % n; area2 += xs[i] * zs[q] - xs[q] * zs[i]; }
        const area = Math.abs(area2) / 2;
        const obb = obbNormalize(xs, zs, n), can = simplifyCanonical(obb.points);
        const hash = ((Number(props.id) || 0) ^ Math.imul(partIndex + 1, 2654435761) ^ (n * 7919)) >>> 0;
        if (!can) { exactFp.push(xs, zs, n, h); exactParts++; partIndex++; continue; }
        const maskOrig = rasterMask(obb.points), selfId = partIdHash(key, partIndex);
        let result = matchFootprint(can, maskOrig, area, h, tags, hash);
        if (!result.chosen && n >= 5 && !(area > LARGE_COMPLEX_AREA && can.reflex >= 2)) {
          for (const tol of RDP_TOLERANCES) {
            const simp = rdpSimplifyClosed(obb.points, tol); if (simp.length >= n) continue;
            const c2 = simplifyCanonical(simp); if (!c2) continue;
            const r2 = matchFootprint(c2, maskOrig, area, h, tags, hash);
            if (r2.chosen) { result = r2; break; }
          }
        }
        if (!result.chosen && result.bestCandidate && !(area > LARGE_COMPLEX_AREA && can.reflex >= 2)) {
          const q = result.bestCandidate, qmask = q.mask; let fillArea = 0;
          for (let k = 0; k < maskOrig.length; k++) if (qmask[k] && !maskOrig[k]) fillArea++;
          if (fillArea === 0 || !prototypeOverlapsBuildings(obb, q.points, selfId)) {
            let chosenQ = q;
            if (q.isRect) {
              const btag = String(tags.building || '').toLowerCase();
              const flatWant = area > 300 || h >= 14 || ['industrial', 'warehouse', 'manufacture', 'factory', 'commercial', 'office', 'retail', 'hotel', 'supermarket', 'department_store', 'mall'].includes(btag);
              const pool = flatWant ? rrrrFlat : rrrrPitched; chosenQ = pool[hash % pool.length];
            }
            result = { chosen: chosenQ, matchIoU: result.matchIoU, shrinkScale: 1, bestCandidate: q };
          }
        }
        let compound = null;
        if (!result.chosen && area <= COMPOUND_MAX_AREA) compound = compoundFromFootprint(obb, can.pts, selfId);
        if (result.chosen) {
          instFloat.push6(obb.cx, obb.cz, obb.yaw, obb.width * result.shrinkScale, obb.depth * result.shrinkScale, h);
          instMeta.ensure(2); instMeta.a[instMeta.n++] = result.chosen.id; instMeta.a[instMeta.n++] = hash % tints.length;
          archetypeCounts[result.chosen.id]++; instParts++; instancedBuildings++;
        } else if (compound) {
          const tintIdx = hash % tints.length;
          for (const comp of compound) {
            instFloat.push6(comp.cx, comp.cz, comp.yaw, comp.width, comp.depth, h);
            instMeta.ensure(2); instMeta.a[instMeta.n++] = flatBoxVariant.id; instMeta.a[instMeta.n++] = tintIdx;
            archetypeCounts[flatBoxVariant.id]++;
          }
          instParts += compound.length; instancedBuildings++;
        } else {
          exactFp.push(xs, zs, n, h); exactParts++;
        }
        partIndex++;
      }
    }
    j.features = null;
  }

  // Pack 60 grouped parcel streams
  const parcelChunks = [], parcelMeta = [];
  let pByteOff = 0, parcelTriangles = 0;
  for (const p of parcels) {
    const st = parcelStreams.get(p.id), buf = st.buf.subarray();
    parcelChunks.push(buf);
    parcelMeta.push({
      id: p.id, name: p.name, district: p.district, kind: p.kind,
      lon: p.lon, lat: p.lat, cx: Math.round(p.cx * 10) / 10, cz: Math.round(p.cz * 10) / 10,
      radiusM: p.radiusM, topY: Math.round(st.maxH * 10) / 10, buildingCount: st.parts, triangles: st.triangles,
      byteOffset: pByteOff, byteLength: buf.byteLength,
    });
    pByteOff += buf.byteLength; parcelTriangles += st.triangles;
  }
  const parcelsGz = zlib.gzipSync(Buffer.concat(parcelChunks), { level: 9 });
  const skylineGz = zlib.gzipSync(skyFp.buf.subarray(), { level: 9 });
  const exactGz = zlib.gzipSync(exactFp.buf.subarray(), { level: 9 });

  // Pack archetypes
  let totalArchVerts = 0;
  for (const a of archetypes) { a.vertexStart = totalArchVerts; a.vertexCount = a.positions.length / 3; totalArchVerts += a.vertexCount; }
  const archPos = new Float32Array(totalArchVerts * 3), archCol = new Uint8Array(totalArchVerts * 3);
  for (const a of archetypes) { archPos.set(Float32Array.from(a.positions), a.vertexStart * 3); archCol.set(Uint8Array.from(a.colors), a.vertexStart * 3); }
  const archGz = zlib.gzipSync(Buffer.concat([
    Buffer.from(archPos.buffer, archPos.byteOffset, archPos.byteLength),
    Buffer.from(archCol.buffer, archCol.byteOffset, archCol.byteLength),
  ]), { level: 9 });

  // Counting-sort instances by archetypeId and quantize to 9B/instance SoA
  const N = instParts, xfSrc = instFloat.a, imSrc = instMeta.a;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  let minSx = Infinity, maxSx = -Infinity, minSz = Infinity, maxSz = -Infinity, minSy = Infinity, maxSy = -Infinity;
  for (let i = 0; i < N; i++) {
    const o = i * 6, cx = xfSrc[o], cz = xfSrc[o + 1], sx = xfSrc[o + 3], sz = xfSrc[o + 4], sy = xfSrc[o + 5];
    if (cx < minX) minX = cx; if (cx > maxX) maxX = cx; if (cz < minZ) minZ = cz; if (cz > maxZ) maxZ = cz;
    if (sx < minSx) minSx = sx; if (sx > maxSx) maxSx = sx; if (sz < minSz) minSz = sz; if (sz > maxSz) maxSz = sz;
    if (sy < minSy) minSy = sy; if (sy > maxSy) maxSy = sy;
  }
  minSx = Math.max(0.05, minSx); minSz = Math.max(0.05, minSz); minSy = Math.max(0.5, minSy);
  const invSpanX = 65535 / Math.max(1e-6, maxX - minX), invSpanZ = 65535 / Math.max(1e-6, maxZ - minZ);
  const logSxDen = Math.log(maxSx / minSx) || 1, logSzDen = Math.log(maxSz / minSz) || 1, logSyDen = Math.log(maxSy / minSy) || 1;
  const TWO_PI = Math.PI * 2;
  const archOffsets = new Int32Array(ARCH_BUDGET);
  for (let t = 0, acc = 0; t < ARCH_BUDGET; t++) { archOffsets[t] = acc; acc += archetypeCounts[t]; }
  const qx = new Uint16Array(N), qz = new Uint16Array(N), qYawTint = new Uint16Array(N);
  const qsx = new Uint8Array(N), qsz = new Uint8Array(N), qsy = new Uint8Array(N);
  const clampU8 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v), clampU16 = (v) => (v < 0 ? 0 : v > 65535 ? 65535 : v);
  for (let i = 0; i < N; i++) {
    const o = i * 6, m = i * 2, dst = archOffsets[imSrc[m]]++;
    qx[dst] = clampU16(Math.round((xfSrc[o] - minX) * invSpanX));
    qz[dst] = clampU16(Math.round((xfSrc[o + 1] - minZ) * invSpanZ));
    const yawNorm = ((xfSrc[o + 2] % TWO_PI) + TWO_PI) % TWO_PI;
    qYawTint[dst] = ((Math.round((yawNorm / TWO_PI) * 8192) & 8191) << 3) | (imSrc[m + 1] & 7);
    qsx[dst] = clampU8(Math.round((Math.log(Math.max(minSx, xfSrc[o + 3]) / minSx) / logSxDen) * 255));
    qsz[dst] = clampU8(Math.round((Math.log(Math.max(minSz, xfSrc[o + 4]) / minSz) / logSzDen) * 255));
    qsy[dst] = clampU8(Math.round((Math.log(Math.max(minSy, xfSrc[o + 5]) / minSy) / logSyDen) * 255));
  }
  const instGz = zlib.gzipSync(Buffer.concat([
    Buffer.from(qx.buffer, qx.byteOffset, qx.byteLength),
    Buffer.from(qz.buffer, qz.byteOffset, qz.byteLength),
    Buffer.from(qYawTint.buffer, qYawTint.byteOffset, qYawTint.byteLength),
    Buffer.from(qsx.buffer, qsx.byteOffset, qsx.byteLength),
    Buffer.from(qsz.buffer, qsz.byteOffset, qsz.byteLength),
    Buffer.from(qsy.buffer, qsy.byteOffset, qsy.byteLength),
  ]), { level: 9 });

  let instanceTriangles = 0; for (let i = 0; i < ARCH_BUDGET; i++) instanceTriangles += archetypeCounts[i] * archetypes[i].tris;
  const meta = {
    version: 'product-v10-js-bundle',
    world: WORLD,
    counts: {
      parcelParts, parcelTriangles,
      skylineParts: skyParts, skylineTriangles: skyFp.triangles,
      exactParts, exactTriangles: exactFp.triangles,
      instances: instParts, instancedBuildings, instanceTriangles,
      vectorTriangles: vectorOut.meta.triangles,
    },
    quantization: { minX, maxX, minZ, maxZ, minSx, maxSx, minSz, maxSz, minSy, maxSy, tints, totalArchVerts },
    archetypes: archetypes.map((a) => ({ id: a.id, tris: a.tris, vertexStart: a.vertexStart, vertexCount: a.vertexCount })),
    archetypeCounts: Array.from(archetypeCounts),
    parcels: parcelMeta,
    vector: vectorOut.meta,
  };

  // Write 3 lazy-loaded JS bundles (work identically under file:// and http://)
  const coreJs =
    '(function(G){var M=G.__MAP3D_V10__=G.__MAP3D_V10__||{};\n' +
    'M.meta=' + JSON.stringify(meta) + ';\n' +
    'M.archetypesB64="' + archGz.toString('base64') + '";\n' +
    'M.skylineFpB64="' + skylineGz.toString('base64') + '";\n' +
    'M.parcelsFpB64="' + parcelsGz.toString('base64') + '";\n' +
    'M.exactFpB64="' + exactGz.toString('base64') + '";\n' +
    '})(window);\n';
  const vectorJs =
    '(function(G){var M=G.__MAP3D_V10__=G.__MAP3D_V10__||{};\n' +
    'M.vectorB64="' + vectorOut.gzBuf.toString('base64') + '";\n' +
    '})(window);\n';
  const instancesJs =
    '(function(G){var M=G.__MAP3D_V10__=G.__MAP3D_V10__||{};\n' +
    'M.instancesB64="' + instGz.toString('base64') + '";\n' +
    '})(window);\n';

  fs.writeFileSync(path.join(OUT_DIR, 'v10-core.js'), coreJs);
  fs.writeFileSync(path.join(OUT_DIR, 'v10-vector.js'), vectorJs);
  fs.writeFileSync(path.join(OUT_DIR, 'v10-instances.js'), instancesJs);

  // Remove obsolete v1 hybrid assets
  for (const old of ['ground_albedo.png', 'ground_normal.png', 'manifest.json', 'parcels.pos.bin', 'parcels.col.bin', 'skyline.pos.bin', 'skyline.col.bin']) {
    const p = path.join(OUT_DIR, old);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }

  const mb = (n) => (n / 1048576).toFixed(2) + ' MB';
  const sCore = fs.statSync(path.join(OUT_DIR, 'v10-core.js')).size;
  const sVec = fs.statSync(path.join(OUT_DIR, 'v10-vector.js')).size;
  const sInst = fs.statSync(path.join(OUT_DIR, 'v10-instances.js')).size;
  console.log('PRODUCT MAP v10 DONE in', ((Date.now() - tStart) / 1000).toFixed(1) + 's');
  console.log('Files:', { 'v10-core.js': mb(sCore), 'v10-vector.js': mb(sVec), 'v10-instances.js': mb(sInst), total: mb(sCore + sVec + sInst) });
  console.log('Counts:', meta.counts);
}

buildAll();
