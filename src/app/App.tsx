import { lazy, Suspense, useEffect } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '@/db/db'
import { localSyncClient } from '@/sync/client'
import { ensureEvidenceBackfill } from '@/lib/learningEvidence'
import { reconcileInterruptedSessions } from '@/lib/learningSessions'
import { ensureDiagnosticTaskSchedule, ensureLearnerPath } from '@/db/seed'
import { reconcileCompletedDiagnosticTask } from '@/lib/adaptivePractice'

const OnboardingPage = lazy(() => import('@/features/onboarding/OnboardingPage').then(({ OnboardingPage }) => ({ default: OnboardingPage })))
const WritingPage = lazy(() => import('@/features/writing/WritingPage').then(({ WritingPage }) => ({ default: WritingPage })))
const SettingsPage = lazy(() => import('@/features/settings/SettingsPage').then(({ SettingsPage }) => ({ default: SettingsPage })))
const PracticePage = lazy(() => import('@/features/practice/PracticePage').then(({ PracticePage }) => ({ default: PracticePage })))

function RuntimeServices() {
  useEffect(() => {
    let cancelled = false
    document.documentElement.dataset.platform = 'macos'
    void reconcileInterruptedSessions()
      .then(() => ensureDiagnosticTaskSchedule())
      .then(() => reconcileCompletedDiagnosticTask())
      .then(() => ensureLearnerPath())
      .then(() => ensureEvidenceBackfill())
      .finally(() => {
      if (!cancelled) localSyncClient.start()
      })
    return () => {
      cancelled = true
      localSyncClient.stop()
    }
  }, [])
  return null
}

function PlanGate() {
  const settings = useLiveQuery(async () => (await db.settings.get('primary')) ?? null, [], undefined)

  if (settings === undefined) {
    return <div className="app-loading" role="status">正在打开学习档案…</div>
  }

  if (settings === null) {
    return <Routes><Route path="settings" element={<SettingsPage />} /><Route path="*" element={<OnboardingPage />} /></Routes>
  }

  return (
    <Routes>
      <Route path="practice/:unitId" element={<PracticePage />} />
      <Route path="writing" element={<WritingPage />} />
      <Route path="settings" element={<SettingsPage />} />
      <Route path="*" element={<Navigate to="/settings?section=archive" replace />} />
    </Routes>
  )
}

// Dormant archive host only; the current entry continues to mount v3.
export function App() {
  return (
    <HashRouter>
      <RuntimeServices />
      <Suspense fallback={<div className="app-loading" role="status">正在打开页面…</div>}>
        <PlanGate />
      </Suspense>
    </HashRouter>
  )
}
