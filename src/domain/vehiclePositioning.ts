import { fresh, windowOf, positionBudget } from '../engine/motion'
import { getProjectedStopById, type LineProjection } from "./lineProjection";
import type { LineStop, VehiclePosition } from "./types";

export type PositionedVehicle = VehiclePosition & {
  x: number;
  y: number;
  stackIndex: number;
  groupSize?: number;
};

const BASE_OFFSET_Y = -26;

export function isVehicleFresh(vehicle: VehiclePosition, nowMs: number): boolean {
  return fresh(windowOf(vehicle.timestamp,vehicle.clockErrorMs),nowMs,positionBudget(vehicle.positionType))
    && (vehicle.expiresAt===undefined || nowMs<vehicle.expiresAt);
}

// A shorter service can be the next departure while a longer service is
// already approaching the same platform. Extend a linear diagram only along
// proven course approaches that contain its complete ordered stop sequence.
export function extendApproachForVehicles(stops: LineStop[], vehicles: VehiclePosition[], nowMs: number): LineStop[] {
  if (!stops.length) return stops;
  const isSuffix = (shorter: LineStop[], longer: LineStop[]) => shorter.length <= longer.length &&
    shorter.every((stop, i) => stop.stopId === longer[longer.length - shorter.length + i]?.stopId);
  const extensions = vehicles.flatMap(vehicle => {
    const route = vehicle.approachStops;
    if (!route || route.length <= stops.length || !isVehicleFresh(vehicle, nowMs) ||
        !isSuffix(stops, route) || new Set(route.map(stop => stop.stopId)).size !== route.length) return [];
    const previous = route.findIndex(stop => stop.stopId === vehicle.stopIdPrevious);
    if (previous < 0 || previous >= route.length-stops.length ||
        route[previous+1]?.stopId !== vehicle.stopIdNext) return [];
    return [route];
  });
  // Nested approaches are compatible. With genuinely different branches,
  // retain only the unambiguous common suffix of the maximal approaches.
  const maximal = extensions.filter(route => !extensions.some(other => other.length > route.length && isSuffix(route, other)));
  if (!maximal.length) return stops;
  const common: LineStop[] = [];
  for (const stop of [...maximal[0]!].reverse()) {
    if (!maximal.every(route => route[route.length-1-common.length]?.stopId === stop.stopId)) break;
    common.push(stop);
  }
  return common.reverse().map((stop,i) => ({...stop,sequence:i+1,distanceFromStart:i}));
}

export function vehicleVisibilityIssue(
  vehicle: VehiclePosition, displayedStopIds: Set<string>, terminalStopId: string | null, nowMs: number
): string | undefined {
  if (!isVehicleFresh(vehicle, nowMs)) return "SCHEME_POSITION_EXPIRED";
  if (vehicle.stopIdPrevious === terminalStopId) {
    if (vehicle.status !== "STOPPED" || !((vehicle.progressBetweenStops ?? 0) <= 0.04) ||
        !(nowMs - Date.parse(vehicle.timestamp) < 6_000)) return "SCHEME_PAST_TARGET";
    return;
  }
  if (!(vehicle.stopIdPrevious && displayedStopIds.has(vehicle.stopIdPrevious)) &&
      !(vehicle.stopIdNext && displayedStopIds.has(vehicle.stopIdNext))) return "SCHEME_SEGMENT_NOT_FOUND";
}

export function isVehicleVisible(
  vehicle: VehiclePosition, displayedStopIds: Set<string>, terminalStopId: string | null, nowMs: number
): boolean {
  return vehicleVisibilityIssue(vehicle, displayedStopIds, terminalStopId, nowMs) === undefined;
}

export function projectVehicleOnDiagram(vehicle: VehiclePosition, projection: LineProjection): {x: number; issue?: never} | {x: null; issue: string} {
  const previous = getProjectedStopById(projection.projectedStops, vehicle.stopIdPrevious);
  const next = getProjectedStopById(projection.projectedStops, vehicle.stopIdNext);
  if (!previous || !next) return { x: null, issue: "SCHEME_ENDPOINT_MISSING" };
  if (next.sequence !== previous.sequence + 1) return { x: null, issue: "SCHEME_ENDPOINTS_NOT_ADJACENT" };
  const progress = vehicle.progressBetweenStops;
  if (progress === undefined || !(progress >= 0 && progress <= 1)) return { x: null, issue: "SCHEME_PROGRESS_INVALID" };
  const x = previous.x + (next.x - previous.x) * progress;
  return Number.isFinite(x) ? { x } : { x: null, issue: "SCHEME_COORDINATE_INVALID" };
}

export function getVehiclePositionX(vehicle: VehiclePosition, projection: LineProjection): number | null {
  return projectVehicleOnDiagram(vehicle, projection).x;
}

export function positionVehicles(vehicles: VehiclePosition[], projection: LineProjection): PositionedVehicle[] {
  const rawVehicles = vehicles
    .map((vehicle) => {
      const x = getVehiclePositionX(vehicle, projection);

      if (x === null || !Number.isFinite(x)) {
        return null;
      }

      return {
        ...vehicle,
        x,
        y: projection.lineY + BASE_OFFSET_Y,
        stackIndex: 0
      };
    })
    .filter((vehicle): vehicle is PositionedVehicle => vehicle !== null)
    .sort((left, right) => left.x - right.x);

  const positionedVehicles: PositionedVehicle[] = [];
  for (const vehicle of rawVehicles) {
    const previous = positionedVehicles.at(-1);
    if (previous && previous.x === vehicle.x && previous.lineId === vehicle.lineId &&
        previous.positionType === vehicle.positionType) {
      previous.groupSize = (previous.groupSize ?? 1) + 1;
    } else {
      positionedVehicles.push(vehicle);
    }
  }

  return positionedVehicles;
}
