import { safePath } from './textbooks/paths.mjs'
import { listContentItems } from './contentLibrary.mjs'
import { correctionRanges } from './writingText.mjs'
import { writingReviewId } from '../src/learn/writingReviewId.mjs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createLearnStore } from './learn.mjs'
import { createMainlineStore } from './mainline.mjs'
import { createPruningStore, utilityLines } from './pruning-store.mjs'
import { buildPruningList, generationDue } from '../src/learn/utility.mjs'
import { CONNECTEUR_CHUNKS } from '../src/learn/connecteurChunks.mjs'
import { BLIND_SOURCES } from './blindListening.mjs'
import { programmeListeningLevel } from './listeningRules.mjs'
import { examCatalogue } from './exams/content.mjs'
import { readBookBanks } from './books/routes.mjs'
import { pruningDisplayNames } from './pruningNames.mjs'

export const UTILITY_LIMITATIONS = [
  '词汇库没有独立的复习作答流，未把收藏或遇到次数当作正确率。例句回想是学习者自评，语块按答对且在时限内统计。',
  '旧记录没有逐题请求讲解的事件，explanationRequested 为 null；没有记录不等于没有看过讲解。',
  '打开次数是已有记录中不同会话的下限。旧版只打开未留下记录的行为无法还原；零表示未记录使用，撤下候选仍需人工核对。',
  '精读完成按累计覆盖全文段落；RFI 按盲听提交；考试按分项提交；音轨按已有听完或盲听提交记录。杂志、书和教材没有可靠的整份完成事件，completed 为 null。',
  '当前等级取主线位置，到达日期取首次该等级主线练习记录，缺失则为 null；不把手动翻阅高级教材当作升级，也不倒推低级日期。材料没有明确等级时不生成撤下建议；明确标注等级范围时取其上限。',
  'RFI 以节目为统计与撤下单位，生成时不联网读取新期数。杂志只读已配置的索引元数据；不扫描用户文件或下载材料。',
]

export function magazineUtilityCatalogue(index) {
  return (index?.issues ?? []).flatMap((issue) => [{ kind: 'magazine', id: issue.id, title: issue.title, level: issue.level, sourceRef: { kind: 'magazine', id: issue.id } },
    ...(issue.articles ?? []).map((article) => ({ kind: 'magazine', id: article.id, title: article.title, parentId: issue.id, level: article.level ?? issue.level, sourceRef: { kind: 'magazine', id: article.id } }))])
}
async function materialManifests(content, folder) {
  // Both layers (bundled content library first), one manifest per item id.
  return (await Promise.all(listContentItems(content, folder).filter((entry) => /^[a-z0-9-]+$/u.test(entry.name)).map(async (entry) => {
    try { return JSON.parse(await readFile(await safePath(entry.root, `${entry.name}/manifest.json`), 'utf8')) }
    catch (error) { if (error.code === 'ENOENT') return null; throw error }
  }))).filter(Boolean)
}
export async function collectUtility({ directory, content, extraMaterials = [], bank } = {}) {
  const learn = createLearnStore(directory), mainline = createMainlineStore({ directory, content, bank })
  const [records, catalogue, examples, exams, usage, examContent, books, textbooks, bookManifests] = await Promise.all([
    learn.records(), mainline.utilityCatalogue(), utilityLines(join(directory, 'examples.jsonl')), utilityLines(join(directory, 'exams.jsonl')),
    utilityLines(join(directory, 'material-usage.jsonl')), examCatalogue(content), readBookBanks(content), materialManifests(content, 'textbooks'), materialManifests(content, 'books'),
  ])
  const bookMaterials = new Map(books.map(({ toc, items }) => [toc.book, { kind: 'book', id: toc.book, title: toc.title ?? items[0]?.sourceRef?.label, level: toc.level ?? items[0]?.bookLevel, sourceRef: items[0]?.sourceRef }]))
  for (const book of bookManifests) bookMaterials.set(book.id, { kind: 'book', id: book.id, title: book.title ?? bookMaterials.get(book.id)?.title, level: book.level ?? bookMaterials.get(book.id)?.level, sourceRef: book.sourceRef ?? bookMaterials.get(book.id)?.sourceRef })
  const literature = await Promise.all(['daudet-chevre', 'maupassant-aux-champs', 'maupassant-parure', 'verne-ecueil'].map(async (name) => {
    const doc = JSON.parse(await readFile(new URL(`../content/literature/${name}.json`, import.meta.url), 'utf8'))
    return { kind: 'literature', id: doc.id, title: doc.title, level: doc.level, paragraphs: doc.paragraphs.length, sourceRef: { kind: 'literature', id: doc.id } }
  }))
  return { records: { ...records, currentLevel: catalogue.currentLevel, examples, exams, usage }, items: [...catalogue.items, ...records.writing.flatMap((record) => correctionRanges(record.text, record.corrections).filter((r) => record.corrections[r.index].accepted).map((range) => ({ id: writingReviewId(record, range.index, record.corrections[range.index]), sourceRef: record.sourceRef ?? { kind: 'free', id: 'writing-corrections' } })))], units: catalogue.units,
    chunks: [...CONNECTEUR_CHUNKS, ...catalogue.books.flatMap((book) => book.chunks ?? [])],
    bookQuestions: books.flatMap((book) => book.items),
    materials: [...literature, ...BLIND_SOURCES.map((s) => ({ kind: 'rfi', id: s.id, title: s.name, level: programmeListeningLevel(s.levelRange), sourceRef: { kind: 'rfi', id: s.id } })),
      ...textbooks.flatMap((book) => [{ kind: 'textbook', id: book.id, title: book.title, level: book.level ?? /-([ab][12])(?:-|$)/u.exec(book.id)?.[1].toUpperCase(), sourceRef: book.sourceRef },
        ...(book.media ?? []).filter((m) => m.kind === 'audio').map((m) => ({ kind: 'audio', id: `${book.id}:${m.id}`, title: `${book.title} · ${m.title || (m.piste !== undefined ? `音轨 ${m.piste}` : '教材音轨')}`, parentId: book.id, level: book.level ?? /-([ab][12])(?:-|$)/u.exec(book.id)?.[1].toUpperCase(), sourceRef: { ...book.sourceRef, media: m.id } }))]),
      ...bookMaterials.values(),
      ...examContent.map((exam) => ({ kind: 'exam', id: exam.id, title: exam.title, level: exam.level, sourceRef: exam.sourceRef })), ...extraMaterials],
    limitations: UTILITY_LIMITATIONS }
}
export function createUtilityService({ directory, content, extraMaterials = async () => [], bank } = {}) {
  const store = createPruningStore(directory)
  let pending
  async function generate({ now = new Date(), force = false } = {}) {
    // Cheap check first: a list younger than 14 days means no records need to be read on this request.
    const previous = await store.latest()
    if (!force && previous && !generationDue(previous, true, now)) return store.generate(async () => { throw new Error('not due') }, { now, hasAnswers: true, force })
    const learn = await createLearnStore(directory).records(), examples = await utilityLines(join(directory, 'examples.jsonl'))
    const hasAnswers = learn.attempts.some((a) => a.kind === 'first') || learn.fluency.some((r) => r.kind === 'chunk' && !r.retry) || examples.some((r) => r.type === 'review')
    return store.generate(async () => buildPruningList({ ...await collectUtility({ directory, content, extraMaterials: await extraMaterials(), bank }), now }), { now, hasAnswers, force })
  }
  return { ...store, overview: async () => {
    const overview = await store.overview()
    if (!overview.latest && !overview.decisions.length) return overview
    try {
      const catalogue = await collectUtility({ directory, content, extraMaterials: await extraMaterials(), bank })
      return { ...overview, display: pruningDisplayNames(overview, catalogue) }
    } catch {
      return { ...overview, error: '名称暂时读取失败，请检查本机内容库后重新读取。修剪决定仍然保留。' }
    }
  }, generate: (options) => {
    if (!pending) pending = generate(options).finally(() => { pending = undefined })
    return pending
  } }
}
