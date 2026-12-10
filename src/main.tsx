import { isMacApp } from '@/lib/platform'
import { mountApp } from '@/v3/appRoot'
import { fetchJson } from '@/v3/api'
import type { LearnRecords } from '@/v3/learn/types'
import { hasLearningRecords, ONBOARDING_SEEN_KEY, shouldShowOnboarding, startOnboardingFlow } from '@/v3/onboarding/flow'
import { createRealOnboardingServices } from '@/v3/onboarding/realServices'
import { applySavedAppearance } from '@/v3/shell/appearance'
import { installQuitFallback } from '@/v3/shell/quitFallback'
import { readPreference, savePreference } from '@/v3/shell/progress'
import { applySavedSkin } from '@/v3/skins/crayon'

// Before the first paint, so the remembered skin, reading size and motion are on from the start.
applySavedSkin()
applySavedAppearance()
// The Mac app may quit while the first-run guide is up, before the app's own quit handler exists.
if (isMacApp) installQuitFallback()

// The guide opens once, on the Mac app's first launch; dev pages and tests go straight to the app
// unless `?onboarding=1` asks for it. An archive that already has learning records (moved from another
// install, or after the WebView's storage changed with the port) is not a first launch: the guide stays
// closed and is marked seen. 设置 › 再看一遍引导 still opens it.
const firstRun = shouldShowOnboarding({ search: window.location.search, eligible: isMacApp, seen: readPreference(ONBOARDING_SEEN_KEY) === '1' })
const asked = new URLSearchParams(window.location.search).get('onboarding') === '1'
let records: Promise<Partial<LearnRecords>> | undefined
const readRecords = () => records ??= fetchJson<Partial<LearnRecords>>('/api/learn/records')
startOnboardingFlow({
  showAtStart: !firstRun || asked ? firstRun : readRecords().then((value) => {
    if (!hasLearningRecords(value)) return true
    savePreference(ONBOARDING_SEEN_KEY, '1')
    return false
  }),
  // The start-up read is used once; a recheck, or the guide opened again from 设置, reads the settings afresh.
  createServices: () => createRealOnboardingServices({ settings: () => { const read = readRecords(); records = undefined; return read.then((value) => value.settings) } }),
  // A throw while mounting becomes a rejection, which the flow handles.
  loadApp: () => Promise.resolve().then(mountApp),
  markSeen: () => savePreference(ONBOARDING_SEEN_KEY, '1'),
})
