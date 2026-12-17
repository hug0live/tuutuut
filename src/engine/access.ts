import { dateKey } from './schedule'
import type { Binding } from './bindings'
import type { Candidate } from './acquisition'
import type { Corridor, Evidence } from './verification'
import type { LineStop } from '../domain/types'

// Contrat de publication d'une citation, à fournir par une interface autorisée.
// Le budget est celui du tableau, indépendant des mesures du véhicule.
export type Board = {
  data: import('./acquisition').Json
  ref: string
  stopId: string
  revision: string
  direction: string
  destination: string
  budget: number
  receivedAt?: number
}

export type Access = {
  bindings: Binding[]
  declaredGps?: boolean
  board?: (lineId: string, stopId: string, direction: string, now: number) => Board | undefined
  proof?: (
    row: Candidate,
    stops: LineStop[],
    now: number,
  ) => { proof: Evidence; route: Corridor; distances: number[] } | undefined
}
// Minuit civil à Paris (UTC+1 ou UTC+2), distinct de l’origine horaire GTFS.
function midnight(offsetDays: number) {
  const day = dateKey(Date.now())
  const utc = Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6) + offsetDays)
  const summer = utc - 2 * 3600000
  return dateKey(summer) === dateKey(utc) ? summer : utc - 3600000
}

export const networkAccess: Access | undefined =
  ((import.meta.env.DEV && import.meta.env.VITE_BT_DEV_GPS === true) ||
    (import.meta.env.PROD && import.meta.env.VITE_BT_PROD_GPS === true))
    ? {
        declaredGps: true,
        bindings: [
          {
            networkId: 4,
            networkRef: 'TBM',
            route: '59',
            lineId: 42,
            reference: 'TBM:Line:59',
            mode: 'TRAMWAY',
            source: 'Bus Tracker',
            get from() {
              return midnight(0)
            },
            get until() {
              return midnight(1)
            },
            revision: '04f6cc70fc4987703695992fea4ca57b0e4f228014af51deb2edcec27b3e4c24',
          },
        ],
      }
    : undefined
