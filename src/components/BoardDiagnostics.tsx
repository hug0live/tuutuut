import { useEffect, useRef, useState } from "react"
import type { BoardDiagnostic } from "../domain/boardDiagnostic"
import type { VehicleCheck, VehicleDiagnostic } from "../domain/vehicleDiagnostic"
import type { LoadedLine } from "../hooks/useLineData"

type Incident = { key: string; report: BoardDiagnostic; boards?: BoardDiagnostic[] }
const historyKey = "tuutuut::board-diagnostics"
const reasons: Record<string, string> = {
  BOARD_FUTURE: "Horodatage du tableau dans le futur",
  BOARD_STALE: "Tableau trop ancien",
  BOARD_INVALID_TIMESTAMP: "Horodatage du tableau illisible",
  ALERTS_FUTURE: "Horodatage des alertes dans le futur",
  ALERTS_STALE: "Alertes trop anciennes",
  ALERTS_INVALID_TIMESTAMP: "Horodatage des alertes illisible",
  ALERTS_PRESENT: "Alertes actives à l’arrêt",
  STOP_REFERENCE: "Référence de l’arrêt différente",
  PLATFORM_MISSING: "Quai attendu absent de la réponse",
  PLATFORM_AMBIGUOUS: "Quai attendu présent plusieurs fois",
  FAVORITE_MISMATCH: "Favori différent du catalogue actuel",
  CLIENT_CLOCK_CHANGED: "Écart entre les deux horloges pendant le suivi",
  POSITION_STALE: "Position trop ancienne",
  POSITION_FUTURE: "Position horodatée dans le futur",
  POSITION_AT_STOP: "Véhicule signalé à l’arrêt",
  POSITION_QUALIFIED: "Position qualifiée sur le tracé",
  POSITION_DEADLINE: "Position arrivée à échéance",
  POSITION_ACCEPTED: "Position validée pour le schéma",
  GPS_INITIAL_FIX: "Position GPS sans relevé antérieur comparable",
  GPS_REPEATED_FIX: "Même relevé GPS, échéance conservée",
  GPS_MOVEMENT_CONFIRMED: "Déplacement GPS cohérent",
  GPS_CONFIRMATION_ORDER: "Ordre des relevés GPS incohérent",
  GPS_CONFIRMATION_BACKWARD: "Recul entre les observations GPS",
  GPS_CONFIRMATION_SPEED: "Déplacement trop important entre les observations GPS",
  GEOMETRY_POSITION_AMBIGUOUS: "Plusieurs projections possibles sur le tracé",
  GEOMETRY_POSITION_OFF_PATH: "Position hors du tracé",
  GEOMETRY_SEGMENT: "Segment d’approche introuvable sur le tracé",
  SCHEME_ENDPOINT_MISSING: "Une extrémité du segment manque sur le schéma",
  SCHEME_ENDPOINTS_NOT_ADJACENT: "Les arrêts du segment ne se suivent pas sur le schéma",
  SCHEME_POSITIONED: "Position projetée sur le schéma",
  NO_QUALIFIED_FORECAST: "Aucune prévision qualifiée pour ce quai",
}

function loadIncidents(): Incident[] {
  try {
    const data: unknown = JSON.parse(sessionStorage.getItem(historyKey) ?? "[]")
    return Array.isArray(data) ? data.filter(row => typeof row?.key === "string" && Array.isArray(row.report?.issues)) : []
  } catch {
    return []
  }
}

function LineDiagnostics({ stopId, row, scheme }: { stopId: string; row: LoadedLine; scheme: VehicleCheck[] }) {
  const key = JSON.stringify([stopId, row.line.id, row.direction.id, row.direction.name])
  const latest = row.reception?.diagnostics ?? row.diagnosticBoards ?? []
  const incident = row.diagnostic ?? (row.reception?.status !== "OK"
    ? latest.find(report => report.issues.length > 0) : undefined)
  const [last, setLast] = useState<Incident | undefined>(() => loadIncidents().find(entry => entry.key === key))
  useEffect(() => {
    if (!incident) return
    const entry = { key, report: incident, ...(row.diagnosticBoards ? { boards: row.diagnosticBoards } : {}) }
    setLast(entry)
    try {
      sessionStorage.setItem(historyKey, JSON.stringify([entry, ...loadIncidents().filter(value => value.key !== key)].slice(0, 8)))
    } catch {
      // The current report remains available if browser storage is disabled.
    }
  }, [incident, key, row.diagnostic, row.diagnosticBoards])

  const [vehicleHistory, setVehicleHistory] = useState<VehicleDiagnostic[]>([])
  useEffect(() => {
    const current = row.vehicleDiagnostic
    if (current) setVehicleHistory(old => old[0] === current ? old : [current, ...old].slice(0, 3))
  }, [row.vehicleDiagnostic])
  return <ReportView stopId={stopId} row={row} latest={latest} last={last} scheme={scheme} vehicleHistory={vehicleHistory} />
}

function ReportView({ stopId, row, latest, last, scheme, vehicleHistory }: {
  stopId: string; row: LoadedLine; latest: BoardDiagnostic[]; last: Incident | undefined;
  scheme: VehicleCheck[]; vehicleHistory: VehicleDiagnostic[]
}) {
  const [open, setOpen] = useState(false)
  const [cacheNames, setCacheNames] = useState<string[] | null>(null)
  const [copyStatus, setCopyStatus] = useState("")
  const fallback = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (!open || !("caches" in window)) return
    let active = true
    caches.keys().then(keys => {
      if (active) setCacheNames(keys.filter(key => key.startsWith("tuutuut-runtime-")))
    }).catch(() => { if (active) setCacheNames(null) })
    return () => { active = false }
  }, [open])

  const favorite = {
    stopId, lineId: row.line.id, line: row.line.shortName, direction: row.direction,
    catalogCheck: row.diagnostic?.issues.some(issue => issue.code === "FAVORITE_MISMATCH")
      ? "FAVORITE_MISMATCH" : latest.length ? "OK" : "INCONNU",
  }
  const payload = !open ? "" : JSON.stringify({
    application: __APP_LAST_UPDATED_AT__,
    serviceWorker: navigator.serviceWorker?.controller?.scriptURL ?? null,
    caches: cacheNames,
    favorite,
    reception: row.reception?.status ?? null,
    retourPremierPlan: row.clockResume ?? null,
    latest,
    validationFavoriteOuHorloge: row.diagnostic ?? null,
    lastRejected: last?.report ?? null,
    lastRejectedBoards: last?.boards ?? [],
    vehicles: row.vehicleDiagnostic ?? null,
    previousVehiclePolls: vehicleHistory.filter(poll => poll !== row.vehicleDiagnostic),
    diagram: scheme,
  }, null, 2)
  const report = row.diagnostic ?? latest[0]
  return (
    <details className="board-diagnostics" onToggle={event => {
      setOpen(event.currentTarget.open)
      setCopyStatus("")
    }}>
      <summary>Diagnostic temps réel · {row.line.shortName}</summary>
      {open && <>
        <p>{report?.checkedAt ? new Date(report.checkedAt).toLocaleString("fr-FR") + " · " : ""}
          {row.reception?.status === "OK" ? "Tableau reçu" : "Vérification en cours ou tableau rejeté"}
        </p>
        {(row.diagnostic?.issues ?? latest.flatMap(item => item.issues)).map((issue, index) => (
          <p key={index}>{reasons[issue.code] ?? issue.code} {issue.reference && <code>{issue.reference}</code>}</p>
        ))}
        {last && last.report !== report && (
          <p>Dernier rejet conservé · {new Date(last.report.checkedAt).toLocaleString("fr-FR")} · {last.report.issues.map(issue => reasons[issue.code] ?? issue.code).join(" / ")}</p>
        )}
        {row.vehicleDiagnostic && (
          <details>
            <summary>Suivi des véhicules · {row.vehicleDiagnostic.traces.length}</summary>
            {row.vehicleDiagnostic.traces.map((trace, index) => (
              <p key={trace.marker ?? index}>
                {trace.number ?? trace.vehicleId ?? trace.marker ?? "Source"} · {trace.checks.map(check => {
                  const reason = reasons[check.code] ?? check.code
                  const distance = check.details?.distanceM
                  return typeof distance === "number" && typeof check.details?.radiusM === "number"
                    ? reason + ` · ${distance.toFixed(1)} m du tracé (limite ${check.details.radiusM} m)`
                    : reason
                }).join(" / ")}
              </p>
            ))}
            {scheme.map((check, index) => <p key={index}>{String(check.details?.vehicleId)} · {reasons[check.code] ?? check.code}</p>)}
          </details>
        )}
        {row.clockResume && <p>Retour au premier plan · écart entre les horloges {Math.round(row.clockResume.deltaMs)} ms</p>}
        <p>L’écart d’horloge estime la différence téléphone − date HTTP. Une valeur négative indique un téléphone en retard. La date HTTP peut provenir du relais.</p>
        <textarea ref={fallback} aria-label="Détails du diagnostic" readOnly value={payload} rows={8} />
        <button type="button" className="ghost-button" onClick={async () => {
          try {
            await navigator.clipboard.writeText(payload)
            setCopyStatus("Diagnostic copié.")
          } catch {
            fallback.current?.focus()
            fallback.current?.select()
            setCopyStatus("Texte sélectionné. Copiez-le depuis le menu du téléphone.")
          }
        }}>Copier le diagnostic</button>
        {copyStatus && <p role="status">{copyStatus}</p>}
      </>}
    </details>
  )
}

export function BoardDiagnostics({ stopId, lines, schemeChecks }: { stopId: string; lines: LoadedLine[]; schemeChecks: Map<string, VehicleCheck[]> }) {
  return lines.map(row => (
    <LineDiagnostics key={row.line.id} stopId={stopId} row={row} scheme={schemeChecks.get(row.line.id) ?? []} />
  ))
}
