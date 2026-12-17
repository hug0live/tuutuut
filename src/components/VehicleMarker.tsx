import { positionAgeSeconds } from "../engine/motion";
import type { PositionedVehicle } from "../domain/vehiclePositioning";

type VehicleMarkerProps = {
  vehicle: PositionedVehicle;
  lineColor: string;
  textColor: string;
  nowMs: number;
  scale?: number;
};

export function VehicleMarker({
  vehicle,
  lineColor,
  textColor,
  nowMs,
  scale = 1
}: VehicleMarkerProps): JSX.Element {
  const estimated = vehicle.positionType === "COMPUTED";
  const label = estimated ? "Position estimée par Bus Tracker" : "GPS signalé";
  return (
    <g
      className="vehicle-marker"
      data-position-type={vehicle.positionType ?? "GPS"}
      style={{
        transform: `translate(${vehicle.x}px, ${vehicle.y}px)`
      }}
    >
      <title>{`${vehicle.vehicleId} - ${label} il y a ${positionAgeSeconds(vehicle.timestamp, nowMs)} s`}</title>
      <g className="vehicle-marker__glyph" transform={scale === 1 ? undefined : `scale(${scale})`}>
        {estimated ? (
          <path d="M 0 -21 L 21 0 L 0 21 L -21 0 Z" fill={lineColor} stroke="#ffffff" strokeWidth="3" />
        ) : <>
        <circle className="vehicle-marker__ring" r="18" fill="#ffffff" stroke={lineColor} strokeWidth="5" />
        <circle className="vehicle-marker__core" r="8.5" fill={lineColor} />
        </>}
        {vehicle.groupSize ? (
          <text y="4" textAnchor="middle" fill={textColor} fontSize="12">{vehicle.groupSize}</text>
        ) : <path
          d="M -6 -7 L 4 0 L -6 7"
          fill="none"
          stroke={textColor}
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />}
      </g>
    </g>
  );
}
