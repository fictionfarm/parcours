export * from '../../server/private-library.mjs'
import { articleReading, articleId } from '../../tests/fixtures/materialQuestions.mjs'
export const cahiersArticle = async (id) => {
  if (![articleId, 'article-bbbbbbbbbbbbbb'].includes(id)) throw new Error('只接受自编文章编号')
  return { ...articleReading, issue: { ...articleReading.issue, ...(id.endsWith('b') ? { textSource: 'ocr' } : {}) }, article: { ...articleReading.article, id } }
}
export const dailyCahiersArticle = async () => articleReading
export const cahiersIndex = () => ({ issues: [{ ...articleReading.issue, articles: [articleReading.article] }] })
