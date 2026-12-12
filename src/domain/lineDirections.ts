import type { DirectionOption, Line, LineDirection } from "./types";
export function getLineDirections(line: Line): LineDirection[] {
  return line.directions?.filter(d=>d.name.trim() && d.id.trim()) ?? [];
}

export function getDirectionKey(direction: LineDirection): string {
  return direction.name;
}

export function findLineDirection(line: Line, directionKey: string | null): LineDirection | null {
  if (!directionKey) {
    return null;
  }

  const candidates = getLineDirections(line).filter(direction => getDirectionKey(direction) === directionKey);
  return candidates.length === 1 ? candidates[0]! : null;
}

export function getDirectionOptions(lines: Line[]): DirectionOption[] {
  const directionMap = new Map<string, DirectionOption>();

  lines.forEach((line) => {
    getLineDirections(line).forEach((direction) => {
      const key = getDirectionKey(direction);
      if (!findLineDirection(line, key)) return;
      const existingDirection = directionMap.get(key);

      if (existingDirection) {
        directionMap.set(key, {
          ...existingDirection,
          lineCount: existingDirection.lineCount + 1
        });
        return;
      }

      directionMap.set(key, {
        key,
        name: direction.name,
        lineCount: 1
      });
    });
  });

  return [...directionMap.values()].sort((left, right) =>
    left.name.localeCompare(right.name, "fr", { sensitivity: "base" })
  );
}
