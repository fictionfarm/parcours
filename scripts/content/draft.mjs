// DeepSeek drafts the candidates of a batch, point by point (step 1 of content/README.md).
// The plan names the points, how many items each and what to stress; the keys are written by the
// drafting model and are only candidates: rule checks, the blind solve by another model and the
// reviewer's decisions come after. Nothing here marks an item online.
// Usage: node scripts/content/draft.mjs content/grammar/plans/grammar-05.json content/grammar/batch-05.json
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { deepSeekFetch, getDeepSeekCredential, readDeepSeekJson } from '../../server/deepseek.mjs'
import { PERSONS, TENSES, isKnownVerb } from '../../src/learn/conjugation.mjs'

const [planPath, outPath] = process.argv.slice(2)
const plan = JSON.parse(readFileSync(planPath, 'utf8'))
const model = plan.model ?? 'deepseek-flash'
const points = new Map(JSON.parse(readFileSync(join(dirname(outPath), 'points.json'), 'utf8')).points.map((point) => [point.key, point]))
const batch = existsSync(outPath) ? JSON.parse(readFileSync(outPath, 'utf8'))
  : { batch: plan.batch, title: plan.title, createdAt: new Date().toISOString().slice(0, 10), author: model, levelBasis: 'docs/grammar-coverage.md 第 4 节', items: [] }

const LEVEL_NOTE = {
  A1: '学习者刚入门。句子要短（一般不超过 10 个词），只用最常见的 A1 词汇和现在时（除非语法点本身是别的时态），一句只考一件事。',
  A2: '句子用 A2 以内的常见词汇，可以有一个从句。',
  B1: '句子可以有从句和连接词，词汇不超过 B1。',
  B2: '句子可以是书面语、报刊语体，词汇不超过 B2。',
}
const SYSTEM = `你为法语学习应用起草语法练习题，学习者的母语是中文。只输出 JSON：{"items":[…]}。

每道题的字段：
- type："choice"（三个选项选一个）、"cloze"（在句子里填一个空）或 "form"（只给人称、原形和时态，写出变位）。
- prompt：法语句子，正好有一个 ___。form 题的 prompt 固定写 "___"。
- options：只有 choice 题有，正好三个；答案原样出现在其中，另外两个必须明确是错的，不能「也说得通」。
- hint：cloze 和 form 题必须有。form 题写「人称 · 原形 · 时态的中文名」（如「vous · faire · 现在时」）；考动词形式的 cloze 写「原形 · 时态的中文名」；其他 cloze 用中文写要填哪一类词，不能把答案写出来。
- answer：填进空格的内容。form 题写主语加动词的完整形式（如 "vous faites"、"elle est partie"）。
- accept：其他同样正确的写法，没有就写 []。
- verb：凡是答案是一个变位动词形式的题都要写 {"inf":原形,"tense":时态,"person":人称}；elle / elles 写 person "il" / "ils" 再加 "gender":"f"。tense 只能是：${TENSES.join('、')}。person 只能是：${PERSONS.join('、')}。答案不是变位动词的题不写 verb。
- explanationZh：一到两句中文，只讲这一句：为什么是这个答案，为什么不是最容易混的那个。可以带法语例子。不要写「这是语法规则」这类空话。

硬性要求：
1. 句子原创、自然，是母语者会说的话。题材贴近学习者：电影、摄影、拍摄现场、成都的日常、去里昂、电影节、咖啡馆、博物馆、朋友和家人。
2. 答案唯一：读完整句只有一个答案成立。空格前后的词要把其他可能排除掉。
3. 法语排版：撇号用 ’；? ! : ; 前面有空格；题干写了省音（如 j’___、l’___）答案就必须以元音开头，答案以元音开头时题干必须写出省音。
4. 空格里只填被考的那个词或那个动词形式，不要把整个短语挖掉。
5. 同一组里的题不能只是换一个词，句型和词汇都要有变化。`

function userPrompt(entry, point, count, avoid) {
  return `语法点：${point.label}（${point.key}，${point.level}）
${LEVEL_NOTE[point.level]}
要考的内容：${entry.focus}
题型：${entry.types}
请写 ${count} 道题。${avoid.length ? `\n下面这些句子已经有了，不要重复，也不要只换一个词：\n${avoid.map((text) => `- ${text}`).join('\n')}` : ''}`
}

const typography = (text) => typeof text === 'string' ? text.replace(/'/gu, '’').replace(/ {2,}/gu, ' ').trim() : text
function clean(raw, point, entry) {
  if (!raw || !['choice', 'cloze', 'form'].includes(raw.type) || typeof raw.answer !== 'string' || !raw.answer.trim()) return undefined
  const item = { point: point.key, level: point.level, type: raw.type, prompt: raw.type === 'form' ? '___' : typography(raw.prompt) }
  if (typeof item.prompt !== 'string' || (item.prompt.match(/___/gu) ?? []).length !== 1) return undefined
  if (raw.type === 'choice') {
    if (!Array.isArray(raw.options) || raw.options.length < 2) return undefined
    item.options = raw.options.map(typography)
  } else item.hint = typeof raw.hint === 'string' ? raw.hint.trim() : ''
  if (raw.type !== 'choice' && !item.hint) return undefined
  item.answer = typography(raw.answer)
  item.accept = Array.isArray(raw.accept) ? raw.accept.map(typography).filter((text) => text && text !== item.answer) : []
  if (raw.verb && typeof raw.verb === 'object' && typeof raw.verb.inf === 'string') {
    const { inf, tense, person, gender, plural } = raw.verb
    // A verb the engine cannot conjugate, or a tense it does not have, cannot be rule-checked: the item is dropped.
    if (!isKnownVerb(inf) || tense !== 'infinitif' && tense !== 'participe passé' && (!TENSES.includes(tense) || !PERSONS.includes(person))) return undefined
    item.verb = { inf, tense, ...(person ? { person } : {}), ...(gender === 'f' ? { gender } : {}), ...(plural === true ? { plural } : {}) }
  } else if (raw.type === 'form' || entry.verbRequired) return undefined
  item.explanationZh = typeof raw.explanationZh === 'string' ? raw.explanationZh.trim() : ''
  return { ...item, source: 'original', author: model, status: 'candidate' }
}

const credential = await getDeepSeekCredential()
if (!credential) throw new Error('没有 DeepSeek 密钥')
async function ask(messages) {
  const response = await deepSeekFetch('/chat/completions', credential, { method: 'POST', timeoutMs: 240_000,
    body: JSON.stringify({ model, messages, temperature: 0.8, max_tokens: 8000, stream: false, response_format: { type: 'json_object' }, thinking: { type: 'disabled' } }) })
  const reply = await readDeepSeekJson(response)
  try { return JSON.parse(reply.choices?.[0]?.message?.content ?? '{}').items ?? [] } catch { return [] }
}

const save = () => writeFileSync(outPath, `${JSON.stringify(batch, null, 2)}\n`)
for (const entry of plan.points) {
  const point = points.get(entry.key)
  if (!point) throw new Error(`points.json 里没有 ${entry.key}`)
  const have = () => batch.items.filter((item) => item.point === entry.key)
  // A fifth more than asked, so the review can refuse some without leaving the point short.
  const target = entry.count + Math.ceil(entry.count / 5)
  for (let round = 0; round < 4 && have().length < target; round += 1) {
    const raw = await ask([{ role: 'system', content: SYSTEM }, { role: 'user', content: userPrompt(entry, point, Math.min(12, target - have().length), have().map((item) => item.type === 'form' ? item.hint : item.prompt)) }])
    const seen = new Set(batch.items.map((item) => `${item.prompt}|${item.hint ?? ''}`))
    for (const candidate of raw) {
      const item = clean(candidate, point, entry)
      if (!item || seen.has(`${item.prompt}|${item.hint ?? ''}`) || have().length >= target) continue
      seen.add(`${item.prompt}|${item.hint ?? ''}`)
      batch.items.push(item)
    }
    save()
  }
  console.log(`${entry.key}: ${have().length}/${target}`)
}
batch.items.forEach((item, index) => { item.id = `${plan.idPrefix}-${String(index + 1).padStart(3, '0')}` })
batch.items = batch.items.map(({ id, ...rest }) => ({ id, ...rest }))
save()
console.log(`${batch.items.length} candidates → ${outPath}`)
