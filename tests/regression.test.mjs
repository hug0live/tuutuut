import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("..", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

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
