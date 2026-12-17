export type BoardIssue = {
  code: string
  reference?: string
  expected?: unknown
  received?: unknown
}

export type BoardDiagnostic = {
  checkedAt: string
  selection: {
    stopId: string
    stopName?: string
    lineId: string
    directionId: string
    directionName?: string
    selectedDirectionName?: string
    networkId?: number
    catalogRevision?: string
  }
  accepted: number
  sources: Record<string, unknown>[]
  issues: BoardIssue[]
}
