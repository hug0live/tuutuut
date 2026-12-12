import type { PositionedVehicle } from "../domain/vehiclePositioning";

type VehicleMarkerProps = {
  vehicle: PositionedVehicle;
  lineColor: string;
  textColor: string;
  scale?: number;
};

export function VehicleMarker({
  vehicle,
  lineColor,
  textColor,
  scale = 1
}: VehicleMarkerProps): JSX.Element {
  return (
    <g
      className="vehicle-marker"
      style={{
        transform: `translate(${vehicle.x}px, ${vehicle.y}px)`
      }}
    >
      <title>{`${vehicle.vehicleId} - ${vehicle.status ?? "UNKNOWN"}`}</title>
      <g transform={scale === 1 ? undefined : `scale(${scale})`}>
        <circle className="vehicle-marker__ring" r="18" fill="#fbf7ef" stroke={lineColor} strokeWidth="5" />
        <circle className="vehicle-marker__core" r="8.5" fill={lineColor} />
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
