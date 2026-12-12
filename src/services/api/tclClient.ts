import type {
  AdapterSourceInfo,
  Line,
  LineStop,
  RealtimePassage,
  PassageBatch,
  Stop,
  VehiclePosition
} from "../../domain/types";

export type RealtimePassageRequest = {
  lineId: string;
  directionId?: string;
  directionName?: string;
  anchorStopId?: string;
  mode?: "arrivals"|"departures";
  vehicles?: VehiclePosition[];
};

export interface TransportAdapter {
  watchBoard?(route:string,stop:string,direction:string,notify:(rows:RealtimePassage[])=>void,signal:AbortSignal):Promise<void>;
  invalidate():void;
  readonly source: AdapterSourceInfo;
  searchStops(query: string): Promise<Stop[]>;
  getLinesByStop(stopId: string): Promise<Line[]>;
  getLineStops(lineId: string, directionId?: string, anchorStopId?: string): Promise<LineStop[]>;
  getRealtimeVehicles(lineId: string, directionId?: string, anchorStopId?: string,signal?:AbortSignal,scope?: object,passages?:RealtimePassage[]): Promise<VehiclePosition[] & {lineStops?: LineStop[]; courseRoutes?: {passage: RealtimePassage; stops: LineStop[]}[]}>;
  getRealtimePassages(stopId: string, requests?: RealtimePassageRequest[], signal?: AbortSignal, selectedRoutes?: string[]): Promise<PassageBatch>;
}
