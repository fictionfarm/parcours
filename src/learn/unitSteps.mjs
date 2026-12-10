// The manifest owns page ranges; this table only assigns publisher sections to steps.
export const BOOK_ORDER = ['latelier-a1', 'latelier-a2', 'latelier-b1', 'latelier-b2']
export const LEVELS = ['A1', 'A2', 'B1', 'B2']
export const UNIT_STEPS = {
  A1: { input: 'all', focus: 'exercises', vocabulary: 'input' },
  A2: { input: 'all', focus: 'exercises', vocabulary: 'input' },
  B1: { input: ['situation', 'extrait', 'au quotidien'], focus: ['fabrique'], vocabulary: ['memo'], output: ['opinion', 'mission'] },
  B2: { input: ['situation', 'extrait', 'au quotidien'], focus: ['fabrique'], vocabulary: ['memo'], output: ['opinion', 'mission'] },
}
export const STEP_LABELS = { input: '输入', focus: '语言聚焦', vocabulary: '词汇', output: '输出', fluency: '流利度', quiz: '单元测验' }
export const levelOf = (id) => LEVELS[BOOK_ORDER.indexOf(id)] ?? 'A1'
export const levelAllows = (level, itemLevel) => LEVELS.indexOf(itemLevel) >= 0 && LEVELS.indexOf(itemLevel) <= (level === 'C1' ? LEVELS.length : LEVELS.indexOf(level))
const normalize = (value) => String(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
export const unitPages = (book, unit) => book.pages.filter((p) => p.page != null && p.page >= unit.startPage && p.page <= unit.endPage).sort((a, b) => a.order - b.order)
export function sectionPages(book, unit, names) {
  const sections = unit.sections.filter((section) => names.some((name) => normalize(section.title).includes(name)))
  return unitPages(book, unit).filter((page) => sections.some((section) => page.page >= section.startPage && page.page <= section.endPage))
}
export function stepsForUnit(book, unit) {
  const level = levelOf(book.id), config = UNIT_STEPS[level], all = unitPages(book, unit)
  const input = config.input === 'all' ? all : sectionPages(book, unit, config.input)
  // Introductory units do not have named sections. They still have to be read.
  const inputPages = input.length ? input : all
  const focusPages = Array.isArray(config.focus) ? sectionPages(book, unit, config.focus) : []
  const vocabularyPages = config.vocabulary === 'input' ? [] : sectionPages(book, unit, config.vocabulary)
  return { level, inputPages, focusPages, vocabularyPages, outputPages: config.output ? sectionPages(book, unit, config.output) : [],
    audio: book.media.filter((medium) => medium.kind === 'audio' && inputPages.some((p) => medium.page === p.page || medium.locations?.some((l) => l.page === p.page))) }
}
