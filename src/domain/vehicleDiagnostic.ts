export type VehicleCheck = { code: string; details?: Record<string, unknown> }
export type ReportVehicleCheck = (code: string, details?: Record<string, unknown>) => void

export type VehicleTrace = {
  source: 'BOARD' | 'LINE' | 'SYSTEM'
  marker?: string
  vehicleId?: string
  number?: string
  observed?: {
    at: string; recordedAt: unknown; positionType: unknown; atStop: unknown; journeyRef: unknown
    pathRef?: string; latitude?: number; longitude?: number; stopRef?: string
  }
  approaches?: string[][]
  checks: VehicleCheck[]
}

export type VehicleDiagnostic = { checkedAt: string; traces: VehicleTrace[] }
