// Demo-only stand-in for the learning APIs. scripts/demo/vite-demo.config.ts injects it into the
// dev page; the production bundle never imports it. Every text below is authored placeholder data:
// no textbook text, recordings, exam papers or learning records are read.
import { emptyRecords, fixtureBook } from '../../src/learn/mainlineFixture'
import { unitProgress } from '../../src/learn/mainline.mjs'
import { dayOf, makeSession } from '../../src/learn/coreSession.mjs'
import { GRAMMAR_BANK } from '../../src/learn/unitExercises.mjs'
import { validateWordInput, validateWordRecord, mergeWord } from '../../src/learn/words.mjs'
import { lookupHistory, planWordReviews, wordReviewView, type LookupEvent, type WordReviewEntry } from '../../src/learn/wordReviews.mjs'
import { normalizeLemma } from '../../src/learn/words.mjs'
import { sourceKey, type SourceRef } from '../../src/learn/sourceRef.mjs'
import { exampleState, type ExampleEvent } from '../../src/learn/examples.mjs'
import { localDate } from '../../src/v3/learn/schedule'
import type { BlindListening } from '../../src/v3/learn/listening'
import type { CheckKind, OnboardingServices, OnboardingSnapshot, TranscriptionModel } from '../../src/v3/onboarding/types'

/** Simulates the guide's checks and one download in memory; nothing is fetched, stored or downloaded. */
export function createDemoOnboardingServices(): OnboardingServices {
  // Labels and sizes mirror server/transcription.mjs. Only metadata is copied here.
  const models: TranscriptionModel[] = [
    { id: 'whisper-large-v3-turbo-q5', label: 'Whisper large-v3-turbo · Q5', expectedBytes: 619_628_192, recommended: true, installed: false },
    { id: 'whisper-base-q5', label: 'Whisper Base · Q5', expectedBytes: 63_786_048, installed: false },
  ]
  const checking = { state: 'checking' } as const
  let snapshot: OnboardingSnapshot = {
    connections: { deepseek: checking, generation: checking },
    speech: checking,
    transcription: { state: 'checking', models: [], download: null, busy: false },
    startLevel: records.settings.startLevel,
  }
  let disposed = false
  const listeners = new Set<() => void>()
  const checks = new Map<CheckKind, ReturnType<typeof setTimeout>>()
  let download: ReturnType<typeof setTimeout> | undefined
  const publish = (next: OnboardingSnapshot) => {
    if (disposed) return
    snapshot = next
    listeners.forEach((listener) => listener())
  }
  const transcription = (changes: Partial<OnboardingSnapshot['transcription']>) => publish({ ...snapshot, transcription: { ...snapshot.transcription, ...changes } })
  const settled = (kind: CheckKind) => {
    if (kind === 'speech') publish({ ...snapshot, speech: { state: 'ready' } })
    else if (kind === 'transcription') {
      const list = snapshot.transcription.models.length ? snapshot.transcription.models : models
      const ready = list.some((model) => model.installed)
      transcription({ state: ready ? 'ready' : 'unavailable', message: ready ? undefined : '还没有下载转写模型。', models: list })
    // The demo's invented settings choose DeepSeek for drafting.
    } else publish({ ...snapshot, connections: { ...snapshot.connections, [kind]: kind === 'generation' ? { state: 'ready', service: 'deepseek' } : { state: 'ready' } } })
  }
  const check = (kind: CheckKind) => {
    if (disposed) return
    clearTimeout(checks.get(kind))
    if (kind === 'speech') publish({ ...snapshot, speech: checking })
    else if (kind === 'transcription') transcription({ state: 'checking' })
    else publish({ ...snapshot, connections: { ...snapshot.connections, [kind]: kind === 'generation' ? { ...checking, service: snapshot.connections.generation.service } : checking } })
    if (disposed) return
    checks.set(kind, setTimeout(() => { checks.delete(kind); settled(kind) }, 700))
  }
  const tick = () => {
    download = undefined
    const current = snapshot.transcription.download
    if (disposed || current?.state !== 'downloading') return
    const progress = Math.min(100, current.progress + 5)
    if (progress < 100) {
      transcription({ download: { ...current, progress } })
      if (!disposed) download = setTimeout(tick, 250)
      return
    }
    transcription({ state: 'ready', message: undefined, download: null,
      models: snapshot.transcription.models.map((model) => model.id === current.modelId ? { ...model, installed: true } : model) })
  }
  ;(['deepseek', 'generation', 'speech', 'transcription'] as const).forEach(check)
  return {
    demo: true,
    getSnapshot: () => snapshot,
    subscribe: (listener) => { if (!disposed) listeners.add(listener); return () => { listeners.delete(listener) } },
    check,
    startDownload: (modelId) => {
      if (disposed || snapshot.transcription.download?.state === 'downloading'
        || !snapshot.transcription.models.some((model) => model.id === modelId && !model.installed)) return
      transcription({ download: { modelId, state: 'downloading', progress: 0 }, actionError: undefined })
      if (!disposed) download = setTimeout(tick, 250)
    },
    // Kept in the demo's in-memory settings, as 设置 would save it; nothing is written.
    saveStartLevel: (level) => {
      records.settings.startLevel = level
      publish({ ...snapshot, startLevel: level })
      return Promise.resolve()
    },
    cancelDownload: () => {
      const current = snapshot.transcription.download
      if (disposed || current?.state !== 'downloading') return
      clearTimeout(download); download = undefined
      transcription({ download: { modelId: current.modelId, state: 'cancelled', progress: 0 } })
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      checks.forEach(clearTimeout); clearTimeout(download)
      checks.clear(); download = undefined; listeners.clear()
    },
  }
}

const at = new Date().toISOString()
const sentence = 'Camille regarde la petite maison près du jardin avec son amie.'
const records = { ...emptyRecords(), directory: '演示模式（不写入磁盘）' }
for (const field of ['attempts', 'flags', 'fluency', 'reading', 'listening', 'writing', 'speaking', 'textbook', 'mainline'] as const) records[field] ??= []

// Today: an authored A1 unit with the four core lines already selected (unit 1 follows it, unread).
const book = fixtureBook('latelier-a1', ['0', '1'])
// The later books, so choosing another start level (引导 or 设置) has a unit to open. Authored metadata only.
const laterBooks = [fixtureBook('latelier-a2', ['0', '1']), fixtureBook('latelier-b1', ['1', '2']), fixtureBook('latelier-b2', ['1', '2'])]
records.textbook = book.pages.filter((p) => p.sourceRef.unit === '0').map((p) => ({ type: 'page-view', sourceRef: p.sourceRef, at, sessionId: 'demo-input' }))
records.mainline!.push({ type: 'listened', sourceRef: { ...book.sourceRef, media: 'audio-0' }, played: 8, duration: 10, at, sessionId: 'demo-audio' })
const selection = makeSession({ current: unitProgress(book, book.units[0], [book], records), records, today: dayOf(at), at, candidates: {
  itemIds: GRAMMAR_BANK.filter((item) => item.level === 'A2').slice(0, 10).map((item) => item.id),
  writing: { itemId: 'w-01', title: 'Faut-il apprendre à se passer de son téléphone ?', words: 160 },
  speaking: { itemId: 's-01', title: 'Téléphones interdits en salle', speakingSeconds: 180 },
  input: { kind: 'unavailable', reason: '演示模式没有扩展材料。' }, tenses: ['présent'],
} })
if (selection) records.mainline!.push(selection)

// Twelve earlier study days, so streaks, statistics and history lists have something to show.
const bank = GRAMMAR_BANK.filter((item) => item.level === 'A1' || item.level === 'A2')
for (let day = 1; day <= 12; day++) {
  const when = new Date(Date.now() - day * 86_400_000).toISOString(), sessionId = `demo-day-${day}`
  for (let i = 0; i < 8; i++) {
    const item = bank[(day * 8 + i) % bank.length]
    records.attempts.push({ at: when, itemId: item.id, answer: 'réponse', correct: (day + i) % 4 !== 0, ms: 4000 + i * 300, kind: 'first', sessionId })
  }
  records.reading.push({ at: when, kind: 'free', source: 'literature', docId: 'daudet-chevre', from: day, to: day + 4, words: 120 + day * 10, seconds: 240, lookups: day % 3, sessionId })
  if (day % 2) records.listening.push({ at: when, kind: 'blind', sourceId: 'rfi-mots-actualite', episodeId: `demo-${day}`, title: `Épisode inventé ${day}`, correct: 3 + (day % 3), total: 6,
    gaps: 4, gapsCorrect: 3, seconds: 300, replayed: false, sessionId, level: 'A1' })
}

// A week of study a month ago, weaker than now, so 我的 has something to compare with.
for (let day = 31; day <= 37; day++) {
  const when = new Date(Date.now() - day * 86_400_000).toISOString(), sessionId = `demo-then-${day}`
  for (let i = 0; i < 8; i++) records.attempts.push({ at: when, itemId: bank[(day * 8 + i) % bank.length].id, answer: 'réponse', correct: (day + i) % 2 === 0, ms: 6000, kind: 'first', sessionId })
  records.reading.push({ at: when, kind: 'free', source: 'literature', docId: 'daudet-chevre', from: 1, to: 2, words: 100, seconds: 300, lookups: 6 + day % 3, sessionId })
  if (day % 2) records.listening.push({ at: when, kind: 'blind', sourceId: 'rfi-mots-actualite', episodeId: `demo-then-${day}`, title: `Épisode inventé ${day}`, correct: 2 + (day % 2), total: 6,
    gaps: 4, gapsCorrect: 1, seconds: 300, replayed: true, sessionId, level: 'A1' })
}

// Writing and debates a month ago and now, so 我的 › 对比 can put them side by side.
const structure = { problematique: true, arguments: 1, exemples: false, connecteurs: ['parce que'], conclusion: false, adviceZh: '演示建议：补一个例子。' }
const correction = { original: 'je suis aller', corrected: 'je suis allé', type: 'accord' as const, explanationZh: '演示：过去分词要配合。', accepted: true }
records.writing.push(
  { at: new Date(Date.now() - 33 * 86_400_000).toISOString(), kind: 'piece', mode: 'daily', sujetId: 'w-02', words: 42, seconds: 900, provider: 'codex', sessionId: 'demo-writing-then',
    text: 'Je pense que le téléphone est utile. Hier je suis aller au jardin avec mon téléphone et je regarde les photos. C’est bien mais c’est trop.',
    corrections: Array.from({ length: 6 }, () => correction), structure },
  { at: new Date(Date.now() - 2 * 86_400_000).toISOString(), kind: 'piece', mode: 'daily', sujetId: 'w-03', words: 58, seconds: 840, provider: 'codex', sessionId: 'demo-writing-now',
    text: 'D’abord, le téléphone nous aide à garder le contact. Par exemple, Camille parle chaque soir avec son amie qui habite loin. Ensuite, il faut savoir le poser pour profiter du jardin.',
    corrections: [correction, { ...correction, original: 'le poser', corrected: 'le ranger', type: 'vocabulaire' }], structure: { ...structure, arguments: 2, exemples: true, conclusion: true } })
const debate = (days: number, seconds: number, transcript: string, points: number) => ({ at: new Date(Date.now() - days * 86_400_000).toISOString(), kind: 'debate' as const, documentId: 's-01', seconds, transcript,
  recognized: 'ok' as const, followUps: [], sessionId: `demo-debate-${days}`,
  structure: { position: true, positionFr: 'Je pense que oui.', arguments: Array.from({ length: points }, () => ({ summaryZh: '演示论点', evidenceFr: 'près du jardin', hasExample: points > 1 })), conclusion: points > 1, connecteurs: ['parce que'], adviceZh: '演示建议' } })
records.speaking.push(debate(34, 48, 'Euh… je pense que oui. Le téléphone… c’est pratique. Voilà.', 1),
  debate(1, 96, 'Je pense que les téléphones doivent rester dans le sac. D’abord, on écoute mieux le professeur. Ensuite, on parle plus avec les amis. Pour conclure, une règle simple aide tout le monde.', 2))

// Task ladders: one stage half done, the next just opened.
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
const done = (ladderId: string, rung: number, days: number) => ({ type: 'completed', taskId: `demo-${ladderId}-${rung}`, ladderId, rung, at: ago(days), method: 'local', score: 16, total: 20 })
const tasks = { mismatches: [], unseen: [], current: { bookId: 'latelier-a1', unit: '1' }, ladders: [
  { id: 'latelier-a1:1', bookId: 'latelier-a1', level: 'A1', stage: 1, units: ['0', '1', '2'], rungs: [
    { rung: 1, name: '读懂', completed: done('latelier-a1:1', 1, 9), days: 2 }, { rung: 2, name: '转述', completed: done('latelier-a1:1', 2, 6), days: 3 }, { rung: 3, name: '仿写', days: null }] },
  { id: 'latelier-a1:2', bookId: 'latelier-a1', level: 'A1', stage: 2, units: ['3', '4', '5'], rungs: [{ rung: 1, name: '读懂', days: null }] },
] }
const templates: Record<number, { id: string; instruction: string; length: { unit: 'words' | 'sentences'; min: number; max: number | null } | null }> = {
  1: { id: 'reading', instruction: '读这两页，回答题组。', length: null },
  2: { id: 'retell', instruction: '用自己的话转述这两页讲了什么。', length: { unit: 'sentences', min: 4, max: 6 } },
  3: { id: 'imitation', instruction: '仿照材料，写一段介绍你的房间。', length: { unit: 'words', min: 40, max: 60 } },
  4: { id: 'independent', instruction: '不看材料，写一段你周末做的事。', length: { unit: 'words', min: 60, max: 80 } },
  5: { id: 'synthesis', instruction: '读两份材料，写给朋友一封短信。', length: { unit: 'words', min: 40, max: 60 } },
}
function taskView(ladderId: string, rung: number) {
  const level = 'A1', material = { kind: 'textbook', id: 'latelier-a1', pages: [2, 3], unit: '1' }
  return { task: { type: 'assigned', taskId: `demo-${ladderId}-${rung}`, ladderId, rung, at, level, material, template: templates[rung] ?? templates[3], line: 'reading', form: 'written',
    link: '/library/textbooks/latelier-a1/2', requirements: { chunks: ['chunk-1', 'chunk-2'], grammar: 'present' },
    hints: [{ id: 'chunk-1', zh: '在……旁边', initials: 'à c…' }, { id: 'chunk-2', zh: '和朋友一起', initials: 'a… s… a…' }], grammar: { id: 'present', nameZh: '现在时' } },
  drafts: [], marks: [], choices: [], completed: null, answered: [], criteria: [] }
}

const examples: ExampleEvent[] = Array.from({ length: 60 }, (_, i) => {
  const id = `ex-${String(i + 1).padStart(64, '0')}`
  return { type: 'collect', exampleId: id, itemId: id, sessionId: 'demo', at, sourceRef: { kind: 'free', id: 'demo', label: '演示例句' },
    text: `${sentence} Voici la phrase ${i + 1}.`, translationZh: `演示例句 ${i + 1}`, style: 'underline', anchor: sentence }
})
examples.push({ ...examples[0], type: 'daily', date: localDate(at) })
// One missing translation makes the existing repair action reviewable in the preview.
examples[1].translationZh = undefined

const words = Array.from({ length: 70 }, (_, i) => validateWordRecord({ ...validateWordInput({ lemma: i ? `mot-${i}` : 'parler', meaningZh: `演示词条 ${i}`, partOfSpeech: i ? '名词' : '动词',
  forms: [{ form: i ? `mots-${i}` : 'parlons', context: sentence, source: '演示数据', at }] }), id: `word-${i}`, createdAt: at, updatedAt: at }))

// Words looked up while reading the demo novel, article and textbook, so the reading pages' margins have something to show.
type Place = { kind: 'literature' | 'magazine' | 'textbook'; id: string; label: string; paragraph?: number; page?: number }
const novel = (paragraph: number): Place => ({ kind: 'literature', id: 'daudet-chevre', label: 'Un jardin inventé', paragraph })
const magazine = (paragraph: number): Place => ({ kind: 'magazine', id: 'demo-article', label: 'La fenêtre du jardin', paragraph })
const textbookPage = (page: number): Place => ({ kind: 'textbook', id: 'latelier-a1', label: 'Livre inventé A1', page })
const lookedUp: [lemma: string, meaningZh: string, partOfSpeech: string, form: string, places: Place[]][] = [
  ['éclairer', '照亮', '动词', 'éclaire', [novel(15), novel(3)]], ['le chemin', '路，小路', '名词', 'chemin', [novel(15)]],
  ['près de', '靠近，在…旁边', '介词短语', 'près de', [novel(16), novel(8), magazine(1)]], ['la fenêtre', '窗户', '名词', 'fenêtre', [novel(17), textbookPage(2)]],
  ['regarder', '看，注视', '动词', 'regarde', [magazine(0), textbookPage(2)]], ['une amie', '女性朋友', '名词', 'amie', [magazine(3)]],
  // More words looked up twice than one day's review limit takes, so the queue moves two on to tomorrow.
  ['la maison', '房子', '名词', 'maison', [novel(20), novel(21)]], ['le jardin', '花园', '名词', 'jardin', [novel(20), novel(22)]],
  ['petit', '小的', '形容词', 'petite', [novel(21), novel(23)]], ['ouvrir', '打开', '动词', 'ouvre', [novel(22), novel(24)]],
  ['la porte', '门', '名词', 'porte', [novel(23), novel(25)]], ['le matin', '早上', '名词', 'matin', [novel(24), novel(26)]],
  ['souvent', '经常', '副词', 'souvent', [novel(25), novel(27)]], ['ensemble', '一起', '副词', 'ensemble', [novel(26), novel(28)]],
]
words.push(...lookedUp.map(([lemma, meaningZh, partOfSpeech, form, places], i) => validateWordRecord({ ...validateWordInput({ lemma, meaningZh, partOfSpeech,
  forms: places.map((place) => ({ form, context: sentence, source: place.label, at, sourceRef: place })) }),
  id: `word-read-${i}`, createdAt: at, updatedAt: at })))
// 查两次进复习: the same queue rule as the app (wordReviews.mjs), kept in memory.
const wordQueue: WordReviewEntry[] = []
const lookupEvents: LookupEvent[] = []
// Corrections to recognised text made in this demo page; gone on reload.
const textFixes: { key: string; sourceRef: SourceRef; original: string; text: string; accuracy: string; at: string }[] = []
function syncWordQueue() {
  wordQueue.push(...planWordReviews(words, wordQueue, localDate(new Date()), { lookups: lookupEvents }))
  records.wordReviews = wordQueue.flatMap((entry) => wordReviewView(entry, words.find((word) => word.id === entry.wordId), lookupEvents) ?? [])
}

const material: BlindListening = {
  source: { id: 'rfi-mots-actualite', name: '演示节目', minutes: 1 }, level: 'A1', textbook: 'latelier-a1', media: 'audio-1', dictation: true,
  episode: { id: 'demo-audio', title: 'Une maison inventée', audioUrl: '/demo-audio.wav', pageUrl: 'https://example.test/demo', publishedAt: '2026-10-30', duration: '00:02' },
}
const reading = { issue: { id: 'demo', title: 'Cahiers inventés', number: 1, textSource: 'pdf' },
  article: { id: 'demo-article', title: 'La fenêtre du jardin', author: '演示', readMinutes: 2, wordCount: 400, level: 'A1', section: '演示', spreads: [{ page: 1, text: Array.from({ length: 20 }, () => sentence).join('\n\n'), wordCount: 400 }] },
  originalUrl: '', sequence: { index: 1, total: 1 } }

function wave() {
  const samples = 8000 * 2, bytes = new DataView(new ArrayBuffer(44 + samples * 2))
  const text = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) bytes.setUint8(offset + i, value.charCodeAt(i)) }
  text(0, 'RIFF'); bytes.setUint32(4, bytes.byteLength - 8, true); text(8, 'WAVEfmt '); bytes.setUint32(16, 16, true)
  bytes.setUint16(20, 1, true); bytes.setUint16(22, 1, true); bytes.setUint32(24, 8000, true); bytes.setUint32(28, 16000, true)
  bytes.setUint16(32, 2, true); bytes.setUint16(34, 16, true); text(36, 'data'); bytes.setUint32(40, samples * 2, true)
  for (let i = 0; i < samples; i++) bytes.setInt16(44 + i * 2, Math.round(1000 * Math.sin(2 * Math.PI * 220 * i / 8000)), true)
  return bytes.buffer
}

// 书库: six invented imports covering every status (organised, not yet, reading on this Mac, failed).
// Every line of text here is written for the demo; nothing comes from a real book.
type DemoBook = { id: string; kind: 'literature' | 'magazine' | 'textbook'; title: string; author: string; format: 'epub' | 'txt' | 'pdf'; importedAt: string; textSource: 'text' | 'ocr'
  paragraphCount: number; pageCount?: number; ocr?: { status: 'pending' | 'running' | 'done' | 'failed'; done: number; total: number; error?: string }
  processing: { status: string; error?: string; processedAt?: string }; metadataEdited?: boolean; level?: string; chapterCount?: number; articleCount?: number; sectionCount?: number }
const demoLines = (topic: string, count: number) => Array.from({ length: count }, (_, i) => `${topic} : une phrase inventée pour la démonstration, numéro ${i + 1}, sans aucun texte réel.`)
const DEMO_DUP = 'book-d000000000000007', DEMO_NOVEL = 'book-d000000000000001', DEMO_RAW = 'book-d000000000000002', DEMO_MAG = 'book-d000000000000003', DEMO_SCAN = 'book-d000000000000004', DEMO_TEXT = 'book-d000000000000005'
const novelParagraphs = demoLines('Lucie traverse le pont', 24)
const demoBooks: DemoBook[] = [
  { id: DEMO_NOVEL, kind: 'literature', title: 'Le pont de Lucie', author: 'Auteur inventé', format: 'epub', importedAt: ago(9), textSource: 'text', paragraphCount: 24,
    processing: { status: 'processed', processedAt: ago(8) }, level: 'A2', chapterCount: 2 },
  { id: DEMO_RAW, kind: 'literature', title: 'Un hiver à la gare', author: '', format: 'txt', importedAt: ago(5), textSource: 'text', paragraphCount: 12, processing: { status: 'unprocessed' } },
  { id: DEMO_MAG, kind: 'magazine', title: 'Revue inventée n° 7', author: '', format: 'pdf', importedAt: ago(4), textSource: 'text', paragraphCount: 30, pageCount: 6,
    processing: { status: 'processed', processedAt: ago(3) }, level: 'B1', articleCount: 2 },
  { id: DEMO_SCAN, kind: 'magazine', title: 'Revue scannée (演示)', author: '', format: 'pdf', importedAt: ago(1), textSource: 'ocr', paragraphCount: 0, pageCount: 40,
    ocr: { status: 'running', done: 6, total: 40 }, processing: { status: 'unprocessed' } },
  { id: DEMO_TEXT, kind: 'textbook', title: 'Méthode inventée A1', author: '', format: 'pdf', importedAt: ago(2), textSource: 'text', paragraphCount: 40, pageCount: 12,
    processing: { status: 'processed', processedAt: ago(1) }, level: 'A1', sectionCount: 2 },
  { id: 'book-d000000000000006', kind: 'literature', title: 'Carnet de voyage inventé', author: '', format: 'txt', importedAt: ago(1), textSource: 'text', paragraphCount: 18,
    processing: { status: 'failed', error: '模型的回答两次都没有通过检查（演示）。' } },
  // The same issue as the bundled N° 800: 书库 marks it, 电影手册 lists it once.
  { id: DEMO_DUP, kind: 'magazine', title: 'Cahiers inventés n° 800', author: '', format: 'pdf', importedAt: ago(6), textSource: 'text', paragraphCount: 20, pageCount: 4,
    processing: { status: 'processed', processedAt: ago(6) }, level: 'B1', articleCount: 2 },
]
const demoArticles = [
  { id: `${DEMO_MAG}-a1`, issueId: DEMO_MAG, issueTitle: 'Revue inventée n° 7', title: 'Le marché du dimanche', section: 'VILLE', author: '', level: 'B1', pages: [2, 3], wordCount: 320, readMinutes: 3, textSource: 'text' },
  { id: `${DEMO_MAG}-a2`, issueId: DEMO_MAG, issueTitle: 'Revue inventée n° 7', title: 'Une salle de cinéma rouvre', section: 'CULTURE', author: '', level: 'A2', pages: [4, 5], wordCount: 280, readMinutes: 3, textSource: 'text' },
]
const demoTextbook = { id: DEMO_TEXT, kind: 'textbook', title: 'Méthode inventée A1', author: '', level: 'A1', levelReasonZh: '演示：入门句型。', textSource: 'text', pageCount: 12, processedAt: ago(1),
  sections: [{ title: 'Unité 1 · Se présenter', pages: { from: 2, to: 6 } }, { title: 'Unité 2 · En ville', pages: { from: 7, to: 12 } }], exercisePages: [4, 9], listeningPages: [5, 10] }
const demoTrash: { book: DemoBook; deletedAt: string }[] = [{ deletedAt: ago(2), book: { id: 'book-d00000000000trash', kind: 'literature', title: 'Les jours de pluie (inventé)', author: 'Autrice inventée',
  format: 'txt', importedAt: ago(20), textSource: 'text', paragraphCount: 30, processing: { status: 'unprocessed' } } }]
function demoBookRoute(method: string, url: URL, body: unknown, init?: RequestInit): Response | undefined {
  const path = url.pathname
  const scan = demoBooks.find((book) => book.id === DEMO_SCAN)
  if (scan?.ocr?.status === 'running') scan.ocr.done = Math.min(scan.ocr.total, scan.ocr.done + 1)
  if (scan?.ocr && scan.ocr.done >= scan.ocr.total) { scan.ocr = { status: 'done', done: scan.ocr.total, total: scan.ocr.total }; scan.paragraphCount = 60 }
  if (path === '/api/library/books' && method === 'GET') return json({ books: demoBooks })
  // 最近删除 and the folder fingerprint (uploadedBooks.mjs): one invented book starts in 最近删除.
  if (path === '/api/library/books/state' && method === 'GET') return json({ signature: `demo-${demoBooks.length}-${demoTrash.length}` })
  if (path === '/api/library/books/trash' && method === 'GET') return json({ books: demoTrash.map(({ book: trashed, deletedAt }) => ({ id: trashed.id, title: trashed.title, author: trashed.author, kind: trashed.kind, format: trashed.format, deletedAt })) })
  if (path.startsWith('/api/library/books/trash/')) {
    const [, trashId, trashAction] = path.slice('/api/library/books/'.length).split('/')
    const index = demoTrash.findIndex((entry) => entry.book.id === trashId)
    if (index < 0) return json({ error: '最近删除里没有这本书。' }, 404)
    const [entry] = demoTrash.splice(index, 1)
    if (trashAction === 'restore' && method === 'POST') { demoBooks.push(entry.book); return json({ book: entry.book }) }
    if (!trashAction && method === 'DELETE') return json({ purged: true, id: trashId })
    demoTrash.splice(index, 0, entry); return json({ error: '这个操作不支持。' }, 405)
  }
  if (path === '/api/library/books' && method === 'POST') {
    const kind = (url.searchParams.get('kind') ?? 'literature') as DemoBook['kind']
    const name = decodeURIComponent(new Headers(init?.headers).get('X-Parcours-File-Name') ?? '')
    // Like editoGuard.mjs: an Édito file name is refused at import (« éditorial » is not Édito).
    if (/edito(?!r)/u.test(name.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase())) return json({ error: 'Édito 有自己的入口，不需要导入书库，也不用 AI 整理。' }, 400)
    const format: DemoBook['format'] = /\.pdf$/iu.test(name) || (kind !== 'literature' && !name) ? 'pdf' : /\.epub$/iu.test(name) ? 'epub' : 'txt'
    const book: DemoBook = { id: `book-d${String(Date.now()).slice(-15).padStart(15, '0')}`, kind, title: name.replace(/\.[a-z]+$/iu, '') || '刚导入的演示书', author: '', format,
      importedAt: new Date().toISOString(), textSource: 'text', paragraphCount: 8, pageCount: format === 'pdf' ? 6 : undefined, processing: { status: 'unprocessed' } }
    demoBooks.push(book); return json({ book, duplicate: false }, 201)
  }
  const [id, action] = path.slice('/api/library/books/'.length).split('/')
  const book = demoBooks.find((entry) => entry.id === id)
  if (path.startsWith('/api/library/books/')) {
    if (!book) return json({ error: '没有找到这本书。' }, 404)
    if (!action && method === 'GET') return json({ ...book, paragraphs: book.id === DEMO_NOVEL ? novelParagraphs : demoLines('Un hiver à la gare', book.paragraphCount) })
    if (!action && method === 'PATCH') {
      // Like the service: a new title or author marks the record edited; only a new kind makes an organised book stale.
      const edits = body as Partial<Pick<DemoBook, 'kind' | 'title' | 'author'>>
      if (edits.title !== undefined && !edits.title.trim()) return json({ error: '书名不能为空，最多 200 字。' }, 400)
      const kindChanged = edits.kind !== undefined && edits.kind !== book.kind
      Object.assign(book, edits, edits.title !== undefined || edits.author !== undefined ? { metadataEdited: true } : {})
      if (kindChanged && book.processing.status === 'processed') book.processing = { status: 'stale' }
      return json({ book })
    }
    if (!action && method === 'DELETE') { demoBooks.splice(demoBooks.indexOf(book), 1); demoTrash.unshift({ book, deletedAt: new Date().toISOString() }); return json({ deleted: true, id }) }
    if (action === 'ocr' && method === 'POST') { book.ocr = { status: 'pending', done: 0, total: book.ocr?.total ?? 10 }; return json({ book }, 202) }
    const chosen = url.searchParams.get('model') ? `${url.searchParams.get('service') === 'claude' ? 'Claude' : 'DeepSeek'} 的 ${url.searchParams.get('model')}` : 'DeepSeek'
    const sends = { calls: 2, text: `会发送给 ${chosen}（演示，不会真的发送）：《${book.title}》开头和结尾的几段、疑似标题的短行，约 6000 字，调用 2 次。` }
    if (action === 'process' && method === 'GET') return json({ id, kind: book.kind, status: book.processing.status, sends })
    if (action === 'process' && method === 'POST') {
      const events = [{ type: 'sends', sends }, { type: 'progress', progress: { stage: 'sending', call: 1, calls: 2 } }, { type: 'progress', progress: { stage: 'checking', call: 1, calls: 2 } },
        { type: 'progress', progress: { stage: 'sending', call: 2, calls: 2 } }, { type: 'progress', progress: { stage: 'saving' } }]
      const encoder = new TextEncoder()
      // Stopping on the page cancels the body: nothing more is sent and the book is not marked organised.
      let cancelled = false
      const stream = new ReadableStream({ async start(controller) {
        for (const event of events) {
          if (cancelled) return
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`)); await new Promise((resolve) => setTimeout(resolve, 700))
        }
        if (cancelled) return
        Object.assign(book, { processing: { status: 'processed', processedAt: new Date().toISOString() }, level: book.level ?? 'A2' },
          book.kind === 'magazine' ? { articleCount: demoArticles.length, pageCount: book.pageCount ?? 6 } : {})
        controller.enqueue(encoder.encode(`${JSON.stringify({ type: 'result', result: { book } })}\n`)); controller.close()
      }, cancel() { cancelled = true } })
      return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } })
    }
  }
  if (path === '/api/library/imported/literature') return json({ books: [{ id: DEMO_NOVEL, title: 'Le pont de Lucie', author: 'Auteur inventé', level: 'A2', textSource: 'text', processedAt: ago(8), paragraphCount: 24, chapters: [{ title: 'Chapitre un', from: 1, to: 12 }, { title: 'Chapitre deux', from: 13, to: 24 }] }] })
  if (path === `/api/library/books/${DEMO_NOVEL}/literature`) return json({ id: DEMO_NOVEL, kind: 'literature', uploaded: true, level: 'A2', levelReasonZh: '演示。', title: 'Le pont de Lucie', author: 'Auteur inventé',
    format: 'epub', textSource: 'text', processedAt: ago(8), paragraphs: novelParagraphs, chapters: [{ title: 'Chapitre un', from: 1, to: 12 }, { title: 'Chapitre deux', from: 13, to: 24 }] })
  if (/^\/api\/library\/books\/[^/]+\/literature$/u.test(path)) return json({ error: '这本文学还没有用 AI 整理，整理后才能用。', code: 'not-processed' }, 404)
  // A magazine made on the AI page lists the same invented articles as the demo issue.
  const magazine = /^\/api\/library\/books\/([^/]+)\/articles$/u.exec(path)?.[1]
  const organisedMagazine = demoBooks.find((entry) => entry.id === magazine && entry.kind === 'magazine' && entry.processing.status === 'processed')
  if (organisedMagazine) return json({ book: organisedMagazine, articles: demoArticles })
  const article = path === '/api/library/imported/magazines/article' ? demoArticles.find((entry) => entry.id === url.searchParams.get('id')) : undefined
  if (article) return json({ issue: { id: DEMO_MAG, title: article.issueTitle, number: '', documentId: DEMO_MAG, textSource: 'text' }, sequence: { index: demoArticles.indexOf(article) + 1, total: demoArticles.length },
    article: { ...article, spreads: article.pages.map((page) => ({ page, text: demoLines(article.title, 5).join(' '), wordCount: 80 })), paragraphs: demoLines(article.title, 10) } })
  if (path === `/api/library/books/${DEMO_TEXT}/textbook`) return json(demoTextbook)
  if (path === `/api/library/books/${DEMO_TEXT}/pages`) {
    const pages = (url.searchParams.get('pages') ?? '').split(',').map(Number)
    return json({ title: demoTextbook.title, accuracy: 'original', section: 'Unité 1 · Se présenter', pages: pages.map((page) => ({ page, text: [`Page ${page}`, 'Camille regarde la petite maison près du jardin. Une lampe éclaire le chemin.', ...demoLines('Exercice inventé', 3), String(page)].join('\n'), wordCount: 60 })) })
  }
  if (path.startsWith('/api/library/imported/')) return json({ error: '演示里没有这本书的整理结果。', code: 'not-processed' }, 404)
  return undefined
}

// 书库's catalogue: the bundled demo issues, one invented tale and two invented textbooks, beside the imports above.
// Overrides and filled authors are kept in memory for the session only.
const demoOverrides: Record<string, { title?: string; author?: string }> = {}
const demoFilled = new Set<string>()
type DemoCatalogItem = Record<string, unknown> & { id: string; segment: string; title: string; author: string }
function demoUploadStatus(book: DemoBook) {
  if (book.ocr?.status === 'pending' || book.ocr?.status === 'running') return 'ocr'
  const status = book.processing.status
  return status === 'processed' ? 'new' : status
}
function demoCatalog(): DemoCatalogItem[] {
  const flags = { canDelete: false, canProcess: false, canFillAuthors: false, editable: true }
  const issues = demoCahiersIndex().slice(0, 6).map((issue, n) => ({ ...flags, id: issue.id, segment: 'magazine', source: 'bundled', title: `${issue.title} · N° ${issue.number}`,
    author: n === 1 ? '' : 'Rédactrice inventée', authorSource: n === 1 ? 'fallback' : 'index', info: [`N° ${issue.number}`, `${issue.articles.length} 篇`], sort: `0-${String(n).padStart(3, '0')}`,
    cover: true, status: n === 0 ? 'reading' : 'new', progress: n === 0 ? { read: 1, total: issue.articles.length, unit: 'articles' } : undefined, canFillAuthors: !demoFilled.has(issue.id) && n < 2 }))
  const imported = demoBooks.map((book) => {
    const segment = book.kind
    return { id: book.id, segment, source: 'imported', title: book.title, author: book.author, info: [book.format.toUpperCase(), book.pageCount ? `${book.pageCount} 页` : undefined, book.level].filter(Boolean),
      sort: segment === 'magazine' ? `1-${book.importedAt}` : segment === 'textbook' ? `a1-z-${book.title}` : `${book.author || 'zz'}-${book.title}`,
      cover: book.format !== 'txt', status: demoUploadStatus(book), duplicateOf: book.id === DEMO_DUP ? { id: 'demo-older', number: '800' } : undefined,
      canDelete: true, canProcess: true, canFillAuthors: book.id === DEMO_MAG && book.processing.status === 'processed' && !demoFilled.has(book.id), editable: true, upload: book }
  })
  const bundled = [
    { ...flags, id: 'literature-demo-conte', segment: 'literature', source: 'bundled', title: 'Un conte de la gare', author: 'Auteur Imaginaire', authorSource: 'index', info: ['A2', '24 段'], sort: 'imaginaire-conte',
      cover: false, status: 'reading', progress: { read: 40, total: 100, unit: 'percent' } },
    { ...flags, id: 'textbook-demo-a1', segment: 'textbook', source: 'bundled', title: 'Livre inventé A1', author: 'Éditions inventées', authorSource: 'publisher', info: ['A1', '120 页'], sort: 'a1-a',
      cover: true, status: 'reading', progress: { read: 12, total: 100, unit: 'percent' } },
    { ...flags, id: 'textbook-demo-a1-cahier', segment: 'textbook', source: 'bundled', title: 'Livre inventé A1 · Cahier', author: 'Éditions inventées', authorSource: 'publisher', info: ['A1', '80 页'], sort: 'a1-b',
      cover: true, status: 'new' },
  ]
  return [...issues, ...imported, ...bundled].map((item) => ({ ...item, ...demoOverrides[item.id] }))
}
const demoSection = (articles: { id: string; title: string; author?: string; pages: number[]; readMinutes: number }[], filled: boolean) => articles.map((article, i) => ({
  id: article.id, title: article.title, author: article.author && article.author !== '自编' ? article.author : filled || i % 3 === 0 ? `Signature inventée ${i + 1}` : '',
  pages: [article.pages[0], article.pages.at(-1)! + 1], readMinutes: article.readMinutes, level: i % 2 ? 'B1' : 'B2' }))
function demoContents(item: DemoCatalogItem) {
  const book = demoBooks.find((entry) => entry.id === item.id)
  if (book && book.kind !== 'literature' && book.processing.status !== 'processed') return { kind: 'none', reason: '还没有整理，整理后才有目录。' }
  if (item.segment === 'magazine') {
    const issue = demoCahiersIndex().find((entry) => entry.id === item.id)
    const articles = demoSection(issue?.articles ?? demoArticles, demoFilled.has(item.id))
    const half = Math.ceil(articles.length / 2)
    return { kind: 'magazine', sections: [{ name: 'Cinéma', articles: articles.slice(0, half) }, { name: 'Entretiens', articles: articles.slice(half) }].filter((section) => section.articles.length) }
  }
  if (item.segment === 'literature') return { kind: 'literature', paragraphCount: book?.paragraphCount ?? 24,
    chapters: item.id === DEMO_NOVEL ? [{ title: 'Chapitre un', from: 1 }, { title: 'Chapitre deux', from: 13 }] : [] }
  if (item.id === DEMO_TEXT) return { kind: 'textbook', units: demoTextbook.sections.map((section) => ({ title: section.title, pages: [section.pages.from, section.pages.to] })) }
  return { kind: 'textbook', units: Array.from({ length: 6 }, (_, i) => ({ title: `Unité ${i + 1} · Leçon inventée`, pages: [10 + i * 18, 27 + i * 18] })) }
}
function demoCahiersIssues() {
  const bundled = demoCahiersIndex().map((issue) => ({ id: issue.id, title: issue.title, number: issue.number, source: 'bundled', articles: issue.articles }))
  const imported = demoBooks.filter((book) => book.kind === 'magazine' && book.processing.status === 'processed' && book.id !== DEMO_DUP)
    .map((book) => ({ id: book.id, title: book.title, source: 'imported', articles: demoArticles.map((article) => ({ ...article, issueId: book.id, id: book.id === DEMO_MAG ? article.id : `${book.id}-${article.id.split('-').at(-1)}` })) }))
  return [...bundled, ...imported]
}
function demoCatalogRoute(method: string, url: URL, body: unknown): Response | undefined {
  const path = url.pathname
  if (path === '/api/library/catalog' && method === 'GET') return json({ items: demoCatalog() })
  const [itemId, action] = path.slice('/api/library/catalog/'.length).split('/').map(decodeURIComponent)
  const item = demoCatalog().find((entry) => entry.id === itemId)
  if (!item) return json({ error: '没有找到这一项。' }, 404)
  if (!action && method === 'GET') return json({ item, contents: demoContents(item) })
  if (!action && method === 'PATCH') {
    const edits = (body ?? {}) as { title?: string; author?: string }
    if (edits.title !== undefined && !edits.title.trim()) return json({ error: '标题不能为空，最多 200 字。' }, 400)
    const book = demoBooks.find((entry) => entry.id === itemId)
    if (book) Object.assign(book, edits, { metadataEdited: true })
    else demoOverrides[itemId] = { ...demoOverrides[itemId], ...edits, ...(edits.author === '' ? { author: undefined } : {}) }
    return json({ item: demoCatalog().find((entry) => entry.id === itemId) })
  }
  if (action === 'authors' && method === 'GET') return json({ sends: { articles: 4, calls: 1, text: '会发送给 DeepSeek（演示，不会真的发送）：4 篇没有作者的文章里找到的署名候选（« par 名字 » 前后各约 60 字的短片段，带编号），分 1 次发送。另外 1 篇文中没有候选，不发送。模型只回答选哪个编号，作者名由本机从原文里取出。' } })
  if (action === 'authors' && method === 'POST') {
    const encoder = new TextEncoder()
    let cancelled = false
    const stream = new ReadableStream({ async start(controller) {
      controller.enqueue(encoder.encode(`${JSON.stringify({ type: 'progress', done: 0, calls: 1 })}\n`))
      await new Promise((resolve) => setTimeout(resolve, 1200))
      if (cancelled) return
      demoFilled.add(itemId)
      controller.enqueue(encoder.encode(`${JSON.stringify({ type: 'progress', done: 1, calls: 1 })}\n${JSON.stringify({ type: 'result', filled: 3, total: 4 })}\n`)); controller.close()
    }, cancel() { cancelled = true } })
    return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } })
  }
  return undefined
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
type Route = [method: string, pattern: RegExp, reply: (body: unknown, url: URL) => Response | Promise<Response>]
// Settings: two invented transcription models. Downloading the larger one takes about six seconds here.
const MODELS = [
  { id: 'demo-large', label: '演示模型 · 推荐', description: '更准', recommended: true, expectedBytes: 620_000_000 },
  { id: 'demo-base', label: '演示模型 · 轻量', description: '更快', recommended: false, expectedBytes: 64_000_000 },
]
const installedModels = new Set(['demo-base'])
let modelDownload: { modelId: string; startedAt: number } | undefined
function transcription() {
  const model = MODELS.find((item) => item.id === modelDownload?.modelId)
  const fraction = modelDownload ? (Date.now() - modelDownload.startedAt) / 6000 : 0
  if (model && fraction >= 1) { installedModels.add(model.id); modelDownload = undefined }
  return { engine: { available: true }, models: MODELS.map((item) => ({ ...item, installed: installedModels.has(item.id) })),
    download: model && modelDownload ? { modelId: model.id, state: fraction > .9 ? 'verifying' : 'downloading', receivedBytes: Math.round(model.expectedBytes * Math.min(1, fraction / .9)), totalBytes: model.expectedBytes } : null }
}
// Édito B2 in the demo: two invented books, a few tracks (a tone, served by vite-demo.config.ts),
// invented transcripts. 练习册's "local transcription" is kept in memory for this page load only.
const EDITO_TEXTS = [
  'Camille ouvre la fenêtre. Le jardin est calme ce matin.\nElle prend un café et regarde la rue.',
  'Le marché du samedi est plein de couleurs. On y trouve des fruits et des fleurs.',
  'Paul attend le train de huit heures. Il lit un journal inventé.',
]
const editoEpisodes = (kind: 'student' | 'workbook', count: number) => Array.from({ length: count }, (_, i) => {
  const track = i + 1, padded = String(track).padStart(kind === 'student' ? 3 : 2, '0')
  return { id: `edito-${kind}-${padded}`, title: kind === 'student' && i < 3 ? `Piste inventée ${track}` : `Édito B2 · ${kind === 'student' ? '学生用书' : '练习册'} · 音轨 ${padded}`,
    description: '演示占位', publishedAt: '', duration: '本地 MP3', pageUrl: `/api/library/edito/document?kind=${kind}`,
    audioUrl: `/api/listening/edito/audio?collection=${kind}&track=${track}`, source: kind, sourceKind: `edito-${kind}`,
    transcriptAvailable: kind === 'student' && i < 3, trackNumber: track, pageLabel: kind === 'student' ? `教材第 ${10 + i * 2} 页` : '配套教材' }
})
const editoFeed = { available: true, documents: { student: true, workbook: true, practice: false }, collections: [
  { id: 'edito-student', title: 'Édito B2 · 学生用书', description: '演示', transcriptMode: 'official-local', episodes: editoEpisodes('student', 8) },
  { id: 'edito-workbook', title: 'Édito B2 · 练习册', description: '演示', transcriptMode: 'unavailable', episodes: editoEpisodes('workbook', 5) },
] }
const editoWorkbookTranscripts = new Map<string, string>()
const routes: Route[] = [
  ['GET', /^\/api\/listening\/edito\/feed$/u, () => json(editoFeed)],
  ['POST', /^\/api\/listening\/edito\/transcript$/u, (body) => {
    const track = Number((body as { trackNumber?: number } | null)?.trackNumber)
    return EDITO_TEXTS[track - 1] ? json({ transcript: EDITO_TEXTS[track - 1], source: '演示', title: `Piste inventée ${track}`, page: 10 }) : json({ error: '这条音轨没有可用的教材官方转录。' }, 422)
  }],
  ['GET', /^\/api\/learn\/edito\/transcript$/u, (_body, url) => {
    const transcript = editoWorkbookTranscripts.get(`${url.searchParams.get('collection')}:${url.searchParams.get('track')}`)
    return json(transcript ? { transcript, modelId: 'demo-base', at } : { transcript: null })
  }],
  ['POST', /^\/api\/learn\/edito\/transcribe$/u, async (body) => {
    const { collection, trackNumber } = body as { collection: string; trackNumber: number }
    await new Promise((resolve) => setTimeout(resolve, 900))
    const transcript = EDITO_TEXTS[(trackNumber - 1) % EDITO_TEXTS.length]
    editoWorkbookTranscripts.set(`${collection}:${trackNumber}`, transcript)
    return json({ transcript, modelId: 'demo-base', at: new Date().toISOString() })
  }],
  ['GET', /^\/api\/learn\/mainline\/catalogue$/u, () => json([book, ...laterBooks])],
  ['POST', /^\/api\/learn\/mainline\/sync$/u, () => json({})],
  // Starting a session, the unit quiz, the retelling after blind listening, a material question: invented results.
  // A unit other than the authored A1 one (another start level) gets its session from the page's own candidates.
  ['POST', /^\/api\/learn\/mainline\/start$/u, (body) => {
    const { sourceRef, candidates } = body as { sourceRef: { id: string; unit: string }; candidates: Parameters<typeof makeSession>[0]['candidates'] }
    const target = laterBooks.find((entry) => entry.id === sourceRef.id), unit = target?.units.find((entry) => String(entry.unit) === sourceRef.unit)
    if (!target || !unit) return json(selection)
    const day = dayOf(new Date().toISOString()), existing = (records.mainline as { type: string; sessionId?: string }[]).find((event) => event.type === 'session-started' && event.sessionId === `core-${day}-${target.id}-${unit.unit}`)
    if (existing) return json(existing)
    const session = makeSession({ current: unitProgress(target, unit, [book, ...laterBooks], records), records, today: day, at: new Date().toISOString(), candidates })
    if (session) records.mainline!.push(session)
    return json(session)
  }],
  ['POST', /^\/api\/learn\/mainline\/quiz-start$/u, (body) => { const event = { type: 'quiz-started', at: new Date().toISOString(), sessionId: 'demo-quiz', activityId: `demo-quiz-${Date.now()}`,
    sourceRef: (body as { sourceRef: unknown }).sourceRef, itemIds: bank.slice(0, 10).map((item) => item.id) }; (records.mainline as unknown[]).push(event); return json(event) }],
  ['POST', /^\/api\/learn\/mainline\/quiz-finish$/u, (body) => { const started = (records.mainline as { type: string; activityId?: string; sourceRef?: unknown }[]).find((event) => event.type === 'quiz-started' && event.activityId === (body as { activityId: string }).activityId)
    const event = { type: 'quiz-finished', at: new Date().toISOString(), sessionId: 'demo-quiz', activityId: (body as { activityId: string }).activityId, sourceRef: started?.sourceRef ?? book.sourceRef, correct: 8, total: 10, passed: true }
    ;(records.mainline as unknown[]).push(event); return json(event) }],
  ['*', /^\/api\/listening\/retell$/u, () => json({ id: 'demo-retell', points: { covered: 2, partial: 1, missed: 1, wrong: 0 }, warnings: [], items: [
    { pointId: 'p1', status: 'covered', quote: 'Camille regarde la petite maison', explanationZh: '说到了：卡米耶在看小房子。' },
    { pointId: 'p2', status: 'covered', quote: 'près du jardin', explanationZh: '说到了：在花园旁边。' },
    { pointId: 'p3', status: 'partial', quote: 'avec son amie', explanationZh: '只说了有人陪着，没说是她的朋友。' },
    { pointId: 'p4', status: 'missed', quote: '', explanationZh: '漏了：窗户是开着的。' }] })],
  ['POST', /^\/api\/learn\/listening\/retell$/u, () => json({ ...records.listening[0], retell: { mode: 'typed', points: { covered: 2, partial: 1, missed: 1, wrong: 0 } } })],
  ['POST', /^\/api\/material-questions\/attempt$/u, (body) => { const input = body as { groupId: string; questionId: string; sessionId: string; answer: string; selfAssessment?: string }
    return json({ ...input, id: `demo-attempt-${Date.now()}`, at: new Date().toISOString(), questionType: 'comprehension', material: { kind: 'literature', id: 'daudet-chevre', label: 'Un jardin inventé' }, level: 'A1', accuracy: 'original', grading: 'auto', correct: true }) }],
  ['POST', /^\/api\/learn\/pruning\/undo$/u, (body) => json(body)],
  ['GET', /^\/api\/(?:books|acfle)\/exercises$/u, () => json([])],
  ['GET', /^\/api\/learn\/tasks$/u, () => json(tasks)],
  ['POST', /^\/api\/learn\/tasks\/open$/u, (body) => { const { ladderId, rung } = body as { ladderId: string; rung: number }; return json(taskView(ladderId, rung)) }],
  ['POST', /^\/api\/learn\/tasks\/check$/u, (body) => { const text = String((body as { text?: string }).text ?? ''), words = text.split(/\s+/u).filter(Boolean).length
    return json({ words, sentences: text.split(/[.!?]+/u).filter((s) => s.trim()).length, lengthOk: words >= 40 && words <= 60, chunks: [{ id: 'chunk-1', used: false }, { id: 'chunk-2', used: false }], overlaps: [] }) }],
  ['GET', /^\/api\/learn\/records$/u, () => { syncWordQueue(); return json(records) }],
  ['POST', /^\/api\/learn\/(?:reading|fluency|attempts|writing|speaking|listening|flags|mainline\/events)$/u, (body) => json({ ...(body as object), at }, 201)],
  ['POST', /^\/api\/learn\/fluency\/audio-analysis$/u, (body) => { const input = body as { sessionId?: string; rep?: number; audioAnalysis?: unknown }; return json({ kind: 'reread', sessionId: input.sessionId, rep: input.rep, audioAnalysis: input.audioAnalysis, at }) }],
  // Kept for the rest of the visit, merged as the service does (the AI page's model choice among them).
  ['PUT', /^\/api\/learn\/settings$/u, (body) => { Object.assign(records.settings, body as object); return json(records.settings) }],
  ['GET', /^\/api\/learn\/pruning$/u, () => json({ latest: null, decisions: [] })],
  // What the AI-backed steps answer with, so their result screens can be previewed. All invented.
  ['POST', /^\/api\/writing\/correct$/u, (body) => {
    const text = String((body as { text?: string }).text ?? ''), first = text.split(/\s+/u).filter(Boolean)[0] ?? 'Je'
    return json({ provider: 'deepseek', correctedText: text, corrections: [
      { original: first, corrected: first, type: 'orthographe', explanationZh: '演示批改：这里是一条拼写类的修改说明。' },
      { original: 'je suis aller', corrected: 'je suis allé', type: 'accord', explanationZh: '演示批改：过去分词要和主语配合。' },
    ], structure: { problematique: true, arguments: 2, exemples: true, connecteurs: ["D'abord", 'ensuite'], conclusion: false, adviceZh: '演示建议：结尾补一句收束的话。' } })
  }],
  ['POST', /^\/api\/speaking\/transcribe$/u, () => json({ text: 'Je pense que la maison inventée est près du jardin.', modelId: 'demo' })],
  ['POST', /^\/api\/speaking\/debate$/u, () => json({ structure: { position: true, positionFr: 'Je pense que oui.', arguments: [{ summaryZh: '演示论点：离花园近。', evidenceFr: 'près du jardin', hasExample: true }],
    conclusion: false, connecteurs: ['parce que'], adviceZh: '演示建议：最后用一句话收尾。' }, followUps: [{ questionFr: 'Pourquoi ce jardin est-il important ?', whyZh: '演示追问：请你补充理由。' }] })],
  ['POST', /^\/api\/speaking\/follow-up$/u, () => json({ question: 'Pouvez-vous donner un exemple ?', intentZh: '演示追问：请举一个例子。' })],
  ['POST', /^\/api\/listening\/transcript$/u, () => json({ transcript: 'Camille regarde la petite maison près du jardin. Voici la phrase 1.', source: 'demo' })],
  ['GET', /^\/api\/learn\/words$/u, () => json(words)],
  ['POST', /^\/api\/learn\/words$/u, (body) => {
    try {
      const incoming = validateWordInput(body), timestamp = new Date().toISOString()
      const existing = words.find(word => word.lemma === incoming.lemma)
      if (existing) { const merged = mergeWord(existing, incoming, timestamp); Object.assign(existing, merged); syncWordQueue(); return json(existing) }
      const word = validateWordRecord({ ...incoming, id: crypto.randomUUID(), createdAt: timestamp, updatedAt: timestamp })
      words.push(word); syncWordQueue(); return json(word, 201)
    } catch { return json({ error: '演示词条格式有误。' }, 400) }
  }],
  // 查两次进复习, in memory: the same rule as the server (learn.mjs addLookup).
  ['POST', /^\/api\/learn\/words\/lookups$/u, (body) => {
    const input = body as Omit<LookupEvent, 'at'>
    if (!input?.lemma || !input.form) return json({ error: '演示查词记录无效。' }, 400)
    const event = { ...input, lemma: normalizeLemma(input.lemma), at: new Date().toISOString() }
    lookupEvents.push(event)
    const own = lookupEvents.filter((entry) => entry.lemma === event.lemma), saved = words.find((word) => word.lemma === event.lemma)
    const lookups = lookupHistory(saved ?? { lemma: event.lemma, forms: [] }, own).length
    if (!saved && lookups >= 2) {
      const at = event.at
      words.push(validateWordRecord({ ...validateWordInput({ lemma: event.lemma, partOfSpeech: event.partOfSpeech ?? '', gender: event.gender ?? '', meaningZh: event.meaningZh ?? '',
        forms: own.map(({ form, context, source, sourceRef, at: when }) => ({ form, context: context ?? '', source: source ?? '', at: when, ...(sourceRef ? { sourceRef } : {}) })) }),
      id: crypto.randomUUID(), createdAt: at, updatedAt: at }))
    }
    syncWordQueue()
    return json({ lookups, review: records.wordReviews?.find((review) => review.lemma === event.lemma) }, 201)
  }],
  ['DELETE', /^\/api\/learn\/words\/[^/]+$/u, (_body, url) => {
    const index = words.findIndex(word => word.id === decodeURIComponent(url.pathname.split('/').pop()!))
    if (index < 0) return json({ error: '演示词条不存在。' }, 404)
    words.splice(index, 1); return json({ deleted: true })
  }],
  ['POST', /^\/api\/translate\/selection$/u, (body) => {
    const { selection = '', mode } = body as { selection?: string; mode?: string }
    const sentence = mode === 'sentence' || /[.!?]$/u.test(selection) || selection.split(/\s+/u).length > 8
    return json({ kind: sentence ? 'sentence' : 'lexical', selection, lemma: sentence ? '' : selection.toLocaleLowerCase('fr'),
      partOfSpeech: sentence ? '' : '词语', gender: '', meaningZh: sentence ? '' : '演示词义', translationZh: sentence ? '这是一句用于预览的演示译文。' : '', noteZh: '演示结果', cached: false })
  }],
  ['POST', /^\/api\/reading\/explain\/status$/u, () => json({ provider: 'deepseek', cacheKey: 'demo-paragraph' })],
  ['POST', /^\/api\/reading\/explain$/u, () => json({ provider: 'deepseek', cacheKey: 'demo-paragraph', meaningZh: '这是一段用于预览的演示讲解。', notes: [] })],

  ['PATCH', /^\/api\/learn\/words\/[^/]+$/u, (body, url) => {
    const word = words.find((item) => item.id === decodeURIComponent(url.pathname.split('/').pop()!))
    if (!word) return json({ error: '演示词条不存在。' }, 404)
    Object.assign(word, body as object, { updatedAt: new Date().toISOString() })
    return json(word)
  }],
  ['GET', /^\/api\/learn\/examples$/u, () => json(exampleState(examples))],
  ['*', /^\/api\/learn\/examples\/daily$/u, () => json(exampleState(examples))],
  ['POST', /^\/api\/learn\/examples$/u, (body) => { examples.push(body as ExampleEvent); return json(body) }],
  ['GET', /^\/api\/content\/overrides$/u, (_body, url) => json(textFixes.filter((fix) => fix.key === url.searchParams.get('key')))],
  ['POST', /^\/api\/content\/overrides$/u, (body) => {
    const input = body as { sourceRef: SourceRef; original: string; text: string }
    const fix = { key: sourceKey(input.sourceRef), sourceRef: input.sourceRef, original: input.original, text: input.text, accuracy: 'ocr-verified', at: new Date().toISOString() }
    textFixes.splice(0, textFixes.length, ...textFixes.filter((entry) => entry.key !== fix.key || entry.original !== fix.original), fix)
    return json(fix, 201)
  }],
  ['GET', /^\/api\/external\/frhelper\/status$/u, () => json({ available: false })],
  ['POST', /^\/api\/speech\/french$/u, () => new Response(wave(), { headers: { 'Content-Type': 'audio/wav' } })],
  ['GET', /^\/api\/speech\/status$/u, () => json({ available: true, voice: { name: '演示语音' }, message: '演示音频已就绪' })],
  ['GET', /^\/api\/ai\/codex\/status$/u, () => json({ reachable: true, reasoningEfforts: ['low', 'medium', 'high'] })],
  ['GET', /^\/api\/ai\/reading\/status$/u, () => json({ configured: false, model: 'deepseek-flash', message: '演示模式不连接 AI 服务。' })],
  ['GET', /^\/api\/transcription\/status$/u, () => json(transcription())],
  ['GET', /^\/api\/audio\/status$/u, () => json({ configured: false, provider: 'gemini', model: 'gemini-4-carbon', maxSeconds: 420, maxBytes: 14 * 1024 * 1024, message: '演示模式不连接 Google Gemini。' })],
  ['POST', /^\/api\/transcription\/models\/download$/u, (body) => { modelDownload = { modelId: String((body as { modelId?: string } | null)?.modelId ?? 'demo-large'), startedAt: Date.now() }; return json({ ok: true }) }],
  ['DELETE', /^\/api\/transcription\/models\/download$/u, () => { modelDownload = undefined; return json({ ok: true }) }],
  ['GET', /^\/api\/listening\/catalogue$/u, () => json([{ id: 'latelier-a1', title: 'Livre inventé A1', units: Array.from({ length: 15 }, (_, i) => ({ unit: String(i), title: `Unité ${i}`,
    tracks: Array.from({ length: 20 }, (_, j) => ({ ...material, media: `audio-${j}`, episode: { ...material.episode, title: `Piste ${j + 1}` } })) })) }])],
  ['GET', /^\/api\/listening\/(?:material|next)$/u, () => json(material)],
  ['GET', /^\/api\/listening\/options$/u, () => json({ estimatedSeconds: 180, reasoningEffort: 'high' })],
  ['POST', /^\/api\/listening\/questions$/u, () => json({ questions: [{ kind: 'gist', question: 'Que regarde Camille ?', options: ['Une maison.', 'Une gare.', 'Une mer.'], answer: 0,
    evidence: sentence, explanationZh: '演示句子里提到了房子。' }], filtered: true, transcript: { text: sentence, accuracy: 'original' } })],
  ['GET', /^\/api\/library\/cahiers\/(?:daily|article)$/u, () => json(reading)],
  // 设置: a connected Drive, a backup and a magazine refresh, all invented; nothing is written.
  ['POST', /^\/api\/learn\/backup$/u, () => json({ path: '/demo/Parcours 学习记录.zip', name: 'Parcours 学习记录 演示.zip', bytes: 1024 })],
  ['POST', /^\/api\/learn\/folder\/reveal$/u, () => json({ path: '/demo' })],
  ['POST', /^\/api\/library\/cahiers\/refresh$/u, () => json({ added: [], failed: [], known: 2 })],
  // Two invented issues, so the shelf shows the others under the one being read.
  ['GET', /^\/api\/library\/cahiers\/index$/u, () => json({ issues: demoCahiersIndex() })],
  // 书库 as a catalogue and 电影手册's issue picker (docs/tasks/library-redesign-contract.md §1, §5).
  ['GET', /^\/api\/library\/cahiers\/issues$/u, () => json({ issues: demoCahiersIssues() })],
]
const demoCahiersIndex = () => [
    { id: 'demo', title: 'Cahiers inventés', number: '801', articles: [{ id: 'demo-article', title: reading.article.title, author: '自编', pages: [1], readMinutes: 2 },
      ...['Le plan qui attend', 'Une salle presque vide', 'Lumière de novembre'].map((title, i) => ({ id: `demo-article-${i + 2}`, title, author: '自编', pages: [i + 2], readMinutes: 3 + i }))] },
    { id: 'demo-older', title: 'Cahiers inventés', number: '800', articles: ['Le temps d’un raccord', 'Deux fenêtres sur la cour'].map((title, i) => ({ id: `demo-older-${i + 1}`, title, author: '自编', pages: [i + 1], readMinutes: 4 + i })) },
    // Enough older invented issues that the shelf groups them and points to the whole archive.
    ...DEMO_ARCHIVE_TITLES.map((titles, n) => ({ id: `demo-archive-${n + 1}`, title: 'Cahiers inventés', number: String(799 - n),
      articles: titles.map((title, i) => ({ id: `demo-archive-${n + 1}-${i + 1}`, title, author: '自编', pages: [i + 1], readMinutes: 3 + (i % 4) })) })),
]
// Invented article titles for the older demo issues of 电影手册 (eight issues, six articles each).
const DEMO_ARCHIVE_TITLES = Array.from({ length: 8 }, (_, n) => ['Un plan fixe', 'Une nuit inventée', 'Le hors-champ', 'Un raccord mouvement', 'Le dernier plan', 'Une voix off']
  .map((title, i) => `${title} ${['du port', 'des toits', 'au jardin', 'sous la pluie', 'de l’hiver', 'du matin', 'sans fin', 'en été'][(n + i) % 8]}`))
// The authored content library behind the dev proxy serves these: textbooks, exams and their progress.
const passThrough = /^\/api\/(?:textbooks(?:\/|$)|exams(?:\/|$)|learn\/(?:exams|textbook)(?:\/|$)|reference\/tenses$)/u

// AI 页: two services with invented model lists (Codex not logged in), one authored French-learning chat,
// and replies typed out on a timer. Nothing is sent to a model; every line below is written for the demo.
const demoAiModels: Record<string, { id: string; label: string }[]> = {
  deepseek: [{ id: 'deepseek-v4-pro', label: 'deepseek-v4-pro' }, { id: 'deepseek-flash', label: 'deepseek-flash' }],
  claude: [{ id: 'claude-demo-large', label: 'claude-demo-large' }, { id: 'claude-demo-small', label: 'claude-demo-small' }],
}
type DemoChatMessage = { role: 'user' | 'assistant'; text: string; service?: string; model?: string; at: string; stopped?: boolean }
const demoChats: { id: string; title: string; createdAt: string; updatedAt: string; messages: DemoChatMessage[] }[] = [{
  id: 'd0d0d0d0d0d0d0d1', title: '什么时候用 du、de la？', createdAt: ago(1), updatedAt: ago(1), messages: [
    { role: 'user', text: '什么时候用 du、de la？我总是写成 je mange le pain。', at: ago(1) },
    { role: 'assistant', service: 'deepseek', model: 'deepseek-v4-pro', at: ago(1), text: [
      '说「吃了一些、喝了一些」这种**不确定的量**时，用部分冠词：',
      '- 阳性：Je mange du pain le matin.',
      '- 阴性：Elle boit de la soupe chaude.',
      '- 元音开头：Nous buvons de l’eau.',
      '说「喜欢、讨厌」整类东西时才用定冠词：',
      'J’aime le pain, mais ce soir je mange du riz.',
      '否定句里一般变成 de：Je ne mange pas de pain.',
    ].join('\n\n') },
  ],
}, {
  id: 'd0d0d0d0d0d0d0d2', title: '帮我改一句自我介绍', createdAt: ago(3), updatedAt: ago(3), messages: [
    { role: 'user', text: 'Je suis étudiant et je habite à Lyon depuis deux ans.', at: ago(3) },
    { role: 'assistant', service: 'claude', model: 'claude-demo-large', at: ago(3), text: 'je 在元音前要省音：\n\nJe suis étudiant et j’habite à Lyon depuis deux ans.' },
  ],
}]
const DEMO_AI_REPLY = ['这句可以这样说得更自然：', 'Hier soir, je suis allé au cinéma avec une amie.', '1. **aller** 的复合过去时用 être 作助动词。', '2. 主语是男性时过去分词写 allé，女性写 allée。', '要不要再造一句练习？']
  .join('\n\n')
function demoAiRoute(method: string, url: URL, body: unknown): Response | undefined {
  const path = url.pathname
  if (path === '/api/ai/models' && method === 'GET') {
    const service = url.searchParams.get('service')
    if (!service) return json({ checkModel: 'deepseek-flash', services: [
      { service: 'deepseek', name: 'DeepSeek', available: true }, { service: 'claude', name: 'Claude', available: true },
      { service: 'codex', name: 'Codex', available: false, reason: '本机没有登录 Codex（演示）' }] })
    return json(demoAiModels[service] ? { service, models: demoAiModels[service] } : { service, models: [], error: '本机没有登录 Codex（演示）' })
  }
  if (path === '/api/ai/chats' && method === 'GET') return json({ chats: [...demoChats].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map(({ id, title, updatedAt, messages }) => ({ id, title, updatedAt, messageCount: messages.length })) })
  const chatId = /^\/api\/ai\/chats\/([^/]+)$/u.exec(path)?.[1]
  if (chatId) {
    const index = demoChats.findIndex((chat) => chat.id === chatId)
    if (index < 0) return json({ error: '没有找到这个对话。' }, 404)
    if (method === 'GET') return json(demoChats[index])
    if (method === 'DELETE') { demoChats.splice(index, 1); return json({ deleted: true }) }
  }
  if (path === '/api/ai/chat' && method === 'POST') {
    const { chatId: given, service, model, message } = (body ?? {}) as { chatId?: string; service?: string; model?: string; message?: string }
    const text = String(message ?? '').trim()
    if (!text) return json({ error: '消息不能为空。' }, 400)
    if (!service || !model || !demoAiModels[service]?.some((entry) => entry.id === model)) return json({ error: '这个模型不在该服务的列表里。' }, 400)
    let chat = demoChats.find((entry) => entry.id === given)
    const at = new Date().toISOString(), fresh = !chat
    if (!chat) { chat = { id: `d0d0${Date.now().toString(16).padStart(12, '0')}`.slice(0, 16), title: text.slice(0, 30), createdAt: at, updatedAt: at, messages: [] }; demoChats.push(chat) }
    chat.messages.push({ role: 'user', text, at }); chat.updatedAt = at
    const target = chat, encoder = new TextEncoder(), pieces = DEMO_AI_REPLY.match(/.{1,6}/gsu) ?? []
    let cancelled = false
    const stream = new ReadableStream({ async start(controller) {
      const send = (event: object) => controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`))
      if (fresh) send({ type: 'start', chatId: target.id, title: target.title })
      for (const piece of pieces) {
        await new Promise((resolve) => setTimeout(resolve, 60))
        if (cancelled) return
        send({ type: 'delta', text: piece })
      }
      const reply = { role: 'assistant' as const, text: DEMO_AI_REPLY, service, model, at: new Date().toISOString() }
      target.messages.push(reply); target.updatedAt = reply.at
      send({ type: 'done', message: reply }); controller.close()
    }, cancel() { cancelled = true } })
    return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } })
  }
  return undefined
}

let installed: (() => void) | undefined
/** Called only by the explicitly injected demo bootstrap, never on module import. */
export function installDemoApi() {
  if (installed) return installed
  // The desktop preview uses the same geometry values as the native CSS bridge.
  if (new URLSearchParams(location.search).get('frame') === 'mac') {
    const root = document.documentElement
    for (const [name, value] of Object.entries({ x: 26, y: 26, gap: 20, right: 73, bottom: 33 })) root.style.setProperty(`--traffic-${name}`, `${value}px`)
    root.style.setProperty('--titlebar-height', '52px')
    root.dataset.nativeTraffic = 'visible'
    root.dataset.nativeVibrancy = 'on'
  }
  const previous = window.fetch, original = previous.bind(window)
  const replacement = async (input: RequestInfo | URL, init?: RequestInit) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(href, location.href)
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/') || passThrough.test(url.pathname)) return original(input, init)
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    const route = routes.find(([m, pattern]) => (m === '*' || m === method) && pattern.test(url.pathname))
    let body: unknown
    try { body = typeof init?.body === 'string' ? JSON.parse(init.body) : input instanceof Request ? await input.clone().json() : null } catch { body = null }
    if (url.pathname.startsWith('/api/ai/')) { const reply = demoAiRoute(method, url, body); if (reply) return reply }
    if (/^\/api\/library\/(?:books|imported)(?:\/|$)/u.test(url.pathname)) { const reply = demoBookRoute(method, url, body, init); if (reply) return reply }
    if (/^\/api\/library\/catalog(?:\/|$)/u.test(url.pathname)) { const reply = demoCatalogRoute(method, url, body); if (reply) return reply }
    if (!route) return json({ error: `演示模式未配置接口：${method} ${url.pathname}` }, 501)
    return route[2](body, url)
  }
  window.fetch = replacement
  installed = () => { if (window.fetch === replacement) window.fetch = previous; installed = undefined }
  return installed
}
