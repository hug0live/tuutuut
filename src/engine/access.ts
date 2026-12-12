import type { Binding } from './bindings'
import type { Candidate } from './acquisition'
import type { Corridor, Evidence } from './verification'
import type { LineStop } from '../domain/types'

export type Access = {
  bindings: Binding[]
  board?: (
    lineId: string,
    stopId: string,
    direction: string,
    now: number,
  ) => { data: import('./acquisition').Json; ref: string; budget: number } | undefined
  proof?: (
    row: Candidate,
    stops: LineStop[],
    now: number,
  ) => { proof: Evidence; route: Corridor; distances: number[] } | undefined
}
// Aucune interface tierce autorisée ni liaison commerciale certifiée dans le dépôt.
export const networkAccess: Access | undefined = undefined
