# Deluge: Morphology of Global Floods

An interactive visualization of **4,825 global flood footprints (1985–2019)** from the **Dartmouth Flood Observatory Global Active Archive of Large Flood Events**. Every flood is rendered as its real geographic inundation contour and curved medial-axis trajectory with bathymetric `screen` glow, morphing smoothly across six analytical views and nine split dimensions.

**Live demo:** https://rigal-dev.github.io/Deluge/

## Features

- **4,825 real flood footprints** from the Dartmouth Flood Observatory (1985–2019) across six continents and six hydrological flood types:
  - Heavy Rain · Torrential / Flash · Monsoon · Cyclone & Surge · Snow & Ice Melt · Dam & Levee
- **Six morphing views**:
  - **Flow** (default): Horizontal **Source → Downstream** evolution aligning every flood's start-to-end chord left-to-right (with distance ticks in km, or concentric area rings when anchored at `Centre`).
  - **Drop**: Vertical **Source (bottom) → End Point (top)** comparison mirroring Vortex's vertical morphology stack.
  - **Field**: Log–log hydrological regime matrix (`Duration` × `Affected Area`) revealing the distinct physical signatures of flash floods, cyclones, and seasonal monsoons.
  - **Radial**: Chronological polar compass (`1985–2019` clockwise from top) radiating outward from a shared Source hub (or positioned radially by Magnitude when anchored at `Centre`).
  - **Timeline**: Historical rhythm (`1985–2019`) with floods rising vertically from their onset year on the baseline (or floating at Magnitude height when anchored at `Centre`).
  - **Map**: True geographic flood footprints draped over Natural Earth 110m land outlines, illuminating Earth's recurrent floodplains.
- **Three display layers** (`Surface` | `Trajectory` | `Depth`):
  - **Surface**: Full inundation perimeter contours with translucent bathymetric glow.
  - **Trajectory**: Curved medial-axis flow paths derived from each flood polygon (upstream source → downstream end), tapering by local valley breadth with directional arrows on hover.
  - **Depth**: Layered dark-to-light bathymetric shading (dark navy shallows → bright glacier-cyan deep cores), estimated from DFO recurrence severity, persistence, and flood mechanism.
- **Three anchor modes** (`Source` | `Centre` | `End`): Pin floods at their upstream headwater source (default), geometric centroid, or downstream end point.
- **Three scale modes**: `Real area` (true physical scale in km), `Equal size` (identical enclosed footprint area), and `Fixed ends` (identical Source → End reach to compare lateral spread and curvature).
- **Evolution scrub (`0%–100%`)**: Progressively unfold every flood from its upstream source to its full downstream inundation extent.
- **Unified or Split layout** across 9 dimensions: Cause, Region, Severity, Hemisphere, Era, Season, Shape (compactness), Duration, and Impact.
- **Dual color encoding**: DFO Flood Magnitude ramp (cobalt → cerulean → cyan → amber → crimson) or Flood Type palette.
- **Chronological playback**, **bathymetric-gradient hover inspection**, **zoom/pan/pinch**, and **responsive mobile pane switcher**.

## Getting started

```bash
npm install
npm run dev      # local dev server
npm run build    # type-check and production build into dist/
npm run data     # regenerate public/floods.json from DFO shapefile
npm run land     # regenerate src/land.ts from Natural Earth 110m
```

## Data & Credits

- **Flood archive & polygons**: [Dartmouth Flood Observatory](https://floodobservatory.colorado.edu/) (Brakenridge, G. R.) Global Active Archive of Large Flood Events (1985–2019), archived via the [Cloud to Street / MODIS Global Flood Database](https://github.com/cloudtostreet/MODIS_GlobalFloodDatabase) (Tellman et al., *Nature* 2021).
- **Land outlines**: [Natural Earth](https://www.naturalearthdata.com/) 110m (public domain).
- **Design lineage**: Built in the visual and interaction language of *Vortex: Shapes of Cyclones*.
