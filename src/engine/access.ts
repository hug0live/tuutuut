import { buildDateFromSeconds, dateKey } from './schedule'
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
// Accès direct, limité à la journée de développement explicitement sélectionnée.
const day = import.meta.env.DEV && import.meta.env.VITE_BT_DEV_GPS
const today = new Date()
const from = +buildDateFromSeconds(today, 0)
const until = +buildDateFromSeconds(new Date(from + 30 * 3600000), 0)
export const networkAccess: Access | undefined =
  day && day.replaceAll('-', '') === dateKey(+today)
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
            from,
            until,
            revision: '04f6cc70fc4987703695992fea4ca57b0e4f228014af51deb2edcec27b3e4c24',
          },
        ],
      }
    : undefined
