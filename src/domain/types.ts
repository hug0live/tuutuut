import type { VehicleDiagnostic } from "./vehicleDiagnostic";
import type { BoardDiagnostic } from "./boardDiagnostic";

export type Stop = {
  id: string;
  name: string;
  lat?: number;
  lon?: number;
  previousIds?: string[];
  searchAliases?: string[];
  searchHint?: string;
};

export type LineDirection = {
  id: string;
  name: string;
};

export type DirectionOption = {
  key: string;
  name: string;
  lineCount: number;
};

export type Line = {
  id: string;
  shortName: string;
  longName?: string;
  color?: string;
  textColor?: string;
  directions?: LineDirection[];
};

export type WatchSelectionLine = {
  line: Line;
  direction: LineDirection;
};

export type WatchSelection = {
  id: string;
  stop: Stop;
  directionKey: string;
  directionName: string;
  lines: WatchSelectionLine[];
};

export type LineStop = {
  stopId: string;
  stopName: string;
  sequence: number;
  distanceFromStart?: number;
};

export type VehicleStatus = "IN_TRANSIT" | "STOPPED" | "UNKNOWN";

export type VehiclePosition = {
  positionType?: "GPS" | "COMPUTED";
  markerId?: string;
  vehicleId: string;
  lineId: string;
  directionId?: string;
  stopIdPrevious?: string;
  stopIdNext?: string;
  progressBetweenStops?: number;
  approachStops?: LineStop[];
  timestamp: string;
  clockErrorMs?: number;
  expiresAt?: number;
  status?: VehicleStatus;
};

export type VehicleBatch = VehiclePosition[] & {
  lineStops?: LineStop[];
  courseRoutes?: { passage: RealtimePassage; stops: LineStop[] }[];
  vehicleDiagnostic?: VehicleDiagnostic;
};

export type BoardReception = {
  status: "OK" | "PARTIAL" | "ERROR" | "INVALID" | "UNAVAILABLE";
  receivedAt: string | null;
  diagnostics?: BoardDiagnostic[];
};

export type PassageBatch = RealtimePassage[] & { reception?: BoardReception };

export type RealtimePassageStatus = "DUE" | "APPROACHING" | "SCHEDULED";

export type RealtimePassage = {
  vehicleId?: string;
  tripId?: string;
  stopSequence?: number;
  serviceDate?: string;
  expiresAt?: number;
  lineId: string;
  stopId: string;
  directionId?: string;
  expectedAt: string;
  minutesAway: number;
  status: RealtimePassageStatus;
  destination?: string;
  publishedAt?: string;
  plannedAt?: string;
  physicalStopId?: string;
  scheduleMatchUnique?: boolean;
  origin?: boolean;
  approachStops?: LineStop[];
  approachSource?: 'GTFS' | 'BT';
  sourceType?: "REALTIME" | "THEORETICAL" | "BOARD";
  sourceJourney?: { marker: string; networkId: number; lineId: number; networkRef: string; stopRef: string };
};

export type DataSourceMode = "tcl" | "t2c" | "tbm";

export type AdapterSourceInfo = {
  mode: DataSourceMode;
  label: string;
  detail: string;
  realtime: boolean;
};
