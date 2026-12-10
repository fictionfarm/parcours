import beginner from '../../content/writing/connecteurs-a1a2.json' with { type: 'json' }
import advanced from '../../content/writing/connecteurs.json' with { type: 'json' }
import { connecteurChunks, hintLeaksAnswer } from './chunks.mjs'
const all = connecteurChunks([beginner, advanced])
export const CONNECTEUR_CHUNKS = all.filter((chunk) => !hintLeaksAnswer(chunk))
export const EXCLUDED_CONNECTEURS = all.filter(hintLeaksAnswer).map(({ id }) => ({ id, reason: '中文提示含答案中的法语实词' }))
