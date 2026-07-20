import type { LineStop, Stop } from "../../domain/types";

export type RealtimeProviderRequest = {
  networkId: number;
  line: { id: string; shortName: string };
  directionId?: string;
  lineStops: LineStop[];
  stopById: Map<string, Stop>;
  normalizeLineReference?: (value: string) => string;
};

export type RealtimeProviderPassageRequest = RealtimeProviderRequest & {
  targetStopIds: Set<string>;
  nowMs?: number;
};
