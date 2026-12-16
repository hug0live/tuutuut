import type { ProjectedStop } from "../domain/lineProjection";

type StopMarkerProps = {
  stop: ProjectedStop;
  lineY: number;
  isSelected: boolean;
  showLabel?: boolean;
  mobileLabel?: boolean;
};

function wrapStopName(name: string): string[] {
  const lines: string[] = [];
  for (const word of name.split(/\s+/)) {
    const last = lines.at(-1);
    if (last && last.length + word.length + 1 <= 19) {
      lines[lines.length - 1] = `${last} ${word}`;
    } else {
      lines.push(word);
    }
  }
  return lines;
}

export function StopMarker({ stop, lineY, isSelected, showLabel = true, mobileLabel = true }: StopMarkerProps): JSX.Element {
  const labelY = lineY + 46;
  const labelRotation = -32;
  const labelAnchor = stop.ratio < 0.08 ? "start" : stop.ratio > 0.92 ? "end" : "middle";

  return (
    <g className={`stop-marker${isSelected ? " stop-marker--selected" : ""}`}>
      <title>{stop.stopName}</title>
      <line
        className="stop-marker__tick"
        x1={stop.x}
        y1={lineY - 16}
        x2={stop.x}
        y2={lineY + 16}
      />
      <circle className="stop-marker__node" cx={stop.x} cy={lineY} r={isSelected ? 7 : 5} />
      {showLabel ? (
        <text
          className={`stop-marker__label${mobileLabel ? "" : " stop-marker__label--desktop"}`}
          x={stop.x}
          y={labelY}
          textAnchor={labelAnchor}
          transform={`rotate(${labelRotation} ${stop.x} ${labelY})`}
        >
          {wrapStopName(stop.stopName).map((text, index) => (
            <tspan key={index} x={stop.x} dy={index === 0 ? 0 : "1.1em"}>{text}</tspan>
          ))}
        </text>
      ) : null}
    </g>
  );
}
