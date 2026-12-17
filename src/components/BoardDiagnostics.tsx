import { useEffect, useRef, useState } from "react"
import type { BoardDiagnostic } from "../domain/boardDiagnostic"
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
  CLIENT_CLOCK_CHANGED: "Horloge du téléphone modifiée pendant le suivi",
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

function LineDiagnostics({ stopId, row }: { stopId: string; row: LoadedLine }) {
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

  return <ReportView stopId={stopId} row={row} latest={latest} last={last} />
}

function ReportView({ stopId, row, latest, last }: { stopId: string; row: LoadedLine; latest: BoardDiagnostic[]; last: Incident | undefined }) {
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
    latest,
    validationFavoriteOuHorloge: row.diagnostic ?? null,
    lastRejected: last?.report ?? null,
    lastRejectedBoards: last?.boards ?? [],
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

export function BoardDiagnostics({ stopId, lines }: { stopId: string; lines: LoadedLine[] }) {
  return lines.map(row => (
    <LineDiagnostics key={row.line.id} stopId={stopId} row={row} />
  ))
}
