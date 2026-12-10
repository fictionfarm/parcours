import { JSDOM } from 'jsdom'
import { plainText } from './parse.mjs'

const fold = (value) => plainText(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’ʼ]/gu, "'")
const levelsIn = (text) => [...new Set((text.match(/\b(?:A[12]|B[12]|C[12])\b/giu) ?? []).map((s) => s.toUpperCase()))]
const exerciseCategory = (url) => new URL(url).pathname.match(/\/(?:category\/)?exercices\/(a[12]|b[12]|c[12])(?:\/|$)/iu)?.[1].toUpperCase()

export function pageMetadata(page, html = '') {
  const fragment = JSDOM.fragment(html), categories = []
  for (const a of fragment.querySelectorAll('.breadcrumbs a[href],a[rel~="category"]')) {
    if (a.closest('nav,header,footer,aside,.related-posts')) continue
    try {
      const url = new URL(a.getAttribute('href'), page.url).href, level = exerciseCategory(url)
      if (level) categories.push({ level, url, label: plainText(a.textContent) })
    } catch { /* Invalid unrelated links are not evidence. */ }
  }
  const directoryLevel = exerciseCategory(page.url)
  const links = []
  if (directoryLevel && !page.h5p?.length) {
    for (const a of fragment.querySelectorAll('a[href]')) {
      if (a.closest('nav,header,footer,aside,.menu,.sidebar,.breadcrumbs')) continue
      try { links.push(new URL(a.getAttribute('href'), page.url).href.replace(/\/$/u, '')) } catch { /* ignore */ }
    }
  }
  return { categories, directoryLevel: directoryLevel ?? null, links: [...new Set(links)] }
}

export function inferLevel(page, metadata = {}, directories = []) {
  const titleLevels = levelsIn(plainText(page.title)), evidence = []
  if (titleLevels.length) evidence.push({ kind: 'title', levels: titleLevels, text: plainText(page.title) })
  const categoryLevels = [...new Set((metadata.categories ?? []).map((c) => c.level))]
  if (categoryLevels.length) evidence.push({ kind: 'category', levels: categoryLevels, categories: metadata.categories })
  const matching = directories.filter((d) => d.directoryLevel && d.links.includes(page.url.replace(/\/$/u, '')))
  const directoryLevels = [...new Set(matching.map((d) => d.directoryLevel))]
  if (directoryLevels.length) evidence.push({ kind: 'directory', levels: directoryLevels, urls: matching.map((d) => d.url) })
  const first = [titleLevels, categoryLevels, directoryLevels].find((values) => values.length === 1)
  return { level: first?.[0] ?? null, levelEvidence: evidence }
}

// These are grammar labels, not copied exercises. Match named teaching points,
// never ordinary words occurring incidentally in a sentence or site navigation.
const RULES = [
  ['partitif', 'les articles partitifs', /partiti|(?:ajoutez|completez) avec.*'du'.*'de la'/u],
  ['article-indefini', 'les articles indéfinis', /articles? indefini|articles?.*\bun\b.*\bune\b.*\bdes\b|ajoutez.*'un'.*'une'/u],
  ['article-defini', 'les articles définis', /articles? defini/u],
  ['nationalite', "l’accord des adjectifs de nationalité", /adjectifs?.*nationalite/u],
  ['possessif', 'les adjectifs possessifs', /adjectifs? possessifs?/u],
  ['demonstratif', 'les adjectifs démonstratifs', /adjectifs? demonstratifs?/u],
  ['pronom-demonstratif', 'les pronoms démonstratifs', /pronoms? demonstratifs?/u],
  ['negation', 'la négation', /negation|forme negative|phrases? (?:affirmatives|negatives)/u],
  ['contracte', "l’article contracté", /article contracte|(?:completez|prepositions?).*'a'.*'au'.*'aux'/u],
  ['pays', 'les prépositions devant les villes et les pays', /prepositions?.*(?:villes?|pays)/u],
  ['lieu', 'les prépositions de lieu', /prepositions? de lieu/u],
  ['quel', 'les questions avec quel', /questions?.*quel/u],
  ['est-ce', 'les questions avec est-ce que', /questions?.*est-ce/u],
  ['questions', 'les questions : comment, où, pourquoi', /questions?.*(?:comment|pourquoi)/u],
  ['y', 'le pronom y', /pronom y\b/u],
  ['frequence', 'les adverbes de fréquence', /adverbes? de frequence/u],
  ['quantite', "l’expression de la quantité", /quantite|combien.*combien de|difference entre tres et beaucoup/u],
  ['futur-proche', 'le futur proche', /futur proche/u],
  ['passe-compose', 'le passé composé', /passe compose/u],
  ['passe-recent', 'le passé récent', /passe recent/u],
  ['obligation', "l’obligation et la possibilité", /obligation|possibilite.*devoir/u],
  ['pronominal', 'les verbes pronominaux', /verbes? pronominaux/u],
  ['cod', 'les pronoms compléments directs', /pronoms? complements? directs?|pronoms? cod/u],
  ['comparaison', 'la comparaison', /comparaison|comparatif/u],
  ['tonique', 'les pronoms toniques', /pronoms?.*toniques?/u],
  ['sujet', 'les pronoms sujets', /pronoms? sujets?/u],
  ['imperatif', "l’impératif", /imperatif/u],
  ['relatif', 'les pronoms relatifs qui et que', /pronoms? relatifs?.*qui.*que/u],
  ['duree', 'la durée avec pendant et depuis', /duree.*pendant.*depuis/u],
  ['place-adjectif', 'la place des adjectifs', /place (?:de l'|des? )adjectifs?/u],
  ['accord-adjectif', "l’accord des adjectifs", /accord.*adjectif|(?:feminin|pluriel|masculin).*(?:adjectif)|adjectifs?.*(?:feminin|pluriel|masculin)|adjectif qualificatif(?: #\d+)?$/u],
]

export function tagsFor(text) {
  const value = fold(text)
  return RULES.filter(([tag, , regex]) => regex.test(value) && !(tag === 'accord-adjectif' && /compose|couleur|particularit|verbal|participe|attribut|epithete|demi|\bnu\b|nationalite|possessif|demonstratif|adverbe|place de/u.test(value))).map(([tag]) => tag)
}

export function inferTopic(page) {
  const title = plainText(page.title).replace(/^Exercice\s*:\s*/iu, '').replace(/\s*[–—-]\s*AC-FLE\s*$/iu, '')
  const tags = tagsFor(title)
  return tags.length === 1 ? RULES.find(([tag]) => tag === tags[0])[1] : title
}

/** Conservative, deterministic suggestions. Claude must author unit-map.json. */
export function buildCandidates(pages, items, grammar, tagger = tagsFor) {
  if (!grammar?.book || !grammar.units || typeof grammar.units !== 'object') throw new Error('无效的 units-grammar.json')
  const units = Object.entries(grammar.units).map(([number, unit]) => ({
    id: `${grammar.book}:${number}`, title: unit.title,
    points: unit.grammar.map((point) => ({ point, tags: tagger(point) })), verbs: unit.verbs ?? [],
  }))
  const rows = pages.map((page) => {
    const entries = items.flatMap((item) => item.sources.filter((s) => s.sourceRef.id === page.slug).map((source) => ({ item, source })))
    const candidates = []
    for (const unit of units) {
      const matches = new Map()
      for (const { item, source } of entries) {
        if (item.reviewIssues?.length) continue
        // Section headers inside a source block are evidence, but its sentence
        // vocabulary is not. General mixed tests are not mapped wholesale.
        const headings = item.prompt.split('\n').filter((line) => /^(?:\d+[.)]\s*)?(?:les articles|conjugue[rz]|compl[eé]te[rz]|mettez|r[eé][eé]crivez)/iu.test(line)).join('\n')
        const subject = `${page.title}\n${source.h5pTitle}\n${source.instruction}\n${headings}`
        const tags = tagger(subject)
        for (const { point, tags: pointTags } of unit.points) {
          if (tags.some((tag) => pointTags.includes(tag))) {
            if (!matches.has(point)) matches.set(point, new Set())
            matches.get(point).add(item.id)
          }
        }
        // Only explicitly named present-tense verbs can suggest a conjugation unit.
        if (/\bpresent\b/u.test(fold(subject))) for (const verb of unit.verbs) {
          if (new RegExp(`(?:^|[^a-z])${fold(verb).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}(?:$|[^a-z])`, 'u').test(fold(subject))) {
            const point = `${verb} au présent`
            if (!matches.has(point)) matches.set(point, new Set())
            matches.get(point).add(item.id)
          }
        }
      }
      if (matches.size) candidates.push({ unit: unit.id, title: unit.title, status: 'candidate',
        reasons: [...matches].map(([point, ids]) => ({ point, reason: '语法名称出现在页面标题、H5P 标题、指令或题内小标题；需审核题意与难度。', exerciseIds: [...ids] })),
        exerciseIds: [...new Set([...matches.values()].flatMap((ids) => [...ids]))],
        caution: page.level && !grammar.book.endsWith(page.level.toLowerCase()) ? `原页等级 ${page.level}，仅语法交集，需审核目标教材难度。` : '保留原题组；混合题组需逐空审核，候选不代表全组适合该单元。',
      })
    }
    return { page: page.slug, title: page.title, topic: page.topic, level: page.level, exerciseIds: [...new Set(entries.map(({ item }) => item.id))], candidates,
      unmatchedReason: candidates.length ? null : '没有明确命中目标单元语法名称；词汇、进阶语法或混合测试交由 Claude 审核。' }
  })
  const counts = Object.fromEntries(units.map((unit) => [unit.id, new Set(rows.flatMap((page) => page.candidates.filter((c) => c.unit === unit.id).flatMap((c) => c.exerciseIds))).size]))
  const a1Counts = Object.fromEntries(units.map((unit) => [unit.id, new Set(rows.filter((page) => page.level === 'A1').flatMap((page) => page.candidates.filter((c) => c.unit === unit.id).flatMap((c) => c.exerciseIds))).size]))
  return { schemaVersion: 1, status: 'candidate', grammarSource: grammar.source ?? null, book: grammar.book, counts, a1Counts, pages: rows }
}
