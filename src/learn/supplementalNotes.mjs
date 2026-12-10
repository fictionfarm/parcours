const levels = ['A1', 'A2', 'B1', 'B2']
const modes = ['use', 'recognition']
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join(',') === [...keys].sort().join(',')
const text = (value, max) => typeof value === 'string' && value.trim() === value && value.length > 0
  && [...value].length <= max && !/[\r\n<>]/u.test(value)
const chinese = (value, max) => text(value, max) && /\p{Script=Han}/u.test(value)
const french = (value) => text(value, 240) && /\p{Script=Latin}/u.test(value) && !/\p{Script=Han}/u.test(value)
const sentences = (value) => value.split(/[。！？!?]+|\.(?:\s|$)/u).filter((part) => part.trim()).length

/** Placement keys describe the current workspace, never the learner's saved level. */
export function parseNotePlacement(key) {
  if (typeof key !== 'string') throw new Error('讲解位置键无效')
  if (['verbs', 'literature', 'speaking'].includes(key)) return { kind: key }
  const topic = /^speaking:([a-z0-9-]{2,100})$/u.exec(key)
  if (topic) return { kind: 'speaking', topic: topic[1] }
  let match = /^unit:(latelier-(?:a[12]|b[12])):(0|[1-9]\d*)$/u.exec(key)
  if (match && Number(match[2]) <= ({ 'latelier-a1': 8, 'latelier-a2': 8, 'latelier-b1': 10, 'latelier-b2': 12 })[match[1]]
    && (match[1] !== 'latelier-b2' || Number(match[2]) >= 1)) return { kind: 'unit', book: match[1], unit: match[2] }
  match = /^tense:(present|passe-simple)$/u.exec(key)
  if (match) return { kind: 'tense', tense: match[1] }
  match = /^writing:(A1|A2|B1|B2)$/u.exec(key)
  if (match) return { kind: 'writing', level: match[1] }
  match = /^exam:(A1|A2|B1|B2):(co|ce|pe|po)$/u.exec(key)
  if (match) return { kind: 'exam', level: match[1], section: match[2] }
  throw new Error('讲解位置键无效')
}

export function notesAt(notes, placement) {
  try { parseNotePlacement(placement) } catch { return [] }
  return notes.filter((note) => note.placements.includes(placement))
}

export function noteMetrics(note) {
  const zh = [note.title, note.overview, ...note.points.flatMap((p) => [p.text, ...p.examples.map((e) => e.zh)]), ...note.mistakes.map((m) => m.reasonZh)]
  const fr = [...note.points.flatMap((p) => p.examples.map((e) => e.fr)), ...note.mistakes.flatMap((m) => [m.wrongFr, m.rightFr])]
  // Conservative: punctuation and embedded Latin text in Chinese fields also count.
  return { chineseCharacters: zh.reduce((sum, s) => sum + [...s].length, 0), frenchSentences: fr.reduce((sum, s) => sum + sentences(s), 0) }
}

export function validateNote(note) {
  if (!exact(note, ['id', 'title', 'level', 'mode', 'placements', 'overview', 'points', 'mistakes'])
    || !/^[a-z][a-z0-9-]{1,60}$/u.test(note.id) || !chinese(note.title, 55)
    || !modes.includes(note.mode) || typeof note.level !== 'string') throw new Error('讲解字段、标题、编号或模式无效')
  const range = note.level.split('–')
  if (range.length > 2 || range.some((level) => !levels.includes(level)) || (range.length === 2 && levels.indexOf(range[0]) >= levels.indexOf(range[1]))) throw new Error('讲解等级无效')
  if (!Array.isArray(note.placements) || !note.placements.length || new Set(note.placements).size !== note.placements.length) throw new Error('讲解位置缺失或重复')
  note.placements.forEach(parseNotePlacement)
  if (!chinese(note.overview, 180) || sentences(note.overview) !== 1) throw new Error('总述必须是一句中文')
  if (!Array.isArray(note.points) || note.points.length < 3 || note.points.length > 6) throw new Error('要点必须为3–6条')
  for (const point of note.points) {
    if (!exact(point, ['text', 'examples']) || !chinese(point.text, 220) || sentences(point.text) < 1 || sentences(point.text) > 2
      || !Array.isArray(point.examples) || point.examples.length < 1 || point.examples.length > 2) throw new Error('每条要点须有一两句中文和1–2个例句')
    for (const example of point.examples) if (!exact(example, ['fr', 'zh']) || !french(example.fr) || sentences(example.fr) !== 1 || !chinese(example.zh, 160)) throw new Error('例句须为单句法语并配中文意思')
  }
  if (!Array.isArray(note.mistakes) || note.mistakes.length < 1 || note.mistakes.length > 3) throw new Error('常见错误必须为1–3条')
  for (const mistake of note.mistakes) if (!exact(mistake, ['wrongFr', 'rightFr', 'reasonZh']) || !french(mistake.wrongFr) || !french(mistake.rightFr)
    || sentences(mistake.wrongFr) !== 1 || sentences(mistake.rightFr) !== 1 || mistake.wrongFr === mistake.rightFr
    || !chinese(mistake.reasonZh, 160) || sentences(mistake.reasonZh) !== 1) throw new Error('常见错误须为错句、不同的正句和一句中文原因')
  const metrics = noteMetrics(note)
  if (metrics.chineseCharacters > 600 || metrics.frenchSentences > 14) throw new Error('讲解超过600字或14句例句（含错句与正句）')
  if (note.mode === 'recognition') {
    const teaching = [note.overview, ...note.points.map((p) => p.text)].join('。')
    const prose = [teaching, ...note.mistakes.map((m) => m.reasonZh)].join('。')
    const positive = prose.replace(/(?:不必|无需|不用|不要求|不需要)[^。；;！？!?]*/gu, '')
    if (!/认出|识别|辨认|会认/u.test(note.overview) || !/对应|相当于/u.test(teaching)
      || /(?:请|需要|必须|要|应|练习|掌握|背诵|默写|填出|写出|完成|列出).{0,10}(?:变位|词尾|六个人称)|(?:变位|词尾).{0,5}(?:练习|训练|表格|总表)/u.test(positive)) throw new Error('会认就行：须说明识别与时态对应，不要求变位训练')
  }
  return note
}

export function validateNotesDocument(value, { allowEmpty = false } = {}) {
  if (!exact(value, ['schemaVersion', 'notes']) || value.schemaVersion !== 1 || !Array.isArray(value.notes)
    || (!allowEmpty && value.notes.length === 0)) throw new Error('讲解文档格式无效或没有最终稿')
  value.notes.forEach(validateNote)
  if (new Set(value.notes.map((note) => note.id)).size !== value.notes.length) throw new Error('讲解编号重复')
  return value
}
