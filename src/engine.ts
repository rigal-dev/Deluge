import { LAND } from './land';
import {
  FLOOD_TYPE_META,
  FLOOD_TYPES,
  REGION_GROUPS,
  type ColorMode,
  type Flood,
  type FloodType,
  type Region,
  type ScaleMode,
  type SplitKey,
  type ViewMode,
  type ViewState,
} from './types';

const BG = '#08090C';
const TRANSITION_MS = 800;
const MAP_CENTER_LON = 20;
const KM_PER_DEG = 111.19;
const D2R = Math.PI / 180;
const MODES: readonly ViewMode[] = ['overlay', 'field', 'radial', 'timeline', 'map'];
const SCALES: readonly ScaleMode[] = ['real', 'equal', 'duration'];
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 35;
const MAX_PANELS = 6;

const REGION_ORDER: readonly Region[] = ['NA', 'SA', 'EU', 'AF', 'AS', 'OC'];
const REGION_LABELS = ['NORTH AMERICA', 'SOUTH AMERICA', 'EUROPE', 'AFRICA', 'ASIA', 'OCEANIA'];
const TYPE_LABELS = FLOOD_TYPES.map((t) => FLOOD_TYPE_META[t].short.toUpperCase());

const OVERLAY_AREA_RINGS_KM2 = [10_000, 100_000, 500_000, 2_000_000] as const;
const FIELD_DUR_TICKS = [1, 3, 7, 14, 30, 90, 250] as const;
const FIELD_AREA_TICKS = [1_000, 10_000, 100_000, 1_000_000] as const;
const MAG_MIN = 2.6;
const MAG_MAX = 8.4;
const LOG_DUR_MAX = Math.log10(260);
const LOG_AREA_MIN = Math.log10(250);
const LOG_AREA_MAX = Math.log10(4_500_000);

/** Space (px) reserved around the visualization, e.g. for the docked control panel. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface Camera {
  z: number;
  tx: number;
  ty: number;
}

export const MAG_COLORS = {
  low: '#2563EB',
  mod: '#06B6D4',
  high: '#F59E0B',
  ext: '#F43F5E',
} as const;

// Smooth magnitude -> colour ramp (DFO Flood Magnitude 3.0 .. 8.2)
const MAG_STOPS: ReadonlyArray<readonly [number, number, number, number]> = [
  [3.0, 0x1d, 0x4e, 0xd8], // deep cobalt
  [4.8, 0x0e, 0xa5, 0xe9], // vivid cerulean
  [5.8, 0x06, 0xb6, 0xd4], // electric cyan
  [6.7, 0xf5, 0x9e, 0x0b], // glowing amber
  [7.6, 0xf4, 0x3f, 0x5e], // luminous rose-crimson
  [8.4, 0xff, 0x2e, 0x55], // incandescent crimson
];

const MAG_LUT: string[] = (() => {
  const out: string[] = [];
  for (let i = 0; i <= 100; i++) {
    const m = 3.0 + (i / 100) * 5.4;
    let a = MAG_STOPS[0];
    let b = MAG_STOPS[MAG_STOPS.length - 1];
    for (let j = 0; j < MAG_STOPS.length - 1; j++) {
      if (m <= MAG_STOPS[j + 1][0]) {
        a = MAG_STOPS[j];
        b = MAG_STOPS[j + 1];
        break;
      }
    }
    const t = Math.min(1, Math.max(0, (m - a[0]) / Math.max(1e-6, b[0] - a[0])));
    const r = Math.round(a[1] + (b[1] - a[1]) * t);
    const g = Math.round(a[2] + (b[2] - a[2]) * t);
    const bl = Math.round(a[3] + (b[3] - a[3]) * t);
    out.push(`rgb(${r},${g},${bl})`);
  }
  return out;
})();

export function magColor(mag: number): string {
  const idx = Math.round(clamp01((mag - 3.0) / 5.4) * 100);
  return MAG_LUT[idx];
}

export function typeColor(type: FloodType): string {
  return FLOOD_TYPE_META[type].color;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

/**
 * Retargetable tween. Snapshots the live interpolated value on retarget so rapid
 * clicks never cause jumps or stale animations.
 */
class Tween {
  private from: number[];
  private to: number[];
  private start = -Infinity;
  constructor(
    initial: number[],
    private readonly duration: number,
  ) {
    this.from = initial.slice();
    this.to = initial.slice();
  }
  value(now: number): number[] {
    const e = easeInOutCubic(clamp01((now - this.start) / this.duration));
    return this.from.map((f, i) => lerp(f, this.to[i], e));
  }
  retarget(to: number[], now: number): void {
    this.from = this.value(now);
    this.to = to.slice();
    this.start = now;
  }
}

interface Prepared {
  f: Flood;
  n: number;
  hemi: 0 | 1;
  grp: number;
  pgrp: number;
  /** Principal-axis-aligned contour (km from centroid, major axis along +x). */
  px: Float32Array;
  py: Float32Array;
  /** Equivalent-circle radius of the polygon in km (sqrt(polyArea / pi)). */
  rNorm: number;
  /** Farthest vertex radius in km. */
  rMax: number;
  /** Unwrapped geographic map coordinates (lon - center, lat). */
  mx: Float32Array;
  my: Float32Array;
  /** Duration sqrt factor normalized for By-duration scale mode. */
  durFactor: number;
  /** Field coordinates in [0, 1] (log duration, log area). */
  fieldX: number;
  fieldY: number;
  /** Normalized DFO magnitude in [0, 1]. */
  magNorm: number;
  /** Onset decimal year and normalized [0, 1] timeline position. */
  t: number;
  tf: number;
  /** Radial angle cos/sin (earliest at top, clockwise). */
  cr: number;
  sr: number;
  /** Precomputed colors for fast rendering. */
  magCol: string;
  typeCol: string;
  /** Animated visibility & filter pass flag. */
  alpha: number;
  target: boolean;
  /** Projected screen-space polygon & bounds for current frame. */
  sx: Float32Array;
  sy: Float32Array;
  scx: number;
  scy: number;
  bMinX: number;
  bMaxX: number;
  bMinY: number;
  bMaxY: number;
  bArea: number;
}

interface Dim {
  /** Overlay: px per km for real scale, target equiv radius for equal, target radius for duration. */
  kO: number;
  peqO: number;
  pdurO: number;
  /** Miniature footprint sizing for Field / Radial / Timeline views. */
  kMini: number;
  peqMini: number;
  pdurMini: number;
  kRad: number;
  peqRad: number;
  pdurRad: number;
  kTime: number;
  peqTime: number;
  pdurTime: number;
  /** Radial inner/outer ring radii (px). */
  radInner: number;
  radOuter: number;
  /** Map px per degree. */
  mk: number;
}

interface Geo {
  cx: number;
  cy: number;
  vw: number;
  vh: number;
  mk: number;
  /** Field plot bounds (world px). */
  fx0: number;
  fx1: number;
  fy0: number; // bottom (small area)
  fy1: number; // top (large area)
  /** Timeline plot bounds (world px). */
  t0x: number;
  t1x: number;
  ty0: number; // baseline
  tH: number; // max height
}

export interface EngineCallbacks {
  onHover: (f: Flood | null) => void;
  onVisibleCount: (n: number) => void;
  onPlayClock?: (label: string | null) => void;
  onPlayEnd?: () => void;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export class DelugeEngine {
  private readonly ctx: CanvasRenderingContext2D;
  private floods: Prepared[] = [];
  private view: ViewState | null = null;
  private weightTween = new Tween([1, 0, 0, 0, 0], TRANSITION_MS);
  private scaleTween = new Tween([1, 0, 0], TRANSITION_MS);
  private splitTween = new Tween([0], TRANSITION_MS);
  private colorBy: ColorMode = 'magnitude';
  private tMin = 1985;
  private tMax = 2020;
  private intensity = 0.65;
  private W = 0;
  private H = 0;
  private dpr = 1;
  private raf = 0;
  private last = 0;
  private running = false;
  private pointer: { x: number; y: number } | null = null;
  private hovered: Prepared | null = null;
  private hoverDim = 0;
  private lastCount = -1;
  private geos: Geo[] = Array.from({ length: MAX_PANELS }, () => this.blankGeo());
  private curLayout: { split: boolean; key: SplitKey } = { split: false, key: 'type' };
  private wantLayout: { split: boolean; key: SplitKey } = { split: false, key: 'type' };
  private splitTarget = 0;
  private nGroups = 6;
  private swapActive = false;
  private swapTween = new Tween([0], TRANSITION_MS);
  private prevSnap = {
    n: 6,
    labels: [] as string[],
    geos: Array.from({ length: MAX_PANELS }, () => this.blankGeo()),
    dim: this.blankDim(),
    grid: { cols: 3, rows: 2 },
  };
  private scratchGeo: Geo = this.blankGeo();
  private scratchDim: Dim = this.blankDim();
  private panelLabels: string[] = TYPE_LABELS;
  private grid = { cols: 3, rows: 2 };
  private splitStats = { comp: [0.55, 0.76], dur: [3, 14], disp: [1000, 25000] };
  private cam: Camera = { z: 1, tx: 0, ty: 0 };
  private camTarget: Camera = { z: 1, tx: 0, ty: 0 };
  private pointers = new Map<number, { x: number; y: number }>();
  private dragging = false;
  private dragTravel = 0;
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private rect = { x0: 0, y0: 0, w: 1, h: 1 };
  private reach90 = 420;
  private shift = 0;
  private shiftTarget = 0;
  private intro = 1;
  private play = { active: false, running: false, clock: 1985, t1: 2020, rate: 2.5, dur: 1.2, month: -1 };
  private dim: Dim = this.blankDim();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly cb: EngineCallbacks,
  ) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('2D canvas unsupported');
    this.ctx = ctx;
    this.resize();
    canvas.style.touchAction = 'none';
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('dblclick', this.resetCamera);
    this.updateCursor();
  }

  private blankGeo(): Geo {
    return { cx: 0, cy: 0, vw: 1, vh: 1, mk: 1, fx0: 0, fx1: 1, fy0: 1, fy1: 0, t0x: 0, t1x: 1, ty0: 1, tH: 1 };
  }

  private blankDim(): Dim {
    return {
      kO: 1,
      peqO: 1,
      pdurO: 1,
      kMini: 1,
      peqMini: 1,
      pdurMini: 1,
      kRad: 1,
      peqRad: 1,
      pdurRad: 1,
      kTime: 1,
      peqTime: 1,
      pdurTime: 1,
      radInner: 1,
      radOuter: 2,
      mk: 1,
    };
  }

  // ---------- camera (zoom & pan) ----------

  private zoomAt(px: number, py: number, factor: number, immediate = false): void {
    const t = this.camTarget;
    const z1 = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, t.z * factor));
    const r = z1 / t.z;
    t.tx = px - (px - t.tx) * r;
    t.ty = py - (py - t.ty) * r;
    t.z = z1;
    if (immediate) Object.assign(this.cam, t);
  }

  zoomBy(factor: number): void {
    this.zoomAt(this.rect.x0 + this.rect.w / 2, this.rect.y0 + this.rect.h / 2, factor);
  }

  resetCamera = (): void => {
    this.camTarget = { z: 1, tx: 0, ty: 0 };
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    const speed = e.ctrlKey ? 0.01 : 0.0015;
    const r = this.canvas.getBoundingClientRect();
    this.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * unit * speed));
  };

  private onPointerDown = (e: PointerEvent): void => {
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.dragTravel = 0;
  };

  private onPointerMove = (e: PointerEvent): void => {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    if (this.pointers.size === 1) {
      const dx = cur.x - prev.x;
      const dy = cur.y - prev.y;
      this.dragTravel += Math.abs(dx) + Math.abs(dy);
      if (this.dragTravel > 4) {
        this.camTarget.tx += dx;
        this.camTarget.ty += dy;
        this.cam.tx += dx;
        this.cam.ty += dy;
        if (!this.dragging) {
          this.dragging = true;
          this.updateCursor();
        }
      }
    } else if (this.pointers.size === 2) {
      const other = [...this.pointers.entries()].find(([id]) => id !== e.pointerId)![1];
      const d0 = Math.hypot(prev.x - other.x, prev.y - other.y);
      const d1 = Math.hypot(cur.x - other.x, cur.y - other.y);
      const m0 = { x: (prev.x + other.x) / 2, y: (prev.y + other.y) / 2 };
      const m1 = { x: (cur.x + other.x) / 2, y: (cur.y + other.y) / 2 };
      this.camTarget.tx += m1.x - m0.x;
      this.camTarget.ty += m1.y - m0.y;
      this.cam.tx += m1.x - m0.x;
      this.cam.ty += m1.y - m0.y;
      if (d0 > 0) {
        const r = this.canvas.getBoundingClientRect();
        this.zoomAt(m1.x - r.left, m1.y - r.top, d1 / d0, true);
      }
      this.dragging = true;
    }
    this.pointers.set(e.pointerId, cur);
  };

  private onPointerUp = (e: PointerEvent): void => {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 0 && this.dragging) {
      this.dragging = false;
      this.updateCursor();
    }
  };

  private updateCursor(): void {
    this.canvas.style.cursor = this.dragging ? 'grabbing' : this.hovered ? 'crosshair' : 'grab';
  }

  // ---------- public API ----------

  setData(floods: Flood[]): void {
    this.floods = floods.map((f) => this.prepare(f));
    this.intro = this.floods.length > 0 ? 0 : 1;
    this.computeSplitStats();
    this.assignGroups(this.curLayout.key);

    // 92nd-percentile farthest vertex radius (km) so Overlay real-area scale fits cleanly.
    const reaches = this.floods.map((p) => p.rMax).sort((a, b) => a - b);
    this.reach90 = Math.max(120, reaches[Math.floor(reaches.length * 0.92)] ?? 450);

    // Normalize duration factor relative to 92nd-percentile sqrt(dur).
    const durs = this.floods.map((p) => Math.sqrt(p.f.dur)).sort((a, b) => a - b);
    const dur92 = Math.max(2, durs[Math.floor(durs.length * 0.92)] ?? 6);
    for (const p of this.floods) {
      p.durFactor = Math.min(1.6, Math.max(0.18, Math.sqrt(p.f.dur) / dur92));
    }

    if (this.floods.length > 0) {
      let lo = Infinity;
      let hi = -Infinity;
      for (const p of this.floods) {
        if (p.t < lo) lo = p.t;
        if (p.t > hi) hi = p.t;
      }
      this.tMin = Math.floor(lo);
      this.tMax = Math.max(this.tMin + 1, Math.ceil(hi));
    }
    for (const p of this.floods) {
      p.tf = clamp01((p.t - this.tMin) / (this.tMax - this.tMin));
      const phi = p.tf * Math.PI * 2;
      p.cr = Math.cos(phi);
      p.sr = Math.sin(phi);
    }

    this.setHover(null);
    this.applyFilters();
  }

  setView(next: ViewState): void {
    const now = performance.now();
    const prev = this.view;
    this.view = next;
    this.colorBy = next.colorBy;

    if (!prev || prev.mode !== next.mode) {
      this.weightTween.retarget(
        MODES.map((m) => (m === next.mode ? 1 : 0)),
        now,
      );
    }
    this.wantLayout = { split: next.layout === 'split', key: next.splitBy };
    this.reconcileLayout(now);

    if (!prev || prev.scale !== next.scale) {
      this.scaleTween.retarget(
        SCALES.map((sc) => (sc === next.scale ? 1 : 0)),
        now,
      );
    }

    if (prev && (prev.mode !== next.mode || prev.layout !== next.layout || prev.splitBy !== next.splitBy)) {
      this.resetCamera();
    }
    this.applyFilters();
  }

  private computeSplitStats(): void {
    const tert = (vals: number[]): number[] => {
      if (vals.length === 0) return [0, 0];
      const v = vals.slice().sort((a, b) => a - b);
      return [v[Math.floor(v.length / 3)], v[Math.floor((2 * v.length) / 3)]];
    };
    this.splitStats = {
      comp: tert(this.floods.map((p) => p.f.comp)),
      dur: tert(this.floods.map((p) => p.f.dur)),
      disp: [1_000, 50_000],
    };
  }

  private assignGroups(key: SplitKey): void {
    const st = this.splitStats;
    const tertile = (v: number, t: number[]): number => (v < t[0] ? 0 : v < t[1] ? 1 : 2);
    let labels: string[];
    let fn: (p: Prepared) => number;
    switch (key) {
      case 'type':
        labels = TYPE_LABELS;
        fn = (p) => Math.max(0, FLOOD_TYPES.indexOf(p.f.type));
        break;
      case 'region':
        labels = REGION_LABELS;
        fn = (p) => Math.max(0, REGION_ORDER.indexOf(p.f.region));
        break;
      case 'severity':
        labels = ['CLASS 1 · LARGE (10–20 YR)', 'CLASS 1.5 · VERY LARGE', 'CLASS 2 · EXTREME (>100 YR)'];
        fn = (p) => (p.f.sev === 1 ? 0 : p.f.sev === 1.5 ? 1 : 2);
        break;
      case 'hemisphere':
        labels = ['NORTHERN HEMISPHERE', 'SOUTHERN HEMISPHERE'];
        fn = (p) => p.hemi;
        break;
      case 'era':
        labels = ['1985 – 1994', '1995 – 2004', '2005 – 2012', '2013 – 2019'];
        fn = (p) => (p.f.year <= 1994 ? 0 : p.f.year <= 2004 ? 1 : p.f.year <= 2012 ? 2 : 3);
        break;
      case 'season':
        labels = ['JAN – MAR', 'APR – JUN', 'JUL – SEP', 'OCT – DEC'];
        fn = (p) => Math.min(3, Math.floor((p.t - Math.floor(p.t)) * 4));
        break;
      case 'shape':
        labels = [
          `ELONGATED (< ${st.comp[0].toFixed(2)})`,
          'INTERMEDIATE',
          `COMPACT (> ${st.comp[1].toFixed(2)})`,
        ];
        fn = (p) => tertile(p.f.comp, st.comp);
        break;
      case 'duration':
        labels = ['FLASH (1–3 DAYS)', 'MULTI-DAY (4–14 DAYS)', 'PROLONGED (15+ DAYS)'];
        fn = (p) => (p.f.dur <= 3 ? 0 : p.f.dur <= 14 ? 1 : 2);
        break;
      case 'impact':
        labels = ['LOCALIZED (< 1K DISPLACED)', 'MAJOR (1K–50K)', 'MASSIVE (50K+ OR 100+ DEAD)'];
        fn = (p) => (p.f.disp >= 50_000 || p.f.dead >= 100 ? 2 : p.f.disp >= 1_000 || p.f.dead >= 10 ? 1 : 0);
        break;
      default:
        labels = TYPE_LABELS;
        fn = (p) => Math.max(0, FLOOD_TYPES.indexOf(p.f.type));
    }
    for (const p of this.floods) {
      p.grp = Math.min(labels.length - 1, Math.max(0, fn(p)));
      p.pgrp = p.grp;
    }
    this.panelLabels = labels;
    this.nGroups = labels.length;
  }

  private assignGroupsKeepPrev(key: SplitKey): void {
    const prev = this.floods.map((p) => p.pgrp);
    this.assignGroups(key);
    this.floods.forEach((p, i) => (p.pgrp = prev[i]));
  }

  private reconcileLayout(now: number): void {
    const cur = this.curLayout;
    const want = this.wantLayout;
    const setTarget = (v: number): void => {
      if (this.splitTarget !== v) {
        this.splitTarget = v;
        this.splitTween.retarget([v], now);
      }
    };
    const same = cur.split === want.split && (!want.split || cur.key === want.key);
    if (same) {
      setTarget(cur.split ? 1 : 0);
      return;
    }
    if (cur.split && want.split) {
      const ps = this.prevSnap;
      ps.n = this.nGroups;
      ps.labels = this.panelLabels;
      for (const p of this.floods) p.pgrp = p.grp;
      this.assignGroupsKeepPrev(want.key);
      this.curLayout = { split: true, key: want.key };
      this.swapTween = new Tween([0], TRANSITION_MS);
      this.swapTween.retarget([1], now);
      this.swapActive = true;
      return;
    }
    if (cur.split) {
      setTarget(0);
      if (this.splitTween.value(now)[0] > 0.003) return;
      if (!want.split) {
        this.curLayout = { split: false, key: cur.key };
        return;
      }
    }
    this.curLayout = { split: want.split, key: want.split ? want.key : cur.key };
    if (want.split) this.assignGroups(want.key);
    setTarget(want.split ? 1 : 0);
  }

  setIntensity(v: number): void {
    this.intensity = Math.min(2, Math.max(0.2, v));
  }

  setInsets(insets: Insets): void {
    this.insets = insets;
  }

  playStart(rate: number, dur: number): void {
    const f = this.view?.filters;
    const pl = this.play;
    pl.active = true;
    pl.running = true;
    pl.rate = rate;
    pl.dur = dur;
    pl.clock = f ? f.yearMin : this.tMin;
    pl.t1 = f ? f.yearMax + 1 : this.tMax;
    pl.month = -1;
    this.setHover(null);
  }

  playToggle(): boolean {
    if (!this.play.active) return false;
    this.play.running = !this.play.running;
    return this.play.running;
  }

  playSetSpeed(rate: number, dur: number): void {
    this.play.rate = rate;
    this.play.dur = dur;
  }

  playStop(): void {
    this.play.active = false;
    this.play.running = false;
    this.cb.onPlayClock?.(null);
  }

  setShift(px: number): void {
    this.shiftTarget = px;
  }

  setPointer(x: number | null, y = 0): void {
    this.pointer = x === null ? null : { x, y };
  }

  resize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    const host = this.canvas.parentElement;
    this.W = Math.max(1, host?.clientWidth ?? window.innerWidth);
    this.H = Math.max(1, host?.clientHeight ?? window.innerHeight);
    this.canvas.width = Math.round(this.W * this.dpr);
    this.canvas.height = Math.round(this.H * this.dpr);
    this.canvas.style.width = `${this.W}px`;
    this.canvas.style.height = `${this.H}px`;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  destroy(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    const c = this.canvas;
    c.removeEventListener('wheel', this.onWheel);
    c.removeEventListener('pointerdown', this.onPointerDown);
    c.removeEventListener('pointermove', this.onPointerMove);
    c.removeEventListener('pointerup', this.onPointerUp);
    c.removeEventListener('pointercancel', this.onPointerUp);
    c.removeEventListener('dblclick', this.resetCamera);
  }

  // ---------- data prep ----------

  private prepare(f: Flood): Prepared {
    const n = f.x.length;
    const px = new Float32Array(n);
    const py = new Float32Array(n);
    const mx = new Float32Array(n);
    const my = new Float32Array(n);

    // Rotate polygon by -f.ang so its principal major axis is horizontal
    const ca = Math.cos(-f.ang);
    const sa = Math.sin(-f.ang);
    let rMax = 1;
    let polyArea2 = 0;

    // Geographic map origin normalized into map window
    const lon0 = ((((f.lon - MAP_CENTER_LON + 180) % 360) + 360) % 360) - 180;
    const cosLat = Math.max(0.15, Math.cos(f.lat * D2R));

    for (let i = 0; i < n; i++) {
      const xi = f.x[i];
      const yi = f.y[i];
      const rx = xi * ca - yi * sa;
      const ry = xi * sa + yi * ca;
      px[i] = rx;
      py[i] = ry;
      const r = Math.hypot(rx, ry);
      if (r > rMax) rMax = r;

      mx[i] = lon0 + xi / (KM_PER_DEG * cosLat);
      my[i] = Math.max(-85, Math.min(85, f.lat + yi / KM_PER_DEG));

      const j = (i + 1) % n;
      polyArea2 += xi * f.y[j] - f.x[j] * yi;
    }

    const polyArea = Math.max(10, Math.abs(polyArea2) * 0.5);
    const rNorm = Math.max(3, Math.sqrt(polyArea / Math.PI));

    // Deterministic sub-day micro-offset for Field x-axis so discrete integer days don't collapse into rigid stripes
    let h = 2166136261;
    for (let i = 0; i < f.id.length; i++) {
      h ^= f.id.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    const jitter = ((h % 1000) / 1000 - 0.5) * 0.022;
    const fieldX = clamp01(Math.log10(Math.max(1, f.dur)) / LOG_DUR_MAX + jitter);
    const fieldY = clamp01((Math.log10(Math.max(250, f.area)) - LOG_AREA_MIN) / (LOG_AREA_MAX - LOG_AREA_MIN));
    const magNorm = clamp01((f.mag - MAG_MIN) / (MAG_MAX - MAG_MIN));

    return {
      f,
      n,
      hemi: f.hemi === 'N' ? 0 : 1,
      grp: 0,
      pgrp: 0,
      px,
      py,
      rNorm,
      rMax,
      mx,
      my,
      durFactor: 0.5,
      fieldX,
      fieldY,
      magNorm,
      t: f.t0,
      tf: 0,
      cr: 1,
      sr: 0,
      magCol: magColor(f.mag),
      typeCol: typeColor(f.type),
      alpha: 0,
      target: false,
      sx: new Float32Array(n),
      sy: new Float32Array(n),
      scx: 0,
      scy: 0,
      bMinX: 0,
      bMaxX: 0,
      bMinY: 0,
      bMaxY: 0,
      bArea: 0,
    };
  }

  private applyFilters(): void {
    if (!this.view) return;
    const flt = this.view.filters;
    const regions = REGION_GROUPS[flt.region];
    let count = 0;
    for (const p of this.floods) {
      const f = p.f;
      p.target =
        regions.includes(f.region) &&
        flt.types.includes(f.type) &&
        flt.severities.includes(f.sev) &&
        f.year >= flt.yearMin &&
        f.year <= flt.yearMax;
      if (p.target) count++;
    }
    if (this.hovered && !this.hovered.target) this.setHover(null);
    if (count !== this.lastCount) {
      this.lastCount = count;
      this.cb.onVisibleCount(count);
    }
  }

  private setHover(p: Prepared | null): void {
    if (this.hovered === p) return;
    this.hovered = p;
    this.cb.onHover(p ? p.f : null);
    this.updateCursor();
  }

  // ---------- main loop ----------

  private frame = (now: number): void => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    try {
      this.update(dt);
      this.draw(now);
    } catch (err) {
      console.error('[deluge] frame error', err);
    }
  };

  private update(dt: number): void {
    const fade = 1 - Math.exp(-dt * 9);
    for (const p of this.floods) {
      const t = p.target ? 1 : 0;
      p.alpha += (t - p.alpha) * fade;
      if (Math.abs(t - p.alpha) < 0.002) p.alpha = t;
    }
    this.hoverDim += ((this.hovered ? 1 : 0) - this.hoverDim) * (1 - Math.exp(-dt * 10));
    this.shift += (this.shiftTarget - this.shift) * (1 - Math.exp(-dt * 10));
    if (Math.abs(this.shiftTarget - this.shift) < 0.05) this.shift = this.shiftTarget;
    this.reconcileLayout(performance.now());
    if (this.intro < 1) this.intro = Math.min(1, this.intro + dt / 1.4);

    const pl = this.play;
    if (pl.active && pl.running) {
      pl.clock += pl.rate * dt;
      const m = Math.floor(pl.clock * 12);
      if (m !== pl.month) {
        pl.month = m;
        const y = Math.floor(pl.clock);
        this.cb.onPlayClock?.(`${MONTHS[Math.min(11, Math.floor((pl.clock - y) * 12))]} ${y}`);
      }
      if (pl.clock > pl.t1 + pl.dur * pl.rate + 0.8 * pl.rate) {
        this.playStop();
        this.cb.onPlayEnd?.();
      }
    }

    const ease = 1 - Math.exp(-dt * 14);
    const c = this.cam;
    const t = this.camTarget;
    c.z += (t.z - c.z) * ease;
    c.tx += (t.tx - c.tx) * ease;
    c.ty += (t.ty - c.ty) * ease;
    if (Math.abs(t.z - c.z) < 1e-4 && Math.abs(t.tx - c.tx) < 0.01 && Math.abs(t.ty - c.ty) < 0.01) {
      Object.assign(c, t);
    }
  }

  private computeGeos(now: number): { w: number[]; s: number; ws: number[] } {
    const w = this.weightTween.value(now);
    const ws = this.scaleTween.value(now);
    const s = this.splitTween.value(now)[0];
    const { right, top, bottom } = this.insets;
    const left = this.insets.left + this.shift;
    const Vw = Math.max(240, this.W - left - right);
    const Vh = Math.max(240, this.H - top - bottom);
    this.rect = { x0: left, y0: top, w: Vw, h: Vh };
    this.grid = this.fillLayout(this.nGroups, s, this.geos, this.dim);
    if (this.swapActive) {
      this.prevSnap.grid = this.fillLayout(this.prevSnap.n, s, this.prevSnap.geos, this.prevSnap.dim);
      if (this.swapTween.value(now)[0] >= 0.999) this.swapActive = false;
    }
    return { w, s, ws };
  }

  private fillLayout(n: number, s: number, geos: Geo[], d: Dim): { cols: number; rows: number } {
    const { x0: left, y0: top, w: Vw, h: Vh } = this.rect;
    const cyc = top + Vh / 2;
    let cols = 1;
    let rows = 1;
    if (n > 1) {
      let best = Infinity;
      for (let c = 1; c <= n; c++) {
        const r = Math.ceil(n / c);
        const score = Math.abs(Math.log(Vw / c / (Vh / r))) + 0.45 * (c * r - n);
        if (score < best) {
          best = score;
          cols = c;
          rows = r;
        }
      }
    }
    const vw = lerp(Vw, Vw / cols, s);
    const vh = lerp(Vh, Vh / rows, s);
    const m = Math.min(vw, vh);

    // Overlay sizing: fits 92nd-percentile footprint cleanly within panel
    d.kO = (0.37 * m) / this.reach90;
    d.peqO = 0.27 * m;
    d.pdurO = 0.31 * m;

    // Miniature polygon sizing for Field / Radial / Timeline so individual footprints stay legible
    const miniBase = Math.max(5.5, Math.min(18, m * 0.025));
    d.kMini = (miniBase * 2.2) / this.reach90;
    d.peqMini = miniBase * 0.72;
    d.pdurMini = miniBase * 1.15;

    d.kRad = (miniBase * 2.1) / this.reach90;
    d.peqRad = miniBase * 0.68;
    d.pdurRad = miniBase * 1.05;

    d.kTime = (miniBase * 2.2) / this.reach90;
    d.peqTime = miniBase * 0.7;
    d.pdurTime = miniBase * 1.1;

    // Tighter radial ring in split mode so year labels never collide across cell dividers
    d.radInner = lerp(0.09, 0.068, s) * m;
    d.radOuter = lerp(0.41, 0.315, s) * m;
    d.mk = Math.min((vw * 0.94) / 360, (vh * 0.92) / 160);

    const padX = Math.max(26, Math.min(54, vw * 0.095));
    const padY = Math.max(28, Math.min(48, vh * 0.115));

    for (let h = 0; h < MAX_PANELS; h++) {
      const g = geos[h];
      const col = h % cols;
      const row = Math.floor(h / cols);
      g.cx = left + lerp(Vw / 2, ((col + 0.5) * Vw) / cols, s);
      g.cy = lerp(cyc, top + ((row + 0.5) * Vh) / rows, s) - s * 6;
      g.vw = vw;
      g.vh = vh;
      g.mk = d.mk;

      // Field plot bounds (Duration x Area)
      g.fx0 = g.cx - vw / 2 + padX + 12;
      g.fx1 = g.cx + vw / 2 - padX;
      g.fy0 = g.cy + vh / 2 - padY - 12;
      g.fy1 = g.cy - vh / 2 + padY + 6;

      // Timeline plot bounds
      g.t0x = g.cx - vw / 2 + padX;
      g.t1x = g.cx + vw / 2 - padX;
      g.ty0 = g.cy + vh / 2 - padY - 14;
      g.tH = Math.max(60, vh - 2 * padY - 26);
    }
    return { cols, rows };
  }

  private blendGeo(out: Geo, a: Geo, b: Geo, e: number): Geo {
    out.cx = lerp(a.cx, b.cx, e);
    out.cy = lerp(a.cy, b.cy, e);
    out.vw = lerp(a.vw, b.vw, e);
    out.vh = lerp(a.vh, b.vh, e);
    out.mk = lerp(a.mk, b.mk, e);
    out.fx0 = lerp(a.fx0, b.fx0, e);
    out.fx1 = lerp(a.fx1, b.fx1, e);
    out.fy0 = lerp(a.fy0, b.fy0, e);
    out.fy1 = lerp(a.fy1, b.fy1, e);
    out.t0x = lerp(a.t0x, b.t0x, e);
    out.t1x = lerp(a.t1x, b.t1x, e);
    out.ty0 = lerp(a.ty0, b.ty0, e);
    out.tH = lerp(a.tH, b.tH, e);
    return out;
  }

  private blendDim(a: Dim, b: Dim, e: number): Dim {
    const o = this.scratchDim;
    (Object.keys(o) as (keyof Dim)[]).forEach((k) => (o[k] = lerp(a[k], b[k], e)));
    return o;
  }

  // ---------- rendering ----------

  private draw(now: number): void {
    const { ctx, W, H, dpr } = this;
    const { w, s, ws } = this.computeGeos(now);
    const [wO, wF, wR, wT, wM] = w;
    const [wsR, wsE, wsD] = ws;
    const { z, tx, ty } = this.cam;
    const swapE = this.swapActive ? this.swapTween.value(now)[0] : 1;
    const ax = swapE;
    const dm = this.swapActive ? this.blendDim(this.prevSnap.dim, this.dim, swapE) : this.dim;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, W, H);

    // Guides & geographic backdrop
    if (wM * ax > 0.01) this.drawLand(wM * ax, s);
    if (wO * ax > 0.01) this.drawOverlayGuides(wO * ax, wsR, wsE, s);
    if (wF * ax > 0.01) this.drawFieldAxes(wF * ax, s);
    if (wR * ax > 0.01) this.drawRadialGuides(wR * ax, s);
    if (wT * ax > 0.01) this.drawTimeAxis(wT * ax, s);

    if (s > 0.005) {
      this.drawPanelChrome(s * ax, this.grid, this.panelLabels, this.geos, this.nGroups, W, H, dpr);
      if (this.swapActive) {
        const ps = this.prevSnap;
        this.drawPanelChrome(s * (1 - swapE), ps.grid, ps.labels, ps.geos, ps.n, W, H, dpr);
      }
    }

    // Project all visible flood polygons to screen space
    for (const p of this.floods) {
      if (p.alpha < 0.003) continue;
      const g = this.swapActive
        ? this.blendGeo(this.scratchGeo, this.prevSnap.geos[p.pgrp], this.geos[p.grp], swapE)
        : this.geos[p.grp];

      const invR = 1 / p.rNorm;
      // Clamp miniature real-area scale so micro floods remain visible (~2.5px) and mega-floods don't eclipse the plot
      const realMiniClamp = Math.min(34 * invR, Math.max(2.6 * invR, dm.kMini));
      const realRadClamp = Math.min(30 * invR, Math.max(2.4 * invR, dm.kRad));
      const realTimeClamp = Math.min(32 * invR, Math.max(2.5 * invR, dm.kTime));

      const sO = wsR * dm.kO + wsE * (dm.peqO * invR) + wsD * (dm.pdurO * p.durFactor * invR);
      const sF = wsR * realMiniClamp + wsE * (dm.peqMini * invR) + wsD * (dm.pdurMini * p.durFactor * invR);
      const sR = wsR * realRadClamp + wsE * (dm.peqRad * invR) + wsD * (dm.pdurRad * p.durFactor * invR);
      const sT = wsR * realTimeClamp + wsE * (dm.peqTime * invR) + wsD * (dm.pdurTime * p.durFactor * invR);

      // View centroids in world space
      const fcx = g.fx0 + p.fieldX * (g.fx1 - g.fx0);
      const fcy = g.fy0 - p.fieldY * (g.fy0 - g.fy1);

      const radDist = dm.radInner + p.magNorm * (dm.radOuter - dm.radInner);
      const rcx = g.cx + p.sr * radDist;
      const rcy = g.cy - p.cr * radDist;

      const tcx = g.t0x + p.tf * (g.t1x - g.t0x);
      const tcy = g.ty0 - p.magNorm * g.tH;

      const mcx = g.cx + p.mx[0] * g.mk; // approx center for screen-space centroid
      const mcy = g.cy - p.my[0] * g.mk;

      const cr = p.cr;
      const sr = p.sr;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let sumX = 0;
      let sumY = 0;

      for (let i = 0; i < p.n; i++) {
        const px = p.px[i];
        const py = p.py[i];
        // Radial polygon oriented so its major axis points radially outward along phi
        const rxR = px * sr + py * cr;
        const ryR = px * cr - py * sr;

        const wx =
          wO * (g.cx + px * sO) +
          wF * (fcx + px * sF) +
          wR * (rcx + rxR * sR) +
          wT * (tcx + px * sT) +
          wM * (g.cx + p.mx[i] * g.mk);
        const wy =
          wO * (g.cy - py * sO) +
          wF * (fcy - py * sF) +
          wR * (rcy - ryR * sR) +
          wT * (tcy - py * sT) +
          wM * (g.cy - p.my[i] * g.mk);

        const sx = wx * z + tx;
        const sy = wy * z + ty;
        p.sx[i] = sx;
        p.sy[i] = sy;
        sumX += sx;
        sumY += sy;
        if (sx < minX) minX = sx;
        if (sx > maxX) maxX = sx;
        if (sy < minY) minY = sy;
        if (sy > maxY) maxY = sy;
      }

      p.scx = wM > 0.99 ? sumX / p.n : (wO * g.cx + wF * fcx + wR * rcx + wT * tcx + wM * mcx) * z + tx;
      p.scy = wM > 0.99 ? sumY / p.n : (wO * g.cy + wF * fcy + wR * rcy + wT * tcy + wM * mcy) * z + ty;
      p.bMinX = minX;
      p.bMaxX = maxX;
      p.bMinY = minY;
      p.bMaxY = maxY;
      p.bArea = Math.max(1, (maxX - minX) * (maxY - minY));
    }

    this.updateHover();

    // Draw glowing flood footprints with screen compositing
    ctx.globalCompositeOperation = 'screen';
    ctx.lineJoin = 'round';
    const widthScale = clamp01(Math.min(W, H) / 640) * 0.4 + 0.6;
    const dimMul = 1 - this.hoverDim * 0.85;
    // Density-aware scaling so 4,800 overlapping floods build rich bathymetric depth without washing out
    const density = clamp01(Math.pow(180 / Math.max(this.lastCount, 1), 0.56));
    const lineScale = Math.max(0.18, density) * this.intensity * 1.15;
    // Slightly stronger strokes when spread out (Field / Radial / Timeline / Map) vs dense central stack (Overlay)
    const spreadBoost = 1 + (1 - wO) * 0.55;
    const fillBase = (0.042 * wO + 0.085 * (1 - wO)) * Math.max(0.18, density) * this.intensity;

    const clipSplit = s > 0.02 && !this.swapActive;
    const clipTo = (h: number): void => {
      const { cols, rows } = this.grid;
      const r = this.rect;
      const col = h % cols;
      const row = Math.floor(h / cols);
      const x0 = col === 0 ? 0 : r.x0 + (col * r.w) / cols;
      const x1 = col === cols - 1 ? W : r.x0 + ((col + 1) * r.w) / cols;
      const y0 = row === 0 ? 0 : r.y0 + (row * r.h) / rows;
      const y1 = row === rows - 1 ? H : r.y0 + ((row + 1) * r.h) / rows;
      ctx.beginPath();
      ctx.rect(x0, y0, x1 - x0, y1 - y0);
      ctx.clip();
    };

    for (let h = 0; h < this.nGroups; h++) {
      if (clipSplit) {
        ctx.save();
        clipTo(h);
      }
      this.drawGroupFloods(h, dimMul, lineScale * spreadBoost, fillBase, widthScale, wT, z, ty);
      if (clipSplit) ctx.restore();
    }

    // Hovered flood isolated in crisp luminous white
    const hp = this.hovered;
    if (hp && hp.alpha > 0.003) {
      if (clipSplit) {
        ctx.save();
        clipTo(hp.grp);
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.moveTo(hp.sx[0], hp.sy[0]);
      for (let i = 1; i < hp.n; i++) ctx.lineTo(hp.sx[i], hp.sy[i]);
      ctx.closePath();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.fill();

      ctx.strokeStyle = '#FFFFFF';
      ctx.shadowColor = 'rgba(255, 255, 255, 0.9)';
      ctx.shadowBlur = 12;
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Centroid marker
      ctx.beginPath();
      ctx.arc(hp.scx, hp.scy, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      if (clipSplit) ctx.restore();
    }

    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  private drawGroupFloods(
    grp: number,
    dimMul: number,
    lineScale: number,
    fillBase: number,
    widthScale: number,
    wT: number,
    z: number,
    ty: number,
  ): void {
    const { ctx, W, H } = this;
    const pl = this.play;
    const durY = pl.dur * pl.rate;
    const byType = this.colorBy === 'type';
    const gBaselineY = this.geos[grp]?.ty0 * z + ty;

    for (const p of this.floods) {
      if (p.grp !== grp || p.alpha < 0.003 || p === this.hovered) continue;
      // Viewport cull for fast zoomed-in panning
      if (p.bMaxX < -20 || p.bMinX > W + 20 || p.bMaxY < -20 || p.bMinY > H + 20) continue;

      let bloom = 1;
      let flash = 1;
      if (pl.active) {
        if (pl.clock < p.t) continue;
        const f = clamp01((pl.clock - p.t) / durY);
        bloom = easeOutCubic(f);
        // Subtle incandescent bloom when a flood first appears, settling to normal rest intensity
        flash = 1 + (1 - f) * 0.9;
      } else if (this.intro < 1) {
        bloom = easeOutCubic(this.intro);
      }

      const sevBoost = p.f.sev === 2 ? 1.38 : p.f.sev === 1.5 ? 1.15 : 0.88;
      const color = byType ? p.typeCol : p.magCol;
      const base = p.alpha * dimMul * sevBoost * flash;

      // Subtle vertical stem in Timeline mode connecting footprint to its onset date on the baseline
      if (wT > 0.25 && p.f.sev >= 1.5) {
        ctx.globalAlpha = Math.min(0.28, base * lineScale * 0.16 * wT);
        ctx.strokeStyle = color;
        ctx.lineWidth = 0.7 * widthScale;
        ctx.beginPath();
        ctx.moveTo(p.scx, gBaselineY);
        ctx.lineTo(p.scx, lerp(gBaselineY, p.scy, bloom));
        ctx.stroke();
      }

      ctx.beginPath();
      if (bloom >= 0.999) {
        ctx.moveTo(p.sx[0], p.sy[0]);
        for (let i = 1; i < p.n; i++) ctx.lineTo(p.sx[i], p.sy[i]);
      } else {
        const cx = p.scx;
        const cy = p.scy;
        ctx.moveTo(cx + (p.sx[0] - cx) * bloom, cy + (p.sy[0] - cy) * bloom);
        for (let i = 1; i < p.n; i++) {
          ctx.lineTo(cx + (p.sx[i] - cx) * bloom, cy + (p.sy[i] - cy) * bloom);
        }
      }
      ctx.closePath();

      // Delicate bathymetric interior wash
      const fAlpha = Math.min(0.32, fillBase * base);
      if (fAlpha > 0.004) {
        ctx.fillStyle = color;
        ctx.globalAlpha = fAlpha;
        ctx.fill();
      }

      // Glowing contour outline
      const sAlpha = Math.min(0.95, (0.28 + 0.52 * p.magNorm) * base * lineScale);
      ctx.globalAlpha = sAlpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = (0.65 + 1.05 * p.magNorm) * widthScale;
      ctx.stroke();
    }
  }

  // ---------- view guides & axes ----------

  /** Overlay mode: concentric area rings (real scale) + subtle principal-axis crosshairs. */
  private drawOverlayGuides(alpha: number, wsR: number, wsE: number, s: number): void {
    const { ctx } = this;
    const { z, tx, ty } = this.cam;
    ctx.save();
    ctx.font = '10px "JetBrains Mono", ui-monospace, monospace';
    ctx.lineWidth = 1;

    for (let h = 0; h < this.nGroups; h++) {
      const a = h === 0 ? alpha : alpha * s;
      if (a < 0.005) continue;
      const g = this.geos[h];
      const ox = g.cx * z + tx;
      const oy = g.cy * z + ty;

      // Subtle major/minor axis crosshairs
      const span = Math.min(g.vw, g.vh) * 0.42 * z;
      ctx.setLineDash([2, 8]);
      ctx.strokeStyle = '#94A3B8';
      ctx.globalAlpha = a * 0.16;
      ctx.beginPath();
      ctx.moveTo(ox - span, oy);
      ctx.lineTo(ox + span, oy);
      ctx.moveTo(ox, oy - span * 0.72);
      ctx.lineTo(ox, oy + span * 0.72);
      ctx.stroke();

      // Real-area calibrated concentric area circles
      if (wsR > 0.02) {
        ctx.setLineDash([3, 7]);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        for (const areaKm2 of OVERLAY_AREA_RINGS_KM2) {
          const rKm = Math.sqrt(areaKm2 / Math.PI);
          const r = rKm * this.dim.kO * z;
          if (r < 14 || r > Math.max(g.vw, g.vh) * 0.72 * z) continue;
          ctx.globalAlpha = a * wsR * 0.24;
          ctx.strokeStyle = '#94A3B8';
          ctx.beginPath();
          ctx.arc(ox, oy, r, 0, Math.PI * 2);
          ctx.stroke();
          ctx.globalAlpha = a * wsR * 0.75;
          ctx.fillStyle = '#CBD5E1';
          const lbl = areaKm2 >= 1_000_000 ? `${areaKm2 / 1_000_000}M KM²` : `${areaKm2 / 1_000}K KM²`;
          ctx.fillText(lbl, ox + 6, oy - r - 3);
        }
      }

      // Equal-area reference circle
      if (wsE > 0.02) {
        const r = this.dim.peqO * z;
        ctx.setLineDash([3, 7]);
        ctx.globalAlpha = a * wsE * 0.24;
        ctx.strokeStyle = '#94A3B8';
        ctx.beginPath();
        ctx.arc(ox, oy, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = a * wsE * 0.65;
        ctx.fillStyle = '#CBD5E1';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText('EQUAL AREA CIRCLE', ox + 6, oy - r - 4);
      }

      // Origin dot & axis caption
      ctx.setLineDash([]);
      ctx.globalAlpha = a * 0.65;
      ctx.fillStyle = '#E2E8F0';
      ctx.beginPath();
      ctx.arc(ox, oy, 2.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = a * 0.45;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText('PRINCIPAL AXIS  →', ox + span, oy - 5);
    }
    ctx.restore();
  }

  /** Field mode: log-log Duration (days) × Affected Area (km²) hydrological regime axes. */
  private drawFieldAxes(alpha: number, s: number): void {
    const { ctx } = this;
    const { z, tx, ty } = this.cam;
    ctx.save();
    ctx.font = '9.5px "JetBrains Mono", ui-monospace, monospace';
    ctx.lineWidth = 1;

    for (let h = 0; h < this.nGroups; h++) {
      const a = h === 0 ? alpha : alpha * s;
      if (a < 0.005) continue;
      const g = this.geos[h];
      const x0 = g.fx0 * z + tx;
      const x1 = g.fx1 * z + tx;
      const y0 = g.fy0 * z + ty;
      const y1 = g.fy1 * z + ty;

      // Baseline & left axis
      ctx.strokeStyle = '#94A3B8';
      ctx.globalAlpha = a * 0.35;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y0);
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0, y1);
      ctx.stroke();

      // X ticks (Duration in days, log scale)
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (const d of FIELD_DUR_TICKS) {
        const fx = Math.log10(d) / LOG_DUR_MAX;
        const x = lerp(x0, x1, fx);
        ctx.globalAlpha = a * 0.08;
        ctx.beginPath();
        ctx.moveTo(x, y0);
        ctx.lineTo(x, y1);
        ctx.stroke();
        ctx.globalAlpha = a * 0.42;
        ctx.beginPath();
        ctx.moveTo(x, y0);
        ctx.lineTo(x, y0 + 5);
        ctx.stroke();
        ctx.globalAlpha = a * 0.78;
        ctx.fillStyle = '#CBD5E1';
        ctx.fillText(`${d}d`, x, y0 + 8);
      }

      // Y ticks (Area in km², log scale)
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const ar of FIELD_AREA_TICKS) {
        const fy = (Math.log10(ar) - LOG_AREA_MIN) / (LOG_AREA_MAX - LOG_AREA_MIN);
        const y = lerp(y0, y1, fy);
        ctx.globalAlpha = a * 0.08;
        ctx.beginPath();
        ctx.moveTo(x0, y);
        ctx.lineTo(x1, y);
        ctx.stroke();
        ctx.globalAlpha = a * 0.42;
        ctx.beginPath();
        ctx.moveTo(x0 - 5, y);
        ctx.lineTo(x0, y);
        ctx.stroke();
        ctx.globalAlpha = a * 0.78;
        ctx.fillStyle = '#CBD5E1';
        const lbl = ar >= 1_000_000 ? '1M' : `${ar / 1000}K`;
        ctx.fillText(lbl, x0 - 8, y);
      }

      // Axis labels
      ctx.globalAlpha = a * 0.52;
      ctx.fillStyle = '#94A3B8';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText('DURATION (DAYS) →', x1, y0 - 6);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('↑ AFFECTED AREA (KM²)', x0 + 6, y1 + 4);
    }
    ctx.restore();
  }

  /** Radial mode: chronological compass ring (1985 at top, sweeping clockwise) + magnitude rings. */
  private drawRadialGuides(alpha: number, s: number): void {
    const { ctx } = this;
    const { z, tx, ty } = this.cam;
    const span = this.tMax - this.tMin;
    ctx.save();
    const compactSplit = s > 0.4 && this.nGroups > 3;
    ctx.font = `${compactSplit ? 9 : 10}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeStyle = '#94A3B8';
    ctx.fillStyle = '#CBD5E1';
    ctx.lineWidth = 1;
    const marks = 7;
    const lblOffX = lerp(20, 14, s);
    const lblOffY = lerp(14, 11, s);

    for (let h = 0; h < this.nGroups; h++) {
      const a = h === 0 ? alpha : alpha * s;
      if (a < 0.005) continue;
      const g = this.geos[h];
      const cx = g.cx * z + tx;
      const cy = g.cy * z + ty;
      const R = this.dim.radOuter * lerp(1.07, 1.05, s) * z;

      // Outer chronological ring
      ctx.globalAlpha = a * 0.16;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.stroke();

      // Inner magnitude reference rings (M4, M6, M8)
      ctx.setLineDash([2, 7]);
      for (const mVal of [4, 6, 8]) {
        const mn = clamp01((mVal - MAG_MIN) / (MAG_MAX - MAG_MIN));
        const r = (this.dim.radInner + mn * (this.dim.radOuter - this.dim.radInner)) * z;
        ctx.globalAlpha = a * 0.14;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
        if (this.nGroups <= 2 || s < 0.5) {
          ctx.globalAlpha = a * 0.5;
          ctx.fillText(`M${mVal}`, cx, cy - r - 7);
        }
      }
      ctx.setLineDash([]);

      for (let j = 0; j < marks; j++) {
        const phi = (j / marks) * Math.PI * 2;
        const sx = Math.sin(phi);
        const sy = -Math.cos(phi);
        ctx.globalAlpha = a * 0.4;
        ctx.beginPath();
        ctx.moveTo(cx + sx * (R - 3.5), cy + sy * (R - 3.5));
        ctx.lineTo(cx + sx * (R + 3.5), cy + sy * (R + 3.5));
        ctx.stroke();
        ctx.globalAlpha = a * 0.85;
        ctx.fillText(
          String(Math.round(this.tMin + (j / marks) * span)),
          cx + sx * (R + lblOffX),
          cy + sy * (R + lblOffY),
        );
      }

      // Live rotating sweep cursor during chronological playback
      if (this.play.active) {
        const f = clamp01((this.play.clock - this.tMin) / span);
        const phi = f * Math.PI * 2;
        const sx = Math.sin(phi);
        const sy = -Math.cos(phi);
        ctx.setLineDash([2, 7]);
        ctx.globalAlpha = a * 0.3;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + sx * R, cy + sy * R);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    ctx.restore();
  }

  /** Timeline mode: baseline with 5-year ticks, magnitude guide lines, and playback cursor. */
  private drawTimeAxis(alpha: number, s: number): void {
    const { ctx } = this;
    const { z, tx, ty } = this.cam;
    const span = this.tMax - this.tMin;
    ctx.save();
    ctx.font = '10px "JetBrains Mono", ui-monospace, monospace';
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#94A3B8';
    ctx.fillStyle = '#CBD5E1';

    for (let h = 0; h < this.nGroups; h++) {
      const a = h === 0 ? alpha : alpha * s;
      if (a < 0.005) continue;
      const g = this.geos[h];
      const y0 = g.ty0 * z + ty;
      const yTop = (g.ty0 - g.tH) * z + ty;
      const x0 = g.t0x * z + tx;
      const x1 = g.t1x * z + tx;

      // Baseline
      ctx.globalAlpha = a * 0.4;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y0);
      ctx.stroke();

      // Horizontal magnitude guides (M4, M6, M8)
      ctx.setLineDash([2, 8]);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const mVal of [4, 6, 8]) {
        const mn = clamp01((mVal - MAG_MIN) / (MAG_MAX - MAG_MIN));
        const ym = (g.ty0 - mn * g.tH) * z + ty;
        ctx.globalAlpha = a * 0.1;
        ctx.beginPath();
        ctx.moveTo(x0, ym);
        ctx.lineTo(x1, ym);
        ctx.stroke();
        ctx.globalAlpha = a * 0.6;
        ctx.fillText(`M${mVal}`, x0 - 7, ym);
      }
      ctx.setLineDash([]);

      // Year ticks
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (let yr = Math.ceil(this.tMin); yr <= this.tMax; yr++) {
        const x = (g.t0x + ((yr - this.tMin) / span) * (g.t1x - g.t0x)) * z + tx;
        const major = yr % 5 === 0;
        ctx.globalAlpha = a * (major ? 0.5 : 0.22);
        ctx.beginPath();
        ctx.moveTo(x, y0);
        ctx.lineTo(x, y0 + (major ? 7 : 3));
        ctx.stroke();
        if (major) {
          ctx.globalAlpha = a * 0.07;
          ctx.beginPath();
          ctx.moveTo(x, y0);
          ctx.lineTo(x, yTop);
          ctx.stroke();
          ctx.globalAlpha = a * 0.85;
          ctx.fillText(String(yr), x, y0 + 10);
        }
      }

      if (this.play.active) {
        const f = clamp01((this.play.clock - this.tMin) / span);
        const x = (g.t0x + f * (g.t1x - g.t0x)) * z + tx;
        ctx.setLineDash([2, 7]);
        ctx.globalAlpha = a * 0.28;
        ctx.beginPath();
        ctx.moveTo(x, y0);
        ctx.lineTo(x, yTop);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    ctx.restore();
  }

  private drawLand(alpha: number, s: number): void {
    const { ctx, H } = this;
    const { z, tx, ty } = this.cam;
    for (let h = 0; h < this.nGroups; h++) {
      const a = h === 0 ? alpha : alpha * s;
      if (a < 0.005) continue;
      const g = this.geos[h];
      ctx.save();
      ctx.beginPath();
      ctx.rect((g.cx - g.vw / 2) * z + tx, 0, g.vw * z, H);
      ctx.clip();
      ctx.lineWidth = 0.75;
      ctx.fillStyle = `rgba(148,163,184,${0.07 * a})`;
      ctx.strokeStyle = `rgba(148,163,184,${0.3 * a})`;
      for (const off of [-360, 0, 360]) {
        for (const ring of LAND) {
          ctx.beginPath();
          for (let i = 0; i < ring.length; i++) {
            const x = (g.cx + (ring[i][0] + off - MAP_CENTER_LON) * g.mk) * z + tx;
            const y = (g.cy - ring[i][1] * g.mk) * z + ty;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
      }
      ctx.restore();
    }
  }

  private drawPanelChrome(
    alpha: number,
    grid: { cols: number; rows: number },
    labels: string[],
    geos: Geo[],
    n: number,
    W: number,
    H: number,
    dpr: number,
  ): void {
    if (alpha < 0.005) return;
    const { ctx } = this;
    const { cols, rows } = grid;
    const r = this.rect;
    ctx.save();
    ctx.globalAlpha = alpha * 0.45;
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1 / dpr + 0.25;
    ctx.beginPath();
    for (let c = 1; c < cols; c++) {
      const dx = Math.round(r.x0 + (c * r.w) / cols) + 0.5;
      ctx.moveTo(dx, 0);
      ctx.lineTo(dx, H);
    }
    for (let rr = 1; rr < rows; rr++) {
      const dy = Math.round(r.y0 + (rr * r.h) / rows) + 0.5;
      ctx.moveTo(0, dy);
      ctx.lineTo(W, dy);
    }
    ctx.stroke();

    ctx.font = `${n > 3 ? 9 : 10}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = '#94A3B8';
    ctx.globalAlpha = alpha * 0.82;
    const cellW = r.w / cols;
    const cellH = r.h / rows;
    for (let h = 0; h < n; h++) {
      const g = geos[h];
      const row = Math.floor(h / cols);
      const y = r.y0 + (row + 1) * cellH - 4;
      ctx.fillText(labels[h] ?? '', g.cx, y, Math.max(40, cellW - 10));
    }
    ctx.restore();
  }

  // ---------- hover hit-testing ----------

  private updateHover(): void {
    const ptr = this.pointer;
    if (!ptr || this.dragging || this.play.active) {
      this.setHover(null);
      return;
    }
    const px = ptr.x;
    const py = ptr.y;
    const pad = 10;
    const maxEdgeD2 = 11 * 11;

    let bestEdge: Prepared | null = null;
    let bestEdgeD2 = maxEdgeD2;
    let bestInside: Prepared | null = null;
    let bestInsideArea = Infinity;

    for (const p of this.floods) {
      if (!p.target || p.alpha < 0.5) continue;
      if (px < p.bMinX - pad || px > p.bMaxX + pad || py < p.bMinY - pad || py > p.bMaxY + pad) continue;

      // Check distance to polygon perimeter edges
      for (let i = 0; i < p.n; i++) {
        const j = (i + 1) % p.n;
        const d2 = segDist2(px, py, p.sx[i], p.sy[i], p.sx[j], p.sy[j]);
        if (d2 < bestEdgeD2) {
          bestEdgeD2 = d2;
          bestEdge = p;
        }
      }

      // Also check point-in-polygon, preferring the smallest enclosing flood (lets users pick small floods inside large ones)
      if (p.bArea < bestInsideArea && pointInPoly(px, py, p.sx, p.sy, p.n)) {
        bestInsideArea = p.bArea;
        bestInside = p;
      }
    }

    // Prefer a direct edge hit when very close (< 6px), otherwise smallest containing polygon, else nearest edge
    this.setHover(bestEdgeD2 < 36 ? bestEdge : bestInside ?? bestEdge);
  }
}

function segDist2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const abx = bx - ax;
  const aby = by - ay;
  const len2 = abx * abx + aby * aby;
  let t = len2 === 0 ? 0 : ((px - ax) * abx + (py - ay) * aby) / len2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = px - (ax + abx * t);
  const dy = py - (ay + aby * t);
  return dx * dx + dy * dy;
}

function pointInPoly(px: number, py: number, sx: Float32Array, sy: Float32Array, n: number): boolean {
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = sx[i];
    const yi = sy[i];
    const xj = sx[j];
    const yj = sy[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}
