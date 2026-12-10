export const DEFAULT_SYNC_PORT = 43_781

export function parseSyncPort(value: string | null): number | undefined {
  const port = Number(value)
  return Number.isInteger(port) && port >= 1 && port <= 65_535 ? port : undefined
}

export function syncAPIURL(locationPort: string, syncPort: number): string {
  return locationPort === String(syncPort)
    ? '/api/sync/state'
    : `http://127.0.0.1:${syncPort}/api/sync/state`
}
