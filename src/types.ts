export type Region = 'NA' | 'SA' | 'EU' | 'AF' | 'AS' | 'OC';
export type Hemisphere = 'N' | 'S';
export type FloodType = 'rain' | 'torrential' | 'cyclone' | 'monsoon' | 'snowmelt' | 'dam';
/** DFO recurrence severity class: 1 (Large, 10-20 yr), 1.5 (Very Large, 20-100 yr), 2 (Extreme, >100 yr). */
export type Severity = 1 | 1.5 | 2;

export const FLOOD_TYPES: readonly FloodType[] = [
  'rain',
  'torrential',
  'cyclone',
  'monsoon',
  'snowmelt',
  'dam',
];

export const FLOOD_TYPE_META: Record<
  FloodType,
  { label: string; short: string; legend: string; title: string; color: string; rgb: readonly [number, number, number] }
> = {
  rain: {
    label: 'Heavy Rain',
    short: 'Heavy Rain',
    legend: 'Heavy Rain',
    title: 'Widespread riverine and prolonged rainfall flooding',
    color: '#3B82F6',
    rgb: [59, 130, 246],
  },
  torrential: {
    label: 'Torrential',
    short: 'Flash / Torrential',
    legend: 'Torrential',
    title: 'Brief torrential downpours, cloudbursts and flash floods',
    color: '#06B6D4',
    rgb: [6, 182, 212],
  },
  monsoon: {
    label: 'Monsoon',
    short: 'Monsoon',
    legend: 'Monsoon',
    title: 'Seasonal monsoonal basin inundations',
    color: '#10B981',
    rgb: [16, 185, 129],
  },
  cyclone: {
    label: 'Cyclone & Surge',
    short: 'Cyclone / Surge',
    legend: 'Cyclone',
    title: 'Tropical & extratropical cyclones, storm surges and tsunamis',
    color: '#F59E0B',
    rgb: [245, 158, 11],
  },
  snowmelt: {
    label: 'Snow & Ice',
    short: 'Snow / Ice Melt',
    legend: 'Snow & Ice',
    title: 'Spring snowmelt, river ice jams and glacial outbursts',
    color: '#E0F2FE',
    rgb: [224, 242, 254],
  },
  dam: {
    label: 'Dam & Levee',
    short: 'Dam / Levee',
    legend: 'Dam / Levee',
    title: 'Dam or levee breaches and emergency reservoir releases',
    color: '#F43F5E',
    rgb: [244, 63, 94],
  },
};

export const SEVERITIES: readonly Severity[] = [1, 1.5, 2];

export const SEVERITY_META: Record<Severity, { label: string; short: string; desc: string; color: string }> = {
  1: { label: 'Large', short: 'Class 1', desc: '10–20 yr recurrence', color: '#38BDF8' },
  1.5: { label: 'Very Large', short: 'Class 1.5', desc: '20–100 yr recurrence', color: '#F59E0B' },
  2: { label: 'Extreme', short: 'Class 2', desc: '>100 yr recurrence', color: '#F43F5E' },
};

/** One normalized global flood event with its geographic polygon contour (see /public/floods.json). */
export interface Flood {
  id: string;
  country: string;
  other?: string;
  region: Region;
  hemi: Hemisphere;
  type: FloodType;
  cause: string;
  year: number;
  began: string;
  ended: string;
  /** Onset time as decimal year (e.g. 2010.578). */
  t0: number;
  /** Duration in days (>= 1). */
  dur: number;
  /** Reported affected footprint area (km²). */
  area: number;
  /** DFO recurrence severity class: 1, 1.5, or 2. */
  sev: Severity;
  /** DFO Flood Magnitude: log10(duration * severity * area). */
  mag: number;
  /** Fatalities reported. */
  dead: number;
  /** Displaced population reported. */
  disp: number;
  /** Centroid latitude (deg). */
  lat: number;
  /** Centroid longitude (deg). */
  lon: number;
  /** Polsby-Popper compactness (4*pi*A / P^2, 0..1). */
  comp: number;
  /** Major-to-minor principal axis elongation ratio (>= 1). */
  elong: number;
  /** Principal major axis angle in radians (counter-clockwise from east). */
  ang: number;
  /** Estimated relative inundation depth index (0..1, derived from severity, duration & flood type). */
  depth: number;
  /** Curved medial-axis trajectory length (km). */
  len: number;
  /** Trajectory sinuosity (curved length / straight end-to-end distance). */
  sinu: number;
  /** Resampled closed contour vertices: km east of centroid. */
  x: number[];
  /** Resampled closed contour vertices: km north of centroid. */
  y: number[];
  /** Medial-axis trajectory spine points (upstream -> downstream): km east of centroid. */
  tx: number[];
  /** Medial-axis trajectory spine points (upstream -> downstream): km north of centroid. */
  ty: number[];
  /** Local inundation half-width along each trajectory station (km). */
  tw: number[];
}

export type ViewMode = 'flow' | 'drop' | 'field' | 'radial' | 'timeline' | 'map';
export type RenderMode = 'surface' | 'trajectory' | 'depth';
export type AnchorMode = 'source' | 'center' | 'end';
/** real: true km; equal: equal footprint area; fixed: equal source->end reach */
export type ScaleMode = 'real' | 'equal' | 'fixed';
export type LayoutMode = 'unified' | 'split';
export type ColorMode = 'magnitude' | 'type';

/** What the Split layout divides the floods by. */
export type SplitKey =
  | 'type'
  | 'region'
  | 'severity'
  | 'hemisphere'
  | 'era'
  | 'season'
  | 'shape'
  | 'duration'
  | 'impact';

export type RegionFilter = 'all' | 'americas' | 'europe' | 'africa' | 'asia' | 'oceania';

export const REGION_GROUPS: Record<RegionFilter, readonly Region[]> = {
  all: ['NA', 'SA', 'EU', 'AF', 'AS', 'OC'],
  americas: ['NA', 'SA'],
  europe: ['EU'],
  africa: ['AF'],
  asia: ['AS'],
  oceania: ['OC'],
};

export interface FilterState {
  region: RegionFilter;
  types: readonly FloodType[];
  severities: readonly Severity[];
  yearMin: number;
  yearMax: number;
}

export interface ViewState {
  mode: ViewMode;
  render: RenderMode;
  anchor: AnchorMode;
  layout: LayoutMode;
  splitBy: SplitKey;
  scale: ScaleMode;
  colorBy: ColorMode;
  /** Evolution scrub (0..1): expands each flood progressively from its source to full downstream extent. */
  progress: number;
  filters: FilterState;
}

const isNumArray = (v: unknown): v is number[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'number' && Number.isFinite(x));

/** Runtime validation for untrusted JSON. */
export function isFlood(v: unknown): v is Flood {
  if (typeof v !== 'object' || v === null) return false;
  const f = v as Record<string, unknown>;
  if (typeof f.id !== 'string' || typeof f.country !== 'string' || typeof f.cause !== 'string') return false;
  if (typeof f.began !== 'string' || typeof f.ended !== 'string') return false;
  if (f.hemi !== 'N' && f.hemi !== 'S') return false;
  if (!REGION_GROUPS.all.includes(f.region as Region)) return false;
  if (!FLOOD_TYPES.includes(f.type as FloodType)) return false;
  if (f.sev !== 1 && f.sev !== 1.5 && f.sev !== 2) return false;
  for (const k of [
    'year',
    't0',
    'dur',
    'area',
    'mag',
    'dead',
    'disp',
    'lat',
    'lon',
    'comp',
    'elong',
    'ang',
    'depth',
    'len',
    'sinu',
  ] as const) {
    if (typeof f[k] !== 'number' || !Number.isFinite(f[k])) return false;
  }
  if (!isNumArray(f.x) || !isNumArray(f.y) || !isNumArray(f.tx) || !isNumArray(f.ty) || !isNumArray(f.tw)) {
    return false;
  }
  return (
    f.x.length >= 6 &&
    f.x.length === f.y.length &&
    f.tx.length >= 4 &&
    f.tx.length === f.ty.length &&
    f.tx.length === f.tw.length
  );
}
