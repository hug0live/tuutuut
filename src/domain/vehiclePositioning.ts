import { fresh, windowOf, positionBudget } from '../engine/motion'
import { getProjectedStopById, type LineProjection } from "./lineProjection";
import type { VehiclePosition } from "./types";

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
