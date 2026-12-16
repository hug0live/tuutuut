import { useLayoutEffect, useMemo, useRef } from "react";
import { useLineData, LineSubscription, type LoadedLine } from "../hooks/useLineData";
import type { EstimatedArrival } from "../domain/arrivalEstimation";
import { projectLineStops } from "../domain/lineProjection";
import { reconcilePassages } from "../domain/reconcilePassages";
import { isVehicleVisible, positionVehicles } from "../domain/vehiclePositioning";
import type { LineStop, RealtimePassage, WatchSelection } from "../domain/types";
import { useAppStore } from "../store/useAppStore";
import { ErrorState } from "./ErrorState";
import { LoadingState } from "./LoadingState";
import { NextArrivalCard, formatArrivalValue, formatArrivalCaption, getArrivalSourceLabel } from "./NextArrivalCard";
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
  const mobileDiagramFrame = useRef<HTMLDivElement>(null);
  const lastAutoScroll = useRef(0);
  const { state, publish, nowMs } = useLineData(selection);
  const upcoming = useMemo(() => reconcilePassages(state.passages, nowMs), [state.passages, nowMs]);
  const nextByLine = selection.lines.map(({line,direction}) => upcoming.find(p =>
    p.lineId === line.id && p.directionId === direction.id));
  const displayedCanonicalStops = buildCanonicalStops(state.lines.map(row => {
    const next = upcoming.find(p=>p.lineId===row.line.id && p.directionId===row.direction.id);
    return next?.approachStops ? {...row,lineStops:next.approachStops} : row;
  }));
  const itineraryLabel = nextByLine.length===1 && nextByLine[0]?.approachSource
    ? (nextByLine[0].approachSource==='BT' ? 'Itinéraire de la course annoncée' : 'Itinéraire du prochain départ · GTFS') : null;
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
  }).join(" / ") || (state.loading ? "En attente" : "indisponible");
  const notices = [state.error,state.liveNotice].filter(Boolean).join(" / ");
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

  const fallbackBadge = lineBadges.length ? {
    label: lineBadges.map((badge) => badge.shortName).join(" · "),
    color: lineBadges[0]!.color,
    textColor: lineBadges[0]!.textColor
  } : null;

  const positionedVehicles = useMemo(() => {
    const vehicleStyleById = new Map<string, CombinedVehicleStyle>();
    const displayedStopIds = new Set(displayedCanonicalStops.map((stop) => stop.stopId));
    // Vérifier les identités réseau avant de préfixer les clés de rendu par ligne.
    const identities = new Set<string>();
    const conflicts = new Set<string>();
    const candidates = state.lines.flatMap((selectionLine) =>
      selectionLine.vehicles.filter((vehicle) =>
        vehicle.lineId === selectionLine.line.id &&
        vehicle.directionId === selectionLine.direction.id &&
        vehicle.markerId && vehicle.expiresAt !== undefined &&
        isVehicleVisible(vehicle, displayedStopIds, terminalCanonicalKey, nowMs)
      ).map((vehicle) => ({ vehicle, selectionLine }))
    );
    for (const { vehicle } of candidates) {
      for (const key of ["vehicle:" + vehicle.vehicleId, "marker:" + vehicle.markerId]) {
        if (identities.has(key)) conflicts.add(key);
        identities.add(key);
      }
    }
    const mergedVehicles = candidates.flatMap(({ vehicle, selectionLine }) => {
      if (conflicts.has("vehicle:" + vehicle.vehicleId) || conflicts.has("marker:" + vehicle.markerId)) return [];
      const lineColor = selectionLine.line.color ?? "#0b7a75";
      const textColor = selectionLine.line.textColor ?? "#ffffff";

      const renderVehicleId = `${selectionLine.line.id}:${vehicle.vehicleId}`;
      vehicleStyleById.set(renderVehicleId, { lineColor, textColor });
      return [{ ...vehicle, vehicleId: renderVehicleId }];
    });

    return positionVehicles(mergedVehicles, projection).map((vehicle) => ({
      ...vehicle,
      lineColor: vehicleStyleById.get(vehicle.vehicleId)?.lineColor ?? "#0b7a75",
      textColor: vehicleStyleById.get(vehicle.vehicleId)?.textColor ?? "#ffffff"
    }));
  }, [displayedCanonicalStops, nowMs, projection, state.lines, terminalCanonicalKey]);
  const vehicleCount = positionedVehicles.reduce((n,v)=>n+(v.groupSize ?? 1),0);
  const ages = (estimated: boolean) => [...new Set(positionedVehicles
    .filter(v => (v.positionType === "COMPUTED") === estimated)
    .map(v => Math.floor((nowMs-Date.parse(v.timestamp))/1000)))];
  const measures = ages(false);
  const estimates = ages(true);
  const groupLabel = (vehicleCount>1 ? " · "+vehicleCount+" véhicules" : "") +
    (measures.length ? " · GPS signalé il y a "+measures.join(" s / ")+" s" : "") +
    (estimates.length ? " · Position estimée par Bus Tracker il y a "+estimates.join(" s / ")+" s" : "");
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
  const followingTitle = "Départ suivant";
  const isNextArrivalRealtime = nextArrival?.sourceType === "REALTIME";
  const isFollowingArrivalRealtime = followingArrival?.sourceType === "REALTIME";
  const showMobileDiagram = !(state.loading && state.lines.length === 0) && !(state.error && state.lines.length === 0);
  // One stop on the diagram alone does not establish a departure terminus.
  const departureTerminus = displayedCanonicalStops.length <= 1 && nextByLine.length > 0 &&
    nextByLine.every(p => p?.origin === true);
  useLayoutEffect(() => {
    const frame = mobileDiagramFrame.current;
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
  }, [positionedVehicles, showMobileDiagram]);
  const terminusPositionLabel = nextByLine.some(p => p?.sourceJourney)
    ? 'Position du véhicule indisponible' : 'Véhicule non localisé';

  let diagramContent: JSX.Element;

  if (state.loading && state.lines.length === 0) {
    diagramContent = (
      <article className="card combined-diagram line-diagram-layout__diagram combined-diagram--loading">
        <LoadingState
          title={selection.stop.name}
          message="Construction du schéma fusionné..."
        />
      </article>
    );
  } else if (state.error && state.lines.length === 0) {
    diagramContent = (
      <article className="card combined-diagram line-diagram-layout__diagram">
        <ErrorState title={selection.stop.name} message={state.error} />
      </article>
    );
  } else {
    diagramContent = (
      <article className="card combined-diagram line-diagram-layout__diagram combined-diagram--mobile-hidden">
        <header className="line-diagram__header">
          <div className="line-diagram__title-group">
            <div className="combined-diagram__badge-list">
              {(departureTerminus || displayedCanonicalStops.length>0) && lineBadges.map((badge) => (
                <span
                  key={badge.key}
                  className="line-badge"
                  style={{
                    background: badge.color,
                    color: badge.textColor
                  }}
                >
                  {badge.shortName}
                </span>
              ))}
            </div>

            <div>
              <h3>{selection.stop.name}</h3>
              <p className="direction-caption">Vers {selection.directionName}</p>
            </div>
          </div>

          <div className="line-diagram__meta">
            <span>Réception {receipt}{groupLabel}</span>
          </div>
        </header>

        {notices ? (
          <div className="inline-warning">{notices}</div>
        ) : null}

        {itineraryLabel && !departureTerminus && displayedCanonicalStops.length>1 ? <p className="update-caption">{itineraryLabel}</p> : null}
        {departureTerminus ? <div className="line-diagram__svg-frame">
          <p><strong>Terminus de départ</strong></p>
          <p className="update-caption">{terminusPositionLabel}</p>
        </div> : displayedCanonicalStops.length < 2 ? <p>Itinéraire en amont non établi.</p> : <div className="line-diagram__svg-frame">
          <svg className="line-diagram__svg" style={displayedCanonicalStops.length <= 4 ? { minWidth: "100%" } : undefined} viewBox={`0 0 ${projection.width} ${projection.height}`} role="img">
            <title>{`Schéma fusionné pour ${selection.stop.name} vers ${selection.directionName}`}</title>
            <desc>{`Schéma des arrêts du réseau ${selectedCity?.networkLabel}.`}</desc>

            <line
              className="diagram-rail"
              x1={projection.padding}
              y1={projection.lineY}
              x2={projection.width - projection.padding}
              y2={projection.lineY}
              stroke="rgba(16, 32, 39, 0.64)"
              strokeWidth="8"
            />

            <line
              className="diagram-rail diagram-rail--ghost"
              x1={projection.padding}
              y1={projection.lineY}
              x2={projection.width - projection.padding}
              y2={projection.lineY}
              stroke="rgba(255,255,255,0.72)"
              strokeWidth="2"
            />

            {projection.projectedStops.map((stop) => (
              <StopMarker
                key={stop.stopId}
                stop={stop}
                lineY={projection.lineY}
                isSelected={stop.stopId === terminalCanonicalKey}
                showLabel={desktopStopLabelIds.has(stop.stopId)}
              />
            ))}

            {positionedVehicles.map((vehicle) => (
              <VehicleMarker
                key={vehicle.vehicleId}
                vehicle={vehicle} nowMs={nowMs}
                lineColor={vehicle.lineColor}
                textColor={vehicle.textColor}
              />
            ))}

            {!state.loading && positionedVehicles.length === 0 ? (
              <text className="diagram-empty" x={projection.width / 2} y="48">
                Aucune position vérifiée
              </text>
            ) : null}
          </svg>
        </div>}
      </article>
    );
  }

  return (
    <section className="line-diagram-layout">
      {selection.lines.map(item=><LineSubscription key={item.line.id} item={item} selection={selection} publish={publish} />)}
      <article className="card mobile-arrivals-card">
        <div className="mobile-arrivals-card__header">
          <div className="mobile-arrivals-card__badges">
            {lineBadges.map((badge) => (
              <span
                key={badge.key}
                className="mobile-arrivals-card__badge"
                style={{ background: badge.color, color: badge.textColor }}
              >
                {badge.shortName}
              </span>
            ))}
          </div>
          <p className="mobile-arrivals-card__stop-name">{selection.stop.name}</p>
          <p className="direction-caption">Vers {selection.directionName}</p>
          <p className="update-caption">Réception {receipt}{groupLabel}</p>
        </div>

        {notices ? (
          <div className="inline-warning">{notices}</div>
        ) : null}

        <div className="mobile-arrivals-card__grid">
          <section
            className={`mobile-arrivals-card__item${
              isNextArrivalRealtime ? " mobile-arrivals-card__item--realtime" : ""
            }`}
          >
            <div className="mobile-arrivals-card__item-header">
              <span className="mobile-arrivals-card__label">Prochain départ</span>
            </div>
            {nextArrival?.sourceType ? (
              <span className={`next-arrival-card__source${isNextArrivalRealtime ? " next-arrival-card__source--realtime" : ""}`}>
                {getArrivalSourceLabel(nextArrival)}
              </span>
            ) : null}
            {nextArrival ? <span className="arrival-line-label">Ligne {nextArrival.lineShortName}</span> : null}
            <strong className="mobile-arrivals-card__value">{formatArrivalValue(nextArrival, state.loading, state.error)}</strong>
            <p className="mobile-arrivals-card__caption">
              {formatArrivalCaption(
                nextArrival,
                state.loading,
                state.error,
                "Recherche du prochain passage...",
                "Aucun horaire disponible pour cet arrêt.",
                "Temps réel indisponible pour le prochain passage."
              )}
            </p>
          </section>

          <section
            className={`mobile-arrivals-card__item${
              isFollowingArrivalRealtime ? " mobile-arrivals-card__item--realtime" : ""
            }`}
          >
            <div className="mobile-arrivals-card__item-header">
              <span className="mobile-arrivals-card__label">{followingTitle}</span>
            </div>
            {followingArrival?.sourceType ? (
              <span className={`next-arrival-card__source${isFollowingArrivalRealtime ? " next-arrival-card__source--realtime" : ""}`}>
                {getArrivalSourceLabel(followingArrival)}
              </span>
            ) : null}
            {followingArrival ? <span className="arrival-line-label">Ligne {followingArrival.lineShortName}</span> : null}
            <strong className="mobile-arrivals-card__value">
              {formatArrivalValue(followingArrival, state.loading, state.error)}
            </strong>
            <p className="mobile-arrivals-card__caption">
              {formatArrivalCaption(
                followingArrival,
                state.loading,
                state.error,
                "Recherche du départ suivant...",
                "Aucun autre horaire disponible pour cet arrêt.",
                "Temps réel indisponible pour le départ suivant."
              )}
            </p>
          </section>
        </div>

        {showMobileDiagram && departureTerminus ? (
          <div className="mobile-arrivals-card__diagram">
            <p><strong>Terminus de départ</strong></p>
            <p className="update-caption">{terminusPositionLabel}</p>
          </div>
        ) : showMobileDiagram && displayedCanonicalStops.length>1 ? (
          <div className="mobile-arrivals-card__diagram">
            {itineraryLabel ? <p className="update-caption">{itineraryLabel}</p> : null}
            <p className="update-caption">Position des véhicules{displayedCanonicalStops.length > 4 ? " · faites défiler le schéma →" : ""}</p>
            {positionedVehicles.length === 0 ? <p className="update-caption">Aucune position vérifiée.</p> : null}
            <div className="line-diagram__svg-frame" ref={mobileDiagramFrame}>
              <svg className="line-diagram__svg" style={displayedCanonicalStops.length <= 4 ? { minWidth: "100%" } : undefined} viewBox={`0 0 ${projection.width} ${projection.height}`} role="img">
                <title>{`Schéma fusionné pour ${selection.stop.name} vers ${selection.directionName}`}</title>
                <desc>{`Schéma des arrêts du réseau ${selectedCity?.networkLabel}.`}</desc>

                <line
                  className="diagram-rail"
                  x1={projection.padding}
                  y1={projection.lineY}
                  x2={projection.width - projection.padding}
                  y2={projection.lineY}
                  stroke="rgba(16, 32, 39, 0.64)"
                  strokeWidth="8"
                />

                <line
                  className="diagram-rail diagram-rail--ghost"
                  x1={projection.padding}
                  y1={projection.lineY}
                  x2={projection.width - projection.padding}
                  y2={projection.lineY}
                  stroke="rgba(255,255,255,0.72)"
                  strokeWidth="2"
                />

                {projection.projectedStops.map((stop) => (
                  <StopMarker
                    key={stop.stopId}
                    stop={stop}
                    lineY={projection.lineY}
                    isSelected={stop.stopId === terminalCanonicalKey}
                    showLabel={mobileStopLabelIds.has(stop.stopId)}
                  />
                ))}

                {positionedVehicles.map((vehicle) => (
                  <VehicleMarker
                    key={vehicle.vehicleId}
                    vehicle={vehicle} nowMs={nowMs}
                    lineColor={vehicle.lineColor}
                    textColor={vehicle.textColor}
                    scale={1.65}
                  />
                ))}

                </svg>
            </div>
          </div>
        ) : showMobileDiagram ? <p className="update-caption">Itinéraire en amont non établi.</p> : null}
      </article>

      {diagramContent}

      <div className="line-diagram-layout__desktop-arrival">
        <NextArrivalCard
          title="Prochain départ"
          stopName={selection.stop.name}
          arrival={nextArrival}
          loading={state.loading}
          error={state.error}
          standalone
          badge={
            nextArrival
              ? {
                  label: nextArrival.lineShortName,
                  color: nextArrival.lineColor,
                  textColor: nextArrival.textColor
                }
              : fallbackBadge
          }
        />
      </div>

      <div className="line-diagram-layout__desktop-arrival">
        <NextArrivalCard
          title={followingTitle}
          stopName={selection.stop.name}
          arrival={followingArrival}
          loading={state.loading}
          error={state.error}
          standalone
          loadingMessage="Recherche du départ suivant..."
          emptyMessage="Aucun autre horaire disponible pour cet arrêt."
          unavailableMessage="Temps réel indisponible pour le départ suivant."
          badge={
            followingArrival
              ? {
                  label: followingArrival.lineShortName,
                  color: followingArrival.lineColor,
                  textColor: followingArrival.textColor
                }
              : fallbackBadge
          }
        />
      </div>
    </section>
  );
}
