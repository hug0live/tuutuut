import {Rejected, text} from "../../engine/acquisition";
import type { Line, LineDirection, LineStop, Stop } from "../../domain/types";
import { normalizeSearchText } from "../../domain/text";

export type CatalogStop = {
  parentStation?: string;
  id: string;
  name: string;
  lat: number | null;
  lon: number | null;
};

export type CatalogPattern = {
  id: string;
  directionId: string;
  directionName: string;
  headsign: string;
  tripCount: number;
  stopIds: string[];
};

export type CatalogLine = {
  id: string;
  shortName: string;
  longName: string;
  color: string | null;
  textColor: string | null;
  directions: LineDirection[];
  patterns: CatalogPattern[];
};

type Catalog = {
  source: {
    type: string;
    label: string;
    generatedFrom: string;
  };
  stops: CatalogStop[];
  lines: CatalogLine[];
  theoreticalTimetables?: TheoreticalTimetables;
};

export type TheoreticalService = {
  id: string;
  days: string;
  startDate: string;
  endDate: string;
};

export type TheoreticalTimetables = {
  events?: Record<string, [number,string,number,number|null,number|null][]>;
  services: TheoreticalService[];
  exceptions: Record<
    string,
    {
      add: number[];
      remove: number[];
    }
  >;
  stopSchedules: Record<string, Array<[number, number[]]>>;
};

export type CatalogRuntime = {
  archiveSha256?: string;
  stops: Stop[];
  lines: CatalogLine[];
  stopById: Map<string, Stop>;
  lineById: Map<string, CatalogLine>;
  logicalStopMemberIdsById: Map<string, string[]>;
  physicalStopParentById?: Map<string, string>;
  theoreticalTimetables: TheoreticalTimetables | null;
};

function normalizeText(value: string): string {
  return normalizeSearchText(value);
}

function naturalSort(left: string, right: string): number {
  return left.localeCompare(right, "fr", { numeric: true, sensitivity: "base" });
}

// A GTFS parent is authoritative. Where absent, cluster only nearby, same-name
// platforms. Complete-link distance prevents chains from merging distant stops.
const MAX_PLATFORM_DISTANCE_METERS = 150;
function nearby(a: CatalogStop, b: CatalogStop, limit = MAX_PLATFORM_DISTANCE_METERS): boolean {
  if (a.lat === null || a.lon === null || b.lat === null || b.lon === null) return false;
  const radians = Math.PI / 180;
  const dLat = (b.lat - a.lat) * radians;
  const dLon = (b.lon - a.lon) * radians;
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, h))) <= limit;
}

function legacyStopGroupKeys(stops: CatalogStop[]): Map<string, string> {
  const keys = new Map<string, string>();
  const orphans = new Map<string, CatalogStop[][]>();
  for (const stop of [...stops].sort((a, b) => a.id.localeCompare(b.id))) {
    if (stop.parentStation) {
      keys.set(stop.id, "parent:" + stop.parentStation);
      continue;
    }
    const name = normalizeText(stop.name).replace(/\s+/g, " ");
    const groups = orphans.get(name) ?? [];
    const matches = name ? groups.filter(group => group.every(member => nearby(member, stop))) : [];
    // Ambiguous proximity to several clusters is not a reason to merge them.
    const group = matches.length === 1 ? matches[0]! : [stop];
    if (matches.length === 1) group.push(stop);
    else groups.push(group);
    orphans.set(name, groups);
    keys.set(stop.id, group[0]!.id);
  }
  return keys;
}

// Preserve existing groups as units; then merge same-name groups across
// missing or distinct parents when every pair of platforms is within 250 m.
// A large station can span several streets; proximity chains are not enough.
function stopGroupKeys(stops: CatalogStop[], legacy: Map<string, string>): Map<string, string> {
  const units = new Map<string, CatalogStop[]>();
  for (const stop of stops) {
    const key = legacy.get(stop.id)!;
    const unit = units.get(key) ?? [];
    unit.push(stop);
    units.set(key, unit);
  }
  const keys = new Map<string, string>();
  const byName = new Map<string, { key: string; members: CatalogStop[] }[]>();
  const sorted = [...units.entries()].sort(([a],[b]) =>
    Number(b.startsWith("parent:")) - Number(a.startsWith("parent:")) || a.localeCompare(b));
  for (const [key, members] of sorted) {
    const names = new Set(members.map(s => normalizeText(s.name).replace(/\s+/g," ").trim()));
    const name = names.size === 1 ? [...names][0]! : "";
    const groups = byName.get(name) ?? [];
    const matches = name ? groups.filter(g =>
      g.members.every(a => members.every(b => nearby(a,b,250)))) : [];
    const group = matches.length === 1 ? matches[0]! : {key,members:[] as CatalogStop[]};
    group.members.push(...members);
    if (matches.length !== 1) groups.push(group);
    byName.set(name, groups);
    for (const member of members) keys.set(member.id,group.key);
  }
  return keys;
}

function buildLogicalStopId(groupKey: string): string {
  return `stop-group:${groupKey}`;
}

function average(values: number[]): number | null {
  if (values.length === 0) {
    return null;
  }

  return values.reduce((total, value) => total + value, 0) / values.length;
}

export function scoreStop(stop: Stop, query: string): number {
  const normalizedName = normalizeText(stop.name);

  if (!query) {
    return 1;
  }

  if (normalizedName === query) {
    return 120;
  }

  if (normalizedName.startsWith(query)) {
    return 90;
  }

  const includesIndex = normalizedName.indexOf(query);

  if (includesIndex >= 0) {
    return 70 - includesIndex;
  }

  return 0;
}

export function normalizeCatalogText(value: string): string {
  return normalizeText(value);
}

export function sortNaturally(left: string, right: string): number {
  return naturalSort(left, right);
}

export function resolveStopIds(runtime: CatalogRuntime, stopId: string | undefined): string[] {
  if (!stopId) {
    return [];
  }

  return runtime.logicalStopMemberIdsById.get(stopId) ?? [stopId];
}

export function toLineSummary(line: CatalogLine, directions = line.directions): Line {
  return {
    id: line.id,
    shortName: line.shortName,
    ...(line.longName ? { longName: line.longName } : {}),
    ...(line.color ? { color: line.color } : {}),
    ...(line.textColor ? { textColor: line.textColor } : {}),
    ...(directions.length > 0 ? { directions } : {})
  };
}

export function getBestPattern(
  line: CatalogLine,
  directionId?: string,
  anchorStopIds: string[] = []
): CatalogPattern | undefined {
  const matchingDirectionPatterns = directionId
    ? line.patterns.filter((pattern) => pattern.directionId === directionId)
    : [...line.patterns];

  const paths = matchingDirectionPatterns.filter(pattern =>
    !anchorStopIds.length || anchorStopIds.some(stop => pattern.stopIds.includes(stop))
  )
  // Une variante n'est résolue que si toutes les séquences concordent.
  const first=paths[0]
  return first && paths.every(p=>p.directionId===first.directionId &&
    JSON.stringify(p.stopIds)===JSON.stringify(first.stopIds)) ? first : undefined
}

export function truncatePatternAtAnchor(pattern: CatalogPattern, anchorStopIds: string[] = [], sequence?:number): CatalogPattern | undefined {
  if (!anchorStopIds.length) return pattern
  const indices=pattern.stopIds.flatMap((id,index)=>anchorStopIds.includes(id)&&
    (sequence===undefined||index+1===sequence)?[index]:[])
  if(indices.length!==1)return undefined
  const index=indices[0]!
  return {...pattern,id:pattern.id+'::cut:'+index,stopIds:pattern.stopIds.slice(0,index+1)}
}

export function createCatalogApi(catalogUrl: string, sourceLabel: string, onInvalidate?: () => void) {
  let catalogPromise: Promise<CatalogRuntime> | null = null;

  let generation=0
  let loadedAt=0
  function invalidate(){
    generation++
    catalogPromise=null
    onInvalidate?.()
  }
  async function loadCatalog(): Promise<CatalogRuntime> {
    if(catalogPromise && (Date.now()<loadedAt || Date.now()-loadedAt>=86400000)) invalidate()
    if(catalogPromise)return catalogPromise
    const token=generation
    loadedAt=Date.now()
    const signal=AbortSignal.timeout(8000)
    catalogPromise = fetch(catalogUrl,{signal,cache:"no-cache"})
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`HTTP ${response.status} while loading ${sourceLabel}`);
        }

        return (await response.json()) as Catalog;
      })
      .then((catalog) => {
        if(signal.aborted||token!==generation)throw new Rejected('STALE')
        const source=catalog.source as Record<string,unknown>|undefined
        const schedules=catalog.theoreticalTimetables
        if(!Array.isArray(catalog.lines)||!Array.isArray(catalog.stops)||
          (schedules&&(!schedules.exceptions||!schedules.stopSchedules||!Array.isArray(schedules.services)))||
          (source&&('checksum' in source||source.binding===null||source.mode!==undefined&&!['BUS','TRAMWAY','TROLLEYBUS','FERRY'].includes(String(source.mode)))))throw new Rejected('SCHEMA')
        for (const list of [catalog.lines, catalog.stops]) {
          const ids = list.map(item => item.id)
          if (!ids.every(text) || new Set(ids).size !== ids.length) throw new Rejected('DUPLICATE_ID')
        }
        if (source?.timezone && source.timezone !== "Europe/Paris") throw new Rejected('TIMEZONE')
        // Compact snapshots store lossless indices in the trip column on disk.
        if (schedules && 'tripIds' in schedules) {
          const ids = schedules.tripIds
          if (!schedules.events || !Array.isArray(ids) || !ids.every(text) ||
              new Set(ids).size !== ids.length) throw new Rejected('SCHEMA')
          for (const calls of Object.values(schedules.events)) {
            for (const row of calls) {
              const index: unknown = row[1]
              if (typeof index !== 'number' || !Number.isSafeInteger(index) ||
                  index < 0 || index >= ids.length) throw new Rejected('SCHEMA')
              row[1] = ids[index]!
            }
          }
          Reflect.deleteProperty(schedules, 'tripIds')
        }
        if (schedules?.events && source?.timezone !== "Europe/Paris") throw new Rejected('TIMEZONE')
        if (catalog.stops.some(({lat, lon}) =>
          (lat !== null && (!Number.isFinite(lat) || Math.abs(lat) > 90)) ||
          (lon !== null && (!Number.isFinite(lon) || Math.abs(lon) > 180))
        )) throw new Rejected('SCHEMA')
        const physicalStops = catalog.stops.map<Stop>((stop) => ({
          id: stop.id,
          name: stop.name,
          ...(stop.lat !== null ? { lat: stop.lat } : {}),
          ...(stop.lon !== null ? { lon: stop.lon } : {})
        }));
        const groupedStops = new Map<
          string,
          {
            name: string;
            latitudes: number[];
            longitudes: number[];
            memberIds: string[];
          }
        >();

        const legacyKeys = legacyStopGroupKeys(catalog.stops);
        const groupKeys = stopGroupKeys(catalog.stops, legacyKeys);
        const physicalStopParentById = new Map<string,string>();
        for (const stop of catalog.stops) if (stop.parentStation) physicalStopParentById.set(stop.id,stop.parentStation);
        for (const stop of catalog.stops) {
          const groupKey = groupKeys.get(stop.id)!;
          const existingGroup = groupedStops.get(groupKey);

          if (existingGroup) {
            existingGroup.memberIds.push(stop.id);
            if (stop.lat !== null) {
              existingGroup.latitudes.push(stop.lat);
            }
            if (stop.lon !== null) {
              existingGroup.longitudes.push(stop.lon);
            }
            continue;
          }

          groupedStops.set(groupKey, {
            name: stop.name,
            latitudes: stop.lat !== null ? [stop.lat] : [],
            longitudes: stop.lon !== null ? [stop.lon] : [],
            memberIds: [stop.id]
          });
        }

        const logicalStopMemberIdsById = new Map<string, string[]>();
        const stops = [...groupedStops.entries()]
          .map(([groupKey, group]) => {
            const logicalStopId = buildLogicalStopId(groupKey);
            logicalStopMemberIdsById.set(logicalStopId, group.memberIds);
            // All former parent and platform group IDs remain valid aliases.
            for (const member of group.memberIds) {
              logicalStopMemberIdsById.set(buildLogicalStopId(legacyKeys.get(member)!), group.memberIds);
              if (!physicalStopParentById.has(member)) {
                logicalStopMemberIdsById.set(buildLogicalStopId(member), group.memberIds);
              }
            }

            const averageLat = average(group.latitudes);
            const averageLon = average(group.longitudes);

            return {
              id: logicalStopId,
              name: group.name,
              ...(averageLat !== null ? { lat: averageLat } : {}),
              ...(averageLon !== null ? { lon: averageLon } : {})
            };
          })
          .sort((left, right) => naturalSort(left.name, right.name));

        return {
          stops,
          ...(text(source?.archiveSha256) ? {archiveSha256:source.archiveSha256} : {}),
          lines: catalog.lines,
          stopById: new Map(physicalStops.map((stop) => [stop.id, stop])),
          lineById: new Map(catalog.lines.map((line) => [line.id, line])),
          logicalStopMemberIdsById,
          physicalStopParentById,
          theoreticalTimetables: catalog.theoreticalTimetables ?? null
        };
      })
      .catch((error: unknown) => {
        if(token===generation)catalogPromise = null;
        throw error;
      });

    return catalogPromise;
  }

  async function searchCatalogStops(query: string): Promise<Stop[]> {
    const { stops } = await loadCatalog();
    const normalizedQuery = normalizeText(query);

    return stops
      .map((stop) => ({
        stop,
        score: scoreStop(stop, normalizedQuery)
      }))
      .filter(({ score }) => score > 0)
      .sort((left, right) => right.score - left.score || naturalSort(left.stop.name, right.stop.name))
      .slice(0, normalizedQuery ? 40 : 60)
      .map(({ stop }) => stop);
  }

  async function getCatalogLinesByStop(stopId: string): Promise<Line[]> {
    const runtime = await loadCatalog();
    const candidateStopIds = resolveStopIds(runtime, stopId);

    return runtime.lines
      .flatMap((line) => {
        const matchingDirections = line.directions.filter((direction) =>
          line.patterns.some(
            (pattern) =>
              pattern.directionId === direction.id &&
              candidateStopIds.some((candidateStopId) => pattern.stopIds.includes(candidateStopId))
          )
        );

        if (matchingDirections.length === 0) {
          return [];
        }

        return [toLineSummary(line, matchingDirections)];
      })
      .sort((left, right) => naturalSort(left.shortName, right.shortName));
  }

  async function getCatalogLineStops(
    lineId: string,
    directionId?: string,
    anchorStopId?: string
  ): Promise<LineStop[]> {
    const runtime = await loadCatalog();
    const line = runtime.lineById.get(lineId);

    if (!line) {
      return [];
    }

    const anchorStopIds = resolveStopIds(runtime, anchorStopId);
    const pattern = getBestPattern(line, directionId, anchorStopIds);

    if (!pattern) {
      return [];
    }

    const displayPattern = truncatePatternAtAnchor(pattern, anchorStopIds);

    if (!displayPattern) return [];
    return displayPattern.stopIds.map((stopId, index) => ({
      stopId,
      stopName: runtime.stopById.get(stopId)?.name ?? stopId,
      sequence: index + 1,
      distanceFromStart: index
    }));
  }

  return {
    invalidate,loadCatalog,
    searchCatalogStops,
    getCatalogLinesByStop,
    getCatalogLineStops
  };
}
