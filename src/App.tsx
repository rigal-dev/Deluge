import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DelugeEngine, DEPTH_COLORS, depthColor, MAG_COLORS } from './engine';
import { generateMockFloods } from './mock';
import {
  FLOOD_TYPE_META,
  FLOOD_TYPES,
  isFlood,
  SEVERITIES,
  SEVERITY_META,
  type AnchorMode,
  type ColorMode,
  type FilterState,
  type Flood,
  type FloodType,
  type LayoutMode,
  type RegionFilter,
  type RenderMode,
  type ScaleMode,
  type Severity,
  type SplitKey,
  type ViewMode,
} from './types';

const PANEL_W = 340;
const WIDE_BREAKPOINT = 900;
const VIEWER_INSETS = { top: 112, bottom: 60, left: 28 } as const;
const MOBILE_INSETS = { top: 78, right: 12, bottom: 48, left: 12 } as const;

type PaneMode = 'canvas' | 'both' | 'controls';
type DataStatus = 'loading' | 'mock' | 'live';

const MIN_YEAR = 1985;
const MAX_YEAR = 2019;
const DEFAULT_INTENSITY = 0.65;

const iconProps = {
  width: 20,
  height: 20,
  viewBox: '0 0 20 20',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  'aria-hidden': true,
} as const;

const PANE_OPTIONS: ReadonlyArray<{ value: PaneMode; label: string; icon: ReactNode }> = [
  {
    value: 'canvas',
    label: 'Canvas only',
    icon: (
      <svg {...iconProps}>
        <rect x="3" y="3" width="14" height="14" rx="2" fill="currentColor" fillOpacity="0.25" />
      </svg>
    ),
  },
  {
    value: 'both',
    label: 'Canvas and controls',
    icon: (
      <svg {...iconProps}>
        <rect x="3" y="3" width="14" height="14" rx="2" />
        <path d="M3 11h14" />
        <rect x="3" y="3" width="14" height="8" rx="2" fill="currentColor" fillOpacity="0.25" />
      </svg>
    ),
  },
  {
    value: 'controls',
    label: 'Controls only',
    icon: (
      <svg {...iconProps}>
        <path d="M4 6h12M4 10h12M4 14h12" strokeLinecap="round" />
      </svg>
    ),
  },
];

interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string; title?: string }>;
  onChange: (v: T) => void;
  columns?: 3;
}

function Segmented<T extends string>({ label, value, options, onChange, columns }: SegmentedProps<T>) {
  const compact = options.length > 4 && !columns;
  return (
    <div
      role="group"
      aria-label={label}
      className={
        columns === 3
          ? 'grid grid-cols-3 gap-0.5 rounded-lg bg-white/[0.04] p-0.5 ring-1 ring-white/10'
          : 'flex h-8 gap-0.5 rounded-lg bg-white/[0.04] p-0.5 ring-1 ring-white/10'
      }
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            id={`btn-${label.toLowerCase().replace(/\s+/g, '-')}-${o.value}`}
            type="button"
            title={o.title ?? o.label}
            aria-pressed={active}
            onClick={() => onChange(o.value)}
            className={`${
              columns === 3 ? 'h-7' : 'flex-1'
            } whitespace-nowrap rounded-md font-medium transition-all duration-200 ${
              compact ? 'px-1 text-[10.5px] tracking-normal' : 'px-2 text-[11px] tracking-wide'
            } ${
              active
                ? 'bg-slate-500/45 text-slate-100'
                : 'text-slate-400 hover:bg-white/5 hover:text-white'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-1.5">
      <div className="flex items-center justify-between">
        <h2 className="font-mono text-[10px] uppercase tracking-[0.2em] text-slate-500">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const SPEED_OPTIONS = [
  { label: 'Slower', rate: 1.6, dur: 1.6 },
  { label: 'Normal', rate: 3.2, dur: 1.1 },
  { label: 'Faster', rate: 6.5, dur: 0.7 },
] as const;

const VIEW_OPTIONS = [
  { value: 'flow', label: 'Flow', title: 'Horizontal Source → End flood evolution' },
  { value: 'drop', label: 'Drop', title: 'Vertical Source (bottom) → End (top) comparison' },
  { value: 'field', label: 'Field', title: 'Duration × Affected Area log–log regime field' },
  { value: 'radial', label: 'Radial', title: 'Chronological 1985–2019 compass radiating from Source' },
  { value: 'timeline', label: 'Timeline', title: 'Chronological baseline with floods rising from Source' },
  { value: 'map', label: 'Map', title: 'True geographic floodplains on world map' },
] as const satisfies ReadonlyArray<{ value: ViewMode; label: string; title: string }>;

const RENDER_OPTIONS = [
  { value: 'surface', label: 'Surface' },
  { value: 'trajectory', label: 'Trajectory' },
  { value: 'depth', label: 'Depth' },
] as const satisfies ReadonlyArray<{ value: RenderMode; label: string }>;

const ANCHOR_OPTIONS = [
  { value: 'source', label: 'Source', title: 'Pin every flood at its upstream source' },
  { value: 'center', label: 'Centre', title: 'Pin every flood at its geometric centroid' },
  { value: 'end', label: 'End', title: 'Pin every flood at its downstream end point' },
] as const satisfies ReadonlyArray<{ value: AnchorMode; label: string; title: string }>;

const SCALE_OPTIONS = [
  { value: 'real', label: 'Real area', title: 'True physical scale in km' },
  { value: 'equal', label: 'Equal size', title: 'Normalize footprint area to compare pure shape' },
  { value: 'fixed', label: 'Fixed ends', title: 'Normalize Source → End reach to identical span' },
] as const satisfies ReadonlyArray<{ value: ScaleMode; label: string; title: string }>;

const LAYOUT_OPTIONS = [
  { value: 'unified', label: 'Unified' },
  { value: 'split', label: 'Split' },
] as const satisfies ReadonlyArray<{ value: LayoutMode; label: string }>;

const COLOR_OPTIONS = [
  { value: 'magnitude', label: 'Magnitude' },
  { value: 'type', label: 'Flood type' },
] as const satisfies ReadonlyArray<{ value: ColorMode; label: string }>;

const SPLIT_OPTIONS: ReadonlyArray<{ value: SplitKey; label: string; title: string }> = [
  { value: 'type', label: 'Cause', title: 'Six hydrological flood causes' },
  { value: 'region', label: 'Region', title: 'Six continental regions' },
  { value: 'severity', label: 'Severity', title: 'DFO recurrence classes (1, 1.5, 2)' },
  { value: 'hemisphere', label: 'Hemisphere', title: 'Northern vs southern hemisphere' },
  { value: 'era', label: 'Era', title: 'Four historical periods (1985–2019)' },
  { value: 'season', label: 'Season', title: 'Quarter of the year the flood began' },
  { value: 'shape', label: 'Shape', title: 'Footprint compactness: elongated, intermediate, compact' },
  { value: 'duration', label: 'Duration', title: 'Flash (1–3d), multi-day (4–14d), prolonged (15d+)' },
  { value: 'impact', label: 'Impact', title: 'Human displacement & mortality tier' },
];

const REGION_OPTIONS: ReadonlyArray<{ value: RegionFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'americas', label: 'Americas' },
  { value: 'europe', label: 'Europe' },
  { value: 'africa', label: 'Africa' },
  { value: 'asia', label: 'Asia' },
  { value: 'oceania', label: 'Oceania' },
];

const MAG_LEGEND = [
  { color: MAG_COLORS.low, label: 'M < 4.5' },
  { color: MAG_COLORS.mod, label: 'M 5.5' },
  { color: MAG_COLORS.high, label: 'M 6.5' },
  { color: MAG_COLORS.ext, label: 'M 7.5+' },
];

const DEPTH_LEGEND = [
  { color: DEPTH_COLORS.shallow, label: 'Shallow' },
  { color: DEPTH_COLORS.moderate, label: 'Moderate' },
  { color: DEPTH_COLORS.deep, label: 'Deep' },
  { color: DEPTH_COLORS.extreme, label: 'Extreme' },
];

function depthLabel(d: number): string {
  return d >= 0.78 ? 'Extreme' : d >= 0.54 ? 'Deep' : d >= 0.34 ? 'Moderate' : 'Shallow';
}

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 1 : 2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(0)}K`;
  return n.toLocaleString();
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<DelugeEngine | null>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const [data, setData] = useState<Flood[]>([]);
  const [status, setStatus] = useState<DataStatus>('loading');
  const [mode, setMode] = useState<ViewMode>('flow');
  const [render, setRender] = useState<RenderMode>('surface');
  const [anchor, setAnchor] = useState<AnchorMode>('source');
  const [layout, setLayout] = useState<LayoutMode>('unified');
  const [splitBy, setSplitBy] = useState<SplitKey>('type');
  const [scale, setScale] = useState<ScaleMode>('real');
  const [progress, setProgress] = useState(1);
  const [colorBy, setColorBy] = useState<ColorMode>('magnitude');
  const [region, setRegion] = useState<RegionFilter>('all');
  const [types, setTypes] = useState<readonly FloodType[]>(FLOOD_TYPES);
  const [severities, setSeverities] = useState<readonly Severity[]>(SEVERITIES);
  const [yearMin, setYearMin] = useState(MIN_YEAR);
  const [yearMax, setYearMax] = useState(MAX_YEAR);
  const [intensity, setIntensity] = useState(DEFAULT_INTENSITY);

  const [pane, setPane] = useState<PaneMode>('both');
  const [hovered, setHovered] = useState<Flood | null>(null);
  const [visible, setVisible] = useState(0);
  const [wide, setWide] = useState(() => window.innerWidth >= WIDE_BREAKPOINT);
  const [menuOpen, setMenuOpen] = useState(true);
  const menuOpenRef = useRef(true);
  const autoPlayedRef = useRef(false);

  const [playState, setPlayState] = useState<'idle' | 'playing' | 'paused'>('idle');
  const [speedIdx, setSpeedIdx] = useState(1);
  const [playLabel, setPlayLabel] = useState<string | null>(null);

  const yearBounds = useMemo(() => {
    let min = MIN_YEAR;
    let max = MAX_YEAR;
    for (const f of data) {
      if (f.year < min) min = f.year;
      if (f.year > max) max = f.year;
    }
    return { min, max };
  }, [data]);

  const filters: FilterState = useMemo(
    () => ({ region, types, severities, yearMin, yearMax }),
    [region, types, severities, yearMin, yearMax],
  );

  // Engine lifecycle
  useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;
    const engine = new DelugeEngine(canvas, {
      onHover: setHovered,
      onVisibleCount: setVisible,
      onPlayClock: setPlayLabel,
      onPlayEnd: () => setPlayState('idle'),
    });
    engineRef.current = engine;
    const fit = () => {
      const isWide = window.innerWidth >= WIDE_BREAKPOINT;
      setWide(isWide);
      engine.setInsets(isWide ? { ...VIEWER_INSETS, right: PANEL_W } : MOBILE_INSETS);
      engine.setShift(isWide && !menuOpenRef.current ? (PANEL_W - VIEWER_INSETS.left) / 2 : 0);
    };
    fit();
    engine.start();
    const ro = new ResizeObserver(() => {
      engine.resize();
      fit();
    });
    ro.observe(stage);
    return () => {
      ro.disconnect();
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  const startPlay = () => {
    const sp = SPEED_OPTIONS[speedIdx];
    engineRef.current?.playStart(sp.rate, sp.dur);
    setPlayState('playing');
  };
  const togglePlay = () => {
    if (playState === 'idle') startPlay();
    else setPlayState(engineRef.current?.playToggle() ? 'playing' : 'paused');
  };
  const stopPlay = () => {
    engineRef.current?.playStop();
    setPlayState('idle');
  };
  const changeSpeed = (i: number) => {
    setSpeedIdx(i);
    engineRef.current?.playSetSpeed(SPEED_OPTIONS[i].rate, SPEED_OPTIONS[i].dur);
  };

  useEffect(() => {
    menuOpenRef.current = menuOpen;
    if (window.innerWidth >= WIDE_BREAKPOINT) {
      engineRef.current?.setShift(menuOpen ? 0 : (PANEL_W - VIEWER_INSETS.left) / 2);
    }
  }, [menuOpen]);

  // Push data before view so filters and groups apply immediately
  useEffect(() => {
    engineRef.current?.setData(data);
    engineRef.current?.setView({ mode, render, anchor, layout, splitBy, scale, colorBy, progress, filters });
    if (data.length > 0 && !autoPlayedRef.current) {
      autoPlayedRef.current = true;
      const sp = SPEED_OPTIONS[speedIdx];
      engineRef.current?.playStart(sp.rate, sp.dur);
      setPlayState('playing');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  useEffect(() => {
    engineRef.current?.setView({ mode, render, anchor, layout, splitBy, scale, colorBy, progress, filters });
  }, [mode, render, anchor, layout, splitBy, scale, colorBy, progress, filters]);

  useEffect(() => {
    engineRef.current?.setIntensity(intensity);
  }, [intensity]);

  // Load real DFO flood dataset
  useEffect(() => {
    const ctrl = new AbortController();
    (async () => {
      try {
        const res = await fetch(`${import.meta.env.BASE_URL}floods.json`, { signal: ctrl.signal });
        if (!res.ok) throw new Error('bad response');
        const json: unknown = await res.json();
        if (!Array.isArray(json)) throw new Error('bad data');
        const valid = json.filter(isFlood);
        if (valid.length === 0) throw new Error('empty data');
        setData(valid);
        setStatus('live');
      } catch {
        if (!ctrl.signal.aborted) {
          setData(generateMockFloods());
          setStatus('mock');
        }
      }
    })();
    return () => ctrl.abort();
  }, []);

  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);

  const positionTooltip = useCallback((clientX: number, clientY: number) => {
    const tip = tooltipRef.current;
    if (!tip) return;
    const w = tip.offsetWidth || 264;
    const h = Math.max(tip.offsetHeight, 290);
    const pad = 12;
    const stageRight = window.innerWidth >= WIDE_BREAKPOINT && menuOpenRef.current ? window.innerWidth - PANEL_W : window.innerWidth;
    const fitsRight = clientX + 18 + w + pad <= stageRight;
    const rawX = fitsRight ? clientX + 18 : clientX - w - 16;
    const x = Math.max(pad, Math.min(rawX, stageRight - w - pad));
    const fitsBelow = clientY + 18 + h + pad <= window.innerHeight;
    const rawY = fitsBelow ? clientY + 18 : clientY - h - 14;
    const y = Math.max(pad, Math.min(rawY, window.innerHeight - h - pad));
    tip.style.transform = `translate(${x}px, ${y}px)`;
  }, []);

  useLayoutEffect(() => {
    if (hovered && lastPointerRef.current) {
      positionTooltip(lastPointerRef.current.x, lastPointerRef.current.y);
    }
  }, [hovered, positionTooltip]);

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (window.innerWidth >= WIDE_BREAKPOINT && menuOpenRef.current && e.clientX >= window.innerWidth - PANEL_W) {
        engineRef.current?.setPointer(null);
        return;
      }
      const r = stageRef.current?.getBoundingClientRect();
      engineRef.current?.setPointer(e.clientX - (r?.left ?? 0), e.clientY - (r?.top ?? 0));
      lastPointerRef.current = { x: e.clientX, y: e.clientY };
      positionTooltip(e.clientX, e.clientY);
    },
    [positionTooltip],
  );

  const onPointerLeave = useCallback(() => engineRef.current?.setPointer(null), []);

  const toggleType = (t: FloodType) => {
    setTypes((prev) => {
      if (!prev.includes(t)) return FLOOD_TYPES.filter((k) => k === t || prev.includes(k));
      return prev.length > 1 ? prev.filter((k) => k !== t) : prev;
    });
  };

  const toggleSeverity = (sev: Severity) => {
    setSeverities((prev) => {
      if (!prev.includes(sev)) return SEVERITIES.filter((s) => s === sev || prev.includes(s));
      return prev.length > 1 ? prev.filter((s) => s !== sev) : prev;
    });
  };

  const onYearMin = (v: number) => setYearMin(Math.min(v, yearMax));
  const onYearMax = (v: number) => setYearMax(Math.max(v, yearMin));

  const anchorLabel = anchor === 'source' ? 'source' : anchor === 'end' ? 'downstream end' : 'centroid';
  const shapeDescription =
    mode === 'map'
      ? 'True geographic floodplains over Natural Earth land outlines.'
      : render === 'trajectory'
        ? `Curved medial flow paths pinned at ${anchorLabel}; width tracks floodplain breadth.`
        : render === 'depth'
          ? `Bathymetric depth cores pinned at ${anchorLabel} (dark shallow → bright deep).`
          : scale === 'fixed'
            ? 'Every flood normalized to identical Source → End reach to compare lateral spread.'
            : scale === 'equal'
              ? `Equal footprint area pinned at ${anchorLabel} to compare pure basin morphology.`
              : anchor === 'center'
                ? 'True footprint area in km², centred on each flood’s geometric centroid.'
                : `True scale in km evolving from ${anchor === 'source' ? 'upstream source → downstream end' : 'upstream tributaries into shared end point'}.`;

  return (
    <main
      className="relative flex h-full w-full select-none flex-col bg-[#08090C] min-[900px]:relative min-[900px]:block"
      onPointerMove={onPointerMove}
      onPointerDown={onPointerMove}
      onPointerLeave={onPointerLeave}
    >
      {/* Stage: fixed area above controls on mobile; full-bleed behind panel on desktop */}
      <div
        ref={stageRef}
        className={`relative overflow-hidden min-[900px]:absolute min-[900px]:inset-0 min-[900px]:block min-[900px]:h-auto min-[900px]:min-h-0 ${
          pane === 'both'
            ? 'h-[50dvh] min-h-[260px] shrink-0'
            : pane === 'canvas'
              ? 'min-h-0 flex-1'
              : 'hidden'
        }`}
      >
        <canvas
          ref={canvasRef}
          id="deluge-canvas"
          aria-label="Global flood footprint visualization"
          className="absolute inset-0 block"
        />

        {/* Title block (floats top-left over the canvas) */}
        <header className="vx-fade-in pointer-events-none absolute left-3 top-3 min-[900px]:left-7 min-[900px]:top-6">
          <h1 className="text-base font-light tracking-[0.55em] text-slate-300/80 min-[900px]:text-xl">
            DELUGE
          </h1>
          <p className="mt-1 text-[11px] text-slate-400 min-[900px]:mt-2 min-[900px]:text-sm">
            Morphology of Global Floods
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 min-[900px]:mt-1 min-[900px]:text-sm">
            {visible.toLocaleString()} floods
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 min-[900px]:mt-1 min-[900px]:text-sm">
            {yearMin}–{yearMax}
          </p>
        </header>

        {/* Playback date */}
        {playLabel && (
          <div className="pointer-events-none absolute bottom-12 left-3 font-mono text-lg tracking-wide text-slate-300/80 min-[900px]:bottom-14 min-[900px]:left-7 min-[900px]:text-2xl">
            {playLabel}
          </div>
        )}

        {/* Playback controls (bottom-left) */}
        <div
          className="absolute bottom-3 left-3 z-10 flex h-9 items-center overflow-hidden rounded-lg border border-white/10 bg-[#0B0D12]/70 backdrop-blur-xl min-[900px]:bottom-4 min-[900px]:left-7"
          onPointerMove={(e) => e.stopPropagation()}
          onPointerEnter={onPointerLeave}
        >
          <button
            id="btn-play"
            type="button"
            onClick={togglePlay}
            aria-label={playState === 'playing' ? 'Pause' : playState === 'paused' ? 'Resume' : 'Play chronologically'}
            title={playState === 'playing' ? 'Pause' : playState === 'paused' ? 'Resume' : 'Play chronologically'}
            className="flex h-9 w-9 items-center justify-center text-slate-300 transition hover:bg-white/10 hover:text-white"
          >
            {playState === 'playing' ? (
              <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                <rect x="2.2" y="1.75" width="2" height="8.5" rx="0.6" />
                <rect x="7.8" y="1.75" width="2" height="8.5" rx="0.6" />
              </svg>
            ) : (
              <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                <path d="M3 1.75L10 6L3 10.25Z" />
              </svg>
            )}
          </button>
          <div className="relative flex h-9 items-center">
            <select
              id="select-speed"
              aria-label="Playback speed"
              title="Playback speed"
              value={speedIdx}
              onChange={(e) => changeSpeed(Number(e.target.value))}
              className={`h-9 cursor-pointer appearance-none bg-transparent pl-2 text-xs text-slate-400 outline-none transition hover:text-white ${
                playState === 'idle' ? 'pr-8' : 'pr-6'
              }`}
            >
              {SPEED_OPTIONS.map((o, i) => (
                <option key={o.label} value={i} className="bg-[#0B0D12]">
                  {o.label}
                </option>
              ))}
            </select>
            <svg
              width="10"
              height="10"
              viewBox="0 0 10 10"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className={`pointer-events-none absolute text-slate-400 ${
                playState === 'idle' ? 'right-3' : 'right-1.5'
              }`}
            >
              <path d="M2.25 3.75L5 6.5L7.75 3.75" />
            </svg>
          </div>
          {playState !== 'idle' && (
            <button
              id="btn-stop"
              type="button"
              onClick={stopPlay}
              aria-label="Stop playback"
              title="Stop"
              className="flex h-9 w-9 items-center justify-center text-slate-300 transition hover:bg-white/10 hover:text-white"
            >
              <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                <rect x="2.5" y="2.5" width="7" height="7" rx="1" />
              </svg>
            </button>
          )}
        </div>

        {/* Zoom controls (bottom-right of canvas stage) */}
        <div
          className="absolute bottom-3 flex flex-col items-end gap-2 min-[900px]:bottom-4"
          style={{ right: wide ? (menuOpen ? PANEL_W + 20 : 20) : 12 }}
        >
          <div
            className="flex overflow-hidden rounded-lg border border-white/10 bg-[#0B0D12]/70 backdrop-blur-xl"
            onPointerMove={(e) => e.stopPropagation()}
            onPointerEnter={onPointerLeave}
          >
            {(
              [
                ['btn-zoom-out', 'Zoom out', '−', () => engineRef.current?.zoomBy(1 / 1.5)],
                ['btn-zoom-reset', 'Reset view', '⟲', () => engineRef.current?.resetCamera()],
                ['btn-zoom-in', 'Zoom in', '+', () => engineRef.current?.zoomBy(1.5)],
              ] as const
            ).map(([id, label, glyph, fn]) => (
              <button
                key={id}
                id={id}
                type="button"
                aria-label={label}
                title={label}
                onClick={fn}
                className="h-9 w-9 font-mono text-base text-slate-400 transition hover:bg-white/10 hover:text-white"
              >
                {glyph}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Mobile pane switcher */}
      <div
        role="group"
        aria-label="Visible panes"
        className="absolute right-2 top-2 z-20 flex items-center gap-0.5 rounded-md border border-white/10 bg-[#0B0D12]/80 p-0.5 backdrop-blur-xl min-[900px]:hidden"
      >
        {PANE_OPTIONS.map((o) => (
          <button
            key={o.value}
            id={`btn-pane-${o.value}`}
            type="button"
            aria-pressed={pane === o.value}
            aria-label={o.label}
            title={o.label}
            onClick={() => setPane(o.value)}
            className={`flex h-6 w-7 items-center justify-center rounded transition [&>svg]:h-3.5 [&>svg]:w-3.5 ${
              pane === o.value ? 'bg-slate-500/45 text-slate-100' : 'text-slate-400 hover:bg-white/10 hover:text-white'
            }`}
          >
            {o.icon}
          </button>
        ))}
      </div>

      {/* Desktop collapse / expand controls panel button */}
      <button
        id="btn-menu-toggle"
        type="button"
        aria-label={menuOpen ? 'Hide controls' : 'Show controls'}
        aria-expanded={menuOpen}
        title={menuOpen ? 'Hide controls' : 'Show controls'}
        onClick={() => setMenuOpen((o) => !o)}
        onPointerMove={(e) => e.stopPropagation()}
        onPointerEnter={onPointerLeave}
        className="absolute top-4 z-30 hidden h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-[#0B0D12]/80 font-mono text-sm text-slate-400 backdrop-blur-xl transition-[right,color] duration-300 hover:text-white min-[900px]:flex"
        style={{ right: menuOpen ? PANEL_W + 12 : 12 }}
      >
        {menuOpen ? '›' : '‹'}
      </button>

      {/* Docked right HUD controls panel */}
      <aside
        id="hud-panel"
        className={`z-20 overflow-y-auto overscroll-contain border-t border-white/10 bg-[#0B0D12] p-4 min-[900px]:absolute min-[900px]:right-0 min-[900px]:top-0 min-[900px]:block min-[900px]:h-full min-[900px]:w-[340px] min-[900px]:flex-none min-[900px]:border-l min-[900px]:border-t-0 min-[900px]:bg-[#0B0D12]/90 min-[900px]:px-5 min-[900px]:py-4 min-[900px]:shadow-[-20px_0_60px_rgba(0,0,0,0.5)] min-[900px]:backdrop-blur-xl min-[900px]:transition-transform min-[900px]:duration-300 ${
          menuOpen ? '' : 'min-[900px]:pointer-events-none min-[900px]:translate-x-full'
        } ${
          pane === 'canvas' ? 'hidden' : pane === 'controls' ? 'min-h-0 flex-1 pt-12' : 'min-h-0 flex-1'
        }`}
        onPointerMove={(e) => {
          e.stopPropagation();
          onPointerLeave();
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onPointerEnter={onPointerLeave}
      >
        <div className="space-y-3">
          <Section title="Shape">
            <Segmented label="View" value={mode} options={VIEW_OPTIONS} onChange={setMode} columns={3} />
            <Segmented label="Layer" value={render} options={RENDER_OPTIONS} onChange={setRender} />
            <div className={`transition-opacity ${mode === 'map' || mode === 'field' ? 'opacity-35' : ''}`}>
              <Segmented label="Anchor" value={anchor} options={ANCHOR_OPTIONS} onChange={setAnchor} />
            </div>
            <div className={`transition-opacity ${mode === 'map' ? 'opacity-35' : ''}`}>
              <Segmented label="Scale" value={scale} options={SCALE_OPTIONS} onChange={setScale} />
            </div>
            <div className="flex items-center gap-2 pt-0.5 font-mono text-[10px] text-slate-500">
              <span>source</span>
              <input
                id="slider-evolution"
                aria-label="Flood evolution from source"
                title="Scrub flood evolution from source to full extent (double-click to reset)"
                type="range"
                className="vx-range min-w-0 flex-1"
                min={0}
                max={1}
                step={0.01}
                value={progress}
                onChange={(e) => setProgress(+e.target.value)}
                onDoubleClick={() => setProgress(1)}
              />
              <span>full</span>
              <span className="w-9 text-right text-xs text-slate-300">{`${Math.round(progress * 100)}%`}</span>
            </div>
            <p className="text-[10px] leading-snug text-slate-500">{shapeDescription}</p>
          </Section>

          <Section title="Layout">
            <Segmented label="Layout" value={layout} options={LAYOUT_OPTIONS} onChange={setLayout} />
            {layout === 'split' && (
              <div
                role="group"
                aria-label="Split by"
                className="grid grid-cols-3 gap-0.5 rounded-lg bg-white/[0.04] p-0.5 ring-1 ring-white/10"
              >
                {SPLIT_OPTIONS.map((o) => {
                  const active = o.value === splitBy;
                  return (
                    <button
                      key={o.value}
                      id={`btn-split-${o.value}`}
                      type="button"
                      aria-pressed={active}
                      title={o.title}
                      onClick={() => setSplitBy(o.value)}
                      className={`h-8 whitespace-nowrap rounded-md px-1 text-[10.5px] font-medium transition-all duration-200 ${
                        active ? 'bg-slate-500/45 text-slate-100' : 'text-slate-400 hover:bg-white/5 hover:text-white'
                      }`}
                    >
                      {o.label}
                    </button>
                  );
                })}
              </div>
            )}
          </Section>

          <Section
            title="Flood type"
            action={
              types.length < FLOOD_TYPES.length ? (
                <button
                  id="btn-types-reset"
                  type="button"
                  onClick={() => setTypes(FLOOD_TYPES)}
                  className="font-mono text-[10px] uppercase tracking-wider text-cyan-400/80 transition hover:text-cyan-300"
                >
                  All
                </button>
              ) : null
            }
          >
            <div className="grid grid-cols-2 gap-1.5">
              {FLOOD_TYPES.map((t) => {
                const meta = FLOOD_TYPE_META[t];
                const on = types.includes(t);
                return (
                  <button
                    key={t}
                    id={`pill-type-${t}`}
                    type="button"
                    aria-pressed={on}
                    title={`${meta.title} (double-click to isolate)`}
                    onClick={() => toggleType(t)}
                    onDoubleClick={() => setTypes([t])}
                    className={`flex items-center gap-2 rounded-full px-2.5 py-1 text-[11px] ring-1 transition-all duration-200 ${
                      on
                        ? 'bg-white/[0.07] text-white ring-white/35'
                        : 'text-slate-500 ring-white/10 hover:text-white hover:ring-white/25'
                    }`}
                  >
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full transition-opacity"
                      style={{
                        background: meta.color,
                        opacity: on ? 1 : 0.25,
                        boxShadow: on ? `0 0 8px ${meta.color}` : 'none',
                      }}
                    />
                    <span className="truncate">{meta.label}</span>
                  </button>
                );
              })}
            </div>
          </Section>

          <Section title="Region">
            <div className="flex flex-wrap gap-1.5">
              {REGION_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  id={`pill-region-${o.value}`}
                  type="button"
                  aria-pressed={region === o.value}
                  onClick={() => setRegion(o.value)}
                  className={`rounded-full px-2.5 py-1 text-[11px] ring-1 transition-all duration-200 ${
                    region === o.value
                      ? 'bg-cyan-400/15 text-cyan-200 ring-cyan-400/60 shadow-[0_0_14px_rgba(6,182,212,0.3)]'
                      : 'text-slate-400 ring-white/10 hover:text-white hover:ring-white/30'
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </Section>

          <Section title="Temporal range">
            <div className="flex items-center gap-3 font-mono text-xs text-slate-300">
              <span className="w-9 text-right">{yearMin}</span>
              <div className="vx-dual flex-1">
                <div className="absolute left-0 right-0 top-1/2 h-[2px] -translate-y-1/2 rounded-full bg-white/15" />
                <div
                  className="absolute top-1/2 h-[2px] -translate-y-1/2 rounded-full bg-cyan-400/70"
                  style={{
                    left: `calc(6px + (100% - 12px) * ${(yearMin - yearBounds.min) / Math.max(1, yearBounds.max - yearBounds.min)})`,
                    right: `calc(6px + (100% - 12px) * ${1 - (yearMax - yearBounds.min) / Math.max(1, yearBounds.max - yearBounds.min)})`,
                  }}
                />
                <input
                  id="slider-year-min"
                  aria-label="Earliest year"
                  type="range"
                  className="vx-range"
                  style={{ zIndex: yearMin >= yearBounds.max - 1 ? 2 : 1 }}
                  min={yearBounds.min}
                  max={yearBounds.max}
                  value={yearMin}
                  onChange={(e) => onYearMin(+e.target.value)}
                />
                <input
                  id="slider-year-max"
                  aria-label="Latest year"
                  type="range"
                  className="vx-range"
                  min={yearBounds.min}
                  max={yearBounds.max}
                  value={yearMax}
                  onChange={(e) => onYearMax(+e.target.value)}
                />
              </div>
              <span className="w-9">{yearMax}</span>
            </div>
          </Section>

          <Section title="Severity class">
            <div className="flex gap-1.5">
              {SEVERITIES.map((sev) => {
                const meta = SEVERITY_META[sev];
                const on = severities.includes(sev);
                return (
                  <button
                    key={sev}
                    id={`pill-severity-${String(sev).replace('.', '_')}`}
                    type="button"
                    aria-pressed={on}
                    title={`${meta.label} (${meta.desc})`}
                    onClick={() => toggleSeverity(sev)}
                    className={`flex flex-1 items-center justify-center gap-1.5 rounded-full py-1 text-[11px] ring-1 transition-all duration-200 ${
                      on ? 'bg-white/[0.07] text-white ring-white/40' : 'text-slate-500 ring-white/10 hover:text-white'
                    }`}
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full transition-opacity"
                      style={{
                        background: meta.color,
                        opacity: on ? 1 : 0.25,
                        boxShadow: on ? `0 0 8px ${meta.color}` : 'none',
                      }}
                    />
                    {meta.label}
                  </button>
                );
              })}
            </div>
          </Section>

          <Section title="Color & intensity">
            <Segmented
              label="Color"
              value={colorBy}
              options={
                render === 'depth'
                  ? [
                      { value: 'magnitude', label: 'Bathymetry' },
                      { value: 'type', label: 'Flood type' },
                    ]
                  : COLOR_OPTIONS
              }
              onChange={setColorBy}
            />
            <div className="flex items-center gap-2 pt-1 font-mono text-[10px] text-slate-500">
              <span>softer</span>
              <input
                id="slider-intensity"
                aria-label="Line intensity"
                type="range"
                className="vx-range min-w-0 flex-1"
                min={0.25}
                max={1.8}
                step={0.05}
                value={intensity}
                onChange={(e) => setIntensity(+e.target.value)}
                onDoubleClick={() => setIntensity(DEFAULT_INTENSITY)}
              />
              <span>brighter</span>
              <span className="w-10 text-right text-xs text-slate-300">{`${intensity.toFixed(2)}×`}</span>
            </div>
          </Section>

          <footer className="space-y-2 border-t border-white/10 pt-3.5">
            {render === 'depth' && colorBy === 'magnitude' ? (
              <div className="flex items-center justify-between gap-2">
                {DEPTH_LEGEND.map((l) => (
                  <div key={l.label} className="flex items-center gap-1.5 whitespace-nowrap text-[10px] text-slate-400">
                    <span
                      className="h-2 w-2.5 rounded-sm ring-1 ring-white/15"
                      style={{ background: l.color }}
                    />
                    {l.label}
                  </div>
                ))}
              </div>
            ) : colorBy === 'magnitude' ? (
              <div className="flex items-center justify-between gap-2">
                {MAG_LEGEND.map((l) => (
                  <div key={l.label} className="flex items-center gap-1.5 whitespace-nowrap text-[10px] text-slate-400">
                    <span
                      className="h-[3px] w-3 rounded-full"
                      style={{ background: l.color, boxShadow: `0 0 8px ${l.color}` }}
                    />
                    {l.label}
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-1">
                <div className="grid grid-cols-3 gap-x-2 gap-y-1.5">
                  {FLOOD_TYPES.map((t) => {
                    const meta = FLOOD_TYPE_META[t];
                    return (
                      <div key={t} className="flex items-center gap-1.5 whitespace-nowrap text-[10px] text-slate-400">
                        <span
                          className="h-[3px] w-2.5 shrink-0 rounded-full"
                          style={{ background: meta.color, boxShadow: `0 0 8px ${meta.color}` }}
                        />
                        <span className="truncate">{meta.legend}</span>
                      </div>
                    );
                  })}
                </div>
                {render === 'depth' && (
                  <div className="font-mono text-[9.5px] text-slate-500">
                    darker = shallower · lighter = deeper core
                  </div>
                )}
              </div>
            )}
            <div className="flex items-center justify-between font-mono text-[10px] text-slate-500">
              <span>
                {visible.toLocaleString()} of {data.length.toLocaleString()} floods
              </span>
              <span className="flex items-center gap-1.5">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    status === 'live' ? 'bg-emerald-400' : 'animate-pulse bg-amber-400'
                  }`}
                />
                {status === 'live' ? 'DFO archive' : status === 'loading' ? 'loading…' : 'synthetic preview'}
              </span>
            </div>
          </footer>
        </div>
      </aside>

      {/* Hover inspection card */}
      <div
        ref={tooltipRef}
        id="hover-card"
        role="status"
        aria-live="polite"
        className={`pointer-events-none fixed left-0 top-0 z-10 w-[264px] rounded-xl border border-white/20 bg-[#0B0D12]/88 p-4 shadow-[0_12px_40px_rgba(0,0,0,0.75)] backdrop-blur-xl transition-opacity duration-150 ${
          hovered ? 'opacity-100' : 'opacity-0'
        }`}
      >
        {hovered && (
          <>
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate text-base font-light tracking-wide text-white">{hovered.country}</span>
              <span className="shrink-0 font-mono text-xs text-slate-400">{hovered.year}</span>
            </div>
            {hovered.other && (
              <div className="truncate text-[11px] text-slate-400">+ {hovered.other}</div>
            )}
            <div className="mt-1 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{
                  background: FLOOD_TYPE_META[hovered.type].color,
                  boxShadow: `0 0 8px ${FLOOD_TYPE_META[hovered.type].color}`,
                }}
              />
              <span className="truncate">{hovered.cause}</span>
            </div>
            <div className="mt-0.5 font-mono text-[10px] text-slate-500">
              {hovered.began} → {hovered.ended}
            </div>
            <dl className="mt-3 space-y-1.5 border-t border-white/10 pt-3 font-mono text-xs">
              <Row k="Affected area" v={`${hovered.area.toLocaleString()} km²`} />
              <Row k="Duration" v={`${hovered.dur} ${hovered.dur === 1 ? 'day' : 'days'}`} />
              <Row k="Trajectory" v={`${hovered.len.toLocaleString()} km (${hovered.sinu.toFixed(2)}×)`} />
              <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                <dt className="text-slate-500">Est. depth</dt>
                <dd className="flex items-center gap-1.5 text-right text-slate-100">
                  <span
                    className="h-2 w-2 rounded-sm ring-1 ring-white/20"
                    style={{ background: depthColor(hovered.depth) }}
                  />
                  {`${depthLabel(hovered.depth)} · ${hovered.depth.toFixed(2)}`}
                </dd>
              </div>
              <Row k="Magnitude" v={`M ${hovered.mag.toFixed(2)} · ${SEVERITY_META[hovered.sev].label}`} />
              <Row k="Displaced" v={hovered.disp > 0 ? formatCompact(hovered.disp) : '—'} />
              <Row k="Fatalities" v={hovered.dead > 0 ? hovered.dead.toLocaleString() : '—'} />
              <Row k="Compactness" v={`${hovered.comp.toFixed(2)} (${hovered.elong.toFixed(1)}× elong.)`} />
            </dl>
          </>
        )}
      </div>
    </main>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-2 whitespace-nowrap">
      <dt className="text-slate-500">{k}</dt>
      <dd className="text-right text-slate-100">{v}</dd>
    </div>
  );
}
