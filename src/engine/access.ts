import type { Binding } from './bindings'
import type { Candidate } from './acquisition'
import type { Corridor, Evidence } from './verification'
import type { LineStop } from '../domain/types'

export type Access = {
  bindings: Binding[]
  proof?: (
    row: Candidate,
    stops: LineStop[],
    now: number,
  ) => { proof: Evidence; route: Corridor; distances: number[] } | undefined
}
// Aucune interface tierce autorisée ni liaison commerciale certifiée dans le dépôt.
export const networkAccess: Access | undefined = undefined
