/**
 * Offline hybrid 3D map baker (Option 1):
 *   1. Bakes ALL 2.15M buildings + water + landuse + major roads/railways into
 *      2048×2048 ground_albedo.png and Sobel height-field ground_normal.png.
 *   2. Preserves ALL buildings (including 1-story houses, shops, warehouses) inside
 *      the 60 purchasable land parcels as grouped 3D meshes (parcels.pos.bin / parcels.col.bin)
 *      so each parcel can be individually recolored with true Z-buffer occlusion.
 *   3. Keeps tall skyline landmarks (height >= 25m) outside parcels as skyline.pos.bin / skyline.col.bin.
 *
 * Run via: npx tsx scripts/build-land-map-3d.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import * as THREE from '../lib/three/three.module.js';
import { REAL_JAPAN60_LAND_SEEDS } from '../src/engine/multi/data/realJapan60Land';

const RAW_ROOT = 'res/地图';
const OUT_DIR = 'img/map3d';
fs.mkdirSync(OUT_DIR, { recursive: true });

// Same projection constants as res/地图预览/data/world.json
const MIN_LON = 139.4486444;
const MAX_LON = 139.8209504;
const MIN_LAT = 35.419299;
const MAX_LAT = 35.7315479;
const CENTER_LON = (MIN_LON + MAX_LON) / 2;
const CENTER_LAT = (MIN_LAT + MAX_LAT) / 2;
const M_PER_DEG_LAT = 111320;
const M_PER_DEG_LON = 111320 * Math.cos(35.575 * Math.PI / 180);

const WORLD_MIN_X = (MIN_LON - CENTER_LON) * M_PER_DEG_LON;
const WORLD_MAX_X = (MAX_LON - CENTER_LON) * M_PER_DEG_LON;
const WORLD_MIN_Z = -(MAX_LAT - CENTER_LAT) * M_PER_DEG_LAT;
const WORLD_MAX_Z = -(MIN_LAT - CENTER_LAT) * M_PER_DEG_LAT;
const WORLD_W = WORLD_MAX_X - WORLD_MIN_X;
const WORLD_H = WORLD_MAX_Z - WORLD_MIN_Z;

const TEX_SIZE = 3072;
const SKYLINE_MIN_HEIGHT = 25; // meters for background skyline outside parcels

// ---------------------------------------------------------------------------
// Minimal zero-dependency PNG encoder (RGBA)
// ---------------------------------------------------------------------------
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[n] = c >>> 0;
}
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}
function writePngRGB(filePath: string, width: number, height: number, rgb: Uint8Array): void {
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    raw.set(rgb.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const idat = zlib.deflateSync(raw, { level: 6 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const png = Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
  fs.writeFileSync(filePath, png);
}

// ---------------------------------------------------------------------------
// Growable typed buffers
// ---------------------------------------------------------------------------
class FloatBuilder {
  a: Float32Array;
  n = 0;
  constructor(cap = 1 << 20) { this.a = new Float32Array(cap); }
  ensure(k: number) {
    if (this.n + k <= this.a.length) return;
    let cap = this.a.length;
    while (cap < this.n + k) cap *= 2;
    const next = new Float32Array(cap);
    next.set(this.a.subarray(0, this.n));
    this.a = next;
  }
  pushTri(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number) {
    this.ensure(9);
    const p = this.n, pa = this.a;
    pa[p] = ax; pa[p + 1] = ay; pa[p + 2] = az;
    pa[p + 3] = bx; pa[p + 4] = by; pa[p + 5] = bz;
    pa[p + 6] = cx; pa[p + 7] = cy; pa[p + 8] = cz;
    this.n = p + 9;
  }
}

class Uint8Builder {
  a: Uint8Array;
  n = 0;
  constructor(cap = 1 << 20) { this.a = new Uint8Array(cap); }
  ensure(k: number) {
    if (this.n + k <= this.a.length) return;
    let cap = this.a.length;
    while (cap < this.n + k) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.a.subarray(0, this.n));
    this.a = next;
  }
  pushTriColor(r: number, g: number, b: number) {
    this.ensure(9);
    const q = this.n, ca = this.a;
    ca[q] = r; ca[q + 1] = g; ca[q + 2] = b;
    ca[q + 3] = r; ca[q + 4] = g; ca[q + 5] = b;
    ca[q + 6] = r; ca[q + 7] = g; ca[q + 8] = b;
    this.n = q + 9;
  }
}

// ---------------------------------------------------------------------------
// Rasterizer helpers for 2048x2048 albedo & heightfield
// ---------------------------------------------------------------------------
const albedo = new Uint8Array(TEX_SIZE * TEX_SIZE * 3);
const heightField = new Float32Array(TEX_SIZE * TEX_SIZE);

// Base dark tactical land color (#151a22)
for (let i = 0; i < TEX_SIZE * TEX_SIZE; i++) {
  albedo[i * 3] = 21;
  albedo[i * 3 + 1] = 26;
  albedo[i * 3 + 2] = 34;
}

function worldToPxX(wx: number): number {
  return Math.floor(((wx - WORLD_MIN_X) / WORLD_W) * (TEX_SIZE - 1));
}
function worldToPxY(wz: number): number {
  return Math.floor(((wz - WORLD_MIN_Z) / WORLD_H) * (TEX_SIZE - 1));
}

function setPixel(px: number, py: number, r: number, g: number, b: number) {
  if (px < 0 || px >= TEX_SIZE || py < 0 || py >= TEX_SIZE) return;
  const idx = (py * TEX_SIZE + px) * 3;
  albedo[idx] = r;
  albedo[idx + 1] = g;
  albedo[idx + 2] = b;
}

function drawLinePx(x0: number, y0: number, x1: number, y1: number, r: number, g: number, b: number, thick = 1) {
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  let x = x0, y = y0;
  for (let steps = 0; steps < 4096; steps++) {
    setPixel(x, y, r, g, b);
    if (thick > 1) {
      setPixel(x + 1, y, r, g, b);
      setPixel(x, y + 1, r, g, b);
    }
    if (x === x1 && y === y1) break;
    const e2 = err * 2;
    if (e2 > -dy) { err -= dy; x += sx; }
    if (e2 < dx) { err += dx; y += sy; }
  }
}

function fillPolygonPx(ptsX: Int32Array, ptsY: Int32Array, n: number, r: number, g: number, b: number, hVal = 0) {
  let minY = TEX_SIZE, maxY = -1;
  for (let i = 0; i < n; i++) {
    if (ptsY[i]! < minY) minY = ptsY[i]!;
    if (ptsY[i]! > maxY) maxY = ptsY[i]!;
  }
  minY = Math.max(0, minY);
  maxY = Math.min(TEX_SIZE - 1, maxY);
  if (minY > maxY) return;
  const nodes: number[] = [];
  for (let y = minY; y <= maxY; y++) {
    nodes.length = 0;
    let j = n - 1;
    for (let i = 0; i < n; i++) {
      const yi = ptsY[i]!, yj = ptsY[j]!;
      if ((yi < y && yj >= y) || (yj < y && yi >= y)) {
        nodes.push(Math.round(ptsX[i]! + ((y - yi) / (yj - yi)) * (ptsX[j]! - ptsX[i]!)));
      }
      j = i;
    }
    if (nodes.length < 2) continue;
    nodes.sort((a, b) => a - b);
    for (let k = 0; k < nodes.length - 1; k += 2) {
      const xStart = Math.max(0, nodes[k]!);
      const xEnd = Math.min(TEX_SIZE - 1, nodes[k + 1]!);
      const rowOff = y * TEX_SIZE;
      for (let x = xStart; x <= xEnd; x++) {
        const idx = (rowOff + x) * 3;
        albedo[idx] = r;
        albedo[idx + 1] = g;
        albedo[idx + 2] = b;
        if (hVal > 0 && hVal > heightField[rowOff + x]!) {
          heightField[rowOff + x] = hVal;
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Parcel spatial descriptors
// ---------------------------------------------------------------------------
const parcels = REAL_JAPAN60_LAND_SEEDS.map((seed) => {
  const cx = (seed.lon - CENTER_LON) * M_PER_DEG_LON;
  const cz = -(seed.lat - CENTER_LAT) * M_PER_DEG_LAT;
  return {
    ...seed,
    cx,
    cz,
    r2: seed.radiusM * seed.radiusM,
    pos: new FloatBuilder(1 << 14),
    col: new Uint8Builder(1 << 14),
    buildingCount: 0,
    maxHeight: 12,
  };
});

function findContainingParcel(wx: number, wz: number) {
  let best: (typeof parcels)[number] | null = null;
  let bestD2 = Infinity;
  for (const p of parcels) {
    const dx = wx - p.cx;
    const dz = wz - p.cz;
    const d2 = dx * dx + dz * dz;
    if (d2 <= p.r2 && d2 < bestD2) {
      bestD2 = d2;
      best = p;
    }
  }
  return best;
}

function heightFallback(tags: Record<string, string | undefined>): number {
  const b = String(tags.building || '').toLowerCase();
  if (['house', 'detached', 'semidetached_house', 'bungalow', 'villa', 'roof', 'greenhouse', 'shed', 'carport', 'garages', 'garage', 'kiosk', 'hut', 'cabin', 'barn', 'farm_auxiliary', 'stilt'].includes(b)) return 3.5;
  if (['apartments', 'residential', 'dormitory'].includes(b)) return 8.0;
  if (['commercial', 'office', 'retail', 'hotel', 'supermarket', 'department_store', 'mall'].includes(b)) return 10.5;
  if (['train_station', 'hospital', 'university', 'school', 'public', 'civic', 'government', 'townhall'].includes(b)) return 12.0;
  if (['industrial', 'warehouse', 'manufacture', 'factory'].includes(b)) return 8.5;
  return 6.4;
}

function resolveHeight(tags: Record<string, string | undefined>): number {
  if (tags.height != null) {
    const m = String(tags.height).trim().match(/^([0-9]+(?:\.[0-9]+)?)/);
    if (m) {
      const h = parseFloat(m[1]!);
      if (h > 0) return Math.max(2.5, Math.min(200, h));
    }
  }
  if (tags['building:levels'] != null) {
    const l = parseFloat(tags['building:levels']!);
    if (Number.isFinite(l) && l > 0) return Math.max(3, Math.min(200, l * 3));
  }
  return heightFallback(tags);
}

// Exact Earclip roof triangulation via THREE.ShapeUtils (matches res/地图预览, zero missing faces on concave buildings)
function extrudeFootprint(
  xs: Float32Array,
  zs: Float32Array,
  n: number,
  h: number,
  posB: FloatBuilder,
  colB: Uint8Builder,
  isParcel: boolean,
) {
  let area2 = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    area2 += xs[i]! * zs[j]! - xs[j]! * zs[i]!;
  }
  // Neutral bright-to-shaded vertex colors for parcels so material.color tinting stays crisp & readable
  const roof = isParcel ? [242, 246, 250] : [201, 208, 216];
  const wallL = isParcel ? [206, 214, 224] : [149, 160, 173];
  const wallM = isParcel ? [176, 186, 198] : [120, 133, 146];
  const wallR = isParcel ? [146, 158, 172] : [95, 106, 118];

  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const dx = xs[j]! - xs[i]!, dz = zs[j]! - zs[i]!;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) continue;
    const nx = area2 > 0 ? dz / len : -dz / len;
    const col = nx < -0.25 ? wallL : nx > 0.25 ? wallR : wallM;
    posB.pushTri(xs[i]!, 0, zs[i]!, xs[j]!, 0, zs[j]!, xs[j]!, h, zs[j]!);
    colB.pushTriColor(col[0]!, col[1]!, col[2]!);
    posB.pushTri(xs[i]!, 0, zs[i]!, xs[j]!, h, zs[j]!, xs[i]!, h, zs[i]!);
    colB.pushTriColor(col[0]!, col[1]!, col[2]!);
  }
  const contour = new Array<THREE.Vector2>(n);
  for (let ci = 0; ci < n; ci++) contour[ci] = new THREE.Vector2(xs[ci]!, zs[ci]!);
  const faces = THREE.ShapeUtils.triangulateShape(contour, []);
  for (let fi = 0; fi < faces.length; fi++) {
    const fce = faces[fi]!;
    posB.pushTri(
      xs[fce[0]!]!, h, zs[fce[0]!]!,
      xs[fce[1]!]!, h, zs[fce[1]!]!,
      xs[fce[2]!]!, h, zs[fce[2]!]!,
    );
    colB.pushTriColor(roof[0]!, roof[1]!, roof[2]!);
  }
}

const regions = fs.readdirSync(RAW_ROOT)
  .filter((d) => /^region_\d+$/.test(d))
  .sort((a, b) => parseInt(a.split('_')[1]!, 10) - parseInt(b.split('_')[1]!, 10));

const tStart = Date.now();
console.log(`Baking hybrid 3D map from ${regions.length} regions...`);

// Pass 1: Landuse & Water polygons onto ground_albedo.png
for (const region of regions) {
  const idx = region.split('_')[1]!;
  for (const kind of ['landuse', 'water'] as const) {
    const file = path.join(RAW_ROOT, region, `${kind}_${idx}.geojson`);
    if (!fs.existsSync(file)) continue;
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const f of j.features) {
      const g = f.geometry;
      if (!g) continue;
      const tags = (f.properties && f.properties.tags) || {};
      let r = 24, gg = 31, b = 40;
      if (kind === 'water') {
        r = 12; gg = 24; b = 38;
      } else {
        const lu = String(tags.landuse || tags.leisure || tags.natural || '');
        if (/park|forest|grass|wood|garden|golf|meadow|recreation/.test(lu)) { r = 22; gg = 38; b = 32; }
        else if (/industrial|port|railway/.test(lu)) { r = 29; gg = 33; b = 42; }
        else if (/commercial|retail/.test(lu)) { r = 32; gg = 36; b = 46; }
        else continue;
      }
      const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
      for (const poly of polys) {
        const outer = poly[0];
        if (!outer || outer.length < 4) continue;
        const n = outer.length;
        const px = new Int32Array(n), py = new Int32Array(n);
        for (let k = 0; k < n; k++) {
          const wx = (outer[k][0] - CENTER_LON) * M_PER_DEG_LON;
          const wz = -(outer[k][1] - CENTER_LAT) * M_PER_DEG_LAT;
          px[k] = worldToPxX(wx);
          py[k] = worldToPxY(wz);
        }
        fillPolygonPx(px, py, n, r, gg, b, 0);
      }
    }
  }
}
console.log(`Pass 1 (landuse/water) done in ${Date.now() - tStart}ms`);

// Pass 2: Major roads & railways onto ground_albedo.png
for (const region of regions) {
  const idx = region.split('_')[1]!;
  for (const kind of ['roads', 'railways'] as const) {
    const file = path.join(RAW_ROOT, region, `${kind}_${idx}.geojson`);
    if (!fs.existsSync(file)) continue;
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const f of j.features) {
      const g = f.geometry;
      if (!g) continue;
      const tags = (f.properties && f.properties.tags) || {};
      let r = 48, gg = 56, b = 68, thick = 1;
      if (kind === 'railways') {
        r = 76; gg = 68; b = 52; thick = 1;
      } else {
        const hw = String(tags.highway || '');
        if (/motorway|trunk/.test(hw)) { r = 92; gg = 74; b = 48; thick = 2; }
        else if (/primary|secondary/.test(hw)) { r = 56; gg = 64; b = 78; thick = 1; }
        else continue;
      }
      const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
      for (const line of lines) {
        for (let k = 0; k < line.length - 1; k++) {
          const x0 = worldToPxX((line[k][0] - CENTER_LON) * M_PER_DEG_LON);
          const y0 = worldToPxY(-(line[k][1] - CENTER_LAT) * M_PER_DEG_LAT);
          const x1 = worldToPxX((line[k + 1][0] - CENTER_LON) * M_PER_DEG_LON);
          const y1 = worldToPxY(-(line[k + 1][1] - CENTER_LAT) * M_PER_DEG_LAT);
          drawLinePx(x0, y0, x1, y1, r, gg, b, thick);
        }
      }
    }
  }
}
console.log(`Pass 2 (roads/railways) done in ${Date.now() - tStart}ms`);

// Pass 3: Buildings -> bake ALL into heightfield/albedo, keep parcel buildings + tall skyline as 3D meshes
const skylinePos = new FloatBuilder(1 << 22);
const skylineCol = new Uint8Builder(1 << 22);
const seenBuildings = new Set<string>();
let totalBuildings = 0;
let skylineBuildings = 0;
let parcelBuildings = 0;

for (const region of regions) {
  const idx = region.split('_')[1]!;
  const file = path.join(RAW_ROOT, region, `buildings_${idx}.geojson`);
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const f of j.features) {
    const props = f.properties || {};
    const key = String(props.type || 'way') + '/' + props.id;
    if (seenBuildings.has(key)) continue;
    seenBuildings.add(key);
    totalBuildings++;
    const g = f.geometry;
    if (!g) continue;
    const h = resolveHeight(props.tags || {});
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    for (const poly of polys) {
      const outer = poly[0];
      if (!outer || outer.length < 4) continue;
      let n = outer.length;
      if (outer[n - 1][0] === outer[0][0] && outer[n - 1][1] === outer[0][1]) n--;
      if (n < 3) continue;
      const xs = new Float32Array(n);
      const zs = new Float32Array(n);
      let sumX = 0, sumZ = 0;
      for (let vi = 0; vi < n; vi++) {
        const wx = (outer[vi][0] - CENTER_LON) * M_PER_DEG_LON;
        const wz = -(outer[vi][1] - CENTER_LAT) * M_PER_DEG_LAT;
        xs[vi] = wx;
        zs[vi] = wz;
        sumX += wx;
        sumZ += wz;
      }
      const cx = sumX / n;
      const cz = sumZ / n;

      // Rasterize actual building footprint bounding-box/polygon onto ground albedo & heightfield
      // so low-rise urban fabric forms crisp blocks instead of 1px salt-and-pepper noise.
      let minPx = TEX_SIZE, maxPx = -1, minPy = TEX_SIZE, maxPy = -1;
      for (let vi = 0; vi < n; vi++) {
        const vx = worldToPxX(xs[vi]!);
        const vy = worldToPxY(zs[vi]!);
        if (vx < minPx) minPx = vx;
        if (vx > maxPx) maxPx = vx;
        if (vy < minPy) minPy = vy;
        if (vy > maxPy) maxPy = vy;
      }
      minPx = Math.max(0, minPx); maxPx = Math.min(TEX_SIZE - 1, maxPx);
      minPy = Math.max(0, minPy); maxPy = Math.min(TEX_SIZE - 1, maxPy);
      if (minPx <= maxPx && minPy <= maxPy) {
        const shade = Math.min(118, 52 + Math.round(h * 1.4));
        const bR = shade, bG = Math.min(126, shade + 6), bB = Math.min(138, shade + 13);
        const cappedH = Math.min(24, h);
        if (maxPx - minPx <= 2 && maxPy - minPy <= 2) {
          for (let py = minPy; py <= maxPy; py++) {
            const rowOff = py * TEX_SIZE;
            for (let px = minPx; px <= maxPx; px++) {
              const off = rowOff + px;
              if (cappedH > heightField[off]!) heightField[off] = cappedH;
              albedo[off * 3] = bR;
              albedo[off * 3 + 1] = bG;
              albedo[off * 3 + 2] = bB;
            }
          }
        } else {
          const pxs = new Int32Array(n), pys = new Int32Array(n);
          for (let vi = 0; vi < n; vi++) {
            pxs[vi] = worldToPxX(xs[vi]!);
            pys[vi] = worldToPxY(zs[vi]!);
          }
          fillPolygonPx(pxs, pys, n, bR, bG, bB, cappedH);
        }
      }

      const parcel = findContainingParcel(cx, cz);
      if (parcel) {
        // Keep ALL buildings inside purchasable parcels (including low-rise houses/shops/warehouses!)
        extrudeFootprint(xs, zs, n, h, parcel.pos, parcel.col, true);
        parcel.buildingCount++;
        if (h > parcel.maxHeight) parcel.maxHeight = h;
        parcelBuildings++;
      } else if (h >= SKYLINE_MIN_HEIGHT) {
        // Keep tall landmarks outside parcels as 3D skyline skeleton
        extrudeFootprint(xs, zs, n, h, skylinePos, skylineCol, false);
        skylineBuildings++;
      }
    }
  }
}
console.log(`Pass 3 (buildings) done in ${Date.now() - tStart}ms`, { totalBuildings, parcelBuildings, skylineBuildings });

// Light 3x3 smoothing pass on heightField to produce clean, artifact-free Sobel normals
const smoothH = new Float32Array(TEX_SIZE * TEX_SIZE);
for (let y = 1; y < TEX_SIZE - 1; y++) {
  const row = y * TEX_SIZE;
  for (let x = 1; x < TEX_SIZE - 1; x++) {
    smoothH[row + x] = (
      heightField[row - TEX_SIZE + x - 1]! + 2 * heightField[row - TEX_SIZE + x]! + heightField[row - TEX_SIZE + x + 1]! +
      2 * heightField[row + x - 1]! + 4 * heightField[row + x]! + 2 * heightField[row + x + 1]! +
      heightField[row + TEX_SIZE + x - 1]! + 2 * heightField[row + TEX_SIZE + x]! + heightField[row + TEX_SIZE + x + 1]!
    ) / 16;
  }
}

// Generate clean tangent-space Sobel normal map from smoothed heightField
const normalRgb = new Uint8Array(TEX_SIZE * TEX_SIZE * 3);
const strength = 0.09;
for (let y = 0; y < TEX_SIZE; y++) {
  const ym = Math.max(0, y - 1);
  const yp = Math.min(TEX_SIZE - 1, y + 1);
  for (let x = 0; x < TEX_SIZE; x++) {
    const xm = Math.max(0, x - 1);
    const xp = Math.min(TEX_SIZE - 1, x + 1);
    const tl = smoothH[ym * TEX_SIZE + xm]!;
    const t = smoothH[ym * TEX_SIZE + x]!;
    const tr = smoothH[ym * TEX_SIZE + xp]!;
    const l = smoothH[y * TEX_SIZE + xm]!;
    const r = smoothH[y * TEX_SIZE + xp]!;
    const bl = smoothH[yp * TEX_SIZE + xm]!;
    const b = smoothH[yp * TEX_SIZE + x]!;
    const br = smoothH[yp * TEX_SIZE + xp]!;
    const dx = ((tr + 2 * r + br) - (tl + 2 * l + bl)) * strength;
    const dy = ((bl + 2 * b + br) - (tl + 2 * t + tr)) * strength;
    const nz = 1.0;
    const invLen = 1 / Math.hypot(dx, dy, nz);
    const idx = (y * TEX_SIZE + x) * 3;
    normalRgb[idx] = Math.round(((-dx * invLen) * 0.5 + 0.5) * 255);
    normalRgb[idx + 1] = Math.round(((-dy * invLen) * 0.5 + 0.5) * 255);
    normalRgb[idx + 2] = Math.round(((nz * invLen) * 0.5 + 0.5) * 255);
  }
}

writePngRGB(path.join(OUT_DIR, 'ground_albedo.png'), TEX_SIZE, TEX_SIZE, albedo);
writePngRGB(path.join(OUT_DIR, 'ground_normal.png'), TEX_SIZE, TEX_SIZE, normalRgb);

// Write skyline binary
const skyPosBuf = Buffer.from(skylinePos.a.buffer, 0, skylinePos.n * 4);
const skyColBuf = Buffer.from(skylineCol.a.buffer, 0, skylineCol.n);
fs.writeFileSync(path.join(OUT_DIR, 'skyline.pos.bin'), skyPosBuf);
fs.writeFileSync(path.join(OUT_DIR, 'skyline.col.bin'), skyColBuf);

// Merge 60 parcels into one contiguous buffer with exact vertex ranges
let totalParcelFloats = 0;
let totalParcelBytes = 0;
for (const p of parcels) {
  totalParcelFloats += p.pos.n;
  totalParcelBytes += p.col.n;
}
const mergedParcelPos = new Float32Array(totalParcelFloats);
const mergedParcelCol = new Uint8Array(totalParcelBytes);
let fOffset = 0;
let cOffset = 0;
const parcelManifest = parcels.map((p) => {
  const vertexStart = fOffset / 3;
  const vertexCount = p.pos.n / 3;
  mergedParcelPos.set(p.pos.a.subarray(0, p.pos.n), fOffset);
  mergedParcelCol.set(p.col.a.subarray(0, p.col.n), cOffset);
  fOffset += p.pos.n;
  cOffset += p.col.n;
  return {
    id: p.id,
    name: p.name,
    district: p.district,
    kind: p.kind,
    cx: Math.round(p.cx * 10) / 10,
    cz: Math.round(p.cz * 10) / 10,
    topY: Math.round(p.maxHeight * 10) / 10,
    radiusM: p.radiusM,
    buildingCount: p.buildingCount,
    vertexStart,
    vertexCount,
  };
});

fs.writeFileSync(path.join(OUT_DIR, 'parcels.pos.bin'), Buffer.from(mergedParcelPos.buffer));
fs.writeFileSync(path.join(OUT_DIR, 'parcels.col.bin'), Buffer.from(mergedParcelCol.buffer));

const manifest = {
  version: 'map3d-hybrid-v1',
  world: {
    minX: WORLD_MIN_X,
    maxX: WORLD_MAX_X,
    minZ: WORLD_MIN_Z,
    maxZ: WORLD_MAX_Z,
    widthM: Math.round(WORLD_W),
    heightM: Math.round(WORLD_H),
  },
  stats: {
    totalBuildingsBaked: totalBuildings,
    skylineBuildings,
    skylineVertices: skylinePos.n / 3,
    parcelBuildings,
    parcelVertices: totalParcelFloats / 3,
  },
  files: {
    groundAlbedo: 'ground_albedo.png',
    groundNormal: 'ground_normal.png',
    skylinePos: 'skyline.pos.bin',
    skylineCol: 'skyline.col.bin',
    parcelsPos: 'parcels.pos.bin',
    parcelsCol: 'parcels.col.bin',
  },
  parcels: parcelManifest,
};

fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

const files = fs.readdirSync(OUT_DIR);
let totalBytes = 0;
for (const fn of files) {
  const sz = fs.statSync(path.join(OUT_DIR, fn)).size;
  totalBytes += sz;
  console.log(`  ${fn.padEnd(22)} ${(sz / 1024 / 1024).toFixed(2)} MB`);
}
console.log(`Total img/map3d size: ${(totalBytes / 1024 / 1024).toFixed(2)} MB (built in ${Date.now() - tStart}ms)`);
