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
  board?: (lineId: string, stopId: string, direction: string, now: number) => Board | undefined
  proof?: (
    row: Candidate,
    stops: LineStop[],
    now: number,
  ) => { proof: Evidence; route: Corridor; distances: number[] } | undefined
}
// Aucune interface tierce autorisée ni liaison commerciale certifiée dans le dépôt.
export const networkAccess: Access | undefined = undefined
