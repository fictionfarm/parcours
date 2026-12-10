// Shared, content-free validation. Private titles/prompts never enter errors.
export const TOPIC_KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
function reviewed(value) {
  if (!object(value) || value.schemaVersion !== 1 || value.reviewedBy !== 'Claude'
    || typeof value.reviewedAt !== 'string' || !Number.isFinite(Date.parse(value.reviewedAt))) throw new Error('主题文件缺少审核信息')
}
export function validateTopics(value) {
  reviewed(value)
  if (!Array.isArray(value.topics) || !value.topics.length) throw new Error('主题表为空')
  const keys = new Set()
  for (const topic of value.topics) {
    if (!object(topic) || typeof topic.key !== 'string' || !TOPIC_KEY.test(topic.key) || keys.has(topic.key)
      || !['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].includes(topic.level)
      || !['labelZh', 'labelFr'].every((key) => typeof topic[key] === 'string' && topic[key].trim())) throw new Error('主题表结构无效或主题重复')
    keys.add(topic.key)
  }
  return keys
}
export function validateTopicMap(value, { topics, source, bookId, familyIds, hashes = {}, allowFixture = false }) {
  reviewed(value)
  const keys = validateTopics(topics)
  if (value.fixtureOnly && !allowFixture) throw new Error('夹具映射不能作为正式映射')
  if (value.source !== source || value.bookId !== bookId || !Array.isArray(value.mappings)) throw new Error('题族映射来源无效')
  if (source === 'acfle' && !hashes.exercisesSha256 || source === 'books' && (!hashes.bankSha256 || !hashes.tocSha256)) throw new Error('缺少来源哈希')
  for (const [key, hash] of Object.entries(hashes)) {
    if (value[key] !== hash) throw new Error('题族映射来源哈希不符')
  }
  const expected = new Set(familyIds), mapped = new Map()
  for (const row of value.mappings) {
    if (!object(row) || !expected.has(row.familyId)) throw new Error('未知的题族')
    if (mapped.has(row.familyId)) throw new Error('题族重复')
    if (row.topic === null) {
      if (typeof row.reason !== 'string' || !row.reason.trim()) throw new Error('null 主题缺少理由')
    } else if (!keys.has(row.topic)) throw new Error('未知的主题')
    mapped.set(row.familyId, row.topic)
  }
  if (mapped.size !== expected.size && !(allowFixture && value.fixtureOnly)) throw new Error('漏掉的题族')
  return mapped
}
