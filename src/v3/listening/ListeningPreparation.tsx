import { useEffect, useState } from 'react'
import { LISTENING_PREPARATION_STAGES, listeningPreparationSeconds, type ListeningProgress } from './preparation'

export function ListeningPreparation({ effort, progress, onListenOnly }: {
  effort?: string; progress?: ListeningProgress; onListenOnly: () => void
}) {
  const [clock, setClock] = useState(() => ({ wall: Date.now(), monotonic: performance.now() }))
  const [start] = useState(clock.monotonic)
  const seconds = Math.max(0, Math.floor((progress?.startedAt ? clock.wall - progress.startedAt : clock.monotonic - start) / 1000))
  useEffect(() => {
    const timer = window.setInterval(() => setClock({ wall: Date.now(), monotonic: performance.now() }), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const expected = progress?.estimatedSeconds ?? listeningPreparationSeconds(progress?.reasoningEffort ?? effort)
  const slow = seconds > expected * 2
  return <div>
    <p role="status">{progress ? LISTENING_PREPARATION_STAGES[progress.stage] : '正在准备题目'}…按当前推理强度，预计约 {Math.max(1, Math.round(expected / 60))} 分钟。可以先播放第一遍。</p>
    <p className="note3" role="timer" aria-label="出题已等待时间">已等待 {seconds} 秒</p>
    {slow && <><p role="status">比平常慢，可以继续等，也可以先只听。</p>
      <button type="button" className="btn3 quiet" onClick={onListenOnly}>先只听</button></>}
  </div>
}
