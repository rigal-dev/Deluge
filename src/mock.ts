import { FLOOD_TYPES, type Flood, type Region, type Severity } from './types';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const REGIONS: ReadonlyArray<{ region: Region; country: string; lat: number; lon: number }> = [
  { region: 'AS', country: 'Bangladesh', lat: 24, lon: 90 },
  { region: 'AS', country: 'China', lat: 31, lon: 114 },
  { region: 'NA', country: 'USA', lat: 36, lon: -91 },
  { region: 'SA', country: 'Brazil', lat: -15, lon: -48 },
  { region: 'EU', country: 'Germany', lat: 50, lon: 11 },
  { region: 'AF', country: 'Mozambique', lat: -19, lon: 35 },
  { region: 'OC', country: 'Australia', lat: -26, lon: 149 },
];

/** Lightweight synthetic fallback shown only if public/floods.json fails to fetch. */
export function generateMockFloods(count = 160): Flood[] {
  const rand = mulberry32(20261216);
  const out: Flood[] = [];
  for (let i = 0; i < count; i++) {
    const loc = REGIONS[Math.floor(rand() * REGIONS.length)];
    const type = FLOOD_TYPES[Math.floor(rand() * FLOOD_TYPES.length)];
    const year = 1985 + Math.floor(rand() * 35);
    const t0 = year + rand() * 0.95;
    const dur = Math.max(1, Math.round(Math.pow(10, rand() * 1.9)));
    const area = Math.round(Math.pow(10, 3 + rand() * 2.8));
    const sev: Severity = rand() > 0.8 ? 2 : rand() > 0.6 ? 1.5 : 1;
    const mag = Math.round(Math.log10(dur * sev * area) * 100) / 100;
    const r = Math.sqrt(area / Math.PI);
    const elong = 1 + rand() * 2.2;
    const ang = (rand() - 0.5) * Math.PI;
    const x: number[] = [];
    const y: number[] = [];
    const n = 24;
    const p1 = rand() * Math.PI * 2;
    const p2 = rand() * Math.PI * 2;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const wobble = 1 + 0.16 * Math.sin(3 * a + p1) + 0.09 * Math.cos(5 * a + p2);
      const lx = Math.cos(a) * r * Math.sqrt(elong) * wobble;
      const ly = (Math.sin(a) * r) / Math.sqrt(elong) * wobble;
      x.push(Math.round((lx * Math.cos(ang) - ly * Math.sin(ang)) * 10) / 10);
      y.push(Math.round((lx * Math.sin(ang) + ly * Math.cos(ang)) * 10) / 10);
    }
    const tx: number[] = [];
    const ty: number[] = [];
    const tw: number[] = [];
    const halfMaj = r * Math.sqrt(elong);
    const halfMin = r / Math.sqrt(elong);
    const bend = (rand() - 0.5) * halfMin * 0.7;
    for (let k = 0; k < 10; k++) {
      const f = k / 9;
      const u = (f - 0.5) * 2 * halfMaj * 0.92;
      const v = Math.sin(f * Math.PI) * bend;
      tx.push(Math.round((u * Math.cos(ang) - v * Math.sin(ang)) * 10) / 10);
      ty.push(Math.round((u * Math.sin(ang) + v * Math.cos(ang)) * 10) / 10);
      tw.push(Math.max(1, Math.round(halfMin * (0.45 + 0.55 * Math.sin(f * Math.PI)))));
    }
    const lat = Math.round((loc.lat + (rand() - 0.5) * 10) * 10) / 10;
    const lon = Math.round((loc.lon + (rand() - 0.5) * 14) * 10) / 10;
    const depth = Math.round(Math.min(1, Math.max(0.1, (sev === 2 ? 0.8 : sev === 1.5 ? 0.55 : 0.25) + rand() * 0.18)) * 100) / 100;
    out.push({
      id: `mock-${i + 1}`,
      country: loc.country,
      region: loc.region,
      hemi: lat >= 0 ? 'N' : 'S',
      type,
      cause: type === 'monsoon' ? 'Monsoonal Rain' : 'Heavy Rain',
      year,
      began: `${year}-06-01`,
      ended: `${year}-06-10`,
      t0: Math.round(t0 * 1000) / 1000,
      dur,
      area,
      sev,
      mag,
      depth,
      len: Math.round(halfMaj * 1.9),
      sinu: Math.round((1.02 + rand() * 0.25) * 100) / 100,
      dead: Math.round(rand() * 40),
      disp: Math.round(rand() * 25000),
      lat,
      lon,
      comp: Math.round((0.35 + rand() * 0.55) * 100) / 100,
      elong: Math.round(elong * 100) / 100,
      ang: Math.round(ang * 1000) / 1000,
      x,
      y,
      tx,
      ty,
      tw,
    });
  }
  return out.sort((a, b) => a.t0 - b.t0);
}
