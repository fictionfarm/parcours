import { createContext, useContext, useEffect, useId } from 'react'

/** `ratio` (0–1) draws a short bar after the count, where the step knows how far along it is. */
export interface LearningStep { title: string; progress: string; skill: string; combat?: boolean; ratio?: number }
export const StepContext = createContext<{
  step?: LearningStep
  report: (owner: string, step?: LearningStep) => void
  clear: (owner: string) => void
}>({ report: () => undefined, clear: () => undefined })

/** A page owns its report; leaving it restores the shared today task list. */
export function useLearningStep(step?: LearningStep) {
  const { report, clear } = useContext(StepContext)
  const owner = useId()
  const { title, progress, skill, combat, ratio } = step ?? {}
  useEffect(() => {
    report(owner, title === undefined ? undefined : { title, progress: progress ?? '', skill: skill ?? '', combat, ratio })
    return () => clear(owner)
  }, [owner, title, progress, skill, combat, ratio, report, clear])
}
