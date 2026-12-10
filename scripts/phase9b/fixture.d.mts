export const authoredChunks: { id: string; fr: string; zh: string; exampleFr: string; page: number }[]
export const sourceRef: { kind: 'textbook'; id: string; unit: string; label: string }
export function createChunkFixture(content: string, learn: string): Promise<void>
export function resetChunkLearning(directory: string): Promise<void>
