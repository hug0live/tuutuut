# tuutuut

React + Vite + TypeScript public transport dashboard. See [engine v2](docs/v2/implementation.md) for the offline acceptance tests and activation requirements.

The app provides a simple interface to quickly inspect a stop and see:

- the lines serving that stop
- the selected direction
- upcoming arrivals
- verified vehicle positions when the data contract allows them
- up to 2 stops tracked in parallel

## How It Works

The user starts by choosing a city or transport network, then searches for a stop.

Once a stop is selected, the app lets the user choose a direction and one or more lines to display a compact dashboard. The dashboard separates scheduled departures, timestamped board forecasts and verified vehicle observations.

Bus Tracker is the only supported live source. Vercel and the default development server retrieve HTTP stop boards for selected stops and lines with exact network, line, platform and direction matches. Forecasts are separated from GTFS and expire after 60 seconds; ambiguous references and unresolved alerts are rejected. The GPS pilot currently covers Bordeaux A only. HTTP requests stop when the application is hidden or offline. The Vercel build imports the pinned TCL snapshot from Mobility Database (2026-12-12, Google Maps), including tram T1 and replacement bus routes. The checked-in older TCL JSON is replaced during that build. To reproduce locally, run `bash scripts/prepare_tcl_snapshot.sh` with the supplied ZIP via `TCL_GTFS_ZIP` or the public archive URL. The source's reuse terms remain to be confirmed.

## Supported Cities

The app currently supports:

- Lyon · TCL
- Clermont-Ferrand · T2C
- Bordeaux · TBM

Each city has its own static catalog and per-city persisted selections. All networks use the same engine and qualification rules.

## Data Sources

Bundled catalogs are generated from official GTFS snapshots:

- `src/tclBusCatalog.json`
- `src/t2cBusCatalog.json`
- `src/tbmBusCatalog.json`

Scheduled departures are labeled separately and require valid service dates.

Catalog generation scripts live in `scripts/`:

```bash
python3 scripts/build_bus_catalog.py tcl
python3 scripts/build_bus_catalog.py t2c
python3 scripts/build_bus_catalog.py tbm
```

The script reads its GTFS zip from `/tmp` by default, or from the matching environment variable:

- `TCL_GTFS_ZIP`
- `T2C_GTFS_ZIP`
- `TBM_GTFS_ZIP`

An optional trusted SHA-256 digest can be supplied with `TCL_GTFS_SHA256`, `T2C_GTFS_SHA256` or `TBM_GTFS_SHA256`. Verify permissions, coverage, timezone, bindings and revision before publishing a catalog.

## Run Locally

Install dependencies:

```bash
npm install
```

Start the development server:

```bash
npm run dev
```

The app is then usually available at `http://localhost:5173`.

The Vite development proxy does not enable live publication.

## Build

Run regression tests:

```bash
npm test
node --test tests/v2/engine.test.mjs
node tests/v2/run.mjs
```

Create a production build:

```bash
npm run build
```

Preview the production build locally:

```bash
npm run preview
```
