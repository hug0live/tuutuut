import { useSyncExternalStore } from 'react'

const memory = new Map<string, string>()
const listeners = new Set<() => void>()
let unavailable = false
function failed() {
  if (unavailable) return
  unavailable = true
  queueMicrotask(() => listeners.forEach((notify) => notify()))
}
export function readPreference(key: string) {
  try {
    if (!unavailable) {
      const value = window.localStorage.getItem(key)
      if (value !== null) memory.set(key, value)
      return value
    }
  } catch {
    failed()
  }
  return memory.get(key) ?? null
}
export function writePreference(key: string, value: string) {
  memory.set(key, value)
  try {
    if (!unavailable) window.localStorage.setItem(key, value)
  } catch {
    failed()
  }
}
function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => {
    listeners.delete(notify)
  }
}
export function useStorageWarning() {
  return useSyncExternalStore(subscribe, () => unavailable)
}
