import { useSyncExternalStore } from 'react'
import { localSyncClient } from '@/sync/client'

export function useSyncStatus() {
  return useSyncExternalStore(localSyncClient.subscribe, localSyncClient.getSnapshot, localSyncClient.getSnapshot)
}
