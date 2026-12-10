import { useEffect, useRef, type KeyboardEvent } from 'react'

export type ResetArchiveStage = 'review' | 'confirm' | 'resetting'

interface ResetArchiveDialogProps {
  stage: ResetArchiveStage
  backupStatus: 'saved' | 'downloaded'
  counts: {
    tasks: number
    vocabulary: number
    writing: number
    errors: number
  }
  phrase: string
  error: string
  onPhraseChange: (value: string) => void
  onContinue: () => void
  onCancel: () => void
  onConfirm: () => void
}

export function ResetArchiveDialog({
  stage,
  backupStatus,
  counts,
  phrase,
  error,
  onPhraseChange,
  onContinue,
  onCancel,
  onConfirm,
}: ResetArchiveDialogProps) {
  const dialog = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
      previousFocus?.focus()
    }
  }, [])

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      dialog.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [stage])

  useEffect(() => {
    if (stage === 'resetting') return
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onCancel()
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [onCancel, stage])

  const keepFocusInside = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return
    const focusable = Array.from(dialog.current?.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled)',
    ) ?? [])
    if (focusable.length < 2) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <div className="reset-dialog-backdrop">
      <div
        ref={dialog}
        className="reset-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="reset-dialog-title"
        aria-describedby="reset-dialog-description"
        onKeyDown={keepFocusInside}
      >
        {stage === 'review' ? (
          <>
            <span className="reset-dialog-step">步骤 1 / 2 · 备份确认</span>
            <h2 id="reset-dialog-title">备份已经准备好</h2>
            <p id="reset-dialog-description">
              {backupStatus === 'saved'
                ? 'macOS 已确认备份保存成功。核对下面的数据范围后，才能进入最后确认。'
                : '备份文件已经生成。核对下面的数据范围后，才能进入最后确认。'}
            </p>
            <dl className="reset-dialog-counts">
              <div><dt>任务</dt><dd>{counts.tasks}</dd></div>
              <div><dt>词汇</dt><dd>{counts.vocabulary}</dd></div>
              <div><dt>写作</dt><dd>{counts.writing}</dd></div>
              <div><dt>错误</dt><dd>{counts.errors}</dd></div>
            </dl>
            <p className="reset-dialog-warning">继续不会立即删除；下一步仍需输入 RESET。</p>
            <div className="reset-dialog-actions">
              <button data-autofocus className="button button-secondary" type="button" onClick={onCancel}>取消重置</button>
              <button className="button button-danger" type="button" onClick={onContinue}>继续最终确认</button>
            </div>
          </>
        ) : null}

        {stage === 'confirm' ? (
          <>
            <span className="reset-dialog-step">步骤 2 / 2 · 永久清除</span>
            <h2 id="reset-dialog-title">输入 RESET 才能清除</h2>
            <p id="reset-dialog-description">
              这会清除计划、学习证据、词汇、语法、写作、听力与错误日志，并同步清空本机档案镜像。
            </p>
            <label className="reset-dialog-phrase">
              确认短语
              <input
                data-autofocus
                value={phrase}
                autoComplete="off"
                spellCheck={false}
                placeholder="RESET"
                onChange={(event) => onPhraseChange(event.target.value)}
              />
            </label>
            {error ? <p className="reset-dialog-error" role="alert">{error}</p> : null}
            <div className="reset-dialog-actions">
              <button className="button button-secondary" type="button" onClick={onCancel}>保留学习档案</button>
              <button className="button button-danger" type="button" disabled={phrase !== 'RESET'} onClick={onConfirm}>
                永久清除学习档案
              </button>
            </div>
          </>
        ) : null}

        {stage === 'resetting' ? (
          <>
            <span className="reset-dialog-step">正在执行</span>
            <h2 id="reset-dialog-title">正在安全重置</h2>
            <p id="reset-dialog-description">正在先清空本机档案镜像，再以一个事务清除应用内数据。请不要关闭 Parcours。</p>
            <div className="reset-dialog-progress" role="status"><i aria-hidden="true" />正在核对本机档案…</div>
          </>
        ) : null}
      </div>
    </div>
  )
}
