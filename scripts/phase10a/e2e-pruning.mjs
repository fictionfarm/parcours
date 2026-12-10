// Pruning has its own real-store regression suite; this test must not scan bundled texts.
import { createPruningStore } from '../../server/pruning-store.mjs'
export { magazineUtilityCatalogue } from '../../server/pruning.mjs'
export function createUtilityService({ directory }) {
  return { ...createPruningStore(directory), generate: async () => null }
}
