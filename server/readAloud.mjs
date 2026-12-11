// POST /api/speech/french: which service reads (设置 › 语音与朗读 › 法语朗读; server/voicePreferences.mjs).
import { googleSynthesizeFrench } from './googleVoice.mjs'
import { speechInput, synthesizeFrench } from './speech.mjs'
import { speechServiceOf } from './voicePreferences.mjs'

/** POST /api/speech/french. Google reads only when it is chosen in 设置 and the learner clicked to hear this text
    (`onDemand: true`); automatic reading and prefetching send no flag and stay on this Mac. A Google failure is
    reported, never read locally instead. */
export async function readAloud(payload, { signal, settings, local = synthesizeFrench, google = googleSynthesizeFrench } = {}) {
  const { text, speed } = speechInput(payload?.text, payload?.speed ?? 1)
  const service = payload?.onDemand === true ? speechServiceOf(await settings?.().catch(() => ({}))) : 'local'
  return service === 'google' ? google(text, speed, { signal }) : local(text, speed, { signal })
}
