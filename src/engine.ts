import { LAND } from './land';
import {
  FLOOD_TYPE_META,
  FLOOD_TYPES,
  REGION_GROUPS,
  type AnchorMode,
  type ColorMode,
  type Flood,
  type FloodType,
  type Region,
  type RenderMode,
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
const MODES: readonly ViewMode[] = ['flow', 'drop', 'field', 'radial', 'timeline', 'map'];
const RENDERS: readonly RenderMode[] = ['surface', 'trajectory', 'depth'];
const ANCHORS: readonly AnchorMode[] = ['source', 'center', 'end'];
const SCALES: readonly ScaleMode[] = ['real', 'equal', 'fixed'];
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 35;
const MAX_PANELS = 6;

const REGION_ORDER: readonly Region[] = ['NA', 'SA', 'EU', 'AF', 'AS', 'OC'];
const REGION_LABELS = ['NORTH AMERICA', 'SOUTH AMERICA', 'EUROPE', 'AFRICA', 'ASIA', 'OCEANIA'];
const TYPE_LABELS = FLOOD_TYPES.map((t) => FLOOD_TYPE_META[t].short.toUpperCase());

const OVERLAY_AREA_RINGS_KM2 = [10_000, 100_000, 500_000, 2_000_000] as const;
const FLOW_DIST_TICKS_KM = [250, 500, 1000, 1500] as const;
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

export const DEPTH_COLORS = {
  shallow: '#172554',
  moderate: '#0369A1',
  deep: '#38BDF8',
  extreme: '#E0F2FE',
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

// Bathymetric dark-to-light depth ramp (0 = dark shallow abyss -> 1 = luminous ice-cyan crest)
const DEPTH_STOPS: ReadonlyArray<readonly [number, number, number, number]> = [
  [0.0, 0x0a, 0x16, 0x33], // dark abyssal navy
  [0.28, 0x14, 0x35, 0x6e], // deep marine blue
  [0.52, 0x03, 0x69, 0xa1], // ocean sapphire
  [0.74, 0x22, 0xd3, 0xee], // luminous aqua
  [0.92, 0xba, 0xe6, 0xfd], // bright glacier sky
  [1.0, 0xf0, 0xf9, 0xff], // pale ice crest
];

function buildLut(stops: ReadonlyArray<readonly [number, number, number, number]>, min: number, max: number): string[] {
  const out: string[] = [];
  for (let i = 0; i <= 100; i++) {
    const v = min + (i / 100) * (max - min);
    let a = stops[0];
    let b = stops[stops.length - 1];
    for (let j = 0; j < stops.length - 1; j++) {
      if (v <= stops[j + 1][0]) {
        a = stops[j];
        b = stops[j + 1];
        break;
      }
    }
    const t = Math.min(1, Math.max(0, (v - a[0]) / Math.max(1e-6, b[0] - a[0])));
    const r = Math.round(a[1] + (b[1] - a[1]) * t);
    const g = Math.round(a[2] + (b[2] - a[2]) * t);
    const bl = Math.round(a[3] + (b[3] - a[3]) * t);
    out.push(`rgb(${r},${g},${bl})`);
  }
  return out;
}

const MAG_LUT = buildLut(MAG_STOPS, 3.0, 8.4);
const DEPTH_LUT = buildLut(DEPTH_STOPS, 0, 1);

export function magColor(mag: number): string {
  const idx = Math.round(clamp01((mag - 3.0) / 5.4) * 100);
  return MAG_LUT[idx];
}

export function depthColor(d: number): string {
  return DEPTH_LUT[Math.round(clamp01(d) * 100)];
}

/** Modulates a flood-type base RGB darker when shallow and lighter/paler when deep. */
function depthTintedColor(rgb: readonly [number, number, number], d: number): string {
  const t = clamp01(d);
  let r: number;
  let g: number;
  let b: number;
  if (t < 0.55) {
    const f = 0.24 + (t / 0.55) * 0.76;
    r = Math.round(10 + (rgb[0] - 10) * f);
    g = Math.round(16 + (rgb[1] - 16) * f);
    b = Math.round(30 + (rgb[2] - 30) * f);
  } else {
    const f = ((t - 0.55) / 0.45) * 0.68;
    r = Math.round(rgb[0] + (244 - rgb[0]) * f);
    g = Math.round(rgb[1] + (250 - rgb[1]) * f);
    b = Math.round(rgb[2] + (255 - rgb[2]) * f);
  }
  return `rgb(${r},${g},${b})`;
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
  private renderedFinal = true;
  constructor(
    initial: number[],
    private readonly duration: number,
  ) {
    this.from = initial.slice();
    this.to = initial.slice();
  }
  peek(now: number): number[] {
    const e = easeInOutCubic(clamp01((now - this.start) / this.duration));
    return this.from.map((f, i) => lerp(f, this.to[i], e));
  }
  value(now: number): number[] {
    const t = clamp01((now - this.start) / this.duration);
    if (t >= 1) this.renderedFinal = true;
    const e = easeInOutCubic(t);
    return this.from.map((f, i) => lerp(f, this.to[i], e));
  }
  retarget(to: number[], now: number): void {
    this.from = this.peek(now);
    this.to = to.slice();
    this.start = now;
    this.renderedFinal = false;
  }
  active(): boolean {
    return !this.renderedFinal;
  }
}

interface Prepared {
  f: Flood;
  n: number;
  m: number;
  hemi: 0 | 1;
  grp: number;
  pgrp: number;
  /** Start->End chord-aligned contour (km from centroid, source->end chord along +x). */
  px: Float32Array;
  py: Float32Array;
  /** Start->End chord-aligned trajectory spine (upstream source -> downstream end along +x). */
  ptx: Float32Array;
  pty: Float32Array;
  /** Normalized local valley half-width along trajectory stations (0.28..1). */
  twNorm: Float32Array;
  /** Straight source-to-end chord distance in km. */
  straight: number;
  /** Equivalent-circle radius of the polygon in km (sqrt(polyArea / pi)). */
  rNorm: number;
  /** Farthest vertex radius in km. */
  rMax: number;
  /** Unwrapped geographic map coordinates (lon - center, lat) for contour and spine. */
  mx: Float32Array;
  my: Float32Array;
  mtx: Float32Array;
  mty: Float32Array;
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
  /** Precomputed colors for fast rendering across all render & color modes. */
  magCol: string;
  typeCol: string;
  depthOuter: string;
  depthMid: string;
  depthCore: string;
  typeDepthOuter: string;
  typeDepthMid: string;
  typeDepthCore: string;
  /** Animated visibility & filter pass flag. */
  alpha: number;
  target: boolean;
  /** Projected screen-space polygon, trajectory, centroid, source & end points for current frame. */
  sx: Float32Array;
  sy: Float32Array;
  stx: Float32Array;
  sty: Float32Array;
  scx: number;
  scy: number;
  ssrcx: number;
  ssrcy: number;
  sendx: number;
  sendy: number;
  bMinX: number;
  bMaxX: number;
  bMinY: number;
  bMaxY: number;
  bArea: number;
  tbMinX: number;
  tbMaxX: number;
  tbMinY: number;
  tbMaxY: number;
}

interface Dim {
  /** Flow view scales: edge-anchored (Source/End) vs Centre-anchored. */
  kFlEdge: number;
  kFlCtr: number;
  peqFlEdge: number;
  peqFlCtr: number;
  pfxFl: number;
  /** Drop view scales: edge-anchored (Source/End) vs Centre-anchored. */
  kDrEdge: number;
  kDrCtr: number;
  peqDrEdge: number;
  peqDrCtr: number;
  pfxDr: number;
  /** Field miniature sizing. */
  kMini: number;
  peqMini: number;
  pfxMini: number;
  /** Radial view scales: edge-anchored sunburst vs Centre-anchored magnitude rings. */
  kRadEdge: number;
  peqRadEdge: number;
  pfxRadEdge: number;
  kRadCtr: number;
  peqRadCtr: number;
  pfxRadCtr: number;
  /** Timeline view scales: edge-anchored rising vs Centre-anchored magnitude height. */
  kTimeEdge: number;
  peqTimeEdge: number;
  pfxTimeEdge: number;
  kTimeCtr: number;
  peqTimeCtr: number;
  pfxTimeCtr: number;
  /** Radial core hub, magnitude inner & outer ring radii (px). */
  radCore: number;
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
  /** Flow horizontal start (Source) and end (End point) anchors (world px). */
  flowX0: number;
  flowX1: number;
  /** Drop vertical start (Source bottom) and end (End point top) anchors (world px). */
  dropY0: number;
  dropY1: number;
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
  private floodsByDepth: Prepared[] = [];
  private view: ViewState | null = null;
  private weightTween = new Tween([1, 0, 0, 0, 0, 0], TRANSITION_MS);
  private renderTween = new Tween([1, 0, 0], TRANSITION_MS);
  private anchorTween = new Tween([1, 0, 0], TRANSITION_MS);
  private scaleTween = new Tween([1, 0, 0], TRANSITION_MS);
  private splitTween = new Tween([0], TRANSITION_MS);
  private colorBy: ColorMode = 'magnitude';
  private curRenderWeight: [number, number, number] = [1, 0, 0];
  private progress = 1;
  private tMin = 1985;
  private tMax = 2020;
  private intensity = 0.65;
  private W = 0;
  private H = 0;
  private dpr = 1;
  private raf = 0;
  private last = 0;
  private running = false;
  private dirty = true;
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
  private straight90 = 580;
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
    return {
      cx: 0,
      cy: 0,
      vw: 1,
      vh: 1,
      mk: 1,
      flowX0: 0,
      flowX1: 1,
      dropY0: 1,
      dropY1: 0,
      fx0: 0,
      fx1: 1,
      fy0: 1,
      fy1: 0,
      t0x: 0,
      t1x: 1,
      ty0: 1,
      tH: 1,
    };
  }

  private blankDim(): Dim {
    return {
      kFlEdge: 1,
      kFlCtr: 1,
      peqFlEdge: 1,
      peqFlCtr: 1,
      pfxFl: 1,
      kDrEdge: 1,
      kDrCtr: 1,
      peqDrEdge: 1,
      peqDrCtr: 1,
      pfxDr: 1,
      kMini: 1,
      peqMini: 1,
      pfxMini: 1,
      kRadEdge: 1,
      peqRadEdge: 1,
      pfxRadEdge: 1,
      kRadCtr: 1,
      peqRadCtr: 1,
      pfxRadCtr: 1,
      kTimeEdge: 1,
      peqTimeEdge: 1,
      pfxTimeEdge: 1,
      kTimeCtr: 1,
      peqTimeCtr: 1,
      pfxTimeCtr: 1,
      radCore: 1,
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
    this.dirty = true;
  }

  zoomBy(factor: number): void {
    this.zoomAt(this.rect.x0 + this.rect.w / 2, this.rect.y0 + this.rect.h / 2, factor);
  }

  resetCamera = (): void => {
    this.camTarget = { z: 1, tx: 0, ty: 0 };
    this.dirty = true;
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
        this.dirty = true;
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
      this.dirty = true;
    }
    this.pointers.set(e.pointerId, cur);
  };

  private onPointerUp = (e: PointerEvent): void => {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 0 && this.dragging) {
      this.dragging = false;
      this.dirty = true;
      this.updateCursor();
    }
  };

  private updateCursor(): void {
    this.canvas.style.cursor = this.dragging ? 'grabbing' : this.hovered ? 'crosshair' : 'grab';
  }

  // ---------- public API ----------

  setData(floods: Flood[]): void {
    this.floods = floods.map((f) => this.prepare(f));
    this.floodsByDepth = this.floods.slice().sort((a, b) => a.f.depth - b.f.depth);
    this.intro = this.floods.length > 0 ? 0 : 1;
    this.computeSplitStats();
    this.assignGroups(this.curLayout.key);

    // 92nd-percentile farthest vertex radius & 90th-percentile straight Source->End reach (km)
    const reaches = this.floods.map((p) => p.rMax).sort((a, b) => a - b);
    this.reach90 = Math.max(120, reaches[Math.floor(reaches.length * 0.92)] ?? 450);
    const straights = this.floods.map((p) => p.straight).sort((a, b) => a - b);
    this.straight90 = Math.max(160, straights[Math.floor(straights.length * 0.9)] ?? 580);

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
    this.dirty = true;
  }

  setView(next: ViewState): void {
    const now = performance.now();
    const prev = this.view;
    this.view = next;
    this.colorBy = next.colorBy;
    this.progress = clamp01(next.progress);

    if (!prev || prev.mode !== next.mode) {
      this.weightTween.retarget(
        MODES.map((m) => (m === next.mode ? 1 : 0)),
        now,
      );
    }
    if (!prev || prev.render !== next.render) {
      this.renderTween.retarget(
        RENDERS.map((r) => (r === next.render ? 1 : 0)),
        now,
      );
    }
    if (!prev || prev.anchor !== next.anchor) {
      this.anchorTween.retarget(
        ANCHORS.map((a) => (a === next.anchor ? 1 : 0)),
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
    this.dirty = true;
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
      if (this.splitTween.peek(now)[0] > 0.003) return;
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
    this.dirty = true;
  }

  setInsets(insets: Insets): void {
    this.insets = insets;
    this.dirty = true;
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
    this.dirty = true;
  }

  playToggle(): boolean {
    if (!this.play.active) return false;
    this.play.running = !this.play.running;
    this.dirty = true;
    return this.play.running;
  }

  playSetSpeed(rate: number, dur: number): void {
    this.play.rate = rate;
    this.play.dur = dur;
    this.dirty = true;
  }

  playStop(): void {
    this.play.active = false;
    this.play.running = false;
    this.cb.onPlayClock?.(null);
    this.dirty = true;
  }

  setShift(px: number): void {
    this.shiftTarget = px;
    this.dirty = true;
  }

  setPointer(x: number | null, y = 0): void {
    if (x === null) {
      if (this.pointer !== null) {
        this.pointer = null;
        this.dirty = true;
      }
      return;
    }
    if (!this.pointer || this.pointer.x !== x || this.pointer.y !== y) {
      this.pointer = { x, y };
      this.dirty = true;
    }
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
    this.dirty = true;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.dirty = true;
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
    const m = f.tx.length;
    const px = new Float32Array(n);
    const py = new Float32Array(n);
    const mx = new Float32Array(n);
    const my = new Float32Array(n);

    // Rotate both polygon and trajectory by -seAng so the exact Source -> End chord lies along +x
    const dxSE = f.tx[m - 1] - f.tx[0];
    const dySE = f.ty[m - 1] - f.ty[0];
    const seDist = Math.hypot(dxSE, dySE);
    const seAng = seDist > 1e-4 ? Math.atan2(dySE, dxSE) : f.ang;
    const ca = Math.cos(-seAng);
    const sa = Math.sin(-seAng);
    const straight = Math.max(5, seDist);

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

    // Trajectory spine (10 stations upstream Source -> downstream End) in the exact same frame as px/py
    const ptx = new Float32Array(m);
    const pty = new Float32Array(m);
    const mtx = new Float32Array(m);
    const mty = new Float32Array(m);
    const twNorm = new Float32Array(m);

    let maxW = 1;
    for (let k = 0; k < m; k++) if (f.tw[k] > maxW) maxW = f.tw[k];

    for (let k = 0; k < m; k++) {
      const xi = f.tx[k];
      const yi = f.ty[k];
      ptx[k] = xi * ca - yi * sa;
      pty[k] = xi * sa + yi * ca;
      mtx[k] = lon0 + xi / (KM_PER_DEG * cosLat);
      mty[k] = Math.max(-85, Math.min(85, f.lat + yi / KM_PER_DEG));
      twNorm[k] = 0.28 + 0.72 * (f.tw[k] / maxW);
    }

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

    const d = f.depth;
    const rgb = FLOOD_TYPE_META[f.type].rgb;

    return {
      f,
      n,
      m,
      hemi: f.hemi === 'N' ? 0 : 1,
      grp: 0,
      pgrp: 0,
      px,
      py,
      ptx,
      pty,
      twNorm,
      straight,
      rNorm,
      rMax,
      mx,
      my,
      mtx,
      mty,
      fieldX,
      fieldY,
      magNorm,
      t: f.t0,
      tf: 0,
      cr: 1,
      sr: 0,
      magCol: magColor(f.mag),
      typeCol: typeColor(f.type),
      depthOuter: depthColor(d * 0.42),
      depthMid: depthColor(d * 0.74),
      depthCore: depthColor(Math.min(1, d * 1.05)),
      typeDepthOuter: depthTintedColor(rgb, d * 0.4),
      typeDepthMid: depthTintedColor(rgb, d * 0.72),
      typeDepthCore: depthTintedColor(rgb, Math.min(1, d * 1.05)),
      alpha: 0,
      target: false,
      sx: new Float32Array(n),
      sy: new Float32Array(n),
      stx: new Float32Array(m),
      sty: new Float32Array(m),
      scx: 0,
      scy: 0,
      ssrcx: 0,
      ssrcy: 0,
      sendx: 0,
      sendy: 0,
      bMinX: 0,
      bMaxX: 0,
      bMinY: 0,
      bMaxY: 0,
      bArea: 0,
      tbMinX: 0,
      tbMaxX: 0,
      tbMinY: 0,
      tbMaxY: 0,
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
    this.dirty = true;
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
      const moving = this.update(dt, now);
      if (moving || this.dirty) {
        this.dirty = false;
        this.draw(now);
      }
    } catch (err) {
      console.error('[deluge] frame error', err);
    }
  };

  private update(dt: number, now: number): boolean {
    this.reconcileLayout(now);
    let moving =
      this.weightTween.active() ||
      this.renderTween.active() ||
      this.anchorTween.active() ||
      this.scaleTween.active() ||
      this.splitTween.active() ||
      this.swapActive;

    const fade = 1 - Math.exp(-dt * 9);
    for (const p of this.floods) {
      const t = p.target ? 1 : 0;
      if (p.alpha !== t) {
        p.alpha += (t - p.alpha) * fade;
        if (Math.abs(t - p.alpha) < 0.002) p.alpha = t;
        moving = true;
      }
    }

    const hTarget = this.hovered ? 1 : 0;
    if (this.hoverDim !== hTarget) {
      this.hoverDim += (hTarget - this.hoverDim) * (1 - Math.exp(-dt * 10));
      if (Math.abs(hTarget - this.hoverDim) < 0.002) this.hoverDim = hTarget;
      moving = true;
    }

    if (this.shift !== this.shiftTarget) {
      this.shift += (this.shiftTarget - this.shift) * (1 - Math.exp(-dt * 10));
      if (Math.abs(this.shiftTarget - this.shift) < 0.05) this.shift = this.shiftTarget;
      moving = true;
    }

    if (this.intro < 1) {
      this.intro = Math.min(1, this.intro + dt / 1.4);
      moving = true;
    }

    const pl = this.play;
    if (pl.active && pl.running) {
      moving = true;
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
    if (c.z !== t.z || c.tx !== t.tx || c.ty !== t.ty) {
      c.z += (t.z - c.z) * ease;
      c.tx += (t.tx - c.tx) * ease;
      c.ty += (t.ty - c.ty) * ease;
      if (Math.abs(t.z - c.z) < 1e-4 && Math.abs(t.tx - c.tx) < 0.01 && Math.abs(t.ty - c.ty) < 0.01) {
        Object.assign(c, t);
      }
      moving = true;
    }

    return moving;
  }

  private computeGeos(now: number): { w: number[]; s: number; ws: number[]; aw: number[] } {
    const w = this.weightTween.value(now);
    const ws = this.scaleTween.value(now);
    const aw = this.anchorTween.value(now);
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
    return { w, s, ws, aw };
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

    const padX = Math.max(26, Math.min(54, vw * 0.095));
    const padY = Math.max(28, Math.min(48, vh * 0.115));

    // Flow (horizontal Start -> End) and Drop (vertical Start -> End) spans
    const flowSpan = Math.min(vw * lerp(0.62, 0.65, s), vh * 0.88);
    const dropSpan = Math.min(vh * lerp(0.62, 0.65, s), vw * 0.82);

    d.kFlEdge = Math.min((flowSpan * 0.62) / this.straight90, (vh * 0.3) / this.reach90);
    d.kFlCtr = (0.37 * m) / this.reach90;
    d.peqFlEdge = 0.2 * m;
    d.peqFlCtr = 0.27 * m;
    d.pfxFl = flowSpan;

    d.kDrEdge = Math.min((dropSpan * 0.6) / this.straight90, (vw * 0.3) / this.reach90);
    d.kDrCtr = (0.37 * m) / this.reach90;
    d.peqDrEdge = 0.2 * m;
    d.peqDrCtr = 0.27 * m;
    d.pfxDr = dropSpan;

    // Miniature polygon sizing for Field and Centre-anchored Radial / Timeline
    const miniBase = Math.max(5.5, Math.min(18, m * 0.025));
    d.kMini = (miniBase * 2.2) / this.reach90;
    d.peqMini = miniBase * 0.72;
    d.pfxMini = miniBase * 1.9;

    // Radial rings: central hub (Source/End) + magnitude rings (Centre)
    d.radCore = lerp(0.055, 0.042, s) * m;
    d.radInner = lerp(0.11, 0.08, s) * m;
    d.radOuter = lerp(0.41, 0.315, s) * m;
    const radSpan = Math.max(24, d.radOuter - d.radCore);

    d.kRadEdge = (radSpan * 0.72) / this.straight90;
    d.peqRadEdge = radSpan * 0.19;
    d.pfxRadEdge = radSpan * 0.92;
    d.kRadCtr = (miniBase * 2.1) / this.reach90;
    d.peqRadCtr = miniBase * 0.68;
    d.pfxRadCtr = miniBase * 1.85;

    // Timeline rising height (Source/End) vs magnitude height (Centre)
    const tHRef = Math.max(60, vh - 2 * padY - 26);
    d.kTimeEdge = (tHRef * 0.68) / this.straight90;
    d.peqTimeEdge = tHRef * 0.14;
    d.pfxTimeEdge = tHRef * 0.86;
    d.kTimeCtr = (miniBase * 2.2) / this.reach90;
    d.peqTimeCtr = miniBase * 0.7;
    d.pfxTimeCtr = miniBase * 1.9;

    d.mk = Math.min((vw * 0.94) / 360, (vh * 0.92) / 160);

    for (let h = 0; h < MAX_PANELS; h++) {
      const g = geos[h];
      const col = h % cols;
      const row = Math.floor(h / cols);
      g.cx = left + lerp(Vw / 2, ((col + 0.5) * Vw) / cols, s);
      g.cy = lerp(cyc, top + ((row + 0.5) * Vh) / rows, s) - s * 6;
      g.vw = vw;
      g.vh = vh;
      g.mk = d.mk;

      g.flowX0 = g.cx - flowSpan * 0.5;
      g.flowX1 = g.cx + flowSpan * 0.5;
      g.dropY0 = g.cy + dropSpan * 0.48;
      g.dropY1 = g.cy - dropSpan * 0.52;

      // Field plot bounds (Duration x Area)
      g.fx0 = g.cx - vw / 2 + padX + 12;
      g.fx1 = g.cx + vw / 2 - padX;
      g.fy0 = g.cy + vh / 2 - padY - 12;
      g.fy1 = g.cy - vh / 2 + padY + 6;

      // Timeline plot bounds
      g.t0x = g.cx - vw / 2 + padX;
      g.t1x = g.cx + vw / 2 - padX;
      g.ty0 = g.cy + vh / 2 - padY - 14;
      g.tH = tHRef;
    }
    return { cols, rows };
  }

  private blendGeo(out: Geo, a: Geo, b: Geo, e: number): Geo {
    out.cx = lerp(a.cx, b.cx, e);
    out.cy = lerp(a.cy, b.cy, e);
    out.vw = lerp(a.vw, b.vw, e);
    out.vh = lerp(a.vh, b.vh, e);
    out.mk = lerp(a.mk, b.mk, e);
    out.flowX0 = lerp(a.flowX0, b.flowX0, e);
    out.flowX1 = lerp(a.flowX1, b.flowX1, e);
    out.dropY0 = lerp(a.dropY0, b.dropY0, e);
    out.dropY1 = lerp(a.dropY1, b.dropY1, e);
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
    const { w, s, ws, aw } = this.computeGeos(now);
    const [wFl, wDr, wF, wR, wT, wM] = w;
    const [wsR, wsE, wsFx] = ws;
    const [wSrc, wCtr, wEnd] = aw;
    const wEdge = wSrc + wEnd;
    const wBundle = wFl + wDr;
    const rw = this.renderTween.value(now);
    const [wSurf, wTraj, wDepth] = rw;
    this.curRenderWeight = [wSurf, wTraj, wDepth];
    const { z, tx, ty } = this.cam;
    const swapE = this.swapActive ? this.swapTween.value(now)[0] : 1;
    const ax = swapE;
    const dm = this.swapActive ? this.blendDim(this.prevSnap.dim, this.dim, swapE) : this.dim;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, W, H);

    // Guides & geographic backdrop (Flow/Drop guides draw after floods so labels & ticks stay crisp)
    if (wM * ax > 0.01) this.drawLand(wM * ax, s);
    if (wF * ax > 0.01) this.drawFieldAxes(wF * ax, s);
    if (wR * ax > 0.01) this.drawRadialGuides(wR * ax, aw, wsFx, dm, s);
    if (wT * ax > 0.01) this.drawTimeAxis(wT * ax, aw, wsFx, dm, s);

    if (s > 0.005) {
      this.drawPanelChrome(s * ax, this.grid, this.panelLabels, this.geos, this.nGroups, W, H, dpr);
      if (this.swapActive) {
        const ps = this.prevSnap;
        this.drawPanelChrome(s * (1 - swapE), ps.grid, ps.labels, ps.geos, ps.n, W, H, dpr);
      }
    }

    const needPoly = wSurf + wDepth > 0.005;
    const needTraj = wTraj > 0.005;

    // Shared projection helper so a flood's polygon, trajectory, and source/end anchors ALWAYS
    // share the exact same screen-space position, scale, and orientation across every view and layer.
    const projectFlood = (p: Prepared, doPoly: boolean, doTraj: boolean): void => {
      const g = this.swapActive
        ? this.blendGeo(this.scratchGeo, this.prevSnap.geos[p.pgrp], this.geos[p.grp], swapE)
        : this.geos[p.grp];

      const invR = 1 / p.rNorm;
      const invS = 1 / p.straight;

      const kFl = wEdge * dm.kFlEdge + wCtr * dm.kFlCtr;
      const peqFl = wEdge * dm.peqFlEdge + wCtr * dm.peqFlCtr;
      const sFl = wsR * kFl + wsE * (peqFl * invR) + wsFx * (dm.pfxFl * invS);

      const kDr = wEdge * dm.kDrEdge + wCtr * dm.kDrCtr;
      const peqDr = wEdge * dm.peqDrEdge + wCtr * dm.peqDrCtr;
      const sDr = wsR * kDr + wsE * (peqDr * invR) + wsFx * (dm.pfxDr * invS);

      const realMiniClamp = Math.min(34 * invR, Math.max(2.6 * invR, dm.kMini));
      const sF = wsR * realMiniClamp + wsE * (dm.peqMini * invR) + wsFx * (dm.pfxMini * invS);

      const realRadEdge = Math.min(dm.pfxRadEdge * 1.25 * invS, dm.kRadEdge);
      const realRadCtr = Math.min(30 * invR, Math.max(2.4 * invR, dm.kRadCtr));
      const sR =
        wEdge * (wsR * realRadEdge + wsE * (dm.peqRadEdge * invR) + wsFx * (dm.pfxRadEdge * invS)) +
        wCtr * (wsR * realRadCtr + wsE * (dm.peqRadCtr * invR) + wsFx * (dm.pfxRadCtr * invS));

      const realTimeEdge = Math.min(dm.pfxTimeEdge * 1.25 * invS, dm.kTimeEdge);
      const realTimeCtr = Math.min(32 * invR, Math.max(2.5 * invR, dm.kTimeCtr));
      const sT =
        wEdge * (wsR * realTimeEdge + wsE * (dm.peqTimeEdge * invR) + wsFx * (dm.pfxTimeEdge * invS)) +
        wCtr * (wsR * realTimeCtr + wsE * (dm.peqTimeCtr * invR) + wsFx * (dm.pfxTimeCtr * invS));

      // Anchor offset in chord-aligned km frame: Source -> ptx[0], Centre -> (0,0), End -> ptx[m-1]
      const offX = wSrc * p.ptx[0] + wEnd * p.ptx[p.m - 1];
      const offY = wSrc * p.pty[0] + wEnd * p.pty[p.m - 1];

      // View origins in world space
      const flOx = wSrc * g.flowX0 + wCtr * g.cx + wEnd * g.flowX1;
      const drOy = wSrc * g.dropY0 + wCtr * g.cy + wEnd * g.dropY1;

      const fcx = g.fx0 + p.fieldX * (g.fx1 - g.fx0);
      const fcy = g.fy0 - p.fieldY * (g.fy0 - g.fy1);

      const radDist =
        wSrc * dm.radCore +
        wCtr * (dm.radInner + p.magNorm * (dm.radOuter - dm.radInner)) +
        wEnd * (dm.radCore + dm.pfxRadEdge);
      const cr = p.cr;
      const sr = p.sr;
      const rcx = g.cx + sr * radDist;
      const rcy = g.cy - cr * radDist;

      const tcx = g.t0x + p.tf * (g.t1x - g.t0x);
      const tiOy = wSrc * g.ty0 + wCtr * (g.ty0 - p.magNorm * g.tH) + wEnd * (g.ty0 - dm.pfxTimeEdge);

      const mapPtX = (lx: number, ly: number, mlon: number): number => {
        const u = lx - offX;
        const v = ly - offY;
        const rxR = u * sr - v * cr;
        return (
          (wFl * (flOx + u * sFl) +
            wDr * (g.cx - v * sDr) +
            wF * (fcx + lx * sF) +
            wR * (rcx + rxR * sR) +
            wT * (tcx - v * sT) +
            wM * (g.cx + mlon * g.mk)) *
            z +
          tx
        );
      };

      const mapPtY = (lx: number, ly: number, mlat: number): number => {
        const u = lx - offX;
        const v = ly - offY;
        const ryR = u * cr + v * sr;
        return (
          (wFl * (g.cy - v * sFl) +
            wDr * (drOy - u * sDr) +
            wF * (fcy - ly * sF) +
            wR * (rcy - ryR * sR) +
            wT * (tiOy - u * sT) +
            wM * (g.cy - mlat * g.mk)) *
            z +
          ty
        );
      };

      if (doPoly) {
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        let sumX = 0;
        let sumY = 0;
        for (let i = 0; i < p.n; i++) {
          const lx = p.px[i];
          const ly = p.py[i];
          const sx = mapPtX(lx, ly, p.mx[i]);
          const sy = mapPtY(lx, ly, p.my[i]);
          p.sx[i] = sx;
          p.sy[i] = sy;
          sumX += sx;
          sumY += sy;
          if (sx < minX) minX = sx;
          if (sx > maxX) maxX = sx;
          if (sy < minY) minY = sy;
          if (sy > maxY) maxY = sy;
        }
        p.scx = sumX / p.n;
        p.scy = sumY / p.n;
        p.bMinX = minX;
        p.bMaxX = maxX;
        p.bMinY = minY;
        p.bMaxY = maxY;
        p.bArea = Math.max(1, (maxX - minX) * (maxY - minY));
      }

      if (doTraj) {
        let tMinX = Infinity;
        let tMaxX = -Infinity;
        let tMinY = Infinity;
        let tMaxY = -Infinity;
        for (let k = 0; k < p.m; k++) {
          const lx = p.ptx[k];
          const ly = p.pty[k];
          const sx = mapPtX(lx, ly, p.mtx[k]);
          const sy = mapPtY(lx, ly, p.mty[k]);
          p.stx[k] = sx;
          p.sty[k] = sy;
          if (sx < tMinX) tMinX = sx;
          if (sx > tMaxX) tMaxX = sx;
          if (sy < tMinY) tMinY = sy;
          if (sy > tMaxY) tMaxY = sy;
        }
        p.tbMinX = tMinX;
        p.tbMaxX = tMaxX;
        p.tbMinY = tMinY;
        p.tbMaxY = tMaxY;
        p.ssrcx = p.stx[0];
        p.ssrcy = p.sty[0];
        p.sendx = p.stx[p.m - 1];
        p.sendy = p.sty[p.m - 1];
        if (!doPoly) {
          p.scx = p.stx[Math.floor(p.m / 2)];
          p.scy = p.sty[Math.floor(p.m / 2)];
        }
      } else {
        p.ssrcx = mapPtX(p.ptx[0], p.pty[0], p.mtx[0]);
        p.ssrcy = mapPtY(p.ptx[0], p.pty[0], p.mty[0]);
        const last = p.m - 1;
        p.sendx = mapPtX(p.ptx[last], p.pty[last], p.mtx[last]);
        p.sendy = mapPtY(p.ptx[last], p.pty[last], p.mty[last]);
      }
    };

    // Project all visible floods for the active layer(s)
    for (const p of this.floods) {
      if (p.alpha < 0.003) continue;
      projectFlood(p, needPoly, needTraj);
    }

    this.updateHover();

    // Always project BOTH footprint and trajectory for the currently hovered flood so hover
    // overlays never read stale/unprojected coordinates from a previous frame or view.
    if (this.hovered && this.hovered.alpha > 0.003) {
      projectFlood(this.hovered, !needPoly, !needTraj);
    }

    const widthScale = clamp01(Math.min(W, H) / 640) * 0.4 + 0.6;
    const dimMul = 1 - this.hoverDim * 0.85;
    const density = clamp01(Math.pow(180 / Math.max(this.lastCount, 1), 0.56));
    const lineScale = Math.max(0.18, density) * this.intensity * 1.15;
    const spreadBoost = 1 + (1 - wBundle) * 0.55;
    const fixedFillFade = Math.max(0, 1 - 1.15 * wsFx);
    const fillBase =
      (0.042 * wBundle + 0.085 * (1 - wBundle)) * Math.max(0.18, density) * this.intensity * fixedFillFade;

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
      if (wDepth > 0.01) {
        this.drawGroupDepth(h, wDepth, dimMul, density, widthScale, wBundle, wT, wCtr, z, ty);
      }
      if (wSurf > 0.01) {
        this.drawGroupSurface(h, wSurf, dimMul, lineScale * spreadBoost, fillBase, widthScale, wT, wCtr, z, ty);
      }
      if (wTraj > 0.01) {
        this.drawGroupTrajectory(h, wTraj, dimMul, lineScale * spreadBoost, widthScale, wBundle, wM, wT, wCtr, z, ty);
      }
      if (clipSplit) ctx.restore();
    }

    // Draw Flow/Drop guides cleanly over the flood bundle so axis ticks and SOURCE / END labels always read crisply
    ctx.globalCompositeOperation = 'source-over';
    if (wFl * ax > 0.01) this.drawFlowGuides(wFl * ax, aw, wsR, wsE, wsFx, dm, s);
    if (wDr * ax > 0.01) this.drawDropGuides(wDr * ax, aw, wsR, wsE, wsFx, dm, s);

    // Hovered flood: subtle bathymetric depth gradient + refined edge line and gentle glow
    const hp = this.hovered;
    if (hp && hp.alpha > 0.003) {
      if (clipSplit) {
        ctx.save();
        clipTo(hp.grp);
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;

      const d = hp.f.depth;
      const prog = this.progress;
      const byType = this.colorBy === 'type';
      const coreCol = byType ? hp.typeDepthCore : hp.depthCore;
      const midCol = byType ? hp.typeDepthMid : hp.depthMid;
      const outerCol = byType ? hp.typeDepthOuter : hp.depthOuter;
      const gradCx = lerp(hp.ssrcx, hp.scx, prog);
      const gradCy = lerp(hp.ssrcy, hp.scy, prog);
      const gradR = Math.max(10, Math.hypot(hp.bMaxX - hp.bMinX, hp.bMaxY - hp.bMinY) * 0.54 * Math.max(0.15, prog));

      const makeDepthGrad = (scaleAlpha: number): CanvasGradient => {
        const grad = ctx.createRadialGradient(gradCx, gradCy, 0, gradCx, gradCy, gradR);
        grad.addColorStop(0, rgbWithAlpha(coreCol, (0.26 + 0.24 * d) * scaleAlpha));
        grad.addColorStop(0.48, rgbWithAlpha(midCol, (0.16 + 0.14 * d) * scaleAlpha));
        grad.addColorStop(1, rgbWithAlpha(outerCol, (0.11 + 0.08 * d) * scaleAlpha));
        return grad;
      };

      const traceEvolvedPoly = (scale: number): void => {
        ctx.beginPath();
        if (scale >= 0.999) {
          ctx.moveTo(hp.sx[0], hp.sy[0]);
          for (let i = 1; i < hp.n; i++) ctx.lineTo(hp.sx[i], hp.sy[i]);
        } else {
          const ax0 = hp.ssrcx;
          const ay0 = hp.ssrcy;
          ctx.moveTo(ax0 + (hp.sx[0] - ax0) * scale, ay0 + (hp.sy[0] - ay0) * scale);
          for (let i = 1; i < hp.n; i++) {
            ctx.lineTo(ax0 + (hp.sx[i] - ax0) * scale, ay0 + (hp.sy[i] - ay0) * scale);
          }
        }
        ctx.closePath();
      };

      if (wTraj > 0.5) {
        ctx.save();
        traceEvolvedPoly(Math.max(0.05, prog));
        ctx.fillStyle = makeDepthGrad(0.72);
        ctx.fill();
        ctx.setLineDash([4, 5]);
        ctx.strokeStyle = 'rgba(226, 244, 255, 0.28)';
        ctx.lineWidth = 0.85;
        ctx.stroke();
        ctx.restore();

        ctx.strokeStyle = 'rgba(240, 249, 255, 0.94)';
        ctx.shadowColor = 'rgba(186, 230, 253, 0.45)';
        ctx.shadowBlur = 5;
        ctx.lineWidth = 1.85;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        traceSmoothCurve(ctx, hp.stx, hp.sty, hp.m);
        ctx.stroke();
        ctx.shadowBlur = 0;

        ctx.fillStyle = 'rgba(240, 249, 255, 0.95)';
        ctx.beginPath();
        ctx.arc(hp.stx[0], hp.sty[0], 2.5, 0, Math.PI * 2);
        ctx.fill();
        drawArrowHead(ctx, hp.stx[hp.m - 2], hp.sty[hp.m - 2], hp.stx[hp.m - 1], hp.sty[hp.m - 1], 6.5);
      } else {
        // When scrubbing Evolution < 100%, show faint dashed ultimate extent behind the evolved footprint
        if (prog < 0.99) {
          ctx.save();
          traceEvolvedPoly(1);
          ctx.setLineDash([3, 5]);
          ctx.strokeStyle = 'rgba(226, 244, 255, 0.22)';
          ctx.lineWidth = 0.75;
          ctx.stroke();
          ctx.restore();
        }

        // Flood footprint filled with a subtle radial bathymetric depth gradient
        const drawScale = Math.max(0.04, prog);
        traceEvolvedPoly(drawScale);
        ctx.fillStyle = makeDepthGrad(1);
        ctx.fill();

        // Subtle inner bathymetric depth contour ring for medium/large footprints
        if (hp.bArea * drawScale * drawScale > 450) {
          ctx.save();
          ctx.beginPath();
          const sIn = 0.56;
          const ax0 = hp.ssrcx;
          const ay0 = hp.ssrcy;
          const vx0 = ax0 + (hp.sx[0] - ax0) * drawScale;
          const vy0 = ay0 + (hp.sy[0] - ay0) * drawScale;
          ctx.moveTo(gradCx + (vx0 - gradCx) * sIn, gradCy + (vy0 - gradCy) * sIn);
          for (let i = 1; i < hp.n; i++) {
            const vxi = ax0 + (hp.sx[i] - ax0) * drawScale;
            const vyi = ay0 + (hp.sy[i] - ay0) * drawScale;
            ctx.lineTo(gradCx + (vxi - gradCx) * sIn, gradCy + (vyi - gradCy) * sIn);
          }
          ctx.closePath();
          ctx.strokeStyle = rgbWithAlpha(coreCol, 0.16 + 0.16 * d);
          ctx.lineWidth = 0.65;
          ctx.stroke();
          ctx.restore();
        }

        // Refined thin perimeter edge with gentle glow
        traceEvolvedPoly(drawScale);
        ctx.strokeStyle = 'rgba(226, 244, 255, 0.88)';
        ctx.shadowColor = 'rgba(186, 230, 253, 0.38)';
        ctx.shadowBlur = 4;
        ctx.lineWidth = 1.15;
        ctx.stroke();
        ctx.shadowBlur = 0;

        // Delicate inner curved flow trajectory + directional arrow
        if (hp.bArea > 90) {
          ctx.strokeStyle = 'rgba(240, 249, 255, 0.58)';
          ctx.lineWidth = 1.0;
          traceSmoothCurve(ctx, hp.stx, hp.sty, hp.m);
          ctx.stroke();
          ctx.fillStyle = 'rgba(240, 249, 255, 0.78)';
          drawArrowHead(ctx, hp.stx[hp.m - 2], hp.sty[hp.m - 2], hp.stx[hp.m - 1], hp.sty[hp.m - 1], 4.8);
        }

        // Source origin dot
        ctx.beginPath();
        ctx.arc(hp.ssrcx, hp.ssrcy, 2.2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(240, 249, 255, 0.92)';
        ctx.fill();
      }
      if (clipSplit) ctx.restore();
    }

    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Surface mode: glowing contour perimeters + faint aquatic wash under screen compositing. */
  private drawGroupSurface(
    grp: number,
    layerWeight: number,
    dimMul: number,
    lineScale: number,
    fillBase: number,
    widthScale: number,
    wT: number,
    wCtr: number,
    z: number,
    ty: number,
  ): void {
    const { ctx, W, H } = this;
    const pl = this.play;
    const durY = pl.dur * pl.rate;
    const byType = this.colorBy === 'type';
    const gBaselineY = this.geos[grp]?.ty0 * z + ty;
    const prog = this.progress;

    ctx.globalCompositeOperation = 'screen';
    ctx.lineJoin = 'round';

    for (const p of this.floods) {
      if (p.grp !== grp || p.alpha < 0.003 || p === this.hovered) continue;
      if (p.bMaxX < -20 || p.bMinX > W + 20 || p.bMaxY < -20 || p.bMinY > H + 20) continue;

      let bloom = 1;
      let flash = 1;
      if (pl.active) {
        if (pl.clock < p.t) continue;
        const f = clamp01((pl.clock - p.t) / durY);
        bloom = easeOutCubic(f);
        flash = 1 + (1 - f) * 0.9;
      } else if (this.intro < 1) {
        bloom = easeOutCubic(this.intro);
      }
      bloom *= prog;

      const sevBoost = p.f.sev === 2 ? 1.38 : p.f.sev === 1.5 ? 1.15 : 0.88;
      const color = byType ? p.typeCol : p.magCol;
      const base = p.alpha * dimMul * sevBoost * flash * layerWeight;

      if (bloom < 0.015) {
        ctx.globalAlpha = Math.min(0.85, (0.35 + 0.5 * p.magNorm) * base * lineScale);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(p.ssrcx, p.ssrcy, 1.35 * widthScale, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }

      if (wT * wCtr > 0.15 && p.f.sev >= 1.5) {
        ctx.globalAlpha = Math.min(0.28, base * lineScale * 0.16 * wT * wCtr);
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
        const ax0 = p.ssrcx;
        const ay0 = p.ssrcy;
        ctx.moveTo(ax0 + (p.sx[0] - ax0) * bloom, ay0 + (p.sy[0] - ay0) * bloom);
        for (let i = 1; i < p.n; i++) {
          ctx.lineTo(ax0 + (p.sx[i] - ax0) * bloom, ay0 + (p.sy[i] - ay0) * bloom);
        }
      }
      ctx.closePath();

      const fAlpha = Math.min(0.32, fillBase * base);
      if (fAlpha > 0.004) {
        ctx.fillStyle = color;
        ctx.globalAlpha = fAlpha;
        ctx.fill();
      }

      const sAlpha = Math.min(0.95, (0.28 + 0.52 * p.magNorm) * base * lineScale);
      ctx.globalAlpha = sAlpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = (0.65 + 1.05 * p.magNorm) * widthScale;
      ctx.stroke();
    }
  }

  /** Trajectory mode: smooth quadratic curved streamlines tapering by valley width, flowing upstream -> downstream. */
  private drawGroupTrajectory(
    grp: number,
    layerWeight: number,
    dimMul: number,
    lineScale: number,
    widthScale: number,
    wBundle: number,
    wM: number,
    wT: number,
    wCtr: number,
    z: number,
    ty: number,
  ): void {
    const { ctx, W, H } = this;
    const pl = this.play;
    const durY = pl.dur * pl.rate;
    const byType = this.colorBy === 'type';
    const gBaselineY = this.geos[grp]?.ty0 * z + ty;
    const prog = this.progress;

    ctx.globalCompositeOperation = 'screen';
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    const trajBoost = (1.35 + wBundle * 0.15) * lineScale;

    for (const p of this.floods) {
      if (p.grp !== grp || p.alpha < 0.003 || p === this.hovered) continue;
      if (p.tbMaxX < -20 || p.tbMinX > W + 20 || p.tbMaxY < -20 || p.tbMinY > H + 20) continue;

      let fracTotal = 1;
      let growing = false;
      if (pl.active) {
        if (pl.clock < p.t) continue;
        fracTotal = clamp01((pl.clock - p.t) / durY);
        growing = fracTotal < 1;
      } else if (this.intro < 1) {
        fracTotal = easeOutCubic(this.intro);
      }
      fracTotal *= prog;
      const lastSeg = fracTotal * (p.m - 1);
      const showFront = growing || (prog < 0.995 && prog > 0.005);

      const sevBoost = p.f.sev === 2 ? 1.42 : p.f.sev === 1.5 ? 1.18 : 0.9;
      const color = byType ? p.typeCol : p.magCol;
      const base = p.alpha * dimMul * sevBoost * layerWeight;

      if (wT * wCtr > 0.15 && p.f.sev >= 1.5) {
        ctx.globalAlpha = Math.min(0.24, base * trajBoost * 0.12 * wT * wCtr);
        ctx.strokeStyle = color;
        ctx.lineWidth = 0.7 * widthScale;
        ctx.beginPath();
        ctx.moveTo(p.stx[0], gBaselineY);
        ctx.lineTo(p.stx[0], p.sty[0]);
        ctx.stroke();
      }

      if (lastSeg < 0.02) {
        ctx.globalAlpha = Math.min(0.88, base * trajBoost * 0.8);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(p.stx[0], p.sty[0], 1.4 * widthScale, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }

      ctx.strokeStyle = color;
      // Draw smooth midpoint quadratic segments so curved outer trajectories have zero polygonal kinks
      const m = p.m;
      for (let k = 1; k < m; k++) {
        if (k - 1 >= lastSeg) break;
        const frac = Math.min(1, lastSeg - (k - 1));
        const segProg = k / (m - 1);
        const dirFade = 0.34 + 0.66 * segProg;
        const wLocal = (p.twNorm[k - 1] + p.twNorm[k]) * 0.5;
        ctx.globalAlpha = Math.min(0.95, (0.28 + 0.54 * p.magNorm) * dirFade * base * trajBoost);
        ctx.lineWidth = (0.7 + 1.5 * wLocal * (0.6 + 0.4 * p.magNorm)) * widthScale;

        const sx0 = k === 1 ? p.stx[0] : (p.stx[k - 2] + p.stx[k - 1]) * 0.5;
        const sy0 = k === 1 ? p.sty[0] : (p.sty[k - 2] + p.sty[k - 1]) * 0.5;
        const cpx = p.stx[k - 1];
        const cpy = p.sty[k - 1];
        const sx1 = k === m - 1 ? p.stx[k] : (p.stx[k - 1] + p.stx[k]) * 0.5;
        const sy1 = k === m - 1 ? p.sty[k] : (p.sty[k - 1] + p.sty[k]) * 0.5;

        ctx.beginPath();
        ctx.moveTo(sx0, sy0);
        if (frac >= 0.999) {
          ctx.quadraticCurveTo(cpx, cpy, sx1, sy1);
        } else {
          // Subdivide quadratic curve at parameter frac
          const qx = sx0 + (cpx - sx0) * frac;
          const qy = sy0 + (cpy - sy0) * frac;
          const rx = cpx + (sx1 - cpx) * frac;
          const ry = cpy + (sy1 - cpy) * frac;
          ctx.quadraticCurveTo(qx, qy, qx + (rx - qx) * frac, qy + (ry - qy) * frac);
        }
        ctx.stroke();
      }

      if (showFront) {
        const k = Math.min(m - 2, Math.floor(lastSeg));
        const fr = lastSeg - k;
        const hx = p.stx[k] + (p.stx[k + 1] - p.stx[k]) * fr;
        const hy = p.sty[k] + (p.sty[k + 1] - p.sty[k]) * fr;
        ctx.globalAlpha = Math.min(1, (growing ? 0.95 : 0.72) * p.alpha * layerWeight);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(hx, hy, (growing ? 1.8 : 1.4) * widthScale, 0, Math.PI * 2);
        ctx.fill();
      } else if (wM + wBundle > 0.3 && p.f.sev >= 1.5) {
        const ex = p.stx[m - 1];
        const ey = p.sty[m - 1];
        ctx.globalAlpha = Math.min(0.85, base * trajBoost * 0.72);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(ex, ey, 1.5 * widthScale, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  /**
   * Depth mode: layered bathymetric fills sorted shallowest -> deepest so dark shallow floods
   * form an abyssal base while bright deep extreme floods crest luminously on top.
   */
  private drawGroupDepth(
    grp: number,
    layerWeight: number,
    dimMul: number,
    density: number,
    widthScale: number,
    wBundle: number,
    wT: number,
    wCtr: number,
    z: number,
    ty: number,
  ): void {
    const { ctx, W, H } = this;
    const pl = this.play;
    const durY = pl.dur * pl.rate;
    const byType = this.colorBy === 'type';
    const gBaselineY = this.geos[grp]?.ty0 * z + ty;
    const prog = this.progress;

    ctx.globalCompositeOperation = 'source-over';
    ctx.lineJoin = 'round';
    const depthAlphaBase = Math.min(
      0.82,
      Math.max(0.14, density * 0.55) * this.intensity * (wBundle > 0.5 ? 0.62 : 1.05),
    );

    for (const p of this.floodsByDepth) {
      if (p.grp !== grp || p.alpha < 0.003 || p === this.hovered) continue;
      if (p.bMaxX < -20 || p.bMinX > W + 20 || p.bMaxY < -20 || p.bMinY > H + 20) continue;

      let bloom = 1;
      if (pl.active) {
        if (pl.clock < p.t) continue;
        bloom = easeOutCubic(clamp01((pl.clock - p.t) / durY));
      } else if (this.intro < 1) {
        bloom = easeOutCubic(this.intro);
      }
      bloom *= prog;

      const d = p.f.depth;
      const base = p.alpha * dimMul * layerWeight;
      const outerCol = byType ? p.typeDepthOuter : p.depthOuter;
      const midCol = byType ? p.typeDepthMid : p.depthMid;
      const coreCol = byType ? p.typeDepthCore : p.depthCore;
      const ax0 = p.ssrcx;
      const ay0 = p.ssrcy;

      if (bloom < 0.015) {
        ctx.fillStyle = coreCol;
        ctx.globalAlpha = Math.min(0.85, depthAlphaBase * (0.5 + 0.5 * d) * base);
        ctx.beginPath();
        ctx.arc(ax0, ay0, 1.4 * widthScale, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }

      const cxB = lerp(ax0, p.scx, bloom);
      const cyB = lerp(ay0, p.scy, bloom);

      if (wT * wCtr > 0.15 && d >= 0.55) {
        ctx.globalAlpha = Math.min(0.28, base * depthAlphaBase * 0.35 * wT * wCtr);
        ctx.strokeStyle = coreCol;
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
        ctx.moveTo(ax0 + (p.sx[0] - ax0) * bloom, ay0 + (p.sy[0] - ay0) * bloom);
        for (let i = 1; i < p.n; i++) {
          ctx.lineTo(ax0 + (p.sx[i] - ax0) * bloom, ay0 + (p.sy[i] - ay0) * bloom);
        }
      }
      ctx.closePath();
      ctx.fillStyle = outerCol;
      ctx.globalAlpha = Math.min(0.78, depthAlphaBase * (0.45 + 0.55 * d) * base);
      ctx.fill();

      ctx.strokeStyle = midCol;
      ctx.globalAlpha = Math.min(0.65, depthAlphaBase * (0.35 + 0.55 * d) * base);
      ctx.lineWidth = 0.75 * widthScale;
      ctx.stroke();

      if (p.bArea * bloom * bloom > 110) {
        const s2 = 0.68;
        ctx.beginPath();
        const vx0 = ax0 + (p.sx[0] - ax0) * bloom;
        const vy0 = ay0 + (p.sy[0] - ay0) * bloom;
        ctx.moveTo(cxB + (vx0 - cxB) * s2, cyB + (vy0 - cyB) * s2);
        for (let i = 1; i < p.n; i++) {
          const vxi = ax0 + (p.sx[i] - ax0) * bloom;
          const vyi = ay0 + (p.sy[i] - ay0) * bloom;
          ctx.lineTo(cxB + (vxi - cxB) * s2, cyB + (vyi - cyB) * s2);
        }
        ctx.closePath();
        ctx.fillStyle = midCol;
        ctx.globalAlpha = Math.min(0.75, depthAlphaBase * (0.4 + 0.6 * d) * base);
        ctx.fill();
      }

      const s3 = 0.36;
      ctx.beginPath();
      const vx0 = ax0 + (p.sx[0] - ax0) * bloom;
      const vy0 = ay0 + (p.sy[0] - ay0) * bloom;
      ctx.moveTo(cxB + (vx0 - cxB) * s3, cyB + (vy0 - cyB) * s3);
      for (let i = 1; i < p.n; i++) {
        const vxi = ax0 + (p.sx[i] - ax0) * bloom;
        const vyi = ay0 + (p.sy[i] - ay0) * bloom;
        ctx.lineTo(cxB + (vxi - cxB) * s3, cyB + (vyi - cyB) * s3);
      }
      ctx.closePath();
      ctx.fillStyle = coreCol;
      ctx.globalAlpha = Math.min(0.92, depthAlphaBase * (0.38 + 0.78 * d) * base);
      ctx.fill();
    }
  }

  // ---------- view guides & axes ----------

  /** Concentric area rings drawn when Anchor = Centre in Flow or Drop. */
  private drawCenteredAreaRings(
    ox: number,
    oy: number,
    g: Geo,
    ar: number,
    wsR: number,
    wsE: number,
    kCtr: number,
    peqCtr: number,
    vertical: boolean,
  ): void {
    const { ctx } = this;
    const { z } = this.cam;
    const span = Math.min(g.vw, g.vh) * 0.42 * z;

    ctx.setLineDash([2, 8]);
    ctx.strokeStyle = '#94A3B8';
    ctx.globalAlpha = ar * 0.22;
    ctx.beginPath();
    ctx.moveTo(ox - span * (vertical ? 0.72 : 1), oy);
    ctx.lineTo(ox + span * (vertical ? 0.72 : 1), oy);
    ctx.moveTo(ox, oy - span * (vertical ? 1 : 0.72));
    ctx.lineTo(ox, oy + span * (vertical ? 1 : 0.72));
    ctx.stroke();

    if (wsR > 0.02) {
      ctx.setLineDash([3, 7]);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      for (const areaKm2 of OVERLAY_AREA_RINGS_KM2) {
        const rKm = Math.sqrt(areaKm2 / Math.PI);
        const r = rKm * kCtr * z;
        if (r < 14 || r > Math.max(g.vw, g.vh) * 0.72 * z) continue;
        ctx.globalAlpha = ar * wsR * 0.34;
        ctx.strokeStyle = '#CBD5E1';
        ctx.beginPath();
        ctx.arc(ox, oy, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = ar * wsR * 0.92;
        ctx.fillStyle = '#E2E8F0';
        const lbl = areaKm2 >= 1_000_000 ? `${areaKm2 / 1_000_000}M KM²` : `${areaKm2 / 1_000}K KM²`;
        ctx.shadowColor = 'rgba(8, 9, 12, 0.9)';
        ctx.shadowBlur = 4;
        ctx.fillText(lbl, ox + 6, oy - r - 3);
        ctx.shadowBlur = 0;
      }
    }

    if (wsE > 0.02) {
      const r = peqCtr * z;
      ctx.setLineDash([3, 7]);
      ctx.globalAlpha = ar * wsE * 0.34;
      ctx.strokeStyle = '#CBD5E1';
      ctx.beginPath();
      ctx.arc(ox, oy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = ar * wsE * 0.85;
      ctx.fillStyle = '#E2E8F0';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.shadowColor = 'rgba(8, 9, 12, 0.9)';
      ctx.shadowBlur = 4;
      ctx.fillText('EQUAL AREA CIRCLE', ox + 6, oy - r - 4);
      ctx.shadowBlur = 0;
    }

    ctx.setLineDash([]);
    ctx.globalAlpha = ar * 0.75;
    ctx.fillStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.arc(ox, oy, 2.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalAlpha = ar * 0.62;
    ctx.shadowColor = 'rgba(8, 9, 12, 0.9)';
    ctx.shadowBlur = 4;
    if (vertical) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText('↑  DOWNSTREAM AXIS', ox, oy - span - 6);
    } else {
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText('DOWNSTREAM AXIS  →', ox + span, oy - 5);
    }
    ctx.shadowBlur = 0;
  }

  /** Flow mode: horizontal Source -> Downstream/End Point evolution guides (or concentric rings when Centre). */
  private drawFlowGuides(
    alpha: number,
    aw: number[],
    wsR: number,
    wsE: number,
    wsFx: number,
    dm: Dim,
    s: number,
  ): void {
    const { ctx } = this;
    const { z, tx, ty } = this.cam;
    const [wSrc, wCtr, wEnd] = aw;
    const wEdge = wSrc + wEnd;
    ctx.save();
    ctx.font = '10px "JetBrains Mono", ui-monospace, monospace';
    ctx.lineWidth = 1;

    for (let h = 0; h < this.nGroups; h++) {
      const a = h === 0 ? alpha : alpha * s;
      if (a < 0.005) continue;
      const g = this.geos[h];
      const ox = g.cx * z + tx;
      const oy = g.cy * z + ty;

      if (wCtr > 0.02) {
        this.drawCenteredAreaRings(ox, oy, g, a * wCtr, wsR, wsE, dm.kFlCtr, dm.peqFlCtr, false);
      }

      if (wEdge > 0.02) {
        const ae = a * wEdge;
        const x0 = g.flowX0 * z + tx;
        const x1 = g.flowX1 * z + tx;
        const narrow = g.vw < 360;

        // Horizontal evolution axis
        ctx.setLineDash([2, 8]);
        ctx.strokeStyle = '#94A3B8';
        ctx.globalAlpha = ae * 0.28;
        ctx.beginPath();
        ctx.moveTo(x0, oy);
        ctx.lineTo(x1, oy);
        ctx.stroke();

        const drawHaloText = (text: string, lx: number, ly: number, textAlpha: number): void => {
          ctx.lineJoin = 'round';
          ctx.lineWidth = 3.8;
          ctx.strokeStyle = 'rgba(8, 9, 12, 0.92)';
          ctx.globalAlpha = textAlpha;
          ctx.strokeText(text, lx, ly);
          ctx.fillStyle = '#E2E8F0';
          ctx.fillText(text, lx, ly);
          ctx.lineWidth = 1;
        };

        // Distance ticks along the axis in Real scale
        if (wsR > 0.02 && !narrow) {
          ctx.setLineDash([]);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          const fromEnd = wEnd > wSrc;
          for (const distKm of FLOW_DIST_TICKS_KM) {
            const dxPx = distKm * dm.kFlEdge * z;
            if (dxPx < 36 || dxPx > x1 - x0 - 20) continue;
            const txp = fromEnd ? x1 - dxPx : x0 + dxPx;
            ctx.globalAlpha = ae * wsR * 0.48;
            ctx.strokeStyle = '#CBD5E1';
            ctx.beginPath();
            ctx.moveTo(txp, oy - 4);
            ctx.lineTo(txp, oy + 4);
            ctx.stroke();
            drawHaloText(`${distKm} KM`, txp, oy + 8, ae * wsR * 0.85);
          }
        }

        // Pinned Source and/or End Point dots
        const dotStart = Math.max(wSrc, wEnd * wsFx);
        const dotEnd = Math.max(wEnd, wSrc * wsFx);
        ctx.setLineDash([]);
        ctx.fillStyle = '#FFFFFF';
        if (dotStart > 0.02) {
          ctx.globalAlpha = a * dotStart * 0.92;
          ctx.beginPath();
          ctx.arc(x0, oy, 3, 0, Math.PI * 2);
          ctx.fill();
        }
        if (dotEnd > 0.02) {
          ctx.globalAlpha = a * dotEnd * 0.92;
          ctx.beginPath();
          ctx.arc(x1, oy, 3, 0, Math.PI * 2);
          ctx.fill();
        }

        // Labels positioned cleanly clear of the bright endpoint glow
        if (narrow) {
          ctx.textBaseline = 'top';
          ctx.textAlign = 'left';
          drawHaloText('SOURCE', x0, oy + 12, ae * 0.88);
          ctx.textAlign = 'right';
          drawHaloText(wsFx > 0.5 || wEnd > 0.5 ? 'END' : 'FLOW →', x1, oy + 12, ae * 0.88);
        } else {
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'right';
          drawHaloText('SOURCE', x0 - 18, oy, ae * 0.88);
          ctx.textAlign = 'left';
          drawHaloText(wsFx > 0.5 || wEnd > 0.5 ? 'END POINT' : 'DOWNSTREAM  →', x1 + 18, oy, ae * 0.88);
        }
      }
    }
    ctx.restore();
  }

  /** Drop mode: vertical Source (bottom) -> End Point (top) evolution guides (matching Vortex Drop). */
  private drawDropGuides(
    alpha: number,
    aw: number[],
    wsR: number,
    wsE: number,
    wsFx: number,
    dm: Dim,
    s: number,
  ): void {
    const { ctx } = this;
    const { z, tx, ty } = this.cam;
    const [wSrc, wCtr, wEnd] = aw;
    const wEdge = wSrc + wEnd;
    ctx.save();
    ctx.font = '10px "JetBrains Mono", ui-monospace, monospace';
    ctx.lineWidth = 1;

    for (let h = 0; h < this.nGroups; h++) {
      const a = h === 0 ? alpha : alpha * s;
      if (a < 0.005) continue;
      const g = this.geos[h];
      const ox = g.cx * z + tx;
      const oy = g.cy * z + ty;

      if (wCtr > 0.02) {
        this.drawCenteredAreaRings(ox, oy, g, a * wCtr, wsR, wsE, dm.kDrCtr, dm.peqDrCtr, true);
      }

      if (wEdge > 0.02) {
        const ae = a * wEdge;
        const y0 = g.dropY0 * z + ty; // bottom (Source)
        const y1 = g.dropY1 * z + ty; // top (End Point)
        const compact = g.vh < 320;

        // Vertical evolution spine
        ctx.setLineDash([2, 8]);
        ctx.strokeStyle = '#94A3B8';
        ctx.globalAlpha = ae * 0.28;
        ctx.beginPath();
        ctx.moveTo(ox, y0);
        ctx.lineTo(ox, y1);
        ctx.stroke();

        const drawHaloText = (text: string, lx: number, ly: number, textAlpha: number): void => {
          ctx.lineJoin = 'round';
          ctx.lineWidth = 3.8;
          ctx.strokeStyle = 'rgba(8, 9, 12, 0.92)';
          ctx.globalAlpha = textAlpha;
          ctx.strokeText(text, lx, ly);
          ctx.fillStyle = '#E2E8F0';
          ctx.fillText(text, lx, ly);
          ctx.lineWidth = 1;
        };

        // Distance ticks along vertical spine in Real scale
        if (wsR > 0.02 && !compact) {
          ctx.setLineDash([]);
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          const fromEnd = wEnd > wSrc;
          for (const distKm of FLOW_DIST_TICKS_KM) {
            const dyPx = distKm * dm.kDrEdge * z;
            if (dyPx < 30 || dyPx > y0 - y1 - 20) continue;
            const typ = fromEnd ? y1 + dyPx : y0 - dyPx;
            ctx.globalAlpha = ae * wsR * 0.48;
            ctx.strokeStyle = '#CBD5E1';
            ctx.beginPath();
            ctx.moveTo(ox - 4, typ);
            ctx.lineTo(ox + 4, typ);
            ctx.stroke();
            drawHaloText(`${distKm} KM`, ox + 9, typ, ae * wsR * 0.85);
          }
        }

        // Pinned Source (bottom) and/or End Point (top) dots
        const dotStart = Math.max(wSrc, wEnd * wsFx);
        const dotEnd = Math.max(wEnd, wSrc * wsFx);
        ctx.setLineDash([]);
        ctx.fillStyle = '#FFFFFF';
        if (dotStart > 0.02) {
          ctx.globalAlpha = a * dotStart * 0.92;
          ctx.beginPath();
          ctx.arc(ox, y0, 3, 0, Math.PI * 2);
          ctx.fill();
        }
        if (dotEnd > 0.02) {
          ctx.globalAlpha = a * dotEnd * 0.92;
          ctx.beginPath();
          ctx.arc(ox, y1, 3, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        drawHaloText('SOURCE', ox, y0 + 18, ae * 0.88);
        ctx.textBaseline = 'bottom';
        drawHaloText(wsFx > 0.5 || wEnd > 0.5 ? '↑  END POINT' : '↑  DOWNSTREAM', ox, y1 - 18, ae * 0.88);
      }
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

  /** Radial mode: chronological compass ring (1985 at top, sweeping clockwise) + Source hub or Magnitude rings. */
  private drawRadialGuides(alpha: number, aw: number[], wsFx: number, dm: Dim, s: number): void {
    const { ctx } = this;
    const { z, tx, ty } = this.cam;
    const [wSrc, wCtr, wEnd] = aw;
    const wEdge = wSrc + wEnd;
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
      const R = dm.radOuter * lerp(1.07, 1.05, s) * z;

      // Outer chronological ring
      ctx.globalAlpha = a * 0.16;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.stroke();

      // Source/End anchor: central source hub ring + outer end-point ring when End or Fixed ends is active
      if (wEdge > 0.02) {
        const ae = a * wEdge;
        ctx.globalAlpha = ae * 0.3;
        ctx.beginPath();
        ctx.arc(cx, cy, dm.radCore * z, 0, Math.PI * 2);
        ctx.stroke();

        ctx.globalAlpha = ae * 0.72;
        ctx.fillStyle = '#E2E8F0';
        ctx.beginPath();
        ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
        ctx.fill();

        const rimWeight = Math.max(wEnd, wSrc * wsFx);
        if (rimWeight > 0.02) {
          ctx.setLineDash([2, 6]);
          ctx.globalAlpha = a * rimWeight * 0.25;
          ctx.beginPath();
          ctx.arc(cx, cy, (dm.radCore + dm.pfxRadEdge) * z, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // Centre anchor: inner magnitude reference rings (M4, M6, M8)
      if (wCtr > 0.02) {
        const ac = a * wCtr;
        ctx.setLineDash([2, 7]);
        ctx.fillStyle = '#CBD5E1';
        for (const mVal of [4, 6, 8]) {
          const mn = clamp01((mVal - MAG_MIN) / (MAG_MAX - MAG_MIN));
          const r = (dm.radInner + mn * (dm.radOuter - dm.radInner)) * z;
          ctx.globalAlpha = ac * 0.14;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.stroke();
          if (this.nGroups <= 2 || s < 0.5) {
            ctx.globalAlpha = ac * 0.5;
            ctx.fillText(`M${mVal}`, cx, cy - r - 7);
          }
        }
        ctx.setLineDash([]);
      }

      ctx.fillStyle = '#CBD5E1';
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

  /** Timeline mode: baseline with 5-year ticks, rising Source->End guides (or Magnitude guides when Centre). */
  private drawTimeAxis(alpha: number, aw: number[], wsFx: number, dm: Dim, s: number): void {
    const { ctx } = this;
    const { z, tx, ty } = this.cam;
    const [wSrc, wCtr, wEnd] = aw;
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
      ctx.globalAlpha = a * 0.42;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y0);
      ctx.stroke();

      // Top endpoint guide line when End anchor or Fixed ends is active
      const topGuide = Math.max(wEnd, wSrc * wsFx);
      if (topGuide > 0.02) {
        const yEnd = (g.ty0 - dm.pfxTimeEdge) * z + ty;
        ctx.setLineDash([2, 8]);
        ctx.globalAlpha = a * topGuide * 0.24;
        ctx.beginPath();
        ctx.moveTo(x0, yEnd);
        ctx.lineTo(x1, yEnd);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Centre anchor: horizontal magnitude guides (M4, M6, M8)
      if (wCtr > 0.02) {
        const ac = a * wCtr;
        ctx.setLineDash([2, 8]);
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        for (const mVal of [4, 6, 8]) {
          const mn = clamp01((mVal - MAG_MIN) / (MAG_MAX - MAG_MIN));
          const ym = (g.ty0 - mn * g.tH) * z + ty;
          ctx.globalAlpha = ac * 0.1;
          ctx.beginPath();
          ctx.moveTo(x0, ym);
          ctx.lineTo(x1, ym);
          ctx.stroke();
          ctx.globalAlpha = ac * 0.6;
          ctx.fillText(`M${mVal}`, x0 - 7, ym);
        }
        ctx.setLineDash([]);
      }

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
    const trajMode = this.curRenderWeight[1] > 0.5;
    const prog = this.progress;

    if (trajMode) {
      const pad = 12;
      let best: Prepared | null = null;
      let bestD2 = 13 * 13;
      for (const p of this.floods) {
        if (!p.target || p.alpha < 0.5) continue;
        if (px < p.tbMinX - pad || px > p.tbMaxX + pad || py < p.tbMinY - pad || py > p.tbMaxY + pad) continue;
        const lastSeg = Math.max(0.05, prog) * (p.m - 1);
        for (let k = 1; k < p.m; k++) {
          if (k - 1 >= lastSeg) break;
          const frac = Math.min(1, lastSeg - (k - 1));
          const x1 = frac >= 0.999 ? p.stx[k] : lerp(p.stx[k - 1], p.stx[k], frac);
          const y1 = frac >= 0.999 ? p.sty[k] : lerp(p.sty[k - 1], p.sty[k], frac);
          const d2 = segDist2(px, py, p.stx[k - 1], p.sty[k - 1], x1, y1);
          if (d2 < bestD2) {
            bestD2 = d2;
            best = p;
          }
        }
      }
      this.setHover(best);
      return;
    }

    const pad = 10;
    const maxEdgeD2 = 11 * 11;
    const partial = prog < 0.99;
    const effProg = Math.max(0.04, prog);
    const invProg = 1 / effProg;
    const progSq = effProg * effProg;

    let bestEdge: Prepared | null = null;
    let bestEdgeD2 = maxEdgeD2;
    let bestInside: Prepared | null = null;
    let bestInsideArea = Infinity;

    for (const p of this.floods) {
      if (!p.target || p.alpha < 0.5) continue;
      if (px < p.bMinX - pad || px > p.bMaxX + pad || py < p.bMinY - pad || py > p.bMaxY + pad) continue;

      const qx = partial ? p.ssrcx + (px - p.ssrcx) * invProg : px;
      const qy = partial ? p.ssrcy + (py - p.ssrcy) * invProg : py;

      for (let i = 0; i < p.n; i++) {
        const j = (i + 1) % p.n;
        const d2 = segDist2(qx, qy, p.sx[i], p.sy[i], p.sx[j], p.sy[j]) * (partial ? progSq : 1);
        if (d2 < bestEdgeD2) {
          bestEdgeD2 = d2;
          bestEdge = p;
        }
      }

      if (p.bArea < bestInsideArea && pointInPoly(qx, qy, p.sx, p.sy, p.n)) {
        bestInsideArea = p.bArea;
        bestInside = p;
      }
    }

    this.setHover(bestEdgeD2 < 36 ? bestEdge : bestInside ?? bestEdge);
  }
}

function rgbWithAlpha(rgb: string, alpha: number): string {
  return `rgba${rgb.slice(3, -1)},${alpha.toFixed(3)})`;
}

function traceSmoothCurve(ctx: CanvasRenderingContext2D, xs: Float32Array, ys: Float32Array, m: number): void {
  ctx.beginPath();
  ctx.moveTo(xs[0], ys[0]);
  if (m === 2) {
    ctx.lineTo(xs[1], ys[1]);
    return;
  }
  for (let k = 1; k < m - 1; k++) {
    const mx = (xs[k] + xs[k + 1]) * 0.5;
    const my = (ys[k] + ys[k + 1]) * 0.5;
    ctx.quadraticCurveTo(xs[k], ys[k], mx, my);
  }
  ctx.lineTo(xs[m - 1], ys[m - 1]);
}

function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  size: number,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  if (dx * dx + dy * dy < 1e-4) return;
  const ang = Math.atan2(dy, dx);
  const spread = 0.45;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - size * Math.cos(ang - spread), y1 - size * Math.sin(ang - spread));
  ctx.lineTo(x1 - size * Math.cos(ang + spread), y1 - size * Math.sin(ang + spread));
  ctx.closePath();
  ctx.fill();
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
