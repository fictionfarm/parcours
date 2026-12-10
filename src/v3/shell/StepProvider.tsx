import { useCallback, useState, type ReactNode } from 'react'
import { StepContext, type LearningStep } from './stepContext'

export function StepProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<{ owner: string; step?: LearningStep }>()
  const report = useCallback((owner: string, step?: LearningStep) => setCurrent({ owner, step }), [])
  const clear = useCallback((owner: string) => setCurrent((value) => value?.owner === owner ? undefined : value), [])
  return <StepContext.Provider value={{ step: current?.step, report, clear }}>{children}</StepContext.Provider>
}
