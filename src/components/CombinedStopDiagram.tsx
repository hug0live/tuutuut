import type { VehicleCheck } from "../domain/vehicleDiagnostic";
import { positionAgeSeconds } from "../engine/motion";
import { useLayoutEffect, useMemo, useRef } from "react";
import { useLineData, LineSubscription, boardReceptionErrors, type LoadedLine } from "../hooks/useLineData";
import type { EstimatedArrival } from "../domain/arrivalEstimation";
import { projectLineStops } from "../domain/lineProjection";
import { reconcilePassages } from "../domain/reconcilePassages";
import { vehicleVisibilityIssue, projectVehicleOnDiagram, positionVehicles, extendApproachForVehicles } from "../domain/vehiclePositioning";
import type { LineStop, RealtimePassage, VehiclePosition, WatchSelection } from "../domain/types";
import { useAppStore } from "../store/useAppStore";
import { ErrorState } from "./ErrorState";
import { LoadingState } from "./LoadingState";
import { NextArrivalCard } from "./NextArrivalCard";
import { BoardDiagnostics } from "./BoardDiagnostics";
import { StopMarker } from "./StopMarker";
import { VehicleMarker } from "./VehicleMarker";
import { revealMobileVehicle } from "./revealMobileVehicle";

type CombinedStopDiagramProps = {
  selection: WatchSelection;
};

type CombinedVehicleStyle = {
  lineColor: string;
  textColor: string;
};

type CombinedNextArrival = EstimatedArrival & {
  lineShortName: string;
  lineColor: string;
  textColor: string;
};

const DESKTOP_STOP_LABEL_MIN_GAP = 86;
const MOBILE_STOP_LABEL_MIN_GAP = 150;

function formatTime(timestamp: string | null): string {
  if (!timestamp) {
    return "En attente";
  }

  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  }).format(new Date(timestamp));
}

function getVisibleStopLabelIds(
  stops: Array<{ stopId: string; stopName: string; x: number }>,
  minGap: number,
  selectedStopId: string | null
): Set<string> {
  if (stops.length <= 2) {
    return new Set(stops.map((stop) => stop.stopId));
  }

  const firstStop = stops[0];
  const lastStop = stops[stops.length - 1];
  const selectedStop = stops.find((stop) => stop.stopId === selectedStopId);
  const usableWidth = Math.max(1, (lastStop?.x ?? 0) - (firstStop?.x ?? 0));
  const averageGap = usableWidth / Math.max(1, stops.length - 1);
  const labelInterval = Math.max(1, Math.ceil(minGap / averageGap));
  const protectedIds = new Set<string>();
  const candidateIds = new Set<string>();

  if (firstStop) {
    protectedIds.add(firstStop.stopId);
    candidateIds.add(firstStop.stopId);
  }

  if (lastStop) {
    protectedIds.add(lastStop.stopId);
    candidateIds.add(lastStop.stopId);
  }

  if (selectedStop) {
    protectedIds.add(selectedStop.stopId);
    candidateIds.add(selectedStop.stopId);
  }

  stops.forEach((stop, index) => {
    if (index % labelInterval === 0) {
      candidateIds.add(stop.stopId);
    }
  });

  const visibleStops: Array<{ stopId: string; x: number }> = [];

  stops.forEach((stop) => {
    if (!candidateIds.has(stop.stopId)) {
      return;
    }

    const nearestProtectedStop = visibleStops.find(
      (visibleStop) => protectedIds.has(visibleStop.stopId) && Math.abs(visibleStop.x - stop.x) < minGap
    );

    if (nearestProtectedStop && !protectedIds.has(stop.stopId)) {
      return;
    }

    const nearestVisibleIndex = visibleStops.findIndex((visibleStop) => Math.abs(visibleStop.x - stop.x) < minGap);

    if (nearestVisibleIndex >= 0) {
      if (protectedIds.has(stop.stopId) && !protectedIds.has(visibleStops[nearestVisibleIndex]?.stopId ?? "")) {
        visibleStops.splice(nearestVisibleIndex, 1, { stopId: stop.stopId, x: stop.x });
      }

      return;
    }

    visibleStops.push({ stopId: stop.stopId, x: stop.x });
  });

  return new Set(visibleStops.map((stop) => stop.stopId));
}

// Un schéma commun suppose une même succession de quais, sans boucle.
function buildCanonicalStops(lines: LoadedLine[]): LineStop[] {
  const stops = lines[0]?.lineStops ?? [];
  if (new Set(stops.map(stop => stop.stopId)).size !== stops.length) return [];
  const common: LineStop[] = [];
  for (const stop of [...stops].reverse()) {
    if (!lines.every(({lineStops}) => lineStops[lineStops.length-1-common.length]?.stopId === stop.stopId)) break;
    if (common.some(s=>s.stopId === stop.stopId)) break;
    common.push(stop);
  }
  return common.reverse().map((stop,i)=>({...stop, sequence:i+1,distanceFromStart:i}));
}

function toEstimatedArrival(passage: RealtimePassage, nowMs: number): EstimatedArrival | null {
  const expectedAtMs = Date.parse(passage.expectedAt);

  if (!Number.isFinite(expectedAtMs) || expectedAtMs <= nowMs || (passage.expiresAt !== undefined && passage.expiresAt <= nowMs)) {
    return null;
  }

  const secondsAway = Math.max(0, Math.round((expectedAtMs - nowMs) / 1000));

  return {
    ...(passage.destination ? {destination:passage.destination} : {}),
    ...(passage.publishedAt ? {publishedAt: passage.publishedAt} : {}),
    ...(passage.plannedAt ? {plannedAt: passage.plannedAt} : {}),
    ...(passage.vehicleId ? {vehicleId: passage.vehicleId} : {}),
    lineId: passage.lineId,
    ...(passage.tripId ? {tripId: passage.tripId} : {}),
    ...(passage.serviceDate ? {serviceDate:passage.serviceDate} : {}),
    ...(passage.stopSequence!==undefined ? {stopSequence:passage.stopSequence} : {}),
    secondsAway,
    minutesAway: Math.max(0, Math.round(secondsAway / 60)),
    expectedAt: new Date(expectedAtMs).toISOString(),
    status: passage.status,
    ...(passage.sourceType ? { sourceType: passage.sourceType } : {})
  };
}

function dedupeRealtimeArrivals(arrivals: CombinedNextArrival[]): CombinedNextArrival[] {
  const seen = new Set<string>();
  return arrivals.filter(row=>{
    if(row.sourceType!=="REALTIME" || !row.tripId) return true;
    const key=JSON.stringify([row.lineId,row.tripId,row.serviceDate,row.stopSequence,row.expectedAt]);
    if(seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function CombinedStopDiagram({ selection }: CombinedStopDiagramProps): JSX.Element {
  const { selectedCity } = useAppStore();
  const diagramFrame = useRef<HTMLDivElement>(null);
  const lastAutoScroll = useRef(0);
  const { state, publish, nowMs } = useLineData(selection);
  const upcoming = useMemo(() => reconcilePassages(state.passages, nowMs), [state.passages, nowMs]);
  const nextByLine = selection.lines.map(({line,direction}) => upcoming.find(p =>
    p.lineId === line.id && p.directionId === direction.id));
  const displayedLines = state.lines.map(row => {
    const next = upcoming.find(p=>p.lineId===row.line.id && p.directionId===row.direction.id);
    const stops = next?.approachStops ?? row.lineStops;
    const vehicles = row.vehicles.filter(vehicle => vehicle.lineId === row.line.id &&
      vehicle.directionId === row.direction.id && vehicle.markerId && vehicle.expiresAt !== undefined);
    const lineStops = extendApproachForVehicles(stops,vehicles,nowMs);
    return {...row, lineStops, extended:lineStops.length > stops.length};
  });
  const displayedCanonicalStops = buildCanonicalStops(displayedLines);
  const extended = displayedLines.some(row => row.extended);
  const itineraryLabel = nextByLine.length===1 && nextByLine[0]?.approachSource
    ? (extended ? 'Approche des véhicules localisés' : nextByLine[0].approachSource==='BT' ? 'Itinéraire de la course annoncée' : 'Itinéraire du prochain départ · GTFS') : null;
  const terminalCanonicalKey = displayedCanonicalStops.at(-1)?.stopId ?? null;
  const receipt = state.lines.map(row=>{
    const r = row.reception;
    const time = r?.receivedAt ?? row.updatedAt;
    const prefix = row.line.shortName+" · ";
    if (!r) return prefix+(time ? formatTime(time) : "indisponible");
    if (r.status==="OK") return prefix+formatTime(time);
    const status = r.status==="ERROR" ? "erreur de connexion" : r.status==="PARTIAL" ? "partielle"
      : r.status==="INVALID" ? "données non exploitables" : "tableau indisponible";
    return prefix+status+(time ? " · dernière réception "+formatTime(time) : "");
  }).join(" / ");
  // The reception badge already describes errors from the departure board.
  const notices = state.lines.flatMap(row => {
    const status = row.reception?.status;
    const boardError = status && status !== "OK" ? boardReceptionErrors[status] : null;
    const details = row.error?.split(" · ").filter(message => message !== boardError);
    return details?.length ? [`${row.line.shortName} · ${details.join(" · ")}`] : [];
  }).join(" / ");
  const projection = useMemo(() => projectLineStops(displayedCanonicalStops), [displayedCanonicalStops]);

  const lineBadges = useMemo(
    () =>
      selection.lines.map((selectionLine) => ({
        key: selectionLine.line.id,
        shortName: selectionLine.line.shortName,
        color: selectionLine.line.color ?? "#0b7a75",
        textColor: selectionLine.line.textColor ?? "#ffffff"
      })),
    [selection.lines]
  );

  const { positionedVehicles, schemeChecks } = useMemo(() => {
    const schemeChecks = new Map<string, VehicleCheck[]>();
    const note = (vehicle: VehiclePosition, code: string) => {
      const checks = schemeChecks.get(vehicle.lineId) ?? [];
      checks.push({ code, details: { vehicleId: vehicle.vehicleId, marker: vehicle.markerId,
        previous: vehicle.stopIdPrevious, next: vehicle.stopIdNext, target: terminalCanonicalKey,
        recordedAt: vehicle.timestamp, expiresAt: vehicle.expiresAt, progress: vehicle.progressBetweenStops } });
      schemeChecks.set(vehicle.lineId, checks);
    };
    const vehicleStyleById = new Map<string, CombinedVehicleStyle>();
    const displayedStopIds = new Set(displayedCanonicalStops.map((stop) => stop.stopId));
    // Vérifier les identités réseau avant de préfixer les clés de rendu par ligne.
    const identities = new Set<string>();
    const conflicts = new Set<string>();
    const candidates = state.lines.flatMap((selectionLine) =>
      selectionLine.vehicles.filter(vehicle => {
        const issue = vehicle.lineId !== selectionLine.line.id || vehicle.directionId !== selectionLine.direction.id ||
          !vehicle.markerId || vehicle.expiresAt === undefined
          ? "SCHEME_IDENTITY_MISMATCH"
          : vehicleVisibilityIssue(vehicle, displayedStopIds, terminalCanonicalKey, nowMs);
        if (issue) note(vehicle, issue);
        return !issue;
      }).map(vehicle => ({ vehicle, selectionLine }))
    );
    for (const { vehicle } of candidates) {
      for (const key of ["vehicle:" + vehicle.vehicleId, "marker:" + vehicle.markerId]) {
        if (identities.has(key)) conflicts.add(key);
        identities.add(key);
      }
    }
    const mergedVehicles = candidates.flatMap(({ vehicle, selectionLine }) => {
      if (conflicts.has("vehicle:" + vehicle.vehicleId) || conflicts.has("marker:" + vehicle.markerId)) {
        note(vehicle, "SCHEME_DUPLICATE_IDENTITY");
        return [];
      }
      const result = projectVehicleOnDiagram(vehicle, projection);
      note(vehicle, result.issue ?? "SCHEME_POSITIONED");
      if (result.x === null) return [];
      const lineColor = selectionLine.line.color ?? "#0b7a75";
      const textColor = selectionLine.line.textColor ?? "#ffffff";

      const renderVehicleId = `${selectionLine.line.id}:${vehicle.vehicleId}`;
      vehicleStyleById.set(renderVehicleId, { lineColor, textColor });
      return [{ ...vehicle, vehicleId: renderVehicleId }];
    });

    const positionedVehicles = positionVehicles(mergedVehicles, projection).map((vehicle) => ({
      ...vehicle,
      lineColor: vehicleStyleById.get(vehicle.vehicleId)?.lineColor ?? "#0b7a75",
      textColor: vehicleStyleById.get(vehicle.vehicleId)?.textColor ?? "#ffffff"
    }));
    return { positionedVehicles, schemeChecks };
  }, [displayedCanonicalStops, nowMs, projection, state.lines, terminalCanonicalKey]);
  const ages = (estimated: boolean) => [...new Set(positionedVehicles
    .filter(v => (v.positionType === "COMPUTED") === estimated)
    .map(v => positionAgeSeconds(v.timestamp, nowMs)))];
  const measures = ages(false);
  const estimates = ages(true);
  const desktopStopLabelIds = useMemo(
    () => getVisibleStopLabelIds(projection.projectedStops, DESKTOP_STOP_LABEL_MIN_GAP, terminalCanonicalKey),
    [projection.projectedStops, terminalCanonicalKey]
  );
  const mobileStopLabelIds = useMemo(
    () => getVisibleStopLabelIds(projection.projectedStops, MOBILE_STOP_LABEL_MIN_GAP, terminalCanonicalKey),
    [projection.projectedStops, terminalCanonicalKey]
  );

  const arrivalCandidates = useMemo<CombinedNextArrival[]>(() => {
    const arrivalsFromPassages = dedupeRealtimeArrivals(
        reconcilePassages(state.passages, nowMs)
          .flatMap((passage) => {
            const selectionLine = selection.lines.find(
              (candidate) =>
                candidate.line.id === passage.lineId &&
                (!passage.directionId || candidate.direction.id === passage.directionId)
            );

            if (!selectionLine) {
              return [];
            }

            const estimatedArrival = toEstimatedArrival(passage, nowMs);

            if (!estimatedArrival) {
              return [];
            }

            return [
              {
                ...estimatedArrival,
                lineShortName: selectionLine.line.shortName,
                lineColor: selectionLine.line.color ?? "#0b7a75",
                textColor: selectionLine.line.textColor ?? "#ffffff"
              }
            ];
          })
          .sort((left, right) => left.secondsAway - right.secondsAway)
    );
    return arrivalsFromPassages;
  }, [nowMs, selection.lines, state.lines, state.passages]);
  // After exact reconciliation, the two cards follow chronological order,
  // regardless of the source of each departure.
  const nextArrival = arrivalCandidates[0] ?? null;
  const followingArrival = arrivalCandidates[1] ?? null;
  const waitingForRoute = state.loading && state.lines.length === 0;
  const routeUnavailable = !!state.error && state.lines.length === 0;
  const hasTrack = !waitingForRoute && !routeUnavailable && displayedCanonicalStops.length > 1;
  // One stop on the diagram alone does not establish a departure terminus.
  const departureTerminus = displayedCanonicalStops.length <= 1 && nextByLine.length > 0 &&
    nextByLine.every(p => p?.origin === true);
  useLayoutEffect(() => {
    const frame = diagramFrame.current;
    if (!frame) {
      lastAutoScroll.current = 0;
      return;
    }

    const reveal = () => {
      lastAutoScroll.current = revealMobileVehicle(frame, lastAutoScroll.current);
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [positionedVehicles, hasTrack]);
  const terminusPositionLabel = nextByLine.some(p => p?.sourceJourney)
    ? 'Position du véhicule indisponible' : 'Véhicule non localisé';

  const receiptStatus = state.lines.length > 0 && state.lines.every(row => row.reception?.status === "OK")
    ? "ok"
    : state.lines.some(row => row.reception && row.reception.status !== "OK") || state.error
      ? "attention"
      : "pending";

  return (
    <article className="card stop-board">
      {selection.lines.map(item => (
        <LineSubscription key={item.line.id} item={item} selection={selection} publish={publish} />
      ))}
      <header className="stop-board__header">
        <div className="stop-board__identity">
          <div className="stop-board__lines" aria-label="Lignes suivies">
            {lineBadges.map(badge => (
              <span className="line-badge" key={badge.key} style={{ background: badge.color, color: badge.textColor }}>
                {badge.shortName}
              </span>
            ))}
          </div>
          <div>
            <h2>{selection.stop.name}</h2>
            <p className="direction-caption">Vers {selection.directionName}</p>
          </div>
        </div>
        {receipt ? <p className="receipt" data-status={receiptStatus}>Réception {receipt}</p> : null}
      </header>

      <BoardDiagnostics stopId={selection.stop.id} lines={state.lines} schemeChecks={schemeChecks} />
      {notices && !routeUnavailable ? <div className="inline-warning" role="status">{notices}</div> : null}
      <div className="stop-board__body">
        <div className="departure-board" aria-label="Prochains départs">
          {[nextArrival, followingArrival].map((arrival, index) => (
            <NextArrivalCard
              key={index}
              title={index === 0 ? "Prochain départ" : "Départ suivant"}
              arrival={arrival}
              loading={state.loading}
              error={state.error}
              badge={arrival ? { label: arrival.lineShortName, color: arrival.lineColor, textColor: arrival.textColor } : null}
              {...(index === 1 ? {
                loadingMessage: "Recherche du départ suivant…",
                emptyMessage: "Aucun autre horaire disponible pour cet arrêt.",
                unavailableMessage: "Temps réel indisponible pour le départ suivant."
              } : {})}
            />
          ))}
        </div>

        <section className="route-panel" aria-label="Schéma de ligne">
          <div className="route-panel__header">
            <div>
              <h3>Schéma de ligne</h3>
              {itineraryLabel && hasTrack ? <p>{itineraryLabel}</p> : null}
            </div>
            {hasTrack && displayedCanonicalStops.length > 4 ? (
              <span className="route-panel__scroll-hint">Défiler horizontalement ↔</span>
            ) : null}
          </div>

          {waitingForRoute ? <LoadingState title="Chargement du schéma" message="Récupération des arrêts et des positions…" />
          : routeUnavailable ? <ErrorState title="Schéma indisponible" message={notices || "Le schéma ne peut pas être chargé."} />
          : departureTerminus ? <p className="route-panel__message"><strong>Terminus de départ</strong> · {terminusPositionLabel}</p>
          : !hasTrack ? <p className="route-panel__message">Itinéraire en amont non établi.</p>
          : <>
            <div
              className="line-diagram__svg-frame"
              ref={diagramFrame}
              tabIndex={displayedCanonicalStops.length > 4 ? 0 : undefined}
              role="region"
              aria-label={`Arrêts vers ${selection.stop.name}`}
            >
              <svg
                className="line-diagram__svg"
                data-compact={displayedCanonicalStops.length <= 4}
                viewBox={`0 32 ${projection.width} ${projection.height + 20}`}
                role="img"
              >
                <title>{`Schéma vers ${selection.stop.name} · ${selection.directionName}`}</title>
                <desc>{`Arrêts du réseau ${selectedCity?.networkLabel}. ${positionedVehicles.length} marqueur(s) de véhicule.`}</desc>
                <line className="diagram-rail"
                  x1={projection.padding} y1={projection.lineY}
                  x2={projection.width - projection.padding} y2={projection.lineY} />
                {projection.projectedStops.map(stop => (
                  <StopMarker
                    key={stop.stopId}
                    stop={stop}
                    lineY={projection.lineY}
                    isSelected={stop.stopId === terminalCanonicalKey}
                    showLabel={desktopStopLabelIds.has(stop.stopId) || mobileStopLabelIds.has(stop.stopId)}
                    mobileLabel={mobileStopLabelIds.has(stop.stopId)}
                  />
                ))}
                {positionedVehicles.map(vehicle => (
                  <VehicleMarker key={vehicle.vehicleId} vehicle={vehicle} nowMs={nowMs}
                    lineColor={vehicle.lineColor} textColor={vehicle.textColor} />
                ))}
              </svg>
            </div>
            {!positionedVehicles.length ? <p className="route-panel__message">Aucune position vérifiée.</p> : null}
            <ul className="route-legend" aria-label="Légende des positions">
              <li><span className="route-legend__gps" aria-hidden="true" /> GPS{measures.length ? ` · ${measures.join(" s / ")} s` : ""}</li>
              <li><span className="route-legend__computed" aria-hidden="true" /> Position estimée par Bus Tracker{estimates.length ? ` · ${estimates.join(" s / ")} s` : ""}</li>
            </ul>
          </>}
        </section>
      </div>
    </article>
  );
}
