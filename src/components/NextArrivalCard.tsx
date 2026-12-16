import type { EstimatedArrival } from "../domain/arrivalEstimation";

type ArrivalBadge = {
  label: string;
  color: string;
  textColor: string;
};

type NextArrivalCardProps = {
  title?: string;
  stopName?: string;
  arrival: EstimatedArrival | null;
  loading?: boolean;
  error?: string | null;
  badge?: ArrivalBadge | null;
  loadingMessage?: string;
  emptyMessage?: string;
  unavailableMessage?: string;
};

export function formatArrivalValue(arrival: EstimatedArrival | null, loading: boolean, error: string | null | undefined): string {
  if (loading && !arrival) {
    return "...";
  }

  if (!arrival) {
    return error ? "Indispo" : "--";
  }

  if (arrival.sourceType !== "REALTIME") return formatExpectedTime(arrival.expectedAt);

  if (arrival.secondsAway < 60) {
    return `${Math.max(1, Math.round(arrival.secondsAway))} s`;
  }

  const roundedMinutes = Math.max(1, Math.round(arrival.secondsAway / 60));
  return `${roundedMinutes} min`;
}

function formatExpectedTime(timestamp: string): string {
  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(timestamp));
}

function departureDayPrefix(timestamp: string, now = Date.now()): string {
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris",
    year: "numeric", month: "2-digit", day: "2-digit" });
  const date = new Date(timestamp);
  if (!Number.isFinite(+date)) return "";
  const today = day.format(now);
  const expectedDay = day.format(date);
  if (expectedDay === today) return "";
  const tomorrow = new Date(Date.parse(today + "T12:00:00Z") + 86400000).toISOString().slice(0,10);
  if (expectedDay === tomorrow) return "Demain · ";
  return new Intl.DateTimeFormat("fr-FR", {timeZone:"Europe/Paris",weekday:"long",day:"numeric",month:"long"}).format(date) + " · ";
}

export function getArrivalSourceLabel(arrival: EstimatedArrival | null): string | null {
  if (!arrival?.sourceType) {
    return null;
  }

  if (arrival.sourceType === "BOARD") return "Prévision Bus Tracker";
  return arrival.sourceType === "REALTIME" ? "Temps réel" : "Théorique";
}

export function formatArrivalCaption(
  arrival: EstimatedArrival | null,
  loading: boolean,
  error: string | null | undefined,
  loadingMessage: string,
  emptyMessage: string,
  unavailableMessage: string
): string {
  if (loading && !arrival) {
    return loadingMessage;
  }

  if (!arrival) {
    return error ? unavailableMessage : emptyMessage;
  }

  const dayPrefix = departureDayPrefix(arrival.expectedAt);
  if (arrival.sourceType === "THEORETICAL") {
    return `${dayPrefix}Horaire théorique à ${formatExpectedTime(arrival.expectedAt)}`;
  }

  if (arrival.sourceType === "BOARD" && arrival.plannedAt) {
    const seconds = Math.round((Date.parse(arrival.expectedAt) - Date.parse(arrival.plannedAt)) / 1000);
    if (Number.isFinite(seconds)) {
      const minutes = Math.floor(Math.abs(seconds) / 60), remainder = Math.abs(seconds) % 60;
      const duration = [minutes ? `${minutes} min` : "", remainder ? `${remainder} s` : ""].filter(Boolean).join(" ");
      const timing = seconds === 0 ? "À l’heure" : `${duration} ${seconds > 0 ? "de retard" : "d’avance"}`;
      return `${dayPrefix}${timing} · prévu à ${formatExpectedTime(arrival.plannedAt)}${arrival.destination ? " · " + arrival.destination : ""}`;
    }
  }
  if (arrival.sourceType === "BOARD" && arrival.publishedAt) {
    return `${dayPrefix}Départ selon le tableau de ${formatExpectedTime(arrival.publishedAt)}${arrival.destination ? " · " + arrival.destination : ""}`;
  }

  return `${dayPrefix}Prévu à ${formatExpectedTime(arrival.expectedAt)}`;
}

export function NextArrivalCard({
  title = "Prochain départ",
  stopName,
  arrival,
  loading = false,
  error = null,
  badge = null,
  loadingMessage = "Recherche du prochain passage...",
  emptyMessage = "Aucun horaire disponible pour cet arrêt.",
  unavailableMessage = "Temps réel indisponible pour le prochain passage."
}: NextArrivalCardProps): JSX.Element {
  const arrivalSourceLabel = getArrivalSourceLabel(arrival);
  const isRealtime = arrival?.sourceType === "REALTIME" || arrival?.sourceType === "BOARD";
  const isTheoretical = arrival?.sourceType === "THEORETICAL";

  return (
    <aside
      data-source={arrival?.sourceType}
      className={`next-arrival-card${
        isTheoretical ? " next-arrival-card--theoretical" : ""
      }${isRealtime ? " next-arrival-card--realtime" : ""}`}
    >
      <div className="next-arrival-card__topbar">
        <h3 className="next-arrival-card__eyebrow">{title}</h3>

        {arrivalSourceLabel ? (
          <span
            className={`next-arrival-card__source${isRealtime ? " next-arrival-card__source--realtime" : ""}`}
            aria-label={arrivalSourceLabel}
            title={arrivalSourceLabel}
          >
            {arrivalSourceLabel}
          </span>
        ) : null}
      </div>

      <div className="next-arrival-card__time">
        {badge ? (
          <span
            className="next-arrival-card__badge"
            style={{
              background: badge.color,
              color: badge.textColor
            }}
          >
            {badge.label}
          </span>
        ) : null}

        <strong className="next-arrival-card__value">{formatArrivalValue(arrival, loading, error)}</strong>
      </div>
      <p className="next-arrival-card__caption">
        {formatArrivalCaption(arrival, loading, error, loadingMessage, emptyMessage, unavailableMessage)}
      </p>
      {stopName ? <p className="next-arrival-card__stop">à {stopName}</p> : null}
    </aside>
  );
}
