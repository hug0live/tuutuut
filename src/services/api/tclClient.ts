import type {
  AdapterSourceInfo,
  Line,
  LineStop,
  RealtimePassage,
  Stop,
  VehiclePosition
} from "../../domain/types";

export type RealtimePassageRequest = {
  lineId: string;
  directionId?: string;
  directionName?: string;
  anchorStopId?: string;
  vehicles?: VehiclePosition[];
};

export interface TransportAdapter {
  readonly source: AdapterSourceInfo;
  searchStops(query: string): Promise<Stop[]>;
  getLinesByStop(stopId: string): Promise<Line[]>;
  getLineStops(lineId: string, directionId?: string, anchorStopId?: string): Promise<LineStop[]>;
  getRealtimeVehicles(lineId: string, directionId?: string, anchorStopId?: string): Promise<VehiclePosition[]>;
  getRealtimePassages(stopId: string, requests?: RealtimePassageRequest[]): Promise<RealtimePassage[]>;
}
