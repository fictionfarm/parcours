// Task metadata only; the source bodies are read from the private inventory at draft time.
export const NOTE_TOPICS = [
  { id: 'noun-gender', title: '名词阴阳性的规律', level: 'A2–B1', mode: 'use', placements: ['unit:latelier-a1:2', 'unit:latelier-b1:0'],
    purpose: '整理后缀、语义类别和常见例外，辅助单元语言聚焦。', sources: ['Le genre des noms', 'Le genre des noms communs inanimés'] },
  { id: 'adjective-agreement', title: '颜色形容词和复合形容词的配合', level: 'B1', mode: 'use', placements: ['unit:latelier-b1:2'],
    purpose: '补充颜色词和复合形容词的性数配合。', sources: ['Accord de l’adjectif de couleur', 'Accord de l’adjectif composé'] },
  { id: 'present-stems', title: '现在时的词干和词尾总表', level: 'A1–A2', mode: 'use', placements: ['tense:present', 'verbs'],
    purpose: '按常用程度整理现在时词干和词尾，供动词库与时态库查阅。', sources: ['Le présent de l’indicatif - Grille d’apprentissage', 'Les verbes fréquents au présent'] },
  { id: 'literary-tenses', title: '简单过去时和文学时态（会认就行）', level: 'B1–B2', mode: 'recognition', placements: ['tense:passe-simple', 'literature'],
    purpose: '只讲阅读时如何识别、对应什么常见时态，不要求会变位或背变位表。', sources: ['Le passé simple conjugaison et emploi', 'Les temps littéraires en français'] },
  { id: 'accents', title: '重音符号的拼写规则', level: 'A2', mode: 'use', placements: ['writing:A2'],
    purpose: '写作时查阅 é、è、ê 等的拼写规律和限制。', sources: ['Les accents; l’accent circonflexe, grave et aigu', 'La règle des accents en français'] },
  { id: 'spoken-shortening', title: '口语截短词', level: 'B1', mode: 'use', placements: ['unit:latelier-b1:3'],
    purpose: '辅助本单元 Les abréviations 词汇栏，认识日常截短词和语域。', sources: ['Les principales apocopes en français', 'La troncation – Apocope et Aphérèse'] },
  { id: 'present-document', title: 'DELF B2 口语：介绍文档的方法', level: 'B2', mode: 'use', placements: ['exam:B2:po'],
    purpose: '帮助口语作答时介绍文档，组织主题和问题意识。', sources: ['Présenter un document en français'] },
  { id: 'debate-expressions', title: 'DELF B2 口语常用表达和辩论用语', level: 'B2', mode: 'use', placements: ['exam:B2:po', 'exam:B2:pe'],
    purpose: '口语与写作中表达观点、让步、反驳，注意语域。', sources: ['Les phrases utiles à l’oral du DELF B2', 'Vocabulaire et expressions du débat'] },
  { id: 'telephone', title: '打电话的常用说法', level: 'A2–B1', mode: 'use', placements: ['speaking:mainline-latelier-a1-8-speak'],
    purpose: '日常电话交际中的开场、转接、澄清与结束。', sources: ['Expressions pour téléphoner en français'] },
]

export function normalizeLessonTitle(title) {
  return title.normalize('NFKC').toLowerCase().replace(/^leçon\s*:\s*/u, '').replace(/\u00ad/gu, '')
    .replace(/[’‘]/gu, "'").replace(/[–—]/gu, '-').replace(/\s+/gu, ' ').trim()
}

export function selectNoteSources(inventory) {
  return NOTE_TOPICS.map((topic) => ({ topic, sources: topic.sources.map((title) => {
    const matches = inventory.pages.filter((page) => page.kind === 'lesson' && normalizeLessonTitle(page.title) === normalizeLessonTitle(title))
    if (matches.length !== 1) throw new Error(`参考课须唯一匹配：${title}（${matches.length}）`)
    const { id, title: actualTitle, body, lessonFingerprint } = matches[0]
    return { id, title: actualTitle, body, lessonFingerprint }
  }) }))
}
