import { synthesisIndex, synthesisReading, synthesisArticleId } from './fixture.mjs'
// All personal-library entry points fail closed or return authored data.
export const cahiersIndex = () => synthesisIndex
export const cahiersArticle = async (id) => synthesisReading(id)
export const dailyCahiersArticle = async () => synthesisReading(synthesisArticleId)
export const buildPrivateLibraryCatalog = () => ({ documents: [] })
export const CAHIERS_ROOTS = []
export const CAHIERS_ARTICLES_PATH = ''
export const cahiersRoots = () => []
export const cahiersArticlePaths = () => []
export const cahiersPageImage = async () => { throw new Error('夹具没有扫描页') }
export const streamPrivateDocument = () => { throw new Error('夹具禁止访问私有文档') }
