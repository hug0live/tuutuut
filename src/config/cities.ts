import type { TransportAdapter } from "../services/api/tclClient";
import {
  createTransportAdapter,
  normalizeT2cRealtimeLineReference,
  normalizeTbmRealtimeLineReference,
  normalizeTclRealtimeLineReference
} from "../services/api/adapters/transportAdapter";

export type CityDefinition = {
  id: string;
  name: string;
  networkLabel: string;
  adapter: TransportAdapter;
};

export const CITY_STORAGE_KEY = "tuutuut::selected-city-id";

export const availableCities: CityDefinition[] = [
  {
    id: "lyon",
    name: "Lyon",
    networkLabel: "TCL",
    adapter: createTransportAdapter({
      catalogUrl: new URL("../tclBusCatalog.json", import.meta.url).href,
      catalogLabel: "local TCL catalog",
      networkId: 91,
      normalizeLineReference: normalizeTclRealtimeLineReference,
      source: {
        mode: "tcl",
        label: "GPS temps réel via Bus Tracker",
        detail: "Topologie GTFS locale + positions véhicules réelles via l'API publique Bus Tracker.",
        realtime: true
      }
    })
  },
  {
    id: "clermont-ferrand",
    name: "Clermont-Ferrand",
    networkLabel: "T2C",
    adapter: createTransportAdapter({
      catalogUrl: new URL("../t2cBusCatalog.json", import.meta.url).href,
      catalogLabel: "local T2C catalog",
      networkId: 101,
      normalizeLineReference: normalizeT2cRealtimeLineReference,
      source: {
        mode: "t2c",
        label: "GPS temps réel via Bus Tracker",
        detail: "Topologie GTFS locale + positions véhicules réelles via Bus Tracker. Repli théorique si nécessaire.",
        realtime: true
      }
    })
  },
  {
    id: "bordeaux",
    name: "Bordeaux",
    networkLabel: "TBM",
    adapter: createTransportAdapter({
      catalogUrl: new URL("../tbmBusCatalog.json", import.meta.url).href,
      catalogLabel: "local TBM catalog",
      networkId: 4,
      normalizeLineReference: normalizeTbmRealtimeLineReference,
      source: {
        mode: "tbm",
        label: "Lignes TBM via Bus Tracker",
        detail: "Topologie GTFS locale TBM + positions véhicules réelles via Bus Tracker. Repli théorique si nécessaire.",
        realtime: true
      }
    })
  }
];

export const defaultCity = availableCities[0] ?? null;

export function getCityById(cityId: string | null | undefined): CityDefinition | null {
  if (!cityId) {
    return null;
  }

  return availableCities.find((city) => city.id === cityId) ?? null;
}
