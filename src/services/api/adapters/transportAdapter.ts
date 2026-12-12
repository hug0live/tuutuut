import type { TransportAdapter } from '../tclClient'
import type { AdapterSourceInfo } from '../../../domain/types'
import { createCatalogApi, normalizeCatalogText } from '../catalogRuntime'
import { QualifiedProvider } from '../../../engine/provider'
import { networkAccess, type Access } from '../../../engine/access'
import { schedule, withCoverage } from '../../../engine/schedule'

type TransportAdapterConfig = {
  catalogUrl: string
  catalogLabel: string
  networkId: number
  normalizeLineReference: (value: string) => string
  source: AdapterSourceInfo
  access?: Access
}

export function normalizeTclRealtimeLineReference(value: string): string {
  return normalizeIdentifier(value).replace(/^tclline/, '')
}

export function normalizeT2cRealtimeLineReference(value: string): string {
  return normalizeIdentifier(value).replace(/^[a-z0-9]*line/, '')
}

export function normalizeTbmRealtimeLineReference(value: string): string {
  return normalizeIdentifier(value).replace(/^tbmline/, '')
}

function normalizeText(value: string): string {
  return normalizeCatalogText(value)
}

function normalizeIdentifier(value: string): string {
  return normalizeText(value).replace(/[^a-z0-9]+/g, '')
}

export function createTransportAdapter(config: TransportAdapterConfig): TransportAdapter {
  const catalog = createCatalogApi(config.catalogUrl, config.catalogLabel)
  const busTrackerProvider = new QualifiedProvider(config.networkId, config.access ?? networkAccess)
  return {
    source: config.source,
    searchStops: catalog.searchCatalogStops,
    getLinesByStop: catalog.getCatalogLinesByStop,
    getLineStops: catalog.getCatalogLineStops,
    async getRealtimeVehicles(lineId, directionId, anchorStopId, signal) {
      const runtime = await catalog.loadCatalog()
      if (!runtime.lineById.has(lineId)) return []
      const stops = await catalog.getCatalogLineStops(lineId, directionId, anchorStopId)
      if (anchorStopId && !stops.length) return []
      return busTrackerProvider.getVehicles(lineId, directionId, stops, signal)
    },
    async getRealtimePassages(stopId, requests = []) {
      const runtime = await catalog.loadCatalog()
      const rows = await Promise.all(
        requests.map(async (req) => {
          if (!req.vehicles)
            await this.getRealtimeVehicles(req.lineId, req.directionId, req.anchorStopId).catch(() => [])
          return busTrackerProvider.getPassages(req.lineId, stopId, Date.now())
        }),
      )
      const planned = schedule(runtime, stopId, requests, Date.now())
      if (!rows.some((x) => x.length)) return planned
      return withCoverage(
        [...rows.flat(), ...planned].sort((a, b) => a.expectedAt.localeCompare(b.expectedAt)).slice(0, 16),
        'AVAILABLE',
      )
    },
  }
}
