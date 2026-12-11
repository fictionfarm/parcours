import { listeningNext } from './listeningNext.mjs'
import { contentDirectory } from './contentStore.mjs'
import { createTasksService } from './tasks.mjs'
import { recordTaskMaterialOpen } from './taskMaterials.mjs'
import { createUtilityService, magazineUtilityCatalogue } from './pruning.mjs'
import { PruningError } from './pruning-store.mjs'
import { materialWithdrawn, pruningState } from '../src/learn/pruning.mjs'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { buildEditoFeed, getEditoTranscript, streamEditoAudio, streamEditoDocument } from './edito.mjs'
import { createEditoTranscriptStore, EditoTranscriptError } from './editoTranscripts.mjs'
import { getPrivateMaterialCatalog, getPrivateMaterialLesson, PrivateMaterialError, streamPrivateMaterialAudio, streamPrivateMaterialDocument } from './private-materials.mjs'
import { fetchRfiFeed, fetchRfiTranscript } from './listening.mjs'
import { fetchPublicArticle } from './library.mjs'
import { buildDailyListening, DAILY_LISTENING_SOURCES } from './daily-listening.mjs'
import { listBlindEpisodes, nextBlindListening, withProgrammeLevel, ListeningError } from './blindListening.mjs'
import { MaterialAttemptError } from './materialAttempts.mjs'
import { materialQuestions, submitMaterialAttempt } from './materialQuestions.mjs'
import { materialPrompts, readMaterialPrompt } from './materialPrompts.mjs'
import { rememberListeningMaterial } from './listeningContinuity.mjs'
import { listeningQuestions, readListeningQuestions, listeningQuestionOptions, listeningReplayMaterial } from './listeningQuestions.mjs'
import { listeningTasks } from './listeningTasks.mjs'
import { listeningRetell, readListeningFeedback } from './listeningRetell.mjs'
import { listeningResponse } from './listeningResponse.mjs'
import { listeningCatalogue, resolveTextbookTrack } from './listeningMaterials.mjs'
import { speechStatus, closeSpeechEngine } from './speech.mjs'
import { readAloud } from './readAloud.mjs'
import { refreshCahiersIndexInWorker } from './cahiersRefreshWorker.mjs'
import { translateSelection, TranslateError } from './selectionTranslate.mjs'
import { createLearnStore, LearnError } from './learn.mjs'
import { createLearnFolder, LearnFolderError } from './learnFolder.mjs'
import { createLearnRestore } from './learnRestore.mjs'
import { createMaintenanceLock, createPausedExport } from './backupExport.mjs'
import { createWordLibraryRoutes } from './wordLibrary.mjs'
import { createExamplesRoutes } from './examples.mjs'
import { createTextbookRoutes } from './textbooks/index.mjs'
import { createExamRoutes } from './exams/index.mjs'
import { createTextbookProgressRoutes } from './textbook-progress.mjs'
import { createMainlineRoutes, createMainlineStore } from './mainline.mjs'
import { createAcfleRoutes } from './acfle/index.mjs'
import { createBookExerciseRoutes } from './books/routes.mjs'
import { createBookRoutes } from './books/index.mjs'
import { createUploadedBookRoutes, createUploadedBooks, uploadedBooksDirectory, UploadedBookError } from './uploadedBooks.mjs'
import { createWriteActivity, readsLearnFolder, refusedDuringMaintenance, writesLearnFolder } from './writeActivity.mjs'
import { createImportedReadingRoutes } from './importedReading.mjs'
import { CatalogError, createLibraryCatalog, createLibraryCatalogRoutes } from './libraryCatalog.mjs'
import { FolderBusyError, holdDamagedCopies } from './safeFiles.mjs'
import { createLibraryCovers } from './libraryCovers.mjs'
import { WordError } from '../src/learn/words.mjs'
import { explainReading, explanationStatus, ReadingExplainError } from './readingExplain.mjs'
import { correctWriting, WritingCorrectionError } from './writingCorrection.mjs'
import { speakingDebate, DebateError } from './speakingDebate.mjs'
import { readingProviderStatus } from './readingProvider.mjs'
import { generationServicesStatus, OFFICIAL_APIS } from './generationProvider.mjs'
import { claudeRoute } from './claude.mjs'
import { deepSeekKeyRoute } from './deepseekKey.mjs'
import { createAiChat, createAiChatRoutes, createAiModels } from './aiChat.mjs'
import { createEditoGuard } from './editoGuard.mjs'
import { retiredRoute } from './retiredRoutes.mjs'
import { staticCandidate } from './staticPath.mjs'
import { errorStatus } from './errorStatus.mjs'
import { localSpeakingFindings, readSpeechBody, speakingFeedback, speakingFollowUp, SpeakingError, transcribeSpeech } from './speaking.mjs'
import { audioAnalysisRoute, AudioAnalysisError, readAnalyzeBody } from './audioAnalysis.mjs'
import { buildPrivateLibraryCatalog, CAHIERS_ARTICLES_PATH, cahiersArticle, cahiersArticlePaths, cahiersRoots, cahiersIndex, cahiersPageImage, dailyCahiersArticle, streamPrivateDocument } from './private-library.mjs'
import { askCodexReading, closeCodex, codexStatus } from './codex.mjs'
import { serverOptions } from './cli.mjs'
import { armShutdownDeadline } from './shutdownDeadline.mjs'
import { checkRequestOrigin, trustedOriginsFrom } from './requestOrigin.mjs'
import { readBodyText } from './requestBody.mjs'
import { pipeToResponse } from './streamResponse.mjs'
import {
  cancelModelDownload,
  closeTranscriptionEngine,
  importModelFromRequest,
  startModelDownload,
  transcribeEditoAudio,
  TranscriptionNoSpeechError,
  transcriptionStatus,
} from './transcription.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const dev = process.argv.includes('--dev')
const { port, host } = serverOptions()
// Only the demo dev page sets this: its Vite server on another port proxies /api here (see requestOrigin.mjs).
const trustedOrigins = trustedOriginsFrom(process.env.PARCOURS_TRUSTED_ORIGINS)
const MAX_BODY_BYTES = 600_000
const dailyListeningCache = new Map()
// New issues copied down from Google Drive join the magazine index; only the Mac app writes the learner's real index.
// Issues are read from the bundled content library (self-use build), Apple Books and the Drive mirror;
// new ones are indexed into the local private-data index only. The bundled index is read-only and its
// issues count as already indexed.
const cahiersRefreshTarget = () => ({ roots: cahiersRoots(), indexPath: CAHIERS_ARTICLES_PATH, knownIndexPaths: cahiersArticlePaths().filter((path) => path !== CAHIERS_ARTICLES_PATH) })

const expectedParentPid = Number(process.env.PARCOURS_PARENT_PID)
if (Number.isInteger(expectedParentPid) && expectedParentPid > 1) {
  const watchdog = new Worker(`
    const { workerData } = require('node:worker_threads')
    setInterval(() => {
      if (process.ppid === workerData.parentPid) return
      try { process.kill(workerData.serverPid, 'SIGKILL') } catch { process.exit(0) }
    }, 750)
  `, {
    eval: true,
    workerData: { parentPid: expectedParentPid, serverPid: process.pid },
  })
  watchdog.unref()
}

const mimeTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
  '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
}

function json(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(payload))
}

async function bodyJson(request) {
  const raw = await readBodyText(request, MAX_BODY_BYTES)
  if (!raw) return {}
  try { return JSON.parse(raw) } catch { throw new Error('请求不是有效 JSON。') }
}

async function dailyListeningForDate(date) {
  const decisions = (await learnStore.records()).pruning
  const cacheKey = `${date}:${JSON.stringify([...pruningState(decisions).withdrawn])}`
  const cached = dailyListeningCache.get(cacheKey)
  if (cached) return cached
  if (dailyListeningCache.size >= 8) dailyListeningCache.delete(dailyListeningCache.keys().next().value)
  const pending = buildDailyListening(date, { sources: DAILY_LISTENING_SOURCES.filter((s) => !materialWithdrawn(decisions, 'rfi', s.id)) }).catch((error) => {
    dailyListeningCache.delete(cacheKey)
    throw error
  })
  dailyListeningCache.set(cacheKey, pending)
  return pending
}

const learnStore = createLearnStore()
// 练习册 transcripts made by local Whisper, kept in this profile's learn folder (editoTranscripts.mjs).
const editoTranscripts = createEditoTranscriptStore({ directory: () => learnStore.directory })
// 书库's books ride in the backup and come back with a restore (libraryBackup.mjs).
const learnFolder = createLearnFolder({ directory: learnStore.directory, libraryDirectory: uploadedBooksDirectory(), overridesDirectory: join(contentDirectory(), 'overrides') })
// Édito files are not imported into 书库 or sent to AI 整理: Édito has its own pages (editoGuard.mjs).
const editoGuard = createEditoGuard()
// AI 侧栏's services and model lists (cached a few minutes), shared with AI 整理's per-run model check.
const aiModels = createAiModels()
// 书库's covers live in the cache folder (PARCOURS_CACHE_DIR or ~/Library/Caches), never in a backup (libraryCovers.mjs).
const libraryCovers = createLibraryCovers()
const uploadedBooks = createUploadedBooks({ editoGuard, aiModels, covers: libraryCovers })
const aiChatRoutes = createAiChatRoutes(createAiChat({ learnDirectory: () => learnStore.directory, settings: () => learnStore.settings(), models: aiModels }))
// Requests that may still write to the learn folder or 书库; a restore waits for them (writeActivity.mjs).
const writeActivity = createWriteActivity()
const libraryCatalog = createLibraryCatalog({ learnDirectory: () => learnStore.directory, books: uploadedBooks, covers: libraryCovers, settings: () => learnStore.settings() })
// Before the folders move (a restore) or are zipped (an export): 书库's OCR and AI 整理 stop (they go on or
// can be redone afterwards), then everything still writing is waited for. New writes are already refused by
// then (learnRestore.replacing(), backupExport.exporting(), both set before this runs).
const quiesceWrites = (refused) => async () => {
  // Each pause is counted (an export and a restore never overlap, see maintenanceLock, but a pause must
  // not lift another's) and each resume() is lifted once.
  const resumeBooks = await uploadedBooks.pause()
  let resumeCatalog
  // 书库目录's edits and 补全作者 write into the learn folder: stopped (batches already done are kept) and refused meanwhile.
  try { resumeCatalog = await libraryCatalog.pause() } catch (error) { resumeBooks(); throw error }
  const resume = () => { resumeCatalog(); resumeBooks() }
  if (await writeActivity.idle()) return resume
  resume()
  throw new LearnFolderError(refused, 409)
}
// One export or restore (preview, confirm) at a time, taken before any await (backupExport.mjs).
const maintenanceLock = createMaintenanceLock()
const learnRestore = createLearnRestore({ directory: learnStore.directory, libraryDirectory: uploadedBooksDirectory(), overridesDirectory: join(contentDirectory(), 'overrides'), exportBackup: () => learnFolder.exportBackup(),
  quiesce: quiesceWrites('还有出题、批改或书库导入正在后台写入，恢复已取消，学习记录没有改动。请等它们完成后再恢复。') })
const backupExport = createPausedExport({ exportBackup: () => learnFolder.exportBackup(),
  quiesce: quiesceWrites('还有出题、批改或书库导入正在后台写入，这次没有导出。请等它们完成后再导出。') })
// While the folder is zipped or swapped, a damaged file a read comes across is not copied (safeFiles.mjs).
holdDamagedCopies(() => learnRestore.replacing() || backupExport.exporting())
void learnRestore.sweep()
const pruningService = createUtilityService({ directory: learnStore.directory, content: contentDirectory(),
  extraMaterials: async () => {
    if (process.env.PARCOURS_MAC_APP !== '1') return []
    try { return magazineUtilityCatalogue(cahiersIndex()) } catch (error) { if (error.code === 'ENOENT') return []; throw error }
  } })
let pruningError
const generatePruning = async () => {
  try { await pruningService.generate(); pruningError = undefined }
  catch { pruningError = '修剪清单暂未生成，请检查本机内容索引与修剪目录后重试。' }
}
const wordLibraryRoutes = createWordLibraryRoutes(learnStore)
const examplesRoutes = createExamplesRoutes()
const textbookRoutes = createTextbookRoutes()
const examRoutes = createExamRoutes()
const acfleRoutes = createAcfleRoutes()
const bookExerciseRoutes = createBookExerciseRoutes()
const bookRoutes = createBookRoutes()
const uploadedBookRoutes = createUploadedBookRoutes(uploadedBooks)
// 书库目录 (docs/library.md): catalogue, details, covers, edits, 补全作者 and 电影手册's issue list.
const libraryCatalogRoutes = createLibraryCatalogRoutes(libraryCatalog)
const importedReadingRoutes = createImportedReadingRoutes({ learnDirectory: () => learnStore.directory, decisions: async () => (await learnStore.records()).pruning })
const textbookProgressRoutes = createTextbookProgressRoutes()
const mainlineStore = createMainlineStore()
const mainlineRoutes = createMainlineRoutes(mainlineStore)
const tasksService = createTasksService({ directory: learnStore.directory, content: contentDirectory(), mainline: mainlineStore })

async function api(request, response, url) {
  // 设置 › 从备份恢复 (learnRestore.mjs). Ahead of everything else: while the learn folder is being
  // replaced nothing may write to it, and no other backup may be exported during a restore.
  if (url.pathname.startsWith('/api/learn/restore') && request.method === 'POST') {
    const action = url.pathname === '/api/learn/restore' ? 'prepare' : url.pathname.slice('/api/learn/restore/'.length)
    if (!['prepare', 'confirm', 'cancel'].includes(action)) throw new LearnFolderError('恢复接口不存在。', 404)
    // Taken here, before any await: an export cannot start between this check and the restore's own.
    const release = action === 'cancel' ? () => undefined : maintenanceLock.acquire('restore')
    try {
      if (action === 'prepare') {
        let fileName = ''
        try { fileName = decodeURIComponent(String(request.headers['x-parcours-file-name'] ?? '')) } catch { /* The time then comes from the files. */ }
        json(response, 201, await learnRestore.prepare(request, { fileName, declaredBytes: Number(request.headers['content-length']) })); return true
      }
      const { id } = await bodyJson(request)
      json(response, 200, await learnRestore[action](typeof id === 'string' ? id : undefined)); return true
    } finally { release() }
  }
  // 设置 › 从零开始 (learnRestore.reset): the same lock and the same pause as a restore.
  if (url.pathname === '/api/learn/reset' && request.method === 'POST') {
    const release = maintenanceLock.acquire('restore')
    try {
      const { phrases } = await bodyJson(request)
      json(response, 200, await learnRestore.reset(phrases)); return true
    } finally { release() }
  }
  if (url.pathname === '/api/learn/backup' && request.method === 'POST') {
    const release = maintenanceLock.acquire('export')
    try { json(response, 201, await backupExport.run()); return true } finally { release() }
  }
  // While the folder is swapped or zipped, writes are refused with 503 (the page keeps a learning record
  // and sends it again, records.tsx); reads go on, without their side writes below.
  const maintenance = learnRestore.replacing() || backupExport.exporting()
  if (maintenance && refusedDuringMaintenance(request.method, url)) {
    throw new LearnFolderError(learnRestore.replacing() ? '正在恢复学习记录，请稍候。' : '正在导出备份，请稍候。', 503)
  }
  // Establish the old-history boundary before any new learning fact can be written.
  if (url.pathname.startsWith('/api/learn/') && !maintenance) await mainlineStore.ensureQuizPolicy()
  if (url.pathname === '/api/learn/tasks' && request.method === 'GET') {
    json(response, 200, await tasksService.overview()); return true
  }
  if (url.pathname.startsWith('/api/learn/tasks/') && request.method === 'POST') {
    const action = url.pathname.slice('/api/learn/tasks/'.length), input = await bodyJson(request)
    if (['questions', 'questions/cache'].includes(action)) {
      await listeningResponse(request, response, async (options) => {
        const { audit: _audit, ...result } = await tasksService.questions(input, { ...options, cacheOnly: action.endsWith('/cache') })
        return result
      })
    } else if (['mark', 'mark-redo'].includes(action)) {
      await listeningResponse(request, response, (options) => tasksService.mark(input, { ...options, redo: action === 'mark-redo' }))
    } else if (['open', 'replace', 'switchLine', 'switchForm', 'listening', 'answered', 'check', 'draft', 'self', 'choice', 'exam'].includes(action)) {
      json(response, 200, await tasksService[action](input))
    } else throw new LearnError('任务接口不存在。', 404)
    return true
  }
  const mainlineResult = await mainlineRoutes(request, url)
  if (mainlineResult) { json(response, mainlineResult.status, mainlineResult.payload); return true }
  const progressResult = await textbookProgressRoutes(request, url)
  if (progressResult) { json(response, progressResult.status, progressResult.payload); return true }
  const exampleResult = await examplesRoutes(request, url)
  if (exampleResult) { json(response, exampleResult.status, exampleResult.payload); return true }
  if (await textbookRoutes(request, url, response)) return true
  if (await examRoutes(request, url, response)) return true
  if (await acfleRoutes(request, url, response)) return true
  if (await bookExerciseRoutes(request, url, response)) return true
  if (await bookRoutes(request, url, response)) return true
  if (await uploadedBookRoutes(request, url, response)) return true
  if (await libraryCatalogRoutes(request, url, response)) return true
  const importedReading = await importedReadingRoutes(request, url)
  if (importedReading) { json(response, importedReading.status, importedReading.payload); return true }
  const libraryResult = await wordLibraryRoutes(request, url, response)
  if (libraryResult) { if (!libraryResult.streamed) json(response, libraryResult.status, libraryResult.payload); return true }
  if (url.pathname === '/api/health' && request.method === 'GET') {
    json(response, 200, { ok: true, service: 'parcours-local' }); return true
  }
  if (url.pathname === '/api/learn/pruning' && request.method === 'GET') {
    if (!maintenanceLock.holder()) await generatePruning()
    json(response, 200, { ...await pruningService.overview(), ...(pruningError ? { error: pruningError } : {}) }); return true
  }
  if (url.pathname === '/api/learn/pruning/undo' && request.method === 'POST') {
    const input = await bodyJson(request)
    json(response, 201, await pruningService.undo(input.id, { executor: 'learner', apply: true })); return true
  }
  if (url.pathname === '/api/learn/records' && request.method === 'GET') {
    // During an export or a restore the records are only read.
    if (!maintenanceLock.holder()) {
      await generatePruning()
      // 查两次进复习: words looked up twice join the review queue before the records are read.
      await learnStore.syncWordReviews().catch(() => undefined)
    }
    json(response, 200, await learnStore.records()); return true
  }
  if (url.pathname === '/api/learn/attempts' && request.method === 'POST') {
    const input = await bodyJson(request)
    json(response, 201, await (input.activityId?.startsWith('quiz-') ? mainlineStore.quizAnswer(input) : learnStore.addAttempt(input))); return true
  }
  if (url.pathname === '/api/learn/flags' && request.method === 'POST') {
    json(response, 201, await learnStore.addFlag(await bodyJson(request))); return true
  }
  if (url.pathname === '/api/learn/fluency' && request.method === 'POST') {
    json(response, 201, await learnStore.addFluency(await bodyJson(request))); return true
  }
  if (url.pathname === '/api/learn/fluency/audio-analysis' && request.method === 'POST') {
    const payload = await bodyJson(request)
    json(response, 200, await learnStore.attachFluencyAudioAnalysis(payload.sessionId, payload.rep, payload.audioAnalysis)); return true
  }
  if (url.pathname === '/api/learn/reading' && request.method === 'POST') {
    json(response, 201, await learnStore.addReading(await bodyJson(request))); return true
  }
  if (url.pathname === '/api/learn/listening' && request.method === 'POST') {
    json(response, 201, await learnStore.addListening(await bodyJson(request))); return true
  }
  if (url.pathname === '/api/learn/listening/retell' && request.method === 'POST') {
    const payload = await bodyJson(request)
    const feedback = await readListeningFeedback(payload.feedbackId, { directory: learnStore.directory })
    json(response, 200, await learnStore.attachListeningRetell(payload.sessionId, feedback)); return true
  }
  if (url.pathname === '/api/listening/retell' && request.method === 'POST') {
    const payload = await bodyJson(request)
    await listeningResponse(request, response, (options) => listeningRetell(payload, { directory: learnStore.directory, ...options }), { detached: true })
    return true
  }
  if (url.pathname === '/api/listening/retell' && request.method === 'GET') {
    json(response, 200, await readListeningFeedback(url.searchParams.get('id'), { directory: learnStore.directory })); return true
  }
  if (url.pathname === '/api/learn/writing' && request.method === 'POST') {
    json(response, 201, await learnStore.addWriting(await bodyJson(request))); return true
  }
  if (url.pathname === '/api/learn/speaking' && request.method === 'POST') {
    json(response, 201, await learnStore.addSpeaking(await bodyJson(request))); return true
  }
  if (url.pathname === '/api/speaking/debate' && request.method === 'POST') {
    const payload = await bodyJson(request)
    const controller = new AbortController()
    const cancel = () => { if (!response.writableEnded) controller.abort() }
    response.once('close', cancel)
    try { json(response, 200, await speakingDebate(payload, { directory: learnStore.directory, signal: controller.signal })) }
    finally { response.off('close', cancel) }
    return true
  }
  if (url.pathname === '/api/writing/correct' && request.method === 'POST') {
    const payload = await bodyJson(request)
    const controller = new AbortController()
    const cancel = () => { if (!response.writableEnded) controller.abort() }
    response.once('close', cancel)
    try { json(response, 200, await correctWriting(payload, { directory: learnStore.directory, signal: controller.signal })) }
    finally { response.off('close', cancel) }
    return true
  }
  if (url.pathname === '/api/listening/catalogue' && request.method === 'GET') {
    const position = await mainlineStore.position()
    json(response, 200, await listeningCatalogue((await learnStore.records()).listening, { directory: learnStore.directory, level: position.current?.level ?? position.units.at(-1)?.level ?? 'A1' })); return true
  }
  if (url.pathname === '/api/listening/material' && request.method === 'GET') {
    const position = await mainlineStore.position()
    json(response, 200, (await resolveTextbookTrack({ textbook: url.searchParams.get('textbook'), media: url.searchParams.get('media') }, { directory: learnStore.directory, level: position.current?.level ?? position.units.at(-1)?.level ?? 'A1' })).material); return true
  }
  if (url.pathname === '/api/listening/episodes' && request.method === 'GET') {
    json(response, 200, { episodes: await listBlindEpisodes((await learnStore.records()).listening ?? [], url.searchParams.get('source')) }); return true
  }
  if (url.pathname === '/api/listening/next' && request.method === 'GET') {
    // `preview=1` only looks (listeningNext.mjs): no activity pick, nothing remembered.
    const material = await listeningNext(url.searchParams, {
      records: await learnStore.records(),
      next: nextBlindListening,
      material: (activityId, next) => mainlineStore.material(activityId, next),
      remember: (found) => rememberListeningMaterial(withProgrammeLevel(found), learnStore.directory),
    })
    json(response, 200, withProgrammeLevel(material)); return true
  }
  if (['/api/material-questions', '/api/material-questions/cache'].includes(url.pathname) && request.method === 'POST') {
    const payload = await bodyJson(request)
    await listeningResponse(request, response, async (options) => {
      const position = await mainlineStore.position()
      const result = await materialQuestions(payload, { directory: learnStore.directory, ...options,
        cacheOnly: url.pathname.endsWith('/cache'), level: position.current?.level ?? position.units.at(-1)?.level ?? 'A1' })
      const { audit: _audit, ...visible } = result
      return visible
    })
    return true
  }
  if (url.pathname === '/api/material-questions/attempt' && request.method === 'POST') {
    json(response, 201, await submitMaterialAttempt(await bodyJson(request), { directory: learnStore.directory })); return true
  }
  if (['/api/material-prompts', '/api/material-prompts/cache'].includes(url.pathname) && request.method === 'POST') {
    const payload = await bodyJson(request)
    await listeningResponse(request, response, async (options) => {
      const position = await mainlineStore.position()
      const result = await materialPrompts(payload, { directory: learnStore.directory, ...options,
        cacheOnly: url.pathname.endsWith('/cache'), level: position.current?.level ?? position.units.at(-1)?.level ?? 'A1' })
      const { audit: _audit, ...visible } = result
      return visible
    })
    return true
  }
  if (url.pathname === '/api/material-prompts/item' && request.method === 'GET') {
    json(response, 200, await readMaterialPrompt(url.searchParams.get('id'), { directory: learnStore.directory })); return true
  }
  if (url.pathname === '/api/listening/replay-material' && request.method === 'GET') {
    json(response, 200, await listeningReplayMaterial(url.searchParams.get('key'), { directory: learnStore.directory })); return true
  }
  if (url.pathname === '/api/listening/options' && request.method === 'GET') {
    json(response, 200, await listeningQuestionOptions(Object.fromEntries(url.searchParams), { directory: learnStore.directory })); return true
  }
  if (url.pathname === '/api/listening/questions' && request.method === 'GET') {
    json(response, 200, await readListeningQuestions(url.searchParams.get('key'), { directory: learnStore.directory })); return true
  }
  if (url.pathname === '/api/listening/questions' && request.method === 'POST') {
    const payload = await bodyJson(request)
    await listeningResponse(request, response, async (options) => {
      const position = await mainlineStore.position()
      return listeningQuestions(payload, { directory: learnStore.directory, ...options,
        level: position.current?.level ?? position.units.at(-1)?.level ?? 'A1' })
    }, { detached: true })
    return true
  }
  if (url.pathname === '/api/reading/explain/status' && request.method === 'POST') {
    json(response, 200, await explanationStatus(await bodyJson(request), { directory: learnStore.directory })); return true
  }
  if (url.pathname === '/api/reading/explain' && request.method === 'POST') {
    const payload = await bodyJson(request)
    const controller = new AbortController()
    const cancel = () => { if (!response.writableEnded) controller.abort() }
    response.once('close', cancel)
    try { json(response, 200, await explainReading(payload, { directory: learnStore.directory, signal: controller.signal })) }
    finally { response.off('close', cancel) }
    return true
  }
  if (url.pathname === '/api/learn/settings' && request.method === 'PUT') {
    json(response, 200, await learnStore.saveSettings(await bodyJson(request))); return true
  }
  if (url.pathname === '/api/ai/status' && request.method === 'GET') {
    json(response, 200, await codexStatus()); return true
  }
  if (url.pathname === '/api/ai/codex/status' && request.method === 'GET') {
    json(response, 200, await codexStatus()); return true
  }
  if (url.pathname === '/api/ai/reading/status' && request.method === 'GET') {
    json(response, 200, await readingProviderStatus()); return true
  }
  if (url.pathname === '/api/ai/generation/status' && request.method === 'GET') {
    json(response, 200, await generationServicesStatus()); return true
  }
  // AI 侧栏: models, chat (NDJSON) and stored chats (aiChat.mjs). Before the /api/ai/ POST catch-all below.
  if (await aiChatRoutes(request, url, response)) return true
  if (url.pathname.startsWith('/api/ai/deepseek/')) {
    const handled = await deepSeekKeyRoute({ pathname: url.pathname, method: request.method, contentType: request.headers['content-type'], body: () => bodyJson(request) })
    json(response, handled?.status ?? 404, handled?.payload ?? { error: '页面不存在。' }); return true
  }
  for (const api of Object.values(OFFICIAL_APIS)) {
    if (!url.pathname.startsWith(`/api/ai/${api.id}/`)) continue
    // Save or remove this service's key, or check the connection; nothing sent back contains the key.
    const handled = await api.route({ pathname: url.pathname, method: request.method, contentType: request.headers['content-type'], body: () => bodyJson(request) })
    json(response, handled?.status ?? 404, handled?.payload ?? { error: '页面不存在。' }); return true
  }
  if (url.pathname.startsWith('/api/ai/claude/')) {
    // Save or remove the Claude key, or check the connection; nothing sent back contains the key.
    const handled = await claudeRoute({ pathname: url.pathname, method: request.method, contentType: request.headers['content-type'], body: () => bodyJson(request) })
    json(response, handled?.status ?? 404, handled?.payload ?? { error: '页面不存在。' }); return true
  }
  if (url.pathname === '/api/ai/codex/reading' && request.method === 'POST') {
    const payload = await bodyJson(request)
    json(response, 200, await askCodexReading(payload.input ?? payload, { effort: payload.reasoningEffort })); return true
  }
  if (url.pathname === '/api/ai/key') {
    json(response, 410, { error: 'Parcours 已改用 Codex 的 ChatGPT 登录，无需 API Key。' }); return true
  }
  if (url.pathname === '/api/transcription/status' && request.method === 'GET') {
    json(response, 200, await transcriptionStatus()); return true
  }
  if (url.pathname === '/api/speech/status' && request.method === 'GET') {
    json(response, 200, speechStatus()); return true
  }
  if (url.pathname === '/api/speech/french' && request.method === 'POST') {
    const payload = await bodyJson(request)
    const controller = new AbortController()
    const disconnected = () => { if (!response.writableEnded) controller.abort(new DOMException('朗读已取消。', 'AbortError')) }
    response.once('close', disconnected)
    let result
    try { result = await readAloud(payload, { signal: controller.signal, settings: () => learnStore.settings() }) }
    finally { response.off('close', disconnected) }
    if (response.destroyed) return true
    response.writeHead(200, {
      'Content-Type': 'audio/wav',
      'Content-Length': result.buffer.length,
      'Cache-Control': 'no-store',
      'X-Parcours-Voice': result.voice.id,
    })
    response.end(result.buffer)
    return true
  }
  if (url.pathname === '/api/transcription/models/download' && request.method === 'POST') {
    const payload = await bodyJson(request)
    json(response, 202, { download: startModelDownload(payload.modelId) }); return true
  }
  if (url.pathname === '/api/transcription/models/download' && request.method === 'DELETE') {
    json(response, 202, { download: cancelModelDownload() }); return true
  }
  if (url.pathname === '/api/transcription/models/import' && request.method === 'POST') {
    const modelId = request.headers['x-parcours-model-id']
    if (typeof modelId !== 'string') throw new Error('缺少要导入的模型版本。')
    json(response, 201, await importModelFromRequest(request, modelId)); return true
  }
  if (url.pathname === '/api/learn/folder/reveal' && request.method === 'POST') {
    const payload = await bodyJson(request)
    json(response, 200, await learnFolder.reveal(payload.target ?? 'records')); return true
  }
  if (url.pathname === '/api/library/cahiers/refresh' && request.method === 'POST') {
    json(response, 200, await refreshCahiersIndexInWorker(cahiersRefreshTarget())); return true
  }
  const retired = retiredRoute(request.method, url.pathname)
  if (retired) { json(response, 410, { error: retired }); return true }
  if (url.pathname === '/api/speaking/transcribe' && request.method === 'POST') {
    json(response, 200, await transcribeSpeech(await readSpeechBody(request), { settingsDirectory: learnStore.directory })); return true
  }
  if (url.pathname === '/api/audio/status' || url.pathname === '/api/audio/analyze') {
    const controller = new AbortController()
    const cancel = () => { if (!response.writableEnded) controller.abort() }
    response.once('close', cancel)
    try {
      const handled = await audioAnalysisRoute({
        pathname: url.pathname,
        method: request.method,
        contentType: request.headers['content-type'],
        readRawBody: readAnalyzeBody(request),
        signal: controller.signal,
      }, { directory: learnStore.directory })
      if (handled) { json(response, handled.status, handled.payload); return true }
    } finally { response.off('close', cancel) }
  }
  if (url.pathname === '/api/speaking/feedback' && request.method === 'POST') {
    const payload = await bodyJson(request)
    const [local, model] = await Promise.all([
      Promise.resolve(localSpeakingFindings(Array.isArray(payload.segments) ? payload.segments.map(String) : [])),
      speakingFeedback(payload, { effort: payload.reasoningEffort }),
    ])
    json(response, 200, { ...model, localFindings: local }); return true
  }
  if (url.pathname === '/api/translate/selection' && request.method === 'POST') {
    const payload = await bodyJson(request)
    const controller = new AbortController()
    const cancel = () => { if (!response.writableEnded) controller.abort() }
    response.once('close', cancel)
    try { json(response, 200, await translateSelection(payload, { signal: controller.signal })) }
    finally { response.off('close', cancel) }
    return true
  }
  if (url.pathname === '/api/speaking/follow-up' && request.method === 'POST') {
    const payload = await bodyJson(request)
    json(response, 200, await speakingFollowUp(payload, { effort: payload.reasoningEffort })); return true
  }
  if (url.pathname === '/api/transcription/edito' && request.method === 'POST') {
    const payload = await bodyJson(request)
    const result = await transcribeEditoAudio(payload.collection, Number(payload.trackNumber), payload.modelId)
    json(response, 200, result); return true
  }
  if (url.pathname === '/api/listening/feed' && request.method === 'GET') {
    json(response, 200, { episodes: await fetchRfiFeed() }); return true
  }
  if (url.pathname === '/api/listening/daily' && request.method === 'GET') {
    const date = url.searchParams.get('date') ?? new Date().toISOString().slice(0, 10)
    json(response, 200, await dailyListeningForDate(date)); return true
  }
  if (url.pathname === '/api/listening/edito/feed' && request.method === 'GET') {
    json(response, 200, buildEditoFeed()); return true
  }
  // Édito dictation (src/v3/edito): a transcript made on this Mac, read back or made now. Local only.
  if (url.pathname === '/api/learn/edito/transcript' && request.method === 'GET') {
    json(response, 200, await editoTranscripts.get(url.searchParams.get('collection') ?? '', Number(url.searchParams.get('track')))); return true
  }
  if (url.pathname === '/api/learn/edito/transcribe' && request.method === 'POST') {
    const payload = await bodyJson(request)
    json(response, 200, await editoTranscripts.transcribe(payload.collection, Number(payload.trackNumber), payload.modelId)); return true
  }
  if (url.pathname === '/api/listening/edito/transcript' && request.method === 'POST') {
    const payload = await bodyJson(request)
    json(response, 200, getEditoTranscript(Number(payload.trackNumber))); return true
  }
  if (url.pathname === '/api/listening/edito/audio' && ['GET', 'HEAD'].includes(request.method)) {
    streamEditoAudio(request, response, url.searchParams.get('collection') ?? '', Number(url.searchParams.get('track')))
    return true
  }
  if (url.pathname === '/api/listening/transcript' && request.method === 'POST') {
    const payload = await bodyJson(request)
    const transcript = await fetchRfiTranscript(payload.url)
    json(response, 200, { transcript, source: 'RFI 官方节目页' }); return true
  }
  if (url.pathname === '/api/library/article' && request.method === 'POST') {
    const payload = await bodyJson(request)
    json(response, 200, await fetchPublicArticle(payload.url)); return true
  }
  if (url.pathname === '/api/library/edito/document' && ['GET', 'HEAD'].includes(request.method)) {
    streamEditoDocument(request, response, url.searchParams.get('kind') ?? '')
    return true
  }
  if (url.pathname === '/api/library/private/catalog' && request.method === 'GET') {
    json(response, 200, buildPrivateLibraryCatalog()); return true
  }
  if (url.pathname === '/api/library/materials' && request.method === 'GET') {
    json(response, 200, await getPrivateMaterialCatalog()); return true
  }
  if (url.pathname === '/api/library/materials/lesson' && request.method === 'GET') {
    json(response, 200, await getPrivateMaterialLesson(url.searchParams.get('id') ?? '')); return true
  }
  if (url.pathname === '/api/library/materials/audio' && ['GET', 'HEAD'].includes(request.method)) {
    await streamPrivateMaterialAudio(request, response, url.searchParams.get('id') ?? ''); return true
  }
  if (url.pathname === '/api/library/materials/document' && ['GET', 'HEAD'].includes(request.method)) {
    await streamPrivateMaterialDocument(request, response, url.searchParams.get('id') ?? ''); return true
  }
  if (url.pathname === '/api/library/private/document' && ['GET', 'HEAD'].includes(request.method)) {
    streamPrivateDocument(request, response, url.searchParams.get('id') ?? '')
    return true
  }
  if (url.pathname === '/api/library/cahiers/daily' && request.method === 'GET') {
    const date = url.searchParams.get('date') ?? new Date().toISOString().slice(0, 10)
    const reading = await dailyCahiersArticle(date, (await learnStore.records()).pruning)
    // A cover shown on 今天 (`preview=1`) is not a reading: only opening the article counts for task material.
    if (url.searchParams.get('preview') !== '1') await recordTaskMaterialOpen(learnStore.directory, reading.article.id).catch(() => {}) // A record-write failure must not close the reading page.
    json(response, 200, reading); return true
  }
  if (url.pathname === '/api/library/cahiers/index' && request.method === 'GET') {
    json(response, 200, cahiersIndex()); return true
  }
  if (url.pathname === '/api/library/cahiers/article' && request.method === 'GET') {
    const reading = await cahiersArticle(url.searchParams.get('id') ?? '')
    await recordTaskMaterialOpen(learnStore.directory, reading.article.id).catch(() => {})
    json(response, 200, reading); return true
  }
  if (url.pathname === '/api/library/cahiers/page' && request.method === 'GET') {
    const result = await cahiersPageImage(
      url.searchParams.get('id') ?? '',
      Number(url.searchParams.get('page')),
      Number(url.searchParams.get('width') ?? 1000),
    )
    response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': result.length, 'Cache-Control': 'private, max-age=86400' })
    response.end(result)
    return true
  }
  return false
}

let vite
if (dev) {
  const { createServer: createViteServer } = await import('vite')
  vite = await createViteServer({
    root,
    server: { middlewareMode: true, hmr: { host, port: port + 1 } },
    appType: 'spa',
  })
}

const server = createServer(async (request, response) => {
  // Host, request target and (for /api/) Origin and Sec-Fetch-Site are checked before any routing or body read.
  let url
  try { url = checkRequestOrigin(request, { port, trustedOrigins }) } catch (error) {
    response.writeHead(error.statusCode ?? 400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' })
    response.end(JSON.stringify({ error: error instanceof Error ? error.message : '请求无效。' }))
    return
  }
  try {
    if (url.pathname.startsWith('/api/')) {
      const answered = api(request, response, url)
      // Anything that may write (every non-GET, GETs under /api/learn/ and 书库, and the GETs in LEARN_WRITING_GETS and LEARN_READING_GETS) is counted until it is over;
      // the restore's own requests are not (it waits for the others).
      // The backup export is not counted either: it waits for the others itself (backupExport.mjs).
      if (!url.pathname.startsWith('/api/learn/restore') && url.pathname !== '/api/learn/backup' && (!['GET', 'HEAD'].includes(request.method) || writesLearnFolder(request.method, url) || readsLearnFolder(request.method, url) || url.pathname.startsWith('/api/library/books') || url.pathname.startsWith('/api/library/catalog'))) writeActivity.track(answered)
      if (!await answered) json(response, 404, { error: '接口不存在。' })
      return
    }
    if (vite) {
      vite.middlewares(request, response, () => json(response, 404, { error: '页面不存在。' }))
      return
    }
    const dist = join(root, 'dist')
    const candidate = staticCandidate(dist, url.pathname)
    if (!candidate) { json(response, 400, { error: '地址格式不对。' }); return }
    let file = candidate.file
    if (!candidate.inside || !existsSync(file) || statSync(file).isDirectory()) file = join(dist, 'index.html')
    response.writeHead(200, { 'Content-Type': mimeTypes[extname(file)] ?? 'application/octet-stream' })
    await pipeToResponse(createReadStream(file), response)
  } catch (error) {
    if (response.destroyed || response.writableEnded) return
    const message = error instanceof Error ? error.message : '服务发生未知错误。'
    // Typed errors (the AI services' ClaudeError and GenerationProviderError included) answer with their own status.
    const status = errorStatus(error, [PruningError, PrivateMaterialError, SpeakingError, AudioAnalysisError, TranslateError, LearnError, LearnFolderError, MaterialAttemptError, WordError, DebateError, WritingCorrectionError, ReadingExplainError, ListeningError, TranscriptionNoSpeechError,
      UploadedBookError, CatalogError, EditoTranscriptError, FolderBusyError])
    json(response, status, { error: message })
  }
})

server.listen(port, host, () => {
  void writeActivity.track(generatePruning())
  console.log(`Parcours 已启动：http://${host}:${port}`)
  if (!dev) console.log('正在提供 production build；学习数据仍保存在本机浏览器。')
  // New magazine issues appear in Apple Books over iCloud; index them in the background.
  // Only inside the Mac app: a plain `node server/index.mjs` (e2e, previews) must not write the learner's real index.
  if (!dev && process.env.PARCOURS_MAC_APP === '1') {
    // No Google Drive sync at startup: Drive is not built (its routes answer 410).
    void refreshCahiersIndexInWorker(cahiersRefreshTarget()).catch(() => undefined)
  }
})

let shuttingDown = false
async function shutdown() {
  if (shuttingDown) return
  shuttingDown = true
  listeningTasks.close()
  // The native host requests shutdown only after confirming learning saves.
  // Bound backend cleanup even when process.exit() itself blocks in file I/O.
  if (Number.isInteger(expectedParentPid) && expectedParentPid > 1) armShutdownDeadline()
  await vite?.close()
  await closeSpeechEngine()
  await closeTranscriptionEngine()
  closeCodex()
  server.close(() => process.exit(0))
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
