import { estimateArrivals } from "../../domain/arrivalEstimation";
import type { LineStop, RealtimePassage, Stop, VehiclePosition, VehicleStatus } from "../../domain/types";
import type {
  RealtimeProviderPassageRequest,
  RealtimeProviderRequest
} from "./types";

type ProjectedVehicleSegment = {
  stopIdPrevious?: string;
  stopIdNext?: string;
  progressBetweenStops?: number;
  scalar?: number;
};

type CoordinatePoint = {
  lat: number;
  lon: number;
};

type BusTrackerLine = {
  id: number;
  references?: string[];
  number: string;
  girouetteNumber?: string | null;
  color?: string | null;
  textColor?: string | null;
  archivedAt?: string | null;
};

type BusTrackerNetwork = {
  id: number;
  ref: string;
  name: string;
  lines?: BusTrackerLine[];
};

type BusTrackerVehicle = {
  id: number;
  lastSeenAt?: string | null;
  activity?: {
    since?: string | null;
    position?: {
      latitude: number;
      longitude: number;
    };
  };
};

type VehicleDirectionEstimate = {
  inferredDirection: "forward" | "backward" | "unknown";
  status: VehicleStatus;
};

type VehicleDirectionSnapshot = {
  scalar: number;
  inferredDirection: "forward" | "backward" | "unknown";
  timestampMs: number;
  status: VehicleStatus;
};

const busTrackerApiBaseUrl = normalizeBusTrackerApiBaseUrl(import.meta.env.VITE_BUS_TRACKER_PROXY_PATH);
const networkCache = new Map<number, Promise<BusTrackerNetwork>>();
const lineCache = new Map<string, Promise<BusTrackerLine | null>>();
const vehicleCache = new Map<number, { expiresAt: number; pending: Promise<BusTrackerVehicle[]> }>();
const vehicleDirectionSnapshots = new Map<string, VehicleDirectionSnapshot>();
const maxVehicleAgeMs = 5 * 60 * 1000;
const maxVehicleClockSkewMs = 2 * 60 * 1000;

function normalizeBusTrackerApiBaseUrl(value: string | undefined): string {
  const trimmedValue = value?.trim();

  if (!trimmedValue) {
    return "/api/bus-tracker";
  }

  return trimmedValue.startsWith("/") ? trimmedValue : `/${trimmedValue}`;
}

function normalizeIdentifier(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("fr-FR")
    .replace(/[^a-z0-9]+/g, "");
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function getCoordinatePoint(stopById: Map<string, Stop>, stopId: string): CoordinatePoint | null {
  const stop = stopById.get(stopId);

  if (!stop || stop.lat === undefined || stop.lon === undefined ||
      !Number.isFinite(stop.lat) || !Number.isFinite(stop.lon)) {
    return null;
  }

  return {
    lat: stop.lat,
    lon: stop.lon
  };
}

function toCartesian(point: CoordinatePoint, referenceLat: number): { x: number; y: number } {
  const radians = Math.PI / 180;
  const metersPerLatDegree = 111_132;
  const metersPerLonDegree = 111_320 * Math.cos(referenceLat * radians);

  return {
    x: point.lon * metersPerLonDegree,
    y: point.lat * metersPerLatDegree
  };
}

function projectGpsToLine(
  location: CoordinatePoint,
  lineStops: LineStop[],
  stopById: Map<string, Stop>
): ProjectedVehicleSegment | null {
  const referenceLat = location.lat;
  const projectedLocation = toCartesian(location, referenceLat);
  let bestProjection:
    | {
        scalar: number;
        distanceMeters: number;
        stopIdPrevious: string;
        stopIdNext: string;
        progressBetweenStops: number;
      }
    | undefined;

  for (let index = 0; index < lineStops.length - 1; index += 1) {
    const currentStop = lineStops[index];
    const nextStop = lineStops[index + 1];

    if (!currentStop || !nextStop) {
      continue;
    }

    const currentPoint = getCoordinatePoint(stopById, currentStop.stopId);
    const nextPoint = getCoordinatePoint(stopById, nextStop.stopId);

    if (!currentPoint || !nextPoint) {
      continue;
    }

    const a = toCartesian(currentPoint, referenceLat);
    const b = toCartesian(nextPoint, referenceLat);
    const segmentX = b.x - a.x;
    const segmentY = b.y - a.y;
    const segmentLengthSquared = segmentX * segmentX + segmentY * segmentY;

    if (segmentLengthSquared <= 0) {
      continue;
    }

    const rawProgress =
      ((projectedLocation.x - a.x) * segmentX + (projectedLocation.y - a.y) * segmentY) / segmentLengthSquared;
    const progressBetweenStops = clamp(rawProgress, 0, 1);
    const projectionX = a.x + segmentX * progressBetweenStops;
    const projectionY = a.y + segmentY * progressBetweenStops;
    const deltaX = projectedLocation.x - projectionX;
    const deltaY = projectedLocation.y - projectionY;
    const distanceMeters = Math.sqrt(deltaX * deltaX + deltaY * deltaY);

    if (!bestProjection || distanceMeters < bestProjection.distanceMeters) {
      bestProjection = {
        scalar: index + progressBetweenStops,
        distanceMeters,
        stopIdPrevious: currentStop.stopId,
        stopIdNext: nextStop.stopId,
        progressBetweenStops
      };
    }
  }

  if (!bestProjection || bestProjection.distanceMeters > 450) {
    return null;
  }

  return {
    stopIdPrevious: bestProjection.stopIdPrevious,
    stopIdNext: bestProjection.stopIdNext,
    progressBetweenStops: bestProjection.progressBetweenStops,
    scalar: bestProjection.scalar
  };
}

function pruneVehicleDirectionSnapshots(nowMs: number): void {
  for (const [snapshotKey, snapshot] of vehicleDirectionSnapshots.entries()) {
    if (nowMs - snapshot.timestampMs > 20 * 60 * 1000) {
      vehicleDirectionSnapshots.delete(snapshotKey);
    }
  }
}

function estimateVehicleDirection(snapshotKey: string, scalar: number, timestamp: string): VehicleDirectionEstimate {
  const nowMs = Number.isFinite(Date.parse(timestamp)) ? Date.parse(timestamp) : Date.now();
  const previousSnapshot = vehicleDirectionSnapshots.get(snapshotKey);

  if (previousSnapshot && nowMs <= previousSnapshot.timestampMs) {
    return previousSnapshot;
  }
  let inferredDirection: VehicleDirectionSnapshot["inferredDirection"] = previousSnapshot?.inferredDirection ?? "unknown";
  let status: VehicleStatus = previousSnapshot ? "STOPPED" : "UNKNOWN";

  if (previousSnapshot) {
    const delta = scalar - previousSnapshot.scalar;

    if (Math.abs(delta) >= 0.04) {
      inferredDirection = delta > 0 ? "forward" : "backward";
      status = "IN_TRANSIT";
    } else if (previousSnapshot.inferredDirection !== "unknown") {
      inferredDirection = previousSnapshot.inferredDirection;
    }
  }

  vehicleDirectionSnapshots.set(snapshotKey, {
    scalar,
    inferredDirection,
    timestampMs: nowMs,
    status
  });

  return {
    inferredDirection,
    status
  };
}

async function fetchBusTrackerJson<T>(path: string): Promise<T> {
  const response = await fetch(`${busTrackerApiBaseUrl}/${path}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
    headers: {
      Accept: "application/json"
    }
  });

  if (!response.ok) {
    throw new Error(`API Bus Tracker indisponible (${response.status}) sur ${path}.`);
  }

  return (await response.json()) as T;
}

function loadBusTrackerNetwork(networkId: number): Promise<BusTrackerNetwork> {
  const cachedValue = networkCache.get(networkId);

  if (cachedValue) {
    return cachedValue;
  }

  const pendingValue = fetchBusTrackerJson<BusTrackerNetwork>(`networks/${networkId}?withDetails=true`).catch((error) => {
    networkCache.delete(networkId);
    throw error;
  });
  networkCache.set(networkId, pendingValue);
  return pendingValue;
}

function busTrackerLineMatchesCatalogLine(
  candidate: BusTrackerLine,
  line: RealtimeProviderRequest["line"],
  normalizeLineReference: (value: string) => string
): boolean {
  const normalizedShortName = normalizeIdentifier(line.shortName);
  const normalizedLineId = normalizeIdentifier(line.id);
  const candidateNumbers = [candidate.number, candidate.girouetteNumber]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .map((value) => normalizeIdentifier(value));
  const candidateRefs = (candidate.references ?? []).map(normalizeLineReference);

  return (
    candidateNumbers.includes(normalizedShortName) ||
    candidateNumbers.includes(normalizedLineId) ||
    candidateRefs.includes(normalizedShortName) ||
    candidateRefs.includes(normalizedLineId)
  );
}

async function resolveBusTrackerLine(request: RealtimeProviderRequest): Promise<BusTrackerLine | null> {
  const cacheKey = `${request.networkId}:${request.line.id}`;
  const cachedValue = lineCache.get(cacheKey);

  if (cachedValue) {
    return cachedValue;
  }

  const normalizeLineReference = request.normalizeLineReference ?? normalizeIdentifier;
  const pendingValue = loadBusTrackerNetwork(request.networkId).then((network) => {
    const matchedLine = network.lines?.find((candidateLine) =>
      !candidateLine.archivedAt && busTrackerLineMatchesCatalogLine(candidateLine, request.line, normalizeLineReference)
    );
    return matchedLine ?? null;
  }).catch((error) => {
    lineCache.delete(cacheKey);
    throw error;
  });

  lineCache.set(cacheKey, pendingValue);
  return pendingValue;
}

function buildVehicleFromBusTrackerVehicle(vehicle: BusTrackerVehicle, request: RealtimeProviderRequest, routeKey: string): VehiclePosition | null {
  const position = vehicle.activity?.position;

  if (!position || !Number.isFinite(position.latitude) || !Number.isFinite(position.longitude) ||
      Math.abs(position.latitude) > 90 || Math.abs(position.longitude) > 180) {
    return null;
  }

  const projectedSegment = projectGpsToLine(
    {
      lat: position.latitude,
      lon: position.longitude
    },
    request.lineStops,
    request.stopById
  );

  if (!projectedSegment || projectedSegment.scalar === undefined) {
    return null;
  }

  const timestamp = vehicle.lastSeenAt ?? vehicle.activity?.since;
  const timestampMs = timestamp ? Date.parse(timestamp) : Number.NaN;

  if (!timestamp || !Number.isFinite(timestampMs)) {
    return null;
  }

  const nowMs = Date.now();

  if (nowMs - timestampMs > maxVehicleAgeMs || timestampMs - nowMs > maxVehicleClockSkewMs) {
    return null;
  }

  const snapshotKey = `${routeKey}:${vehicle.id}`;
  if (timestampMs < (vehicleDirectionSnapshots.get(snapshotKey)?.timestampMs ?? 0)) return null;
  const estimate = estimateVehicleDirection(snapshotKey, projectedSegment.scalar, timestamp);

  if (estimate.inferredDirection === "backward") {
    return null;
  }

  return {
    vehicleId: String(vehicle.id),
    lineId: request.line.id,
    ...(request.directionId ? { directionId: request.directionId } : {}),
    ...(projectedSegment.stopIdPrevious ? { stopIdPrevious: projectedSegment.stopIdPrevious } : {}),
    ...(projectedSegment.stopIdNext ? { stopIdNext: projectedSegment.stopIdNext } : {}),
    ...(projectedSegment.progressBetweenStops !== undefined
      ? { progressBetweenStops: clamp(projectedSegment.progressBetweenStops, 0, 1) }
      : {}),
    timestamp,
    status: estimate.status
  };
}

function buildRealtimePassageFromVehicle(
  vehicle: VehiclePosition,
  lineStops: LineStop[],
  targetStopIds: Set<string>,
  nowMs: number
): RealtimePassage | null {
  const previousIndex = lineStops.findIndex((stop) => stop.stopId === vehicle.stopIdPrevious);
  const targetIndex = lineStops.findIndex((stop, index) => index >= Math.max(0, previousIndex) && targetStopIds.has(stop.stopId));
  if (targetIndex < 0) return null;
  const arrival = estimateArrivals(lineStops.slice(0, targetIndex + 1), [vehicle], nowMs)[0];
  if (!arrival) return null;
  return {
    ...arrival,
    stopId: lineStops[targetIndex]!.stopId,
    ...(vehicle.directionId ? { directionId: vehicle.directionId } : {})
  };
}

export const busTrackerProvider = {
  async getVehicles(request: RealtimeProviderRequest): Promise<VehiclePosition[]> {
    const busTrackerLine = await resolveBusTrackerLine(request);

    if (!busTrackerLine) {
      throw new Error(`Ligne ${request.line.shortName} introuvable dans Bus Tracker.`);
    }

    let cached = vehicleCache.get(busTrackerLine.id);
    if (!cached || cached.expiresAt <= Date.now()) {
      const entry = {
        expiresAt: Number.POSITIVE_INFINITY,
        pending: fetchBusTrackerJson<BusTrackerVehicle[]>(`lines/${busTrackerLine.id}/online-vehicles`)
          .then((vehicles) => {
            if (!Array.isArray(vehicles)) throw new Error("Réponse Bus Tracker invalide.");
            entry.expiresAt = Date.now() + 5_000;
            return vehicles;
          }).catch((error) => {
            vehicleCache.delete(busTrackerLine.id);
            throw error;
          })
      };
      vehicleCache.set(busTrackerLine.id, entry);
      cached = entry;
    }
    const vehicles = await cached.pending;
    pruneVehicleDirectionSnapshots(Date.now());
    const routeKey = `${request.networkId}:${request.line.id}:${request.directionId ?? ""}:${request.lineStops.map((stop) => stop.stopId).join(",")}`;
    return vehicles
      .filter((vehicle) => vehicle && Number.isFinite(vehicle.id))
      .map((vehicle) => buildVehicleFromBusTrackerVehicle(vehicle, request, routeKey))
      .filter((vehicle): vehicle is VehiclePosition => vehicle !== null);
  },

  async getPassages(request: RealtimeProviderPassageRequest, vehicles: VehiclePosition[]): Promise<RealtimePassage[]> {
    const nowMs = request.nowMs ?? Date.now();

    return vehicles
      .map((vehicle) => buildRealtimePassageFromVehicle(vehicle, request.lineStops, request.targetStopIds, nowMs))
      .filter((passage): passage is RealtimePassage => passage !== null);
  }
};
