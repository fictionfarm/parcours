import { useEffect, useState, type ReactNode } from 'react'
import { RecordingTurn } from '../speaking/RecordingTurn'
import type { TimedTake } from '../speaking/useTimedRecording'
import type { ListeningRetell } from '../learn/types'
import { useDraftState, type ListeningDraft } from './session'
import { ScrollArea } from '../ui/ScrollArea'
import { usePlayer } from '../shell/playerContext'

export function ListeningRetellForm({ draft, ready, machine, comparison = true, onSubmit, onSkip, preparation, preparingSince, preparationError }: {
  preparation?: ReactNode; preparingSince?: number; preparationError?: string
  draft: ListeningDraft; ready: boolean; machine: boolean; comparison?: boolean; onSubmit: (value: ListeningRetell) => void; onSkip: () => void
}) {
  const [typed, setTyped] = useDraftState(draft, 'retellTyped', false), [text, setText] = useDraftState(draft, 'retellText', '')
  const [take, setTake] = useDraftState<TimedTake | undefined>(draft, 'retellTake'), [active, setActive] = useState(false), [error, setError] = useState('')
  const { player, source } = usePlayer()
  const [clock, setClock] = useState(Date.now), [opened] = useState(Date.now)
  const waited = Math.max(0, Math.floor((clock - (preparingSince ?? opened)) / 1000))
  useEffect(() => {
    if (ready) return
    const timer = window.setInterval(() => setClock(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [ready])
  useEffect(() => {
    if (!source?.key || !active) return
    const key = source.key
    player.suspend(key, true)
    return () => player.suspend(key, false)
  }, [active, player, source?.key])
  return <section className="page5-stack listening5-retell" aria-label="听后复述">
    <ScrollArea className="page5-scroll" label="复述录音与文字">
    {preparation}
    <RecordingTurn maximum={240} take={take} onTake={setTake} transcript={text} onTranscript={setText} onActivity={setActive}
      typed={typed} beforeStart={() => player.pause()} onType={() => { setTyped(true); setActive(false) }} label="复述" inputLabel="直接输入复述" />
    <p className="note3">{!comparison ? '这组没有核对过的复述要点，复述只保存，不对照。' : machine ? '机器转写没有可靠原文要点，这次只保存复述文字，不作内容判断。' : '提交后在后台对照要点，交卷后才显示反馈。不打分，不评发音。'}</p>
    {error && <p role="alert" className="error3">{error}</p>}
    </ScrollArea>
    <div className="page5-footer listening5-retell-actions">
      {!ready && <p id="retell-wait" className="note3" role="timer" aria-label="提交复述等待原因">{preparationError ? '题目准备失败，请在上方重试出题；' : '题目还在准备，'}已等 {waited} 秒；准备好后可以提交。</p>}
      <div className="row3">
      {/* One primary at a time: the recorder's own button leads until there is something to submit. */}
      <button type="button" className={`btn3${typed || take ? ' primary' : ''}`} disabled={active || !ready || !(typed || take)} aria-describedby={!ready ? 'retell-wait' : undefined} onClick={() => {
        if (!text.trim()) { setError('先写下复述或改正转写文字。'); document.getElementById('speaking-transcript')?.focus(); return }
        onSubmit({ mode: typed ? 'typed' : 'spoken', text, ...(!typed && take ? { seconds: take.seconds } : {}) })
      }}>提交复述，开始答题</button>
      <button type="button" className="btn3 quiet" onClick={onSkip}>跳过复述</button>
      </div>
    </div>
  </section>
}
