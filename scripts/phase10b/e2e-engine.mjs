import { materialQuestions as generate, submitMaterialAttempt as submit } from '../../server/materialQuestions.mjs'
import { synthesisLoader, taskQuestionProvider, taskCheckProvider } from './fixture.mjs'
const options = () => ({ content: process.env.PARCOURS_CONTENT_DIR, loadMaterial: synthesisLoader(process.env.PARCOURS_CONTENT_DIR) })
export const materialQuestions = (input, supplied) => generate(input, { ...supplied, ...options(), provider: taskQuestionProvider, checkProvider: taskCheckProvider })
export const submitMaterialAttempt = (input, supplied) => submit(input, { ...supplied, ...options() })
