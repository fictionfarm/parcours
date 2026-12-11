import { useEffect, useState } from 'react'
import { api, type SpeechStatus } from '@/lib/api'
import { SpeakButton } from './SpeakButton'
export function SpeechSettings() {
  const [status, setStatus] = useState<SpeechStatus>(), [error, setError] = useState(''), [retry, setRetry] = useState(0)
  useEffect(() => {
    let alive = true
    void api.speechStatus().then((value) => { if (alive) { setStatus(value); setError('') } }).catch((reason: unknown) => { if (alive) setError(reason instanceof Error ? reason.message : '无法检查朗读模型。') })
    return () => { alive = false }
  }, [retry])
  return <fieldset id="speech"><legend>本机朗读模型</legend>
    <p>{status?.voice.name ?? '本机语音模型'} · {status ? status.available ? '已准备好' : '暂不可用' : '正在检查…'}</p>
    <p className="note3" role="status">{status?.message}</p>
    {error && <p className="error3" role="alert">{error}</p>}
    <div className="row3"><button type="button" className="btn3 quiet" onClick={() => setRetry((n) => n + 1)}>重新检查朗读模型</button>{status?.available && <SpeakButton text="Bonjour, bienvenue dans Benjour." label="试听" />}</div>
  </fieldset>
}
