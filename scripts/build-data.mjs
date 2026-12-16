#!/usr/bin/env node
/**
 * Builds public/floods.json from the Dartmouth Flood Observatory (DFO)
 * Global Active Archive of Large Flood Events shapefile (1985–2019),
 * archived in the Cloud to Street / MODIS Global Flood Database repository.
 *
 *   npm run data
 *
 * - Downloads dfo_polys_20191203.shp & .dbf once into scripts/.cache.
 * - Parses all polygon geometries and DBF attribute tables with zero dependencies.
 * - Classifies each event into one of six hydrological flood types and six continental regions.
 * - Projects each polygon to local km around its centroid, computes Polsby-Popper compactness,
 *   PCA major-axis orientation & elongation, and resamples a clean 24-vertex closed contour.
 *
 * Requires Node 20+ (global fetch). No external dependencies.
 */
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, 'scripts', '.cache');
const SHP_PATH = join(CACHE, 'dfo_polys_20191203.shp');
const DBF_PATH = join(CACHE, 'dfo_polys_20191203.dbf');
const OUT_PATH = join(ROOT, 'public', 'floods.json');

const BASE_URL =
  'https://raw.githubusercontent.com/cloudtostreet/MODIS_GlobalFloodDatabase/main/data/shp_files';

const N_VERTS = 24;
const KM_PER_DEG = 111.19;
const D2R = Math.PI / 180;

async function downloadFile(url, dest) {
  if (existsSync(dest)) {
    console.log(`Using cached ${dest}`);
    return;
  }
  mkdirSync(CACHE, { recursive: true });
  console.log(`Downloading ${url}…`);
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Download failed (${url}): HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
}

function readDbf(path) {
  const buf = readFileSync(path);
  const numRec = buf.readUInt32LE(4);
  const hdrLen = buf.readUInt16LE(8);
  const recLen = buf.readUInt16LE(10);
  const fields = [];
  let off = 32;
  while (off < hdrLen && buf[off] !== 0x0d) {
    const name = buf
      .subarray(off, off + 11)
      .toString('latin1')
      .replace(/\0.*$/, '');
    const len = buf[off + 16];
    fields.push({ name, len });
    off += 32;
  }
  const records = [];
  let pos = hdrLen;
  for (let i = 0; i < numRec; i++) {
    const deleted = buf[pos] === 0x2a;
    let p = pos + 1;
    const rec = {};
    for (const f of fields) {
      rec[f.name] = buf
        .subarray(p, p + f.len)
        .toString('latin1')
        .trim();
      p += f.len;
    }
    pos += recLen;
    records.push(deleted ? null : rec);
  }
  return records;
}

function readShpPolygons(path) {
  const buf = readFileSync(path);
  const rings = [];
  let off = 100;
  while (off + 8 <= buf.length) {
    const contentWords = buf.readInt32BE(off + 4);
    const bodyStart = off + 8;
    const bodyLen = contentWords * 2;
    const shapeType = buf.readInt32LE(bodyStart);
    if (shapeType !== 5) {
      rings.push(null);
      off = bodyStart + bodyLen;
      continue;
    }
    const numParts = buf.readInt32LE(bodyStart + 36);
    const numPoints = buf.readInt32LE(bodyStart + 40);
    const parts = [];
    for (let i = 0; i < numParts; i++) {
      parts.push(buf.readInt32LE(bodyStart + 44 + i * 4));
    }
    const ptsOff = bodyStart + 44 + numParts * 4;
    // Choose the ring with the largest enclosed area (dominant flood footprint)
    let bestRing = null;
    let bestArea = -1;
    for (let pi = 0; pi < numParts; pi++) {
      const s = parts[pi];
      const e = pi + 1 < numParts ? parts[pi + 1] : numPoints;
      const ring = [];
      for (let i = s; i < e; i++) {
        const x = buf.readDoubleLE(ptsOff + i * 16);
        const y = buf.readDoubleLE(ptsOff + i * 16 + 8);
        ring.push([x, y]);
      }
      if (ring.length < 3) continue;
      let a2 = 0;
      for (let i = 0; i < ring.length; i++) {
        const [x1, y1] = ring[i];
        const [x2, y2] = ring[(i + 1) % ring.length];
        a2 += x1 * y2 - x2 * y1;
      }
      const a = Math.abs(a2) * 0.5;
      if (a > bestArea) {
        bestArea = a;
        bestRing = ring;
      }
    }
    rings.push(bestRing);
    off = bodyStart + bodyLen;
  }
  return rings;
}

const COUNTRY_FIX = {
  Phillipines: 'Philippines',
  Philipines: 'Philippines',
  'Comoros islands': 'Comoros',
  'United States': 'USA',
  'United States of America': 'USA',
  'Viet Nam': 'Vietnam',
  'Burma/Myanmar': 'Myanmar',
  Burma: 'Myanmar',
  'Democratic  Republic of the Congo': 'DR Congo',
  'Democratic Republic of the Congo': 'DR Congo',
  'Democratic Republic of Congo': 'DR Congo',
  'Republic of the Congo': 'Congo',
  'Russian Federation': 'Russia',
  'South Korea': 'South Korea',
  'Korea, South': 'South Korea',
  'North Korea': 'North Korea',
  'Korea, North': 'North Korea',
  'Papua New  Guinea': 'Papua New Guinea',
  'Trinidad & Tobago': 'Trinidad and Tobago',
  'Bosnia-Herzegovina': 'Bosnia & Herzegovina',
  'Czech Republic': 'Czechia',
  UK: 'United Kingdom',
};

function cleanCountry(raw) {
  const s = raw.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
  if (!s || s === '0') return '';
  return COUNTRY_FIX[s] ?? s;
}

function classifyType(raw) {
  const s = (raw || '').toLowerCase();
  if (
    /cyclone|hurricane|typhoon|tropical storm|storm surge|tidal surge|tsunami|coastal|superstorm|tropical depression/.test(
      s,
    )
  ) {
    return 'cyclone';
  }
  if (/monsoon/.test(s)) return 'monsoon';
  if (/snow|ice|glacial|avalanche|melt|thaw/.test(s)) return 'snowmelt';
  if (/dam|levy|levee|reservoir|dyke|dike|canal|embankment/.test(s)) return 'dam';
  if (/torrential|brief|flash|cloudburst|thunderstorm|convective|downpour/.test(s)) return 'torrential';
  return 'rain';
}

function cleanCause(raw) {
  const s = (raw || '').replace(/\s+/g, ' ').trim();
  if (!s || s === '0') return 'Heavy Rain';
  return s.replace(/(^|[\s/-])([a-z])/g, (_, a, b) => a + b.toUpperCase());
}

/** Assigns one of 6 continental regions using country overrides + accurate lat/lon bounds. */
function classifyRegion(country, lat, lon) {
  const c = country.toLowerCase();
  if (
    /australia|new zealand|papua new guinea|fiji|samoa|solomon|vanuatu|tonga|new caledonia|guam|micronesia|palau|kiribati/.test(
      c,
    )
  ) {
    return 'OC';
  }
  if (
    /usa|canada|mexico|guatemala|honduras|nicaragua|costa rica|panama|belize|el salvador|cuba|haiti|dominican|jamaica|puerto rico|bahamas|trinidad|barbados|st\.|saint/.test(
      c,
    )
  ) {
    return 'NA';
  }
  if (
    /brazil|argentina|chile|peru|colombia|venezuela|ecuador|bolivia|paraguay|uruguay|guyana|suriname/.test(c)
  ) {
    return 'SA';
  }
  if (
    /united kingdom|france|germany|italy|spain|portugal|poland|romania|ukraine|netherlands|belgium|switzerland|austria|czech|hungary|greece|sweden|norway|finland|denmark|ireland|bulgaria|serbia|croatia|bosnia|slovakia|slovenia|albania|macedonia|moldova|belarus|lithuania|latvia|estonia|iceland|montenegro|kosovo|luxembourg|malta|cyprus/.test(
      c,
    )
  ) {
    return 'EU';
  }
  if (/russia/.test(c)) return lon < 60 ? 'EU' : 'AS';
  if (/turkey/.test(c)) return lon < 30 ? 'EU' : 'AS';
  if (
    /china|india|pakistan|bangladesh|indonesia|philippines|vietnam|thailand|myanmar|japan|korea|malaysia|nepal|sri lanka|afghanistan|iran|iraq|saudi|yemen|oman|syria|jordan|israel|lebanon|cambodia|laos|taiwan|mongolia|kazakhstan|uzbekistan|tajikistan|kyrgyzstan|turkmenistan|azerbaijan|georgia|armenia|bhutan|timor|brunei|singapore|uae|kuwait|qatar/.test(
      c,
    )
  ) {
    return 'AS';
  }
  // Geographic fallback
  if (lon < -30) return lat >= 12 ? 'NA' : 'SA';
  if (lon >= 110 && lat < -10) return 'OC';
  if (lon >= -25 && lon <= 52 && lat < 36) return 'AF';
  if (lon >= -25 && lon <= 45 && lat >= 36) return 'EU';
  return 'AS';
}

function parseDate(s) {
  if (!/^\d{8}$/.test(s)) return null;
  const y = Number(s.slice(0, 4));
  const m = Number(s.slice(4, 6));
  const d = Number(s.slice(6, 8));
  if (y < 1980 || y > 2026 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const ms = Date.UTC(y, m - 1, d);
  const y0 = Date.UTC(y, 0, 1);
  const y1 = Date.UTC(y + 1, 0, 1);
  return {
    year: y,
    iso: `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`,
    ms,
    dec: y + (ms - y0) / (y1 - y0),
  };
}

/** One gentle Chaikin corner-cutting pass for coarse hand-digitized polygons. */
function chaikinClosed(pts) {
  const n = pts.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    out.push([a[0] * 0.78 + b[0] * 0.22, a[1] * 0.78 + b[1] * 0.22]);
    out.push([a[0] * 0.22 + b[0] * 0.78, a[1] * 0.22 + b[1] * 0.78]);
  }
  return out;
}

/** Uniformly resamples a closed polygon perimeter into exactly N vertices. */
function resampleClosed(pts, count) {
  const n = pts.length;
  const cum = [0];
  let total = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cum.push(total);
  }
  if (total < 1e-6) return null;
  const out = [];
  let seg = 0;
  for (let k = 0; k < count; k++) {
    const target = (k / count) * total;
    while (seg < n - 1 && cum[seg + 1] < target) seg++;
    const segLen = cum[seg + 1] - cum[seg];
    const f = segLen > 1e-9 ? (target - cum[seg]) / segLen : 0;
    const a = pts[seg];
    const b = pts[(seg + 1) % n];
    out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
  }
  return out;
}

const N_SPINE = 10;

/**
 * Extracts a curved medial-axis flow spine (upstream -> downstream) directly from
 * the flood polygon by slicing perpendicular to its PCA major axis.
 */
function extractTrajectory(ptsKm, ang) {
  const ca = Math.cos(-ang);
  const sa = Math.sin(-ang);
  const rot = ptsKm.map(([x, y]) => [x * ca - y * sa, x * sa + y * ca]);

  let uMin = Infinity;
  let uMax = -Infinity;
  for (const [u] of rot) {
    if (u < uMin) uMin = u;
    if (u > uMax) uMax = u;
  }
  const span = Math.max(1e-3, uMax - uMin);
  const n = rot.length;

  const stations = [];
  for (let k = 0; k < N_SPINE; k++) {
    const f = 0.04 + (k / (N_SPINE - 1)) * 0.92;
    const uk = uMin + f * span;
    const vs = [];
    for (let i = 0; i < n; i++) {
      const [u1, v1] = rot[i];
      const [u2, v2] = rot[(i + 1) % n];
      if ((u1 <= uk && u2 > uk) || (u2 <= uk && u1 > uk)) {
        const t = (uk - u1) / (u2 - u1);
        vs.push(v1 + t * (v2 - v1));
      }
    }
    let vMid = 0;
    let halfW = span * 0.08;
    if (vs.length >= 2) {
      vs.sort((a, b) => a - b);
      // Use median/envelope midpoint so indented bays still stay inside the main channel
      const lo = vs[0];
      const hi = vs[vs.length - 1];
      vMid = (lo + hi) * 0.5;
      halfW = Math.max(0.5, (hi - lo) * 0.5);
    } else {
      // Nearest vertex fallback at tips
      let bestD = Infinity;
      for (const [u, v] of rot) {
        const d = Math.abs(u - uk);
        if (d < bestD) {
          bestD = d;
          vMid = v;
        }
      }
    }
    stations.push({ u: uk, v: vMid, w: halfW });
  }

  // Orient downstream: flow toward the broader floodplain/delta half
  let wLeft = 0;
  let wRight = 0;
  for (let k = 0; k < N_SPINE; k++) {
    if (k < N_SPINE / 2) wLeft += stations[k].w;
    else wRight += stations[k].w;
  }
  if (wLeft > wRight * 1.03) {
    stations.reverse();
  }

  // Gentle smoothing on interior stations so the medial axis curves organically
  const smooth = stations.map((st, k) => {
    if (k === 0 || k === N_SPINE - 1) return st;
    return {
      u: st.u,
      v: stations[k - 1].v * 0.25 + st.v * 0.5 + stations[k + 1].v * 0.25,
      w: stations[k - 1].w * 0.2 + st.w * 0.6 + stations[k + 1].w * 0.2,
    };
  });

  // Rotate back into geographic km frame (east, north)
  const cb = Math.cos(ang);
  const sb = Math.sin(ang);
  const tx = [];
  const ty = [];
  const tw = [];
  let totalLen = 0;
  for (let k = 0; k < N_SPINE; k++) {
    const x = smooth[k].u * cb - smooth[k].v * sb;
    const y = smooth[k].u * sb + smooth[k].v * cb;
    tx.push(x);
    ty.push(y);
    tw.push(smooth[k].w);
    if (k > 0) totalLen += Math.hypot(x - tx[k - 1], y - ty[k - 1]);
  }
  const straight = Math.max(1, Math.hypot(tx[N_SPINE - 1] - tx[0], ty[N_SPINE - 1] - ty[0]));
  const sinu = Math.min(4, Math.max(1, totalLen / straight));
  const r1 = (v) => Math.round(v * 10) / 10;
  return {
    len: Math.round(totalLen),
    sinu: Math.round(sinu * 100) / 100,
    tx: tx.map(r1),
    ty: ty.map(r1),
    tw: tw.map((w) => Math.max(1, Math.round(w))),
  };
}

const TYPE_DEPTH_BIAS = {
  dam: 0.14,
  cyclone: 0.08,
  monsoon: 0.07,
  snowmelt: 0.03,
  rain: 0,
  torrential: -0.05,
};

/**
 * Estimates a relative inundation depth index in [0.08, 1.00] from recurrence severity,
 * flood persistence (duration), and flood mechanism.
 */
function estimateDepth(sev, dur, type) {
  const sevScore = sev === 2 ? 0.92 : sev === 1.5 ? 0.58 : 0.22;
  const durScore = Math.min(1, Math.log10(Math.max(1, dur)) / Math.log10(90));
  const mechScore = Math.min(1, Math.max(0, 0.5 + (TYPE_DEPTH_BIAS[type] ?? 0)));
  const raw = 0.56 * sevScore + 0.34 * durScore + 0.1 * mechScore;
  return Math.round(Math.min(1, Math.max(0.08, raw)) * 100) / 100;
}

/** Computes polygon centroid, area, perimeter, compactness, PCA major-axis angle, elongation & trajectory spine. */
function analyzePolygon(rawRing, refLon, refLat) {
  if (!rawRing || rawRing.length < 3) return null;
  let ring = rawRing;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (Math.abs(first[0] - last[0]) < 1e-9 && Math.abs(first[1] - last[1]) < 1e-9) {
    ring = ring.slice(0, -1);
  }
  if (ring.length < 3) return null;

  const cosLat = Math.max(0.15, Math.cos(refLat * D2R));
  let ptsKm = ring.map(([lon, lat]) => {
    let dLon = lon - refLon;
    if (dLon > 180) dLon -= 360;
    else if (dLon < -180) dLon += 360;
    return [dLon * KM_PER_DEG * cosLat, (lat - refLat) * KM_PER_DEG];
  });

  let a2 = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ptsKm.length; i++) {
    const [x1, y1] = ptsKm[i];
    const [x2, y2] = ptsKm[(i + 1) % ptsKm.length];
    const cross = x1 * y2 - x2 * y1;
    a2 += cross;
    cx += (x1 + x2) * cross;
    cy += (y1 + y2) * cross;
  }
  const area = Math.abs(a2) * 0.5;
  if (area < 0.5) return null;
  cx /= 3 * a2;
  cy /= 3 * a2;

  if (a2 < 0) ptsKm.reverse();
  ptsKm = ptsKm.map(([x, y]) => [x - cx, y - cy]);

  if (ptsKm.length < 18) {
    ptsKm = chaikinClosed(ptsKm);
  }

  const sampled = resampleClosed(ptsKm, N_VERTS);
  if (!sampled) return null;

  let sArea2 = 0;
  let perim = 0;
  for (let i = 0; i < N_VERTS; i++) {
    const [x1, y1] = sampled[i];
    const [x2, y2] = sampled[(i + 1) % N_VERTS];
    sArea2 += x1 * y2 - x2 * y1;
    perim += Math.hypot(x2 - x1, y2 - y1);
  }
  const sArea = Math.abs(sArea2) * 0.5;
  if (sArea < 0.5 || perim < 1e-3) return null;

  const comp = Math.min(1, Math.max(0.05, (4 * Math.PI * sArea) / (perim * perim)));

  let cxx = 0;
  let cyy = 0;
  let cxy = 0;
  for (const [x, y] of sampled) {
    cxx += x * x;
    cyy += y * y;
    cxy += x * y;
  }
  cxx /= N_VERTS;
  cyy /= N_VERTS;
  cxy /= N_VERTS;
  const ang = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  const tr = cxx + cyy;
  const diff = Math.hypot(cxx - cyy, 2 * cxy);
  const l1 = Math.max(1e-6, (tr + diff) * 0.5);
  const l2 = Math.max(1e-6, (tr - diff) * 0.5);
  const elong = Math.min(10, Math.max(1, Math.sqrt(l1 / l2)));

  // Extract medial-axis flow trajectory from the full un-decimated polygon
  const traj = extractTrajectory(ptsKm, ang);

  const trueLon = refLon + cx / (KM_PER_DEG * cosLat);
  const trueLat = refLat + cy / KM_PER_DEG;

  const r1 = (v) => Math.round(v * 10) / 10;
  return {
    lat: r1(Math.max(-85, Math.min(85, trueLat))),
    lon: r1((((trueLon + 180) % 360) + 360) % 360 - 180),
    comp: Math.round(comp * 100) / 100,
    elong: Math.round(elong * 100) / 100,
    ang: Math.round(ang * 1000) / 1000,
    len: traj.len,
    sinu: traj.sinu,
    x: sampled.map((p) => r1(p[0])),
    y: sampled.map((p) => r1(p[1])),
    tx: traj.tx,
    ty: traj.ty,
    tw: traj.tw,
  };
}

await downloadFile(`${BASE_URL}/dfo_polys_20191203.shp`, SHP_PATH);
await downloadFile(`${BASE_URL}/dfo_polys_20191203.dbf`, DBF_PATH);

console.log('Parsing DFO shapefile & attributes…');
const recs = readDbf(DBF_PATH);
const rings = readShpPolygons(SHP_PATH);
if (recs.length !== rings.length) {
  throw new Error(`Record mismatch: ${recs.length} DBF vs ${rings.length} SHP`);
}

const out = [];
for (let i = 0; i < recs.length; i++) {
  const r = recs[i];
  const ring = rings[i];
  if (!r || !ring) continue;

  const began = parseDate(r.Began);
  const ended = parseDate(r.Ended) ?? began;
  if (!began) continue;

  const dur = Math.max(1, Math.round((ended.ms - began.ms) / 86400000) + 1);
  const area = Number(r.Area);
  const sevRaw = Number(r.Severity);
  const sev = sevRaw >= 1.75 ? 2 : sevRaw >= 1.25 ? 1.5 : 1;
  const lon = Number(r.long);
  const lat = Number(r.lat);
  if (!Number.isFinite(area) || area <= 0 || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
  if (Math.abs(lat) > 85 || Math.abs(lon) > 180) continue;

  const poly = analyzePolygon(ring, lon, lat);
  if (!poly) continue;

  const country = cleanCountry(r.Country) || 'Unknown';
  const other = cleanCountry(r.OtherCount);
  const type = classifyType(r.MainCause);
  const cause = cleanCause(r.MainCause);
  const region = classifyRegion(country, poly.lat, poly.lon);
  const mag = Math.round(Math.log10(dur * sev * area) * 100) / 100;
  const depth = estimateDepth(sev, dur, type);
  const dead = Math.max(0, Math.round(Number(r.Dead) || 0));
  const disp = Math.max(0, Math.round(Number(r.Displaced) || 0));

  const item = {
    id: r.ID || String(i + 1),
    country,
    region,
    hemi: poly.lat >= 0 ? 'N' : 'S',
    type,
    cause,
    year: began.year,
    began: began.iso,
    ended: ended.iso,
    t0: Math.round(began.dec * 1000) / 1000,
    dur,
    area: Math.round(area),
    sev,
    mag,
    depth,
    len: poly.len,
    sinu: poly.sinu,
    dead,
    disp,
    lat: poly.lat,
    lon: poly.lon,
    comp: poly.comp,
    elong: poly.elong,
    ang: poly.ang,
    x: poly.x,
    y: poly.y,
    tx: poly.tx,
    ty: poly.ty,
    tw: poly.tw,
  };
  if (other && other !== country) item.other = other;
  out.push(item);
}

out.sort((a, b) => a.t0 - b.t0 || Number(a.id) - Number(b.id));

mkdirSync(dirname(OUT_PATH), { recursive: true });
writeFileSync(OUT_PATH, JSON.stringify(out));

const byType = out.reduce((m, f) => ((m[f.type] = (m[f.type] ?? 0) + 1), m), {});
const byRegion = out.reduce((m, f) => ((m[f.region] = (m[f.region] ?? 0) + 1), m), {});
console.log(`Wrote ${out.length} floods to ${OUT_PATH}`);
console.log('By type:', byType);
console.log('By region:', byRegion);
