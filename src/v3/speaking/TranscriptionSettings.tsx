import { useEffect, useState } from 'react'
import { speakingApi, type TranscriptionStatus } from '../api'

export function TranscriptionSettings() {
  const [status, setStatus] = useState<TranscriptionStatus>()
  const [error, setError] = useState<string>()
  const [pending, setPending] = useState(false)
  const [generation, setGeneration] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    let timer: number | undefined
    const refresh = async () => {
      try {
        const value = await speakingApi.status(controller.signal)
        if (!controller.signal.aborted) {
          setStatus(value); setError(undefined)
          if (value.download && ['downloading', 'verifying'].includes(value.download.state)) timer = window.setTimeout(() => void refresh(), 1000)
        }
      } catch (reason) { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '转写状态读取失败。') }
    }
    void refresh()
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [generation])
  const action = async (id?: string) => {
    setPending(true); setError(undefined)
    try { if (id) await speakingApi.download(id); else await speakingApi.cancelDownload(); setGeneration((value) => value + 1) }
    catch (reason) { setError(reason instanceof Error ? reason.message : '模型下载失败。') }
    finally { setPending(false) }
  }
  const downloading = status?.download && ['downloading', 'verifying'].includes(status.download.state)
  return <fieldset id="transcription"><legend>语音转写</legend>
    <p className="note3">录音只在本机转成文字；首次使用先下载模型。</p>
    {status && !status.engine.available && <p className="error3">{status.engine.message ?? '本机转写引擎不可用，请检查应用安装。'}</p>}
    {error && <p className="error3" role="alert">{error}</p>}
    {!status && !error && <p role="status">正在检查转写模型…</p>}
    {status?.models.map((model) => <div key={model.id}><p>{model.label} · {model.installed ? '已安装' : `约 ${Math.round(model.expectedBytes / 1_000_000)} MB`}</p>
      {!model.installed && <button type="button" className="btn3" data-motion-busy={pending || Boolean(downloading && status?.download?.modelId === model.id)} disabled={pending || Boolean(downloading)} onClick={() => void action(model.id)}>下载{model.recommended ? '推荐' : '轻量'}模型</button>}</div>)}
    {downloading && <p role="status">{status.download?.state === 'verifying' ? '正在核验模型…' : `已下载 ${Math.round((status.download?.receivedBytes ?? 0) / 1_000_000)} MB`} <button type="button" className="btn3 quiet" disabled={pending} onClick={() => void action()}>取消下载</button></p>}
    {status?.download?.state === 'failed' && <p className="error3" role="alert">{status.download.error ?? '模型下载失败，请重试。'}</p>}
    <p><button type="button" className="btn3 quiet" disabled={pending} onClick={() => setGeneration((value) => value + 1)}>重新检查转写模型</button></p>
  </fieldset>
}
