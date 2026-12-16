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

export function isVehicleVisible(
  vehicle: VehiclePosition,
  displayedStopIds: Set<string>,
  terminalStopId: string | null,
  nowMs: number
): boolean {
  if (!isVehicleFresh(vehicle, nowMs)) return false;
  if (vehicle.stopIdPrevious === terminalStopId) {
    return vehicle.status === "STOPPED" &&
      (vehicle.progressBetweenStops ?? 0) <= 0.04 &&
      nowMs - Date.parse(vehicle.timestamp) < 6_000;
  }
  return Boolean(
    (vehicle.stopIdPrevious && displayedStopIds.has(vehicle.stopIdPrevious)) ||
    (vehicle.stopIdNext && displayedStopIds.has(vehicle.stopIdNext))
  );
}

export function getVehiclePositionX(vehicle: VehiclePosition, projection: LineProjection): number | null {
  const previousStop = getProjectedStopById(projection.projectedStops, vehicle.stopIdPrevious);
  const nextStop = getProjectedStopById(projection.projectedStops, vehicle.stopIdNext);

  const progress = vehicle.progressBetweenStops;
  if (previousStop && nextStop && progress !== undefined && progress >= 0 && progress <= 1 &&
      nextStop.sequence === previousStop.sequence + 1) {
    return previousStop.x + (nextStop.x - previousStop.x) * progress;
  }

  return null;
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
