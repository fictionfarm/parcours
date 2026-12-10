import type { MaterialAttempt, MaterialSubmission } from '../materials/types'
import { createContext, useContext } from 'react'
import type { OutboxState } from './outbox'
import type { MainlineEvent } from '../../learn/coreSession.mjs'
import type { Attempt, AudioAnalysis, Flag, FluencyInput, LearnRecords, LearnSettings, ListeningInput, ReadingInput, WritingInput, SpeakingInput } from './types'

export interface RecordsState {
  recordMaterialAttempt: (input: MaterialSubmission) => Promise<MaterialAttempt>
  records?: LearnRecords
  error?: string
  /** Saves an answer; the returned promise settles once it is on disk. */
  recordAttempt: (attempt: Omit<Attempt, 'at'>) => Promise<void>
  recordFluency: (record: FluencyInput) => Promise<void>
  /** Attaches Gemini audio analysis to an already-saved reread repetition (append-only on disk). */
  attachFluencyAudioAnalysis?: (sessionId: string, rep: number, analysis: AudioAnalysis) => Promise<void>
  recordReading: (record: ReadingInput) => Promise<void>
  recordListening: (record: ListeningInput) => Promise<void>
  recordSpeaking: (record: SpeakingInput) => Promise<void>
  recordWriting: (record: WritingInput) => Promise<void>
  flagItem: (flag: Omit<Flag, 'at'>) => Promise<void>
  saveSettings: (settings: Partial<LearnSettings>) => Promise<void>
  reload: () => void
  /** Adds a mainline event the server has just saved, so a page opened next sees it before the reload lands. */
  addMainlineEvent?: (event: MainlineEvent) => void
  /** Resolves when every write started so far has finished (used before quitting). */
  flush: () => Promise<boolean>
  registerBeforeFlush?: (save: () => Promise<void>) => () => void
  readingSaveError?: string
  mainlineSaveError?: string
  syncMainline?: () => Promise<void>
  retryReading?: () => Promise<void>
  /** Records that failed to save and are queued for another try (outbox.ts). */
  unsavedRecords?: number
  /** The whole queue's state: waiting, failed too often, refused, other folder, storage trouble (outbox.ts). */
  outboxState?: OutboxState
  retryRecords?: () => Promise<void>
  discardRejectedRecords?: () => void
  /** Before a restore is confirmed: stop sending and take the queued records aside; release() puts them back if it fails. */
  holdRecordQueue?: () => { release(): void }
}

export const RecordsContext = createContext<RecordsState | undefined>(undefined)

export function useRecords() {
  const value = useContext(RecordsContext)
  if (!value) throw new Error('useRecords must be used inside RecordsProvider')
  return value
}
