import { useContext, useEffect, useRef, useState } from 'react'
import { audioAnalysisApi, generationServicesStatus, readingProviderStatus, appReload, isResetPhrase, MAX_RESTORE_BYTES, RESET_PHRASE_TIMES, RESET_PHRASE, settingsApi, type BackupExport, type ResetResult, type RestoreCounts, type RestorePreview, type RestoreResult, type GenerationServicesStatus, type ReadingProviderStatus } from '@/v3/api'
import { generationServiceName, generationServiceOf, type GenerationService } from '@/v3/learn/generationService'
import { OutboxNotice } from '@/v3/learn/OutboxNotice'
import { useRecords } from '@/v3/learn/recordsContext'
import { requestOnboarding } from '@/v3/onboarding/flow'
import { START_LEVEL_FITS } from '@/v3/onboarding/startLevels'
import { savedMotion, savedReadingSize, setMotion, setReadingSize, type MotionPreference, type ReadingSize } from '@/v3/shell/appearance'
import { savedPlaybackRate, savePlaybackRate, type PlaybackRate } from '@/v3/shell/playbackPreference'
import { PlayerContext } from '@/v3/shell/playerContext'
import { TranscriptionSettings } from '@/v3/speaking/TranscriptionSettings'
import { SpeechSettings } from '@/v3/ui/SpeechSettings'
import { clearSpeechCache } from '@/v3/ui/speechCache'
import { GOOGLE_SPEECH_MODEL, GOOGLE_TRANSCRIBE_MODEL, LIVE_EXAMINER_MODEL, LOCAL_SPEECH_LABEL, LOCAL_TRANSCRIPTION_LABEL, oralExaminerServiceOf, speechServiceOf, transcriptionServiceOf, type VoiceService } from '../../../server/voicePreferences.mjs'
import { crayonActive, setCrayonSkin } from '@/v3/skins/crayon'
import { Segmented } from '@/v3/ui/Segmented'
import { CahiersRow } from './SettingsSources'
import { ApiKeyRow, ClaudeEffortRow } from './SettingsClaude'
import { Group, Row } from './settingsRows'
import './pages7.css'
import './settings8.css'

/** The drafting services on offer, each through its official API with the learner's own key. */
const OFFERED = ['deepseek', 'claude', 'openai', 'gemini'] as const
type Offered = typeof OFFERED[number]
const failure = (reason: unknown, fallback: string) => reason instanceof Error ? reason.message : fallback
const RESTORE_RELOAD_MS = 1500
const COUNT_NAMES: [keyof RestoreCounts, string][] = [['attempts', '答题'], ['listening', '听力'], ['reading', '阅读'], ['writing', '写作'], ['speaking', '口语'], ['fluency', '流利度'], ['words', '生词'], ['exams', '模考'], ['books', '书库']]
/** « 答题 12 · 听力 3 »: the kinds either side has, so the two lines line up. */
const countLine = (counts: RestoreCounts | null, shown: (keyof RestoreCounts)[]) => counts && shown.length
  ? COUNT_NAMES.filter(([key]) => shown.includes(key)).map(([key, label]) => `${label} ${counts[key] ?? 0}`).join(' · ') : '没有记录'
const backupTime = (preview: RestorePreview) => new Date(preview.backupAt).toLocaleString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/* Settings (UI v7) as rows: a name on the left, its control on the right, grouped under plain
   headings. Everything the v6 page did is here; added are the skin, and putting 今天 back to
   default. What gets sent to which AI service is behind one disclosure instead of three paragraphs.
   Reading size, motion and the player's starting speed stay on
   this Mac (shell/appearance.ts, shell/playbackPreference.ts); the folder, backup and sources
   rows only call the local server, which alone knows the paths. */
export function SettingsPage() {
  const { records, error, saveSettings, holdRecordQueue, outboxState, retryRecords, discardRejectedRecords } = useRecords()
  const [skin, setSkin] = useState(crayonActive)
  const [reading, setReading] = useState<ReadingProviderStatus>()
  const [readingError, setReadingError] = useState<string>()
  const [generation, setGeneration] = useState<GenerationServicesStatus>()
  const [generationError, setGenerationError] = useState<string>()
  const [audioModel, setAudioModel] = useState<string>()
  const [saveError, setSaveError] = useState<string>()
  const [readingSize, setSize] = useState(savedReadingSize)
  const [motion, setMotionChoice] = useState(savedMotion)
  const [rate, setRateChoice] = useState(savedPlaybackRate)
  const player = useContext(PlayerContext)
  const [folderError, setFolderError] = useState<string>()
  const [backup, setBackup] = useState<BackupExport>()
  const [backingUp, setBackingUp] = useState(false)
  const [backupError, setBackupError] = useState<string>()
  // 从备份恢复: checking the chosen zip, its preview waiting for a yes, replacing, done (then reload).
  const [restore, setRestore] = useState<{ phase: 'idle' | 'checking' | 'replacing' | 'done'; preview?: RestorePreview; result?: RestoreResult; error?: string }>({ phase: 'idle' })
  const restoreInput = useRef<HTMLInputElement>(null)
  const restoring = restore.phase !== 'idle' || Boolean(restore.preview)
  // 从零开始: the sentence typed three times, then the records are exported, set aside and replaced by an empty folder.
  const [wipe, setWipe] = useState<{ phase: 'idle' | 'asking' | 'wiping' | 'done'; typed: string[]; now?: string; result?: ResetResult; error?: string }>({ phase: 'idle', typed: [] })
  // One field, typed three times: each right sentence is counted and the field empties for the next.
  const wipeEntry = wipe.now ?? '', wipeReady = isResetPhrase(wipeEntry)
  const wiping = wipe.phase === 'wiping' || wipe.phase === 'done'

  useEffect(() => {
    let alive = true
    readingProviderStatus().then((value) => { if (alive) setReading(value) }).catch(() => { if (alive) setReadingError('本机服务没有响应。') })
    generationServicesStatus().then((value) => { if (alive) setGeneration(value) }).catch(() => { if (alive) setGenerationError('本机服务没有响应。') })
    // The recording-analysis model's name, from the same local status the 口语 pages read; no request to Google.
    audioAnalysisApi.status().then((value) => { if (alive) setAudioModel(value.model) }).catch(() => undefined)
    return () => { alive = false }
  }, [])

  if (error) return <div className="page3"><p className="error3">{error}</p></div>
  if (!records) return <div className="page3"><p className="note3">正在打开设置…</p></div>
  const chooseSkin = (crayon: boolean) => { setCrayonSkin(crayon); setSkin(crayon) }
  const chooseSize = (size: ReadingSize) => { setReadingSize(size); setSize(size) }
  const chooseMotion = (value: MotionPreference) => { setMotion(value); setMotionChoice(value) }
  // The new speed also applies now; a mock exam still plays at 1.
  const chooseRate = (value: PlaybackRate) => { savePlaybackRate(value); setRateChoice(value); player?.setRate(value) }
  const reveal = (target: 'records' | 'backup', onError: (message?: string) => void) => {
    onError(undefined)
    settingsApi.revealLearnFolder(target).catch((reason: unknown) => onError(failure(reason, '访达没有打开。')))
  }
  const exportBackup = async () => {
    setBackingUp(true); setBackupError(undefined)
    try { setBackup(await settingsApi.exportBackup()) } catch (reason) { setBackupError(failure(reason, '备份没有导出成功。')) } finally { setBackingUp(false) }
  }
  const chooseRestore = async (file: File | undefined) => {
    if (restoreInput.current) restoreInput.current.value = ''
    if (!file) return
    if (!/\.zip$/iu.test(file.name)) { setRestore({ phase: 'idle', error: '请选择「导出一份备份」得到的 .zip 文件。' }); return }
    if (file.size > MAX_RESTORE_BYTES) { setRestore({ phase: 'idle', error: '备份超过 1 GB，暂时无法恢复。' }); return }
    setRestore({ phase: 'checking' })
    try { setRestore({ phase: 'idle', preview: await settingsApi.prepareRestore(file) }) } catch (reason) { setRestore({ phase: 'idle', error: failure(reason, '没有读出这份备份。') }) }
  }
  const cancelRestore = () => {
    const id = restore.preview?.id
    setRestore({ phase: 'idle' })
    if (id) void settingsApi.cancelRestore(id).catch(() => undefined) // A staging folder left behind is swept when the service starts.
  }
  const confirmRestore = async () => {
    const preview = restore.preview
    if (!preview) return
    setRestore({ phase: 'replacing', preview })
    // Before the request: what is still queued belongs to the records being replaced, so it is neither
    // sent nor kept while they are swapped; if the restore fails nothing was replaced and it comes back.
    const held = holdRecordQueue?.()
    try {
      setRestore({ phase: 'done', result: await settingsApi.confirmRestore(preview.id) })
      window.setTimeout(appReload.toRoot, RESTORE_RELOAD_MS)
    } catch (reason) {
      held?.release()
      setRestore({ phase: 'idle', error: failure(reason, '没有恢复成功，学习记录没有改动。') })
    }
  }
  const confirmWipe = async () => {
    if (!wipeReady) return
    const typed = [...wipe.typed, wipeEntry]
    if (typed.length < RESET_PHRASE_TIMES) { setWipe((now) => ({ ...now, typed, now: '', error: undefined })); return }
    setWipe((now) => ({ ...now, typed, now: '', phase: 'wiping', error: undefined }))
    const held = holdRecordQueue?.() // As in a restore: what is still queued belongs to the records being wiped.
    try {
      setWipe({ phase: 'done', typed: [], result: await settingsApi.resetLearning(typed) })
      window.setTimeout(appReload.toRoot, RESTORE_RELOAD_MS)
    } catch (reason) {
      held?.release()
      setWipe((now) => ({ ...now, phase: 'asking', typed: [], error: failure(reason, '没有抹掉，学习记录没有改动。') }))
    }
  }
  const save = (settings: Parameters<typeof saveSettings>[0]) => void saveSettings(settings).then(() => setSaveError(undefined))
    .catch((reason: unknown) => setSaveError(reason instanceof Error ? reason.message : '没有保存上。'))
  const effort = (value: string) => save({ reasoningEffort: value })
  // Drafting questions and redoing explanations: the learner's choice only; a failing service is never swapped for another.
  // The app offers DeepSeek, Claude, OpenAI and Gemini, each by API key. A profile that chose Codex (the ChatGPT subscription) before is shown as needing a new choice:
  // nothing is chosen for the learner, and nothing is saved until they pick.
  const saved: GenerationService = generationServiceOf(records.settings)
  const service = saved === 'codex' ? undefined : saved
  const drafter = service ? generationServiceName(service) : '所选的服务'
  // DeepSeek checks with its second model; Claude, OpenAI and Gemini check with the model that drafts.
  const checker = !service || service === 'deepseek' ? 'DeepSeek' : drafter
  const serviceNotes = Object.fromEntries(OFFERED.map((key) => [key, generationError ?? generation?.[key]?.message ?? '正在检查…'])) as Record<Offered, string>
  const notReady = OFFERED.filter((key) => !generation?.[key]?.configured)
  // 语音转写 and 法语朗读: this Mac unless the learner picks Google; Google with no Gemini key says so on its row.
  const listener = transcriptionServiceOf(records.settings), reader = speechServiceOf(records.settings), examiner = oralExaminerServiceOf(records.settings)
  const geminiMissing = generation?.gemini?.configured === false
  const noGeminiKey = '还没有 Gemini 密钥'
  const chooseReader = (value: VoiceService) => { if (value !== reader) clearSpeechCache(); save({ speechService: value }) }

  return <div className="page3 page5-fixed rd-settings">
    <h1 className="sr-only">设置</h1>
    {saveError && <p className="error3" role="alert">{saveError}</p>}
    {/* Records still waiting to be written (outbox.ts): the sheet covers the page's own notice, so it is said here too. */}
    <OutboxNotice state={outboxState} retry={() => void retryRecords?.()} discard={discardRejectedRecords} />
    <div className="rd-settings-columns">
      <div>
        <Group name="外观与动效">
          <Row name="动效模式" note="减少时只留淡入淡出"><Segmented label="动效" items={[['system', '跟随系统'], ['reduce', '减少']]} value={motion} onChange={chooseMotion} /></Row>
          <Row name="阅读字号" note="只改法语正文"><Segmented label="阅读字号" items={[['small', '小'], ['medium', '中'], ['large', '大']]} value={readingSize} onChange={chooseSize} /></Row>
          <Row name="界面风格"><Segmented label="皮肤" items={[['plain', '雾纸'], ['crayon', '蜡笔']]} value={skin ? 'crayon' : 'plain'} onChange={(value) => chooseSkin(value === 'crayon')} /></Row>
          <Row name="首次引导"><button type="button" className="btn3 small" onClick={() => requestOnboarding()}>再看一遍</button></Row>
        </Group>
        <Group name="起点与目标">
          <Row name="主线起点" note="起点以下的单元在课本目录里标为「已跳过」，仍可打开"><Segmented label="主线起点" items={START_LEVEL_FITS.map(([level]) => [level, level] as const)} hints={Object.fromEntries(START_LEVEL_FITS)}
            value={records.settings.startLevel ?? 'A1'} onChange={(value) => save({ startLevel: value })} /></Row>
        </Group>
        <Group name="语音与朗读">
          {/* The segments say where; the note names the model in use (two long model names side by side ran into each other). */}
          <Row name="语音转写" note={listener === 'google' ? `${GOOGLE_TRANSCRIBE_MODEL} · 你自己的录音发给 Google` : LOCAL_TRANSCRIPTION_LABEL} error={listener === 'google' && geminiMissing ? noGeminiKey : undefined}>
            <Segmented<VoiceService> label="语音转写" items={[['local', '本机'], ['google', 'Google']]} value={listener}
              muted={geminiMissing ? ['google'] : undefined} onChange={(value) => save({ transcriptionService: value })} /></Row>
          <Row name="法语朗读" note={reader === 'google' ? `${GOOGLE_SPEECH_MODEL} · 点朗读时文字发给 Google` : LOCAL_SPEECH_LABEL} error={reader === 'google' && geminiMissing ? noGeminiKey : undefined}>
            <Segmented<VoiceService> label="法语朗读" items={[['local', '本机'], ['google', 'Google']]} value={reader}
              muted={geminiMissing ? ['google'] : undefined} onChange={chooseReader} /></Row>
          {/* The oral of an exam: a recording on this Mac as before, or a live examiner (server/liveExaminer.mjs). */}
          <Row name="口语考官" note={examiner === 'google' ? `${LIVE_EXAMINER_MODEL} · 考试口语时你的实时语音和考官指令发给 Google` : '考试口语只在本机录音，没有考官'} error={examiner === 'google' && geminiMissing ? noGeminiKey : undefined}>
            <Segmented<VoiceService> label="口语考官" items={[['local', '只录音'], ['google', 'Google']]} value={examiner}
              muted={geminiMissing ? ['google'] : undefined} onChange={(value) => save({ oralExaminerService: value })} /></Row>
          <TranscriptionSettings /><SpeechSettings />
          <Row name="朗读默认速度" note="录音和朗读都从这个速度开始"><Segmented label="朗读默认速度" items={[[0.75, '0.75×'], [1, '1×'], [1.25, '1.25×']]} value={rate} onChange={chooseRate} /></Row>
        </Group>
      </div>
      <div>
        <Group name="AI 服务">
          <Row name="划词翻译与段落讲解" note={readingError ?? reading?.message ?? '正在检查…'}><span className="v8-tag">DeepSeek flash</span></Row>
          <Row name="录音分析" note="录音分析用 Gemini，录音只在点「分析录音」时发送。"><span className="v8-tag">Google {audioModel ?? 'Gemini'}</span></Row>
          <Row stacked name="出题、批改与重新讲解" note={service ? serviceNotes[service] : undefined} error={service ? undefined : '以前选的 Codex 不再提供，请重选一个服务。'}><Segmented<Offered> label="出题服务" items={OFFERED.map((key) => [key, generationServiceName(key)] as const)} value={service}
            hints={serviceNotes} muted={notReady} onChange={(value) => save({ generationService: value })} /></Row>
          {/* Every service's key is pasted here, whichever one drafts: DeepSeek's is needed for lookups and checks in any case. */}
          {!generationError && OFFERED.map((key) => <ApiKeyRow key={key} service={key} name={generationServiceName(key)}
            status={generation?.[key]} onChange={(next) => setGeneration((current) => current && { ...current, [key]: next })} />)}
          {service && service !== 'deepseek' && <ClaudeEffortRow name={generationServiceName(service)} saved={records.settings.reasoningEffort} onChange={effort} />}
          <details className="rd-settings-more"><summary>会发送什么</summary>
            <p>点「翻译」时，选中的文字和所在段落发给 DeepSeek；点「讲解」且本机没有缓存时，发送这一段和文章标题。密钥状态只在本机检查。</p>
            <p>进入盲听且本机没有题目缓存时，该期节目的官方文稿发给 {drafter} 出题。{checker} 再只看节目名和候选题做一遍盲猜筛选，这一步不带文稿和答案。</p>
            <p>在文学或电影手册点「开始出题」或「换一组」后，该节或文章节选发给 {drafter} 出题，再由 {checker} 核对答案。OCR 材料仅供自评。</p>
            <p>录音分析用 Gemini，录音只在点「分析录音」时发送。语音转写选 Google 时，你自己的录音（口语、流利度、模考口语）发给 {GOOGLE_TRANSCRIBE_MODEL} 转写；选本机则不发送。</p>
            <p>法语朗读选 Google 时，你点朗读、划词朗读或试听的那段文字发给 {GOOGLE_SPEECH_MODEL}；自动朗读的考官提问和跟读预载仍在本机生成。Édito 和私有教材的音频不会发送。</p>
            {service === 'deepseek' && <p>选 DeepSeek 时，起草用 deepseek-v4-pro（没有时用 deepseek-reasoner），核对用 flash；起草和核对不用同一个模型，账户里没有起草模型时不出题。</p>}
          </details>
        </Group>
        <Group name="学习记录与备份">
          <Row name="保存位置" error={folderError} warn={records.damagedFiles?.length ? `有 ${records.damagedFiles.length} 个文件读不懂，原内容已另存为 ${records.damagedFiles.map((file) => file.name).join('、')}` : undefined}><span className="rd-settings-value rd-settings-path">{records.directory}</span>
            <button type="button" className="btn3 quiet" onClick={() => reveal('records', setFolderError)}>在访达中显示</button></Row>
          <Row name="备份" note={backup ? `已导出 ${backup.name}` : '存到「下载」文件夹'} error={backupError}>
            <span className="rd-settings-actions">
              {backup && !backingUp && <button type="button" className="btn3 quiet" onClick={() => reveal('backup', setBackupError)}>在访达中显示</button>}
              <button type="button" className="btn3 quiet" aria-busy={backingUp} data-motion-done={Boolean(backup) && !backingUp} disabled={backingUp || restoring} onClick={() => void exportBackup()}>导出一份备份</button>
            </span>
          </Row>
          <Row name="从备份恢复" note={restore.phase === 'checking' ? '正在检查备份…' : '替换前会先把现在的记录导出到「下载」'} error={restore.preview ? undefined : restore.error}>
            <button type="button" className="btn3 quiet" aria-busy={restore.phase === 'checking'} disabled={restoring || backingUp} onClick={() => restoreInput.current?.click()}>选择备份</button>
            <input ref={restoreInput} type="file" accept=".zip,application/zip" aria-label="选择备份文件" hidden onChange={(event) => void chooseRestore(event.target.files?.[0])} />
          </Row>
          {restore.preview && (() => {
            const { preview } = restore, shown = COUNT_NAMES.map(([key]) => key).filter((key) => preview.counts[key] || preview.current?.[key])
            return <div className="rd-settings-restore" role="group" aria-label="备份内容">
              <p>{backupTime(preview)}{preview.backupAtFrom === 'files' ? '（按文件时间）' : ''}：{countLine(preview.counts, shown)}</p>
              <small>现在：{countLine(preview.current, shown)}</small>
              <small>原文件夹会改名留在旁边，不会删除。</small>
              <span className="rd-settings-actions">
                <button type="button" className="btn3" aria-busy={restore.phase === 'replacing'} disabled={restore.phase === 'replacing'} onClick={() => void confirmRestore()}>用这份备份替换当前学习记录</button>
                <button type="button" className="btn3 quiet" disabled={restore.phase === 'replacing'} onClick={cancelRestore}>取消</button>
              </span>
            </div>
          })()}
          <Row name="从零开始" note="抹掉学习进度，像第一次打开一样重新开始" error={wipe.phase === 'idle' ? wipe.error : undefined}>
            {wipe.phase === 'idle' && <button type="button" className="btn3 quiet" disabled={restoring || backingUp} onClick={() => setWipe({ phase: 'asking', typed: [] })}>抹掉重来</button>}
          </Row>
          {(wipe.phase === 'asking' || wipe.phase === 'wiping') && <form className="rd-settings-restore rd-settings-wipe" aria-label="确认抹掉学习记录" onSubmit={(event) => { event.preventDefault(); void confirmWipe() }}>
            <p>学习进度、做题记录、生词和设置都会清空。书库里的书、密钥和内置教材不动。</p>
            <small>抹掉前会先导出一份备份到「下载」；原文件夹改名留在旁边，不会删除。</small>
            <small>确认请输入三次 <span lang="fr">{RESET_PHRASE}</span>，每次按回车</small>
            <span className="rd-settings-wipe-fields">
              <input type="text" lang="fr" aria-label={`第 ${Math.min(wipe.typed.length + 1, RESET_PHRASE_TIMES)} 次输入，共 ${RESET_PHRASE_TIMES} 次`} placeholder={RESET_PHRASE} autoComplete="off" autoCapitalize="off" spellCheck={false} autoFocus
                value={wipeEntry} data-ok={wipeReady || undefined} disabled={wiping} onChange={(event) => setWipe((now) => ({ ...now, now: event.target.value }))} />
              <small aria-live="polite">已输入 {wipe.typed.length} / {RESET_PHRASE_TIMES} 次</small>
            </span>
            {wipe.error && <small className="error3" role="alert">{wipe.error}</small>}
            <span className="rd-settings-actions">
              <button type="submit" className="btn3" aria-busy={wipe.phase === 'wiping'} disabled={!wipeReady || wiping}>{wipe.typed.length < RESET_PHRASE_TIMES - 1 && !wiping ? `确认 ${wipe.typed.length + 1} / ${RESET_PHRASE_TIMES}` : '抹掉并重新开始'}</button>
              <button type="button" className="btn3 quiet" disabled={wiping} onClick={() => setWipe({ phase: 'idle', typed: [] })}>取消</button>
            </span>
          </form>}
          {wipe.phase === 'done' && wipe.result && <p className="rd-settings-restore" role="status">已抹掉{wipe.result.safetyBackup ? `，原记录已导出为 ${wipe.result.safetyBackup.name}` : ''}。正在重新载入…</p>}
          {restore.phase === 'done' && restore.result && <p className="rd-settings-restore" role="status">已恢复{restore.result.safetyBackup ? `，原记录已导出为 ${restore.result.safetyBackup.name}` : ''}。正在重新载入…</p>}
        </Group>
        <Group name="资料来源与关于"><CahiersRow /><Row name="Parcours 版本"><span className="rd-settings-value">{__APP_VERSION__}</span></Row></Group>
      </div>
    </div>
  </div>
}

