import { courseLabel } from '@/legacy/labels'
import { CODEX_MODEL, CODEX_DEFAULT_EFFORT, CODEX_EFFORT_LABELS, validateCodexEffort } from '../../../server/codexPreferences.mjs'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { emptyBackupFrom, exportBackup, readBackupFile, validateBackup } from '@/db/backup'
import { db } from '@/db/db'
import { reschedulePlan, resetLearnerData } from '@/db/seed'
import { toLocalISODate } from '@/lib/dates'
import { downloadJson } from '@/legacy/archiveDownload'
import { formText } from '@/legacy/formValues'
import { useSyncStatus } from '@/legacy/useArchiveSyncStatus'
import { localSyncClient, restoreBackupWithSync } from '@/sync/client'
import { api, type AIStatus, type PrivateLibraryCatalog, type SpeechStatus } from '@/lib/api'
import { speakFrench, stopFrenchSpeech } from '@/legacy/speechPreview'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ResetArchiveDialog,
  type ResetArchiveStage,
} from './ResetArchiveDialog'
import type { BackupPayload, Level } from '@/types/domain'

const appVersion = __APP_VERSION__

export function SettingsPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const sync = useSyncStatus()
  const settings = useLiveQuery(
    async () => (await db.settings.get('primary')) ?? null,
    [],
    undefined,
  )
  const storedTasks = useLiveQuery(() => db.tasks.toArray())
  const storedProjects = useLiveQuery(() => db.writingProjects.toArray())
  const storedVocabulary = useLiveQuery(() => db.vocabulary.toArray())
  const storedErrors = useLiveQuery(() => db.errors.toArray())
  const tasks = storedTasks ?? []
  const projects = storedProjects ?? []
  const vocabulary = storedVocabulary ?? []
  const errors = storedErrors ?? []
  const preference = useLiveQuery(() => db.preferences.get('primary'))
  const [startDateDraft, setStartDateDraft] = useState<string | null>(null)
  const [usage, setUsage] = useState<string>('正在读取…')
  const [message, setMessage] = useState(
    '数据保存在这台 Mac；建议定期导出一份完整备份。',
  )
  const [aiStatus, setAiStatus] = useState<AIStatus>()
  const [speechStatus, setSpeechStatus] = useState<SpeechStatus>()
  const [privateLibrary, setPrivateLibrary] = useState<PrivateLibraryCatalog | null>()
  const [speechBusy, setSpeechBusy] = useState(false)
  const speechPreviewRun = useRef(0)
  const [aiBusy, setAiBusy] = useState(false)
  const [importBusy, setImportBusy] = useState(false)
  const importingRef = useRef(false)
  const importInputRef = useRef<HTMLInputElement>(null)
  const [pendingReset, setPendingReset] = useState<BackupPayload>()
  const [resetStage, setResetStage] = useState<
    'idle' | 'exporting' | ResetArchiveStage
  >('idle')
  const [resetBackupStatus, setResetBackupStatus] = useState<
    'saved' | 'downloaded'
  >('saved')
  const [resetPhrase, setResetPhrase] = useState('')
  const [resetError, setResetError] = useState('')
  const [settingsSection, setSettingsSection] = useState<
    'ai' | 'speech' | 'study' | 'archive'
  >(searchParams.get('section') === 'archive' ? 'archive' : 'ai')

  const [archivePanel, setArchivePanel] = useState(0)
  const [studyPanel, setStudyPanel] = useState(0)

  const startDate = startDateDraft ?? settings?.startDate ?? ''
  const selectedEffort = preference?.aiReasoningEffort ?? CODEX_DEFAULT_EFFORT
  useEffect(() => {
    void navigator.storage
      ?.estimate()
      .then((estimate) => {
        const used = estimate.usage ?? 0
        const quota = estimate.quota ?? 0
        const format = (bytes: number) =>
          `${(bytes / 1024 / 1024).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`
        setUsage(quota ? `${format(used)} / ${format(quota)}` : format(used))
      })
      .catch(() => setUsage('系统未提供容量信息'))
  }, [])

  useEffect(() => {
    let live = true
    api.privateLibrary().then((catalog) => {
      if (live) setPrivateLibrary(catalog)
    }).catch(() => {
      if (live) setPrivateLibrary(null)
    })
    return () => { live = false }
  }, [])

  useEffect(() => {
    let live = true
    api.speechStatus().then((status) => {
      if (live) setSpeechStatus(status)
    }).catch(() => {
      if (live) setSpeechStatus({
        available: false,
        voice: {
          id: '—', name: '语音暂不可用', language: 'fr-FR', gender: 'female',
          sampleRate: 0, modelBytes: 0, license: '—', source: '—',
        },
      })
    })
    return () => {
      live = false
      stopFrenchSpeech()
    }
  }, [])

  const refreshAIStatus = useCallback(async () => {
    try {
      setAiStatus(await api.aiStatus())
    } catch (error) {
      setAiStatus({
        configured: false,
        source: null,
        models: [],
        message: error instanceof Error ? error.message : '本地服务不可用。',
      })
    }
  }, [])

  useEffect(() => {
    let live = true
    api
      .aiStatus()
      .then((status) => {
        if (live) setAiStatus(status)
      })
      .catch((error) => {
        if (live)
          setAiStatus({
            configured: false,
            source: null,
            models: [],
            message:
              error instanceof Error ? error.message : '本地服务不可用。',
          })
      })
    return () => {
      live = false
    }
  }, [])

  const chooseReasoningEffort = async (value: string) => {
    if (!aiStatus?.reasoningEfforts?.includes(value) || aiBusy) return
    setAiBusy(true)
    try {
      const aiReasoningEffort = validateCodexEffort(value)
      await db.transaction('rw', db.preferences, async () => {
        const current = await db.preferences.get('primary')
        await db.preferences.put({ ...current, id: 'primary', aiReasoningEffort, updatedAt: new Date().toISOString() })
      })
      setMessage(`推理强度已设为 ${CODEX_EFFORT_LABELS[aiReasoningEffort]}，下次 AI 请求生效。`)
    } catch (error) { setMessage(error instanceof Error ? error.message : '推理强度未保存，请重试。') }
    finally { setAiBusy(false) }
  }

  const chooseSpeechSpeed = async (speechSpeed: number) => {
    if (![0.85, 1, 1.15].includes(speechSpeed)) return
    await db.preferences.put({
      ...(preference ?? {}),
      id: 'primary',
      speechSpeed,
      updatedAt: new Date().toISOString(),
    })
    setMessage(`朗读速度已设为 ${speechSpeed === 1 ? '标准' : speechSpeed < 1 ? '舒缓' : '稍快'}；所有法语女声朗读立即使用此速度。`)
  }

  const previewSpeech = async () => {
    const run = ++speechPreviewRun.current
    if (speechBusy) {
      stopFrenchSpeech()
      setSpeechBusy(false)
      setMessage('试听已停止。')
      return
    }
    setSpeechBusy(true)
    setMessage('正在本机准备自然女声，首次使用需要加载模型…')
    try {
      await speakFrench('Bonjour ! Je m’appelle Camille. Aujourd’hui, nous allons apprendre le français ensemble, tranquillement, à notre rythme.')
      if (run === speechPreviewRun.current) setMessage('法语自然女声试听完成。')
    } catch (error) {
      if (run === speechPreviewRun.current) setMessage(error instanceof Error ? error.message : '法语女声试听失败。')
    } finally {
      if (run === speechPreviewRun.current) setSpeechBusy(false)
    }
  }

  const changeSchedule = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!startDate || startDate === settings?.startDate) return
    const completedCount = tasks.filter(
      (task) => task.status === 'completed',
    ).length
    const detail = completedCount
      ? `已有 ${completedCount} 个完成任务；它们的完成记录和原日期会保留，其余任务会重新排期。`
      : '320 个任务会按新的开始日重新排期。'
    if (!window.confirm(`${detail}\n\n继续吗？`)) return
    await reschedulePlan(startDate)
    setStartDateDraft(null)
    setMessage(`计划已从 ${startDate} 重新排期；完成记录未移动。`)
  }

  const changeLearnerProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!settings) return
    const values = new FormData(event.currentTarget)
    const currentLevel = formText(values, 'currentLevel') as Level
    const targetLevel = formText(values, 'targetLevel') as Exclude<
      Level,
      'diagnostic'
    >
    const currentLevelChanged = currentLevel !== settings.currentLevel
    const targetLevelChanged = targetLevel !== settings.targetLevel
    if (!currentLevelChanged && !targetLevelChanged) {
      setMessage('档案内容没有变化；诊断来源与最近诊断记录保持不变。')
      return
    }
    const now = new Date().toISOString()
    const legacyDiagnosticLevel =
      settings.placementMode === 'diagnostic' &&
      settings.currentLevel !== 'diagnostic'
        ? settings.currentLevel
        : undefined
    const legacyDiagnosticUpdatedAt =
      settings.placementMode === 'diagnostic'
        ? settings.placementUpdatedAt
        : undefined
    await db.settings.put({
      ...settings,
      currentLevel,
      targetLevel,
      placementMode: currentLevelChanged
        ? 'self-assessed'
        : settings.placementMode,
      placementUpdatedAt: currentLevelChanged
        ? now
        : settings.placementUpdatedAt,
      diagnosticLevel:
        settings.diagnosticLevel ?? legacyDiagnosticLevel,
      diagnosticUpdatedAt:
        settings.diagnosticUpdatedAt ?? legacyDiagnosticUpdatedAt,
      updatedAt: now,
    })
    setMessage(
      `${currentLevelChanged ? `当前程度已按用户调整为 ${currentLevel}` : `当前程度仍为 ${currentLevel}`}，目标为 ${targetLevel}。已有课程位置和记录保留；改程度不会跳课。可在课程目录选择合适的课程，或完成诊断重新确定起点。`,
    )
  }

  const exportNow = async () => {
    try {
      const backup = await exportBackup()
      const result = await downloadJson(
        `parcours-${toLocalISODate(new Date(backup.exportedAt))}.parcours-backup.json`,
        backup,
      )
      setMessage(
        result.status === 'cancelled'
          ? '已取消导出；学习档案没有变化。'
          : '完整学习档案已导出。',
      )
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : '导出失败；学习档案没有变化。',
      )
    }
  }

  const importNow = async (file?: File) => {
    if (!file || importingRef.current) return
    importingRef.current = true
    setImportBusy(true)
    try {
      const preview = validateBackup(await readBackupFile(file))
      const summary = `${preview.data.tasks.length} 个任务、${preview.data.vocabulary.length} 个词条、${preview.data.writingProjects.length} 篇写作`
      if (
        !window.confirm(
          `将用备份替换当前本机学习档案。\n\n${summary}\n\n继续吗？`,
        )
      )
        return
      const repaired = await restoreBackupWithSync(preview)
      setMessage(
        repaired
          ? '导入完成，学习档案已恢复。'
          : '学习档案已导入，但排期与证据校正未完成；请重新打开 Parcours 后复核。',
      )
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : '导入失败，当前数据未改变。',
      )
    } finally {
      importingRef.current = false
      setImportBusy(false)
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  const startReset = async () => {
    setResetStage('exporting')
    setResetError('')
    try {
      const backup = await exportBackup()
      const result = await downloadJson(
        `parcours-before-reset-${toLocalISODate(new Date(backup.exportedAt))}.parcours-backup.json`,
        backup,
      )
      if (result.status === 'cancelled') {
        setMessage('备份保存已取消；学习档案没有重置。')
        setResetStage('idle')
        return
      }
      setPendingReset(backup)
      setResetBackupStatus(result.status)
      setResetPhrase('')
      setResetStage('review')
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : '备份未能保存；学习档案没有重置。',
      )
      setResetStage('idle')
    }
  }

  const closeReset = useCallback(() => {
    setPendingReset(undefined)
    setResetPhrase('')
    setResetError('')
    setResetStage('idle')
    setMessage('重置已取消；刚才保存的备份仍可使用。')
  }, [])

  const confirmReset = async () => {
    const backup = pendingReset
    if (!backup || resetPhrase !== 'RESET') return
    setResetStage('resetting')
    setResetError('')
    try {
      const empty = emptyBackupFrom(backup)
      await localSyncClient.commitDestructiveReset(backup, empty, () =>
        resetLearnerData(),
      )
      setPendingReset(undefined)
      void navigate('/', { replace: true, state: { resetComplete: true } })
    } catch (error) {
      const detail = error instanceof Error ? error.message : '未知错误'
      setResetError(`重置未执行：${detail}`)
      setMessage(`重置未执行，原学习档案仍然保留：${detail}`)
      setResetStage('confirm')
    }
  }

  const resetCounts = pendingReset?.data

  if (
    settings === undefined ||
    storedTasks === undefined ||
    storedProjects === undefined ||
    storedVocabulary === undefined ||
    storedErrors === undefined
  ) {
    return (
      <div className="app-loading" role="status">
        正在读取设置与本机档案…
      </div>
    )
  }

  const recentDiagnosticLevel = settings
    ? settings.diagnosticLevel ??
      (settings.placementMode === 'diagnostic' &&
      settings.currentLevel !== 'diagnostic'
        ? settings.currentLevel
        : undefined)
    : undefined
  const recentDiagnosticUpdatedAt = settings
    ? settings.diagnosticUpdatedAt ??
      (settings.placementMode === 'diagnostic'
        ? settings.placementUpdatedAt
        : undefined)
    : undefined

  return (
    <>
      <div className={`settings-page ${settings ? '' : 'standalone-settings'}`}>
        {!settings ? (
          <Link className="v2-back" to="/">
            ← 返回开始页
          </Link>
        ) : null}
        <header className="page-header">
          <div>
            <h1>设置与备份</h1>
            <p>更改排期、检查本机数据，并安全迁移你的学习档案。</p>
          </div>
        </header>
        <p className="live-message inline-message" aria-live="polite">
          {message}
        </p>
        <nav className="settings-section-tabs" aria-label="设置分区">
          {([
            ['ai', 'Codex 模型'],
            ['speech', '朗读女声'],
            ['study', '计划与程度'],
            ['archive', '本地档案'],
          ] as const).map(([section, label]) => (
            <button
              key={section}
              className={settingsSection === section ? 'is-active' : ''}
              type="button"
              aria-pressed={settingsSection === section}
              onClick={() => setSettingsSection(section)}
            >
              {label}
            </button>
          ))}
        </nav>
        {settingsSection === 'archive' || settingsSection === 'study' ? <nav className="settings-panel-tabs" aria-label="设置内容分页">{(settingsSection === 'archive' ? ['数据与备份', '个人资料库', '数据边界', '重置档案'] : ['程度与目标', '开始日期']).map((label, index) => <button key={label} type="button" aria-pressed={(settingsSection === 'archive' ? archivePanel : studyPanel) === index} onClick={() => settingsSection === 'archive' ? setArchivePanel(index) : setStudyPanel(index)}>{label}</button>)}</nav> : null}
        <div className={`settings-grid is-${settingsSection} archive-panel-${archivePanel} study-panel-${studyPanel}`}>
          {settingsSection === 'ai' ? (
          <section className="settings-card ai-settings-card">
            <span className="eyebrow">智能模型</span>
            <h2>Codex · GPT-6 Astra</h2>
            <div className={`ai-connection ${aiStatus?.reachable ? 'is-ready' : ''}`}>
              <span>{aiStatus === undefined ? '正在检查 Codex 登录与模型' : aiStatus.message}</span>
              <strong>{CODEX_MODEL}</strong>
            </div>
            <label className="ai-model-choice">
              推理强度
              <select aria-label="推理强度" aria-describedby="ai-effort-help" value={selectedEffort}
                disabled={!aiStatus?.reachable || aiBusy || !aiStatus.reasoningEfforts?.length}
                onChange={(event) => void chooseReasoningEffort(event.target.value)}>
                {!aiStatus?.reasoningEfforts?.includes(selectedEffort) ? <option value={selectedEffort}>{CODEX_EFFORT_LABELS[selectedEffort]}{aiStatus?.reachable ? ' · 当前不可用' : ''}</option> : null}
                {aiStatus?.reasoningEfforts?.map((effort) => <option key={effort} value={effort}>{CODEX_EFFORT_LABELS[validateCodexEffort(effort)]}</option>)}
              </select>
              <small id="ai-effort-help">默认低强度。更高强度通常需要更多时间与额度；生成、修题、核对和写作反馈统一使用你的选择。</small>
            </label>
            <p>使用这台 Mac 已登录的 Codex 和 ChatGPT 订阅。只有你主动使用 AI 功能时，相关文本才会发送；本机语音转写保持离线。</p>
            <button type="button" className="v2-button ghost" onClick={() => void refreshAIStatus()}>重新检查连接</button>
          </section>
          ) : null}
          {settingsSection === 'speech' ? (
            <section className="settings-card speech-settings-card">
              <span className="eyebrow">本机语音</span>
              <h2>法语朗读女声</h2>
              <div className={`ai-connection ${speechStatus?.available ? 'is-ready' : ''}`}>
                <span>
                  {speechStatus === undefined
                    ? '正在检查内置语音模型'
                    : speechStatus.available
                      ? '模型完整，可离线使用'
                      : '模型文件不完整'}
                </span>
                <strong>{speechStatus?.voice.name ?? '正在读取声线'} · 女声</strong>
              </div>
              <dl className="speech-model-specs">
                <div><dt>模型</dt><dd>{speechStatus?.voice.id ?? '—'}</dd></div>
                <div><dt>语言</dt><dd>{speechStatus?.voice.language ?? 'fr-FR'}</dd></div>
                <div><dt>采样率</dt><dd>{((speechStatus?.voice.sampleRate ?? 0) / 1000).toFixed(2)} kHz</dd></div>
                <div><dt>体积</dt><dd>{((speechStatus?.voice.modelBytes ?? 0) / 1024 / 1024).toFixed(1)} MB</dd></div>
                <div><dt>授权</dt><dd>{speechStatus?.voice.license ?? '—'}</dd></div>
                <div><dt>来源</dt><dd>{speechStatus?.voice.source ?? '—'}</dd></div>
              </dl>
              <div className="speech-settings-actions">
                <label>
                  朗读速度
                  <select
                    aria-label="朗读速度"
                    value={String(preference?.speechSpeed ?? 1)}
                    onChange={(event) => void chooseSpeechSpeed(Number(event.target.value))}
                  >
                    <option value="0.85">舒缓 · 0.85×</option>
                    <option value="1">标准 · 1.00×</option>
                    <option value="1.15">稍快 · 1.15×</option>
                  </select>
                </label>
                <button
                  className="button button-dark"
                  type="button"
                  disabled={!speechStatus?.available}
                  onClick={() => void previewSpeech()}
                >
                  {speechBusy ? '停止试听' : '试听自然女声'}
                </button>
              </div>
              <p>{speechStatus?.message}</p>
              <p>语音在这台 Mac 上离线生成；朗读文本不会发送给 Codex 或 Hugging Face。停止试听也会取消正在生成的语音。</p>
            </section>
          ) : null}
          {settingsSection === 'study' ? (
            <>
          <section className="settings-card">
            <span className="eyebrow">计划</span>
            <h2>参考排期（按周安排）</h2>
            <form onSubmit={(event) => void changeSchedule(event)}>
              <label>
                计划开始日
                <input
                  type="date"
                  value={startDate}
                  onChange={(event) => setStartDateDraft(event.target.value)}
                  required
                />
              </label>
              <button
                className="button button-dark"
                disabled={!startDate || startDate === settings?.startDate}
              >
                重新排期
              </button>
            </form>
            <p>
              完成任务保留原日期；未完成任务按每周五类活动重新计算参考日期。课程仍按实际学习完成情况推进。
            </p>
          </section>
          {settings ? (
            <section className="settings-card">
              <span className="eyebrow">学习者档案</span>
              <h2>程度与目标</h2>
              <form onSubmit={(event) => void changeLearnerProfile(event)}>
                <label>
                  当前程度
                  <select
                    name="currentLevel"
                    defaultValue={settings.currentLevel}
                  >
                    <option value="diagnostic">尚待诊断</option>
                    <option>A1</option>
                    <option>A2</option>
                    <option>B1</option>
                    <option>B2</option>
                  </select>
                </label>
                <label>
                  目标程度
                  <select
                    name="targetLevel"
                    defaultValue={settings.targetLevel}
                  >
                    <option>A1</option>
                    <option>A2</option>
                    <option>B1</option>
                    <option>B2</option>
                  </select>
                </label>
                <button className="button button-dark">保存档案</button>
              </form>
              <p>
                当前程度来源：
                {settings.placementMode === 'diagnostic'
                  ? '真实诊断作答'
                  : '用户调整'}{' '}
                · 最近更新{' '}
                {new Date(settings.placementUpdatedAt).toLocaleDateString(
                  'zh-CN',
                )}
              </p>
              {recentDiagnosticLevel &&
              settings.placementStartWeek &&
              settings.placementTotal ? (
                <div
                  className="settings-placement-result"
                  aria-label="最近诊断结果"
                >
                  <div>
                    <span>诊断等级</span>
                    <strong>{recentDiagnosticLevel}</strong>
                  </div>
                  <div>
                    <span>答题结果</span>
                    <strong>
                      {settings.placementCorrect ?? 0}
                      <small> / {settings.placementTotal}</small>
                    </strong>
                  </div>
                  <div>
                    <span>建议起点</span>
                    <strong>
                      {courseLabel(settings.placementStartWeek)}
                    </strong>
                  </div>
                  <p>
                    {recentDiagnosticUpdatedAt
                      ? `诊断于 ${new Date(recentDiagnosticUpdatedAt).toLocaleDateString('zh-CN')} · `
                      : ''}
                    {settings.placementConfidence === 'high'
                      ? '高可信度'
                      : '中等可信度'}{' '}
                    · 正确率{' '}
                    {Math.round((settings.placementAccuracy ?? 0) * 100)}
                    %；建议起点之前的任务已标记为诊断免修，不再计入未完成进度。
                  </p>
                </div>
              ) : null}
            </section>
          ) : null}
            </>
          ) : null}
          {settingsSection === 'archive' ? (
            <>
          <section className="settings-card" id="private-library">
            <span className="eyebrow">私人正文</span>
            <h2>个人资料库</h2>
            <div className={`ai-connection ${privateLibrary?.configured ? 'is-ready' : ''}`}>
              <span>
                {privateLibrary === undefined
                  ? '正在检查本机资料'
                  : privateLibrary === null
                    ? '正文状态读取失败'
                    : privateLibrary.configured
                    ? '已自动接入'
                    : '尚未找到正文'}
              </span>
              <strong>
                {privateLibrary
                  ? `${privateLibrary.counts.personalDocuments} 份文档 · ${privateLibrary.counts.magazines} 期杂志`
                  : '—'}
              </strong>
            </div>
            <p>
              正文目录：
              <code>~/Library/Application Support/Parcours/library/Personal</code>
            </p>
            <Link className="button button-secondary" to="/resources?shelf=private">
              查看私人书架
            </Link>
          </section>
          <section className="settings-card data-card">
            <span className="eyebrow">本地档案</span>
            <h2>数据概览</h2>
            <dl>
              <div>
                <dt>任务</dt>
                <dd>{tasks.length}</dd>
              </div>
              <div>
                <dt>词汇</dt>
                <dd>{vocabulary.length}</dd>
              </div>
              <div>
                <dt>写作</dt>
                <dd>{projects.length}</dd>
              </div>
              <div>
                <dt>错误</dt>
                <dd>{errors.length}</dd>
              </div>
              <div>
                <dt>本地空间</dt>
                <dd>{usage}</dd>
              </div>
              <div>
                <dt>本机档案</dt>
                <dd>{sync.label}</dd>
              </div>
              <div>
                <dt>版本</dt>
                <dd>{appVersion} · macOS</dd>
              </div>
            </dl>
            <p className={`sync-detail is-${sync.phase}`}>{sync.detail}</p>
            <div className="settings-data-actions" aria-busy={importBusy}>
              <button
                className="button button-primary"
                type="button"
                onClick={() => void exportNow()}
              >
                导出完整备份
              </button>
              <button
                className="button button-secondary"
                type="button"
                disabled={importBusy}
                onClick={() => importInputRef.current?.click()}
              >
                {importBusy ? '正在导入…' : '导入备份'}
              </button>
              <input
                id="parcours-backup-import"
                ref={importInputRef}
                hidden
                aria-label="导入学习档案"
                type="file"
                disabled={importBusy}
                accept="application/json,.json"
                onChange={(event) => void importNow(event.target.files?.[0])}
              />
            </div>
          </section>
          <section className="settings-card boundary-card">
            <span className="eyebrow">数据边界</span>
            <h2>什么会离开这台 Mac？</h2>
            <ul>
              <li>
                学习记录不会上传到互联网服务器；应用只与这台 Mac
                上的保存服务交换数据。
              </li>
              <li>
                档案历史自动保存在本机；完整备份文件只在你主动导出时生成。
              </li>
              <li>模型功能仅在你点击生成或分析时发送必要文本。</li>
              <li>打开 Drive 或网络资源时会进入原始站点。</li>
              <li>商业教材仅保存标题与链接，不复制正文。</li>
            </ul>
          </section>
          <section className="settings-card danger-card">
            <span className="eyebrow">危险操作</span>
            <h2>重置学习档案</h2>
            <p>
              macOS
              必须先确认备份保存成功，再经过两步应用内确认。完成后会同时清空这台
              Mac 上的学习记录与档案历史，并回到开始日设置页。
            </p>
            <button
              className="button button-danger"
              type="button"
              disabled={resetStage !== 'idle'}
              onClick={() => void startReset()}
            >
              {resetStage === 'exporting' ? '正在保存备份…' : '导出后重置'}
            </button>
          </section>
            </>
          ) : null}
        </div>
      </div>
      {resetStage !== 'idle' && resetStage !== 'exporting' && resetCounts ? (
        <ResetArchiveDialog
          stage={resetStage}
          backupStatus={resetBackupStatus}
          counts={{
            tasks: resetCounts.tasks.length,
            vocabulary: resetCounts.vocabulary.length,
            writing: resetCounts.writingProjects.length,
            errors: resetCounts.errors.length,
          }}
          phrase={resetPhrase}
          error={resetError}
          onPhraseChange={setResetPhrase}
          onContinue={() => setResetStage('confirm')}
          onCancel={closeReset}
          onConfirm={() => void confirmReset()}
        />
      ) : null}

    </>
  )
}
