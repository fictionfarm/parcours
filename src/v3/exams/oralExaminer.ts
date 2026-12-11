import { useContext } from 'react'
import { RecordsContext } from '../learn/recordsContext'
import { oralExaminerServiceOf, type VoiceService } from '../../../server/voicePreferences.mjs'

/** 设置 › 语音与朗读 › 口语考官: 'google' is the live examiner (LiveExaminer.tsx); anything else records on this Mac as before. */
export function useOralExaminerService(): VoiceService {
  return oralExaminerServiceOf(useContext(RecordsContext)?.records?.settings)
}
