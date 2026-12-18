import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createRequire } from "node:module";
const requireDependency = createRequire(import.meta.url);

const root = new URL("..", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

test("the mobile diagram reveals a clipped vehicle and respects manual scrolling", async () => {
  const { revealMobileVehicle } = await loadSource("src/components/revealMobileVehicle.ts");
  let markerPositions = [265, 500];
  const frame = {
    clientWidth: 332,
    clientLeft: 0,
    scrollWidth: 640,
    offset: 0,
    get scrollLeft() { return this.offset; },
    set scrollLeft(value) { this.offset = Math.max(0, Math.min(308, value)); },
    getBoundingClientRect: () => ({ left: 29 }),
    querySelectorAll: () => markerPositions.map(x => ({
      getBoundingClientRect: () => ({
        left: 29 + x - frame.scrollLeft,
        right: 29 + x - frame.scrollLeft + 44
      })
    }))
  };
  const firstScroll = revealMobileVehicle(frame, 0);
  assert.equal(firstScroll, 218);
  assert.equal(revealMobileVehicle(frame, firstScroll), firstScroll);

  markerPositions = [100];
  const nextScroll = revealMobileVehicle(frame, firstScroll);
  assert.equal(nextScroll, 94);

  frame.scrollLeft = 30;
  markerPositions = [500];
  assert.equal(revealMobileVehicle(frame, nextScroll), nextScroll);
  assert.equal(frame.scrollLeft, 30);
});

test("all configured networks use the shared adapter and usable catalogs", async () => {
  const [cities, adapter, ...catalogSources] = await Promise.all([
    read("src/config/cities.ts"),
    read("src/services/api/adapters/transportAdapter.ts"),
    ...["tcl", "t2c", "tbm"].map((network) => read(`src/${network}BusCatalog.json`))
  ]);

  for (const [network, networkId] of [["tcl", 91], ["t2c", 101], ["tbm", 4]]) {
    assert.match(cities, new RegExp(`${network}BusCatalog\\.json[\\s\\S]*?networkId: ${networkId}`));
  }

  assert.match(adapter, /busTrackerProvider\.getVehicles\(/);
  assert.match(adapter, /busTrackerProvider\.getPassages\(/);

  for (const source of catalogSources) {
    const catalog = JSON.parse(source);
    assert.ok(catalog.lines.length >= 20);
    assert.ok(catalog.stops.length >= 100);
    assert.ok(catalog.theoreticalTimetables.services.length > 0);
    assert.ok(Object.keys(catalog.theoreticalTimetables.stopSchedules).length > 0);
  }
});

// Execute the actual TypeScript with the installed compiler; no test-only copies of the logic.
async function loadSource(path, globals = {}) {
  const [{ default: ts }, { readFileSync, existsSync }, { dirname, resolve }, { runInNewContext }] = await Promise.all([
    import("typescript"), import("node:fs"), import("node:path"), import("node:vm")
  ]);
  const modules = new Map();
  function load(filename) {
    if (modules.has(filename)) return modules.get(filename).exports;
    const module = { exports: {} };
    modules.set(filename, module);
    const source = readFileSync(filename, "utf8").replaceAll("import.meta.env", "({})");
    const { outputText } = ts.transpileModule(source, {
      fileName: filename,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }
    });
    runInNewContext(outputText, {
      module, exports: module.exports, Date, Map, Set, console, AbortSignal, ...globals,
      require: (specifier) => {
        if (specifier === "react" && globals.react) return globals.react;
        if (!specifier.startsWith(".")) return requireDependency(specifier);
        const path = resolve(dirname(filename), specifier);
        return load(existsSync(`${path}.ts`) ? `${path}.ts` : `${path}.tsx`);
      }
    }, { filename });
    return module.exports;
  }
  return load(new URL(path, root).pathname);
}

test("GPS requests are shared, direction history is isolated and repeated samples keep their status", async () => {
  let now = Date.now();
  let longitude = 0.002;
  let calls = 0;
  let fail = false;
  let invalid = false;
  class Clock extends Date { static now() { return now; } }
  const { busTrackerProvider } = await loadSource("src/services/realtime/busTrackerProvider.ts", {
    Date: Clock,
    fetch: async (url, options) => {
      assert.ok(options.signal instanceof AbortSignal);
      calls++;
      if (fail) throw new Error("offline");
      return { ok: true, json: async () => url.includes("networks/")
        ? { lines: [{ id: 1, number: "A" }] }
        : [{ id: 42, lastSeenAt: new Date(now).toISOString(), activity: {
          position: { latitude: invalid ? NaN : 0, longitude }
        } }] };
    }
  });
  const lineStops = [0, 1, 2].map((index) => ({ stopId: String(index), stopName: String(index), sequence: index }));
  const request = {
    networkId: 1, line: { id: "A", shortName: "A" }, directionId: "0", lineStops,
    stopById: new Map(lineStops.map((stop, index) => [stop.stopId, { id: stop.stopId, lat: 0, lon: index * 0.01 }]))
  };
  await Promise.all([busTrackerProvider.getVehicles(request), busTrackerProvider.getVehicles(request)]);
  assert.equal(calls, 2, "one network request and one shared positions request");
  now += 10_000;
  longitude = 0.004;
  const forward = await busTrackerProvider.getVehicles(request);
  assert.equal(forward[0].status, "IN_TRANSIT");
  assert.equal((await busTrackerProvider.getVehicles(request))[0].status, "IN_TRANSIT");
  const reverse = { ...request, directionId: "1", lineStops: [...lineStops].reverse() };
  assert.equal((await busTrackerProvider.getVehicles(reverse))[0].status, "UNKNOWN");
  now += 10_000;
  longitude = 0.006;
  assert.equal((await busTrackerProvider.getVehicles(reverse)).length, 0);
  assert.equal((await busTrackerProvider.getVehicles(request))[0].status, "IN_TRANSIT");
  const beforePassages = calls;
  const passages = await busTrackerProvider.getPassages({ ...request, targetStopIds: new Set(["2"]), nowMs: now }, forward);
  assert.equal(passages.length, 1);
  assert.equal(calls, beforePassages, "arrivals reuse supplied positions");
  now += 10_000;
  invalid = true;
  assert.equal((await busTrackerProvider.getVehicles(request)).length, 0);
  now += 10_000;
  fail = true;
  await assert.rejects(busTrackerProvider.getVehicles(request), /offline/);
  fail = false;
  invalid = false;
  assert.equal((await busTrackerProvider.getVehicles(request)).length, 1, "failed positions are retryable");
  fail = true;
  await assert.rejects(busTrackerProvider.getVehicles({ ...request, networkId: 2 }), /offline/);
  fail = false;
  assert.equal((await busTrackerProvider.getVehicles({ ...request, networkId: 2 })).length, 1, "failed network and line caches recover");
});

test("visibility expires at the target and stale/invalid positions never appear", async () => {
  const { isVehicleVisible, positionVehicles } = await loadSource("src/domain/vehiclePositioning.ts");
  const { projectLineStops } = await loadSource("src/domain/lineProjection.ts");
  const now = Date.now();
  const bus = { vehicleId: "1", lineId: "A", stopIdPrevious: "target", status: "STOPPED", timestamp: new Date(now).toISOString() };
  const stops = new Set(["start", "target"]);
  assert.equal(isVehicleVisible(bus, stops, "target", now), true);
  assert.equal(isVehicleVisible(bus, stops, "target", now + 6_001), false);
  assert.equal(isVehicleVisible({ ...bus, status: "IN_TRANSIT" }, stops, "target", now), false);
  const approaching = { ...bus, stopIdPrevious: "start", stopIdNext: "target", progressBetweenStops: 0.5 };
  assert.equal(isVehicleVisible(approaching, stops, "target", now), true);
  assert.equal(isVehicleVisible(approaching, stops, "target", now + 300_001), false);
  assert.equal(isVehicleVisible({ ...bus, timestamp: "invalid" }, stops, "target", now), false);
  const projection = projectLineStops([...stops].map((stopId, sequence) => ({ stopId, stopName: stopId, sequence })));
  assert.equal(positionVehicles([{ ...approaching, progressBetweenStops: NaN }], projection).length, 0);
});

test("arrival countdown uses observation time and discards expired observations", async () => {
  const { estimateArrivals } = await loadSource("src/domain/arrivalEstimation.ts");
  const now = Date.now();
  const stops = ["start", "target"].map((stopId, sequence) => ({ stopId, stopName: stopId, sequence }));
  const bus = { vehicleId: "1", lineId: "A", stopIdPrevious: "start", stopIdNext: "target", progressBetweenStops: 0.5, timestamp: new Date(now).toISOString() };
  assert.equal(estimateArrivals(stops, [bus], now)[0].secondsAway, 45);
  assert.equal(estimateArrivals(stops, [bus], now + 10_000)[0].secondsAway, 35);
  assert.equal(estimateArrivals(stops, [bus], now + 300_001).length, 0);
});

test("polling prevents overlapping requests, pauses when hidden and cleans up", async () => {
  const timers = new Map();
  const events = new Map();
  const effects = [];
  let timerId = 0;
  let calls = 0;
  let finish;
  const document = { visibilityState: "visible", addEventListener: (name, fn) => events.set(name, fn), removeEventListener: (name) => events.delete(name) };
  const window = {
    setTimeout: (fn) => { timers.set(++timerId, fn); return timerId; },
    clearTimeout: (id) => timers.delete(id),
    addEventListener: (name, fn) => events.set(name, fn), removeEventListener: (name) => events.delete(name)
  };
  const { usePolling } = await loadSource("src/hooks/usePolling.ts", {
    window, document, navigator: { onLine: true },
    react: { useRef: (current) => ({ current }), useEffect: (fn) => effects.push(fn) }
  });
  usePolling(() => { calls++; return new Promise((resolve) => { finish = resolve; }); }, 10_000);
  const cleanup = effects.map((effect) => effect()).filter(Boolean);
  await events.get("focus")();
  assert.equal(calls, 1);
  finish();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(timers.size, 1);
  document.visibilityState = "hidden";
  await events.get("focus")();
  assert.equal(calls, 1);
  document.visibilityState = "visible";
  events.get("visibilitychange")();
  assert.equal(calls, 2);
  cleanup.forEach((fn) => fn());
  finish();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(timers.size, 0);
  assert.equal(events.size, 0);
});


test("arrival cards expose readable sources and keep countdowns out of live announcements", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { NextArrivalCard } = await loadSource("src/components/NextArrivalCard.tsx");
  const arrival = { vehicleId: "1", lineId: "A", secondsAway: 120, status: "APPROACHING", expectedAt: new Date().toISOString() };
  const render = (sourceType) => renderToStaticMarkup(createElement(NextArrivalCard, {
    stopName: "Bellecour", arrival: { ...arrival, sourceType }
  }));
  assert.match(render("REALTIME"), />Temps réel</);
  assert.match(render("THEORETICAL"), />Théorique</);
  assert.match(render("BOARD"), /data-source="BOARD"/);
  assert.match(render("BOARD"), /next-arrival-card__source--realtime/);
  assert.match(render("BOARD"), />Prévision Bus Tracker</);
  assert.doesNotMatch(render("THEORETICAL"), /next-arrival-card__source--realtime/);
  assert.match(render("REALTIME"), />2 min</);
  assert.doesNotMatch(render("REALTIME"), /aria-live/);
});

test("the diagram wraps long stop names and distinguishes GPS and computed markers", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { StopMarker } = await loadSource("src/components/StopMarker.tsx");
  const { VehicleMarker } = await loadSource("src/components/VehicleMarker.tsx");
  const name = "La Gardette - Bassens - Carbon-Blanc";
  const label = renderToStaticMarkup(createElement(StopMarker, {
    stop: { stopName: name, x: 72, ratio: 0 }, lineY: 110, isSelected: false
  }));
  assert.ok(label.includes(`<title>${name}</title>`));
  assert.ok((label.match(/<tspan/g) ?? []).length > 1);
  const marker = (positionType) => renderToStaticMarkup(createElement(VehicleMarker, {
    vehicle: { vehicleId: "1", timestamp: "2026-12-16T22:00:00Z", x: 300, y: 84, positionType },
    lineColor: "#004F9F", textColor: "#ffffff", nowMs: Date.parse("2026-12-16T22:00:10Z")
  }));
  assert.match(marker("GPS"), /GPS signalé.*<circle/);
  assert.match(marker("COMPUTED"), /Position estimée par Bus Tracker.*<path d="M 0 -21/);
  assert.doesNotMatch(marker("COMPUTED"), /<circle/);
});

test("line selector displays every selected number and preserves empty/disabled prompts", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { LineMultiSelectDropdown } = await loadSource("src/components/LineMultiSelectDropdown.tsx");
  const lines = ["C3", "7", "12", "25", "88"].map((shortName) => ({ id: shortName, shortName }));
  const render = (selectedLineIds, disabled = false) => renderToStaticMarkup(createElement(LineMultiSelectDropdown, {
    lines, selectedLineIds, disabled, directionName: null,
    onToggleLine() {}, onSelectAll() {}, onClearSelection() {}
  }));
  assert.match(render(lines.map((line) => line.id)), />C3 · 7 · 12 · 25 · 88</);
  assert.match(render(["7", "88"]), />7 · 88</);
  assert.match(render([]), />Choisir des lignes</);
  assert.match(render([], true), />Choisir une direction</);
});

test("the installed app bypasses Cache Storage for Bus Tracker HTTP boards and alerts", async () => {
  const { runInNewContext } = await import("node:vm");
  const handlers = new Map();
  const network = [];
  runInNewContext(await read("public/sw.js"), {
    URL,
    self: {
      location: new URL("https://tuutuut.example/sw.js?v=test"),
      addEventListener: (type, handler) => handlers.set(type, handler)
    },
    fetch: async (request) => { network.push(request.url); return { ok: true }; },
    caches: { open: () => assert.fail("HTTP feeds must never use Cache Storage") }
  });
  const urls = ["departures?direction=departures&lineId=38724", "alerts"].map(
    endpoint => "https://tuutuut.example/api/bus-tracker/stops/TCL%3AStopArea%3AS20152/" + endpoint
  );
  for (const url of urls) {
    let response;
    handlers.get("fetch")({ request: { url, method: "GET", mode: "cors" }, respondWith: value => { response = value; } });
    assert.ok((await response).ok);
  }
  assert.deepEqual(network, urls);
});

test("the vehicle diagnostic distinguishes missing scheme endpoints from non-adjacent stops", async () => {
  const { projectVehicleOnDiagram } = await loadSource("src/domain/vehiclePositioning.ts");
  const v = { stopIdPrevious: "A", stopIdNext: "B", progressBetweenStops: .5 };
  const a = { stopId: "A", sequence: 1, x: 10 };
  const b = { stopId: "B", sequence: 2, x: 30 };
  assert.equal(projectVehicleOnDiagram(v,{projectedStops:[a]}).issue,"SCHEME_ENDPOINT_MISSING");
  assert.equal(projectVehicleOnDiagram(v,{projectedStops:[a,{...b,sequence:3}]}).issue,"SCHEME_ENDPOINTS_NOT_ADJACENT");
  assert.equal(projectVehicleOnDiagram(v,{projectedStops:[a,b]}).x,20);
});
